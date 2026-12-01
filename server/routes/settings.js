import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { ApiError } from '../errors.js';
import { applyProfile, getProfile, toProfiles, writesSameConfig } from '../git/profiles.js';
import { GIT_CONCURRENCY } from '../git/runGit.js';
import { RepositoryStore } from '../store/repositoryStore.js';
import { ACCESS_LEVELS } from '../mcp/mcpServer.js';
import { createMcpToken, ensureMcpToken } from '../mcp/mcpToken.js';
import { isRepositoryScope } from '../mcp/repositoryScope.js';
import { mcpUrl } from './mcp.js';
import { AsyncHelper } from '../utils/AsyncHelper.js';
import { FileSystemHelper } from '../utils/FileSystemHelper.js';
import { ValidationHelper } from '../utils/ValidationHelper.js';

const MODES = new Set(['light', 'dark']);
/** What the mode can be set to: one of the modes, or 'system' to follow the OS. */
const MODE_CHOICES = new Set([...MODES, 'system']);
const CUSTOM_COLOR_KEYS = new Set(['bg', 'text', 'primary', 'accent']);
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const isPlainObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isCustomColors = (colors) =>
  isPlainObject(colors) &&
  Object.entries(colors).every(
    ([key, color]) => CUSTOM_COLOR_KEYS.has(key) && typeof color === 'string' && HEX_COLOR.test(color),
  );

/** The custom scheme's colors, by mode, or undefined when the field was left out. */
function optionalCustomColors(custom) {
  if (custom === undefined) return undefined;
  const isValid =
    isPlainObject(custom) &&
    Object.entries(custom).every(([mode, colors]) => MODES.has(mode) && isCustomColors(colors));
  if (!isValid) {
    throw ApiError.badRequest(
      '"custom" must map "dark" and "light" to #rrggbb colors for bg, text, primary and accent.',
    );
  }
  return custom;
}

/** The same folder, whatever its casing on Windows. */
function isSameFolder(a, b) {
  const normalize = (folder) => {
    const resolved = path.resolve(folder);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return normalize(a) === normalize(b);
}

/**
 * `request` is the one being answered, which says where the MCP server can be reached.
 * The token AI tools must send is given only while the server is on, and made then if it
 * was turned on before there were tokens. Only the app can read this, like every route.
 */
async function describe(settings, request) {
  if ((await settings.get()).mcp.enabled) await ensureMcpToken(settings);
  const { appearance, mcp, profiles } = await settings.get();
  const dataDir = await settings.dataDir();
  return {
    dataDir,
    defaultDataDir: settings.defaultDataDir,
    isDefaultDataDir: isSameFolder(dataDir, settings.defaultDataDir),
    appearance,
    mcp: { ...mcp, token: mcp.enabled ? mcp.token : null, url: mcpUrl(request) },
    profiles,
  };
}

function requireDataDir(value) {
  const folder = ValidationHelper.requireTrimmedString(value, 'path');
  if (!path.isAbsolute(folder)) throw ApiError.badRequest('Choose a full path, such as C:\\data.');
  return path.resolve(folder);
}

/**
 * Gets the data into a new folder. Data already there is used as it is, so pointing back
 * at an old folder picks up where it left off. Otherwise the current data is copied
 * over, and the original stays where it was as a backup.
 */
async function moveData(from, to) {
  try {
    await fs.mkdir(to, { recursive: true });
  } catch {
    throw ApiError.badRequest(`Cannot create ${to}.`);
  }
  if (await FileSystemHelper.exists(RepositoryStore.fileIn(to))) return 'existing';
  if (!(await FileSystemHelper.exists(RepositoryStore.fileIn(from)))) return 'fresh';
  try {
    await fs.copyFile(RepositoryStore.fileIn(from), RepositoryStore.fileIn(to));
  } catch {
    throw ApiError.badRequest(`Cannot write to ${to}.`);
  }
  return 'copied';
}

/**
 * Brings every linked repository on a profile that was edited or deleted up to date: an
 * edited one is written again, and a deleted one taken out, back to the global config.
 * A repository that can't be read, such as one whose folder is gone, is left as it is.
 */
async function refreshProfiledRepositories(store, before, after) {
  // A new name or icon changes nothing in git, so only the config a profile writes counts.
  const unchanged = (profile) => {
    const now = after.find(({ id }) => id === profile.id);
    return now && writesSameConfig(now, profile);
  };
  const changedIds = new Set(before.filter((profile) => !unchanged(profile)).map(({ id }) => id));
  if (changedIds.size === 0) return;

  const linked = (await store.list()).filter((repository) => repository.path);
  await AsyncHelper.mapWithLimit(linked, GIT_CONCURRENCY, async ({ path: repoPath }) => {
    try {
      const { profileId } = await getProfile(repoPath);
      if (!changedIds.has(profileId)) return;
      await applyProfile(repoPath, after.find(({ id }) => id === profileId) ?? null);
    } catch {
      // Not readable now. Picking the profile again there will catch it up.
    }
  });
}

export function createSettingsRouter({ settings, store }) {
  const router = Router();

  router.get('/', async (request, response) => {
    response.json(await describe(settings, request));
  });

  router.put('/appearance', async (request, response) => {
    const scheme = ValidationHelper.requireTrimmedString(request.body.scheme, 'scheme');
    const { mode } = request.body;
    if (!MODE_CHOICES.has(mode)) {
      throw ApiError.badRequest('"mode" must be "light", "dark" or "system".');
    }
    // Kept when another scheme is picked, so going back to custom finds the same colors.
    const custom =
      optionalCustomColors(request.body.custom) ?? (await settings.get()).appearance.custom;

    await settings.update({ appearance: custom ? { scheme, mode, custom } : { scheme, mode } });
    response.json(await describe(settings, request));
  });

  /**
   * Turns the MCP server for AI tools on or off, with `enabled`, sets what it may do, with
   * `access`, which repositories it may use, with `repositories`, and whether AI tools
   * must send the token, with `requireToken`. Any can be left out to keep it as it is.
   */
  router.put('/mcp', async (request, response) => {
    const { enabled, access, repositories, requireToken } = request.body;
    if (enabled !== undefined && typeof enabled !== 'boolean') {
      throw ApiError.badRequest('"enabled" must be true or false.');
    }
    if (requireToken !== undefined && typeof requireToken !== 'boolean') {
      throw ApiError.badRequest('"requireToken" must be true or false.');
    }
    if (access !== undefined && !ACCESS_LEVELS.includes(access)) {
      throw ApiError.badRequest('"access" must be "read-only" or "full".');
    }
    if (repositories !== undefined && !isRepositoryScope(repositories)) {
      throw ApiError.badRequest(
        '"repositories" must be a list of "*", "group:<id>" and "repo:<id>" entries.',
      );
    }
    const current = (await settings.get()).mcp;
    const isEnabled = enabled ?? current.enabled;
    await settings.update({
      mcp: {
        ...current,
        // Made when first turned on, and kept when turned off, so AI tools set up before
        // still connect when it is turned back on.
        token: current.token ?? (isEnabled ? createMcpToken() : null),
        ...(enabled !== undefined && { enabled }),
        ...(access !== undefined && { access }),
        ...(requireToken !== undefined && { requireToken }),
        // Everything, or a choice: "*" alongside others would only hide that they do nothing.
        ...(repositories !== undefined && {
          repositories: repositories.includes('*') ? ['*'] : [...new Set(repositories)],
        }),
      },
    });
    response.json(await describe(settings, request));
  });

  /**
   * Replaces the token AI tools send with a new one. Every AI tool set up with the old
   * one is refused until given the new config.
   */
  router.post('/mcp/token', async (request, response) => {
    const current = (await settings.get()).mcp;
    await settings.update({ mcp: { ...current, token: createMcpToken() } });
    response.json(await describe(settings, request));
  });

  /**
   * Replaces the list of git profiles. A new one comes without an id and is given one.
   * Repositories on a profile that changed or went are brought up to date with it.
   */
  router.put('/profiles', async (request, response) => {
    const profiles = toProfiles(request.body?.profiles);
    const before = (await settings.get()).profiles;
    await settings.update({ profiles });
    await refreshProfiledRepositories(store, before, profiles);
    response.json(await describe(settings, request));
  });

  /** A `path` of null moves the data back to the default folder. */
  router.put('/data-dir', async (request, response) => {
    const isReset = request.body.path === null;
    const target = isReset ? settings.defaultDataDir : requireDataDir(request.body.path);
    const current = await settings.dataDir();
    if (isSameFolder(target, current)) {
      response.json({ ...(await describe(settings, request)), outcome: 'unchanged' });
      return;
    }

    const outcome = await moveData(current, target);
    store.useDataDir(target);
    await settings.update({ dataDir: isSameFolder(target, settings.defaultDataDir) ? null : target });
    response.json({ ...(await describe(settings, request)), outcome });
  });

  return router;
}

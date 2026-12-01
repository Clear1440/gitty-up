import { randomUUID } from 'node:crypto';
import { ApiError } from '../errors.js';
import { runGit } from './runGit.js';

/**
 * A profile is a named set of git config that a repository can be switched to, such as
 * a work identity that signs its commits and a personal one that doesn't. Switching
 * writes it into the repository's own config, where it overrides the global one for
 * every tool, not just this app. The profile's id is kept there too, under
 * `gittyup.profile`, so the app can tell which one a repository is on.
 */

export const SIGNING_FORMATS = ['openpgp', 'ssh', 'x509'];

const MARKER_KEY = 'gittyup.profile';
/** The keys the profile wrote, space separated, so switching away takes out just those. */
const WRITTEN_KEY = 'gittyup.profilekeys';

/** The config each profile field is written to. A field left empty is not written. */
const FIELD_KEYS = {
  userName: 'user.name',
  userEmail: 'user.email',
  signingKey: 'user.signingkey',
  signingFormat: 'gpg.format',
};
const SIGN_KEY = 'commit.gpgsign';
/** All a profile may ever take out, whatever .git/config says it wrote. */
const MANAGED_KEYS = [...Object.values(FIELD_KEYS), SIGN_KEY, MARKER_KEY, WRITTEN_KEY];

const MAX_NAME_LENGTH = 80;
/** The page's name for an icon, such as `rocket`. Which ones exist is up to the page. */
const ICON_PATTERN = /^[a-z][a-z-]{0,39}$/;

const optionalText = (value, field) => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw ApiError.badRequest(`"${field}" must be text.`);
  // A line break would end the value early in .git/config.
  if (/[\r\n]/.test(value)) throw ApiError.badRequest(`"${field}" must be a single line.`);
  return value.trim();
};

/** Checks a profile sent by the page, and gives it an id if it is new. */
export function toProfile(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw ApiError.badRequest('Each profile must be an object.');
  }
  const name = optionalText(value.name, 'name');
  if (!name) throw ApiError.badRequest('Each profile needs a name.');
  if (name.length > MAX_NAME_LENGTH) {
    throw ApiError.badRequest(`A profile name can be at most ${MAX_NAME_LENGTH} characters.`);
  }
  if (typeof value.sign !== 'boolean') {
    throw ApiError.badRequest('"sign" must be true or false.');
  }
  const signingFormat = optionalText(value.signingFormat, 'signingFormat');
  if (signingFormat && !SIGNING_FORMATS.includes(signingFormat)) {
    throw ApiError.badRequest(`"signingFormat" must be one of ${SIGNING_FORMATS.join(', ')}.`);
  }
  const icon = optionalText(value.icon, 'icon');
  if (icon && !ICON_PATTERN.test(icon)) {
    throw ApiError.badRequest('"icon" must be the name of an icon, such as "rocket".');
  }
  const id = optionalText(value.id, 'id');
  return {
    id: id || randomUUID(),
    name,
    icon,
    userName: optionalText(value.userName, 'userName'),
    userEmail: optionalText(value.userEmail, 'userEmail'),
    sign: value.sign,
    signingKey: optionalText(value.signingKey, 'signingKey'),
    signingFormat,
  };
}

/** Checks the whole list of profiles, which must each have their own id and name. */
export function toProfiles(value) {
  if (!Array.isArray(value)) throw ApiError.badRequest('"profiles" must be a list.');
  const profiles = value.map(toProfile);
  const ids = new Set(profiles.map(({ id }) => id));
  const names = new Set(profiles.map(({ name }) => name.toLowerCase()));
  if (ids.size !== profiles.length) throw ApiError.badRequest('Two profiles have the same id.');
  if (names.size !== profiles.length) throw ApiError.badRequest('Two profiles have the same name.');
  return profiles;
}

/** Whether two profiles write the same config, whatever they are called or look like. */
export const writesSameConfig = (a, b) =>
  a.sign === b.sign && Object.keys(FIELD_KEYS).every((field) => a[field] === b[field]);

/** A key's value in the repository's own config, or null. Exit code 1 means it is not set. */
async function readLocal(repoPath, key) {
  const output = await runGit(repoPath, ['config', '--local', '--get', key], {
    allowedExitCodes: [0, 1],
  });
  return output.trim() || null;
}

/** A key's value as git sees it, from whichever config sets it, or null. */
async function readEffective(repoPath, key) {
  const output = await runGit(repoPath, ['config', '--get', key], { allowedExitCodes: [0, 1] });
  return output.trim() || null;
}

/**
 * Which profile the repository is on, as `profileId` (null when it follows the global
 * config), and the identity and signing git will use for its next commit either way.
 */
export async function getProfile(repoPath) {
  const [profileId, userName, userEmail, sign] = await Promise.all([
    readLocal(repoPath, MARKER_KEY),
    readEffective(repoPath, 'user.name'),
    readEffective(repoPath, 'user.email'),
    runGit(repoPath, ['config', '--get', '--type=bool', SIGN_KEY], { allowedExitCodes: [0, 1] }),
  ]);
  return { profileId, userName, userEmail, sign: sign.trim() === 'true' };
}

/** Exit code 5 means the key was not set, which is just as good. */
const unsetLocal = (repoPath, key) =>
  runGit(repoPath, ['config', '--local', '--unset-all', key], { allowedExitCodes: [0, 5] });

const setLocal = (repoPath, key, value) => runGit(repoPath, ['config', '--local', key, value]);

/**
 * Switches the repository to `profile`, or with null back to the global config.
 *
 * What the previous profile wrote, and only that, is taken out first, so nothing of it
 * lingers in a field the new one leaves empty, and config set by hand in a field no
 * profile touched stays. Signing is always written, since turning it off for one
 * repository is as much the point as turning it on.
 */
export async function applyProfile(repoPath, profile) {
  const written = (await readLocal(repoPath, WRITTEN_KEY))?.split(' ') ?? [];
  for (const key of [...written, MARKER_KEY, WRITTEN_KEY]) {
    if (MANAGED_KEYS.includes(key)) await unsetLocal(repoPath, key);
  }
  if (!profile) return;

  const writing = [];
  for (const [field, key] of Object.entries(FIELD_KEYS)) {
    if (!profile[field]) continue;
    await setLocal(repoPath, key, profile[field]);
    writing.push(key);
  }
  await setLocal(repoPath, SIGN_KEY, profile.sign ? 'true' : 'false');
  writing.push(SIGN_KEY);
  await setLocal(repoPath, WRITTEN_KEY, writing.join(' '));
  await setLocal(repoPath, MARKER_KEY, profile.id);
}

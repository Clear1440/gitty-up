import fs from 'node:fs/promises';
import path from 'node:path';
import { ApiError } from '../errors.js';
import { FileSystemHelper } from '../utils/FileSystemHelper.js';

/**
 * Where a hotswap is written down: one file in the .git folder that all of a repository's
 * working trees share, so each of them can tell. See hotswap.js for what it means.
 *
 * Every status read looks here, so this asks the file system only and never runs git.
 */

const STATE_FILE = path.join('gitty-up', 'hotswap.json');
const VERSION = 1;

const readText = (file) => fs.readFile(file, 'utf8').catch(() => null);

/**
 * The .git folder a repository's working trees share, and whether `repoPath` is one added
 * with `git worktree add`. The main one has the folder itself. The others have a file
 * naming a folder inside it, which says where the shared one is in `commondir`. A
 * submodule has such a file too, but no `commondir`, and is a repository of its own.
 */
export async function locateGitDir(repoPath) {
  const dotGit = path.join(repoPath, '.git');
  const text = await readText(dotGit);
  const named = text && /^gitdir:\s*(.+)$/m.exec(text)?.[1]?.trim();
  if (!named) return { commonDir: dotGit, isLinked: false };

  const gitDir = path.resolve(repoPath, named);
  const common = await readText(path.join(gitDir, 'commondir'));
  if (!common) return { commonDir: gitDir, isLinked: false };
  return { commonDir: path.resolve(gitDir, common.trim()), isLinked: true };
}

/** The hotswap under way in the repository, or null. */
export async function readHotswap(commonDir) {
  const text = await readText(path.join(commonDir, STATE_FILE));
  if (!text) return null;
  try {
    const state = JSON.parse(text);
    return state?.version === VERSION ? state : null;
  } catch {
    return null;
  }
}

/** Replaces the file in one step, so a crash leaves either the old one or the new one. */
export async function writeHotswap(commonDir, state) {
  const file = path.join(commonDir, STATE_FILE);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify({ version: VERSION, ...state }, null, 2)}\n`);
  await fs.rename(temporary, file);
}

export async function clearHotswap(commonDir) {
  await fs.rm(path.join(commonDir, STATE_FILE), { force: true });
}

/**
 * What the client needs to know about a hotswap. `canHost` is whether one could start
 * here, which takes the main working tree. While one is `active`, `isHost` marks the main
 * working tree and `isSource` the one swapped in. `interrupted` means it was cut off
 * partway, by a crash or a locked file, and swapping back is what puts things right.
 * `source.envFiles` are the .env files of its own that are used here.
 */
export async function getHotswapStatus(repoPath) {
  const { commonDir, isLinked } = await locateGitDir(repoPath);
  const state = await readHotswap(commonDir);
  if (!state) return { active: false, canHost: !isLinked };

  const { parked, source } = state;
  return {
    active: true,
    canHost: !isLinked,
    // Only the main working tree can host, and it may have been moved since.
    isHost: !isLinked,
    isSource: isLinked && FileSystemHelper.isSame(source.worktreePath, repoPath),
    interrupted: state.phase !== 'active',
    mode: state.mode,
    startedAt: state.startedAt,
    hostPath: state.hostPath,
    parked: {
      branch: parked.branch,
      headHash: parked.headHash,
      hasChanges: parked.hasChanges,
      changedCount: parked.changedCount,
    },
    source: {
      worktreePath: source.worktreePath,
      worktreeName: source.worktreeName,
      branch: source.branch,
      headHash: source.headHash,
      hadChanges: source.hasChanges,
      envFiles: (state.env ?? [])
        .filter((entry) => entry.choice === 'theirs' && entry.answer === 'theirs')
        .map((entry) => entry.path),
    },
  };
}

/** Fails while another working tree's code is swapped in here. `doing` ends the sentence. */
export async function assertNotHotswapped(repoPath, doing) {
  const hotswap = await getHotswapStatus(repoPath);
  if (!hotswap.active || !hotswap.isHost) return;
  const { parked, source } = hotswap;
  throw ApiError.badRequest(
    `This repository is hotswapped into ${source.worktreeName}. Swap back to ${parked.branch ?? 'where it was'} before ${doing}.`,
  );
}

/**
 * Fails when `branch` is the one parked. This goes for every working tree, as git would let
 * any of them take it meanwhile, and then the main one couldn't go back to it.
 */
export async function assertNotParked(repoPath, branch, doing) {
  const hotswap = await getHotswapStatus(repoPath);
  if (!hotswap.active || branch !== hotswap.parked.branch) return;
  throw ApiError.badRequest(`${branch} is parked by a hotswap. Swap back before ${doing}.`);
}

/** Fails when `branch` is the one parked, or the one swapped in. */
export async function assertNotInHotswap(repoPath, branch, doing) {
  await assertNotParked(repoPath, branch, doing);
  const hotswap = await getHotswapStatus(repoPath);
  if (!hotswap.active || branch !== hotswap.source.branch) return;
  throw ApiError.badRequest(`${branch} is hotswapped in. Swap back before ${doing}.`);
}

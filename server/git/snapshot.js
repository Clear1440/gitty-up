import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ApiError } from '../errors.js';
import { AsyncHelper } from '../utils/AsyncHelper.js';
import { GIT_CONCURRENCY, runGit } from './runGit.js';

/**
 * Keeping a working tree's uncommitted state as git objects, and putting it back exactly.
 *
 * Nothing here resets or cleans a working tree. Files only ever move from one captured
 * tree to another, and git checks each one against the first before it touches any. So a
 * file that was never captured can't be lost: it is left alone, or it stops the move.
 *
 * Stashes are not used, as they are the user's own list.
 */

/** Hashing or writing every file of a large repository can take a while. */
const TIMEOUT_MS = 5 * 60_000;

/** Larger files are kept only as git stores them, as their exact bytes don't fit in one read. */
const MAX_EXACT_BYTES = 32 * 1024 * 1024;

const CONFIG = [
  // A hook could change files halfway through, or fail a step that worked.
  ['core.hooksPath', '/dev/null'],
  // Submodules keep their own state, and recursing would overwrite it.
  ['submodule.recurse', 'false'],
  ['core.safecrlf', 'false'],
  // A copied index must be checked against the files, not against a watcher's memory of them.
  ['core.fsmonitor', 'false'],
].flatMap(([key, value]) => ['-c', `${key}=${value}`]);

/** Snapshots are Gitty Up's own commits, so they need no identity to be set up. */
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Gitty Up',
  GIT_AUTHOR_EMAIL: 'gitty-up@localhost',
  GIT_COMMITTER_NAME: 'Gitty Up',
  GIT_COMMITTER_EMAIL: 'gitty-up@localhost',
};

const LOCK_RETRIES = 10;
const LOCK_RETRY_MS = 150;
const IS_LOCKED = /\.lock': File exists|cannot lock ref/i;

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Runs git, waiting out another program's short hold on the index or a ref, as editors have. */
async function git(repoPath, args, options = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await runGit(repoPath, [...CONFIG, ...args], { timeout: TIMEOUT_MS, ...options });
    } catch (error) {
      const text = `${error.message}\n${error.details ?? ''}`;
      if (attempt >= LOCK_RETRIES || !IS_LOCKED.test(text)) throw error;
      await wait(LOCK_RETRY_MS);
    }
  }
}

const splitNul = (output) => output.split('\0').filter(Boolean);
const joinNul = (paths) => paths.map((filePath) => `${filePath}\0`).join('');

const lstat = (repoPath, filePath) =>
  fs.lstat(path.join(repoPath, filePath)).catch(() => null);

/** Where the index is. Each working tree has its own. */
async function locateIndex(repoPath) {
  return path.resolve(repoPath, (await git(repoPath, ['rev-parse', '--git-path', 'index'])).trim());
}

/**
 * Runs `use` with git on a copy of the repository's index, so that nothing in the real one
 * changes or is locked. The copy knows which files are unchanged, which saves rehashing.
 * `use` also gets a function that makes the copy the real one.
 */
async function withIndexCopy(repoPath, use) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'gitty-up-index-'));
  const copy = path.join(folder, 'index');
  try {
    const index = await locateIndex(repoPath);
    await fs.copyFile(index, copy).catch((error) => {
      // No index yet is the same as an empty one, which git makes when it needs to.
      if (error.code !== 'ENOENT') throw error;
    });
    return await use(
      (args, options = {}) =>
        git(repoPath, args, { ...options, env: { ...options.env, GIT_INDEX_FILE: copy } }),
      () => replaceIndex(index, copy),
    );
  } finally {
    await fs.rm(folder, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

/** Replaces an index the way git does, so that no other git command is halfway through it. */
async function replaceIndex(index, copy) {
  const lock = `${index}.lock`;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await fs.copyFile(copy, lock, constants.COPYFILE_EXCL);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (attempt >= LOCK_RETRIES) {
        throw ApiError.gitFailure('Another program is using git here. Try again once it is done.');
      }
      await wait(LOCK_RETRY_MS);
    }
  }
  for (let attempt = 1; ; attempt += 1) {
    try {
      await fs.rename(lock, index);
      return;
    } catch (error) {
      // Windows refuses for as long as another program is reading the index.
      if (attempt >= LOCK_RETRIES) {
        await fs.rm(lock, { force: true });
        throw ApiError.gitFailure('Another program is using the git index here.', error.message);
      }
      await wait(LOCK_RETRY_MS);
    }
  }
}

const resolveObject = async (repoPath, name) =>
  (await git(repoPath, ['rev-parse', '--verify', name])).trim();

/**
 * The paths that differ between two trees, each as `{ status, path }`, with `status` as
 * git gives it: A for one only in `to`, D for one only in `from`, or M or T. Submodules
 * are left out, as moving between snapshots leaves their folders alone.
 */
export async function diffTrees(repoPath, from, to) {
  if (from === to) return [];
  const fields = splitNul(
    await git(repoPath, [
      'diff-tree',
      '-r',
      '-z',
      '--name-status',
      '--no-renames',
      '--ignore-submodules=all',
      from,
      to,
    ]),
  );
  const changes = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    changes.push({ status: fields[index], path: fields[index + 1] });
  }
  return changes;
}

/** Every file in a tree, as `{ path, mode, hash }`. */
export async function listTree(repoPath, tree) {
  return splitNul(await git(repoPath, ['ls-tree', '-r', '-z', tree])).map((line) => {
    const tab = line.indexOf('\t');
    const [mode, , hash] = line.slice(0, tab).split(' ');
    return { path: line.slice(tab + 1), mode, hash };
  });
}

const dropFromIndex = (onCopy, paths) =>
  onCopy(['update-index', '--force-remove', '-z', '--stdin'], { input: joinNul(paths) });

/** A tree without the files in `paths`. */
export async function omitFiles(repoPath, tree, paths) {
  if (paths.length === 0) return tree;
  return withIndexCopy(repoPath, async (onCopy) => {
    await onCopy(['read-tree', tree]);
    await dropFromIndex(onCopy, paths);
    return (await onCopy(['write-tree'])).trim();
  });
}

/** Whether `filePath` is one of `entries` or inside one: "a.log", or a folder as "build/". */
export function createPathMatcher(entries = []) {
  const files = new Set(entries.filter((entry) => !entry.endsWith('/')));
  const folders = new Set(entries.filter((entry) => entry.endsWith('/')));
  if (entries.length === 0) return () => false;
  return (filePath) => {
    if (files.has(filePath)) return true;
    for (let slash = filePath.indexOf('/'); slash !== -1; slash = filePath.indexOf('/', slash + 1)) {
      if (folders.has(filePath.slice(0, slash + 1))) return true;
    }
    return false;
  };
}

/** What git ignores here: files, and folders that are ignored whole, ending in a slash. */
export async function listIgnored(repoPath) {
  return splitNul(
    await git(repoPath, [
      'ls-files',
      '--others',
      '--ignored',
      '--exclude-standard',
      '--directory',
      '-z',
    ]),
  );
}

/**
 * Files marked so that git doesn't look at them (assume-unchanged, or skip-worktree while
 * on disk). Their changes are invisible to it, so a snapshot would miss them.
 */
export async function listHiddenFiles(repoPath) {
  const marked = splitNul(await git(repoPath, ['ls-files', '-v', '-z'])).filter((line) =>
    /^[a-zS]/.test(line),
  );
  const hidden = await Promise.all(
    // A sparse checkout marks every file it leaves out, and those aren't there to lose.
    marked.map(async (line) => ((await lstat(repoPath, line.slice(2))) ? line.slice(2) : null)),
  );
  return hidden.filter(Boolean);
}

/**
 * A tree of the changed files with their bytes as they are on disk. Git can write others
 * back, such as CRLF for LF where core.autocrlf is on, which breaks a shell script. Null
 * when there are none.
 */
async function keepExactBytes(repoPath, onCopy, workTree, changed) {
  const candidates = [];
  for (const filePath of changed) {
    const stats = await lstat(repoPath, filePath);
    // hash-object reads a path per line.
    if (stats?.isFile() && stats.size <= MAX_EXACT_BYTES && !/[\n"]/.test(filePath)) {
      candidates.push(filePath);
    }
  }
  if (candidates.length === 0) return null;

  const hashes = (
    await git(repoPath, ['hash-object', '-w', '--no-filters', '--stdin-paths'], {
      input: `${candidates.join('\n')}\n`,
    })
  )
    .split('\n')
    .filter(Boolean);
  const modes = new Map((await listTree(repoPath, workTree)).map((file) => [file.path, file.mode]));
  const entries = candidates
    .map((filePath, index) => ({ filePath, hash: hashes[index], mode: modes.get(filePath) }))
    // Others, such as a link that Windows keeps as a file, are for git to write.
    .filter(({ mode }) => mode?.startsWith('100'))
    .map(({ mode, hash, filePath }) => `${mode} ${hash}\t${filePath}`);
  if (entries.length === 0) return null;

  await onCopy(['read-tree', '--empty']);
  await onCopy(['update-index', '-z', '--index-info'], { input: joinNul(entries) });
  return (await onCopy(['write-tree'])).trim();
}

/** Thrown by captureSnapshot when the untracked files come to more than it was allowed. */
export class UntrackedTooLarge extends Error {
  constructor(bytes) {
    super('Too many untracked bytes to copy.');
    this.bytes = bytes;
  }
}

async function capture(repoPath, { isKept, unread, maxUntrackedBytes, exact }) {
  const [headHash, headTree, branch] = await Promise.all([
    resolveObject(repoPath, 'HEAD'),
    resolveObject(repoPath, 'HEAD^{tree}'),
    git(repoPath, ['branch', '--show-current']).then((output) => output.trim() || null),
  ]);

  return withIndexCopy(repoPath, async (onCopy) => {
    if (unread.length > 0) await dropFromIndex(onCopy, unread);
    const indexTree = (await onCopy(['write-tree'])).trim();

    // A file untracked by `git rm --cached` and then ignored is in neither list below, yet
    // the last commit has it, so moving to another tree would replace it.
    const unstaged = (await diffTrees(repoPath, headTree, indexTree)).filter(
      ({ status }) => status === 'D',
    );
    const stillThere = [];
    for (const { path: filePath } of unstaged) {
      if (isKept(filePath)) continue;
      const stats = await lstat(repoPath, filePath);
      if (stats && !stats.isDirectory()) stillThere.push(filePath);
    }

    await onCopy(REHASH);
    const others = splitNul(
      await onCopy(['ls-files', '--others', '--exclude-standard', '-z']),
      // A repository inside this one shows as a folder. It looks after its own files.
    ).filter((filePath) => !filePath.endsWith('/') && !isKept(filePath));

    if (maxUntrackedBytes !== undefined) {
      let bytes = 0;
      for (const filePath of others) bytes += (await lstat(repoPath, filePath))?.size ?? 0;
      if (bytes > maxUntrackedBytes) throw new UntrackedTooLarge(bytes);
    }

    const added = [...new Set([...others, ...stillThere])];
    if (added.length > 0) {
      // --remove is for a file that goes away between listing it and reading it.
      await onCopy(['update-index', '--add', '--remove', '-z', '--stdin'], {
        input: joinNul(added),
      });
    }
    const workTree = (await onCopy(['write-tree'])).trim();

    const changes = await Promise.all([
      diffTrees(repoPath, headTree, indexTree),
      diffTrees(repoPath, indexTree, workTree),
    ]);
    const changed = new Set(changes.flat().map((change) => change.path));
    const exactTree = exact
      ? await keepExactBytes(
          repoPath,
          onCopy,
          workTree,
          [...changed].filter((filePath) => !isKept(filePath)),
        )
      : null;
    return {
      branch,
      headHash,
      headTree,
      indexTree,
      workTree,
      exactTree,
      hasChanges: indexTree !== headTree || workTree !== headTree,
      changedCount: changed.size,
    };
  });
}

const CAPTURE_ATTEMPTS = 3;

/**
 * Reads everything uncommitted in a working tree, changing nothing in it: `indexTree` is
 * what is staged, and `workTree` the files as they are, untracked ones included and
 * ignored ones not. `exactTree` is the changed ones byte for byte: see keepExactBytes.
 *
 * Untracked files in `kept`, a list as listIgnored gives, are left out, and so are those
 * in `unread`, even if tracked, whose contents never reach git. `exact: false` is quicker,
 * for looking only and not for putting back. An AI tool may be writing here meanwhile, so a
 * file that goes away halfway through means another try.
 */
export async function captureSnapshot(
  repoPath,
  { kept = [], unread = [], maxUntrackedBytes, exact = true } = {},
) {
  const isKept = createPathMatcher([...kept, ...unread]);
  const options = { isKept, unread, maxUntrackedBytes, exact };
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await capture(repoPath, options);
    } catch (error) {
      if (attempt >= CAPTURE_ATTEMPTS || error instanceof UntrackedTooLarge) throw error;
    }
  }
}

async function commitTree(repoPath, tree, parents, message) {
  const args = ['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-m', message];
  return (await git(repoPath, args, { env: IDENTITY })).trim();
}

/**
 * Keeps snapshots from being garbage collected, by putting `ref` on a commit that reaches
 * everything in all of them.
 */
export async function pinSnapshots(repoPath, ref, snapshots) {
  const commits = await Promise.all(
    snapshots.map(async ({ headHash, indexTree, workTree, exactTree }) => {
      const parts = await Promise.all([
        commitTree(repoPath, indexTree, [headHash], 'Gitty Up hotswap: staged'),
        exactTree && commitTree(repoPath, exactTree, [headHash], 'Gitty Up hotswap: exact bytes'),
      ]);
      const parents = [headHash, ...parts.filter(Boolean)];
      return commitTree(repoPath, workTree, parents, 'Gitty Up hotswap: files');
    }),
  );
  const [first, ...rest] = commits;
  const commit =
    rest.length === 0
      ? first
      : await commitTree(repoPath, `${first}^{tree}`, commits, 'Gitty Up hotswap');
  await git(repoPath, ['update-ref', ref, commit]);
}

export async function unpin(repoPath, ref) {
  await git(repoPath, ['update-ref', '-d', ref]);
}

/** The commit a ref is on, or null when there is no such ref. */
export async function readRef(repoPath, ref) {
  const output = await git(repoPath, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], {
    allowedExitCodes: [0, 1],
  });
  return output.trim() || null;
}

export async function renameRef(repoPath, ref, newRef) {
  await git(repoPath, ['update-ref', newRef, ref]);
  await unpin(repoPath, ref);
}

/** The state of a commit with nothing uncommitted on it. */
export async function snapshotOfCommit(repoPath, hash) {
  const headTree = await resolveObject(repoPath, `${hash}^{tree}`);
  return {
    headHash: hash,
    headTree,
    indexTree: headTree,
    workTree: headTree,
    exactTree: null,
    hasChanges: false,
    changedCount: 0,
  };
}

const REFRESH = [['update-index', '-q', '--refresh'], { allowedExitCodes: [0, 1] }];
/** Rehashes changed files. Git takes one whose size differs for changed without looking. */
const REHASH = ['add', '--update', '--', ':/'];

/** Moves the files on an index copy: see moveFiles. */
async function moveOnCopy(onCopy, from, to, { dryRun = false, omitted = [] } = {}) {
  if (omitted.length > 0) await dropFromIndex(onCopy, omitted);
  await onCopy(REHASH);
  await onCopy(['read-tree', '--reset', from]);
  await onCopy(...REFRESH);
  if (from !== to) {
    await onCopy(['read-tree', ...(dryRun ? ['--dry-run'] : []), '-m', '-u', from, to]);
  }
}

/** Writes the files in `exactTree` as they were, where git wrote them otherwise. */
async function writeExactBytes(repoPath, exactTree) {
  const entries = await listTree(repoPath, exactTree);
  if (entries.length === 0) return;
  const hashes = (
    await git(repoPath, ['hash-object', '--no-filters', '--stdin-paths'], {
      input: `${entries.map((file) => file.path).join('\n')}\n`,
    })
  )
    .split('\n')
    .filter(Boolean);
  const different = entries.filter(({ hash }, index) => hashes[index] !== hash);
  await AsyncHelper.mapWithLimit(different, GIT_CONCURRENCY, async (file) => {
    const bytes = await git(repoPath, ['cat-file', 'blob', file.hash], { encoding: 'buffer' });
    await fs.writeFile(path.join(repoPath, file.path), bytes);
  });
}

/**
 * Rewrites the files that differ between two trees, from what `from` has to what `to`
 * has. Every one is compared with `from` first, and if any has changed since, or an
 * untracked file is in the way, git refuses before it touches anything. Files in neither
 * tree are never looked at, nor are those in `omitted`. Neither the index nor HEAD moves.
 */
export async function moveFiles(repoPath, from, to, { omitted = [], dryRun = false } = {}) {
  const [before, after] = await omitFromEach(repoPath, [from, to], omitted);
  if (before === after) return;
  await withIndexCopy(repoPath, (onCopy) => moveOnCopy(onCopy, before, after, { omitted, dryRun }));
}

const omitFromEach = (repoPath, trees, paths) =>
  Promise.all(trees.map((tree) => omitFiles(repoPath, tree, paths)));

/** Fails as moveFiles would, without moving anything. */
export const checkMove = (repoPath, from, to, { omitted } = {}) =>
  moveFiles(repoPath, from, to, { omitted, dryRun: true });

/**
 * Hides files from git, so that it neither reports changes to them nor commits or restores
 * them. Either mark alone has a command that clears it or looks past it.
 */
async function hideFiles(onCopy, paths) {
  for (const mark of ['--skip-worktree', '--assume-unchanged']) {
    await onCopy(['update-index', mark, '-z', '--stdin'], { input: joinNul(paths) });
  }
}

/**
 * Like moveFiles, all the way to a snapshot: its exact bytes, and staged just as it was.
 * Files in `omitted` are staged as well, only not written, and those in `hidden`, which
 * must be staged, are hidden from git from then on. HEAD still doesn't move.
 */
export async function moveToSnapshot(
  repoPath,
  from,
  { workTree, indexTree, exactTree },
  { omitted = [], hidden = [] } = {},
) {
  const [before, after] = await omitFromEach(repoPath, [from, workTree], omitted);
  const exact = exactTree && (await omitFiles(repoPath, exactTree, omitted));
  await withIndexCopy(repoPath, async (onCopy, install) => {
    await moveOnCopy(onCopy, before, after, { omitted });
    if (exact) {
      await writeExactBytes(repoPath, exact);
      await onCopy(REHASH);
    }
    // Without -u this leaves the files alone.
    await onCopy(['read-tree', '--reset', indexTree]);
    if (hidden.length > 0) await hideFiles(onCopy, hidden);
    await onCopy(...REFRESH);
    await install();
  });
}

/**
 * Says which files did not make it from `from` to `to`, given what is there `now`. On
 * Windows a file open in another program can't be replaced or deleted, and git may only
 * warn about it. Files in neither tree are someone else's, and don't count.
 */
export async function findUnmoved(repoPath, from, to, now) {
  const wrong = await diffTrees(repoPath, to, now);
  if (wrong.length === 0) return [];
  const removed = new Set(
    (await diffTrees(repoPath, from, to))
      .filter(({ status }) => status === 'D')
      .map((change) => change.path),
  );
  return wrong
    .filter((change) => change.status !== 'A' || removed.has(change.path))
    .map((change) => change.path);
}

const describeHead = ({ branch, headHash }) => branch ?? headHash;

// The messages are those git writes for a checkout, which "last checked out" is read from.

/** Puts HEAD on a commit, without a branch and without touching a file. */
export async function detachHead(repoPath, hash, previous) {
  const message = `checkout: moving from ${describeHead(previous)} to ${hash}`;
  await git(repoPath, ['update-ref', '--no-deref', '-m', message, 'HEAD', hash]);
}

/** Puts HEAD on a branch without touching a file. */
export async function attachHead(repoPath, branch, previous) {
  const message = `checkout: moving from ${describeHead(previous)} to ${branch}`;
  await git(repoPath, ['symbolic-ref', '-m', message, 'HEAD', `refs/heads/${branch}`]);
}

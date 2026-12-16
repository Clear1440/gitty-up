import path from 'node:path';
import { ApiError } from '../errors.js';
import { FileSystemHelper } from '../utils/FileSystemHelper.js';
import { TextHelper } from '../utils/TextHelper.js';
import { GitRefHelper } from './GitRefHelper.js';
import { getStatus, getWorktrees, requireWorktree } from './gitService.js';
import {
  assertCanCarryEnv,
  carryEnv,
  envPathsOf,
  findEnvEdits,
  forgetEnv,
  hiddenPathsOf,
  markCarried,
  pathsToLeaveThere,
  placeEnv,
  planEnv,
  restoreEnv,
  saveEnv,
  settleEnv,
} from './hotswapEnv.js';
import {
  clearHotswap,
  getHotswapStatus,
  locateGitDir,
  readHotswap,
  writeHotswap,
} from './hotswapState.js';
import { runGit } from './runGit.js';
import {
  UntrackedTooLarge,
  attachHead,
  captureSnapshot,
  checkMove,
  createPathMatcher,
  detachHead,
  diffTrees,
  findUnmoved,
  listHiddenFiles,
  listIgnored,
  listTree,
  moveFiles,
  moveToSnapshot,
  omitFiles,
  pinSnapshots,
  readRef,
  renameRef,
  snapshotOfCommit,
  unpin,
} from './snapshot.js';

/**
 * A hotswap puts another working tree's code in the main one, in place, so the .env,
 * node_modules, dev server and editor already there run it. What the main working tree had
 * is parked first, staged and unstaged changes and untracked files alike, and swapping
 * back restores it.
 *
 * - `preview` copies the other working tree's files, on a detached HEAD, and never writes
 *   to it, so an AI tool can go on working there. Refreshing copies them again.
 * - `takeover` checks its branch out in the main working tree, to commit and push from
 *   there. Git allows a branch in one working tree at a time, so the other one's HEAD is
 *   detached meanwhile. Its files stay as they are, until swapping back brings them up to
 *   date and gives it its branch back.
 *
 * Ending a takeover first gives the branch back, which leaves the same thing as a preview.
 * So there is only one way back to the parked work, and it starts from a preview.
 *
 * Ignored files stay where they are. The .env files among them are the exception, as the
 * code swapped in may need its own: see hotswapEnv.js.
 *
 * The state is written down before any file changes, with a phase: `active`, or `entering`
 * or `leaving` while files move. Finding one of the last two means it was cut off there.
 * The parked work is under a ref of its own throughout, so the way out is always the same:
 * capture whatever is there now, and move from that to what was parked.
 */

const PARKED_REF = 'refs/gitty-up/hotswap/parked';
const SOURCE_REF = 'refs/gitty-up/hotswap/source';
/** What was in the main working tree when an interrupted hotswap was put right. */
const LEFTOVER_REF = 'refs/gitty-up/hotswap/leftover';

/** More untracked files than this are likely a build or a dump that should be ignored. */
const MAX_UNTRACKED_BYTES = 100 * 1024 * 1024;

/** Files that say which dependencies to install. */
const MANIFESTS = new Set([
  'package.json',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'requirements.txt',
  'pyproject.toml',
  'poetry.lock',
  'uv.lock',
  'Cargo.toml',
  'Cargo.lock',
  'go.mod',
  'go.sum',
  'Gemfile',
  'Gemfile.lock',
  'composer.json',
  'composer.lock',
]);

const MAX_FILES_NAMED = 3;

/** A few paths by name, then a count: "a.js, b.js, c.js and 4 more". */
function nameFiles(files) {
  if (files.length <= MAX_FILES_NAMED) return TextHelper.joinWithAnd(files);
  const rest = files.length - MAX_FILES_NAMED;
  return `${files.slice(0, MAX_FILES_NAMED).join(', ')} and ${rest} more`;
}

const itOrThem = (files) => TextHelper.pluralize(files.length, 'it', 'them');

const nameParked = ({ branch, headHash }) => branch ?? headHash.slice(0, 7);

const underWay = new Set();

/** Runs `change` unless the repository is already partway through a hotswap. */
async function exclusively(commonDir, change) {
  const key = path.resolve(commonDir).toLowerCase();
  if (underWay.has(key)) throw ApiError.gitFailure('A hotswap is already under way here.');
  underWay.add(key);
  try {
    return await change();
  } finally {
    underWay.delete(key);
  }
}

/** Fails while a merge or the like is paused in `folder`, as that can't be captured. */
async function assertSettled(folder, name) {
  const { operation, conflicted } = await getStatus(folder);
  if (operation) throw ApiError.gitFailure(`Finish or abort the ${operation} in ${name} first.`);
  if (conflicted.length > 0) {
    throw ApiError.gitFailure(`Resolve the conflicts in ${name} first.`);
  }
  const marker = (await runGit(folder, ['rev-parse', '--git-path', 'BISECT_LOG'])).trim();
  if (await FileSystemHelper.exists(path.resolve(folder, marker))) {
    throw ApiError.gitFailure(`Finish the bisect in ${name} first.`);
  }
}

/** `expected` are files that a hotswap hid itself. */
async function assertNothingHidden(folder, expected) {
  const hidden = (await listHiddenFiles(folder)).filter((file) => !expected.includes(file));
  if (hidden.length === 0) return;
  throw ApiError.gitFailure(
    `Git is told not to look at ${nameFiles(hidden)} here, so changes there could not be parked. ` +
      `Run git update-index --no-skip-worktree --no-assume-unchanged on ${itOrThem(hidden)} first.`,
  );
}

/** Captures `folder`, unless its untracked files come to too much to copy unasked. */
async function captureWithin(folder, name, { allowLargeUntracked = false, kept } = {}) {
  try {
    return await captureSnapshot(folder, {
      kept,
      maxUntrackedBytes: allowLargeUntracked ? undefined : MAX_UNTRACKED_BYTES,
    });
  } catch (error) {
    if (!(error instanceof UntrackedTooLarge)) throw error;
    const size = Math.round(error.bytes / (1024 * 1024));
    throw ApiError.hotswapTooLarge(
      `${name} has ${size} MB of untracked files, which a hotswap would copy into git. ` +
        'Add them to .gitignore if they are builds or data.',
    );
  }
}

/** What capturing the main working tree during a hotswap leaves out, as it was there before. */
const keptOf = (state) => [...(state?.ignored ?? []), ...envPathsOf(state)];

/** The folders a path is in, outermost first: a/b/c is in a and a/b. */
function parentsOf(filePath) {
  const parts = filePath.split('/');
  return parts.slice(1).map((_, index) => parts.slice(0, index + 1).join('/'));
}

/**
 * Fails if moving `folder` from one tree to another would overwrite a file ignored there,
 * such as a database that the other branch tracks, as git does without a word. `ignored` is
 * a list as listIgnored gives. `describe(files)` says what would be lost, and what to do.
 * Files in `omitted` aren't moved.
 */
async function assertIgnoredStay(folder, { ignored, from, to, omitted = [], describe }) {
  if (ignored.length === 0) return;
  const added = (await diffTrees(folder, from, to))
    .filter((change) => change.status === 'A' && !omitted.includes(change.path))
    .map((change) => change.path);
  if (added.length === 0) return;

  // Two names that differ only in case are one file on these.
  const isCaseless = process.platform === 'win32' || process.platform === 'darwin';
  const fold = (filePath) => (isCaseless ? filePath.toLowerCase() : filePath);
  const isIgnored = createPathMatcher(ignored.map(fold));
  const ignoredFiles = new Set(ignored.filter((entry) => !entry.endsWith('/')).map(fold));
  const addedFiles = new Set(added.map(fold));
  const inTheWay = new Set();

  for (const filePath of added) {
    const blockedBy = parentsOf(filePath).find((parent) => ignoredFiles.has(fold(parent)));
    if (blockedBy) {
      inTheWay.add(blockedBy);
    } else if (
      isIgnored(fold(filePath)) &&
      // In a folder that is ignored whole, only a file that is really there is in the way.
      (await FileSystemHelper.exists(path.join(folder, filePath)))
    ) {
      inTheWay.add(filePath);
    }
  }
  // A file can't go where a folder holding ignored ones is.
  for (const entry of ignored) {
    const isFolder = entry.endsWith('/');
    const folders = [...parentsOf(entry), ...(isFolder ? [entry.slice(0, -1)] : [])];
    const replaced = folders.find((parent) => addedFiles.has(fold(parent)));
    if (replaced) inTheWay.add(replaced);
  }
  if (inTheWay.size === 0) return;

  throw ApiError.hotswapBlocked(describe([...inTheWay]));
}

/** For ignored files in the main working tree that `name`'s would replace. */
const describeIgnoredHere = (name) => (files) => {
  const theOne = TextHelper.pluralize(files.length, 'the one', 'those');
  const they = TextHelper.pluralize(files.length, 'it', 'they');
  return (
    `It would replace your ${nameFiles(files)} with ${theOne} in ${name}. Git ignores yours, so ` +
    `${they} couldn't be brought back. Nothing was changed. To go ahead, move or rename yours ` +
    `first, or delete ${theOne} in ${name}.`
  );
};

/** For ignored files in the working tree `name` that those taken back there would replace. */
const describeIgnoredThere = (name) => (files) => {
  const theOne = TextHelper.pluralize(files.length, 'the one', 'those');
  const they = TextHelper.pluralize(files.length, 'it', 'they');
  return (
    `It would replace ${nameFiles(files)} in ${name} with ${theOne} here. Git ignores ` +
    `${itOrThem(files)} there, so ${they} couldn't be brought back. Nothing was changed. To go ` +
    `ahead, move or rename ${itOrThem(files)} in ${name} first.`
  );
};

/** Whether a local branch has the commit, so that leaving it behind loses nothing. */
async function isOnBranch(repoPath, hash) {
  const output = await runGit(repoPath, [
    'for-each-ref',
    '--count=1',
    '--contains',
    hash,
    'refs/heads',
  ]);
  return Boolean(output.trim());
}

/**
 * What was done in the main working tree since the hotswap that swapping back could lose,
 * as `{ files, commits }`. Going by what was put there, rather than by what is
 * uncommitted, leaves out changes that came along from the other working tree. In a
 * takeover the branch keeps its commits, but in a preview they may be on no branch.
 */
async function findEdits(repoPath, state, now) {
  const { placedTree, headHash } = state.source;
  const envEdits = await findEnvEdits(repoPath, state, now.workTree);
  let files = await diffTrees(repoPath, placedTree, now.workTree);
  if (now.headHash !== headHash) {
    // What has been committed since is not waiting on an answer.
    const uncommitted = await diffTrees(repoPath, now.headTree, now.workTree);
    const isUncommitted = createPathMatcher(uncommitted.map((change) => change.path));
    files = files.filter((change) => isUncommitted(change.path));
  }
  let commits = 0;
  if (state.mode === 'preview' && now.headHash !== headHash) {
    if (!(await isOnBranch(repoPath, now.headHash))) {
      const range = `${headHash}..${now.headHash}`;
      commits = Number(await runGit(repoPath, ['rev-list', '--count', range]));
    }
  }
  return { files: files.length + envEdits.length, commits };
}

const hasEdits = ({ files, commits }) => files + commits > 0;

const describeEdits = ({ files, commits }) =>
  TextHelper.joinWithAnd(
    [
      files > 0 && TextHelper.countOf(files, 'changed file'),
      commits > 0 && `${TextHelper.countOf(commits, 'commit')} on no branch`,
    ].filter(Boolean),
  );

/** The manifests and lockfiles that differ, as what is installed may no longer match them. */
async function findChangedManifests(repoPath, from, to) {
  return (await diffTrees(repoPath, from, to))
    .map((change) => change.path)
    .filter((filePath) => MANIFESTS.has(path.posix.basename(filePath)));
}

/**
 * Makes the main working tree what `to` captured, from what it is now, `from`, on `branch`
 * or else detached. Resolves with what is there afterwards, once every file is checked.
 *
 * The .env files of `state` are left to `putEnv`, those in `hidden` to be hidden from git.
 * They come last: until the index is in place, git could take one of its own for a change
 * to the other's.
 */
async function place(repoPath, { from, to, branch, state, hidden, putEnv }) {
  const omitted = envPathsOf(state);
  await moveToSnapshot(repoPath, from.workTree, to, { omitted, hidden });
  if (branch) await attachHead(repoPath, branch, from);
  else await detachHead(repoPath, to.headHash, from);
  await putEnv();

  const now = await captureSnapshot(repoPath, { kept: keptOf(state), exact: false });
  const trees = [from.workTree, to.workTree, now.workTree];
  const unmoved = await findUnmoved(
    repoPath,
    ...(await Promise.all(trees.map((tree) => omitFiles(repoPath, tree, omitted)))),
  );
  if (unmoved.length > 0) {
    throw ApiError.gitFailure(
      `${nameFiles(unmoved)} could not be replaced. Close whatever has ${itOrThem(unmoved)} open.`,
    );
  }
  return now;
}

/**
 * Where the parked work goes back to: its branch, or the commit it was on, detached, with
 * `detachedReason`, when the branch is no longer how it was left. Putting the changes on
 * a branch that has moved would look like undoing whatever it moved to.
 */
async function findWayBack(repoPath, parked) {
  const detached = (detachedReason) => ({ branch: null, to: parked, detachedReason });
  if (!parked.branch) return detached(null);

  const head = await readRef(repoPath, GitRefHelper.toLocalRef(parked.branch));
  if (!head) return detached(`${parked.branch} no longer exists`);
  const holder = (await getWorktrees(repoPath)).find(
    (worktree) => worktree.branch === parked.branch && !worktree.isCurrent,
  );
  if (holder) return detached(`${parked.branch} is now checked out in ${holder.path}`);
  if (head === parked.headHash) return { branch: parked.branch, to: parked, detachedReason: null };
  if (parked.hasChanges) return detached(`${parked.branch} has moved since`);
  return {
    branch: parked.branch,
    to: await snapshotOfCommit(repoPath, head),
    detachedReason: null,
  };
}

/**
 * Puts the parked work back in place of `from`, and ends the hotswap. Until every file is
 * seen to be back, the state and the parked work stay, so this can always be tried again.
 * `keepStrays` is as for restoreEnv.
 */
async function leave(repoPath, commonDir, state, from, { keepStrays = false } = {}) {
  const { branch, to, detachedReason } = await findWayBack(repoPath, state.parked);
  // Anything changed since it was captured shows up here, while nothing has moved yet.
  await checkMove(repoPath, from.workTree, to.workTree, { omitted: envPathsOf(state) });
  await writeHotswap(commonDir, { ...state, phase: 'leaving' });
  await place(repoPath, {
    from,
    to,
    branch,
    state,
    putEnv: () => restoreEnv(repoPath, commonDir, state.env ?? [], { keepStrays }),
  });

  const changedDependencyFiles = await findChangedManifests(repoPath, from.workTree, to.workTree);
  await clearHotswap(commonDir);
  await forgetEnv(commonDir, state.env ?? []);
  for (const ref of [PARKED_REF, SOURCE_REF]) await unpin(repoPath, ref);
  return {
    restoredBranch: branch,
    restoredCommit: to.headHash,
    detachedReason,
    changedDependencyFiles,
  };
}

/** The working tree at `folder`, or null once its folder is gone. */
async function findWorktree(repoPath, folder) {
  const worktrees = await getWorktrees(repoPath);
  const worktree = worktrees.find((candidate) => FileSystemHelper.isSame(candidate.path, folder));
  if (!worktree || !(await FileSystemHelper.isRepository(worktree.path))) return null;
  return worktree;
}

/**
 * Puts things right after a hotswap that was cut off partway, from whatever state it left.
 * What is in the main working tree may be neither one thing nor the other, so it is kept
 * under a ref rather than asked about.
 */
async function recover(repoPath, commonDir, state) {
  // Whose .env files are there is anyone's guess, so none of them are to end up in git.
  const now = await captureSnapshot(repoPath, { kept: keptOf(state), unread: envPathsOf(state) });
  await pinSnapshots(repoPath, LEFTOVER_REF, [now]);
  if (state.mode !== 'takeover') {
    return leave(repoPath, commonDir, state, now, { keepStrays: true });
  }

  // The other working tree's files were never touched, so it only needs its branch back.
  const { source } = state;
  if (now.branch === source.branch) await detachHead(repoPath, now.headHash, now);
  const worktree = await findWorktree(repoPath, source.worktreePath);
  if (worktree && !worktree.branch && worktree.head === source.headHash) {
    await attachHead(worktree.path, source.branch, { headHash: worktree.head });
  }
  const returned = { ...state, mode: 'preview' };
  await writeHotswap(commonDir, returned);
  return leave(repoPath, commonDir, returned, { ...now, branch: null }, { keepStrays: true });
}

/** Checks that files can be moved in the other working tree, and says what is wrong if not. */
async function assertCanPlaceIn(folder, name, from, to, omitted) {
  await assertIgnoredStay(folder, {
    ignored: await listIgnored(folder),
    from,
    to,
    omitted,
    describe: describeIgnoredThere(name),
  });
  try {
    await checkMove(folder, from, to, { omitted });
  } catch (error) {
    throw ApiError.gitFailure(
      `Some of the same files have changed in ${name} since the swap. Commit or discard them there first, or discard the edits made here.`,
      error.details,
    );
  }
}

/**
 * The .env files that moving files to the other working tree leaves alone there. One that
 * was added to git here since isn't among them, as that is a change like any other.
 */
async function findEnvToLeave(repoPath, state, now) {
  const paths = pathsToLeaveThere(state);
  if (paths.length === 0) return paths;
  const changes = await diffTrees(repoPath, state.source.placedTree, now.workTree);
  const added = new Set(
    changes.filter(({ status }) => status === 'A').map((change) => change.path),
  );
  return paths.filter((filePath) => !added.has(filePath));
}

/**
 * Takes the edits made during a preview to the working tree it is of, as unstaged changes.
 * Only the files edited here are written there, and none if any of them changed there too.
 */
async function carryFromPreview(repoPath, state, now) {
  const { worktreePath, worktreeName, placedTree } = state.source;
  const worktree = await findWorktree(repoPath, worktreePath);
  if (!worktree) {
    throw ApiError.gitFailure(
      `${worktreePath} is gone, so the edits can't be carried there. Commit them to a new branch or copy them elsewhere, or discard them.`,
    );
  }
  const omitted = await findEnvToLeave(repoPath, state, now);
  const envEdits = await findEnvEdits(repoPath, state, now.workTree);
  await assertCanCarryEnv(repoPath, worktree.path, worktreeName, envEdits);
  await assertCanPlaceIn(worktree.path, worktreeName, placedTree, now.workTree, omitted);
  await carryEnv(repoPath, worktree.path, envEdits);
  await moveFiles(worktree.path, placedTree, now.workTree, { omitted });
}

/**
 * Ends a takeover: gives the branch back to the working tree it came from, along with its
 * uncommitted changes as they are now, or with `discard`, without those made here. The
 * main working tree keeps its files, on a detached HEAD, and the state becomes a preview.
 */
async function giveBranchBack(repoPath, commonDir, state, now, { discard = false } = {}) {
  const { source } = state;
  const { branch, worktreeName } = source;
  const isOnIt = now.branch === branch;
  const worktree = await findWorktree(repoPath, source.worktreePath);
  const branchHead = await readRef(repoPath, GitRefHelper.toLocalRef(branch));
  // One that has checked something else out since has moved on, and is left to it.
  const canReturn = Boolean(worktree && !worktree.branch && branchHead);

  const envEdits = discard ? [] : await findEnvEdits(repoPath, state, now.workTree);
  if (!discard && (now.hasChanges || envEdits.length > 0) && !(canReturn && isOnIt)) {
    const reason = isOnIt
      ? `${worktreeName} is ${worktree ? 'on another branch now' : 'gone'}`
      : `${branch} is no longer checked out here`;
    throw ApiError.gitFailure(
      `${reason}, so the uncommitted changes can't go back to it. Commit or discard them first.`,
    );
  }

  let from = null;
  let to = null;
  const omitted = await findEnvToLeave(repoPath, state, now);
  if (canReturn) {
    const there = await captureSnapshot(worktree.path);
    if (there.headHash !== source.headHash && !(await isOnBranch(repoPath, there.headHash))) {
      throw ApiError.gitFailure(
        `${worktreeName} has commits of its own since the swap, on no branch. Create a branch for them there first.`,
      );
    }
    if (!discard && isOnIt) to = now;
    // Without a new commit, its own uncommitted changes are still there, as they were.
    else if (branchHead !== source.headHash) to = await snapshotOfCommit(repoPath, branchHead);
    // With nothing uncommitted there, any file may change. Otherwise only those it had.
    from = there.hasChanges ? source.workTree : there.workTree;
    await assertCanCarryEnv(repoPath, worktree.path, worktreeName, envEdits);
    if (to) await assertCanPlaceIn(worktree.path, worktreeName, from, to.workTree, omitted);
  }

  if (isOnIt) await detachHead(repoPath, now.headHash, now);
  if (canReturn) {
    try {
      await carryEnv(repoPath, worktree.path, envEdits);
      if (to) await moveToSnapshot(worktree.path, from, to, { omitted });
    } catch (error) {
      if (isOnIt) await attachHead(repoPath, branch, { headHash: now.headHash });
      throw error;
    }
    await attachHead(worktree.path, branch, { headHash: worktree.head });
  }

  const returned = {
    ...state,
    mode: 'preview',
    env: await markCarried(repoPath, state, envEdits),
    source: {
      ...source,
      headHash: now.headHash,
      hasChanges: now.hasChanges,
      workTree: now.workTree,
      placedTree: now.workTree,
    },
  };
  await pinSnapshots(repoPath, SOURCE_REF, [now]);
  await writeHotswap(commonDir, returned);
  return returned;
}

/**
 * Copies `incoming` into the main working tree, which is now as `from`. If that fails,
 * the parked work is put back, so the hotswap either happens in full or not at all. `env`
 * is from planEnv, and `lasting` has the .env files of any hotswap that this follows.
 */
async function enter(repoPath, commonDir, lasting, { from, incoming, env }) {
  const entries = await saveEnv(repoPath, commonDir, env.entries);
  const state = { ...lasting, env: entries };
  const { source } = state;
  const isTakeover = state.mode === 'takeover';
  await pinSnapshots(repoPath, SOURCE_REF, [incoming]);
  await writeHotswap(commonDir, { ...state, phase: 'entering' });
  try {
    if (isTakeover) await detachHead(source.worktreePath, incoming.headHash, incoming);
    const now = await place(repoPath, {
      from,
      to: incoming,
      branch: isTakeover ? source.branch : null,
      state,
      hidden: hiddenPathsOf(state),
      putEnv: () => placeEnv(repoPath, commonDir, { entries, contents: env.contents }),
    });
    // Programs running here may have added files of their own already, which aren't edits.
    await pinSnapshots(repoPath, SOURCE_REF, [incoming, now]);
    await writeHotswap(commonDir, {
      ...state,
      phase: 'active',
      env: settleEnv(entries),
      source: { ...source, placedTree: now.workTree },
    });
    await forgetEnv(commonDir, lasting.env ?? [], entries);
  } catch (error) {
    const parked = nameParked(state.parked);
    try {
      await recover(repoPath, commonDir, { ...state, phase: 'entering' });
    } catch (recoveryError) {
      throw ApiError.gitFailure(
        `Could not swap in ${source.worktreeName}, or put everything back. ${recoveryError.message} ` +
          `Your work on ${parked} is safe: swap back to try again.`,
        [error.message, recoveryError.details].filter(Boolean).join('\n'),
      );
    }
    await forgetEnv(commonDir, lasting.env ?? []);
    throw ApiError.gitFailure(
      `Could not swap in ${source.worktreeName}, so ${parked} was put back as it was. ${error.message}`,
      error.details,
    );
  }
}

const describeSource = (worktree, incoming) => ({
  worktreePath: worktree.path,
  worktreeName: worktree.name,
  branch: worktree.branch,
  headHash: incoming.headHash,
  hasChanges: incoming.hasChanges,
  // What it had when captured, and what was then put in the main working tree.
  workTree: incoming.workTree,
  placedTree: incoming.workTree,
});

function assertActive(state) {
  if (!state) throw ApiError.badRequest('Nothing is hotswapped here.');
  if (state.phase !== 'active') {
    throw ApiError.gitFailure('The last hotswap was interrupted. Swap back first.');
  }
}

/** The .git folder of the main working tree, which is the only one that can host. */
async function locateHost(repoPath) {
  const { commonDir, isLinked } = await locateGitDir(repoPath);
  if (isLinked) {
    throw ApiError.badRequest('Open the main working tree to hotswap. This one is linked to it.');
  }
  return commonDir;
}

/** The commands' answer: the hotswap as it is now, and the manifests that changed. */
async function describeEntered(repoPath, from, to) {
  return {
    hotswap: await getHotswapStatus(repoPath),
    changedDependencyFiles: await findChangedManifests(repoPath, from, to),
  };
}

/**
 * Works out what becomes of the .env files, as planEnv does, and checks that no other
 * ignored file is in the way. Those that differ stop this with HOTSWAP_ENV, so that the
 * client can ask, unless `choice` says whose to use.
 */
async function settleIgnored(
  repoPath,
  commonDir,
  { state, current, incoming, ignored, worktree, isSame, choice },
) {
  const env = await planEnv(repoPath, commonDir, {
    state,
    current,
    ignored,
    folder: worktree.path,
    incoming,
    isSame,
    choice,
  });
  // First, as there is no use in answering when this stops it either way.
  await assertIgnoredStay(repoPath, {
    ignored: [...new Set([...ignored, ...(state?.ignored ?? [])])],
    from: current.workTree,
    to: incoming.workTree,
    omitted: env.entries.map((entry) => entry.path),
    describe: describeIgnoredHere(worktree.name),
  });
  if (env.undecided.length > 0) {
    throw ApiError.hotswapEnv(
      `${nameFiles(env.undecided.map((file) => file.path))} in ${worktree.name} differs from what is here. Choose which to use.`,
      { files: env.undecided },
    );
  }
  return env;
}

async function refresh(
  repoPath,
  commonDir,
  state,
  { force = false, allowLargeUntracked = false, envChoice } = {},
) {
  const { worktreePath, worktreeName } = state.source;
  const worktree = await findWorktree(repoPath, worktreePath);
  if (!worktree) throw ApiError.gitFailure(`${worktreePath} is gone. Swap back instead.`);
  await Promise.all([
    assertSettled(repoPath, 'this repository'),
    assertSettled(worktree.path, worktreeName),
  ]);

  const [current, incoming, ignored] = await Promise.all([
    captureSnapshot(repoPath, { kept: keptOf(state) }),
    captureWithin(worktree.path, worktreeName, { allowLargeUntracked }),
    listIgnored(repoPath),
  ]);
  const edits = await findEdits(repoPath, state, current);
  if (!force && hasEdits(edits)) {
    throw ApiError.hotswapEdits(
      `This preview has ${describeEdits(edits)} of its own. Refreshing it from ${worktreeName} discards that.`,
      edits,
    );
  }

  const env = await settleIgnored(repoPath, commonDir, {
    state,
    current,
    incoming,
    ignored,
    worktree,
    isSame: true,
    choice: envChoice,
  });
  await enter(
    repoPath,
    commonDir,
    { ...state, source: describeSource(worktree, incoming) },
    { from: current, incoming, env },
  );
  return describeEntered(repoPath, current.workTree, incoming.workTree);
}

/** Parks the main working tree as `current`. Resolves with the parts of the state that last. */
async function park(repoPath, current, ignored) {
  // Only there if an earlier hotswap's state was lost, and then it may be all that is left.
  const stray = await readRef(repoPath, PARKED_REF);
  if (stray) {
    await renameRef(repoPath, PARKED_REF, `refs/gitty-up/hotswap/kept-${stray.slice(0, 12)}`);
  }
  await pinSnapshots(repoPath, PARKED_REF, [current]);

  const isParked = createPathMatcher(
    (await listTree(repoPath, current.workTree)).map((file) => file.path),
  );
  return {
    startedAt: new Date().toISOString(),
    hostPath: repoPath,
    parked: current,
    // What is ignored here may not be ignored over there, and is still not to be touched.
    ignored: ignored.filter((entry) => !isParked(entry)),
  };
}

/**
 * Swaps the working tree at `folder` into the main one, at `repoPath`. With one already
 * swapped in, that one is returned first, and the parked work stays parked. A working tree
 * without a branch has none to take over, so it is previewed.
 *
 * `envChoice` is whose .env files to use where the two differ, `mine` for those already here
 * or `theirs`. Without it, any that do stop this with HOTSWAP_ENV.
 *
 * Resolves with `{ hotswap, changedDependencyFiles }`.
 */
export async function swapInWorktree(
  repoPath,
  { folder, mode = 'preview', allowLargeUntracked = false, envChoice },
) {
  const commonDir = await locateHost(repoPath);
  return exclusively(commonDir, async () => {
    const worktree = await requireWorktree(repoPath, folder);
    const { name } = worktree;
    if (worktree.isCurrent || worktree.isMain) {
      throw ApiError.badRequest('That is the main working tree already.');
    }
    if (worktree.prunable || !(await FileSystemHelper.isRepository(worktree.path))) {
      throw ApiError.badRequest(`The folder of ${name} is gone.`);
    }
    if (!(await readRef(repoPath, 'HEAD'))) {
      throw ApiError.badRequest('Make a first commit here before hotswapping.');
    }

    let state = await readHotswap(commonDir);
    if (state) assertActive(state);
    const isSame = Boolean(
      state && FileSystemHelper.isSame(worktree.path, state.source.worktreePath),
    );
    if (isSame && mode === 'preview' && state.mode === 'preview') {
      return refresh(repoPath, commonDir, state, { allowLargeUntracked, envChoice });
    }
    if (isSame && mode === 'takeover' && state.mode === 'takeover') {
      return { hotswap: await getHotswapStatus(repoPath), changedDependencyFiles: [] };
    }

    await Promise.all([
      assertSettled(repoPath, 'this repository'),
      assertSettled(worktree.path, name),
      assertNothingHidden(repoPath, hiddenPathsOf(state)),
    ]);
    const [current, incoming, ignored] = await Promise.all([
      captureWithin(repoPath, 'This repository', { allowLargeUntracked, kept: keptOf(state) }),
      captureWithin(worktree.path, name, { allowLargeUntracked }),
      listIgnored(repoPath),
    ]);
    if (isSame && state.mode === 'takeover') {
      // With its branch back, what is left here is a preview of it already.
      await giveBranchBack(repoPath, commonDir, state, current);
      return { hotswap: await getHotswapStatus(repoPath), changedDependencyFiles: [] };
    }
    if (state?.mode === 'preview') {
      const edits = await findEdits(repoPath, state, current);
      if (hasEdits(edits)) {
        throw ApiError.hotswapEdits(
          `This preview has ${describeEdits(edits)} of its own. Swap back, or refresh to discard that, before going on to ${name}.`,
          edits,
        );
      }
    }

    const env = await settleIgnored(repoPath, commonDir, {
      state,
      current,
      incoming,
      ignored,
      worktree,
      isSame,
      choice: envChoice,
    });

    let from = current;
    if (state?.mode === 'takeover') {
      state = await giveBranchBack(repoPath, commonDir, state, current);
      from = { ...current, branch: null };
    }
    const lasting = state ?? (await park(repoPath, current, ignored));
    await enter(
      repoPath,
      commonDir,
      {
        ...lasting,
        mode: worktree.branch ? mode : 'preview',
        source: describeSource(worktree, incoming),
      },
      { from, incoming, env },
    );
    return describeEntered(repoPath, from.workTree, incoming.workTree);
  });
}

/**
 * Copies a previewed working tree again, as it is now. Edits made to the preview stop it
 * with HOTSWAP_EDITS, unless `force`, which drops them. `envChoice` is as for
 * swapInWorktree, but only for .env files that were not chosen between before.
 */
export async function refreshHotswapPreview(
  repoPath,
  { force = false, allowLargeUntracked, envChoice } = {},
) {
  const commonDir = await locateHost(repoPath);
  return exclusively(commonDir, async () => {
    const state = await readHotswap(commonDir);
    assertActive(state);
    if (state.mode !== 'preview') {
      throw ApiError.badRequest(
        `${state.source.branch} is checked out here, so there is nothing to refresh.`,
      );
    }
    return refresh(repoPath, commonDir, state, { force, allowLargeUntracked, envChoice });
  });
}

/**
 * Ends the hotswap and restores what was parked. `onChanges` says what becomes of edits
 * made here since: `carry` takes them to the working tree that was swapped in, and
 * `discard` drops them. Without it, edits stop this with HOTSWAP_EDITS, so that none are
 * ever dropped unasked.
 *
 * Resolves with `{ restoredBranch, restoredCommit, detachedReason, changedDependencyFiles }`,
 * where `restoredBranch` is null if the work came back on a detached HEAD.
 */
export async function swapOutWorktree(repoPath, { onChanges } = {}) {
  const commonDir = await locateHost(repoPath);
  return exclusively(commonDir, async () => {
    const state = await readHotswap(commonDir);
    if (!state) throw ApiError.badRequest('Nothing is hotswapped here.');
    if (state.phase !== 'active') return recover(repoPath, commonDir, state);

    await assertSettled(repoPath, 'this repository');
    const now = await captureSnapshot(repoPath, { kept: keptOf(state) });
    const edits = await findEdits(repoPath, state, now);
    if (!onChanges && hasEdits(edits)) {
      const verb = TextHelper.pluralize(edits.files || edits.commits, 'is', 'are');
      throw ApiError.hotswapEdits(
        `There ${verb} ${describeEdits(edits)} here since the swap. Choose whether to carry that back or discard it.`,
        edits,
      );
    }

    if (state.mode === 'takeover') {
      const discard = onChanges === 'discard';
      const returned = await giveBranchBack(repoPath, commonDir, state, now, { discard });
      return leave(repoPath, commonDir, returned, { ...now, branch: null });
    }
    if (onChanges === 'carry' && hasEdits(edits)) await carryFromPreview(repoPath, state, now);
    return leave(repoPath, commonDir, state, now);
  });
}

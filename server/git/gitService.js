import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ApiError } from '../errors.js';
import { AsyncHelper } from '../utils/AsyncHelper.js';
import { FileSystemHelper } from '../utils/FileSystemHelper.js';
import { HashHelper } from '../utils/HashHelper.js';
import { ImageHelper } from '../utils/ImageHelper.js';
import { TextHelper } from '../utils/TextHelper.js';
import { FindByHash, FindByTime } from './commitPosition.js';
import { GitRefHelper } from './GitRefHelper.js';
import { GraphLanes } from './graphLanes.js';
import {
  BRANCH_FORMAT,
  CHECKOUT_FORMAT,
  COMMIT_LOG_FLAGS,
  REFLOG_FORMAT,
  STASH_FORMAT,
  TAG_FORMAT,
  parseBranches,
  parseCheckouts,
  parseCommits,
  parseNameStatus,
  parseReflog,
  parseStashes,
  parseStatus,
  parseTags,
  parseWorktrees,
  stripConflictNotes,
} from './parsers.js';
import { findRemoteHost } from './hosts/index.js';
import {
  assertNotHotswapped,
  assertNotInHotswap,
  assertNotParked,
  getHotswapStatus,
  locateGitDir,
} from './hotswapState.js';
import { buildPatch } from './patch.js';
import {
  canCreatePullRequests,
  createPullRequest,
  describeRemoteHost,
  listPullRequests,
} from './pullRequests.js';
import {
  GIT_CONCURRENCY,
  NETWORK_TIMEOUT_MS,
  runGit,
  runGitOnPaths,
  streamGit,
} from './runGit.js';

const OPERATION_MARKERS = [
  { operation: 'rebase', marker: 'rebase-merge' },
  { operation: 'rebase', marker: 'rebase-apply' },
  { operation: 'merge', marker: 'MERGE_HEAD' },
  { operation: 'cherry-pick', marker: 'CHERRY_PICK_HEAD' },
  { operation: 'revert', marker: 'REVERT_HEAD' },
];

const PULL_MODE_FLAGS = { merge: '--no-rebase', rebase: '--rebase', 'ff-only': '--ff-only' };

// Far enough back to cover the branches anyone would call recent.
const MAX_CHECKOUT_ENTRIES = 2_000;

const HUNK_CONTEXT_LINES = 3;
// More lines than any file has, which makes a diff show the whole file.
const FULL_FILE_CONTEXT_LINES = 100_000_000;

/**
 * Pins down everything a user's config could change, so the output can be parsed and applied.
 * `ignoreWhitespace` leaves out changes to spaces and tabs, as `git diff -w` does. Such a
 * diff is only for reading: its lines can't be staged, as it doesn't match the file.
 */
const diffFlags = ({ fullFile = false, ignoreWhitespace = false } = {}) => [
  `--unified=${fullFile ? FULL_FILE_CONTEXT_LINES : HUNK_CONTEXT_LINES}`,
  ...(ignoreWhitespace ? ['--ignore-all-space'] : []),
  '--inter-hunk-context=0',
  '--no-color',
  '--no-ext-diff',
  '--src-prefix=a/',
  '--dst-prefix=b/',
];

/** Larger images than this aren't sent to be shown. */
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;

/** A ref that begins with "-" would be read by git as an option. */
function assertRef(ref) {
  if (typeof ref !== 'string' || !ref.trim() || ref.startsWith('-')) {
    throw ApiError.badRequest(`Invalid git ref: ${ref}`);
  }
}

async function assertValidBranchName(repoPath, name) {
  assertRef(name);
  try {
    await runGit(repoPath, ['check-ref-format', '--branch', name]);
  } catch {
    throw ApiError.badRequest(`"${name}" is not a valid branch name.`);
  }
}

async function assertValidTagName(repoPath, name) {
  assertRef(name);
  try {
    await runGit(repoPath, ['check-ref-format', GitRefHelper.toTagRef(name)]);
  } catch {
    throw ApiError.badRequest(`"${name}" is not a valid tag name.`);
  }
}

/** Resolves a user-supplied folder to the root of its working tree. */
export async function resolveWorkingTree(folderPath) {
  try {
    const topLevel = await runGit(folderPath, ['rev-parse', '--show-toplevel']);
    return path.resolve(topLevel.trim());
  } catch {
    throw ApiError.badRequest(`${folderPath} is not inside a git working tree.`);
  }
}

/** Clones into a new folder named `folderName` and resolves with its working tree. */
export async function clone(url, parentPath, folderName) {
  const target = path.join(parentPath, folderName);
  await runGit(parentPath, ['clone', '--', url, target], { timeout: NETWORK_TIMEOUT_MS });
  return resolveWorkingTree(target);
}

/** The repository's .git folder, where git keeps the state of a merge or rebase. */
async function getGitDir(repoPath) {
  return (await runGit(repoPath, ['rev-parse', '--absolute-git-dir'])).trim();
}

/** Whether `ref` names something that exists, such as a branch or HEAD's commit. */
async function refExists(repoPath, ref) {
  const output = await runGit(repoPath, ['rev-parse', '--verify', '--quiet', ref], {
    allowedExitCodes: [0, 1],
  });
  return Boolean(output.trim());
}

/** A commit's full message: its subject, then any body. */
async function readMessage(repoPath, hash) {
  return (await runGit(repoPath, ['log', '-1', '--format=%B', hash, '--'])).trim();
}

async function getOperation(repoPath) {
  const gitDir = await getGitDir(repoPath);
  for (const { operation, marker } of OPERATION_MARKERS) {
    if (await FileSystemHelper.exists(path.join(gitDir, marker))) return operation;
  }
  return null;
}

async function requireOperation(repoPath) {
  const operation = await getOperation(repoPath);
  if (!operation) {
    throw ApiError.gitFailure('There is no merge, rebase, cherry-pick or revert in progress.');
  }
  return operation;
}

export async function getStatus(repoPath) {
  const [output, operation, hotswap] = await Promise.all([
    runGit(repoPath, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']),
    getOperation(repoPath),
    getHotswapStatus(repoPath),
  ]);
  // A revert can be left for the user to word, so only these come with a message to start from.
  const operationMessage = ['merge', 'cherry-pick'].includes(operation)
    ? await readPreparedMessage(repoPath)
    : null;
  return { ...parseStatus(output), operation, operationMessage, hotswap };
}

/** The message git has ready for the merge, cherry-pick or revert in progress, or null. */
async function readPreparedMessage(repoPath) {
  const message = await readGitFile(await getGitDir(repoPath), 'MERGE_MSG');
  return (message && stripConflictNotes(message)) || null;
}

/** The checked out branch's name, or null on a detached HEAD. */
export async function getCurrentBranch(repoPath) {
  return (await runGit(repoPath, ['branch', '--show-current'])).trim() || null;
}

/** Whether a local branch of exactly this name exists. */
export async function hasLocalBranch(repoPath, name) {
  assertRef(name);
  return refExists(repoPath, GitRefHelper.toLocalRef(name));
}

async function getRemotes(repoPath) {
  return (await runGit(repoPath, ['remote'])).split('\n').filter(Boolean);
}

async function getDefaultRemote(repoPath) {
  return GitRefHelper.pickDefaultRemote(await getRemotes(repoPath));
}

/** The remotes a branch can be published to, and the one to offer first. */
export async function getRemoteOptions(repoPath) {
  const remotes = await getRemotes(repoPath);
  return { remotes, defaultRemote: GitRefHelper.pickDefaultRemote(remotes) };
}

async function getRemoteUrl(repoPath) {
  const remote = await getDefaultRemote(repoPath);
  if (!remote) return null;
  return (await runGit(repoPath, ['remote', 'get-url', remote])).trim();
}

export async function getPullRequests(repoPath) {
  return listPullRequests(repoPath, await getRemoteUrl(repoPath));
}

/**
 * The web page of pull request `number` on the default remote's host, or null when the
 * remote is on no host Gitty Up knows. Reads no network.
 */
export async function getPullRequestUrl(repoPath, number) {
  const remoteUrl = await getRemoteUrl(repoPath);
  const found = remoteUrl && findRemoteHost(remoteUrl);
  return found ? found.host.pullRequestUrl(found.repository, number) : null;
}

/**
 * Where commit `hash` can be seen on the web, as `{ url, hostName, remote, pushed }`: on
 * the first remote, the default one first, whose branches hold it, or else on the
 * default remote with `pushed` false, as the page would not be found until it is pushed.
 * Null when no remote is on a host Gitty Up knows. Reads no network, so `pushed` is as of
 * the last fetch.
 */
export async function getCommitLink(repoPath, hash) {
  if (typeof hash !== 'string' || !/^[0-9a-f]{4,64}$/i.test(hash)) {
    throw ApiError.badRequest(`Invalid commit: ${hash}`);
  }
  const fullHash = (
    await runGit(repoPath, ['rev-parse', '--verify', '--quiet', `${hash}^{commit}`]).catch(() => '')
  ).trim();
  if (!fullHash) throw ApiError.notFound(`Unknown commit: ${hash}`);

  const remotes = await getRemotes(repoPath);
  const urls = await Promise.all(
    remotes.map((remote) => runGit(repoPath, ['remote', 'get-url', remote]).catch(() => '')),
  );
  const defaultRemote = GitRefHelper.pickDefaultRemote(remotes);
  const hosted = remotes
    .map((remote, index) => ({ remote, found: findRemoteHost(urls[index].trim()) }))
    .filter(({ found }) => found)
    .sort((a, b) => Number(b.remote === defaultRemote) - Number(a.remote === defaultRemote));
  if (hosted.length === 0) return null;

  const holding = (
    await runGit(repoPath, ['for-each-ref', '--contains', fullHash, '--format=%(refname)', 'refs/remotes'])
  )
    .split('\n')
    .filter(Boolean);
  const holds = (remote) => holding.some((ref) => ref.startsWith(`refs/remotes/${remote}/`));
  const { remote, found } = hosted.find((candidate) => holds(candidate.remote)) ?? hosted[0];
  return {
    url: found.host.commitUrl(found.repository, fullHash),
    hostName: found.host.name,
    remote,
    pushed: holds(remote),
  };
}

/**
 * When the repository last fetched, as an ISO time, or null if it never has. Git touches
 * FETCH_HEAD on every fetch and pull, so its age says how stale the remote branches are.
 */
export async function getLastFetchTime(repoPath) {
  const fetchHead = (await runGit(repoPath, ['rev-parse', '--git-path', 'FETCH_HEAD'])).trim();
  const stats = await fs.stat(path.resolve(repoPath, fetchHead)).catch(() => null);
  return stats ? stats.mtime.toISOString() : null;
}

/**
 * The remotes on a hosting service Gitty Up can open pull requests on, as
 * `{ defaultRemote, hosts: { origin: { id, name, prefills } } }`. Reads no network.
 */
export async function getRemoteHosts(repoPath) {
  const remotes = await getRemotes(repoPath);
  const urls = await Promise.all(
    remotes.map((remote) => runGit(repoPath, ['remote', 'get-url', remote]).catch(() => '')),
  );
  const hosts = {};
  remotes.forEach((remote, index) => {
    const host = describeRemoteHost(urls[index].trim());
    if (host) hosts[remote] = host;
  });
  return { defaultRemote: GitRefHelper.pickDefaultRemote(remotes), hosts };
}

/**
 * Where a pull request for `branch` would come from: the remote it is on and its name
 * there, whether it is pushed, and how many commits it has that its upstream does not.
 * A remote branch, such as origin/topic, is on its remote already. A local one with no
 * upstream would be pushed to the default remote under its own name.
 */
async function findPullRequestHead(repoPath, { branch, remote: isRemote = false }) {
  assertRef(branch);
  const [{ local, remote }, remotes] = await Promise.all([
    listBranchRefs(repoPath),
    getRemotes(repoPath),
  ]);

  if (isRemote) {
    const found = remote.find(({ name }) => name === branch);
    if (!found?.remote) throw ApiError.notFound(`There is no remote branch ${branch}.`);
    return {
      remote: found.remote,
      headName: found.localName,
      ref: GitRefHelper.toRemoteRef(found.name),
      pushed: true,
      ahead: 0,
    };
  }

  const found = local.find(({ name }) => name === branch);
  if (!found) throw ApiError.notFound(`There is no branch ${branch}.`);
  const ref = GitRefHelper.toLocalRef(branch);
  if (found.upstream && !found.upstreamGone) {
    const upstream = GitRefHelper.splitRemoteName(found.upstream, remotes);
    if (upstream.remote) {
      return {
        remote: upstream.remote,
        headName: upstream.localName,
        ref,
        pushed: true,
        ahead: found.ahead,
      };
    }
  }
  return {
    remote: GitRefHelper.pickDefaultRemote(remotes),
    headName: branch,
    ref,
    pushed: false,
    ahead: 0,
  };
}

async function getRemoteUrlOf(repoPath, remote) {
  return (await runGit(repoPath, ['remote', 'get-url', remote])).trim();
}

// Enough for a description anyone would read through.
const MAX_DRAFT_COMMITS = 50;

/**
 * What a new pull request for `branch` starts out as: the branches it could go into on
 * the same remote, the one to offer (the remote's default branch, else main or master),
 * and a title and description from the commits it would bring in. `base` picks another
 * branch to work those out against.
 */
export async function getPullRequestDraft(repoPath, { branch, remote: isRemote, base }) {
  const head = await findPullRequestHead(repoPath, { branch, remote: isRemote });
  if (!head.remote) throw ApiError.gitFailure('This repository has no remote.');
  const remoteUrl = await getRemoteUrlOf(repoPath, head.remote);
  const host = describeRemoteHost(remoteUrl);
  if (!host) {
    throw ApiError.badRequest(`Gitty Up cannot open pull requests on ${head.remote}.`);
  }

  const { remote: remoteBranches } = await listBranchRefs(repoPath);
  const bases = remoteBranches
    .filter(
      (candidate) => candidate.remote === head.remote && candidate.localName !== head.headName,
    )
    .map(({ localName }) => localName);
  const remoteDefault = await remoteDefaultBranch(repoPath, head.remote);
  const defaultBase =
    (bases.includes(remoteDefault) ? remoteDefault : null) ??
    GitRefHelper.pickMainBranch(bases) ??
    bases[0] ??
    null;
  if (base !== undefined) assertRef(base);
  const chosenBase = base ?? defaultBase;

  const subjects =
    chosenBase && bases.includes(chosenBase)
      ? (
          await runGit(repoPath, [
            'log',
            '--no-merges',
            '--format=%s',
            `--max-count=${MAX_DRAFT_COMMITS}`,
            `${GitRefHelper.toRemoteRef(`${head.remote}/${chosenBase}`)}..${head.ref}`,
            '--',
          ])
        )
          .split('\n')
          .filter(Boolean)
      : [];

  return {
    branch,
    remote: head.remote,
    headName: head.headName,
    pushed: head.pushed,
    ahead: head.ahead,
    host: { ...host, canCreate: await canCreatePullRequests(repoPath, remoteUrl) },
    bases,
    defaultBase,
    base: chosenBase,
    commitCount: subjects.length,
    // The newest commit names it, and the description lists them all, oldest first.
    title: subjects[0] ?? head.headName,
    body: subjects
      .toReversed()
      .map((subject) => `- ${subject}`)
      .join('\n'),
  };
}

/**
 * Opens a pull request for `branch` into `base` on the remote it is pushed to: on the
 * host, where its API allows, or else by giving the page that starts it. See
 * createPullRequest in pullRequests.js. A branch that isn't on its remote is refused,
 * as this never pushes.
 */
export async function openPullRequest(
  repoPath,
  { branch, remote: isRemote, base, title, body = '', draft = false },
) {
  const head = await findPullRequestHead(repoPath, { branch, remote: isRemote });
  if (!head.pushed) {
    throw ApiError.gitFailure(`Push ${branch} before opening a pull request for it.`);
  }
  assertRef(base);
  if (base === head.headName) {
    throw ApiError.badRequest('A pull request needs a base branch other than its own.');
  }
  return createPullRequest(repoPath, await getRemoteUrlOf(repoPath, head.remote), {
    base,
    head: head.headName,
    title,
    body,
    draft,
  });
}

/** When each branch was last checked out or left. A repository with no commits has no reflog. */
async function getCheckouts(repoPath) {
  const output = await runGit(
    repoPath,
    [
      'reflog',
      'show',
      '--date=unix',
      `--format=${CHECKOUT_FORMAT}`,
      `--max-count=${MAX_CHECKOUT_ENTRIES}`,
    ],
    { allowedExitCodes: [0, 128] },
  );
  return parseCheckouts(output);
}

/**
 * The local and remote branches, without when each was last checked out. Reading the
 * reflog for that only matters to the sidebar's sort, so lookups and checks use this.
 */
async function listBranchRefs(repoPath) {
  const [output, remotes] = await Promise.all([
    runGit(repoPath, ['for-each-ref', `--format=${BRANCH_FORMAT}`, 'refs/heads', 'refs/remotes']),
    getRemotes(repoPath),
  ]);
  return parseBranches(output, remotes);
}

/** Just the names of the local branches, which is all a group-wide count needs. */
export async function listLocalBranchNames(repoPath) {
  // The full name, as the short one becomes heads/x when a tag is also called x.
  const output = await runGit(repoPath, ['for-each-ref', '--format=%(refname)', 'refs/heads']);
  return output.split('\n').filter(Boolean).map(GitRefHelper.fromLocalRef);
}

/** Every branch, each with `lastCheckout`, for showing and sorting the branch list. */
export async function getBranches(repoPath) {
  const [{ local, remote }, checkouts] = await Promise.all([
    listBranchRefs(repoPath),
    getCheckouts(repoPath),
  ]);
  return {
    local: local.map((branch) => ({
      ...branch,
      lastCheckout: checkouts.get(branch.name) ?? null,
    })),
    // A remote branch is worked on through its local copy.
    remote: remote.map((branch) => ({
      ...branch,
      lastCheckout: checkouts.get(branch.localName) ?? null,
    })),
  };
}

/**
 * What makes git log walk one history in one order, so a commit's place in it is the same
 * whatever is read about it. `allBranches` walks every branch and tag instead of `ref`,
 * and `revisions` walks exactly those. They go in over stdin, as there can be hundreds.
 */
function historyWalk({ ref = 'HEAD', allBranches = false, revisions }) {
  assertRef(ref);
  const walk = allBranches ? ['--branches', '--remotes', '--tags', 'HEAD'] : [ref];
  return {
    args: (...flags) => ['log', '--date-order', ...flags, ...(revisions ? ['--stdin'] : walk), '--'],
    input: revisions?.join('\n'),
  };
}

/**
 * Lists commits, newest first, always with children before their parents, which the
 * client's git tree relies on. See historyWalk for which ones.
 */
export async function getCommits(
  repoPath,
  { ref, allBranches, revisions, limit = 100, skip = 0 } = {},
) {
  const { args, input } = historyWalk({ ref, allBranches, revisions });
  // A repository with no commits yet has no history, and git log would fail on it.
  if (!(await refExists(repoPath, 'HEAD'))) return [];
  const [output, remotes] = await Promise.all([
    runGit(repoPath, args(...COMMIT_LOG_FLAGS, `--max-count=${limit}`, `--skip=${skip}`), {
      input,
    }),
    getRemotes(repoPath),
  ]);
  return parseCommits(output, remotes);
}

/**
 * Goes over the same commits as getCommits, in the same order, reading only what places
 * them. Calls `onCommit({ hash, parents, date }, index)` for each, up to `limit` of them,
 * until it returns true. Nothing is kept, so this can cover a history of any length.
 */
export async function walkHistory(repoPath, { limit, ...history }, onCommit) {
  const { args, input } = historyWalk(history);
  if (limit === 0 || !(await refExists(repoPath, 'HEAD'))) return;
  const flags = ['--format=%H%x00%P%x00%aI', ...(limit ? [`--max-count=${limit}`] : [])];
  let index = 0;
  await streamGit(
    repoPath,
    args(...flags),
    (line) => {
      const [hash, parents, date] = line.split('\0');
      const isDone = onCommit({ hash, parents: parents ? parents.split(' ') : [], date }, index);
      index += 1;
      return isDone;
    },
    { input },
  );
}

/** Where the git tree stands after the first `skip` commits of a history: see GraphLanes. */
export async function getGraphLanes(repoPath, { skip = 0, ...history } = {}) {
  const lanes = new GraphLanes();
  await walkHistory(repoPath, { ...history, limit: skip }, ({ hash, parents }) => {
    lanes.pass(hash, parents);
  });
  return lanes.toJSON();
}

/** The commit a branch (main or origin/main) or a tag is on, or null when there is none. */
export async function resolveLabel(repoPath, { branch, tag }) {
  const refs = tag
    ? [GitRefHelper.toTagRef(tag)]
    : [GitRefHelper.toLocalRef(branch), GitRefHelper.toRemoteRef(branch)];
  for (const ref of refs) {
    const output = await runGit(
      repoPath,
      ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`],
      { allowedExitCodes: [0, 1, 128] },
    );
    if (output.trim()) return output.trim();
  }
  return null;
}

/**
 * Finds how far down a history a commit is, without listing what is above it, so the page
 * can load just the commits around it. Give `time`, in milliseconds, for the last commit
 * made by then, or a `branch` or `tag` for the one it is on.
 *
 * Answers `{ index, hash, reached }`, where `reached` is false when the history has nothing
 * as old as `time` and this is its oldest commit. Null when there is no such commit.
 */
export async function locateCommit(repoPath, { time, branch, tag, ...history } = {}) {
  let search;
  if (time !== undefined) {
    search = new FindByTime(time);
  } else {
    const hash = await resolveLabel(repoPath, { branch, tag });
    if (!hash) return null;
    search = new FindByHash([hash]);
  }
  await walkHistory(repoPath, history, (commit, index) => search.pass(commit, index));
  return search.result;
}

/**
 * What the repositories page shows about a repository. `hotswappedTo` names the working
 * tree swapped into it, if any.
 */
export async function getSummary(repoPath) {
  const [status, commits, branches, remoteUrl, isWorktree] = await Promise.all([
    getStatus(repoPath),
    getCommits(repoPath, { limit: 1 }),
    listBranchRefs(repoPath),
    getRemoteUrl(repoPath),
    isLinkedWorktree(repoPath),
  ]);
  // A file both staged and unstaged counts once.
  const changedPaths = [...status.staged, ...status.unstaged, ...status.conflicted].map(
    (file) => file.path,
  );
  return {
    branch: status.branch,
    detached: status.detached,
    upstream: status.upstream,
    ahead: status.ahead,
    behind: status.behind,
    changeCount: new Set(changedPaths).size,
    branchCount: branches.local.length,
    lastCommit: commits[0] ?? null,
    remoteUrl,
    isWorktree,
    hotswappedTo: status.hotswap.isHost ? status.hotswap.source.worktreeName : null,
  };
}

/**
 * Whether the folder is a working tree added with `git worktree add`, rather than a
 * repository's main one.
 */
export async function isLinkedWorktree(repoPath) {
  return (await locateGitDir(repoPath)).isLinked;
}

/** The repository's tags, newest first, with the commit each points at. */
export async function getTags(repoPath) {
  return parseTags(
    await runGit(repoPath, [
      'for-each-ref',
      '--sort=-creatordate',
      `--format=${TAG_FORMAT}`,
      'refs/tags',
    ]),
  );
}

export async function getStashes(repoPath) {
  return parseStashes(await runGit(repoPath, ['stash', 'list', `--format=${STASH_FORMAT}`]));
}

const MAX_REFLOG_ENTRIES = 5_000;

/**
 * The reflog of `ref`, newest first: HEAD's, or a local branch's, by name or as
 * refs/heads/<name>. Each entry says whether its commit is `reachable`, still on a
 * branch, remote branch or tag. The ones that are not are the lost work, such as commits
 * left behind by a reset or amend. A deleted branch's own reflog goes with it, but HEAD's
 * still lists the commits that were checked out or made on it.
 *
 * Reachability costs one command however long the list is. `rev-list` walks back from the
 * entries' commits, stopping wherever it meets a ref, so it lists only commits no ref
 * reaches. An entry is lost when its commit is among them. Commits whose objects are gone
 * (garbage collected) are skipped by `--ignore-missing`, and so show as reachable.
 */
export async function getReflog(repoPath, { ref = 'HEAD', limit = 200 } = {}) {
  assertRef(ref);
  const max = Math.min(Math.max(Number.parseInt(limit, 10) || 200, 1), MAX_REFLOG_ENTRIES);
  const isHead = ref === 'HEAD';
  const branch = ref.replace(/^refs\/heads\//, '');
  const fullRef = isHead ? 'HEAD' : GitRefHelper.toLocalRef(branch);
  if (!isHead) {
    assertRef(branch);
    if (!(await refExists(repoPath, fullRef))) {
      throw ApiError.notFound(`There is no branch called ${branch}.`);
    }
  } else if (!(await refExists(repoPath, 'HEAD'))) {
    return [];
  }

  const output = await runGit(repoPath, [
    'log',
    '-g',
    '--date=iso-strict',
    `--format=${REFLOG_FORMAT}`,
    `--max-count=${max}`,
    fullRef,
    '--',
  ]);
  const entries = parseReflog(output, isHead ? 'HEAD' : branch);
  if (entries.length === 0) return entries;

  const unique = [...new Set(entries.map(({ hash }) => hash))];
  const listed = await runGit(
    repoPath,
    [
      'rev-list',
      '--ignore-missing',
      // Everything a ref reaches is hidden. The second --not makes the entries' own
      // commits the ones to list again.
      '--not',
      '--branches',
      '--remotes',
      '--tags',
      '--not',
      '--stdin',
    ],
    { input: unique.join('\n') },
  );
  const lost = new Set(listed.split('\n').filter(Boolean));
  return entries.map((entry) => ({ ...entry, reachable: !lost.has(entry.hash) }));
}

export async function getDiff(
  repoPath,
  { filePath, staged = false, untracked = false, fullFile = false, ignoreWhitespace = false },
) {
  const flags = diffFlags({ fullFile, ignoreWhitespace });
  if (untracked) {
    // Comparing against the null device is how git shows a brand-new file.
    // It exits 1 because the two sides differ.
    return runGit(repoPath, ['diff', ...flags, '--no-index', '--', '/dev/null', filePath], {
      allowedExitCodes: [0, 1],
    });
  }
  const area = staged ? ['--cached'] : [];
  return runGitOnPaths(repoPath, ['diff', ...flags, ...area, '--', filePath]);
}

/** A hash from a request. It goes to git as an argument, so it must be nothing else. */
function assertCommitHash(hash) {
  if (!/^[0-9a-f]{7,64}$/i.test(hash)) throw ApiError.badRequest(`Invalid commit: ${hash}`);
}

/**
 * The arguments that make `git diff-tree` show one commit's own changes. A merge is
 * compared with its first parent, which shows what it brought into that branch.
 */
const commitRange = ({ hash, parents }) =>
  parents.length > 0 ? [parents[0], hash] : ['--root', hash];

async function readCommit(repoPath, hash) {
  assertCommitHash(hash);
  const output = await runGit(repoPath, ['log', '-1', ...COMMIT_LOG_FLAGS, hash, '--']);
  return parseCommits(output)[0];
}

export async function getCommitDetails(repoPath, hash) {
  const commit = await readCommit(repoPath, hash);
  const [message, files] = await Promise.all([
    readMessage(repoPath, hash),
    runGit(repoPath, [
      'diff-tree',
      '-r',
      '-M',
      '--no-commit-id',
      '--name-status',
      '-z',
      ...commitRange(commit),
    ]),
  ]);
  return { ...commit, message, files: parseNameStatus(files) };
}

export async function getCommitDiff(
  repoPath,
  { hash, filePath, originalPath, fullFile = false, ignoreWhitespace = false },
) {
  const commit = await readCommit(repoPath, hash);
  return runGitOnPaths(repoPath, [
    'diff-tree',
    '-p',
    '-M',
    '--no-commit-id',
    ...diffFlags({ fullFile, ignoreWhitespace }),
    ...commitRange(commit),
    '--',
    // A rename only shows as one when git can see both of its paths.
    ...(originalPath ? [originalPath] : []),
    filePath,
  ]);
}

function requireImageType(filePath) {
  const type = ImageHelper.typeOf(filePath);
  if (!type) throw ApiError.badRequest(`${filePath} is not an image that can be shown.`);
  return type;
}

/** An image to send, as `{ type, size, data }` with base64 `data`, left null when too large. */
const toImage = (type, content) => ({
  type,
  size: content.length,
  data: content.length <= MAX_IMAGE_BYTES ? content.toString('base64') : null,
});

/**
 * The image at a `revision`: a commit, or ":" and a number for a stage of the index, where
 * 0 is what is staged. Null where there is no such file. It is converted as a checkout would, which is what fetches one kept in LFS.
 */
async function readImageAt(repoPath, revision, filePath) {
  const type = requireImageType(filePath);
  const object = `${revision}:${filePath}`;
  if (!(await refExists(repoPath, object))) return null;
  // Asked first, as git gives up on output past its limit, however it would be shown.
  const size = Number(await runGit(repoPath, ['cat-file', '-s', object]));
  if (size > MAX_IMAGE_BYTES) return { type, size, data: null };
  return toImage(
    type,
    await runGit(repoPath, ['cat-file', '--filters', object], { encoding: 'buffer' }),
  );
}

async function readWorkingImage(repoPath, filePath) {
  const type = requireImageType(filePath);
  const target = workingFilePath(repoPath, filePath);
  const stats = await fs.stat(target).catch(() => null);
  if (!stats?.isFile()) return null;
  if (stats.size > MAX_IMAGE_BYTES) return { type, size: stats.size, data: null };
  return toImage(type, await fs.readFile(target));
}

/**
 * Both versions of an uncommitted image, as `{ before, after }`, to show in place of its
 * diff. Either is null where the file did not exist.
 */
export async function getImage(repoPath, { filePath, staged = false }) {
  if (!staged) {
    const [inIndex, after] = await Promise.all([
      readImageAt(repoPath, ':0', filePath),
      readWorkingImage(repoPath, filePath),
    ]);
    // While in conflict a file has no staged version, but this side's is stage 2.
    return { before: inIndex ?? (await readImageAt(repoPath, ':2', filePath)), after };
  }
  const status = await getStatus(repoPath);
  const entry = status.staged.find((file) => file.path === filePath);
  const [before, after] = await Promise.all([
    status.headHash ? readImageAt(repoPath, 'HEAD', entry?.originalPath ?? filePath) : null,
    readImageAt(repoPath, ':0', filePath),
  ]);
  return { before, after };
}

/** Both versions of an image a commit changed: see getImage. */
export async function getCommitImage(repoPath, { hash, filePath, originalPath }) {
  const { parents } = await readCommit(repoPath, hash);
  const [before, after] = await Promise.all([
    parents.length > 0 ? readImageAt(repoPath, parents[0], originalPath ?? filePath) : null,
    readImageAt(repoPath, hash, filePath),
  ]);
  return { before, after };
}

/** Identifies one exact diff, so a selection can't land on lines that have since moved. */
export function hashDiff(diff) {
  return HashHelper.sha256(diff);
}

/**
 * Stages or, when `staged`, unstages some lines of a file's diff. `lines` are line
 * indexes into the diff that `hash` identifies. Only the index changes.
 */
export async function stageLines(repoPath, { lines, hash, ...diffOptions }) {
  // Always the exact diff: one that ignores whitespace can't be applied.
  const diff = await getDiff(repoPath, { ...diffOptions, ignoreWhitespace: false });
  if (hashDiff(diff) !== hash) {
    throw ApiError.gitFailure('This file has changed. Check the updated diff, then try again.');
  }

  const reverse = diffOptions.staged === true;
  const patch = buildPatch(diff, lines, { reverse });
  if (!patch) throw ApiError.badRequest('Select at least one changed line.');

  await runGit(
    repoPath,
    ['apply', '--cached', '--whitespace=nowarn', ...(reverse ? ['--reverse'] : []), '-'],
    { input: patch },
  );
}

/**
 * Throws away some lines of a file's unstaged changes, putting them back as they are in
 * the index. `lines` are line indexes into the unstaged diff that `hash` identifies. Only
 * the working tree changes: what is staged stays.
 */
export async function discardLines(repoPath, { lines, hash, ...diffOptions }) {
  const options = { ...diffOptions, staged: false, ignoreWhitespace: false };
  const diff = await getDiff(repoPath, options);
  if (hashDiff(diff) !== hash) {
    throw ApiError.gitFailure('This file has changed. Check the updated diff, then try again.');
  }

  // Built against the working tree, the side that keeps the lines, then applied backwards.
  const patch = buildPatch(diff, lines, { reverse: true });
  if (!patch) throw ApiError.badRequest('Select at least one changed line.');

  const backup = await withBackup(repoPath, [diffOptions.filePath], () =>
    runGit(repoPath, ['apply', '--whitespace=nowarn', '--reverse', '-'], { input: patch }),
  );
  return { backup };
}

/** Turns a failed command into a clearer error when it stopped on conflicts. */
async function reportingConflicts(
  repoPath,
  action,
  nextStep = 'Resolve them, then continue or abort.',
) {
  try {
    return await action();
  } catch (error) {
    const { conflicted } = await getStatus(repoPath);
    if (conflicted.length === 0) throw error;
    const files = TextHelper.countOf(conflicted.length, 'file');
    throw ApiError.conflicts(`Stopped with conflicts in ${files}. ${nextStep}`, error.details);
  }
}

/** Every ref and the commit it points at, to tell whether a fetch brought anything. */
function readRefs(repoPath) {
  return runGit(repoPath, ['for-each-ref', '--format=%(objectname) %(refname)']);
}

/**
 * Fetches from every remote. `changed` is false when no branch or tag moved, so the
 * client can skip rereading a repository that the fetch left as it was.
 */
export async function fetchAll(repoPath) {
  const before = await readRefs(repoPath);
  await runGit(repoPath, ['fetch', '--all', '--prune'], { timeout: NETWORK_TIMEOUT_MS });
  return { changed: (await readRefs(repoPath)) !== before };
}

/**
 * Pulls into the checked out branch from its upstream, or with `from`, from that remote
 * branch instead, by its full name such as origin/topic. A branch made from origin/main
 * tracks main, so pulling origin/topic into it has to be asked for by name.
 */
export async function pull(repoPath, { mode = 'merge', from } = {}) {
  const flag = PULL_MODE_FLAGS[mode];
  if (!flag) throw ApiError.badRequest(`Unknown pull mode: ${mode}`);
  const source = from === undefined ? [] : await findPullSource(repoPath, from);
  await reportingConflicts(repoPath, () =>
    runGit(repoPath, ['pull', flag, ...source], { timeout: NETWORK_TIMEOUT_MS }),
  );
}

/** The remote and branch git pull takes for a remote branch named as origin/topic. */
async function findPullSource(repoPath, name) {
  const { remote: remoteBranches } = await listBranchRefs(repoPath);
  const target = remoteBranches.find((candidate) => candidate.name === name);
  if (!target?.remote) throw ApiError.badRequest(`Unknown remote branch: ${name}`);
  return [target.remote, GitRefHelper.toLocalRef(target.localName)];
}

/** Whether a remote branch, named as origin/topic, is known here. */
export async function hasRemoteBranch(repoPath, name) {
  const { remote } = await listBranchRefs(repoPath);
  return remote.some((candidate) => candidate.name === name);
}

async function resolvePushRemote(repoPath, requested) {
  const { remotes, defaultRemote } = await getRemoteOptions(repoPath);
  if (requested !== undefined && !remotes.includes(requested)) {
    throw ApiError.badRequest(`Unknown remote: ${requested}`);
  }
  const remote = requested ?? defaultRemote;
  if (!remote) throw ApiError.gitFailure('This repository has no remote to push to.');
  return remote;
}

/** The branch a remote's HEAD points at, such as main, or null if it doesn't say. */
async function remoteDefaultBranch(repoPath, remote) {
  const output = await runGit(
    repoPath,
    ['symbolic-ref', '--quiet', '--short', `refs/remotes/${remote}/HEAD`],
    { allowedExitCodes: [0, 1, 128] },
  );
  const name = output.trim();
  return name.startsWith(`${remote}/`) ? name.slice(remote.length + 1) : null;
}

/**
 * Whether an upstream named differently from its branch looks taken by mistake rather
 * than chosen: a branch made from origin/main tracks main, which belongs to the local
 * main branch and is the remote's default. A name chosen when publishing, as in
 * topic → shared/topic, is neither, and is pushed to as usual.
 */
async function isOtherBranchesUpstream(repoPath, { branch, remote, upstreamName }) {
  if (upstreamName === branch) return false;
  if (await hasLocalBranch(repoPath, upstreamName)) return true;
  return remote !== '.' && (await remoteDefaultBranch(repoPath, remote)) === upstreamName;
}

/**
 * Pushes the current branch. Naming `upstreamName` publishes it under that name, as does
 * having no upstream at all, which uses the branch's own name.
 *
 * A branch tracking a remote branch that belongs to another, such as feature tracking
 * origin/main, is refused with UPSTREAM_MISMATCH rather than pushed into main. Pushing
 * there anyway takes `toUpstream`, and pushing to its own name takes `upstreamName`.
 */
export async function push(
  repoPath,
  { force = false, remote, upstreamName, toUpstream = false } = {},
) {
  const { branch, upstream } = await getStatus(repoPath);
  if (!branch) throw ApiError.gitFailure('Check out a branch before pushing.');
  if (upstreamName !== undefined) await assertValidBranchName(repoPath, upstreamName);

  const args = ['push', ...(force ? ['--force-with-lease'] : [])];
  if (!upstream || upstreamName !== undefined) {
    const target = await resolvePushRemote(repoPath, remote);
    args.push('--set-upstream', target, `HEAD:${GitRefHelper.toLocalRef(upstreamName ?? branch)}`);
  } else {
    const [merge, trackedRemote] = await Promise.all(
      ['merge', 'remote'].map((key) =>
        runGit(repoPath, ['config', `branch.${branch}.${key}`]).then((value) => value.trim()),
      ),
    );
    if (merge !== GitRefHelper.toLocalRef(branch)) {
      const mismatch = { branch, remote: trackedRemote, upstreamName: GitRefHelper.fromLocalRef(merge) };
      if (!toUpstream && (await isOtherBranchesUpstream(repoPath, mismatch))) {
        throw ApiError.upstreamMismatch(
          `${branch} tracks ${upstream}, so pushing would update ${upstream} instead of a branch of its own.`,
          mismatch,
        );
      }
      // By default git refuses to push to an upstream named differently from the branch.
      args.unshift('-c', 'push.default=upstream');
    }
  }
  await runGit(repoPath, args, { timeout: NETWORK_TIMEOUT_MS });
}

export async function checkout(repoPath, { branch, remote = false }) {
  assertRef(branch);
  await assertNotHotswapped(repoPath, 'checking out another branch');
  // Only the main working tree is kept from switching, but any of them could take the branch.
  if (!remote) await assertNotParked(repoPath, branch, 'checking it out here');
  if (!remote) {
    await runGit(repoPath, ['switch', branch]);
    return;
  }

  const branches = await listBranchRefs(repoPath);
  const target = branches.remote.find((candidate) => candidate.name === branch);
  if (!target) throw ApiError.badRequest(`Unknown remote branch: ${branch}`);

  await assertNotParked(repoPath, target.localName, 'checking it out here');
  const hasLocalCopy = branches.local.some((candidate) => candidate.name === target.localName);
  await runGit(
    repoPath,
    hasLocalCopy ? ['switch', target.localName] : ['switch', '--track', branch],
  );
}

export async function createBranch(repoPath, { name, startPoint = 'HEAD', switchTo = true }) {
  await assertValidBranchName(repoPath, name);
  assertRef(startPoint);
  if (switchTo) await assertNotHotswapped(repoPath, 'switching to a new branch');
  await runGit(
    repoPath,
    switchTo ? ['switch', '--create', name, startPoint] : ['branch', name, startPoint],
  );
}

/**
 * Renames a local branch. Git moves its history, reflog and upstream setting along with
 * it, so it still pushes to and pulls from the branch it did before. It refuses a name
 * that another branch already has.
 *
 * A main line keeps its name (see GitRefHelper.isFixedBranch), unless `allowFixed`, which
 * only putting a rename back uses.
 *
 * With `renameRemote`, the branch on the remote takes the new name as well: see
 * renameUpstream. That is checked before anything changes, but the remote can still turn
 * it down, in which case the local branch keeps its new name.
 */
export async function renameBranch(
  repoPath,
  { name, newName, renameRemote = false, allowFixed = false },
) {
  assertRef(name);
  await assertValidBranchName(repoPath, newName);
  if (name === newName) return;
  await assertNotInHotswap(repoPath, name, 'renaming it');
  const { local } = await listBranchRefs(repoPath);
  const branch = local.find((candidate) => candidate.name === name);
  if (!branch) throw ApiError.badRequest(`There is no local branch named ${name}.`);
  if (!allowFixed && GitRefHelper.isFixedBranch(branch)) {
    throw ApiError.badRequest(`${name} is a main line and keeps its name.`);
  }
  if (await hasLocalBranch(repoPath, newName)) {
    throw ApiError.badRequest(`A branch named ${newName} already exists.`);
  }
  if (renameRemote) await findRenamableUpstream(repoPath, name, newName);
  await runGit(repoPath, ['branch', '--move', name, newName]);
  if (!renameRemote) return;

  try {
    await renameUpstream(repoPath, { name: newName });
  } catch (error) {
    throw ApiError.gitFailure(
      `Renamed ${name} to ${newName}, but not on its remote. ${error.message}`,
      error.details,
    );
  }
}

/**
 * The remote branch that `name` tracks, as long as it can take the name `newName`: it
 * must still be there, not be protected, and no branch of that name may be on the remote.
 */
async function findRenamableUpstream(repoPath, name, newName) {
  const upstream = await findLiveUpstream(repoPath, name);
  const { remote: remoteBranches } = await listBranchRefs(repoPath);
  const target = remoteBranches.find((candidate) => candidate.name === upstream);
  if (!target?.remote) throw ApiError.badRequest(`Unknown remote branch: ${upstream}`);
  if (GitRefHelper.isProtectedOnRemote(target.localName)) {
    throw ApiError.badRequest(
      `${target.localName} is protected and can't be renamed on ${target.remote}.`,
    );
  }
  const renamed = `${target.remote}/${newName}`;
  if (renamed !== upstream && remoteBranches.some((candidate) => candidate.name === renamed)) {
    throw ApiError.badRequest(`${renamed} already exists.`);
  }
  return target;
}

/**
 * Gives the remote branch that local branch `name` tracks the same name: what the remote
 * branch holds is pushed under the new name, `name` tracks that instead, and the old name
 * is deleted from the remote. Commits not pushed yet stay local, as before.
 */
export async function renameUpstream(repoPath, { name }) {
  const target = await findRenamableUpstream(repoPath, name, name);
  if (target.localName === name) return;

  const newRef = GitRefHelper.toLocalRef(name);
  const source = GitRefHelper.toRemoteRef(target.name);
  // An empty lease refuses to overwrite a branch of that name that is on the remote.
  await runGit(
    repoPath,
    ['push', `--force-with-lease=${newRef}:`, target.remote, `${source}:${newRef}`],
    { timeout: NETWORK_TIMEOUT_MS },
  );
  await runGit(repoPath, ['branch', `--set-upstream-to=${target.remote}/${name}`, name]);
  await runGit(
    repoPath,
    ['push', target.remote, '--delete', GitRefHelper.toLocalRef(target.localName)],
    { timeout: NETWORK_TIMEOUT_MS },
  );
}

/** With `deleteRemote`, also deletes the branch's upstream, once the local branch is gone. */
export async function deleteBranch(repoPath, { name, force = false, deleteRemote = false }) {
  assertRef(name);
  await assertNotInHotswap(repoPath, name, 'deleting it');
  // Read first, as git forgets the upstream along with the branch.
  const upstream = deleteRemote ? await findLiveUpstream(repoPath, name) : null;
  // Checked before the local branch goes, so a refusal leaves everything as it was.
  if (upstream) await findDeletableRemoteBranch(repoPath, upstream);
  await runGit(repoPath, ['branch', force ? '-D' : '-d', name]);
  if (!upstream) return;

  try {
    await deleteRemoteBranch(repoPath, { name: upstream });
  } catch (error) {
    throw ApiError.gitFailure(
      `Deleted ${name}, but could not delete ${upstream}. ${error.message}`,
      error.details,
    );
  }
}

/** Whether local branch `name` tracks a remote branch that is still there. */
export async function hasLiveUpstream(repoPath, name) {
  const { local } = await listBranchRefs(repoPath);
  const branch = local.find((candidate) => candidate.name === name);
  return Boolean(branch?.upstream && !branch.upstreamGone);
}

async function findLiveUpstream(repoPath, name) {
  const { local } = await listBranchRefs(repoPath);
  const branch = local.find((candidate) => candidate.name === name);
  if (!branch?.upstream || branch.upstreamGone) {
    throw ApiError.badRequest(`${name} has no branch on a remote to delete.`);
  }
  return branch.upstream;
}

/** A remote branch by its name, such as origin/topic, as long as it may be deleted. */
async function findDeletableRemoteBranch(repoPath, name) {
  const { remote: remoteBranches } = await listBranchRefs(repoPath);
  const target = remoteBranches.find((candidate) => candidate.name === name);
  if (!target?.remote) throw ApiError.badRequest(`Unknown remote branch: ${name}`);
  if (GitRefHelper.isProtectedOnRemote(target.localName)) {
    throw ApiError.badRequest(
      `${target.localName} is protected and can't be deleted from ${target.remote}.`,
    );
  }
  return target;
}

/** Deletes a branch from its remote, which also removes the local tracking ref. */
export async function deleteRemoteBranch(repoPath, { name }) {
  assertRef(name);
  const target = await findDeletableRemoteBranch(repoPath, name);

  // The full ref can't be mistaken for a tag of the same name, or for an option.
  const ref = GitRefHelper.toLocalRef(target.localName);
  await runGit(repoPath, ['push', target.remote, '--delete', ref], { timeout: NETWORK_TIMEOUT_MS });
}

/** Fails unless a tag of exactly this name exists here. */
async function assertTagExists(repoPath, name) {
  assertRef(name);
  if (!(await refExists(repoPath, GitRefHelper.toTagRef(name)))) {
    throw ApiError.badRequest(`There is no tag called ${name}.`);
  }
}

/**
 * Tags a commit. A `message` makes an annotated tag, which records who tagged it and when.
 * An existing tag is never moved: git is told to refuse it. With `push`, the tag also goes to
 * `remote`, or the default one. The remote is checked first, so a refusal leaves nothing behind.
 */
export async function createTag(repoPath, { name, hash, message, push: pushToRemote = false, remote }) {
  await assertValidTagName(repoPath, name);
  assertCommitHash(hash);
  if (await refExists(repoPath, GitRefHelper.toTagRef(name))) {
    throw ApiError.badRequest(`A tag called ${name} already exists.`);
  }
  const target = pushToRemote ? await resolvePushRemote(repoPath, remote) : null;

  const note = message?.trim();
  await runGit(repoPath, ['tag', ...(note ? ['--annotate', '--message', note] : []), name, hash]);
  if (!target) return;

  try {
    await pushTag(repoPath, { name, remote: target });
  } catch (error) {
    throw ApiError.gitFailure(
      `Created ${name}, but could not push it to ${target}. ${error.message}`,
      error.details,
    );
  }
}

/**
 * Pushes one tag, under its own name. This never forces, so git refuses a tag the remote
 * already has at another commit rather than moving it.
 */
export async function pushTag(repoPath, { name, remote }) {
  await assertTagExists(repoPath, name);
  const target = await resolvePushRemote(repoPath, remote);
  const ref = GitRefHelper.toTagRef(name);
  await runGit(repoPath, ['push', target, `${ref}:${ref}`], { timeout: NETWORK_TIMEOUT_MS });
}

/** The remotes that have the tag, for asking whether to delete it from them too. */
export async function getTagRemotes(repoPath, { name }) {
  assertRef(name);
  const { remotes } = await getRemoteOptions(repoPath);
  const found = await AsyncHelper.mapWithLimit(remotes, GIT_CONCURRENCY, async (remote) => {
    // A remote that can't be reached is left out rather than failing the others.
    const output = await runGit(repoPath, ['ls-remote', '--tags', remote, GitRefHelper.toTagRef(name)], {
      timeout: NETWORK_TIMEOUT_MS,
    }).catch(() => '');
    return output.trim() ? remote : null;
  });
  return found.filter(Boolean);
}

/** Deletes a tag from a remote. The local tag, if there is one, stays. */
export async function deleteRemoteTag(repoPath, { name, remote }) {
  assertRef(name);
  const target = await resolvePushRemote(repoPath, remote);
  await runGit(repoPath, ['push', target, '--delete', GitRefHelper.toTagRef(name)], {
    timeout: NETWORK_TIMEOUT_MS,
  });
}

/**
 * Deletes a tag. `remotes` are remotes to delete it from as well. They go first, and the
 * local tag only once every one of them has, so after a failure the tag is still here to
 * try again with.
 */
export async function deleteTag(repoPath, { name, remotes = [] }) {
  await assertTagExists(repoPath, name);
  const known = (await getRemoteOptions(repoPath)).remotes;
  const unknown = remotes.find((remote) => !known.includes(remote));
  if (unknown !== undefined) throw ApiError.badRequest(`Unknown remote: ${unknown}`);

  const failures = [];
  for (const remote of remotes) {
    try {
      await deleteRemoteTag(repoPath, { name, remote });
    } catch (error) {
      failures.push(`${remote}: ${error.message}`);
    }
  }
  if (failures.length > 0) {
    throw ApiError.gitFailure(
      `Could not delete ${name} from every remote, so it is still here. ${failures.join(' ')}`,
      failures.join('\n'),
    );
  }
  await runGit(repoPath, ['tag', '--delete', name]);
}

/**
 * Deletes the local branches whose remote branch is gone, as left behind once a pull
 * request is merged. Branches that never had an upstream are not touched. Without
 * `force`, git keeps any with unmerged commits, and those are reported as kept. `names`
 * limits it to those branches.
 */
export async function pruneGoneBranches(repoPath, { force = false, names } = {}) {
  const { local } = await listBranchRefs(repoPath);
  const result = { deleted: [], kept: [] };

  for (const { name, upstreamGone, isCurrent } of local) {
    if (!upstreamGone || isCurrent || (names && !names.includes(name))) continue;
    try {
      await deleteBranch(repoPath, { name, force });
      result.deleted.push(name);
    } catch {
      result.kept.push(name);
    }
  }
  return result;
}

/** A merge from or into a stale branch would leave out what is already on the remote. */
export async function assertNotBehind(repoPath, names) {
  const { local } = await listBranchRefs(repoPath);
  const stale = local.filter(({ name, behind }) => names.includes(name) && behind > 0);
  if (stale.length === 0) return;

  const summary = stale
    .map(({ name, behind, upstream }) => {
      return `${name} is ${TextHelper.countOf(behind, 'commit')} behind ${upstream}`;
    })
    .join(' and ');
  throw ApiError.branchBehind(`Merge cancelled: ${summary}. Pull first.`);
}

/**
 * What merging `source` into `target` would do, without doing it: how many commits it
 * brings in, and whether `target` could simply move forward to `source`.
 */
export async function previewMerge(repoPath, { source, target }) {
  assertRef(source);
  assertRef(target);
  // Left: commits only on target. Right: commits only on source, which the merge brings in.
  const output = await runGit(repoPath, [
    'rev-list',
    '--left-right',
    '--count',
    `${target}...${source}`,
    '--',
  ]);
  const [onlyTarget = 0, onlySource = 0] = output.trim().split(/\s+/).map(Number);
  // With nothing of its own, target can just move forward, unless a merge commit is asked for.
  return { source, target, commits: onlySource, fastForward: onlySource > 0 && onlyTarget === 0 };
}

function runMerge(repoPath, { branch, noFastForward }) {
  return reportingConflicts(repoPath, () =>
    runGit(repoPath, ['merge', '--no-edit', ...(noFastForward ? ['--no-ff'] : []), branch]),
  );
}

export async function merge(repoPath, { branch, noFastForward = false }) {
  assertRef(branch);
  const { branch: current } = await getStatus(repoPath);
  await assertNotBehind(repoPath, [current, branch]);
  await runMerge(repoPath, { branch, noFastForward });
}

/**
 * Merges the checked out branch into `target`, leaving `target` checked out. Git can
 * only merge into the current branch, so this has to switch first. A merge that stops
 * on conflicts stays there to be resolved, and any other failure switches back.
 */
export async function mergeInto(repoPath, { target, noFastForward = false }) {
  assertRef(target);
  await assertNotHotswapped(repoPath, 'merging into another branch');
  const { branch: source } = await getStatus(repoPath);
  if (!source) throw ApiError.gitFailure('Check out a branch before merging it into another.');
  await assertNotBehind(repoPath, [source, target]);

  await runGit(repoPath, ['switch', target]);
  try {
    await runMerge(repoPath, { branch: source, noFastForward });
  } catch (error) {
    if (error.code !== 'CONFLICTS') await runGit(repoPath, ['switch', source]);
    throw error;
  }
}

export async function rebase(repoPath, { branch }) {
  assertRef(branch);
  await reportingConflicts(repoPath, () => runGit(repoPath, ['rebase', branch]));
}

export async function abortOperation(repoPath) {
  const operation = await requireOperation(repoPath);
  await runGit(repoPath, [operation, '--abort']);
}

/**
 * A merge, cherry-pick or revert finishes by committing, with `message` or else the one git
 * prepared. A rebase keeps each commit's own message.
 */
export async function continueOperation(repoPath, { message } = {}) {
  const operation = await requireOperation(repoPath);
  const args =
    operation === 'rebase'
      ? ['rebase', '--continue']
      : ['commit', ...messageArgs(message?.trim() || (await readPreparedMessage(repoPath)))];
  await reportingConflicts(repoPath, () => runGit(repoPath, args));
}

/** How `git commit` takes `message`, or keeps the one it has when there is none. */
const messageArgs = (message) => (message ? ['--message', message] : ['--no-edit']);

export async function stage(repoPath, { paths } = {}) {
  await runGitOnPaths(repoPath, ['add', '--all', ...(paths ? ['--', ...paths] : [])]);
}

export async function unstage(repoPath, { paths } = {}) {
  await runGitOnPaths(repoPath, ['reset', '--quiet', ...(paths ? ['--', ...paths] : [])]);
}

const BLOB_HASH = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/**
 * Each file's working tree copy as `{ path, blob, mode }`: the git object its bytes hash
 * to, or null when there is no file, and its permission bits. With `write`, the bytes are
 * kept in git's object store, so they can be put back later. They are taken as they are
 * on disk, without line ending conversion, to come back byte for byte. Null when a path
 * is a symlink or folder, which this can't keep.
 */
async function snapshotFiles(repoPath, filePaths, { write = false } = {}) {
  const stats = await Promise.all(
    filePaths.map((filePath) => fs.lstat(workingFilePath(repoPath, filePath)).catch(() => null)),
  );
  if (stats.some((stat) => stat && !stat.isFile())) return null;

  const present = filePaths.filter((_, index) => stats[index]);
  const output =
    present.length === 0
      ? ''
      : await runGit(
          repoPath,
          ['hash-object', ...(write ? ['-w'] : []), '--no-filters', '--stdin-paths'],
          { input: present.join('\n') },
        );
  const hashes = output.split('\n').filter(Boolean);
  const blobs = new Map(present.map((filePath, index) => [filePath, hashes[index] ?? null]));
  return filePaths.map((filePath, index) => ({
    path: filePath,
    blob: blobs.get(filePath) ?? null,
    mode: stats[index] ? stats[index].mode & 0o777 : null,
  }));
}

/**
 * Runs `change`, which rewrites some files in the working tree, and resolves with a
 * backup that restoreFiles takes to put them back: `[{ path, before, after, mode }]`,
 * where `before` and `after` are the files' blobs either side, null for no file. The
 * backup is null when a file could not be kept, and then the change runs anyway.
 */
async function withBackup(repoPath, filePaths, change) {
  if (filePaths.length === 0) {
    await change();
    return [];
  }
  const before = await snapshotFiles(repoPath, filePaths, { write: true });
  await change();
  if (!before) return null;
  const after = await snapshotFiles(repoPath, filePaths);
  if (!after) return null;
  return before.map(({ path: filePath, blob, mode }, index) => ({
    path: filePath,
    before: blob,
    after: after[index].blob,
    mode,
  }));
}

/**
 * Throws away the unstaged changes to `paths`, and deletes them if untracked. Resolves
 * with `{ backup }`, which restoreFiles takes to undo it: see withBackup.
 */
export async function discard(repoPath, { paths }) {
  const { unstaged } = await getStatus(repoPath);
  const selected = unstaged.filter((file) => paths.includes(file.path));
  const untracked = selected.filter((file) => file.status === 'untracked');
  const tracked = selected.filter((file) => file.status !== 'untracked');

  const backup = await withBackup(
    repoPath,
    selected.map((file) => file.path),
    async () => {
      if (tracked.length > 0) {
        const trackedPaths = tracked.map((file) => file.path);
        await runGitOnPaths(repoPath, ['restore', '--worktree', '--', ...trackedPaths]);
      }
      if (untracked.length > 0) {
        const untrackedPaths = untracked.map((file) => file.path);
        await runGitOnPaths(repoPath, ['clean', '--force', '--', ...untrackedPaths]);
      }
    },
  );
  return { backup };
}

function readBackup(files) {
  const isBlob = (value) => value === null || (typeof value === 'string' && BLOB_HASH.test(value));
  const isValid =
    Array.isArray(files) &&
    files.length > 0 &&
    files.every(
      (file) =>
        file &&
        typeof file.path === 'string' &&
        isBlob(file.before) &&
        isBlob(file.after) &&
        (file.mode === null || file.mode === undefined || Number.isInteger(file.mode)),
    );
  if (!isValid) throw ApiError.badRequest('"files" must be a backup from a discard.');
  return files;
}

/**
 * Puts files back as a discard found them, from the backup it answered with. A file
 * changed since then is not overwritten: nothing is put back, and this says which.
 */
export async function restoreFiles(repoPath, { files }) {
  const backup = readBackup(files);
  const filePaths = backup.map((file) => file.path);
  const current = await snapshotFiles(repoPath, filePaths);
  const changed = current
    ? backup.filter((file, index) => current[index].blob !== file.after).map((file) => file.path)
    : filePaths;
  if (changed.length > 0) {
    const which = changed.length === 1 ? changed[0] : TextHelper.countOf(changed.length, 'file');
    throw ApiError.gitFailure(
      `${which} changed after the discard, so nothing was put back, to keep that change.`,
    );
  }

  for (const { path: filePath, before, mode } of backup) {
    const target = workingFilePath(repoPath, filePath);
    if (before === null) {
      await fs.rm(target, { force: true });
      continue;
    }
    const content = await runGit(repoPath, ['cat-file', 'blob', before], { encoding: 'buffer' });
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
    if (mode !== null && mode !== undefined) await fs.chmod(target, mode).catch(() => {});
  }
}

/**
 * Throws away every uncommitted change, staged or not, and deletes untracked files.
 * Ignored files stay, as they are usually builds and local settings, not changes.
 */
export async function discardAll(repoPath) {
  const { operation } = await getStatus(repoPath);
  if (operation) {
    throw ApiError.gitFailure(`Abort the ${operation} instead, to go back to before it started.`);
  }
  if (await refExists(repoPath, 'HEAD')) {
    await runGit(repoPath, ['reset', '--hard', '--quiet', 'HEAD']);
  } else {
    // Before the first commit there is nothing to go back to, only an index to empty.
    await runGit(repoPath, ['read-tree', '--empty']);
  }
  await runGit(repoPath, ['clean', '--force', '-d', '--quiet']);
}

const IGNORE_KINDS = ['file', 'folder', 'extension'];

/** The .gitignore line that covers `filePath` in the way `kind` says, or null if none can. */
export function ignorePattern(filePath, kind) {
  // Ignore files treat these as special, so they are escaped to mean themselves.
  const escape = (text) => text.replace(/[\\*?[\]!#]/g, (char) => `\\${char}`);
  // Git also drops spaces at the end of a line unless each is escaped.
  const keepTrailingSpaces = (line) => line.replace(/ +$/, (spaces) => '\\ '.repeat(spaces.length));
  const slash = filePath.lastIndexOf('/');
  if (kind === 'file') return keepTrailingSpaces(`/${escape(filePath)}`);
  if (kind === 'folder') return slash === -1 ? null : `/${escape(filePath.slice(0, slash))}/`;
  if (kind === 'extension') {
    const name = filePath.slice(slash + 1);
    const dot = name.lastIndexOf('.');
    return dot > 0 ? keepTrailingSpaces(`*${escape(name.slice(dot))}`) : null;
  }
  throw ApiError.badRequest(`Unknown kind of ignore: ${kind}`);
}

/**
 * Adds lines to the repository's top .gitignore so these paths stop showing as changes.
 * `kind` ignores just each file, its whole folder, or every file with its extension.
 * Lines already in the file are not added twice.
 */
export async function ignore(repoPath, { paths, kind = 'file' }) {
  if (!IGNORE_KINDS.includes(kind)) throw ApiError.badRequest(`Unknown kind of ignore: ${kind}`);
  // Each pattern is one line, so a line break in a path could add a rule of its own.
  if (paths.some((filePath) => /[\r\n]/.test(filePath))) {
    throw ApiError.badRequest('A path with a line break cannot be ignored.');
  }
  const patterns = [...new Set(paths.map((filePath) => ignorePattern(filePath, kind)))];
  if (patterns.includes(null)) {
    throw ApiError.badRequest(
      kind === 'folder'
        ? 'A file at the top of the repository has no folder to ignore.'
        : 'That file has no extension to ignore.',
    );
  }

  const ignorePath = path.join(repoPath, '.gitignore');
  const current = await fs.readFile(ignorePath, 'utf8').catch(() => '');
  // Compared without trailing whitespace, which git ignores, but with any leading, which
  // it keeps. Both sides are trimmed the same way, so an escaped trailing space matches.
  const existing = new Set(current.split(/\r?\n/).map((line) => line.trimEnd()));
  const added = patterns.filter((pattern) => !existing.has(pattern.trimEnd()));
  if (added.length === 0) return;

  const newline = current.includes('\r\n') ? '\r\n' : '\n';
  const separator = current && !current.endsWith('\n') ? newline : '';
  await fs.appendFile(ignorePath, `${separator}${added.join(newline)}${newline}`);
}

/**
 * Rewrites the latest commit's message and nothing else, even with changes staged.
 * `hash` is the commit the user meant, so one made elsewhere since is never touched.
 */
export async function rewordLastCommit(repoPath, { hash, message }) {
  assertCommitHash(hash);
  const trimmed = message?.trim();
  if (!trimmed) throw ApiError.badRequest('A commit message is required.');
  await assertNoOperation(repoPath, 'editing a commit message');

  const head = (await runGit(repoPath, ['rev-parse', 'HEAD'])).trim();
  if (!head.startsWith(hash.toLowerCase())) {
    throw ApiError.gitFailure('Only the latest commit can have its message edited here.');
  }
  // --only with no paths leaves whatever is staged out of the amended commit.
  await runGit(repoPath, ['commit', '--amend', '--only', '--allow-empty', '--message', trimmed]);
}

export async function commit(repoPath, { message, amend = false, stageAll = false }) {
  const trimmed = message?.trim();
  const { operation, conflicted } = await getStatus(repoPath);
  // Staging everything here would commit the conflict markers.
  if (conflicted.length > 0) throw ApiError.gitFailure('Resolve the conflicts before committing.');

  // A merge, cherry-pick or revert already has a message, and an amend can keep the existing one.
  const canReuseMessage =
    operation === 'merge' || operation === 'cherry-pick' || operation === 'revert' || amend;
  if (!trimmed && !canReuseMessage) throw ApiError.badRequest('A commit message is required.');

  if (stageAll) await stage(repoPath);
  const prepared = !trimmed && !amend ? await readPreparedMessage(repoPath) : null;
  await runGit(repoPath, [
    'commit',
    ...(amend ? ['--amend'] : []),
    ...messageArgs(trimmed || prepared),
  ]);
}

async function assertNoOperation(repoPath, doing) {
  const { operation } = await getStatus(repoPath);
  if (operation) throw ApiError.gitFailure(`Finish the ${operation} before ${doing}.`);
}

/** Checks out a commit on its own, without a branch. */
export async function checkoutCommit(repoPath, { hash }) {
  assertCommitHash(hash);
  await assertNotHotswapped(repoPath, 'checking out a commit');
  await runGit(repoPath, ['switch', '--detach', hash]);
}

/**
 * Copies a commit onto the checked out branch. When git gives up for any reason other
 * than conflicts, such as the branch already having those changes, nothing is left
 * half done.
 */
export async function cherryPick(repoPath, { hash }) {
  assertCommitHash(hash);
  await assertNoOperation(repoPath, 'cherry-picking');
  const [, ...parents] = (await runGit(repoPath, ['rev-list', '--parents', '-n', '1', hash]))
    .trim()
    .split(' ');
  if (parents.length > 1) throw ApiError.badRequest('A merge commit cannot be cherry-picked.');

  try {
    await reportingConflicts(repoPath, () => runGit(repoPath, ['cherry-pick', hash]));
  } catch (error) {
    if (error.code !== 'CONFLICTS' && (await getOperation(repoPath)) === 'cherry-pick') {
      await runGit(repoPath, ['cherry-pick', '--abort']);
    }
    throw error;
  }
}

/**
 * Adds a commit that undoes `hash` on the checked out branch. With `keepMessage` it
 * commits straight away as git words it, `Revert "<subject>"`. Without, the reverted
 * changes are left staged for the user to commit with a message of their own.
 * Either way a conflict pauses the revert, as with a cherry-pick.
 */
export async function revert(repoPath, { hash, keepMessage = true }) {
  assertCommitHash(hash);
  await assertNoOperation(repoPath, 'reverting');
  const [, ...parents] = (await runGit(repoPath, ['rev-list', '--parents', '-n', '1', hash]))
    .trim()
    .split(' ');
  if (parents.length > 1) throw ApiError.badRequest('A merge commit cannot be reverted here.');

  try {
    await reportingConflicts(repoPath, () =>
      runGit(repoPath, ['revert', keepMessage ? '--no-edit' : '--no-commit', hash]),
    );
  } catch (error) {
    if (error.code !== 'CONFLICTS' && (await getOperation(repoPath)) === 'revert') {
      await runGit(repoPath, ['revert', '--abort']);
    }
    throw error;
  }
}

const RESET_MODES = new Set(['soft', 'hard']);

/**
 * Moves the checked out branch to a commit. `soft` keeps every change since then,
 * staged. `hard` throws them away, uncommitted ones included, though files git has
 * never tracked stay.
 */
export async function resetToCommit(repoPath, { hash, mode }) {
  assertCommitHash(hash);
  if (!RESET_MODES.has(mode)) throw ApiError.badRequest(`Unknown reset mode: ${mode}`);
  await assertNoOperation(repoPath, 'resetting');
  await runGit(repoPath, ['reset', `--${mode}`, hash]);
}

/** The commit HEAD is on, and whether any remote branch has it. Null with no commits yet. */
export async function getLastCommit(repoPath) {
  const [commit] = await getCommits(repoPath, { limit: 1 });
  if (!commit) return null;

  const { hash, shortHash, subject, parents } = commit;
  const [message, remoteBranches] = await Promise.all([
    readMessage(repoPath, hash),
    runGit(repoPath, ['branch', '--remotes', '--contains', hash]),
  ]);
  return { hash, shortHash, subject, message, parents, pushed: Boolean(remoteBranches.trim()) };
}

/**
 * Takes back the latest commit, leaving its changes staged. Anything else in the index
 * or working tree stays as it was. `hash` is the commit the user meant to undo, so a
 * commit made elsewhere since then is never the one taken back. Undoing a commit a
 * remote already has means force pushing later, so that takes `allowPushed`.
 */
export async function undoCommit(repoPath, { hash, allowPushed = false }) {
  assertCommitHash(hash);
  const { operation, conflicted } = await getStatus(repoPath);
  if (operation) throw ApiError.gitFailure(`Finish the ${operation} before undoing a commit.`);
  if (conflicted.length > 0) {
    throw ApiError.gitFailure('Resolve the conflicts before undoing a commit.');
  }

  const last = await getLastCommit(repoPath);
  if (last?.hash !== hash) throw ApiError.gitFailure('The latest commit has changed. Try again.');
  if (last.pushed && !allowPushed) {
    throw ApiError.gitFailure('This commit is already on a remote.');
  }

  // A first commit has no parent to go back to, so its branch stops existing instead.
  await runGit(
    repoPath,
    last.parents.length > 0 ? ['reset', '--soft', 'HEAD~1'] : ['update-ref', '-d', 'HEAD'],
  );
}

/** The latest stash's commit, or null when there are none. */
async function readLatestStash(repoPath) {
  const [latest] = await getStashes(repoPath);
  return latest?.hash ?? null;
}

/**
 * Stashes every change, or with `paths` only those files' changes. Answers with the
 * stash's commit as `hash`, or null if git found nothing it could stash, as it does when
 * all that changed is inside a submodule.
 */
export async function stashSave(repoPath, { message, paths }) {
  // Git exits 0 on a clean tree, which would read as a stash that never happened.
  const { staged, unstaged, conflicted } = await getStatus(repoPath);
  const changed = [...staged, ...unstaged, ...conflicted].filter(
    (file) => !paths || paths.includes(file.path),
  );
  if (changed.length === 0) {
    throw ApiError.gitFailure(
      paths ? 'Those files have no changes to stash.' : 'There are no changes to stash.',
    );
  }

  const before = await readLatestStash(repoPath);
  const trimmed = message?.trim();
  await runGit(repoPath, [
    'stash',
    'push',
    '--include-untracked',
    ...(trimmed ? ['--message', trimmed] : []),
    // Per path rather than --literal-pathspecs, which would break stash's own ":/".
    ...(paths ? ['--', ...paths.map((filePath) => `:(literal)${filePath}`)] : []),
  ]);
  const hash = await readLatestStash(repoPath);
  return { hash: hash === before ? null : hash };
}

const STASH_CONFLICT_STEP = 'Resolve them under Uncommitted changes. The stash has been kept.';

function assertStashRef(ref) {
  if (typeof ref !== 'string' || !/^stash@\{\d+\}$/.test(ref)) {
    throw ApiError.badRequest(`Invalid stash: ${ref}`);
  }
}

export async function stashApply(repoPath, { ref }) {
  assertStashRef(ref);
  await reportingConflicts(
    repoPath,
    () => runGit(repoPath, ['stash', 'apply', ref]),
    STASH_CONFLICT_STEP,
  );
}

/**
 * Restores a stash and removes it. Without `ref`, uses the latest. `keepIndex` stages
 * again what was staged when it was made, and fails if git can't.
 */
export async function stashPop(repoPath, { ref = 'stash@{0}', keepIndex = false } = {}) {
  assertStashRef(ref);
  await reportingConflicts(
    repoPath,
    () => runGit(repoPath, ['stash', 'pop', ...(keepIndex ? ['--index'] : []), ref]),
    STASH_CONFLICT_STEP,
  );
}

export async function stashDrop(repoPath, { ref }) {
  assertStashRef(ref);
  await runGit(repoPath, ['stash', 'drop', ref]);
}

/**
 * A stash commit's parents: the commit it was made on, its index, and with
 * --include-untracked a third, parentless commit holding the untracked files.
 */
async function readStashParents(repoPath, hash) {
  assertCommitHash(hash);
  const output = await runGit(repoPath, ['log', '-1', '--format=%P', hash, '--']);
  const [base, , untracked] = output.trim().split(' ');
  if (!base) throw ApiError.badRequest(`${hash} is not a stash.`);
  return { base, untracked };
}

/** What a stash holds: its tracked changes, then any untracked files it took. */
export async function getStashDetails(repoPath, hash) {
  const { base, untracked } = await readStashParents(repoPath, hash);
  const nameStatus = (args) =>
    runGit(repoPath, ['diff-tree', '-r', '--no-commit-id', '--name-status', '-z', ...args]);
  const [tracked, added] = await Promise.all([
    nameStatus(['-M', base, hash]),
    untracked ? nameStatus(['--root', untracked]) : '',
  ]);
  return {
    hash,
    files: [
      ...parseNameStatus(tracked),
      ...parseNameStatus(added).map((file) => ({ ...file, status: 'untracked', untracked: true })),
    ],
  };
}

export async function getStashDiff(
  repoPath,
  { hash, filePath, originalPath, untracked = false, fullFile = false, ignoreWhitespace = false },
) {
  const parents = await readStashParents(repoPath, hash);
  if (untracked && !parents.untracked) {
    throw ApiError.badRequest('This stash has no untracked files.');
  }
  const range = untracked ? ['--root', parents.untracked] : ['-M', parents.base, hash];
  return runGitOnPaths(repoPath, [
    'diff-tree',
    '-p',
    '--no-commit-id',
    ...diffFlags({ fullFile, ignoreWhitespace }),
    ...range,
    '--',
    ...(originalPath ? [originalPath] : []),
    filePath,
  ]);
}

/** Both versions of an image in a stash: see getImage. */
export async function getStashImage(
  repoPath,
  { hash, filePath, originalPath, untracked = false },
) {
  const parents = await readStashParents(repoPath, hash);
  if (untracked) {
    if (!parents.untracked) throw ApiError.badRequest('This stash has no untracked files.');
    return { before: null, after: await readImageAt(repoPath, parents.untracked, filePath) };
  }
  const [before, after] = await Promise.all([
    readImageAt(repoPath, parents.base, originalPath ?? filePath),
    readImageAt(repoPath, hash, filePath),
  ]);
  return { before, after };
}

// Worktrees

/**
 * Every working tree of the repository, the main one first. `isCurrent` marks the one
 * at `repoPath`, and `name` is its folder's name. `parent` is the main working tree's
 * own folder, where new ones go by default, beside it.
 */
export async function getWorktrees(repoPath) {
  const worktrees = parseWorktrees(await runGit(repoPath, ['worktree', 'list', '--porcelain']));
  return worktrees
    .filter((worktree) => !worktree.isBare)
    .map((worktree) => ({
      ...worktree,
      // Git prints forward slashes everywhere, which Windows folders are shown without.
      path: path.resolve(worktree.path),
      name: path.basename(worktree.path),
      isCurrent: FileSystemHelper.isSame(worktree.path, repoPath),
    }));
}

/** One of the repository's own working trees, so nothing else on disk can be touched. */
export async function requireWorktree(repoPath, folder) {
  if (typeof folder !== 'string' || !folder.trim()) {
    throw ApiError.badRequest('"path" must be a working tree folder.');
  }
  const worktree = (await getWorktrees(repoPath)).find((candidate) =>
    FileSystemHelper.isSame(candidate.path, folder),
  );
  if (!worktree) throw ApiError.badRequest(`${folder} is not a working tree of this repository.`);
  return worktree;
}

/**
 * Adds a working tree at `folder`, which must be new or empty. It checks out `branch`,
 * or with `newBranch` creates that branch from `startPoint`. A remote branch gets a
 * local branch that tracks it, as a checkout would. Resolves with its full path.
 */
export async function addWorktree(repoPath, { folder, branch, newBranch, startPoint }) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) {
    throw ApiError.badRequest('Choose a full folder path for the working tree.');
  }
  const target = path.resolve(folder);
  const entries = await fs.readdir(target).catch((error) => (error.code === 'ENOENT' ? [] : null));
  if (entries === null) throw ApiError.badRequest(`${target} is not a folder that can be used.`);
  if (entries.length > 0) throw ApiError.badRequest(`${target} already has files in it.`);

  let args;
  if (newBranch) {
    await assertValidBranchName(repoPath, newBranch);
    if (startPoint) assertRef(startPoint);
    args = ['-b', newBranch, '--', target, ...(startPoint ? [startPoint] : [])];
  } else {
    assertRef(branch);
    const remote = (await listBranchRefs(repoPath)).remote.find(({ name }) => name === branch);
    // Checking out a remote branch by its local name makes git set up tracking.
    const local = remote?.localName;
    await assertNotParked(repoPath, local ?? branch, 'checking it out elsewhere');
    args =
      local && !(await hasLocalBranch(repoPath, local))
        ? ['--track', '-b', local, '--', target, branch]
        : ['--', target, local ?? branch];
  }
  await runGit(repoPath, ['worktree', 'add', ...args]);
  return { path: target };
}

/**
 * Deletes a working tree's folder and forgets it. Git refuses when it has changes,
 * unless `force`. The main working tree, and the one open here, can't be removed.
 */
export async function removeWorktree(repoPath, { folder, force = false }) {
  const worktree = await requireWorktree(repoPath, folder);
  if (worktree.isMain) throw ApiError.badRequest('The main working tree cannot be removed.');
  if (worktree.isCurrent) {
    throw ApiError.badRequest('Open another working tree to remove this one.');
  }
  const hotswap = await getHotswapStatus(repoPath);
  if (hotswap.active && FileSystemHelper.isSame(hotswap.source.worktreePath, worktree.path)) {
    throw ApiError.badRequest(`${worktree.name} is hotswapped in. Swap back before removing it.`);
  }
  try {
    await runGit(repoPath, [
      'worktree',
      'remove',
      // Twice, as a locked working tree needs it doubled.
      ...(force ? ['--force', '--force'] : []),
      worktree.path,
    ]);
  } catch (error) {
    if (!force && /modified or untracked|is dirty|locked/i.test(error.details ?? error.message)) {
      throw ApiError.gitFailure(
        `${worktree.name} has uncommitted changes or is locked. Remove it anyway to delete them.`,
        error.details,
      );
    }
    throw error;
  }
}

/** Locking keeps git from pruning a working tree whose folder is away, such as on a USB drive. */
export async function lockWorktree(repoPath, { folder, reason }) {
  const worktree = await requireWorktree(repoPath, folder);
  if (worktree.isMain) throw ApiError.badRequest('The main working tree cannot be locked.');
  const trimmed = typeof reason === 'string' ? reason.trim() : '';
  await runGit(repoPath, [
    'worktree',
    'lock',
    ...(trimmed ? ['--reason', trimmed] : []),
    worktree.path,
  ]);
}

export async function unlockWorktree(repoPath, { folder }) {
  const worktree = await requireWorktree(repoPath, folder);
  await runGit(repoPath, ['worktree', 'unlock', worktree.path]);
}

/** Forgets working trees whose folders were deleted without git. */
export async function pruneWorktrees(repoPath) {
  await runGit(repoPath, ['worktree', 'prune']);
}

// Patches

/** A file name made from free text, such as a commit subject. */
function patchFileName(...parts) {
  const slug = parts
    .filter(Boolean)
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${slug || 'changes'}.patch`;
}

/**
 * Every uncommitted change, untracked files included, as one diff against HEAD.
 * Staging everything into a throwaway copy of the index leaves the real one alone.
 */
async function diffUncommitted(repoPath) {
  const indexPath = await runGit(repoPath, [
    'rev-parse',
    '--path-format=absolute',
    '--git-path',
    'index',
  ]);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gitty-patch-'));
  const tempIndex = path.join(tempDir, 'index');
  try {
    await fs.copyFile(indexPath.trim(), tempIndex).catch(() => {});
    const env = { GIT_INDEX_FILE: tempIndex };
    await runGit(repoPath, ['add', '--all'], { env });
    // With no commit named, --cached compares with HEAD, or before the first commit
    // with nothing at all, whichever hash function the repository uses.
    return await runGit(repoPath, ['diff', '--cached', '--binary', ...diffFlags()], { env });
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

/**
 * A patch file's name and text. `source` is "commit" (with `hash`), "stash" (with
 * `ref`) or "uncommitted". A commit's patch keeps its author and message, for git am.
 */
export async function createPatch(repoPath, { source, hash, ref }) {
  let patch;
  let fileName;
  if (source === 'commit') {
    const commit = await readCommit(repoPath, hash);
    patch = await runGit(repoPath, [
      'format-patch',
      '-1',
      '--stdout',
      '--binary',
      '--no-color',
      ...(commit.parents.length === 0 ? ['--root'] : []),
      commit.hash,
    ]);
    fileName = patchFileName(commit.shortHash, commit.subject);
  } else if (source === 'stash') {
    assertStashRef(ref);
    const show = (extra) =>
      runGit(repoPath, ['stash', 'show', '-p', '--binary', ...diffFlags(), ...extra, ref]);
    // Older git cannot show a stash's untracked files.
    patch = await show(['--include-untracked']).catch(() => show([]));
    fileName = patchFileName('stash', ref.match(/\d+/)[0]);
  } else if (source === 'uncommitted') {
    patch = await diffUncommitted(repoPath);
    fileName = patchFileName('uncommitted', await getCurrentBranch(repoPath));
  } else {
    throw ApiError.badRequest(`Unknown patch source: ${source}`);
  }
  if (!patch.trim()) throw ApiError.gitFailure('There are no changes to put in a patch.');
  return { fileName, patch };
}

/** Whether a patch came from git format-patch, which git am can turn back into commits. */
export function isMailboxPatch(patch) {
  // 40 hex digits for SHA-1 repositories, 64 for SHA-256 ones.
  return /^From (?:[0-9a-f]{40}|[0-9a-f]{64}) /m.test(patch);
}

/**
 * The patch with CRLF line endings turned to LF, but only when every line has them,
 * as when an editor saved the whole file that way. A patch that mixes the two is left
 * alone: its CRs belong to the files it changes, and removing them would break it.
 */
function normalizeLineEndings(patch) {
  const hasBareLf = /(^|[^\r])\n/.test(patch);
  return patch.includes('\r\n') && !hasBareLf ? patch.replace(/\r\n/g, '\n') : patch;
}

/**
 * Applies a patch. "commit" mode makes commits from a format-patch file with git am,
 * and gives up cleanly if it can't. "changes" mode only changes the working tree,
 * falling back to a three-way merge that leaves conflicts to resolve.
 */
export async function applyPatch(repoPath, { patch, mode = 'changes' }) {
  if (typeof patch !== 'string' || !patch.trim()) {
    throw ApiError.badRequest('The patch is empty.');
  }
  // Windows editors may have saved it with CRLF, which git apply would reject.
  const input = normalizeLineEndings(patch);

  if (mode === 'commit') {
    if (!isMailboxPatch(input)) {
      throw ApiError.badRequest(
        'This patch has no commit details. Apply it as changes, then commit them.',
      );
    }
    // The abort below would otherwise end a git am or rebase that was already under way.
    await assertNoOperation(repoPath, 'applying a patch');
    try {
      await runGit(repoPath, ['am', '--3way', '--keep-cr'], { input });
    } catch (error) {
      // Left paused, git am would look like a rebase that the rebase buttons can't end.
      await runGit(repoPath, ['am', '--abort']).catch(() => {});
      throw ApiError.gitFailure(
        'The patch does not apply here as commits. Nothing was changed. Try applying it as changes instead.',
        error.details ?? error.message,
      );
    }
    return;
  }

  const apply = (extra) =>
    runGit(repoPath, ['apply', '--whitespace=nowarn', ...extra, '-'], { input });
  try {
    await apply(['--check']);
  } catch {
    await reportingConflicts(
      repoPath,
      () => apply(['--3way']),
      'Resolve them under Uncommitted changes.',
    );
    return;
  }
  await apply([]);
}

/** Which version of a conflicted file each index stage holds. */
const CONFLICT_STAGES = { 1: 'base', 2: 'ours', 3: 'theirs' };

async function readGitFile(gitDir, name) {
  try {
    return (await fs.readFile(path.join(gitDir, name), 'utf8')).trim();
  } catch {
    return null;
  }
}

/** A commit's branch name where git can find one, or else its short hash. */
async function nameCommit(repoPath, hash) {
  if (!hash) return null;
  const name = await runGit(
    repoPath,
    ['name-rev', '--name-only', '--no-undefined', '--refs=refs/heads/*', hash],
    { allowedExitCodes: [0, 128] },
  );
  return name.trim() || GitRefHelper.shortHash(hash);
}

/**
 * What to call the two sides of a conflict. Stage 2 is always the branch being merged
 * into: during a rebase that is the branch being rebased onto, as git replays the
 * branch's own commits on top of it.
 */
async function getConflictLabels(repoPath) {
  const gitDir = await getGitDir(repoPath);
  const operation = await getOperation(repoPath);

  if (operation === 'rebase') {
    const isMergeBackend = await FileSystemHelper.exists(path.join(gitDir, 'rebase-merge'));
    const folder = isMergeBackend ? 'rebase-merge' : 'rebase-apply';
    const onto = await readGitFile(gitDir, `${folder}/onto`);
    const headName = await readGitFile(gitDir, `${folder}/head-name`);
    return {
      ours: (await nameCommit(repoPath, onto)) ?? 'HEAD',
      theirs: headName === null ? 'Commit being rebased' : GitRefHelper.fromLocalRef(headName),
    };
  }

  const ours = (await getCurrentBranch(repoPath)) ?? 'HEAD';
  if (operation === 'merge') {
    // "Merge branch 'topic'" or "Merge remote-tracking branch 'origin/topic'".
    const message = await readGitFile(gitDir, 'MERGE_MSG');
    const named = /^Merge (?:remote-tracking )?branch '([^']+)'/.exec(message ?? '')?.[1];
    const theirs = named ?? (await nameCommit(repoPath, await readGitFile(gitDir, 'MERGE_HEAD')));
    return { ours, theirs: theirs ?? 'Incoming' };
  }

  const cherryPick = await readGitFile(gitDir, 'CHERRY_PICK_HEAD');
  if (cherryPick) return { ours, theirs: await nameCommit(repoPath, cherryPick) };
  const reverted = await readGitFile(gitDir, 'REVERT_HEAD');
  if (reverted) return { ours, theirs: `Revert of ${GitRefHelper.shortHash(reverted)}` };
  // Applying a stash is the other way to end up with conflicts.
  return { ours, theirs: 'Stashed changes' };
}

async function requireConflicted(repoPath, filePath) {
  const { conflicted } = await getStatus(repoPath);
  if (!conflicted.some((file) => file.path === filePath)) {
    throw ApiError.badRequest(`${filePath} has no conflict to resolve.`);
  }
}

/** The file on disk, which must stay inside the working tree whatever the path says. */
function workingFilePath(repoPath, filePath) {
  const root = path.resolve(repoPath);
  const target = path.resolve(root, filePath);
  if (!target.startsWith(root + path.sep)) throw ApiError.badRequest(`Invalid path: ${filePath}`);
  return target;
}

/**
 * The versions of a conflicted file: the common ancestor, each side, and the file on
 * disk. A side the other one deleted is null, as is the ancestor when both added the
 * file. Each is converted as a checkout would, so line endings match the working tree.
 */
export async function getConflict(repoPath, { filePath }) {
  await requireConflicted(repoPath, filePath);

  const entries = await runGitOnPaths(repoPath, ['ls-files', '--unmerged', '-z', '--', filePath]);
  const stages = new Set(
    entries
      .split('\0')
      .filter(Boolean)
      .map((entry) => entry.split('\t')[0].split(' ')[2]),
  );

  const versions = { base: null, ours: null, theirs: null };
  await Promise.all(
    Object.entries(CONFLICT_STAGES).map(async ([stage, side]) => {
      if (!stages.has(stage)) return;
      versions[side] = await runGit(repoPath, ['cat-file', '--filters', `:${stage}:${filePath}`]);
    }),
  );

  const [working, labels] = await Promise.all([
    fs.readFile(workingFilePath(repoPath, filePath), 'utf8').catch(() => null),
    getConflictLabels(repoPath),
  ]);
  const binary = [versions.base, versions.ours, versions.theirs].some((text) =>
    text?.includes('\0'),
  );
  return { path: filePath, ...versions, working, labels, binary };
}

const RESOLVE_SIDES = { ours: '--ours', theirs: '--theirs' };

/**
 * Writes `content` as the resolved file and marks it resolved. Or `side` takes one side's
 * version whole, which is the way to resolve a binary file, and `remove` deletes the file,
 * which is how a conflict between a change and a deletion ends up siding with the deletion.
 */
export async function resolveConflict(repoPath, { filePath, content, side, remove = false }) {
  await requireConflicted(repoPath, filePath);
  if (remove) {
    await runGitOnPaths(repoPath, ['rm', '--quiet', '--force', '--', filePath]);
    return;
  }
  if (side !== undefined) {
    if (!RESOLVE_SIDES[side]) throw ApiError.badRequest(`Unknown side: ${side}`);
    await runGitOnPaths(repoPath, ['checkout', RESOLVE_SIDES[side], '--', filePath]);
    await stage(repoPath, { paths: [filePath] });
    return;
  }
  if (typeof content !== 'string') throw ApiError.badRequest('"content" is required.');
  const target = workingFilePath(repoPath, filePath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content);
  await stage(repoPath, { paths: [filePath] });
}

/**
 * Takes back resolving a conflict, putting the file back as git first left it, with its
 * conflict markers. Git remembers each side of a resolved file for this until the merge
 * is committed, so this only works while it is still under way.
 */
export async function unresolveConflict(repoPath, { filePath }) {
  const { operation, conflicted } = await getStatus(repoPath);
  if (!operation) throw ApiError.gitFailure('There is no merge under way to undo this in.');
  if (conflicted.some((file) => file.path === filePath)) return;
  await runGitOnPaths(repoPath, ['checkout', '--merge', '--', filePath]);
}

/** Which git profile the repository is on, and the identity and signing that gives it. */
export { applyProfile, getProfile } from './profiles.js';

export { refreshHotswapPreview, swapInWorktree, swapOutWorktree } from './hotswap.js';
export { assertNotHotswapped, getHotswapStatus } from './hotswapState.js';

import { avatarUrl } from './avatar.js';
import { GitRefHelper } from './GitRefHelper.js';

/** What git's one-letter change codes stand for, in status and diff output alike. */
const STATUS_NAMES = {
  A: 'added',
  C: 'copied',
  D: 'deleted',
  M: 'modified',
  R: 'renamed',
  T: 'typechange',
};

/** Returns what follows the first `count` space-separated fields. */
function afterFields(record, count) {
  let index = -1;
  for (let field = 0; field < count; field += 1) {
    index = record.indexOf(' ', index + 1);
  }
  return record.slice(index + 1);
}

function fileEntry(path, status, originalPath = null) {
  return { path, originalPath, status };
}

function applyBranchHeader(status, record) {
  const [, key, value, behind] = record.split(' ');
  if (key === 'branch.oid') {
    status.headHash = value === '(initial)' ? null : value;
  } else if (key === 'branch.head') {
    status.detached = value === '(detached)';
    status.branch = status.detached ? null : value;
  } else if (key === 'branch.upstream') {
    status.upstream = value;
    // Git only compares with an upstream it can still find, so branch.ab clears this.
    status.upstreamGone = true;
  } else if (key === 'branch.ab') {
    status.upstreamGone = false;
    status.ahead = Number(value);
    status.behind = Math.abs(Number(behind));
  }
}

function addTrackedChange(status, [indexCode, worktreeCode], path, originalPath) {
  if (indexCode !== '.') {
    status.staged.push(fileEntry(path, STATUS_NAMES[indexCode], originalPath));
  }
  if (worktreeCode !== '.') {
    status.unstaged.push(fileEntry(path, STATUS_NAMES[worktreeCode], originalPath));
  }
}

/** Parses `git status --porcelain=v2 --branch -z`. */
export function parseStatus(output) {
  const status = {
    branch: null,
    detached: false,
    headHash: null,
    upstream: null,
    upstreamGone: false,
    ahead: 0,
    behind: 0,
    staged: [],
    unstaged: [],
    conflicted: [],
  };

  const records = output.split('\0');
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const kind = record[0];

    if (kind === '#') {
      applyBranchHeader(status, record);
    } else if (kind === '1') {
      addTrackedChange(status, record.slice(2, 4), afterFields(record, 8), null);
    } else if (kind === '2') {
      // A rename carries its original path as the next NUL-separated record.
      index += 1;
      addTrackedChange(status, record.slice(2, 4), afterFields(record, 9), records[index]);
    } else if (kind === 'u') {
      status.conflicted.push(fileEntry(afterFields(record, 10), 'conflicted'));
    } else if (kind === '?') {
      status.unstaged.push(fileEntry(record.slice(2), 'untracked'));
    }
  }
  return status;
}

// for-each-ref spells a NUL byte %00, while the log family spells it %x00.
export const BRANCH_FORMAT = [
  '%(refname)',
  '%(objectname:short)',
  '%(upstream:short)',
  '%(upstream:track,nobracket)',
  '%(HEAD)',
  '%(committerdate:iso-strict)',
  '%(authorname)',
  '%(subject)',
  '%(symref)',
  // Where the branch is checked out, if anywhere: this working tree or another one.
  '%(worktreepath)',
].join('%00');

function parseTracking(track) {
  return {
    ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
    behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
    upstreamGone: track === 'gone',
  };
}

/**
 * Parses `git for-each-ref` output produced with BRANCH_FORMAT. `isDefault` marks the
 * branch a remote's HEAD points at, such as origin/main, and the local branch tracking it.
 */
export function parseBranches(output, remoteNames) {
  const branches = { local: [], remote: [] };
  const defaults = new Set();

  for (const line of output.split('\n').filter(Boolean)) {
    const [ref, shortHash, upstream, track, head, date, author, subject, symref, worktreePath] =
      line.split('\0');
    // Aliases such as refs/remotes/origin/HEAD only say which branch is the remote's default.
    if (symref) {
      if (GitRefHelper.isRemoteRef(symref)) defaults.add(GitRefHelper.fromRemoteRef(symref));
      continue;
    }

    const lastCommit = { shortHash, date, author, subject };
    if (GitRefHelper.isLocalRef(ref)) {
      branches.local.push({
        name: GitRefHelper.fromLocalRef(ref),
        isCurrent: head === '*',
        // Set on another working tree's branch too, which git won't check out twice.
        worktreePath: worktreePath || null,
        upstream: upstream || null,
        ...parseTracking(track),
        lastCommit,
      });
    } else {
      const name = GitRefHelper.fromRemoteRef(ref);
      const { remote, localName } = GitRefHelper.splitRemoteName(name, remoteNames);
      branches.remote.push({ name, remote, localName, lastCommit });
    }
  }
  // The alias can come before or after the branch it points at, so they are marked last.
  for (const branch of branches.local) branch.isDefault = defaults.has(branch.upstream);
  for (const branch of branches.remote) branch.isDefault = defaults.has(branch.name);
  return branches;
}

/**
 * Parses `git worktree list --porcelain`: one block per working tree, the main one
 * first, separated by blank lines. A branch is null when HEAD is detached or bare.
 */
export function parseWorktrees(output) {
  return output
    .split(/\r?\n\r?\n/)
    .map((block) => block.split(/\r?\n/).filter(Boolean))
    .filter((lines) => lines.length > 0 && lines[0].startsWith('worktree '))
    .map((lines, index) => {
      const fields = new Map(
        lines.map((line) => {
          const space = line.indexOf(' ');
          return space === -1 ? [line, ''] : [line.slice(0, space), line.slice(space + 1)];
        }),
      );
      const branchRef = fields.get('branch');
      return {
        path: fields.get('worktree'),
        head: fields.get('HEAD') ?? null,
        branch: branchRef ? GitRefHelper.fromLocalRef(branchRef) : null,
        isMain: index === 0,
        isBare: fields.has('bare'),
        isDetached: fields.has('detached'),
        locked: fields.has('locked'),
        lockReason: fields.get('locked') || null,
        // Its folder is gone, so `git worktree prune` would clear it away.
        prunable: fields.has('prunable'),
      };
    });
}

const CHECKOUT_ENTRY = /^checkout: moving from (.+) to (.+)$/;

// The selector carries the entry's own time, unlike %ct, which is its commit's.
export const CHECKOUT_FORMAT = ['%gd', '%gs'].join('%x00');

/**
 * Parses `git reflog --date=unix` output produced with CHECKOUT_FORMAT into a map of
 * branch name to when it was last left or switched to, as an ISO date.
 */
export function parseCheckouts(output) {
  const checkouts = new Map();

  for (const line of output.split('\n').filter(Boolean)) {
    const [selector, subject] = line.split('\0');
    const moved = CHECKOUT_ENTRY.exec(subject ?? '');
    const seconds = Number(/@\{(\d+)\}$/.exec(selector)?.[1]);
    if (!moved || !seconds) continue;

    // Newest comes first, so the first sighting of a branch is its latest.
    const date = new Date(seconds * 1000).toISOString();
    for (const branch of moved.slice(1)) {
      if (!checkouts.has(branch)) checkouts.set(branch, date);
    }
  }
  return checkouts;
}

export const COMMIT_FORMAT = `${['%H', '%h', '%P', '%an', '%ae', '%aI', '%D', '%s'].join('%x00')}%x1e`;

/** Goes with COMMIT_FORMAT: full ref names are what tell a local branch from a remote one. */
export const COMMIT_LOG_FLAGS = ['--decorate=full', `--format=${COMMIT_FORMAT}`];

function parseBranchRef(ref, remoteNames) {
  if (GitRefHelper.isRemoteRef(ref)) {
    const name = GitRefHelper.fromRemoteRef(ref);
    return { type: 'remote', name, ...GitRefHelper.splitRemoteName(name, remoteNames) };
  }
  // Anything else names a local branch, with or without its refs/heads/ prefix.
  return { type: 'branch', name: GitRefHelper.fromLocalRef(ref) };
}

function parseDecoration(decoration, remoteNames) {
  if (decoration.startsWith('tag: ')) {
    return { type: 'tag', name: decoration.slice('tag: refs/tags/'.length) };
  }
  if (decoration.startsWith('HEAD -> ')) {
    const { name } = parseBranchRef(decoration.slice('HEAD -> '.length), remoteNames);
    return { type: 'head', name };
  }
  // A bare HEAD means a detached checkout.
  if (decoration === 'HEAD') return { type: 'head', name: 'HEAD' };
  return parseBranchRef(decoration, remoteNames);
}

function parseDecorations(decorations, remoteNames) {
  if (!decorations) return [];
  return (
    decorations
      .split(', ')
      // Aliases such as origin/HEAD only repeat the branch they point at.
      .filter((decoration) => !decoration.endsWith('/HEAD'))
      .map((decoration) => parseDecoration(decoration, remoteNames))
  );
}

/** Parses `git log` output produced with COMMIT_LOG_FLAGS. */
export function parseCommits(output, remoteNames = []) {
  return output
    .split('\x1e')
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [hash, shortHash, parents, author, email, date, refs, subject] = record.split('\0');
      return {
        hash,
        shortHash,
        parents: parents ? parents.split(' ') : [],
        author,
        email,
        avatarUrl: avatarUrl(email),
        date,
        refs: parseDecorations(refs, remoteNames),
        subject,
      };
    });
}

/** Parses `git diff-tree --name-status -z` output. */
export function parseNameStatus(output) {
  const fields = output.split('\0');
  const files = [];

  for (let index = 0; index < fields.length - 1; ) {
    // A rename or copy is followed by a similarity score, as in R100, and two paths.
    const code = fields[index][0];
    const hasOriginal = code === 'R' || code === 'C';
    const originalPath = hasOriginal ? fields[index + 1] : undefined;
    const path = fields[index + (hasOriginal ? 2 : 1)];
    files.push({ path, status: STATUS_NAMES[code] ?? 'modified', originalPath });
    index += hasOriginal ? 3 : 2;
  }

  return files;
}

export const TAG_FORMAT = [
  '%(refname:strip=2)',
  '%(*objectname)',
  '%(objectname)',
  '%(creatordate:iso-strict)',
  '%(subject)',
].join('%00');

/** Parses `git for-each-ref refs/tags` output produced with TAG_FORMAT. */
export function parseTags(output) {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [name, taggedCommit, object, date, subject] = line.split('\0');
      // Only an annotated tag points at a commit through a tag object of its own.
      const hash = taggedCommit || object;
      return { name, hash, commit: hash.slice(0, 7), annotated: Boolean(taggedCommit), date, subject };
    });
}

export const STASH_FORMAT = ['%gs', '%cI', '%H', '%P'].join('%x00');

const NAMED_STASH = /^On ([^:]+): (.*)$/;
const UNNAMED_STASH = /^WIP on ([^:]+): \S+ (.*)$/;

/** Git records stashes as "On main: my note" or "WIP on main: abc123 last commit". */
function parseStashSubject(subject) {
  const named = NAMED_STASH.exec(subject);
  if (named) return { branch: named[1], message: named[2] };

  const unnamed = UNNAMED_STASH.exec(subject);
  if (unnamed) return { branch: unnamed[1], message: `WIP: ${unnamed[2]}` };

  return { branch: null, message: subject };
}

/** Parses `git stash list` output produced with STASH_FORMAT. Newest comes first. */
export function parseStashes(output) {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line, index) => {
      const [subject, date, hash = null, parents = ''] = line.split('\0');
      return {
        ref: `stash@{${index}}`,
        ...parseStashSubject(subject),
        date,
        hash,
        // The commit it was made on, then its index and, if it has any, untracked files.
        parents: parents.split(' ').filter(Boolean),
      };
    });
}

/** `%gD` with `--date=iso-strict` gives "HEAD@{<when>}", so the entry's own time comes too. */
export const REFLOG_FORMAT = ['%H', '%gD', '%gs', '%cI', '%P'].join('%x00');

const REFLOG_WHEN = /@\{([^}]*)\}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * Splits a reflog subject such as "commit (amend): fix typo" into what was done and its
 * detail. The action is the first word, without any qualifier in brackets, except that an
 * amend and a merge commit are named for what they are: "commit (amend)" is `amend`,
 * "commit (merge)" is `merge`, and "merge topic: Fast-forward" is `merge` too.
 */
export function parseReflogSubject(subject) {
  const colon = subject.indexOf(': ');
  const head = colon === -1 ? subject : subject.slice(0, colon);
  const detail = colon === -1 ? '' : subject.slice(colon + 2);

  const qualifier = /\(([^)]*)\)/.exec(head)?.[1];
  const word = head.replace(/\(.*$/, '').trim().split(/\s+/)[0];
  if (word === 'commit' && (qualifier === 'amend' || qualifier === 'merge')) {
    return { action: qualifier, message: detail };
  }
  return { action: word || 'other', message: detail };
}

/**
 * Parses `log -g --date=iso-strict` output made with REFLOG_FORMAT, newest first.
 * `selector` names the reflog, as in "HEAD" for HEAD@{3}. `reachable` is filled in by the
 * caller, as only a second command can tell.
 */
export function parseReflog(output, selector = 'HEAD') {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line, index) => {
      const [hash, selected, subject, commitDate, parents = ''] = line.split('\0');
      const when = REFLOG_WHEN.exec(selected ?? '')?.[1];
      return {
        index,
        selector: `${selector}@{${index}}`,
        hash,
        shortHash: hash.slice(0, 7),
        parents: parents.split(' ').filter(Boolean),
        ...parseReflogSubject(subject ?? ''),
        // Only a full ISO time: Date.parse also takes an index such as "3" as a date.
        date: ISO_TIME.test(when ?? '') && !Number.isNaN(Date.parse(when)) ? when : commitDate,
        reachable: true,
      };
    });
}

/**
 * Takes out what git adds below a prepared message once it stops on conflicts: a commented
 * list of the files, under a scissors line when commit.cleanup is set to that. Git only
 * drops these when the message goes through an editor. The comment character can be
 * configured, and other lines starting with it, such as "#12 Fix", are the user's.
 */
export function stripConflictNotes(message) {
  return message
    .replace(/^\S+ -+ >8 -+\n[\s\S]*$/m, '')
    .replace(/^(\S+) Conflicts:\n(?:\1\t.*(?:\n|$))+/m, '')
    .trim();
}

import { describe, expect, it } from 'vitest';
import {
  parseBranches,
  parseWorktrees,
  parseCheckouts,
  parseCommits,
  parseNameStatus,
  parseReflog,
  parseReflogSubject,
  parseStashes,
  parseStatus,
  stripConflictNotes,
} from './parsers.js';

const nul = (...records) => `${records.join('\0')}\0`;

describe('stripConflictNotes', () => {
  it('takes out the list of conflicted files', () => {
    expect(stripConflictNotes("Merge branch 'topic'\n\n# Conflicts:\n#\ta.txt\n#\tb c.txt\n")).toBe(
      "Merge branch 'topic'",
    );
    expect(stripConflictNotes('Fix\n\n; Conflicts:\n;\ta.txt')).toBe('Fix');
  });

  it('takes out everything from a scissors line on', () => {
    const notes = '# ------------------------ >8 ------------------------\n# Do not modify.\n#\n# Conflicts:\n#\ta.txt';
    expect(stripConflictNotes(`Fix\n\nWhy.\n\n${notes}`)).toBe('Fix\n\nWhy.');
  });

  it("leaves the user's own lines, even those starting with #", () => {
    expect(stripConflictNotes('#12 Fix\n\n# Notes\nConflicts: none')).toBe(
      '#12 Fix\n\n# Notes\nConflicts: none',
    );
  });
});

describe('parseStatus', () => {
  it('tells an upstream that is gone from one that is there', () => {
    const header = ['# branch.oid abc', '# branch.head main', '# branch.upstream origin/main'];

    expect(parseStatus(nul(...header, '# branch.ab +0 -0')).upstreamGone).toBe(false);
    expect(parseStatus(nul(...header)).upstreamGone).toBe(true);
    expect(parseStatus(nul('# branch.oid abc', '# branch.head main')).upstreamGone).toBe(false);
  });

  it('reads branch tracking headers', () => {
    const status = parseStatus(
      nul(
        '# branch.oid abc123',
        '# branch.head feature/login',
        '# branch.upstream origin/feature/login',
        '# branch.ab +2 -3',
      ),
    );
    expect(status).toMatchObject({
      headHash: 'abc123',
      branch: 'feature/login',
      detached: false,
      upstream: 'origin/feature/login',
      ahead: 2,
      behind: 3,
    });
  });

  it('recognises a detached head and an unborn branch', () => {
    expect(parseStatus(nul('# branch.oid abc', '# branch.head (detached)'))).toMatchObject({
      branch: null,
      detached: true,
    });
    expect(parseStatus(nul('# branch.oid (initial)', '# branch.head main'))).toMatchObject({
      branch: 'main',
      headHash: null,
    });
  });

  it('splits one file across staged and unstaged, keeping spaces in paths', () => {
    const status = parseStatus(nul('1 MM N... 100644 100644 100644 aaa bbb src/my file.js'));
    expect(status.staged).toEqual([
      { path: 'src/my file.js', originalPath: null, status: 'modified' },
    ]);
    expect(status.unstaged).toEqual([
      { path: 'src/my file.js', originalPath: null, status: 'modified' },
    ]);
  });

  it('pairs renames with their original path without misreading the next record', () => {
    const status = parseStatus(
      nul('2 R. N... 100644 100644 100644 aaa bbb R100 new name.js', 'old name.js', '? other.js'),
    );
    expect(status.staged).toEqual([
      { path: 'new name.js', originalPath: 'old name.js', status: 'renamed' },
    ]);
    expect(status.unstaged).toEqual([
      { path: 'other.js', originalPath: null, status: 'untracked' },
    ]);
  });

  it('reports conflicts', () => {
    const status = parseStatus(nul('u UU N... 100644 100644 100644 100644 a b c conflict me.js'));
    expect(status.conflicted).toEqual([
      { path: 'conflict me.js', originalPath: null, status: 'conflicted' },
    ]);
  });
});

describe('parseBranches', () => {
  const line = (...fields) => fields.join('\0');
  const commit = ['2026-01-01T00:00:00+00:00', 'Ada', 'Add thing'];

  it('separates local and remote branches and reads tracking', () => {
    const output = [
      line('refs/heads/main', 'abc', 'origin/main', 'ahead 1, behind 2', '*', ...commit, ''),
      line('refs/heads/old', 'def', 'origin/old', 'gone', ' ', ...commit, ''),
      line('refs/remotes/origin/HEAD', 'abc', '', '', ' ', ...commit, 'refs/remotes/origin/main'),
      line('refs/remotes/origin/feature/x', 'abc', '', '', ' ', ...commit, ''),
    ].join('\n');

    const { local, remote } = parseBranches(output, ['origin']);

    expect(local[0]).toMatchObject({ name: 'main', isCurrent: true, ahead: 1, behind: 2 });
    expect(local[1]).toMatchObject({ name: 'old', isCurrent: false, upstreamGone: true });
    expect(remote).toHaveLength(1);
    expect(remote[0]).toMatchObject({
      name: 'origin/feature/x',
      remote: 'origin',
      localName: 'feature/x',
    });
  });

  it("marks the remote's default branch and the local branch tracking it", () => {
    const output = [
      line('refs/heads/trunk', 'abc', 'origin/trunk', '', '*', ...commit, ''),
      line('refs/heads/topic', 'def', 'origin/topic', '', ' ', ...commit, ''),
      line('refs/remotes/origin/HEAD', 'abc', '', '', ' ', ...commit, 'refs/remotes/origin/trunk'),
      line('refs/remotes/origin/topic', 'def', '', '', ' ', ...commit, ''),
      line('refs/remotes/origin/trunk', 'abc', '', '', ' ', ...commit, ''),
    ].join('\n');

    const { local, remote } = parseBranches(output, ['origin']);

    expect(local.map(({ name, isDefault }) => [name, isDefault])).toEqual([
      ['trunk', true],
      ['topic', false],
    ]);
    expect(remote.map(({ name, isDefault }) => [name, isDefault])).toEqual([
      ['origin/topic', false],
      ['origin/trunk', true],
    ]);
  });

  it('says where a branch is checked out', () => {
    const output = [
      line('refs/heads/main', 'abc', '', '', '*', ...commit, '', 'D:/work/repo'),
      line('refs/heads/side', 'def', '', '', ' ', ...commit, '', 'D:/work/repo-side'),
      line('refs/heads/idle', 'def', '', '', ' ', ...commit, '', ''),
    ].join('\n');

    const { local } = parseBranches(output, []);
    expect(local.map((branch) => branch.worktreePath)).toEqual([
      'D:/work/repo',
      'D:/work/repo-side',
      null,
    ]);
  });
});

describe('parseWorktrees', () => {
  it('reads each working tree, the main one first', () => {
    const output = [
      'worktree D:/work/repo',
      'HEAD 1111111111111111111111111111111111111111',
      'branch refs/heads/main',
      '',
      'worktree D:/work/repo-side',
      'HEAD 2222222222222222222222222222222222222222',
      'branch refs/heads/feature/side',
      'locked on a USB drive',
      '',
      'worktree D:/work/gone',
      'HEAD 3333333333333333333333333333333333333333',
      'detached',
      'prunable gitdir file points to non-existent location',
      '',
    ].join('\n');

    expect(parseWorktrees(output)).toEqual([
      {
        path: 'D:/work/repo',
        head: '1111111111111111111111111111111111111111',
        branch: 'main',
        isMain: true,
        isBare: false,
        isDetached: false,
        locked: false,
        lockReason: null,
        prunable: false,
      },
      expect.objectContaining({
        path: 'D:/work/repo-side',
        branch: 'feature/side',
        isMain: false,
        locked: true,
        lockReason: 'on a USB drive',
      }),
      expect.objectContaining({ branch: null, isDetached: true, prunable: true }),
    ]);
  });
});

describe('parseNameStatus', () => {
  it('reads each kind of change', () => {
    expect(parseNameStatus('M\0a.txt\0A\0b.txt\0D\0c.txt\0')).toEqual([
      { path: 'a.txt', status: 'modified' },
      { path: 'b.txt', status: 'added' },
      { path: 'c.txt', status: 'deleted' },
    ]);
  });

  it('reads the two paths of a rename, without counting the second as a change', () => {
    expect(parseNameStatus('R097\0old name.txt\0new name.txt\0M\0after.txt\0')).toEqual([
      { path: 'new name.txt', status: 'renamed', originalPath: 'old name.txt' },
      { path: 'after.txt', status: 'modified' },
    ]);
  });

  it('finds nothing in empty output', () => {
    expect(parseNameStatus('')).toEqual([]);
  });
});

describe('parseStashes', () => {
  it('splits branch from message and numbers stashes newest first', () => {
    const stashes = parseStashes(
      [
        'On feature/a: my note: with colon\x002026-01-02T00:00:00+00:00\x00s1\x00base1 index1 untracked1',
        'WIP on main: abc123 Fix thing\x002026-01-01T00:00:00+00:00\x00s2\x00base2 index2',
      ].join('\n'),
    );

    expect(stashes).toEqual([
      {
        ref: 'stash@{0}',
        branch: 'feature/a',
        message: 'my note: with colon',
        date: '2026-01-02T00:00:00+00:00',
        hash: 's1',
        parents: ['base1', 'index1', 'untracked1'],
      },
      {
        ref: 'stash@{1}',
        branch: 'main',
        message: 'WIP: Fix thing',
        date: '2026-01-01T00:00:00+00:00',
        hash: 's2',
        parents: ['base2', 'index2'],
      },
    ]);
  });

  it('keeps subjects it does not recognise', () => {
    const [stash] = parseStashes('custom text\x002026-01-01T00:00:00+00:00');
    expect(stash).toMatchObject({ branch: null, message: 'custom text' });
  });
});

describe('parseCommits', () => {
  it('reads decorations, parents and subjects containing separators', () => {
    const record = [
      'hash1',
      'h1',
      'p1 p2',
      'Ada',
      'ada@example.com',
      '2026-01-01T00:00:00+00:00',
      'HEAD -> refs/heads/main, tag: refs/tags/v1, refs/remotes/origin/feature/x, refs/heads/dev',
      'Merge: a, b',
    ].join('\0');

    const [commit] = parseCommits(`${record}\x1e\n`, ['origin']);

    expect(commit.parents).toEqual(['p1', 'p2']);
    expect(commit.subject).toBe('Merge: a, b');
    expect(commit.refs).toEqual([
      { type: 'head', name: 'main' },
      { type: 'tag', name: 'v1' },
      { type: 'remote', name: 'origin/feature/x', remote: 'origin', localName: 'feature/x' },
      { type: 'branch', name: 'dev' },
    ]);
  });

  it('marks a detached HEAD and hides remote HEAD aliases', () => {
    const refs = 'HEAD, refs/remotes/origin/HEAD, refs/remotes/origin/main';
    const record = ['h', 's', '', 'A', 'a@b.c', 'date', refs, 'x'];

    const [commit] = parseCommits(`${record.join('\0')}\x1e`, ['origin']);

    expect(commit.refs).toEqual([
      { type: 'head', name: 'HEAD' },
      { type: 'remote', name: 'origin/main', remote: 'origin', localName: 'main' },
    ]);
  });
});

describe('parseCheckouts', () => {
  const entry = (seconds, subject) => `HEAD@{${seconds}}\0${subject}`;
  const iso = (seconds) => new Date(seconds * 1000).toISOString();

  it('keeps the latest time for each branch, on either side of a move', () => {
    const checkouts = parseCheckouts(
      [
        entry(300, 'checkout: moving from main to feature/x'),
        entry(200, 'commit: Add thing'),
        entry(100, 'checkout: moving from old to main'),
      ].join('\n'),
    );

    expect(Object.fromEntries(checkouts)).toEqual({
      main: iso(300),
      'feature/x': iso(300),
      old: iso(100),
    });
  });

  it('handles an empty reflog', () => {
    expect(parseCheckouts('').size).toBe(0);
  });
});

describe('parseReflogSubject', () => {
  it('names the action by its first word', () => {
    expect(parseReflogSubject('commit: Add thing')).toEqual({
      action: 'commit',
      message: 'Add thing',
    });
    expect(parseReflogSubject('checkout: moving from main to topic').action).toBe('checkout');
    expect(parseReflogSubject('cherry-pick: Fix it').action).toBe('cherry-pick');
    expect(parseReflogSubject('reset: moving to HEAD~1')).toEqual({
      action: 'reset',
      message: 'moving to HEAD~1',
    });
  });

  it('drops the qualifier in brackets, but names amends and merge commits', () => {
    expect(parseReflogSubject('commit (initial): First').action).toBe('commit');
    expect(parseReflogSubject('commit (amend): Better').action).toBe('amend');
    expect(parseReflogSubject('commit (merge): Merge branch topic').action).toBe('merge');
    expect(parseReflogSubject('rebase (pick): Fix it')).toEqual({
      action: 'rebase',
      message: 'Fix it',
    });
    expect(parseReflogSubject('pull --rebase (finish): returning to refs/heads/main').action).toBe(
      'pull',
    );
    expect(parseReflogSubject('merge topic: Fast-forward').action).toBe('merge');
  });

  it('copes with a subject that has no message', () => {
    expect(parseReflogSubject('rebase (finish)')).toEqual({ action: 'rebase', message: '' });
  });
});

describe('parseReflog', () => {
  const line = (hash, when, subject) => [hash, `HEAD@{${when}}`, subject, '2020-01-01T00:00:00Z'].join('\0');

  it('numbers entries from the newest and uses the time of the reflog entry', () => {
    const entries = parseReflog(
      [
        line('a'.repeat(40), '2026-11-20T10:00:00+00:00', 'commit (amend): Better'),
        line('b'.repeat(40), '2026-11-20T09:00:00+00:00', 'reset: moving to HEAD~1'),
      ].join('\n'),
    );

    expect(entries[0]).toMatchObject({
      index: 0,
      selector: 'HEAD@{0}',
      shortHash: 'aaaaaaa',
      action: 'amend',
      message: 'Better',
      date: '2026-11-20T10:00:00+00:00',
      reachable: true,
    });
    expect(entries[1]).toMatchObject({ index: 1, selector: 'HEAD@{1}', action: 'reset' });
  });

  it('names a branch reflog by the branch', () => {
    const [entry] = parseReflog(line('c'.repeat(40), '2026-11-20T10:00:00+00:00', 'commit: x'), 'topic');
    expect(entry.selector).toBe('topic@{0}');
  });

  it('falls back to the commit date when the entry has no usable time', () => {
    const [entry] = parseReflog(line('d'.repeat(40), '3', 'commit: x'));
    expect(entry.date).toBe('2020-01-01T00:00:00Z');
  });

  it('handles an empty reflog', () => {
    expect(parseReflog('')).toEqual([]);
  });
});

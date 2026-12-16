import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { RepositoryStore } from './store/repositoryStore.js';

let sandbox;
let server;
let baseUrl;

const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

async function request(method, route, body) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function listen() {
  const app = createApp({ store: new RepositoryStore(path.join(sandbox, 'data')) });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
}

const stopListening = () => new Promise((resolve) => { server.close(resolve); });

beforeAll(async () => {
  sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'gitty-up-hotswap-test-'));
  await listen();
});

afterAll(async () => {
  await stopListening();
  await fs.rm(sandbox, { recursive: true, force: true, maxRetries: 5 });
});

let count = 0;
let root;
/** The main working tree, and a worktree on each of the branches agent-a and agent-b. */
let main;
let agentA;
let agentB;
let api;

const write = async (folder, file, content) => {
  await fs.mkdir(path.dirname(path.join(folder, file)), { recursive: true });
  await fs.writeFile(path.join(folder, file), content);
};
const read = (folder, file) => fs.readFile(path.join(folder, file), 'utf8').catch(() => null);
const commitAll = (folder, message) => {
  git(folder, 'add', '--all');
  git(folder, 'commit', '-m', message);
  return git(folder, 'rev-parse', 'HEAD');
};
const statusOf = (folder) => git(folder, 'status', '--porcelain=v2', '--untracked-files=all');
const branchOf = (folder) => git(folder, 'branch', '--show-current');
const hotswapRefs = () => git(main, 'for-each-ref', '--format=%(refname)', 'refs/gitty-up');

const swapIn = (folder, options = {}) =>
  request('POST', `${api}/worktrees/hotswap/in`, { path: folder, ...options });
const swapOut = (options = {}) => request('POST', `${api}/worktrees/hotswap/out`, options);
const refresh = (options = {}) => request('POST', `${api}/worktrees/hotswap/refresh`, options);
const getHotswap = async () => (await request('GET', `${api}/worktrees/hotswap`)).body;

/** Every file in a folder but git's own, with its bytes. */
async function readAll(folder) {
  const files = {};
  for (const entry of await fs.readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/');
    if (file === '.git' || file.startsWith('.git/')) continue;
    files[file] = await fs.readFile(path.join(folder, file), 'latin1');
  }
  return files;
}

/** Everything about a working tree that a hotswap could disturb. */
async function describeTree(folder) {
  return {
    files: await readAll(folder),
    status: statusOf(folder),
    staged: git(folder, 'ls-files', '--stage'),
    branch: branchOf(folder),
    head: git(folder, 'rev-parse', 'HEAD'),
    stashes: git(folder, 'stash', 'list', '--format=%H %gs'),
  };
}

/** Uncommitted changes of every kind git knows, beside ignored files and a stash. */
async function makeMess(folder) {
  await write(folder, 'shared.txt', 'stashed\n');
  git(folder, 'stash', 'push', '-m', 'mine');
  await write(folder, 'new-staged.txt', 'new and staged\n');
  git(folder, 'add', 'new-staged.txt');
  await write(folder, 'partly.txt', 'one staged\ntwo\n');
  git(folder, 'add', 'partly.txt');
  await write(folder, 'partly.txt', 'one staged\ntwo unstaged\n');
  await write(folder, 'shared.txt', 'edited in main\n');
  await fs.rm(path.join(folder, 'gone-unstaged.txt'));
  git(folder, 'rm', '--quiet', 'gone-staged.txt');
  await write(folder, 'notes/with spaces é.txt', 'untracked\n');
  await write(folder, 'binary.bin', Buffer.from([0, 255, 13, 10, 0, 10]));
}

beforeEach(async () => {
  count += 1;
  root = path.join(sandbox, `repo-${count}`);
  main = path.join(root, 'app');
  agentA = path.join(root, 'agent-a');
  agentB = path.join(root, 'agent-b');
  await fs.mkdir(main, { recursive: true });
  git(main, 'init', '--initial-branch=main');
  git(main, 'config', 'user.name', 'Test');
  git(main, 'config', 'user.email', 'test@example.com');
  git(main, 'config', 'commit.gpgsign', 'false');
  git(main, 'config', 'core.autocrlf', 'false');
  for (const file of ['shared.txt', 'partly.txt', 'gone-unstaged.txt', 'gone-staged.txt']) {
    await write(main, file, 'one\ntwo\n');
  }
  await write(main, '.gitignore', '.env\nnode_modules/\n');
  await write(main, 'package-lock.json', '{}\n');
  commitAll(main, 'Initial commit');
  git(main, 'worktree', 'add', '-b', 'agent-a', agentA);
  git(main, 'worktree', 'add', '-b', 'agent-b', agentB);
  await write(agentA, 'feature-a.txt', 'a\n');
  commitAll(agentA, 'Add feature A');
  await write(agentB, 'feature-b.txt', 'b\n');
  commitAll(agentB, 'Add feature B');
  await write(main, '.env', 'SECRET=1\n');
  await write(main, 'node_modules/pkg/index.js', 'installed\n');

  const { body } = await request('POST', '/api/repositories', { path: main });
  api = `/api/repositories/${body.id}`;
});

describe('previewing a worktree', () => {
  it('copies its commits and uncommitted files, and never writes to it', async () => {
    await write(agentA, 'shared.txt', 'agent edit\n');
    await write(agentA, 'draft/new.txt', 'agent file\n');
    const before = await describeTree(agentA);

    const { status, body } = await swapIn(agentA);
    expect(status).toBe(200);
    expect(body.hotswap).toMatchObject({
      active: true,
      isHost: true,
      interrupted: false,
      mode: 'preview',
      parked: { branch: 'main', hasChanges: false },
      source: { worktreeName: 'agent-a', branch: 'agent-a', hadChanges: true },
    });
    expect(branchOf(main)).toBe('');
    expect(git(main, 'rev-parse', 'HEAD')).toBe(git(main, 'rev-parse', 'agent-a'));
    expect(await read(main, 'feature-a.txt')).toBe('a\n');
    expect(await read(main, 'shared.txt')).toBe('agent edit\n');
    expect(await read(main, 'draft/new.txt')).toBe('agent file\n');
    expect(statusOf(main)).toBe(before.status);
    expect(await describeTree(agentA)).toEqual(before);
  });

  it('swaps back unasked when only the worktree’s own changes came along', async () => {
    const before = await describeTree(main);
    await write(agentA, 'shared.txt', 'agent edit\n');
    await write(agentA, 'draft/new.txt', 'agent file\n');
    await swapIn(agentA);

    const { status, body } = await swapOut();
    expect(status).toBe(200);
    expect(body).toMatchObject({ restoredBranch: 'main', detachedReason: null });
    expect(await describeTree(main)).toEqual(before);
    expect(hotswapRefs()).toBe('');
    expect(await getHotswap()).toEqual({ active: false, canHost: true });
  });

  it('refreshes with what the worktree has since, committed or not', async () => {
    await write(agentA, 'shared.txt', 'first\n');
    await swapIn(agentA);
    await write(agentA, 'feature-a.txt', 'a, better\n');
    const head = commitAll(agentA, 'Better');
    await write(agentA, 'shared.txt', 'second\n');
    await write(agentA, 'later.txt', 'later\n');

    expect((await refresh()).status).toBe(200);
    expect(git(main, 'rev-parse', 'HEAD')).toBe(head);
    expect(await read(main, 'feature-a.txt')).toBe('a, better\n');
    expect(await read(main, 'shared.txt')).toBe('second\n');
    expect(await read(main, 'later.txt')).toBe('later\n');
    expect(statusOf(main)).toBe(statusOf(agentA));
  });

  it('leaves the files that did not change alone, so watchers stay quiet', async () => {
    await write(agentA, 'draft.txt', 'same throughout\n');
    await swapIn(agentA);
    const before = await fs.stat(path.join(main, 'draft.txt'));
    const shared = await fs.stat(path.join(main, 'shared.txt'));
    await write(agentA, 'feature-a.txt', 'changed\n');
    await refresh();
    expect((await fs.stat(path.join(main, 'draft.txt'))).mtimeMs).toBe(before.mtimeMs);
    expect((await fs.stat(path.join(main, 'shared.txt'))).mtimeMs).toBe(shared.mtimeMs);
  });

  it('refreshes when the same worktree is swapped in again', async () => {
    await swapIn(agentA);
    await write(agentA, 'later.txt', 'later\n');
    expect((await swapIn(agentA)).status).toBe(200);
    expect(await read(main, 'later.txt')).toBe('later\n');
  });

  it('asks before refreshing over edits made here', async () => {
    await write(agentA, 'shared.txt', 'agent edit\n');
    await swapIn(agentA);
    await write(main, 'feature-a.txt', 'tried something\n');

    const { status, body } = await refresh();
    expect(status).toBe(409);
    expect(body.error).toMatchObject({ code: 'HOTSWAP_EDITS', details: { files: 1, commits: 0 } });
    expect(await read(main, 'feature-a.txt')).toBe('tried something\n');

    expect((await refresh({ force: true })).status).toBe(200);
    expect(await read(main, 'feature-a.txt')).toBe('a\n');
  });

  it('previews a worktree with no branch, even when asked to take it over', async () => {
    git(agentA, 'switch', '--detach');
    const { body } = await swapIn(agentA, { mode: 'takeover' });
    expect(body.hotswap).toMatchObject({ mode: 'preview', source: { branch: null } });
    expect((await swapOut()).status).toBe(200);
    expect(branchOf(main)).toBe('main');
  });

  it('works while another program holds the worktree’s index', async () => {
    const lock = path.resolve(agentA, git(agentA, 'rev-parse', '--git-path', 'index.lock'));
    await fs.writeFile(lock, '');
    expect((await swapIn(agentA)).status).toBe(200);
    await fs.rm(lock);
  });
});

describe('parking the main working tree', () => {
  it.each(['preview', 'takeover'])('restores every kind of change exactly, after a %s', async (mode) => {
    await makeMess(main);
    const before = await describeTree(main);

    const { status, body } = await swapIn(agentA, { mode });
    expect(status).toBe(200);
    expect(body.hotswap.parked).toMatchObject({ hasChanges: true, changedCount: 7 });
    // None of it shows while swapped, and what is ignored stays where it was.
    expect(statusOf(main)).toBe('');
    expect(await read(main, 'notes/with spaces é.txt')).toBeNull();
    expect(await read(main, '.env')).toBe('SECRET=1\n');
    expect(await read(main, 'node_modules/pkg/index.js')).toBe('installed\n');
    expect(git(main, 'stash', 'list', '--format=%H %gs')).toBe(before.stashes);

    expect((await swapOut()).status).toBe(200);
    expect(await describeTree(main)).toEqual(before);
  });

  it('brings files back byte for byte where git converts line endings', async () => {
    git(main, 'config', 'core.autocrlf', 'true');
    await write(main, 'script.sh', 'echo\necho\n');
    await write(main, 'shared.txt', 'edited\nwith LF\n');
    await write(main, 'partly.txt', 'mixed\r\nendings\n');
    const before = await readAll(main);
    expect(await swapIn(agentA)).toMatchObject({ status: 200 });
    expect(await swapOut()).toMatchObject({ status: 200 });
    expect(await readAll(main)).toEqual(before);
  });

  it('keeps edits to an ignored file that is tracked anyway', async () => {
    await write(main, '.gitignore', '.env\nnode_modules/\nforced.log\n');
    await write(main, 'forced.log', 'staged\n');
    git(main, 'add', '--force', 'forced.log');
    await write(main, 'forced.log', 'edited since\n');
    const before = await describeTree(main);
    await swapIn(agentA);
    await swapOut();
    expect(await describeTree(main)).toEqual(before);
  });

  it('keeps a file just untracked and ignored, which the other branch still tracks', async () => {
    await write(main, 'config.json', 'shared\n');
    commitAll(main, 'Track config');
    git(agentA, 'merge', 'main');
    await write(main, 'config.json', 'my own settings\n');
    git(main, 'rm', '--quiet', '--cached', 'config.json');
    await write(main, '.gitignore', '.env\nnode_modules/\nconfig.json\n');
    const before = await describeTree(main);

    expect((await swapIn(agentA)).status).toBe(200);
    expect(await read(main, 'config.json')).toBe('shared\n');
    expect((await swapOut()).status).toBe(200);
    expect(await describeTree(main)).toEqual(before);
  });

  it('keeps ignored files that the other branch does not ignore', async () => {
    await write(agentA, '.gitignore', 'node_modules/\n');
    commitAll(agentA, 'Stop ignoring .env');
    await swapIn(agentA);
    expect(await read(main, '.env')).toBe('SECRET=1\n');
    await write(agentA, 'later.txt', 'later\n');
    expect((await refresh()).status).toBe(200);
    expect((await swapOut()).status).toBe(200);
    expect(await read(main, '.env')).toBe('SECRET=1\n');
  });

  it('refuses to overwrite an ignored file that the other branch tracks', async () => {
    await write(main, '.gitignore', '.env\nnode_modules/\nlocal.db\n');
    commitAll(main, 'Ignore the database');
    await write(main, 'local.db', 'my data\n');
    await write(agentA, 'local.db', 'theirs\n');
    commitAll(agentA, 'Track the database');
    const before = await describeTree(main);

    const { status, body } = await swapIn(agentA);
    expect(status).toBe(409);
    expect(body.error.code).toBe('HOTSWAP_BLOCKED');
    expect(body.error.message).toContain('would replace your local.db with the one in agent-a');
    expect(await describeTree(main)).toEqual(before);
    expect((await getHotswap()).active).toBe(false);
  });

  it('refuses to park changes git has been told not to see', async () => {
    git(main, 'update-index', '--skip-worktree', 'shared.txt');
    await write(main, 'shared.txt', 'hidden edit\n');
    const { status, body } = await swapIn(agentA);
    expect(status).toBe(409);
    expect(body.error.message).toContain('shared.txt');
    expect(await read(main, 'shared.txt')).toBe('hidden edit\n');
  });

  it('leaves a repository inside this one alone', async () => {
    const inner = path.join(main, 'inner');
    await write(inner, 'file.txt', 'inner\n');
    git(inner, 'init');
    await swapIn(agentA);
    await swapOut();
    expect(await read(inner, 'file.txt')).toBe('inner\n');
  });

  it('goes back to a detached HEAD', async () => {
    git(main, 'switch', '--detach');
    await write(main, 'shared.txt', 'edited\n');
    const before = await describeTree(main);
    await swapIn(agentA);
    const { body } = await swapOut();
    expect(body).toMatchObject({ restoredBranch: null, detachedReason: null });
    expect(await describeTree(main)).toEqual(before);
  });

  it('needs no name or email to be set up', async () => {
    git(main, 'config', 'user.useConfigOnly', 'true');
    git(main, 'config', 'user.name', '');
    git(main, 'config', 'user.email', '');
    await write(main, 'shared.txt', 'edited\n');
    expect((await swapIn(agentA)).status).toBe(200);
    expect((await swapOut()).status).toBe(200);
    expect(await read(main, 'shared.txt')).toBe('edited\n');
  });

  it('asks before copying a lot of untracked files', async () => {
    const dump = await fs.open(path.join(main, 'dump.bin'), 'w');
    await dump.truncate(101 * 1024 * 1024);
    await dump.close();
    const { status, body } = await swapIn(agentA);
    expect(status).toBe(409);
    expect(body.error.code).toBe('HOTSWAP_TOO_LARGE');
    expect((await swapIn(agentA, { allowLargeUntracked: true })).status).toBe(200);
    expect((await swapOut()).status).toBe(200);
    expect((await fs.stat(path.join(main, 'dump.bin'))).size).toBe(101 * 1024 * 1024);
  }, 60_000);
});

describe('when the parked branch changes meanwhile', () => {
  it('follows the branch when nothing uncommitted was parked', async () => {
    await swapIn(agentA);
    const moved = git(main, 'commit-tree', 'main^{tree}', '-p', 'main', '-m', 'Elsewhere');
    git(main, 'update-ref', 'refs/heads/main', moved);
    const { body } = await swapOut();
    expect(body).toMatchObject({ restoredBranch: 'main', restoredCommit: moved });
    expect(statusOf(main)).toBe('');
  });

  it('restores changes onto the commit they were made on, detached', async () => {
    await write(main, 'shared.txt', 'edited\n');
    const before = await describeTree(main);
    await swapIn(agentA);
    git(main, 'update-ref', 'refs/heads/main', 'agent-b');
    const { status, body } = await swapOut();
    expect(status).toBe(200);
    expect(body).toMatchObject({ restoredBranch: null, detachedReason: 'main has moved since' });
    expect(await describeTree(main)).toEqual({ ...before, branch: '' });
  });

  it('does not take the branch from a worktree that checked it out', async () => {
    await swapIn(agentA);
    git(agentB, 'switch', 'main');
    const { status, body } = await swapOut();
    expect(status).toBe(200);
    expect(body.restoredBranch).toBeNull();
    expect(body.detachedReason).toContain('agent-b');
    expect(branchOf(agentB)).toBe('main');
  });
});

describe('edits made while previewing', () => {
  beforeEach(async () => {
    await write(agentA, 'draft.txt', 'agent draft\n');
    await swapIn(agentA);
    await write(main, 'feature-a.txt', 'fixed here\n');
    await write(main, 'added.txt', 'added here\n');
  });

  it('asks what to do with them', async () => {
    const { status, body } = await swapOut();
    expect(status).toBe(409);
    expect(body.error).toMatchObject({ code: 'HOTSWAP_EDITS', details: { files: 2, commits: 0 } });
    expect(await read(main, 'feature-a.txt')).toBe('fixed here\n');
  });

  it('discards them', async () => {
    const before = await describeTree(agentA);
    expect((await swapOut({ onChanges: 'discard' })).status).toBe(200);
    expect(await read(main, 'added.txt')).toBeNull();
    expect(statusOf(main)).toBe('');
    expect(await describeTree(agentA)).toEqual(before);
  });

  it('carries them to the worktree, beside what it has done since', async () => {
    await write(agentA, 'draft.txt', 'agent draft, continued\n');
    git(agentA, 'add', 'draft.txt');
    expect((await swapOut({ onChanges: 'carry' })).status).toBe(200);
    expect(await read(agentA, 'feature-a.txt')).toBe('fixed here\n');
    expect(await read(agentA, 'added.txt')).toBe('added here\n');
    expect(await read(agentA, 'draft.txt')).toBe('agent draft, continued\n');
    expect(git(agentA, 'diff', '--cached', '--name-only')).toBe('draft.txt');
    expect(branchOf(main)).toBe('main');
    expect(statusOf(main)).toBe('');
  });

  it('carries nothing when the worktree changed one of the same files', async () => {
    await write(agentA, 'feature-a.txt', 'changed there too\n');
    const { status, body } = await swapOut({ onChanges: 'carry' });
    expect(status).toBe(409);
    expect(body.error.message).toContain('have changed in agent-a');
    expect(await read(agentA, 'feature-a.txt')).toBe('changed there too\n');
    expect(await read(agentA, 'added.txt')).toBeNull();
    expect(await read(main, 'feature-a.txt')).toBe('fixed here\n');
    expect(await getHotswap()).toMatchObject({ active: true, interrupted: false });
  });

  it('carries nothing over a file that is ignored in the worktree', async () => {
    await write(agentA, '.env', 'SECRET=theirs\n');
    await write(main, '.env', 'SECRET=mine\n');
    git(main, 'add', '--force', '.env');
    const { status, body } = await swapOut({ onChanges: 'carry' });
    expect(status).toBe(409);
    expect(body.error.code).toBe('HOTSWAP_BLOCKED');
    expect(body.error.message).toContain('would replace .env in agent-a with the one here');
    expect(await read(agentA, '.env')).toBe('SECRET=theirs\n');
    expect(await read(agentA, 'added.txt')).toBeNull();
    expect(await read(main, '.env')).toBe('SECRET=mine\n');
    expect(await getHotswap()).toMatchObject({ active: true, interrupted: false });
  });

  it('counts commits made on no branch, and can carry what they hold', async () => {
    commitAll(main, 'Made in a preview');
    const { body } = await swapOut();
    expect(body.error).toMatchObject({ code: 'HOTSWAP_EDITS', details: { files: 0, commits: 1 } });
    expect((await swapOut({ onChanges: 'carry' })).status).toBe(200);
    expect(await read(agentA, 'added.txt')).toBe('added here\n');
  });

  it('does not ask about commits that were given a branch', async () => {
    commitAll(main, 'Made in a preview');
    await request('POST', `${api}/branches`, { name: 'kept', switchTo: false });
    expect((await swapOut()).status).toBe(200);
    expect(git(main, 'show', 'kept:added.txt')).toBe('added here');
  });

  it('keeps them from being lost by going on to another worktree', async () => {
    const { status, body } = await swapIn(agentB);
    expect(status).toBe(409);
    expect(body.error.code).toBe('HOTSWAP_EDITS');
    expect(await read(main, 'feature-a.txt')).toBe('fixed here\n');
  });
});

describe('taking a branch over', () => {
  it('checks it out here with the worktree’s staged, unstaged and untracked changes', async () => {
    await makeMess(agentA);
    const { status, staged } = await describeTree(agentA);
    const { body } = await swapIn(agentA, { mode: 'takeover' });
    expect(body.hotswap.mode).toBe('takeover');
    expect(branchOf(main)).toBe('agent-a');
    expect(branchOf(agentA)).toBe('');
    expect(statusOf(main)).toBe(status);
    expect(git(main, 'ls-files', '--stage')).toBe(staged);
  });

  it('gives the branch back with the same changes', async () => {
    await makeMess(agentA);
    const before = await describeTree(agentA);
    await swapIn(agentA, { mode: 'takeover' });
    expect((await swapOut()).status).toBe(200);
    expect(await describeTree(agentA)).toEqual(before);
    expect(branchOf(main)).toBe('main');
    expect(statusOf(main)).toBe('');
  });

  it('leaves the worktree at a commit made here, with what is still uncommitted', async () => {
    await write(agentA, 'draft.txt', 'agent draft\n');
    await swapIn(agentA, { mode: 'takeover' });
    await write(main, 'feature-a.txt', 'fixed here\n');
    git(main, 'add', 'feature-a.txt');
    git(main, 'commit', '-m', 'Fix');
    const head = git(main, 'rev-parse', 'HEAD');

    expect((await swapOut()).status).toBe(200);
    expect(branchOf(agentA)).toBe('agent-a');
    expect(git(agentA, 'rev-parse', 'HEAD')).toBe(head);
    expect(await read(agentA, 'feature-a.txt')).toBe('fixed here\n');
    expect(statusOf(agentA)).toBe('? draft.txt');
  });

  it('carries edits made here, staged ones still staged', async () => {
    await swapIn(agentA, { mode: 'takeover' });
    await write(main, 'feature-a.txt', 'staged here\n');
    git(main, 'add', 'feature-a.txt');
    await write(main, 'added.txt', 'added here\n');
    const status = statusOf(main);
    expect((await swapOut()).body.error.code).toBe('HOTSWAP_EDITS');
    expect((await swapOut({ onChanges: 'carry' })).status).toBe(200);
    expect(statusOf(agentA)).toBe(status);
    expect(await read(agentA, 'added.txt')).toBe('added here\n');
  });

  it('discards edits made here, but not the changes the worktree came with', async () => {
    await write(agentA, 'draft.txt', 'agent draft\n');
    const before = await describeTree(agentA);
    await swapIn(agentA, { mode: 'takeover' });
    await write(main, 'draft.txt', 'ruined here\n');
    expect((await swapOut({ onChanges: 'discard' })).status).toBe(200);
    expect(await describeTree(agentA)).toEqual(before);
  });

  it('does not overwrite what was done in the worktree’s folder meanwhile', async () => {
    await swapIn(agentA, { mode: 'takeover' });
    await write(main, 'feature-a.txt', 'here\n');
    await write(agentA, 'feature-a.txt', 'there\n');
    const { status } = await swapOut({ onChanges: 'carry' });
    expect(status).toBe(409);
    expect(await read(agentA, 'feature-a.txt')).toBe('there\n');
    expect(await read(main, 'feature-a.txt')).toBe('here\n');
    expect(branchOf(main)).toBe('agent-a');
    expect(await getHotswap()).toMatchObject({ mode: 'takeover', interrupted: false });
  });

  it('can follow a preview of the same worktree', async () => {
    await write(main, 'shared.txt', 'parked edit\n');
    const before = await describeTree(main);
    await swapIn(agentA);
    expect((await swapIn(agentA, { mode: 'takeover' })).status).toBe(200);
    expect(branchOf(main)).toBe('agent-a');
    await swapOut();
    expect(branchOf(agentA)).toBe('agent-a');
    expect(await describeTree(main)).toEqual(before);
  });

  it('swaps back after the worktree’s folder was deleted', async () => {
    await swapIn(agentA, { mode: 'takeover' });
    await fs.rm(agentA, { recursive: true, force: true, maxRetries: 5 });
    await write(main, 'feature-a.txt', 'edited\n');
    expect((await swapOut({ onChanges: 'carry' })).status).toBe(409);
    expect((await swapOut({ onChanges: 'discard' })).status).toBe(200);
    expect(branchOf(main)).toBe('main');
    expect(git(main, 'branch', '--list', 'agent-a')).toContain('agent-a');
  });
});

describe('when the worktree is deleted during a preview', () => {
  it('restores everything, with its folder, branch and entry gone', async () => {
    await makeMess(main);
    const before = await describeTree(main);
    await write(agentA, '.env', 'SECRET=theirs\n');
    await swapIn(agentA, { envChoice: 'theirs' });
    expect(await read(main, '.env')).toBe('SECRET=theirs\n');

    git(main, 'worktree', 'remove', '--force', agentA);
    git(main, 'branch', '-D', 'agent-a');
    git(main, 'reflog', 'expire', '--expire=now', '--all');
    git(main, 'gc', '--prune=now', '--quiet');
    expect(await getHotswap()).toMatchObject({ active: true, isHost: true, interrupted: false });
    const { status, body } = await refresh();
    expect(status).toBe(409);
    expect(body.error.message).toContain('Swap back instead');

    expect((await swapOut()).status).toBe(200);
    // The stash was only ever in the reflog that was just expired.
    expect(await describeTree(main)).toEqual({ ...before, stashes: expect.any(String) });
  });

  it('can still go on to another worktree, or discard edits that have nowhere to go', async () => {
    const before = await describeTree(main);
    await swapIn(agentA);
    await fs.rm(agentA, { recursive: true, force: true, maxRetries: 5 });
    expect((await swapIn(agentB)).status).toBe(200);
    await fs.rm(agentB, { recursive: true, force: true, maxRetries: 5 });
    await write(main, 'feature-b.txt', 'edited\n');
    expect((await swapOut({ onChanges: 'carry' })).status).toBe(409);
    expect(await read(main, 'feature-b.txt')).toBe('edited\n');
    expect((await swapOut({ onChanges: 'discard' })).status).toBe(200);
    expect(await describeTree(main)).toEqual(before);
  });
});

describe('.env files', () => {
  const MINE = 'SECRET=1\n';
  const THEIRS = 'SECRET=theirs\n';

  /** Has agent-a's branch track a .env of its own. */
  async function trackTheirs() {
    await write(agentA, '.env', THEIRS);
    git(agentA, 'add', '--force', '.env');
    return commitAll(agentA, 'Track .env');
  }

  /** Whether git holds a file with this content, in a commit or not. */
  function isInGit(content) {
    const hash = execFileSync('git', ['hash-object', '--stdin'], { cwd: main, input: content });
    try {
      git(main, 'cat-file', '-e', hash.toString().trim());
      return true;
    } catch {
      return false;
    }
  }
  const savedCopies = () => fs.readdir(path.join(main, '.git', 'gitty-up', 'env')).catch(() => []);

  it.each([
    ['ignored', () => write(agentA, '.env', THEIRS)],
    ['tracked', trackTheirs],
  ])('asks when the worktree’s differs, if %s there', async (_kind, setUp) => {
    await setUp();
    const before = await describeTree(main);
    const { status, body } = await swapIn(agentA);
    expect(status).toBe(409);
    expect(body.error.code).toBe('HOTSWAP_ENV');
    expect(body.error.details).toEqual({ files: [{ path: '.env', isMissing: false }] });
    expect(await describeTree(main)).toEqual(before);
    expect((await getHotswap()).active).toBe(false);
    expect((await swapIn(agentA, { envChoice: 'both' })).status).toBe(400);
  });

  it.each([
    ['ignored', 'mine', MINE],
    ['ignored', 'theirs', THEIRS],
    ['tracked', 'mine', MINE],
    ['tracked', 'theirs', THEIRS],
  ])('if %s there, uses %s and brings back its own', async (kind, envChoice, expected) => {
    if (kind === 'tracked') await trackTheirs();
    else await write(agentA, '.env', THEIRS);
    await makeMess(main);
    const before = await describeTree(main);
    const agentBefore = await describeTree(agentA);

    for (const mode of ['preview', 'takeover']) {
      const { status, body } = await swapIn(agentA, { mode, envChoice });
      expect(status).toBe(200);
      expect(body.hotswap.source.envFiles).toEqual(envChoice === 'theirs' ? ['.env'] : []);
      expect(await read(main, '.env')).toBe(expected);
      expect(statusOf(main)).toBe('');
      expect((await swapOut()).status).toBe(200);
      expect(await describeTree(main)).toEqual(before);
      expect(await describeTree(agentA)).toEqual(agentBefore);
    }
    expect(isInGit(MINE)).toBe(false);
    expect(await savedCopies()).toEqual([]);
  });

  it('says nothing when both are the same, whatever their line endings', async () => {
    await write(agentA, '.env', 'SECRET=1\r\n');
    git(agentA, 'add', '--force', '.env');
    commitAll(agentA, 'Track .env');
    const before = await describeTree(main);
    const { status, body } = await swapIn(agentA);
    expect(status).toBe(200);
    expect(body.hotswap.source.envFiles).toEqual([]);
    expect(statusOf(main)).toBe('');
    expect((await swapOut()).status).toBe(200);
    expect(await describeTree(main)).toEqual(before);
  });

  it('keeps its own out of commits, stashes and resets on a branch that tracks one', async () => {
    const head = await trackTheirs();
    await swapIn(agentA, { mode: 'takeover', envChoice: 'mine' });
    await write(main, 'feature-a.txt', 'better\n');
    commitAll(main, 'Better');
    expect(git(main, 'diff', '--name-only', head, 'HEAD')).toBe('feature-a.txt');
    await write(main, 'feature-a.txt', 'stashed\n');
    git(main, 'stash', 'push', '--include-untracked');
    git(main, 'reset', '--hard');
    expect(await read(main, '.env')).toBe(MINE);

    expect((await swapOut()).status).toBe(200);
    expect(await read(main, '.env')).toBe(MINE);
    expect(await read(agentA, '.env')).toBe(THEIRS);
    expect(await read(agentA, 'feature-a.txt')).toBe('better\n');
    expect(statusOf(agentA)).toBe('');
    expect(isInGit(MINE)).toBe(false);
  });

  it('leaves uncommitted changes to a tracked one alone in the worktree', async () => {
    await trackTheirs();
    await write(agentA, '.env', 'SECRET=uncommitted\n');
    await swapIn(agentA, { mode: 'takeover', envChoice: 'mine' });
    await write(main, 'feature-a.txt', 'better\n');
    commitAll(main, 'Better');
    expect((await swapOut({ onChanges: 'carry' })).status).toBe(200);
    expect(await read(agentA, '.env')).toBe('SECRET=uncommitted\n');
    expect(await read(agentA, 'feature-a.txt')).toBe('better\n');
    expect(statusOf(agentA)).toContain('.env');
    expect(await read(main, '.env')).toBe(MINE);
  });

  it('keeps edits made to its own during the swap', async () => {
    await write(agentA, '.env', THEIRS);
    await swapIn(agentA, { envChoice: 'mine' });
    await write(main, '.env', 'SECRET=2\n');
    expect((await refresh()).status).toBe(200);
    expect((await swapOut()).status).toBe(200);
    expect(await read(main, '.env')).toBe('SECRET=2\n');
    expect(await read(agentA, '.env')).toBe(THEIRS);
  });

  it('does not ask again when refreshing, and follows the worktree’s', async () => {
    await write(agentA, '.env', THEIRS);
    await swapIn(agentA, { envChoice: 'theirs' });
    await write(agentA, '.env', 'SECRET=newer\n');
    expect((await refresh()).status).toBe(200);
    expect(await read(main, '.env')).toBe('SECRET=newer\n');
    expect(await savedCopies()).toHaveLength(1);

    // With theirs gone, there is only its own to use.
    await fs.rm(path.join(agentA, '.env'));
    expect((await refresh()).status).toBe(200);
    expect(await read(main, '.env')).toBe(MINE);
    await swapOut();
    expect(await read(main, '.env')).toBe(MINE);
  });

  it('asks while refreshing about one that has only come to differ since', async () => {
    await swapIn(agentA);
    await write(agentA, '.env', THEIRS);
    expect((await refresh()).body.error.code).toBe('HOTSWAP_ENV');
    expect((await refresh({ envChoice: 'theirs' })).status).toBe(200);
    expect(await read(main, '.env')).toBe(THEIRS);
    await swapOut();
    expect(await read(main, '.env')).toBe(MINE);
  });

  it('brings one that is missing here, and takes it away again', async () => {
    await write(agentA, 'apps/api/.env.local', 'PORT=1\n');
    git(main, 'config', 'core.excludesFile', path.join(root, 'ignore'));
    await write(root, 'ignore', '.env.local\n');
    const { body } = await swapIn(agentA);
    expect(body.error.details.files).toEqual([{ path: 'apps/api/.env.local', isMissing: true }]);
    expect((await swapIn(agentA, { envChoice: 'theirs' })).status).toBe(200);
    expect(await read(main, 'apps/api/.env.local')).toBe('PORT=1\n');
    expect((await swapOut()).status).toBe(200);
    expect(await fs.readdir(main)).not.toContain('apps');
    expect(await read(main, '.env')).toBe(MINE);
  });

  it.each(['preview', 'takeover'])('asks about edits to the worktree’s, after a %s', async (mode) => {
    await write(agentA, '.env', THEIRS);
    await swapIn(agentA, { mode, envChoice: 'theirs' });
    await write(main, '.env', 'SECRET=edited\n');
    const { body } = await swapOut();
    expect(body.error).toMatchObject({ code: 'HOTSWAP_EDITS', details: { files: 1, commits: 0 } });
    expect((await swapOut({ onChanges: 'carry' })).status).toBe(200);
    expect(await read(agentA, '.env')).toBe('SECRET=edited\n');
    expect(await read(main, '.env')).toBe(MINE);
  });

  it('carries nothing over one that changed in the worktree too', async () => {
    await write(agentA, '.env', THEIRS);
    await swapIn(agentA, { envChoice: 'theirs' });
    await write(main, '.env', 'SECRET=edited\n');
    await write(main, 'feature-a.txt', 'edited\n');
    await write(agentA, '.env', 'SECRET=newer\n');
    expect((await swapOut({ onChanges: 'carry' })).body.error.message).toContain('.env has changed');
    expect(await read(agentA, '.env')).toBe('SECRET=newer\n');
    expect(await read(agentA, 'feature-a.txt')).toBe('a\n');
    expect((await swapOut({ onChanges: 'discard' })).status).toBe(200);
    expect(await read(main, '.env')).toBe(MINE);
  });

  it.each([
    ['theirs', 'theirs'],
    ['theirs', 'mine'],
    ['mine', 'theirs'],
  ])('keeps its own safe from one worktree to the next, %s and then %s', async (first, second) => {
    await trackTheirs();
    await write(agentB, '.env', 'SECRET=b\n');
    const before = await describeTree(main);
    await swapIn(agentA, { mode: 'takeover', envChoice: first });
    expect((await swapIn(agentB)).body.error.code).toBe('HOTSWAP_ENV');
    expect(branchOf(main)).toBe('agent-a');
    expect((await swapIn(agentB, { envChoice: second })).status).toBe(200);
    expect(await read(main, '.env')).toBe(second === 'mine' ? MINE : 'SECRET=b\n');
    expect(await read(agentA, '.env')).toBe(THEIRS);
    expect(await savedCopies()).toHaveLength(1);
    expect((await swapIn(agentA, { envChoice: first })).status).toBe(200);
    expect((await swapOut()).status).toBe(200);
    expect(await describeTree(main)).toEqual(before);
    expect(isInGit(MINE)).toBe(false);
    expect(await savedCopies()).toEqual([]);
  });

  it('does not take one that git brought along for its own', async () => {
    await fs.rm(path.join(main, '.env'));
    await trackTheirs();
    await write(agentB, '.env', 'SECRET=b\n');
    const before = await describeTree(main);
    expect((await swapIn(agentA)).status).toBe(200);
    expect(await read(main, '.env')).toBe(THEIRS);
    expect((await swapIn(agentB, { envChoice: 'mine' })).status).toBe(200);
    expect(await read(main, '.env')).toBeNull();
    await swapOut();
    expect(await describeTree(main)).toEqual(before);
  });

  it.each([
    ['before', MINE],
    ['after', THEIRS],
    ['halfway through', 'SECR'],
  ])('brings its own back when cut off %s writing the worktree’s', async (_when, there) => {
    await trackTheirs();
    const before = await describeTree(main);
    await swapIn(agentA, { envChoice: 'theirs' });
    await write(main, '.env', there);
    const file = path.join(main, '.git', 'gitty-up', 'hotswap.json');
    const state = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...state, phase: 'entering' }));

    expect((await swapOut()).status).toBe(200);
    expect(await describeTree(main)).toEqual(before);
    expect(isInGit(MINE)).toBe(false);
    // Nobody was asked about what isn't known, so it is kept.
    expect(await savedCopies()).toHaveLength(there === 'SECR' ? 1 : 0);
  });

  it('keeps its own when the branch parked has come to track one', async () => {
    await trackTheirs();
    await swapIn(agentB);
    git(main, 'update-ref', 'refs/heads/main', 'agent-a');
    expect((await swapOut()).status).toBe(200);
    expect(branchOf(main)).toBe('main');
    expect(await read(main, '.env')).toBe(MINE);
  });

  it('leaves a folder of that name to the usual rules', async () => {
    await fs.rm(path.join(main, '.env'));
    await write(main, '.env/bin/python', 'mine\n');
    await write(agentA, '.env', THEIRS);
    expect((await swapIn(agentA)).status).toBe(200);
    expect((await swapOut()).status).toBe(200);
    expect(await read(main, '.env/bin/python')).toBe('mine\n');
  });
});

describe('going from one worktree to another', () => {
  it('keeps the same work parked from preview to preview', async () => {
    await makeMess(main);
    const before = await describeTree(main);
    await swapIn(agentA);
    expect((await swapIn(agentB)).body.hotswap).toMatchObject({
      source: { worktreeName: 'agent-b' },
      parked: { branch: 'main', changedCount: 7 },
    });
    expect(await read(main, 'feature-a.txt')).toBeNull();
    expect(await read(main, 'feature-b.txt')).toBe('b\n');
    await swapOut();
    expect(await describeTree(main)).toEqual(before);
  });

  it('returns a branch taken over, with the edits made to it, before the next', async () => {
    await makeMess(main);
    const before = await describeTree(main);
    await swapIn(agentA, { mode: 'takeover' });
    await write(main, 'feature-a.txt', 'edited here\n');
    expect((await swapIn(agentB)).status).toBe(200);
    expect(branchOf(agentA)).toBe('agent-a');
    expect(await read(agentA, 'feature-a.txt')).toBe('edited here\n');
    expect(statusOf(main)).toBe('');
    await swapOut();
    expect(await describeTree(main)).toEqual(before);
  });
});

describe('when a hotswap is cut off', () => {
  /** Rewrites the state as a crash would have left it. */
  async function setPhase(phase) {
    const file = path.join(main, '.git', 'gitty-up', 'hotswap.json');
    const state = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...state, phase }));
  }

  it('is still there after a restart', async () => {
    await makeMess(main);
    const before = await describeTree(main);
    await swapIn(agentA);
    await stopListening();
    await listen();
    expect(await getHotswap()).toMatchObject({ active: true, mode: 'preview' });
    await swapOut();
    expect(await describeTree(main)).toEqual(before);
  });

  it.each(['preview', 'takeover'])('restores everything by swapping back, after a %s', async (mode) => {
    await makeMess(main);
    const before = await describeTree(main);
    await write(agentA, 'draft.txt', 'agent draft\n');
    const agentBefore = await describeTree(agentA);
    await swapIn(agentA, { mode });
    // Half of the files were written when it stopped.
    await fs.rm(path.join(main, 'feature-a.txt'));
    await write(main, 'shared.txt', 'edited in main\n');
    await setPhase('entering');

    expect(await getHotswap()).toMatchObject({ interrupted: true });
    expect((await swapIn(agentB)).status).toBe(409);
    expect((await refresh()).status).toBe(409);
    expect((await swapOut()).status).toBe(200);
    expect(await describeTree(main)).toEqual(before);
    expect(await describeTree(agentA)).toEqual(agentBefore);
    expect(hotswapRefs()).toBe('refs/gitty-up/hotswap/leftover');
  });

  // Only Windows keeps a file that is open from being replaced.
  it.runIf(process.platform === 'win32')('puts everything back when a file is locked', async () => {
    await write(main, 'partly.txt', 'parked edit\n');
    const before = await describeTree(main);
    await write(agentA, 'shared.txt', 'agent edit\n');
    const script = `$f = [IO.File]::Open('${path.join(main, 'shared.txt')}', 'Open', 'Read', 'Read'); 'locked'; Start-Sleep 60`;
    const holder = spawn('powershell', ['-NoProfile', '-Command', script]);
    await new Promise((resolve) => { holder.stdout.once('data', resolve); });
    try {
      const { status, body } = await swapIn(agentA);
      expect(status).toBe(409);
      expect(body.error.message).toContain('main was put back as it was');
    } finally {
      const closed = new Promise((resolve) => { holder.once('close', resolve); });
      holder.kill();
      await closed;
    }
    expect(await describeTree(main)).toEqual(before);
    expect((await getHotswap()).active).toBe(false);
    expect((await swapIn(agentA)).status).toBe(200);
  }, 30_000);
});

describe('what a hotswap reports and refuses', () => {
  it('names the lockfiles that differ, both ways', async () => {
    await write(agentA, 'package-lock.json', '{ "changed": true }\n');
    commitAll(agentA, 'Add a dependency');
    expect((await swapIn(agentA)).body.changedDependencyFiles).toEqual(['package-lock.json']);
    expect((await swapOut()).body.changedDependencyFiles).toEqual(['package-lock.json']);
    expect((await swapIn(agentB)).body.changedDependencyFiles).toEqual([]);
  });

  it('shows in the status and the summary', async () => {
    await swapIn(agentA);
    const { body: status } = await request('GET', `${api}/status`);
    expect(status.hotswap).toMatchObject({ active: true, isHost: true, isSource: false });
    expect((await request('GET', api)).body.summary.hotswappedTo).toBe('agent-a');

    const { body: linked } = await request('POST', '/api/repositories', { path: agentA });
    const { body: side } = await request('GET', `/api/repositories/${linked.id}/status`);
    expect(side.hotswap).toMatchObject({ active: true, isHost: false, isSource: true, canHost: false });
    expect(linked.summary.hotswappedTo).toBeNull();
  });

  it('only starts from the main working tree, into another one', async () => {
    const { body: linked } = await request('POST', '/api/repositories', { path: agentA });
    const fromLinked = await request('POST', `/api/repositories/${linked.id}/worktrees/hotswap/in`, {
      path: agentB,
    });
    expect(fromLinked.status).toBe(400);
    expect((await swapIn(main)).status).toBe(400);
    expect((await swapIn(sandbox)).status).toBe(400);
    expect((await swapIn(agentA, { mode: 'sideways' })).status).toBe(400);
    expect((await swapOut()).status).toBe(400);
    expect((await refresh()).status).toBe(400);
  });

  it('waits for a merge with conflicts on either side', async () => {
    await write(agentA, 'shared.txt', 'theirs\n');
    commitAll(agentA, 'Theirs');
    await write(main, 'shared.txt', 'ours\n');
    commitAll(main, 'Ours');
    const merge = (folder, branch) => {
      try {
        git(folder, 'merge', branch);
      } catch {
        // It stops on the conflict.
      }
    };
    merge(main, 'agent-a');
    expect((await swapIn(agentB)).body.error.message).toContain('Finish or abort the merge');
    git(main, 'merge', '--abort');
    merge(agentA, 'main');
    expect((await swapIn(agentA)).body.error.message).toContain('in agent-a');
  });

  it('keeps the branches and folders it relies on', async () => {
    await swapIn(agentA);
    const refused = async (route, body) => {
      const { status, body: answer } = await request('POST', `${api}${route}`, body);
      expect(status, route).toBe(400);
      expect(answer.error.message).toMatch(/hotswap/);
    };
    await refused('/checkout', { branch: 'main' });
    await refused('/checkout-commit', { hash: git(main, 'rev-parse', 'main') });
    await refused('/branches', { name: 'new' });
    await refused('/merge-into', { target: 'main' });
    for (const branch of ['main', 'agent-a']) {
      const { status, body } = await request('DELETE', `${api}/branches/${branch}?force=true`);
      expect(status).toBe(400);
      expect(body.error.message).toMatch(/hotswap/);
    }
    await refused('/branches/rename', { name: 'agent-a', newName: 'other' });
    await refused('/worktrees', { path: path.join(root, 'taken'), branch: 'main' });
    await refused('/worktrees/remove', { path: agentA, force: true });

    const { body: linked } = await request('POST', '/api/repositories', { path: agentB });
    const { status } = await request('POST', `/api/repositories/${linked.id}/checkout`, {
      branch: 'main',
    });
    expect(status).toBe(400);
    expect((await swapOut()).status).toBe(200);
  });

  it('runs one at a time', async () => {
    const results = await Promise.all([swapIn(agentA), swapIn(agentB)]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect((await swapOut()).status).toBe(200);
  });
});

import { execFileSync } from 'node:child_process';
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

async function writeAndCommit(cwd, file, content, message) {
  await fs.writeFile(path.join(cwd, file), content);
  git(cwd, 'add', '--all');
  git(cwd, 'commit', '-m', message);
}

let groupCount = 0;

/** Creates a repository named `name` with one commit, pushed to its own bare remote. */
async function createRepository(root, name, groupId) {
  const remote = path.join(root, `${name}.git`);
  const work = path.join(root, name);
  await fs.mkdir(work, { recursive: true });
  git(root, 'init', '--bare', '--initial-branch=main', remote);
  git(work, 'init', '--initial-branch=main');
  git(work, 'config', 'user.name', 'Test');
  git(work, 'config', 'user.email', 'test@example.com');
  git(work, 'config', 'commit.gpgsign', 'false');
  git(work, 'config', 'core.autocrlf', 'false');
  git(work, 'remote', 'add', 'origin', remote);
  await writeAndCommit(work, 'readme.txt', 'one\n', `Initial commit of ${name}`);
  git(work, 'push', '-u', 'origin', 'main');

  const { body } = await request('POST', '/api/repositories', { path: work });
  await request('PUT', `/api/repositories/${body.id}/group`, { groupId });
  return { name, work, remote, id: body.id, api: `/api/repositories/${body.id}` };
}

/** A group of api, web and docs, all on main, opened as a mono repo. */
async function createMono() {
  groupCount += 1;
  const root = path.join(sandbox, `group-${groupCount}`);
  await fs.mkdir(root);
  const { body: group } = await request('POST', '/api/repositories/groups', {
    name: `Group ${groupCount}`,
  });
  const api = await createRepository(root, 'api', group.id);
  const web = await createRepository(root, 'web', group.id);
  const docs = await createRepository(root, 'docs', group.id);
  const { body: opened } = await request('POST', `/api/repositories/groups/${group.id}/mono`, {
    branch: 'main',
  });
  return { group, api, web, docs, id: opened.id, route: `/api/repositories/${opened.id}` };
}

beforeAll(async () => {
  sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'gitty-up-mono-test-'));
  const app = createApp({ store: new RepositoryStore(path.join(sandbox, 'data')) });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => {
    server.close(resolve);
  });
  await fs.rm(sandbox, { recursive: true, force: true, maxRetries: 5 });
});

let mono;

beforeEach(async () => {
  mono = await createMono();
});

const getStatus = async () => (await request('GET', `${mono.route}/status`)).body;
const getBranches = async () => (await request('GET', `${mono.route}/branches`)).body;
const localNames = ({ local }) => local.map(({ name }) => name);

describe('opening a group as a mono repo', () => {
  it('describes itself under the name of its group', async () => {
    const { status, body } = await request('GET', mono.route);
    expect(status).toBe(200);
    expect(body).toMatchObject({ name: mono.group.name, isMono: true, available: true });
  });

  it('refuses a branch no repository in the group is on', async () => {
    const { status, body } = await request(
      'POST',
      `/api/repositories/groups/${mono.group.id}/mono`,
      { branch: 'nope' },
    );
    expect(status).toBe(400);
    expect(body.error.message).toContain('nope');
  });

  it('is not found for a group that was never opened', async () => {
    const { body: group } = await request('POST', '/api/repositories/groups', { name: 'Unopened' });
    const { status } = await request('GET', `/api/repositories/mono-${group.id}/status`);
    expect(status).toBe(404);
  });

  it('only takes in repositories on the same branch', async () => {
    git(mono.web.work, 'switch', '--create', 'dev');
    const { mono: parts } = await getStatus();
    expect(parts.members.map(({ name }) => name)).toEqual(['api', 'docs']);
    expect(parts.leftOut).toEqual([
      expect.objectContaining({ name: 'web', branch: 'dev', canJoin: true }),
    ]);
  });

  it('says when a left out repository has no copy of the branch to join with', async () => {
    git(mono.web.work, 'switch', '--create', 'dev');
    git(mono.web.work, 'branch', '--delete', 'main');
    const { mono: parts } = await getStatus();
    expect(parts.leftOut[0].canJoin).toBe(false);
  });

  it('notices a repository whose folder has gone', async () => {
    await fs.rm(mono.web.work, { recursive: true, force: true, maxRetries: 5 });
    const { mono: parts } = await getStatus();
    expect(parts.leftOut).toEqual([expect.objectContaining({ name: 'web', missing: true })]);
  });

  it('is unavailable once nothing is left on the branch', async () => {
    for (const { work } of [mono.api, mono.web, mono.docs]) git(work, 'switch', '--create', 'x');
    const { body } = await request('GET', mono.route);
    expect(body.available).toBe(false);
  });

  it('gives two repositories of the same name their own folders', async () => {
    const root = path.join(sandbox, `same-name-${mono.group.id}`);
    await fs.mkdir(root);
    const twin = await createRepository(root, 'api', mono.group.id);
    await fs.writeFile(path.join(mono.api.work, 'a.txt'), 'a\n');
    await fs.writeFile(path.join(twin.work, 'b.txt'), 'b\n');
    const { unstaged } = await getStatus();
    expect(unstaged.map(({ path: file }) => file).sort()).toEqual(['api-2/b.txt', 'api/a.txt']);
  });
});

describe('the sidebar', () => {
  it('only lists branches every member has', async () => {
    for (const { work } of [mono.api, mono.web, mono.docs]) git(work, 'branch', 'shared');
    git(mono.api.work, 'branch', 'api-only');
    git(mono.web.work, 'branch', 'web-only');
    expect(localNames(await getBranches()).sort()).toEqual(['main', 'shared']);
  });

  it('ignores the branches of repositories that were left out', async () => {
    git(mono.api.work, 'branch', 'shared');
    git(mono.docs.work, 'branch', 'shared');
    git(mono.web.work, 'switch', '--create', 'dev');
    expect(localNames(await getBranches())).toContain('shared');
  });

  it('lists a shared remote branch, and adds up how far ahead a branch is', async () => {
    await writeAndCommit(mono.api.work, 'a.txt', 'a\n', 'Local work');
    await writeAndCommit(mono.web.work, 'w.txt', 'w\n', 'Local work');
    const { local, remote } = await getBranches();
    expect(local.find(({ name }) => name === 'main')).toMatchObject({ isCurrent: true, ahead: 2 });
    expect(remote.map(({ name }) => name)).toContain('origin/main');
  });
});

describe('staging and committing', () => {
  beforeEach(async () => {
    await fs.writeFile(path.join(mono.api.work, 'server.js'), 'one\n');
    await fs.writeFile(path.join(mono.web.work, 'client.js'), 'two\n');
  });

  it('shows changes from every member under its own folder', async () => {
    const { unstaged } = await getStatus();
    expect(unstaged).toEqual([
      expect.objectContaining({ path: 'api/server.js', repository: 'api' }),
      expect.objectContaining({ path: 'web/client.js', repository: 'web' }),
    ]);
  });

  it('stages files from several repositories at once', async () => {
    await request('POST', `${mono.route}/stage`, { paths: ['api/server.js', 'web/client.js'] });
    expect(git(mono.api.work, 'diff', '--cached', '--name-only')).toBe('server.js');
    expect(git(mono.web.work, 'diff', '--cached', '--name-only')).toBe('client.js');
  });

  it('commits to every staged repository with one message, and to no others', async () => {
    await request('POST', `${mono.route}/stage`, { paths: ['api/server.js', 'web/client.js'] });
    const docsHead = git(mono.docs.work, 'rev-parse', 'HEAD');

    const { status } = await request('POST', `${mono.route}/commit`, { message: 'Ship it' });

    expect(status).toBe(204);
    expect(git(mono.api.work, 'log', '-1', '--format=%s')).toBe('Ship it');
    expect(git(mono.web.work, 'log', '-1', '--format=%s')).toBe('Ship it');
    expect(git(mono.docs.work, 'rev-parse', 'HEAD')).toBe(docsHead);
  });

  it('leaves unstaged files alone', async () => {
    await request('POST', `${mono.route}/stage`, { paths: ['api/server.js'] });
    await request('POST', `${mono.route}/commit`, { message: 'Only api' });
    const { staged, unstaged } = await getStatus();
    expect(staged).toEqual([]);
    expect(unstaged.map(({ path: file }) => file)).toEqual(['web/client.js']);
  });

  it('can stage everything as part of the commit', async () => {
    await request('POST', `${mono.route}/commit`, { message: 'All of it', stageAll: true });
    expect(git(mono.api.work, 'log', '-1', '--format=%s')).toBe('All of it');
    expect(git(mono.web.work, 'log', '-1', '--format=%s')).toBe('All of it');
  });

  it('commits nowhere while any member is conflicted', async () => {
    git(mono.web.work, 'switch', '--create', 'theirs');
    await writeAndCommit(mono.web.work, 'readme.txt', 'theirs\n', 'Theirs');
    git(mono.web.work, 'switch', 'main');
    await writeAndCommit(mono.web.work, 'readme.txt', 'ours\n', 'Ours');
    expect(() => git(mono.web.work, 'merge', 'theirs')).toThrow();
    await request('POST', `${mono.route}/stage`, { paths: ['api/server.js'] });

    const { status, body } = await request('POST', `${mono.route}/commit`, { message: 'Nope' });

    expect(status).toBe(409);
    expect(body.error.message).toContain('web');
    expect(git(mono.api.work, 'log', '-1', '--format=%s')).toBe('Initial commit of api');
  });

  it('says what went through when a hook stops one repository', async () => {
    await fs.writeFile(path.join(mono.web.work, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 1\n', {
      mode: 0o755,
    });
    await request('POST', `${mono.route}/stage`, { paths: ['api/server.js', 'web/client.js'] });

    const { status, body } = await request('POST', `${mono.route}/commit`, { message: 'Halfway' });

    expect(status).toBe(409);
    expect(body.error.code).toBe('PARTIAL');
    expect(body.error.message).toContain('Committed to api.');
    expect(body.error.message).toContain('web:');
    const { staged } = await getStatus();
    expect(staged.map(({ path: file }) => file)).toEqual(['web/client.js']);
  });

  it('needs a message and something to commit', async () => {
    await request('POST', `${mono.route}/stage`, { paths: ['api/server.js'] });
    expect((await request('POST', `${mono.route}/commit`, { message: ' ' })).status).toBe(400);
    await request('POST', `${mono.route}/unstage`);
    expect((await request('POST', `${mono.route}/commit`, { message: 'x' })).status).toBe(409);
  });

  it('does not amend across repositories', async () => {
    const { status } = await request('POST', `${mono.route}/commit`, {
      message: 'x',
      amend: true,
    });
    expect(status).toBe(400);
  });

  it('shows and stages lines of a diff through the folder path', async () => {
    await writeAndCommit(mono.api.work, 'lines.txt', 'a\nb\n', 'Lines');
    await fs.writeFile(path.join(mono.api.work, 'lines.txt'), 'a\nb\nc\nd\n');
    const query = new URLSearchParams({ path: 'api/lines.txt' });
    const { body } = await request('GET', `${mono.route}/diff?${query}`);
    const lines = body.diff.split('\n');

    const { status } = await request('POST', `${mono.route}/stage-lines`, {
      path: 'api/lines.txt',
      hash: body.hash,
      lines: [lines.indexOf('+c')],
    });

    expect(status).toBe(204);
    expect(git(mono.api.work, 'diff', '--cached')).toContain('+c');
    expect(git(mono.api.work, 'diff', '--cached')).not.toContain('+d');
  });

  it('refuses a path outside its members', async () => {
    const { status } = await request('POST', `${mono.route}/stage`, { paths: ['nowhere/x.txt'] });
    expect(status).toBe(400);
  });

  it('discards in the right repository', async () => {
    await request('POST', `${mono.route}/discard`, { paths: ['web/client.js'] });
    const { unstaged } = await getStatus();
    expect(unstaged.map(({ path: file }) => file)).toEqual(['api/server.js']);
  });

  it('takes back a discard in the right repository', async () => {
    const { body } = await request('POST', `${mono.route}/discard`, { paths: ['web/client.js'] });
    expect(body.backup.map(({ path: file }) => file)).toEqual(['web/client.js']);

    await request('POST', `${mono.route}/restore-files`, { files: body.backup });
    const { unstaged } = await getStatus();
    expect(unstaged.map(({ path: file }) => file).sort()).toEqual([
      'api/server.js',
      'web/client.js',
    ]);
  });
});

describe('history', () => {
  const getCommits = async (query = '') =>
    (await request('GET', `${mono.route}/commits${query}`)).body;

  it('merges every member, marking which one each commit is from', async () => {
    const commits = await getCommits();
    expect(commits.map(({ repository }) => repository).sort()).toEqual(['api', 'docs', 'web']);
  });

  it('keeps children before their parents', async () => {
    await writeAndCommit(mono.api.work, 'a.txt', 'a\n', 'Second');
    const commits = await getCommits();
    const child = commits.findIndex(({ subject }) => subject === 'Second');
    const parent = commits.findIndex(({ hash }) => hash === commits[child].parents[0]);
    expect(child).toBeLessThan(parent);
  });

  it('pages without repeating or losing commits', async () => {
    await writeAndCommit(mono.api.work, 'a.txt', 'a\n', 'Second');
    const all = await getCommits();
    const first = await getCommits('?limit=2');
    const second = await getCommits('?limit=2&skip=2');
    expect([...first, ...second].map(({ hash }) => hash)).toEqual(all.map(({ hash }) => hash));
  });

  it('starts a page anywhere, as the same stretch of the whole', async () => {
    for (const count of [1, 2, 3]) {
      await writeAndCommit(mono.api.work, 'a.txt', `${count}\n`, `Api ${count}`);
      await writeAndCommit(mono.web.work, 'w.txt', `${count}\n`, `Web ${count}`);
    }
    const all = await getCommits();
    for (let skip = 0; skip <= all.length; skip += 1) {
      expect(await getCommits(`?limit=3&skip=${skip}`)).toEqual(all.slice(skip, skip + 3));
    }
  });

  it('finds how far down a commit is among every member', async () => {
    await writeAndCommit(mono.api.work, 'a.txt', 'a\n', 'Second');
    const all = await getCommits();
    const find = async (query) =>
      (await request('GET', `${mono.route}/commits/position?${query}`)).body;

    expect(await find(`time=${Date.now() + 60_000}`)).toMatchObject({ reached: true });
    expect(await find('time=0')).toEqual({
      index: all.length - 1,
      hash: all.at(-1).hash,
      reached: false,
    });
    const tip = all.findIndex(({ refs }) => refs.some(({ name }) => name === 'main'));
    expect(await find('branch=main')).toEqual({ index: tip, hash: all[tip].hash, reached: true });
    expect(await find('branch=nowhere')).toBeNull();
  });

  it('leaves out branches that are not shared', async () => {
    git(mono.api.work, 'switch', '--create', 'api-only');
    await writeAndCommit(mono.api.work, 'a.txt', 'a\n', 'Not shared');
    git(mono.api.work, 'switch', 'main');
    const commits = await getCommits();
    expect(commits.map(({ subject }) => subject)).not.toContain('Not shared');
  });

  it('hides labels of unshared branches on shared commits', async () => {
    git(mono.api.work, 'branch', 'api-only');
    const commits = await getCommits();
    const names = commits.flatMap(({ refs }) => refs.map(({ name }) => name));
    expect(names).not.toContain('api-only');
    expect(names).toContain('main');
  });

  it('opens a commit and its diff by the hash from the list', async () => {
    const [commit] = await getCommits();
    const { status, body } = await request('GET', `${mono.route}/commits/${commit.hash}`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ hash: commit.hash, repository: commit.repository });

    const query = new URLSearchParams({ path: 'readme.txt' });
    const diff = await request('GET', `${mono.route}/commits/${commit.hash}/diff?${query}`);
    expect(diff.body.diff).toContain('+one');
  });

  it('tells apart the same commit in two members', async () => {
    const root = path.join(sandbox, `fork-${mono.group.id}`);
    const work = path.join(root, 'fork');
    await fs.mkdir(root);
    git(root, 'clone', mono.api.work, work);
    const { body } = await request('POST', '/api/repositories', { path: work });
    await request('PUT', `/api/repositories/${body.id}/group`, { groupId: mono.group.id });

    const commits = await getCommits();
    expect(new Set(commits.map(({ hash }) => hash)).size).toBe(commits.length);
  });
});

describe('branch actions', () => {
  const allBranches = () =>
    [mono.api, mono.web, mono.docs].map(({ work }) => git(work, 'branch', '--show-current'));

  it('checks out a shared branch everywhere and follows it', async () => {
    for (const { work } of [mono.api, mono.web, mono.docs]) git(work, 'branch', 'next');
    const { status } = await request('POST', `${mono.route}/checkout`, { branch: 'next' });
    expect(status).toBe(204);
    expect(allBranches()).toEqual(['next', 'next', 'next']);
    expect((await getStatus()).branch).toBe('next');
  });

  it('puts everything back if one repository cannot switch', async () => {
    for (const { work } of [mono.api, mono.web, mono.docs]) git(work, 'branch', 'next');
    git(mono.docs.work, 'switch', 'next');
    await writeAndCommit(mono.docs.work, 'readme.txt', 'changed\n', 'Change');
    git(mono.docs.work, 'switch', 'main');
    await fs.writeFile(path.join(mono.docs.work, 'readme.txt'), 'dirty\n');

    const { status, body } = await request('POST', `${mono.route}/checkout`, { branch: 'next' });

    expect(status).toBe(409);
    expect(body.error.message).toContain('stayed on main');
    expect(body.error.message).toContain('docs');
    expect(allBranches()).toEqual(['main', 'main', 'main']);
    expect((await getStatus()).mono.leftOut).toEqual([]);
  });

  it('creates a branch everywhere and follows it', async () => {
    await request('POST', `${mono.route}/branches`, { name: 'feature/x' });
    expect(allBranches()).toEqual(['feature/x', 'feature/x', 'feature/x']);
    expect((await getStatus()).branch).toBe('feature/x');
  });

  it('creates no branch anywhere if one repository already has it', async () => {
    git(mono.docs.work, 'branch', 'taken');
    const { status, body } = await request('POST', `${mono.route}/branches`, { name: 'taken' });
    expect(status).toBe(409);
    expect(body.error.message).toContain('No branch was created');
    expect(allBranches()).toEqual(['main', 'main', 'main']);
    expect(git(mono.api.work, 'branch', '--list', 'taken')).toBe('');
  });

  it('renames the checked out branch everywhere, keeping its history, and follows it', async () => {
    await request('POST', `${mono.route}/branches`, { name: 'topic' });
    git(mono.api.work, 'push', '--set-upstream', 'origin', 'topic');
    const heads = [mono.api, mono.web, mono.docs].map(({ work }) => git(work, 'rev-parse', 'HEAD'));
    const { status } = await request('POST', `${mono.route}/branches/rename`, {
      name: 'topic',
      newName: 'trunk',
    });
    expect(status).toBe(204);
    expect(allBranches()).toEqual(['trunk', 'trunk', 'trunk']);
    expect([mono.api, mono.web, mono.docs].map(({ work }) => git(work, 'rev-parse', 'HEAD'))).toEqual(
      heads,
    );
    expect((await getStatus()).branch).toBe('trunk');
    // The upstream goes with it, so it still pulls from where it did.
    expect(git(mono.api.work, 'rev-parse', '--abbrev-ref', 'trunk@{upstream}')).toBe('origin/topic');
  });

  it('renames a main line nowhere', async () => {
    const { status, body } = await request('POST', `${mono.route}/branches/rename`, {
      name: 'main',
      newName: 'trunk',
    });
    expect(status).toBeGreaterThanOrEqual(400);
    expect(body.error.message).toContain('No branch was renamed');
    expect(allBranches()).toEqual(['main', 'main', 'main']);
  });

  it('renames a branch in left out repositories too, so the names stay together', async () => {
    for (const { work } of [mono.api, mono.web, mono.docs]) git(work, 'branch', 'old');
    git(mono.docs.work, 'switch', '--create', 'elsewhere');

    await request('POST', `${mono.route}/branches/rename`, { name: 'old', newName: 'new' });
    for (const { work } of [mono.api, mono.web, mono.docs]) {
      expect(git(work, 'branch', '--list', 'old')).toBe('');
      expect(git(work, 'branch', '--list', 'new')).not.toBe('');
    }
  });

  it('renames a branch on the remotes that have it, when asked', async () => {
    for (const { work } of [mono.api, mono.web, mono.docs]) git(work, 'branch', 'old');
    for (const { work } of [mono.api, mono.web]) git(work, 'push', '--set-upstream', 'origin', 'old');

    const { status } = await request('POST', `${mono.route}/branches/rename`, {
      name: 'old',
      newName: 'new',
      renameRemote: true,
    });

    expect(status).toBe(204);
    for (const { work, remote } of [mono.api, mono.web]) {
      expect(git(remote, 'branch', '--list', 'old')).toBe('');
      expect(git(remote, 'branch', '--list', 'new')).not.toBe('');
      expect(git(work, 'rev-parse', '--abbrev-ref', 'new@{upstream}')).toBe('origin/new');
    }
    expect(git(mono.docs.work, 'branch', '--list', 'new')).not.toBe('');
  });

  it('renames no branch anywhere if one repository already has the new name', async () => {
    for (const { work } of [mono.api, mono.web, mono.docs]) git(work, 'branch', 'old');
    git(mono.docs.work, 'branch', 'taken');

    const { status, body } = await request('POST', `${mono.route}/branches/rename`, {
      name: 'old',
      newName: 'taken',
    });
    expect(status).toBeGreaterThanOrEqual(400);
    expect(body.error.message).toContain('No branch was renamed');
    for (const { work } of [mono.api, mono.web, mono.docs]) {
      expect(git(work, 'branch', '--list', 'old')).not.toBe('');
    }
    expect(git(mono.api.work, 'branch', '--list', 'taken')).toBe('');
  });

  it('deletes a branch everywhere', async () => {
    for (const { work } of [mono.api, mono.web, mono.docs]) git(work, 'branch', 'old');
    await request('DELETE', `${mono.route}/branches/old`);
    expect(localNames(await getBranches())).not.toContain('old');
    expect(git(mono.web.work, 'branch', '--list', 'old')).toBe('');
  });

  it('prunes only the shared branches', async () => {
    for (const { work } of [mono.api, mono.web, mono.docs]) {
      git(work, 'switch', '--create', 'done');
      git(work, 'push', '-u', 'origin', 'done');
      git(work, 'switch', 'main');
    }
    git(mono.api.work, 'switch', '--create', 'mine');
    git(mono.api.work, 'push', '-u', 'origin', 'mine');
    git(mono.api.work, 'switch', 'main');
    for (const { work } of [mono.api, mono.web, mono.docs]) {
      git(work, 'push', 'origin', '--delete', 'done');
    }
    git(mono.api.work, 'push', 'origin', '--delete', 'mine');
    const fetched = await request('POST', `${mono.route}/fetch`);
    expect(fetched.body).toEqual({ changed: expect.any(Boolean) });
    // Nothing new in any member the second time.
    expect((await request('POST', `${mono.route}/fetch`)).body).toEqual({ changed: false });

    const { body } = await request('POST', `${mono.route}/prune-branches`, { force: true });

    expect(body).toEqual({ deleted: ['done'], kept: [] });
    expect(git(mono.api.work, 'branch', '--list', 'mine')).not.toBe('');
  });

  it('pushes every member', async () => {
    await writeAndCommit(mono.api.work, 'a.txt', 'a\n', 'Api');
    await writeAndCommit(mono.web.work, 'w.txt', 'w\n', 'Web');
    await request('POST', `${mono.route}/push`, {});
    expect((await getStatus()).ahead).toBe(0);
  });

  it('asks to publish while any member has no upstream', async () => {
    git(mono.api.work, 'switch', '--create', 'fresh');
    git(mono.web.work, 'switch', '--create', 'fresh');
    git(mono.docs.work, 'switch', '--create', 'fresh');
    await request('POST', `/api/repositories/groups/${mono.group.id}/mono`, { branch: 'fresh' });
    git(mono.api.work, 'push', '-u', 'origin', 'fresh');
    expect((await getStatus()).upstream).toBe(null);

    await request('POST', `${mono.route}/push`, { remote: 'origin', upstreamName: 'fresh' });
    expect((await getStatus()).upstream).toBe('origin/fresh');
  });

  it('aborts a merge a member was left in, as the banner offers', async () => {
    git(mono.web.work, 'switch', '--create', 'other');
    await writeAndCommit(mono.web.work, 'readme.txt', 'theirs\n', 'Theirs');
    git(mono.web.work, 'switch', 'main');
    await writeAndCommit(mono.web.work, 'readme.txt', 'ours\n', 'Ours');
    expect(() => git(mono.web.work, 'merge', 'other')).toThrow();
    expect(await getStatus()).toMatchObject({
      operation: 'merge',
      operationMessage: "Merge branch 'other'",
    });

    expect((await request('POST', `${mono.route}/operation/abort`)).status).toBe(204);
    expect((await getStatus()).operation).toBe(null);
  });
});

describe('merging and stashing', () => {
  const members = () => [mono.api, mono.web, mono.docs];

  it('merges a branch into every member', async () => {
    for (const { work } of members()) {
      git(work, 'switch', '--create', 'feature');
      await writeAndCommit(work, 'feature.txt', 'new\n', 'Feature');
      git(work, 'switch', 'main');
    }

    expect((await request('POST', `${mono.route}/merge`, { branch: 'feature' })).status).toBe(204);
    for (const { work } of members()) {
      expect(git(work, 'rev-parse', 'HEAD')).toBe(git(work, 'rev-parse', 'feature'));
    }
  });

  it('previews a merge per member, saying which branch goes where', async () => {
    for (const { work } of members()) git(work, 'branch', 'feature');
    // api gains two commits on feature, web one, and docs none.
    git(mono.api.work, 'switch', 'feature');
    await writeAndCommit(mono.api.work, 'a.txt', 'a\n', 'A1');
    await writeAndCommit(mono.api.work, 'b.txt', 'b\n', 'A2');
    git(mono.api.work, 'switch', 'main');
    git(mono.web.work, 'switch', 'feature');
    await writeAndCommit(mono.web.work, 'w.txt', 'w\n', 'W1');
    git(mono.web.work, 'switch', 'main');
    await writeAndCommit(mono.web.work, 'm.txt', 'm\n', 'On main too');

    const { status, body } = await request(
      'GET',
      `${mono.route}/merge-preview?source=feature&target=main`,
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({ source: 'feature', target: 'main', commits: 3 });
    expect(body.fastForward).toBe(false);
    expect(body.repositories).toEqual([
      expect.objectContaining({ name: 'api', commits: 2, fastForward: true, slot: 0 }),
      expect.objectContaining({ name: 'web', commits: 1, fastForward: false, slot: 1 }),
      expect.objectContaining({ name: 'docs', commits: 0, fastForward: false, slot: 2 }),
    ]);
  });

  it('says where each member stands, and words a partial merge with both branches', async () => {
    await fs.writeFile(path.join(mono.api.work, 'readme.txt'), 'changed\n');
    await writeAndCommit(mono.web.work, 'w.txt', 'w\n', 'Unpushed');
    const { mono: parts } = await getStatus();
    expect(parts.members).toEqual([
      expect.objectContaining({ name: 'api', prefix: 'api', changes: 1, ahead: 0 }),
      expect.objectContaining({ name: 'web', upstream: 'origin/main', ahead: 1, changes: 0 }),
      expect.objectContaining({ name: 'docs', slot: 2 }),
    ]);

    // web can't merge, as its copy of other conflicts; the rest merge, and the report says what.
    for (const { work } of members()) git(work, 'branch', 'other', 'HEAD~0');
    git(mono.web.work, 'switch', 'other');
    await writeAndCommit(mono.web.work, 'w.txt', 'theirs\n', 'Theirs');
    git(mono.web.work, 'switch', 'main');
    await writeAndCommit(mono.web.work, 'w.txt', 'ours\n', 'Ours');
    for (const { work } of [mono.api, mono.docs]) {
      git(work, 'switch', 'other');
      await writeAndCommit(work, 'o.txt', 'o\n', 'Other');
      git(work, 'switch', 'main');
    }
    git(mono.api.work, 'stash', '--include-untracked');

    const { body } = await request('POST', `${mono.route}/merge`, { branch: 'other' });
    expect(body.error.message).toContain('Merged other into main in api and docs.');
  });

  it('merges into another branch everywhere, and the mono repo follows', async () => {
    for (const { work } of members()) git(work, 'branch', 'release');
    for (const { work } of members()) await writeAndCommit(work, 'fix.txt', 'fix\n', 'Fix');

    const { status } = await request('POST', `${mono.route}/merge-into`, { target: 'release' });
    expect(status).toBe(204);
    for (const { work } of members()) {
      expect(git(work, 'branch', '--show-current')).toBe('release');
      expect(git(work, 'rev-parse', 'release')).toBe(git(work, 'rev-parse', 'main'));
    }
    expect((await getStatus()).branch).toBe('release');
  });

  it('says a fetch changed something when any one member got new commits', async () => {
    await request('POST', `${mono.route}/fetch`);
    const clone = path.join(path.dirname(mono.web.work), 'web-fetch-clone');
    git(path.dirname(clone), 'clone', `${mono.web.work}.git`, clone);
    git(clone, 'config', 'user.name', 'Test');
    git(clone, 'config', 'user.email', 'test@example.com');
    await writeAndCommit(clone, 'remote.txt', 'remote\n', 'Remote work');
    git(clone, 'push', 'origin', 'main');

    expect((await request('POST', `${mono.route}/fetch`)).body).toEqual({ changed: true });
    expect((await request('POST', `${mono.route}/fetch`)).body).toEqual({ changed: false });
  });

  it('stops before merging anywhere when a member is behind its remote', async () => {
    for (const { work } of members()) git(work, 'branch', 'other');
    // Someone else pushed to web's main, so its main is behind once fetched.
    const clone = path.join(path.dirname(mono.web.work), 'web-clone');
    git(path.dirname(clone), 'clone', `${mono.web.work}.git`, clone);
    git(clone, 'config', 'user.name', 'Test');
    git(clone, 'config', 'user.email', 'test@example.com');
    await writeAndCommit(clone, 'remote.txt', 'remote\n', 'Remote work');
    git(clone, 'push', 'origin', 'main');
    git(mono.web.work, 'fetch', 'origin');
    for (const { work } of members()) await writeAndCommit(work, 'b.txt', 'b\n', 'Ahead');
    const heads = () => members().map(({ work }) => git(work, 'rev-parse', 'HEAD'));
    const before = heads();

    const { status, body } = await request('POST', `${mono.route}/merge`, { branch: 'other' });
    expect(status).toBe(409);
    expect(body.error.code).toBe('BRANCH_BEHIND');
    expect(body.error.message).toContain('web');
    expect(heads()).toEqual(before);
  });

  it('still refuses to rebase, and changes nothing', async () => {
    for (const { work } of members()) git(work, 'branch', 'other');
    await writeAndCommit(mono.api.work, 'a.txt', 'a\n', 'Ahead');
    const before = git(mono.api.work, 'rev-parse', 'HEAD');

    const { status } = await request('POST', `${mono.route}/rebase`, { branch: 'other' });
    expect(status).toBe(400);
    expect(git(mono.api.work, 'rev-parse', 'HEAD')).toBe(before);
  });

  it('puts a resolved file back in conflict to undo resolving it', async () => {
    git(mono.web.work, 'switch', '--create', 'other');
    await writeAndCommit(mono.web.work, 'readme.txt', 'theirs\n', 'Theirs');
    git(mono.web.work, 'switch', 'main');
    await writeAndCommit(mono.web.work, 'readme.txt', 'ours\n', 'Ours');
    expect(() => git(mono.web.work, 'merge', 'other')).toThrow();

    const file = { path: 'web/readme.txt' };
    await request('POST', `${mono.route}/resolve-conflict`, { ...file, content: 'both\n' });
    expect((await getStatus()).conflicted).toEqual([]);

    expect((await request('POST', `${mono.route}/unresolve-conflict`, file)).status).toBe(204);
    const { conflicted } = await getStatus();
    expect(conflicted.map(({ path: conflictedPath }) => conflictedPath)).toEqual(['web/readme.txt']);
    expect(await fs.readFile(path.join(mono.web.work, 'readme.txt'), 'utf8')).toContain('<<<<<<<');
  });

  it('refuses every stash action and lists no stashes', async () => {
    await fs.writeFile(path.join(mono.api.work, 'readme.txt'), 'api\n');
    git(mono.api.work, 'stash', 'push', '--message', 'Own tab');
    await fs.writeFile(path.join(mono.web.work, 'readme.txt'), 'web\n');

    expect((await request('GET', `${mono.route}/stashes`)).body).toEqual([]);
    for (const route of ['/stash', '/stash/pop', '/stash/apply', '/stash/drop']) {
      const { status } = await request('POST', `${mono.route}${route}`, { ref: 'stash@{0}' });
      expect(status).toBe(400);
    }
    expect(git(mono.api.work, 'stash', 'list')).toContain('Own tab');
    const { unstaged } = await getStatus();
    expect(unstaged.map(({ path: file }) => file)).toContain('web/readme.txt');
  });

  it('shows no reflog, as each repository keeps its own', async () => {
    const { status, body } = await request('GET', `${mono.route}/reflog`);
    expect(status).toBe(200);
    expect(body).toEqual([]);
  });
});

describe('what is kept to one repository', () => {
  it('has no last commit to undo', async () => {
    expect((await request('GET', `${mono.route}/last-commit`)).body).toBe(null);
    const { status } = await request('POST', `${mono.route}/undo-commit`, { hash: 'abc1234' });
    expect(status).toBe(400);
  });

  it('lists no tags and leaves tagging to each repository', async () => {
    expect((await request('GET', `${mono.route}/tags`)).body).toEqual([]);
    const hash = git(mono.api.work, 'rev-parse', 'HEAD');
    for (const [route, body] of [
      ['/tags', { name: 'v1', hash }],
      ['/tags/push', { name: 'v1' }],
      ['/tags/delete', { name: 'v1' }],
    ]) {
      expect((await request('POST', `${mono.route}${route}`, body)).status).toBe(400);
    }
    expect(git(mono.api.work, 'tag', '--list')).toBe('');
  });

  it('cannot be cloned over', async () => {
    const { status } = await request('POST', `${mono.route}/clone`, { parentPath: sandbox });
    expect(status).toBe(400);
  });
});

describe('a repository hotswapped into a worktree', () => {
  const agentOf = (repository) => path.join(path.dirname(repository.work), `${repository.name}-agent`);
  const swap = (repository, way, body) =>
    request('POST', `${repository.api}/worktrees/hotswap/${way}`, body);

  beforeEach(async () => {
    git(mono.web.work, 'worktree', 'add', '-b', 'agent', agentOf(mono.web));
    expect((await swap(mono.web, 'in', { path: agentOf(mono.web) })).status).toBe(200);
  });

  it('is left out, and only joins by swapping back', async () => {
    const { mono: parts, hotswap } = await getStatus();
    expect(hotswap).toEqual({ active: false, canHost: false });
    expect(parts.members.map(({ name }) => name)).toEqual(['api', 'docs']);
    expect(parts.leftOut).toEqual([
      expect.objectContaining({ name: 'web', canJoin: false, hotswappedTo: 'web-agent' }),
    ]);
    await swap(mono.web, 'out', {});
    expect((await getStatus()).mono.members).toHaveLength(3);
  });

  it('keeps the group from switching branch, even to the one it is on', async () => {
    const plan = (await request('GET', `${mono.route}/span-plan?branch=main`)).body;
    expect(plan.canSwitch).toBe(false);
    expect(plan.repositories[1].problem).toContain('hotswapped into web-agent');
    const { status, body } = await request('POST', `${mono.route}/switch-span`, { branch: 'main' });
    expect(status).toBe(400);
    expect(body.error.message).toContain('web: hotswapped into web-agent');

    await swap(mono.web, 'in', { path: agentOf(mono.web), mode: 'takeover' });
    const taken = (await request('GET', `${mono.route}/span-plan?branch=agent`)).body;
    expect(taken.repositories[1]).toMatchObject({ from: 'agent', to: 'agent' });
    expect(taken.canSwitch).toBe(false);
  });

  it('is not started from the mono repo', async () => {
    for (const way of ['in', 'out', 'refresh']) {
      const { status } = await request('POST', `${mono.route}/worktrees/hotswap/${way}`, {
        path: agentOf(mono.web),
      });
      expect(status).toBe(400);
    }
    expect((await request('GET', `${mono.route}/worktrees/hotswap`)).body.active).toBe(false);
  });
});

describe('branches across part of the group', () => {
  /** api and web get `feature`, each with a commit that changes readme.txt. docs does not. */
  async function featureInApiAndWeb() {
    for (const { work } of [mono.api, mono.web]) {
      git(work, 'switch', '--create', 'feature');
      await writeAndCommit(work, 'readme.txt', 'feature\n', 'Feature');
      git(work, 'switch', 'main');
    }
  }
  const branchOf = ({ work }) => git(work, 'branch', '--show-current');

  it('lists a branch that some of the repositories have', async () => {
    await featureInApiAndWeb();
    const { body } = await request('GET', `${mono.route}/spanning-branches`);
    expect(body).toEqual([
      {
        name: 'feature',
        total: 3,
        repositories: [
          expect.objectContaining({ name: 'api', slot: 0 }),
          expect.objectContaining({ name: 'web', slot: 1 }),
        ],
      },
    ]);
  });

  it('plans each repository onto the branch or its main line, without changing anything', async () => {
    await featureInApiAndWeb();
    const { body } = await request('GET', `${mono.route}/span-plan?branch=feature`);
    expect(body).toMatchObject({ branch: 'feature', onBranch: 2, canSwitch: true });
    expect(body.repositories.map(({ name, from, to }) => [name, from, to])).toEqual([
      ['api', 'main', 'feature'],
      ['web', 'main', 'feature'],
      ['docs', 'main', 'main'],
    ]);
    expect(branchOf(mono.api)).toBe('main');
  });

  it('switches them all, and the rest ride along on main', async () => {
    await featureInApiAndWeb();
    expect((await request('POST', `${mono.route}/switch-span`, { branch: 'feature' })).status).toBe(
      204,
    );
    expect([branchOf(mono.api), branchOf(mono.web), branchOf(mono.docs)]).toEqual([
      'feature',
      'feature',
      'main',
    ]);
    const status = await getStatus();
    expect(status.branch).toBe('feature');
    expect(status.mono.members.map(({ name }) => name)).toEqual(['api', 'web']);
    expect(status.mono.following).toEqual([
      expect.objectContaining({ name: 'docs', branch: 'main' }),
    ]);
    expect(status.mono.leftOut).toEqual([]);
  });

  it('switches nothing while a repository that would move has staged changes', async () => {
    await featureInApiAndWeb();
    await fs.writeFile(path.join(mono.web.work, 'new.txt'), 'new\n');
    git(mono.web.work, 'add', 'new.txt');

    const plan = (await request('GET', `${mono.route}/span-plan?branch=feature`)).body;
    expect(plan.canSwitch).toBe(false);
    expect(plan.repositories[1].problem).toBe('1 staged change');

    const { status, body } = await request('POST', `${mono.route}/switch-span`, {
      branch: 'feature',
    });
    expect(status).toBe(400);
    expect(body.error.message).toContain('web: 1 staged change');
    expect([branchOf(mono.api), branchOf(mono.web)]).toEqual(['main', 'main']);
  });

  it('puts back the repositories already switched when one cannot switch', async () => {
    await featureInApiAndWeb();
    // An unstaged edit to a file the branch changes makes git refuse to switch web.
    await fs.writeFile(path.join(mono.web.work, 'readme.txt'), 'local edit\n');

    const { status } = await request('POST', `${mono.route}/switch-span`, { branch: 'feature' });
    expect(status).toBe(409);
    expect([branchOf(mono.api), branchOf(mono.web)]).toEqual(['main', 'main']);
    expect(await fs.readFile(path.join(mono.web.work, 'readme.txt'), 'utf8')).toBe('local edit\n');
    expect((await getStatus()).branch).toBe('main');
  });

  it('is only for a mono repo', async () => {
    const { status } = await request('POST', `${mono.api.api}/switch-span`, { branch: 'main' });
    expect(status).toBe(400);
    expect((await request('GET', `${mono.api.api}/spanning-branches`)).body).toEqual([]);
  });
});

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { RepositoryStore } from './store/repositoryStore.js';

let sandbox;
let server;
let baseUrl;
let store;
let groupCount = 0;
let mono;

const git = (cwd, args, env = {}) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
  }).trim();

async function request(method, route, body) {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const write = ({ work }, file, content) => fs.writeFile(path.join(work, file), content);
const read = ({ work }, file) => fs.readFile(path.join(work, file), 'utf8');
const exists = ({ work }, file) => existsSync(path.join(work, file));

async function commit(repository, file, content, message) {
  await write(repository, file, content);
  git(repository.work, ['add', '--all']);
  git(repository.work, ['commit', '-m', message]);
}

async function createRepository(root, name, groupId) {
  const repository = { name, work: path.join(root, name) };
  await fs.mkdir(repository.work, { recursive: true });
  git(repository.work, ['init', '--initial-branch=main']);
  git(repository.work, ['config', 'user.name', 'Test']);
  git(repository.work, ['config', 'user.email', 'test@example.com']);
  git(repository.work, ['config', 'commit.gpgsign', 'false']);
  git(repository.work, ['config', 'core.autocrlf', 'false']);
  await commit(repository, 'readme.txt', 'one\n', `Initial commit of ${name}`);
  const { body } = await request('POST', '/api/repositories', { path: repository.work });
  await request('PUT', `/api/repositories/${body.id}/group`, { groupId });
  return { ...repository, id: body.id, api: `/api/repositories/${body.id}` };
}

beforeAll(async () => {
  sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'gitty-up-mono-stash-test-'));
  store = new RepositoryStore(path.join(sandbox, 'data'));
  await new Promise((resolve) => {
    server = createApp({ store }).listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => {
    server.close(resolve);
  });
  await fs.rm(sandbox, { recursive: true, force: true, maxRetries: 5 });
});

beforeEach(async () => {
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
  mono = { group, api, web, docs, route: `/api/repositories/${opened.id}` };
});

const post = (route, body = {}) => request('POST', `${mono.route}${route}`, body);
const listStashes = async () => (await request('GET', `${mono.route}/stashes`)).body;
const gitStashes = ({ work }) =>
  git(work, ['stash', 'list', '--format=%H']).split('\n').filter(Boolean);
const gitStashNames = ({ work }) => git(work, ['stash', 'list', '--format=%gs']);
const changesIn = ({ work }) => git(work, ['status', '--porcelain']);
const recorded = () => store.listStashGroups(mono.group.id);
const namesIn = (stash) => stash.repositories.map(({ name }) => name);

/** Changes api and web, and leaves docs clean. */
async function changeTwo() {
  await write(mono.api, 'readme.txt', 'api change\n');
  await write(mono.web, 'new.txt', 'web change\n');
}

/** Stashes a change in api and one in web as a group, and returns it as listed. */
async function stashTwo(message = 'Both') {
  await changeTwo();
  expect((await post('/stash', { message })).status).toBe(204);
  return (await listStashes())[0];
}

/** A stash made outside of the mono repo, dated so that its place in the list is certain. */
async function stashAlone(repository, message, date) {
  await write(repository, 'alone.txt', `${message}\n`);
  git(repository.work, ['stash', 'push', '--include-untracked', '--message', message], {
    GIT_COMMITTER_DATE: date,
    GIT_AUTHOR_DATE: date,
  });
}

const OLD = '2020-01-01T00:00:00Z';
const OLDER = '2019-01-01T00:00:00Z';
const FUTURE = '2090-01-01T00:00:00Z';

describe('stashing across repositories', () => {
  it('makes one stash of every repository with changes, and leaves the rest alone', async () => {
    const stash = await stashTwo('Set aside');

    expect(await listStashes()).toHaveLength(1);
    expect(stash).toMatchObject({ isGroup: true, message: 'Set aside', branch: 'main' });
    expect(stash.ref).toMatch(/^group-[0-9a-f]{12}$/);
    expect(stash.hash).toBe(stash.ref);
    expect(namesIn(stash)).toEqual(['api', 'web']);
    expect(stash.parents).toEqual(
      [mono.api, mono.web].map(({ id, work }) => `${id}-${git(work, ['rev-parse', 'HEAD'])}`),
    );
    expect(gitStashes(mono.docs)).toEqual([]);
    // Nothing of the group shows in git's own list.
    expect(gitStashNames(mono.api)).toBe('On main: Set aside');
    expect(gitStashNames(mono.web)).toBe('On main: Set aside');
    expect(changesIn(mono.api) + changesIn(mono.web)).toBe('');
  });

  it('groups them without a message too', async () => {
    const stash = await stashTwo('');
    expect(stash).toMatchObject({ isGroup: true, message: expect.stringMatching(/^WIP: /) });
  });

  it('stashes only the files asked for, across repositories', async () => {
    await changeTwo();
    await write(mono.api, 'other.txt', 'stays\n');
    const { status } = await post('/stash', { paths: ['api/readme.txt', 'web/new.txt'] });

    expect(status).toBe(204);
    expect(namesIn((await listStashes())[0])).toEqual(['api', 'web']);
    expect(changesIn(mono.api)).toBe('?? other.txt');
    expect(changesIn(mono.web)).toBe('');
  });

  it('makes a plain stash when only one repository has changes', async () => {
    await write(mono.api, 'readme.txt', 'changed\n');
    await post('/stash', { message: 'Just api' });

    const [stash] = await listStashes();
    const [hash] = gitStashes(mono.api);
    expect(stash).toMatchObject({
      isGroup: false,
      repository: 'api',
      message: 'Just api',
      hash: `${mono.api.id}-${hash}`,
    });
    expect(await recorded()).toEqual([]);
  });

  it('says so when there is nothing to stash', async () => {
    const everything = await post('/stash');
    expect(everything.status).toBe(409);
    expect(everything.body.error.message).toBe('There are no changes to stash.');
  });

  it('stashes nothing while one of the repositories has conflicts', async () => {
    git(mono.web.work, ['switch', '--create', 'theirs']);
    await commit(mono.web, 'readme.txt', 'theirs\n', 'Theirs');
    git(mono.web.work, ['switch', 'main']);
    await commit(mono.web, 'readme.txt', 'ours\n', 'Ours');
    expect(() => git(mono.web.work, ['merge', 'theirs'])).toThrow();
    await write(mono.api, 'readme.txt', 'api change\n');

    const { status, body } = await post('/stash');

    expect(status).toBe(409);
    expect(body.error.message).toContain('web');
    expect(gitStashes(mono.api)).toEqual([]);
    expect(await read(mono.api, 'readme.txt')).toBe('api change\n');
  });

  it('puts back what was stashed, staged files included, when one cannot be', async () => {
    await changeTwo();
    git(mono.api.work, ['add', 'readme.txt']);
    // Git can't write a stash without its index.
    await write(mono.web, path.join('.git', 'index.lock'), '');

    const { status, body } = await post('/stash');

    expect(status).toBe(409);
    expect(body.error.message).toContain('web could not be stashed');
    expect(gitStashes(mono.api)).toEqual([]);
    expect(changesIn(mono.api)).toBe('M  readme.txt');
    expect(await recorded()).toEqual([]);
  });
});

describe('listing stashes across repositories', () => {
  it('lists stashes made elsewhere on their own, newest first among the grouped ones', async () => {
    await stashAlone(mono.docs, 'Oldest', OLDER);
    await stashAlone(mono.api, 'Old', OLD);
    await stashTwo('Grouped');
    await stashAlone(mono.web, 'Newest', FUTURE);

    const stashes = await listStashes();
    expect(stashes.map(({ message }) => message)).toEqual(['Newest', 'Grouped', 'Old', 'Oldest']);
    expect(stashes.map(({ isGroup }) => isGroup)).toEqual([false, true, false, false]);
  });

  it('shows what a stash holds under each repository folder', async () => {
    const { hash } = await stashTwo();
    const { body } = await request('GET', `${mono.route}/stashes/${hash}`);
    expect(body.files).toEqual([
      expect.objectContaining({ path: 'api/readme.txt', repository: 'api' }),
      expect.objectContaining({ path: 'web/new.txt', repository: 'web', untracked: true }),
    ]);

    const diffOf = async (query) =>
      (await request('GET', `${mono.route}/stashes/${hash}/diff?${query}`)).body.diff;
    expect(await diffOf('path=api/readme.txt')).toContain('+api change');
    expect(await diffOf('path=web/new.txt&untracked=true')).toContain('+web change');
  });

  it('shows both versions of an image in a stash', async () => {
    await commit(mono.api, 'logo.png', 'before', 'Logo');
    await write(mono.api, 'logo.png', 'after');
    await write(mono.web, 'new.txt', 'web\n');
    await post('/stash');
    const [{ hash }] = await listStashes();

    const route = `${mono.route}/stashes/${hash}/image?path=api/logo.png`;
    const { status, body } = await request('GET', route);
    expect(status).toBe(200);
    expect(body.before).toBeTruthy();
    expect(body.after).toBeTruthy();
    expect(body.after).not.toEqual(body.before);
  });

  it('refuses a file or a stash that is not there', async () => {
    const { hash } = await stashTwo();
    const get = async (route) => (await request('GET', `${mono.route}/stashes/${route}`)).status;
    expect(await get(`${hash}/diff?path=docs/readme.txt`)).toBe(400);
    expect(await get('group-000000000000')).toBe(404);
    expect(await get(`${mono.api.id}-${'0'.repeat(40)}`)).toBe(404);
    for (const ref of ['stash@{0}', 'group-nope', undefined]) {
      expect((await post('/stash/drop', { ref })).status).toBe(400);
    }
    expect(gitStashes(mono.api)).toHaveLength(1);
  });

  it('does not find a stash group of another mono repo', async () => {
    const { id } = await store.addStashGroup({
      groupId: 'another',
      entries: [{ repositoryId: mono.api.id, hash: '0'.repeat(40) }],
    });
    expect((await post('/stash/apply', { ref: `group-${id}` })).status).toBe(404);
    expect((await post('/stashes/ungroup', { ref: `group-${id}` })).status).toBe(404);
  });

  it('forgets a group once its stashes are gone, and shrinks it when some are', async () => {
    await stashTwo();
    git(mono.api.work, ['stash', 'drop']);
    expect(namesIn((await listStashes())[0])).toEqual(['web']);
    expect((await recorded())[0].entries).toHaveLength(1);

    git(mono.web.work, ['stash', 'drop']);
    expect(await listStashes()).toEqual([]);
    expect(await recorded()).toEqual([]);
  });

  it('keeps a stash together while one of its repositories is out of reach', async () => {
    await stashTwo();
    const away = `${mono.web.work}-away`;
    await fs.rename(mono.web.work, away);
    expect(namesIn((await listStashes())[0])).toEqual(['api']);

    await fs.rename(away, mono.web.work);
    expect(namesIn((await listStashes())[0])).toEqual(['api', 'web']);
  });

  it('forgets the stash groups of a deleted group, and keeps the git stashes', async () => {
    await stashTwo();
    await request('DELETE', `/api/repositories/groups/${mono.group.id}`);
    expect(await recorded()).toEqual([]);
    expect(gitStashes(mono.api)).toHaveLength(1);
  });
});

describe('restoring a stash across repositories', () => {
  it('applies it everywhere and keeps it', async () => {
    const { ref } = await stashTwo();
    expect((await post('/stash/apply', { ref })).status).toBe(204);
    expect(await read(mono.api, 'readme.txt')).toBe('api change\n');
    expect(await read(mono.web, 'new.txt')).toBe('web change\n');
    expect(await listStashes()).toHaveLength(1);
  });

  it('pops it everywhere and forgets the group', async () => {
    const { ref } = await stashTwo();
    expect((await post('/stash/pop', { ref })).status).toBe(204);
    expect(await read(mono.api, 'readme.txt')).toBe('api change\n');
    expect(await read(mono.web, 'new.txt')).toBe('web change\n');
    expect(await listStashes()).toEqual([]);
    expect(gitStashes(mono.api).concat(gitStashes(mono.web))).toEqual([]);
    expect(await recorded()).toEqual([]);
  });

  it('pops the newest one when none is named', async () => {
    await stashAlone(mono.docs, 'Old', OLD);
    await stashTwo('Newer');
    await post('/stash/pop');
    expect((await listStashes()).map(({ message }) => message)).toEqual(['Old']);
  });

  it('says so when there is nothing to pop', async () => {
    const { status, body } = await post('/stash/pop');
    expect(status).toBe(409);
    expect(body.error.message).toBe('There are no stashes to restore.');
  });

  it('keeps every part of a stash when one repository conflicts', async () => {
    await write(mono.api, 'readme.txt', 'api change\n');
    await write(mono.web, 'readme.txt', 'web change\n');
    await post('/stash');
    await commit(mono.web, 'readme.txt', 'meanwhile\n', 'Meanwhile');
    const [{ ref }] = await listStashes();

    const { status, body } = await post('/stash/pop', { ref });

    expect(status).toBe(409);
    expect(body.error.code).toBe('CONFLICTS');
    expect(body.error.message).toContain('Applied the stash in api.');
    expect(body.error.message).toContain('No part of the stash has been removed.');
    expect(await read(mono.api, 'readme.txt')).toBe('api change\n');
    expect(gitStashes(mono.api)).toHaveLength(1);
    expect(gitStashes(mono.web)).toHaveLength(1);
    expect(namesIn((await listStashes())[0])).toEqual(['api', 'web']);
  });

  it('acts on the same stash after others move it down git’s own list', async () => {
    const { ref, hash } = await stashTwo();
    await stashAlone(mono.api, 'In the way', OLD);
    const [inTheWay, grouped] = gitStashes(mono.api);

    const stash = (await listStashes()).find((each) => each.ref === ref);
    expect(stash.repositories[0]).toMatchObject({ ref: 'stash@{1}', hash: grouped });
    const { body: details } = await request('GET', `${mono.route}/stashes/${hash}`);
    expect(details.files.map((file) => file.path)).toEqual(['api/readme.txt', 'web/new.txt']);
    const { body: diff } = await request(
      'GET',
      `${mono.route}/stashes/${hash}/diff?path=api/readme.txt`,
    );
    expect(diff.diff).toContain('+api change');

    expect((await post('/stash/apply', { ref })).status).toBe(204);
    expect(await read(mono.api, 'readme.txt')).toBe('api change\n');
    for (const { work } of [mono.api, mono.web]) {
      git(work, ['reset', '--hard']);
      git(work, ['clean', '-fd']);
    }
    expect((await post('/stash/pop', { ref })).status).toBe(204);
    expect(await read(mono.api, 'readme.txt')).toBe('api change\n');
    expect(gitStashes(mono.api)).toEqual([inTheWay]);
  });

  it('restores or deletes only part of it when asked', async () => {
    const { ref } = await stashTwo();
    const onlyApi = { ref, repositoryIds: [mono.api.id] };
    expect((await post('/stash/pop', onlyApi)).status).toBe(204);

    expect(await read(mono.api, 'readme.txt')).toBe('api change\n');
    expect(exists(mono.web, 'new.txt')).toBe(false);
    const [stash] = await listStashes();
    expect(stash).toMatchObject({ ref, isGroup: true });
    expect(namesIn(stash)).toEqual(['web']);

    // Asking for none is a mistake, not a way to ask for all of them.
    expect((await post('/stash/drop', { ref, repositoryIds: [] })).status).toBe(400);
    expect((await post('/stash/drop', { ref, repositoryIds: [mono.web.id] })).status).toBe(204);
    expect(await recorded()).toEqual([]);
  });

  it('deletes it everywhere, going by commit rather than place', async () => {
    const { ref } = await stashTwo();
    await stashAlone(mono.api, 'In the way', OLD);
    const [inTheWay] = gitStashes(mono.api);
    expect((await post('/stash/drop', { ref })).status).toBe(204);
    expect(gitStashes(mono.api)).toEqual([inTheWay]);
    expect(gitStashes(mono.web)).toEqual([]);
    expect(await recorded()).toEqual([]);
  });

  it('asks before restoring onto another branch', async () => {
    const { ref, hash } = await stashTwo();
    git(mono.web.work, ['switch', '--create', 'feature']);

    const [stash] = await listStashes();
    expect(stash.repositories).toEqual([
      expect.objectContaining({ name: 'api', onDifferentBranch: false }),
      expect.objectContaining({ name: 'web', currentBranch: 'feature', onDifferentBranch: true }),
    ]);
    const { body: details } = await request('GET', `${mono.route}/stashes/${hash}`);
    expect(details.files).toHaveLength(2);
    const route = `${mono.route}/stashes/${hash}/diff?path=web/new.txt&untracked=true`;
    expect((await request('GET', route)).body.diff).toContain('+web change');

    for (const action of ['/stash/apply', '/stash/pop']) {
      const { status, body } = await post(action, { ref });
      expect(status).toBe(400);
      expect(body.error.message).toContain('web is on feature, not main.');
    }
    expect(changesIn(mono.api)).toBe('');

    expect((await post('/stash/pop', { ref, allowBranchMismatch: true })).status).toBe(204);
    expect(await read(mono.web, 'new.txt')).toBe('web change\n');
  });

  it('restores nothing while a repository is in the middle of a merge', async () => {
    const { ref } = await stashTwo();
    git(mono.web.work, ['switch', '--create', 'theirs']);
    await commit(mono.web, 'readme.txt', 'theirs\n', 'Theirs');
    git(mono.web.work, ['switch', 'main']);
    await commit(mono.web, 'readme.txt', 'ours\n', 'Ours');
    expect(() => git(mono.web.work, ['merge', 'theirs'])).toThrow();

    const { status, body } = await post('/stash/pop', { ref });
    expect(status).toBe(409);
    expect(body.error.message).toContain('web');
    expect(changesIn(mono.api)).toBe('');
  });
});

describe('grouping stashes by hand', () => {
  it('groups stashes of two repositories, then takes them apart again', async () => {
    await stashAlone(mono.api, 'From api', OLDER);
    await stashAlone(mono.web, 'From web', OLD);
    const refs = (await listStashes()).map(({ ref }) => ref);

    const { status, body: group } = await post('/stashes/group', { refs, message: '' });
    expect(status).toBe(200);
    const stashes = await listStashes();
    expect(stashes).toHaveLength(1);
    expect(stashes[0]).toMatchObject({ ...group, isGroup: true, message: 'From web' });
    expect(Date.parse(stashes[0].date)).toBe(Date.parse(OLD));

    expect((await post('/stashes/group', { refs: [group.ref, refs[0]] })).status).toBe(404);
    expect((await post('/stashes/ungroup', { ref: group.ref })).status).toBe(204);
    expect((await listStashes()).map(({ ref }) => ref)).toEqual(refs);
  });

  it('refuses two stashes of one repository, a group, or too few', async () => {
    await stashAlone(mono.api, 'First', OLDER);
    await stashAlone(mono.api, 'Second', OLD);
    const [second, first] = await listStashes();
    const twice = await post('/stashes/group', { refs: [first.ref, second.ref] });
    expect(twice.status).toBe(400);
    expect(twice.body.error.message).toContain('at most one stash per repository');
    expect((await post('/stashes/group', { refs: [first.ref] })).status).toBe(400);
    expect((await post('/stashes/group', {})).status).toBe(400);

    const grouped = await stashTwo();
    expect((await post('/stashes/group', { refs: [first.ref, grouped.ref] })).status).toBe(400);
    expect((await post('/stashes/ungroup', { ref: first.ref })).status).toBe(400);
  });

  it('is only for a mono repo', async () => {
    const { status, body } = await request('POST', `${mono.api.api}/stashes/group`, { refs: ['a'] });
    expect(status).toBe(400);
    expect(body.error.message).toContain('can group stashes');
  });
});

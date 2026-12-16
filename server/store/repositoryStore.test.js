import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RepositoryStore } from './repositoryStore.js';

let dataDir;
let store;

beforeEach(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gitty-up-store-test-'));
  store = new RepositoryStore(dataDir);
});

afterEach(() => fs.rm(dataDir, { recursive: true, force: true, maxRetries: 5 }));

const entry = (repositoryId, hash = 'abc') => ({ repositoryId, hash });

describe('stash groups', () => {
  it('keeps them between runs, by group of repositories', async () => {
    const entries = [entry('api'), entry('web')];
    const added = await store.addStashGroup({ groupId: 'g1', message: 'Both', entries });
    await store.addStashGroup({ groupId: 'g2', entries });
    expect(added.id).toMatch(/^[0-9a-f]{12}$/);

    const reopened = new RepositoryStore(dataDir);
    expect(await reopened.listStashGroups('g1')).toEqual([added]);
    expect(await reopened.listStashGroups()).toHaveLength(2);
    expect(await reopened.getStashGroup(added.id)).toEqual(added);
    expect(await reopened.getStashGroup('nope')).toBe(null);
  });

  it('has none in a file from before there were any', async () => {
    await fs.writeFile(RepositoryStore.fileIn(dataDir), JSON.stringify({ repositories: [] }));
    expect(await store.listStashGroups()).toEqual([]);
  });

  it('replaces the entries, and removes a group left with none', async () => {
    const { id } = await store.addStashGroup({ groupId: 'g1', entries: [entry('a'), entry('b')] });
    await store.updateStashGroup(id, [entry('b')]);
    expect((await store.getStashGroup(id)).entries).toEqual([entry('b')]);
    await store.updateStashGroup(id, []);
    expect(await store.listStashGroups()).toEqual([]);
  });

  it('goes along with the repositories and groups it belongs to', async () => {
    const { id } = await store.add(path.join(dataDir, 'api'));
    const group = await store.addGroup('Group');
    const shared = { groupId: group.id, entries: [entry(id), entry('web')] };
    const { id: sharedId } = await store.addStashGroup(shared);
    await store.addStashGroup({ groupId: group.id, entries: [entry(id)] });

    await store.remove(id);
    expect(await store.listStashGroups()).toEqual([
      expect.objectContaining({ id: sharedId, entries: [entry('web')] }),
    ]);
    await store.removeGroup(group.id);
    expect(await store.listStashGroups()).toEqual([]);
  });

  it('loses nothing when several things are saved at once', async () => {
    const entries = [entry('api')];
    await Promise.all([
      store.addStashGroup({ groupId: 'g1', entries }),
      store.add(path.join(dataDir, 'api')),
      store.addStashGroup({ groupId: 'g2', entries }),
      store.addGroup('Group'),
    ]);
    const reopened = new RepositoryStore(dataDir);
    expect(await reopened.listStashGroups()).toHaveLength(2);
    expect(await reopened.list()).toHaveLength(1);
    expect(await reopened.listGroups()).toHaveLength(1);
  });
});

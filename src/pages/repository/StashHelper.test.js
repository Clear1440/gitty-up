import { describe, expect, it } from 'vitest';
import { StashHelper } from './StashHelper.js';

const api = { id: 'a', name: 'api', onDifferentBranch: false };
const web = { id: 'w', name: 'web', onDifferentBranch: true };
const single = (hash, repository) => ({ hash, isGroup: false, repositories: [repository] });
const names = (repositories) => repositories.map(({ name }) => name);

describe('StashHelper', () => {
  it('lists the repositories of a stash, or only those asked for', () => {
    const stash = { isGroup: true, repositories: [api, web] };
    expect(names(StashHelper.repositoriesIn(stash))).toEqual(['api', 'web']);
    expect(names(StashHelper.repositoriesIn(stash, ['w']))).toEqual(['web']);
    expect(StashHelper.repositoriesIn({ ref: 'stash@{0}' })).toEqual([]);
  });

  it('picks out repositories that have moved to another branch', () => {
    expect(names(StashHelper.elsewhere([api, web]))).toEqual(['web']);
    expect(StashHelper.elsewhere(undefined)).toEqual([]);
  });

  it('knows which repositories a stash is about to be made in', () => {
    const mono = {
      members: [
        { name: 'api', prefix: 'api', changes: 2 },
        { name: 'api', prefix: 'api-2', changes: 1 },
        { name: 'docs', prefix: 'docs', changes: 0 },
      ],
    };
    const prefixes = (paths) =>
      StashHelper.repositoriesToStash(mono, paths).map(({ prefix }) => prefix);
    expect(prefixes(undefined)).toEqual(['api', 'api-2']);
    expect(prefixes(['api-2/src/a.js'])).toEqual(['api-2']);
  });

  it('only groups single stashes, each from another repository', () => {
    const stash = single('s1', api);
    const others = [single('s2', web), single('s3', api), { hash: 'g', isGroup: true }];
    expect(StashHelper.groupableWith(stash, [stash, ...others])).toEqual([others[0]]);
    expect(StashHelper.groupableWith(others[2], [stash])).toEqual([]);
    // One in a repository's own tab.
    expect(StashHelper.groupableWith({ hash: 's1' }, others)).toEqual([]);
  });
});

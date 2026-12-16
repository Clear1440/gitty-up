import { describe, expect, it } from 'vitest';
import { StashHelper } from './StashHelper.js';

const api = { id: 'a', name: 'api', onDifferentBranch: false };
const web = { id: 'w', name: 'web', onDifferentBranch: true };
const docs = { id: 'd', name: 'docs', onDifferentBranch: false };
const names = (repositories) => repositories.map(({ name }) => name);

describe('StashHelper', () => {
  it('lists the repositories of a stash, or only those asked for', () => {
    const stash = { repositories: [api, web] };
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

  it('says where the rest of a stash goes when only part of it is taken', () => {
    const rest = (repositories, ids) => StashHelper.describeRest({ repositories }, ids);
    expect(rest([api, web, docs], ['a'])).toBe('The rest stays in the stash.');
    expect(rest([api, web], ['a'])).toBe("The part in web is kept, and shows in web's own tab.");
    expect(rest([api, web], ['a', 'w'])).toBeNull();
    expect(rest([api, web], undefined)).toBeNull();
    expect(StashHelper.describeRest({ ref: 'stash@{0}' }, undefined)).toBeNull();
  });
});

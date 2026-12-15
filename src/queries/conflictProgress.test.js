import { describe, expect, it } from 'vitest';
import { describeAllResolved } from './conflictProgress.js';

const status = (conflicted, operation = 'merge') => ({
  operation,
  conflicted: conflicted.map((path) => ({ path })),
});

describe('describeAllResolved', () => {
  it('speaks up only once the last conflict is resolved', () => {
    const resolveA = ['resolveConflict', { path: 'a.txt' }];
    expect(describeAllResolved(...resolveA, status(['a.txt', 'b.txt']))).toBeNull();
    expect(describeAllResolved(...resolveA, status(['a.txt']))).toBe(
      'All conflicts resolved. The merge is ready to commit.',
    );
  });

  it('counts staging conflicted files, named or all at once, as resolving them', () => {
    const before = status(['a.txt', 'b.txt'], 'rebase');
    const done = 'All conflicts resolved. The rebase is ready to continue.';
    expect(describeAllResolved('stage', { paths: ['a.txt'] }, before)).toBeNull();
    expect(describeAllResolved('stage', { paths: ['a.txt', 'b.txt', 'c.txt'] }, before)).toBe(done);
    expect(describeAllResolved('stage', undefined, before)).toBe(done);
  });

  it('names no next step for conflicts from a stash', () => {
    expect(describeAllResolved('resolveConflict', { path: 'a' }, status(['a'], null))).toBe(
      'All conflicts resolved.',
    );
  });

  it('says nothing for other actions, or with nothing in conflict', () => {
    expect(describeAllResolved('abortOperation', undefined, status(['a.txt']))).toBeNull();
    expect(describeAllResolved('stage', { paths: ['a.txt'] }, status([]))).toBeNull();
    expect(describeAllResolved('stage', { paths: ['a.txt'] }, undefined)).toBeNull();
  });
});

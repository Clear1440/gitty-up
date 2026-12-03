import { describe, expect, it } from 'vitest';
import { findCommitAt, findMatches, matchesCommit, reachesBackTo } from './commitSearch.js';

const commit = {
  hash: 'abc1234def',
  subject: 'Fix the login page',
  author: 'Sam Lee',
  email: 'sam@example.com',
  refs: [{ type: 'remote', name: 'origin/feature/login' }],
};

describe('matchesCommit', () => {
  it.each([
    ['the message, ignoring case', 'LOGIN PAGE'],
    ['the author', 'sam lee'],
    ['the email', 'example.com'],
    ['a branch name', 'feature/login'],
    ['the start of the hash', 'ABC12'],
    ['a query with spaces around it', '  fix  '],
  ])('matches %s', (_case, query) => {
    expect(matchesCommit(commit, query)).toBe(true);
  });

  it('does not match the middle of a hash', () => {
    expect(matchesCommit(commit, '1234')).toBe(false);
  });

  it('matches nothing for an empty query', () => {
    expect(matchesCommit(commit, '   ')).toBe(false);
  });

  it('skips stashes', () => {
    expect(matchesCommit({ ...commit, stash: {} }, 'login')).toBe(false);
  });
});

describe('findMatches', () => {
  it('lists the matching hashes in order', () => {
    const entries = [
      { ...commit, hash: 'c3', subject: 'Add login' },
      { ...commit, hash: 'c2', subject: 'Tidy up', refs: [] },
      { ...commit, hash: 'c1', subject: 'Login fix' },
    ];
    expect(findMatches(entries, 'login')).toEqual(['c3', 'c1']);
  });
});

describe('findCommitAt', () => {
  const at = (hash, date, extra = {}) => ({ hash, date, ...extra });
  const commits = [
    at('d', '2026-03-04T09:00:00Z'),
    // Rebased: listed among later work, but dated from when it was first written.
    at('r', '2026-01-15T12:00:00Z'),
    at('c', '2026-03-01T09:00:00Z'),
    at('s', '2026-02-20T09:00:00Z', { stash: {} }),
    at('b', '2026-02-10T09:00:00Z'),
    at('a', '2026-01-01T09:00:00Z'),
  ];

  it('finds the newest commit made at or before the time', () => {
    expect(findCommitAt(commits, Date.parse('2026-03-02T00:00:00Z'))?.hash).toBe('c');
    expect(findCommitAt(commits, Date.parse('2026-03-01T09:00:00Z'))?.hash).toBe('c');
  });

  it('passes over stashes and commits listed out of date order', () => {
    expect(findCommitAt(commits, Date.parse('2026-02-25T00:00:00Z'))?.hash).toBe('b');
    expect(findCommitAt(commits, Date.parse('2026-01-20T00:00:00Z'))?.hash).toBe('r');
  });

  it('gives the newest commit for a time after all of them, and none before them all', () => {
    expect(findCommitAt(commits, Date.parse('2030-01-01T00:00:00Z'))?.hash).toBe('d');
    expect(findCommitAt(commits, Date.parse('2025-01-01T00:00:00Z'))).toBeNull();
  });

  it('tells whether the history loaded reaches back to a time', () => {
    expect(reachesBackTo(commits, Date.parse('2026-01-02T00:00:00Z'))).toBe(true);
    expect(reachesBackTo(commits, Date.parse('2025-12-31T00:00:00Z'))).toBe(false);
    expect(reachesBackTo([], Date.now())).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { FindByHash, FindByTime } from './commitPosition.js';

/** Passes commits by until the search says it is done, as walking a history does. */
function run(search, commits) {
  const isDone = commits.some((commit, index) => search.pass(commit, index));
  return { result: search.result, isDone };
}

const commits = [
  { hash: 'd', date: '2026-03-04T09:00:00Z' },
  // Rebased: listed among later work, but dated from when it was first written.
  { hash: 'r', date: '2026-01-15T12:00:00Z' },
  { hash: 'c', date: '2026-03-01T09:00:00Z' },
  { hash: 'b', date: '2026-02-10T09:00:00Z' },
  { hash: 'a', date: '2026-01-01T09:00:00Z' },
];

describe('FindByTime', () => {
  const at = (time) => run(new FindByTime(Date.parse(time)), commits).result;

  it('finds the newest commit made at or before the time', () => {
    expect(at('2026-03-02T00:00:00Z')).toEqual({ index: 2, hash: 'c', reached: true });
    expect(at('2026-03-01T09:00:00Z')).toEqual({ index: 2, hash: 'c', reached: true });
    expect(at('2030-01-01T00:00:00Z')).toEqual({ index: 0, hash: 'd', reached: true });
  });

  it('goes by date where commits are listed out of date order', () => {
    expect(at('2026-02-25T00:00:00Z').hash).toBe('b');
    expect(at('2026-01-20T00:00:00Z').hash).toBe('r');
  });

  it('gives the oldest commit when nothing is that old, and says so', () => {
    expect(at('2025-01-01T00:00:00Z')).toEqual({ index: 4, hash: 'a', reached: false });
  });

  it('finds nothing in an empty history', () => {
    expect(run(new FindByTime(0), []).result).toBeNull();
  });
});

describe('FindByHash', () => {
  it('stops at the first of the commits', () => {
    expect(run(new FindByHash(['a', 'c']), commits)).toEqual({
      result: { index: 2, hash: 'c', reached: true },
      isDone: true,
    });
  });

  it('finds nothing when the history has none of them', () => {
    expect(run(new FindByHash(['x']), commits)).toEqual({ result: null, isDone: false });
  });
});

import { describe, expect, it } from 'vitest';
import { rememberRows, restoreScroll, visibleRange } from './virtualRows.js';

const ROW = 50;
const list = (from, to) =>
  Array.from({ length: to - from }, (_, index) => ({ hash: `c${from + index}` }));

describe('visibleRange', () => {
  const at = (scrollTop, count = 10_000) =>
    visibleRange({ scrollTop, viewHeight: 500, listTop: 100, rowHeight: ROW, count });

  it('covers the rows in view with some to spare, and no more', () => {
    const { start, end } = at(100 + 5_000 * ROW);
    expect(start).toBeLessThanOrEqual(4_990);
    expect(end).toBeGreaterThanOrEqual(5_020);
    expect(end - start).toBeLessThan(60);
  });

  it('stays within the list', () => {
    expect(at(0).start).toBe(0);
    expect(at(0, 5)).toEqual({ start: 0, end: 5 });
    expect(at(100 + 10_000 * ROW).end).toBe(10_000);
    expect(at(0, 0)).toEqual({ start: 0, end: 0 });
  });

  it('stays the same over a short scroll', () => {
    expect(at(100 + 5_001 * ROW)).toEqual(at(100 + 5_004 * ROW));
  });
});

describe('keeping the rows in view in place', () => {
  const geometry = { scrollTop: 1_020, viewHeight: 200, listTop: 0, rowHeight: ROW };

  it('scrolls down by as much as was added above', () => {
    const remembered = rememberRows(list(100, 200), geometry);
    expect(restoreScroll(remembered, list(0, 200), geometry)).toBe(1_020 + 100 * ROW);
  });

  it('allows for what is above the list having changed height', () => {
    const remembered = rememberRows(list(100, 200), geometry);
    expect(restoreScroll(remembered, list(0, 200), { ...geometry, listTop: 40 })).toBe(
      1_020 + 100 * ROW + 40,
    );
  });

  it('goes by the next row when the topmost is gone', () => {
    const remembered = rememberRows(list(0, 100), geometry);
    const withoutFirst = list(0, 100).filter(({ hash }) => hash !== 'c20');
    expect(restoreScroll(remembered, withoutFirst, geometry)).toBe(1_020 - ROW);
  });

  it('leaves the scroll alone when none of the rows are left', () => {
    const remembered = rememberRows(list(0, 100), geometry);
    expect(restoreScroll(remembered, list(500, 600), geometry)).toBeNull();
  });
});

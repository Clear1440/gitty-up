import { describe, expect, it } from 'vitest';
import { findRuns, findStep, nearestRun, toMark } from './changeRuns.js';

const line = (kind, top) => ({ kind, top, bottom: top + 20 });

describe('findRuns', () => {
  it('joins lines that touch into one run, and keeps each kind apart too', () => {
    const lines = [line('deleted', 0), line('added', 20.4), line('added', 40.8), line('added', 200)];
    expect(findRuns(lines)).toEqual({
      runs: [
        { top: 0, bottom: 60.8 },
        { top: 200, bottom: 220 },
      ],
      deleted: [{ top: 0, bottom: 20 }],
      added: [
        { top: 20.4, bottom: 60.8 },
        { top: 200, bottom: 220 },
      ],
    });
  });

  it('counts the two sides of a split row once', () => {
    expect(findRuns([line('deleted', 0), line('added', 0)]).runs).toEqual([{ top: 0, bottom: 20 }]);
  });
});

describe('toMark', () => {
  it('scales to the ruler, and stays big enough to see and inside it', () => {
    expect(toMark({ top: 500, bottom: 600 }, 1_000, 100)).toEqual({ top: 50, height: 10 });
    expect(toMark({ top: 9_990, bottom: 10_000 }, 10_000, 100)).toEqual({ top: 97, height: 3 });
  });
});

describe('findStep', () => {
  const positions = [0, 300, 900, 900];

  it('goes by the scroll position after the user scrolled', () => {
    expect(findStep(positions, { scrollTop: 100, current: null, step: 1 })).toBe(1);
    expect(findStep(positions, { scrollTop: 400, current: null, step: -1 })).toBe(1);
    expect(findStep(positions, { scrollTop: 0, current: null, step: -1 })).toBe(-1);
  });

  it('reaches every change at the end, where the view can go no further', () => {
    expect(findStep(positions, { scrollTop: 900, current: 2, step: 1 })).toBe(3);
    expect(findStep(positions, { scrollTop: 900, current: 3, step: 1 })).toBe(-1);
  });
});

describe('nearestRun', () => {
  it('takes the run under the point, or else the closest', () => {
    const runs = [
      { top: 0, bottom: 20 },
      { top: 100, bottom: 200 },
    ];
    expect(nearestRun(runs, 150)).toBe(1);
    expect(nearestRun(runs, 45)).toBe(0);
    expect(nearestRun(runs, 999)).toBe(1);
  });
});

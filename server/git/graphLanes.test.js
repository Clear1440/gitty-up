import { describe, expect, it } from 'vitest';
import { layoutCommitGraph } from '../../src/pages/repository/history/commitGraph.js';
import { interleaveStashes } from '../../src/pages/repository/history/stashRows.js';
import { GraphLanes } from './graphLanes.js';

/** Numbers from 0 up to 1 that come out the same on every run. */
function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

/** A history with branches and merges of every sort, children before their parents. */
function randomHistory(length, seed) {
  const random = seededRandom(seed);
  return Array.from({ length }, (_, index) => {
    const parents = new Set();
    const parentCount = random() < 0.25 ? 2 : random() < 0.1 ? 3 : 1;
    for (let count = 0; count < parentCount; count += 1) {
      const parent = index + 1 + Math.floor(random() * 8);
      if (parent < length) parents.add(`c${parent}`);
    }
    return { hash: `c${index}`, parents: [...parents] };
  });
}

function lanesAfter(commits) {
  const lanes = new GraphLanes();
  commits.forEach(({ hash, parents }) => lanes.pass(hash, parents));
  // As the client gets it.
  return JSON.parse(JSON.stringify(lanes));
}

const withoutNames = ({ rows }) =>
  rows.map(({ column, color, segments }) => ({
    column,
    color,
    segments: segments.map(({ kind, from, to, color: lineColor }) => ({
      kind,
      from,
      to,
      color: lineColor,
    })),
  }));

describe('GraphLanes', () => {
  it('starts from nothing', () => {
    expect(lanesAfter([])).toEqual({ lanes: [], colorsUsed: 0 });
  });

  it('holds what each line is waiting to reach', () => {
    const merge = { hash: 'm', parents: ['a', 'b'] };
    expect(lanesAfter([merge])).toEqual({
      lanes: [
        { hash: 'a', color: 0 },
        { hash: 'b', color: 1 },
      ],
      colorsUsed: 2,
    });
  });

  it.each([1, 2, 3, 4, 5])('lets the client go on as if from the top (history %i)', (seed) => {
    const history = randomHistory(200, seed);
    const whole = withoutNames(layoutCommitGraph(history));

    for (const skip of [1, 7, 50, 100, 199]) {
      const rest = layoutCommitGraph(history.slice(skip), lanesAfter(history.slice(0, skip)));
      expect(withoutNames(rest)).toEqual(whole.slice(skip));
    }
  });

  it('is not thrown off by stashes, which only the client has', () => {
    const history = randomHistory(60, 9);
    const stashes = [4, 4, 11, 20].map((index, count) => ({
      hash: `stash${count}`,
      parents: [`c${index}`],
      message: '',
    }));
    const entries = interleaveStashes(history, stashes);
    const whole = withoutNames(layoutCommitGraph(entries));

    const rest = layoutCommitGraph(history.slice(30), lanesAfter(history.slice(0, 30)));

    expect(withoutNames(rest)).toEqual(whole.slice(30 + stashes.length));
  });
});

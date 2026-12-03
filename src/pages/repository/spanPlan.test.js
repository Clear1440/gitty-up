import { describe, expect, it } from 'vitest';
import { canSwitchStraightAway } from './spanPlan.js';

const step = (overrides) => ({
  missing: false,
  from: 'main',
  to: 'feature',
  problem: null,
  unstaged: 0,
  ...overrides,
});
const plan = (repositories, canSwitch = true) => ({ canSwitch, repositories });

describe('canSwitchStraightAway', () => {
  it('goes ahead when nothing that moves has changes', () => {
    expect(canSwitchStraightAway(plan([step(), step({ from: 'main', to: 'main' })]))).toBe(true);
  });

  it('asks first when a repository that moves would carry changes along', () => {
    expect(canSwitchStraightAway(plan([step(), step({ unstaged: 2 })]))).toBe(false);
  });

  it('leaves changes alone in a repository that stays, or is not on this machine', () => {
    const repositories = [
      step(),
      step({ from: 'main', to: 'main', unstaged: 3 }),
      step({ missing: true, from: null, to: null }),
    ];
    expect(canSwitchStraightAway(plan(repositories))).toBe(true);
  });

  it('asks first when the switch is blocked, or there is no plan yet', () => {
    expect(canSwitchStraightAway(plan([step({ problem: '1 staged change' })], false))).toBe(false);
    expect(canSwitchStraightAway(undefined)).toBe(false);
  });
});

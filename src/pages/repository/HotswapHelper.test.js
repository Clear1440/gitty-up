import { describe, expect, it } from 'vitest';
import { HotswapHelper } from './HotswapHelper.js';

const idle = { hotswap: { active: false, canHost: true } };
const linked = { hotswap: { active: false, canHost: false } };
const mono = { hotswap: { active: false, canHost: false } };
const swapped = (mode, rest = {}) => ({
  hotswap: {
    active: true,
    canHost: true,
    isHost: true,
    isSource: false,
    mode,
    parked: { branch: 'main', headHash: 'abcdef1234', changedCount: 0 },
    source: { worktreePath: 'D:\\code\\agent', worktreeName: 'agent', branch: 'agent' },
    ...rest,
  },
});
const fromSource = swapped('preview', { canHost: false, isHost: false, isSource: true });

const main = { path: 'D:\\code\\app', isMain: true, isCurrent: true };
const agent = { path: 'D:\\code\\agent' };
const other = { path: 'D:\\code\\other' };

describe('double-clicking a worktree', () => {
  it('previews it from the main working tree', () => {
    expect(HotswapHelper.worktreeAction(idle, agent)).toBe('swapIn');
    expect(HotswapHelper.worktreeAction(idle, main)).toBeNull();
    expect(HotswapHelper.worktreeAction(idle, { ...agent, prunable: true })).toBeNull();
  });

  it('opens it from anywhere that cannot be swapped into', () => {
    expect(HotswapHelper.worktreeAction(linked, other)).toBe('open');
    expect(HotswapHelper.worktreeAction(fromSource, { ...main, isCurrent: false })).toBe('open');
  });

  it('refreshes the previewed one, swaps back on the main one, and goes on to others', () => {
    const status = swapped('preview');
    expect(HotswapHelper.worktreeAction(status, { path: 'd:/code/agent/' })).toBe('refresh');
    expect(HotswapHelper.worktreeAction(status, main)).toBe('swapOut');
    expect(HotswapHelper.worktreeAction(status, other)).toBe('swapIn');
    expect(HotswapHelper.worktreeAction(swapped('takeover'), agent)).toBeNull();
  });
});

describe('double-clicking a branch', () => {
  it('checks it out, or previews the worktree it is in', () => {
    expect(HotswapHelper.branchAction(idle, { name: 'topic' }, 'local')).toBe('checkout');
    expect(HotswapHelper.branchAction(idle, { name: 'origin/topic' }, 'remote')).toBe('checkout');
    expect(HotswapHelper.branchAction(idle, { name: 'main', isCurrent: true }, 'local')).toBeNull();
    const taken = { name: 'agent', worktreePath: agent.path };
    expect(HotswapHelper.branchAction(idle, taken, 'local')).toBe('swapIn');
    expect(HotswapHelper.branchAction(linked, taken, 'local')).toBe('open');
    expect(HotswapHelper.branchAction(mono, { name: 'topic' }, 'local')).toBe('checkout');
  });

  it('swaps back on the parked branch, and holds off the rest', () => {
    const status = swapped('preview');
    expect(HotswapHelper.branchAction(status, { name: 'main' }, 'local')).toBe('swapOut');
    expect(HotswapHelper.branchAction(status, { name: 'topic' }, 'local')).toBe('blocked');
    expect(HotswapHelper.branchAction(status, { name: 'origin/main' }, 'remote')).toBe('blocked');
    const previewed = { name: 'agent', worktreePath: agent.path };
    expect(HotswapHelper.branchAction(status, previewed, 'local')).toBe('refresh');
    expect(HotswapHelper.branchAction(fromSource, { name: 'topic' }, 'local')).toBe('checkout');
  });
});

describe('describing .env files', () => {
  it('says that the worktree’s own are in use', () => {
    const { hotswap } = swapped('preview');
    const using = (envFiles) =>
      HotswapHelper.describeSource({ ...hotswap, source: { ...hotswap.source, envFiles } });
    expect(HotswapHelper.describeSource(hotswap)).toBe('agent');
    expect(using([])).toBe('agent');
    expect(using(['.env'])).toBe('agent with its own .env file');
    expect(using(['.env', 'api/.env'])).toBe('agent with its own .env files');
  });

  it('words the choice by how many differ, and whether any are here', () => {
    const here = { path: '.env', isMissing: false };
    const missing = { path: '.env.local', isMissing: true };
    const describeChoice = (...files) => HotswapHelper.describeEnvChoice('agent', files);
    expect(describeChoice(here)).toMatchObject({ title: 'agent has its own .env', mine: 'Keep mine' });
    expect(describeChoice(here, missing)).toMatchObject({
      title: 'agent has its own .env files',
      mine: 'Keep mine',
    });
    expect(describeChoice(missing)).toMatchObject({
      title: "agent has a .env.local that this folder doesn't",
      mine: 'Leave out',
    });
    expect(describeChoice(missing, { ...missing, path: 'api/.env' }).title).toBe(
      "agent has some .env files that this folder doesn't",
    );
  });
});

describe('describing what is parked', () => {
  it('names the branch or commit, and counts what is uncommitted', () => {
    const { hotswap } = swapped('preview');
    expect(HotswapHelper.describeParked(hotswap)).toBe('main');
    const parked = { branch: null, headHash: 'abcdef1234', changedCount: 2 };
    expect(HotswapHelper.describeParked({ ...hotswap, parked })).toBe(
      'commit abcdef1 and its 2 changed files',
    );
  });
});

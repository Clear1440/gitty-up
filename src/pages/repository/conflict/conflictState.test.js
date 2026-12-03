import { describe, expect, it } from 'vitest';
import {
  acceptAllConflicts,
  applyAction,
  canPlaceBelow,
  describeResolution,
  isChunkDirty,
  startingState,
} from './conflictState.js';

const conflictChunk = {
  kind: 'conflict',
  base: ['base'],
  ours: ['ours-1', 'ours-2'],
  theirs: ['theirs-1'],
};

const labels = { ours: 'main', theirs: 'feature' };

describe('conflictState', () => {
  it('starts a conflict chunk open with empty picks and dismissals', () => {
    const state = startingState(conflictChunk);
    expect(state).toEqual({ lines: null, picks: [], dismissed: [], edited: false });
    expect(isChunkDirty(state)).toBe(false);
    expect(canPlaceBelow(conflictChunk, state, 'ours')).toBe(false);
    expect(canPlaceBelow(conflictChunk, state, 'theirs')).toBe(false);
  });

  it('takes one side and allows placing the other side below it', () => {
    const initial = startingState(conflictChunk);
    const afterOurs = applyAction('take', conflictChunk, initial, 'ours');
    expect(afterOurs).toEqual({
      lines: ['ours-1', 'ours-2'],
      picks: ['ours'],
      dismissed: [],
      edited: false,
    });
    expect(canPlaceBelow(conflictChunk, afterOurs, 'ours')).toBe(false);
    expect(canPlaceBelow(conflictChunk, afterOurs, 'theirs')).toBe(true);

    const afterBoth = applyAction('addBelow', conflictChunk, afterOurs, 'theirs');
    expect(afterBoth).toEqual({
      lines: ['ours-1', 'ours-2', 'theirs-1'],
      picks: ['ours', 'theirs'],
      dismissed: [],
      edited: false,
    });
    expect(describeResolution(afterBoth, labels)).toBe('main, then feature below');
  });

  it('allows placing a side below manually edited working content', () => {
    const edited = applyAction('edit', conflictChunk, startingState(conflictChunk), 'custom line');
    expect(canPlaceBelow(conflictChunk, edited, 'ours')).toBe(true);
    expect(canPlaceBelow(conflictChunk, edited, 'theirs')).toBe(true);

    const appended = applyAction('addBelow', conflictChunk, edited, 'theirs');
    expect(appended.lines).toEqual(['custom line', 'theirs-1']);
    expect(appended.picks).toEqual(['theirs']);
    expect(appended.edited).toBe(true);
  });

  it('does not enable placing below when the side has no lines or working file is empty', () => {
    const emptyRight = { kind: 'conflict', base: ['x'], ours: ['ours'], theirs: [] };
    const afterOurs = applyAction('take', emptyRight, startingState(emptyRight), 'ours');
    expect(canPlaceBelow(emptyRight, afterOurs, 'theirs')).toBe(false);

    const afterTheirs = applyAction('take', emptyRight, startingState(emptyRight), 'theirs');
    expect(afterTheirs.lines).toEqual([]);
    expect(canPlaceBelow(emptyRight, afterTheirs, 'ours')).toBe(false);
  });

  it('dismisses one side to unhighlight it without resolving, and resolves empty when both are dismissed', () => {
    const initial = startingState(conflictChunk);
    const leftDismissed = applyAction('dismiss', conflictChunk, initial, 'ours');
    expect(leftDismissed).toEqual({
      lines: null,
      picks: [],
      dismissed: ['ours'],
      edited: false,
    });
    expect(isChunkDirty(leftDismissed)).toBe(true);
    expect(describeResolution(leftDismissed, labels)).toBe('main ignored — pick feature or edit');

    const bothDismissed = applyAction('dismiss', conflictChunk, leftDismissed, 'theirs');
    expect(bothDismissed).toEqual({
      lines: [],
      picks: [],
      dismissed: ['ours', 'theirs'],
      edited: false,
    });
    expect(describeResolution(bothDismissed, labels)).toBe('Neither side used');

    // Un-dismissing one side reopens a conflict that was only resolved by dismissing both.
    const reopened = applyAction('dismiss', conflictChunk, bothDismissed, 'theirs');
    expect(reopened).toEqual({
      lines: null,
      picks: [],
      dismissed: ['ours'],
      edited: false,
    });
  });

  it('unhighlights the unused side while keeping the picked side intact', () => {
    const picked = applyAction('take', conflictChunk, startingState(conflictChunk), 'ours');
    const dismissedRight = applyAction('dismiss', conflictChunk, picked, 'theirs');
    expect(dismissedRight).toEqual({
      lines: ['ours-1', 'ours-2'],
      picks: ['ours'],
      dismissed: ['theirs'],
      edited: false,
    });
    expect(describeResolution(dismissedRight, labels)).toBe('Using main');
  });

  it('removes a picked side from the working file if that side is dismissed', () => {
    const withOurs = applyAction('take', conflictChunk, startingState(conflictChunk), 'ours');
    const withBoth = applyAction('addBelow', conflictChunk, withOurs, 'theirs');
    const withoutOurs = applyAction('dismiss', conflictChunk, withBoth, 'ours');
    expect(withoutOurs).toEqual({
      lines: ['theirs-1'],
      picks: ['theirs'],
      dismissed: ['ours'],
      edited: false,
    });

    const reopen = applyAction('dismiss', conflictChunk, withOurs, 'ours');
    expect(reopen).toEqual({
      lines: null,
      picks: [],
      dismissed: ['ours'],
      edited: false,
    });
  });

  it('clears dismissed state when taking or placing below a dismissed side', () => {
    const leftDismissed = applyAction('dismiss', conflictChunk, startingState(conflictChunk), 'ours');
    const taken = applyAction('take', conflictChunk, leftDismissed, 'ours');
    expect(taken.dismissed).toEqual([]);
    expect(taken.picks).toEqual(['ours']);

    const rightDismissed = applyAction('dismiss', conflictChunk, taken, 'theirs');
    const appended = applyAction('addBelow', conflictChunk, rightDismissed, 'theirs');
    expect(appended.dismissed).toEqual([]);
    expect(appended.picks).toEqual(['ours', 'theirs']);
  });

  it('preserves manual edits when dismissing either side', () => {
    const edited = applyAction('edit', conflictChunk, startingState(conflictChunk), 'handwritten');
    const dismissed = applyAction('dismiss', conflictChunk, edited, 'ours');
    expect(dismissed.lines).toEqual(['handwritten']);
    expect(dismissed.dismissed).toEqual(['ours']);
    expect(dismissed.edited).toBe(true);
  });

  it('acceptAllConflicts picks one side and dismisses the other across conflicts only', () => {
    const stableChunk = { kind: 'stable', base: ['a'], ours: ['a'], theirs: ['a'] };
    const chunks = [stableChunk, conflictChunk];
    const initial = chunks.map(startingState);

    const accepted = acceptAllConflicts(chunks, initial, 'ours');
    expect(accepted[0]).toBe(initial[0]);
    expect(accepted[1]).toEqual({
      lines: ['ours-1', 'ours-2'],
      picks: ['ours'],
      dismissed: ['theirs'],
      edited: false,
    });

    // Running again with the same side is a no-op (returns same array reference).
    expect(acceptAllConflicts(chunks, accepted, 'ours')).toBe(accepted);
  });
});

import { describe, expect, it } from 'vitest';
import {
  canUndoWhilePending,
  isQueueableUndoStep,
  isUndoCommitKey,
  whyCommitUndoIsBlocked,
} from './useUndoCommitShortcut.js';

const page = { closest: () => null };
const field = { closest: () => ({}) };
const press = (overrides) => ({ key: 'z', ctrlKey: true, target: page, ...overrides });

describe('isUndoCommitKey', () => {
  it('accepts Ctrl+Z and Cmd+Z, with or without caps lock', () => {
    expect(isUndoCommitKey(press())).toBe(true);
    expect(isUndoCommitKey(press({ ctrlKey: false, metaKey: true }))).toBe(true);
    expect(isUndoCommitKey(press({ key: 'Z' }))).toBe(true);
  });

  it('leaves undo in a text field to the text field', () => {
    expect(isUndoCommitKey(press({ target: field }))).toBe(false);
  });

  it('ignores other keys and combinations', () => {
    expect(isUndoCommitKey(press({ key: 'y' }))).toBe(false);
    expect(isUndoCommitKey(press({ ctrlKey: false }))).toBe(false);
    expect(isUndoCommitKey(press({ shiftKey: true }))).toBe(false);
    expect(isUndoCommitKey(press({ altKey: true }))).toBe(false);
  });

  it('never fires again from a held key', () => {
    expect(isUndoCommitKey(press({ repeat: true }))).toBe(false);
  });
});

describe('whyCommitUndoIsBlocked', () => {
  it('blocks undoing a commit while a merge or rebase is under way', () => {
    expect(whyCommitUndoIsBlocked({ operation: 'merge', conflicted: [] })).toContain('merge');
    expect(whyCommitUndoIsBlocked({ operation: null, conflicted: [{ path: 'a' }] })).toContain(
      'conflicts',
    );
    expect(whyCommitUndoIsBlocked({ operation: null, conflicted: [] })).toBeNull();
  });
});

describe('canUndoWhilePending', () => {
  it('allows undo when idle or when only queueable file actions are pending', () => {
    expect(canUndoWhilePending([])).toBe(true);
    expect(canUndoWhilePending([{ name: 'stage', input: { paths: ['a.js'] } }])).toBe(true);
    expect(
      canUndoWhilePending([
        { name: 'stage', input: { paths: ['a.js'] } },
        { name: 'discard', input: { paths: ['b.js'] } },
      ]),
    ).toBe(true);
  });

  it('blocks undo while a non-queueable action is pending', () => {
    expect(canUndoWhilePending([{ name: 'stage' }])).toBe(false);
    expect(canUndoWhilePending([{ name: 'commit', input: { message: 'x' } }])).toBe(false);
    expect(
      canUndoWhilePending([
        { name: 'stage', input: { paths: ['a.js'] } },
        { name: 'fetch' },
      ]),
    ).toBe(false);
  });
});

describe('isQueueableUndoStep', () => {
  it('is true only for action steps whose actions can queue behind file changes', () => {
    expect(
      isQueueableUndoStep({
        kind: 'actions',
        actions: [{ name: 'unstage', input: { paths: ['a.js'] } }],
      }),
    ).toBe(true);
    expect(
      isQueueableUndoStep({
        kind: 'actions',
        actions: [{ name: 'restoreFiles', input: { files: [] } }],
      }),
    ).toBe(false);
    expect(isQueueableUndoStep({ kind: 'commit' })).toBe(false);
    expect(isQueueableUndoStep(null)).toBe(false);
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import {
  clearUndoHistories,
  recordAction,
  recordFailedAction,
  takeUndoStep,
  takeUndoStepOf,
  undoStepFor,
} from './undoHistory.js';

const file = (path) => ({ path });
const status = ({ staged = [], unstaged = [], conflicted = [] } = {}) => ({
  staged: staged.map(file),
  unstaged: unstaged.map(file),
  conflicted: conflicted.map(file),
});

afterEach(() => clearUndoHistories());

describe('undoStepFor', () => {
  it('renames a branch back', () => {
    expect(undoStepFor('renameBranch', { name: 'old', newName: 'new' })).toEqual({
      kind: 'actions',
      actions: [{ name: 'renameBranch', input: { name: 'new', newName: 'old' } }],
      label: 'Renamed new back to old',
    });
  });

  it('deletes a tag that was just made, unless it was pushed too', () => {
    expect(undoStepFor('createTag', { name: 'v1', hash: 'abc1234' })).toEqual({
      kind: 'actions',
      actions: [{ name: 'deleteTag', input: { name: 'v1' } }],
      label: 'Deleted the tag v1 again',
    });
    expect(undoStepFor('createTag', { name: 'v1', hash: 'abc1234', push: true })).toBeNull();
  });

  it('unstages what was staged, and stages what was unstaged', () => {
    expect(undoStepFor('stage', { paths: ['a.txt'] }, status())).toEqual({
      kind: 'actions',
      actions: [{ name: 'unstage', input: { paths: ['a.txt'] } }],
      label: 'Undid staging a.txt',
    });
    expect(undoStepFor('unstage', { paths: ['a.txt', 'b.txt'] }).actions).toEqual([
      { name: 'stage', input: { paths: ['a.txt', 'b.txt'] } },
    ]);
  });

  it('takes the files from the status before, for staging or unstaging everything', () => {
    const before = status({ staged: ['s.txt'], unstaged: ['u.txt'] });
    expect(undoStepFor('stage', {}, before).actions).toEqual([
      { name: 'unstage', input: { paths: ['u.txt'] } },
    ]);
    expect(undoStepFor('unstage', {}, before).actions).toEqual([
      { name: 'stage', input: { paths: ['s.txt'] } },
    ]);
    expect(undoStepFor('stage', {}, status())).toBeNull();
  });

  it('stages both sides of a rename again', () => {
    const before = { staged: [{ path: 'new.txt', originalPath: 'old.txt' }], unstaged: [], conflicted: [] };
    expect(undoStepFor('unstage', {}, before).actions).toEqual([
      { name: 'stage', input: { paths: ['new.txt', 'old.txt'] } },
    ]);
    expect(undoStepFor('unstage', { paths: ['new.txt'] }, before).actions).toEqual([
      { name: 'stage', input: { paths: ['new.txt', 'old.txt'] } },
    ]);
  });

  it('puts a conflict back when staging resolved it', () => {
    const before = status({ unstaged: ['u.txt'], conflicted: ['c.txt'] });
    expect(undoStepFor('stage', {}, before).actions).toEqual([
      { name: 'unstage', input: { paths: ['u.txt'] } },
      { name: 'unresolveConflict', input: { path: 'c.txt' } },
    ]);
    expect(undoStepFor('resolveConflict', { path: 'c.txt', content: 'x' }).actions).toEqual([
      { name: 'unresolveConflict', input: { path: 'c.txt' } },
    ]);
  });

  it('undoes a commit as a commit, and has nothing for actions it cannot take back', () => {
    expect(undoStepFor('commit', { message: 'x' })).toEqual({ kind: 'commit' });
    expect(undoStepFor('push')).toBeNull();
    expect(undoStepFor('merge', { branch: 'main' })).toBeNull();
  });
});

describe('the history', () => {
  it('takes back the latest change first', () => {
    recordAction('repo', 'stage', { paths: ['a.txt'] }, status());
    recordAction('repo', 'commit', { message: 'x' }, status());
    expect(takeUndoStep('repo')).toEqual({ kind: 'commit' });
    expect(takeUndoStep('repo')).toBeNull();
  });

  it('keeps steps across actions that leave the branch alone, and drops them on others', () => {
    recordAction('repo', 'stage', { paths: ['a.txt'] }, status());
    recordAction('repo', 'push', {}, status());
    expect(takeUndoStep('repo')?.label).toBe('Undid staging a.txt');

    recordAction('repo', 'stage', { paths: ['a.txt'] }, status());
    recordAction('repo', 'merge', { branch: 'main' }, status());
    expect(takeUndoStep('repo')).toBeNull();
  });

  it('drops the steps when an action that can move the branch fails, as a conflicted merge does', () => {
    recordAction('repo', 'stage', { paths: ['a.txt'] }, status());
    recordFailedAction('repo', 'push');
    expect(takeUndoStep('repo')?.label).toBe('Undid staging a.txt');

    recordAction('repo', 'stage', { paths: ['a.txt'] }, status());
    recordFailedAction('repo', 'merge');
    expect(takeUndoStep('repo')).toBeNull();
  });

  it('keeps each repository to its own steps', () => {
    recordAction('one', 'stage', { paths: ['a.txt'] }, status());
    expect(takeUndoStep('two')).toBeNull();
    expect(takeUndoStep('one')).not.toBeNull();
  });

  it('leaves the top step in place when a filter turns it down', () => {
    recordAction('repo', 'commit', { message: 'x' }, status());
    expect(takeUndoStep('repo', (step) => step.kind === 'actions')).toBeNull();
    expect(takeUndoStep('repo')).toEqual({ kind: 'commit' });
  });
});

describe('taking back a discard', () => {
  const backup = [{ path: 'a.txt', before: 'b'.repeat(40), after: null, mode: 420 }];

  it('puts the files back from the backup the discard answered with', () => {
    expect(undoStepFor('discard', { paths: ['a.txt'] }, null, { backup })).toEqual({
      kind: 'actions',
      actions: [{ name: 'restoreFiles', input: { files: backup } }],
      label: 'Brought back the changes to a.txt',
    });
    expect(undoStepFor('discardLines', { path: 'a.txt' }, null, { backup }).label).toBe(
      'Brought back the discarded lines in a.txt',
    );
  });

  it('has nothing to offer when no backup could be kept', () => {
    expect(undoStepFor('discard', { paths: ['a.txt'] }, null, { backup: null })).toBeNull();
  });

  it('lets a toast take back its own step, once, wherever it is in the history', () => {
    const discarded = recordAction('repo', 'discard', { paths: ['a.txt'] }, null, { backup });
    recordAction('repo', 'stage', { paths: ['b.txt'] }, status());

    expect(takeUndoStepOf('repo', discarded)).toBe(true);
    expect(takeUndoStepOf('repo', discarded)).toBe(false);
    expect(takeUndoStep('repo').actions[0].name).toBe('unstage');
    expect(takeUndoStep('repo')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { findSelectedFile } from './workingTreeSelection.js';

const files = (...paths) => paths.map((path) => ({ path, status: 'modified' }));
const status = ({ staged = [], unstaged = [], conflicted = [] }) => ({
  staged: files(...staged),
  unstaged: files(...unstaged),
  conflicted: files(...conflicted),
});
const shown = (selection) =>
  selection && { path: selection.file.path, staged: selection.file.staged };

describe('findSelectedFile', () => {
  it('stays on the chosen file, noting where it is in its list', () => {
    const selection = findSelectedFile(status({ unstaged: ['a', 'b', 'c'] }), {
      path: 'b',
      staged: false,
    });
    expect(selection).toEqual({
      file: { path: 'b', staged: false, untracked: false },
      index: 1,
    });
  });

  it('keeps to its own list when the file is in both', () => {
    const both = status({ unstaged: ['a'], staged: ['a'] });
    expect(shown(findSelectedFile(both, { path: 'a', staged: true, index: 0 }))).toEqual({
      path: 'a',
      staged: true,
    });
    expect(shown(findSelectedFile(both, { path: 'a', staged: false, index: 0 }))).toEqual({
      path: 'a',
      staged: false,
    });
  });

  it('moves to the next unstaged file once the last of one is staged', () => {
    const after = status({ unstaged: ['a', 'c'], staged: ['b'] });
    expect(shown(findSelectedFile(after, { path: 'b', staged: false, index: 1 }))).toEqual({
      path: 'c',
      staged: false,
    });
  });

  it('moves to the next staged file once the last of one is unstaged', () => {
    const after = status({ unstaged: ['a'], staged: ['b', 'c'] });
    expect(shown(findSelectedFile(after, { path: 'a', staged: true, index: 0 }))).toEqual({
      path: 'b',
      staged: true,
    });
  });

  it('moves up to the new last file when the last one in the list goes', () => {
    const after = status({ unstaged: ['a', 'b'], staged: ['c'] });
    expect(shown(findSelectedFile(after, { path: 'c', staged: false, index: 2 }))).toEqual({
      path: 'b',
      staged: false,
    });
  });

  it('follows the file to the other list when its own is left empty', () => {
    const after = status({ staged: ['a', 'b'] });
    expect(shown(findSelectedFile(after, { path: 'b', staged: false, index: 0 }))).toEqual({
      path: 'b',
      staged: true,
    });
  });

  it('shows the first file when nothing was chosen yet', () => {
    expect(shown(findSelectedFile(status({ staged: ['s'], unstaged: ['u'] }), null))).toEqual({
      path: 'u',
      staged: false,
    });
    expect(findSelectedFile(status({}), null)).toBeNull();
  });
});

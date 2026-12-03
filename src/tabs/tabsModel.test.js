import { describe, expect, it } from 'vitest';
import {
  CLOSED_TABS_LIMIT,
  closeTabs,
  findNeighbourTab,
  keepOnlyTab,
  moveTab,
  openTab,
  rememberTab,
  removeTab,
  reopenClosedTabs,
} from './tabsModel.js';

const tab = (repositoryId) => ({ repositoryId, path: `/${repositoryId}` });

describe('rememberTab', () => {
  it('opens new tabs at the end', () => {
    expect(rememberTab([tab('a')], 'b', '/b')).toEqual([tab('a'), tab('b')]);
  });

  it('updates the path of an open tab without moving it', () => {
    const tabs = rememberTab([tab('a'), tab('b')], 'a', '/a/changes');
    expect(tabs).toEqual([{ repositoryId: 'a', path: '/a/changes' }, tab('b')]);
  });

  it('keeps the same array when nothing changed, so renders can bail out', () => {
    const tabs = [tab('a')];
    expect(rememberTab(tabs, 'a', '/a')).toBe(tabs);
  });
});

describe('openTab', () => {
  it('opens new tabs at the end', () => {
    expect(openTab([tab('a')], 'b', '/b')).toEqual([tab('a'), tab('b')]);
  });

  it('leaves an open tab where it was, on the page it was showing', () => {
    const tabs = [tab('a')];
    expect(openTab(tabs, 'a', '/somewhere-else')).toBe(tabs);
  });
});

describe('moveTab', () => {
  const tabs = [tab('a'), tab('b'), tab('c')];
  const order = (moved) => moved.map(({ repositoryId }) => repositoryId).join('');

  it('moves a tab before the target', () => {
    expect(order(moveTab(tabs, 'c', 'a'))).toBe('cab');
  });

  it('moves a tab after the target', () => {
    expect(order(moveTab(tabs, 'a', 'b', true))).toBe('bac');
    expect(order(moveTab(tabs, 'a', 'c', true))).toBe('bca');
  });

  it('leaves the tabs alone when dropped on itself or an unknown tab', () => {
    expect(moveTab(tabs, 'a', 'a')).toBe(tabs);
    expect(moveTab(tabs, 'a', 'home')).toBe(tabs);
  });
});

describe('removeTab', () => {
  it('removes only the given tab', () => {
    expect(removeTab([tab('a'), tab('b')], 'a')).toEqual([tab('b')]);
  });
});

describe('keepOnlyTab', () => {
  it('closes every other tab', () => {
    expect(keepOnlyTab([tab('a'), tab('b'), tab('c')], 'b')).toEqual([tab('b')]);
  });

  it('closes them all for an id no tab has, such as home', () => {
    expect(keepOnlyTab([tab('a'), tab('b')], 'home')).toEqual([]);
  });

  it('returns the same list when there is nothing to close', () => {
    const tabs = [tab('a')];
    expect(keepOnlyTab(tabs, 'a')).toBe(tabs);
  });
});

describe('findNeighbourTab', () => {
  const tabs = [tab('a'), tab('b'), tab('c')];

  it('prefers the next tab', () => {
    expect(findNeighbourTab(tabs, 'b')).toEqual(tab('c'));
  });

  it('falls back to the previous tab', () => {
    expect(findNeighbourTab(tabs, 'c')).toEqual(tab('b'));
  });

  it('returns null for the only tab', () => {
    expect(findNeighbourTab([tab('a')], 'a')).toBeNull();
  });
});

describe('closeTabs', () => {
  it('closes tabs and remembers where they stood', () => {
    const state = closeTabs({ tabs: [tab('a'), tab('b'), tab('c')], closed: [] }, ['b']);
    expect(state.tabs).toEqual([tab('a'), tab('c')]);
    expect(state.closed).toEqual([[{ ...tab('b'), index: 1 }]]);
  });

  it('remembers tabs closed together as one closing', () => {
    const state = closeTabs({ tabs: [tab('a'), tab('b'), tab('c')], closed: [] }, ['a', 'c']);
    expect(state.closed).toHaveLength(1);
    expect(state.closed[0].map(({ repositoryId }) => repositoryId)).toEqual(['a', 'c']);
  });

  it('changes nothing when no such tab is open', () => {
    const state = { tabs: [tab('a')], closed: [] };
    expect(closeTabs(state, ['z'])).toEqual(state);
  });

  it('forgets the oldest closings past the limit', () => {
    let state = { tabs: [], closed: [] };
    for (let i = 0; i < CLOSED_TABS_LIMIT + 5; i += 1) {
      state = closeTabs({ tabs: [tab(`t${i}`)], closed: state.closed }, [`t${i}`]);
    }
    expect(state.closed).toHaveLength(CLOSED_TABS_LIMIT);
    expect(state.closed.at(-1)[0].repositoryId).toBe(`t${CLOSED_TABS_LIMIT + 4}`);
  });
});

describe('reopenClosedTabs', () => {
  it('reopens the last tab closed where it was', () => {
    let state = { tabs: [tab('a'), tab('b'), tab('c')], closed: [] };
    state = closeTabs(state, ['a']);
    state = closeTabs(state, ['c']);
    const { state: next, reopened } = reopenClosedTabs(state);
    expect(reopened).toEqual([tab('c')]);
    expect(next.tabs).toEqual([tab('b'), tab('c')]);
    expect(reopenClosedTabs(next).state.tabs).toEqual([tab('a'), tab('b'), tab('c')]);
  });

  it('brings back tabs closed together, each in its place', () => {
    const closed = closeTabs({ tabs: [tab('a'), tab('b'), tab('c'), tab('d')], closed: [] }, [
      'a',
      'c',
      'd',
    ]);
    const { state, reopened } = reopenClosedTabs(closed);
    expect(reopened).toEqual([tab('a'), tab('c'), tab('d')]);
    expect(state.tabs).toEqual([tab('a'), tab('b'), tab('c'), tab('d')]);
    expect(state.closed).toEqual([]);
  });

  it('puts a tab at the end when the tabs before it are gone', () => {
    const state = { tabs: [tab('a')], closed: [[{ ...tab('z'), index: 5 }]] };
    expect(reopenClosedTabs(state).state.tabs).toEqual([tab('a'), tab('z')]);
  });

  it('skips tabs open again since, and repositories that are gone', () => {
    const state = {
      tabs: [tab('a')],
      closed: [[{ ...tab('b'), index: 1 }], [{ ...tab('a'), index: 0 }], [{ ...tab('gone'), index: 0 }]],
    };
    const { state: next, reopened } = reopenClosedTabs(state, (id) => id !== 'gone');
    expect(reopened).toEqual([tab('b')]);
    expect(next.tabs).toEqual([tab('a'), tab('b')]);
    expect(next.closed).toEqual([]);
  });

  it('reopens nothing when nothing was closed', () => {
    const { state, reopened } = reopenClosedTabs({ tabs: [tab('a')], closed: [] });
    expect(reopened).toEqual([]);
    expect(state.tabs).toEqual([tab('a')]);
  });
});

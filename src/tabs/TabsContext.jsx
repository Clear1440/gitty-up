import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { StorageHelper } from '../utils/StorageHelper.js';
import {
  closeTabs,
  keepOnlyTab,
  moveTab,
  openTab,
  rememberTab,
  removeTab,
  reopenClosedTabs,
} from './tabsModel.js';

const STORAGE_KEY = 'gitty-up.tabs';
const CLOSED_STORAGE_KEY = 'gitty-up.closed-tabs';

const TabsContext = createContext(null);

export function TabsProvider({ children }) {
  // Open and closed tabs change together, so closing one and remembering it is one step.
  const [state, setState] = useState(() => ({
    tabs: StorageHelper.read(STORAGE_KEY, []),
    closed: StorageHelper.read(CLOSED_STORAGE_KEY, []).filter(Array.isArray),
  }));
  const { tabs, closed } = state;

  useEffect(() => {
    StorageHelper.write(STORAGE_KEY, tabs);
  }, [tabs]);

  useEffect(() => {
    StorageHelper.write(CLOSED_STORAGE_KEY, closed);
  }, [closed]);

  // Stable across renders, so effects can depend on these safely.
  const actions = useMemo(() => {
    const updateTabs = (update) =>
      setState((current) => {
        const next = update(current.tabs);
        return next === current.tabs ? current : { ...current, tabs: next };
      });
    return {
      rememberTab: (repositoryId, path) =>
        updateTabs((current) => rememberTab(current, repositoryId, path)),
      openTab: (repositoryId, path) => updateTabs((current) => openTab(current, repositoryId, path)),
      moveTab: (repositoryId, targetId, after) =>
        updateTabs((current) => moveTab(current, repositoryId, targetId, after)),
      /**
       * Closes a tab. One the user closes can be reopened with Ctrl+Shift+T; one closed
       * because its repository went away is just dropped.
       */
      closeTab: (repositoryId, { reopenable = false } = {}) =>
        reopenable
          ? setState((current) => closeTabs(current, [repositoryId]))
          : updateTabs((current) => removeTab(current, repositoryId)),
      /** Closes every tab but one, all of them reopenable together. */
      closeOtherTabs: (repositoryId) =>
        setState((current) => {
          const kept = keepOnlyTab(current.tabs, repositoryId);
          const closing = current.tabs.filter((tab) => !kept.includes(tab));
          return closeTabs(current, closing.map((tab) => tab.repositoryId));
        }),
      /** Brings back the last tabs closed: see reopenClosedTabs. */
      reopenClosedTabs: (canReopen) =>
        setState((current) => reopenClosedTabs(current, canReopen).state),
    };
  }, []);

  const value = useMemo(() => ({ tabs, closedTabs: closed, ...actions }), [tabs, closed, actions]);

  return <TabsContext value={value}>{children}</TabsContext>;
}

export function useTabs() {
  return useContext(TabsContext);
}

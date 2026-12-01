import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { StorageHelper } from '../utils/StorageHelper.js';
import { keepOnlyTab, moveTab, openTab, removeTab, rememberTab } from './tabsModel.js';

const STORAGE_KEY = 'gitty-up.tabs';

const TabsContext = createContext(null);

export function TabsProvider({ children }) {
  const [tabs, setTabs] = useState(() => StorageHelper.read(STORAGE_KEY, []));

  useEffect(() => {
    StorageHelper.write(STORAGE_KEY, tabs);
  }, [tabs]);

  // Stable across renders, so effects can depend on these safely.
  const actions = useMemo(
    () => ({
      rememberTab: (repositoryId, path) =>
        setTabs((current) => rememberTab(current, repositoryId, path)),
      openTab: (repositoryId, path) => setTabs((current) => openTab(current, repositoryId, path)),
      moveTab: (repositoryId, targetId, after) =>
        setTabs((current) => moveTab(current, repositoryId, targetId, after)),
      closeTab: (repositoryId) => setTabs((current) => removeTab(current, repositoryId)),
      closeOtherTabs: (repositoryId) => setTabs((current) => keepOnlyTab(current, repositoryId)),
    }),
    [],
  );

  const value = useMemo(() => ({ tabs, ...actions }), [tabs, actions]);

  return <TabsContext value={value}>{children}</TabsContext>;
}

export function useTabs() {
  return useContext(TabsContext);
}

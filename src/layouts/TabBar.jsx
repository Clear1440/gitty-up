import { ClusterOutlined, HomeFilled, SettingFilled, SettingOutlined } from '@ant-design/icons';
import { Button, Dropdown, Tabs } from 'antd';
import clsx from 'clsx';
import { cloneElement, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Logo } from '../components/Logo.jsx';
import { Tooltip } from '../components/Tooltip.jsx';
import { paths } from '../paths.js';
import { useRepositories, useRepositoryGroups } from '../queries/repositories.js';
import { useTabs } from '../tabs/TabsContext.jsx';
import { findNeighbourTab, reopenClosedTabs as reopenClosedTabsOf } from '../tabs/tabsModel.js';
import { KeyboardHelper } from '../utils/KeyboardHelper.js';
import { MonoIdHelper } from '../utils/MonoIdHelper.js';
import styles from './TabBar.module.css';
import { UpdateButton } from './UpdateButton.jsx';

const HOME_TAB = 'home';
/** Shown only while the settings page is open, and never saved with the other tabs. */
const SETTINGS_TAB = 'settings';
const FIXED_TABS = new Set([HOME_TAB, SETTINGS_TAB]);

/** What the desktop app sends for Ctrl+W (Cmd+W), which it keeps from closing the window. */
const CLOSE_TAB_EVENT = 'gitty-up:close-tab';

/** A private type, so a dragged tab cannot drop as text into a field. */
const DRAG_TYPE = 'application/x-gitty-up-tab';

const HOME_ITEM = {
  key: HOME_TAB,
  label: 'Repositories',
  icon: <HomeFilled />,
  closable: false,
};

const SETTINGS_ITEM = {
  key: SETTINGS_TAB,
  label: 'Settings',
  icon: <SettingFilled />,
};

/**
 * Drag state for reordering. Home and settings are left out on purpose: they can
 * neither be dragged nor dropped on, so home always stays first.
 */
function useTabDrag(onMove) {
  const [dragged, setDragged] = useState(null);
  const [drop, setDrop] = useState(null);

  const finish = () => {
    setDragged(null);
    setDrop(null);
  };

  const wrapTab = (node) => {
    const repositoryId = node.key;
    if (FIXED_TABS.has(repositoryId)) return node;

    const isDropTarget = drop?.targetId === repositoryId;
    return cloneElement(node, {
      draggable: true,
      className: clsx(
        node.props.className,
        repositoryId === dragged && styles.dragging,
        isDropTarget && (drop.after ? styles.dropAfter : styles.dropBefore),
      ),
      onDragStart: (event) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(DRAG_TYPE, repositoryId);
        setDragged(repositoryId);
      },
      onDragOver: (event) => {
        if (!dragged) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (repositoryId === dragged) {
          setDrop(null);
          return;
        }
        const { left, width } = event.currentTarget.getBoundingClientRect();
        const after = event.clientX > left + width / 2;
        if (!isDropTarget || drop.after !== after) setDrop({ targetId: repositoryId, after });
      },
      onDragLeave: (event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setDrop(null);
      },
      onDrop: (event) => {
        event.preventDefault();
        if (drop) onMove(dragged, drop.targetId, drop.after);
        finish();
      },
      onDragEnd: finish,
    });
  };

  return wrapTab;
}

export function TabBar({ activeRepositoryId, isSettings = false }) {
  const navigate = useNavigate();
  const { tabs, closedTabs, closeTab, closeOtherTabs, moveTab, reopenClosedTabs } = useTabs();
  const { data: repositories } = useRepositories();
  const { data: groups } = useRepositoryGroups();
  const wrapTab = useTabDrag(moveTab);
  // The next repository can take a moment to load, and its page only appears once it
  // has. Showing the clicked tab as active straight away makes the click feel instant.
  const [switching, setSwitching] = useState(null);
  const activeKey = isSettings ? SETTINGS_TAB : (activeRepositoryId ?? HOME_TAB);
  if (switching && switching.from !== activeKey) setSwitching(null);

  const nameOf = (repositoryId) => {
    if (MonoIdHelper.isMonoId(repositoryId)) {
      const groupId = MonoIdHelper.toGroupId(repositoryId);
      return groups?.find((group) => group.id === groupId)?.name;
    }
    return repositories?.find((repository) => repository.id === repositoryId)?.name;
  };

  // A tab can outlive its repository if it was unlinked in another window.
  const openTabs = repositories && groups ? tabs.filter((tab) => nameOf(tab.repositoryId)) : tabs;

  const items = [
    HOME_ITEM,
    ...openTabs.map((tab) => ({
      key: tab.repositoryId,
      label: nameOf(tab.repositoryId) ?? '…',
      icon: MonoIdHelper.isMonoId(tab.repositoryId) ? <ClusterOutlined /> : undefined,
    })),
    ...(isSettings ? [SETTINGS_ITEM] : []),
  ];

  const handleChange = (key) => {
    if (key === SETTINGS_TAB) {
      navigate(paths.settings());
      return;
    }
    const tab = tabs.find(({ repositoryId }) => repositoryId === key);
    setSwitching({ from: activeKey, to: key });
    navigate(tab ? tab.path : paths.home());
  };

  const handleClose = (repositoryId) => {
    if (repositoryId === SETTINGS_TAB) {
      navigate(paths.home());
      return;
    }
    if (repositoryId === activeRepositoryId) {
      const neighbour = findNeighbourTab(openTabs, repositoryId);
      navigate(neighbour ? neighbour.path : paths.home());
    }
    closeTab(repositoryId, { reopenable: true });
  };

  // Until the lists load, a tab can't be checked against them, so it is given the benefit.
  const canReopen = (repositoryId) => !repositories || !groups || Boolean(nameOf(repositoryId));
  const canReopenAny = reopenClosedTabsOf({ tabs, closed: closedTabs }, canReopen).reopened.length > 0;

  /**
   * Brings back the last tabs closed, as Ctrl+Shift+T does in a browser. A single tab
   * opens as well; several closed together come back behind the one being shown.
   */
  const handleReopen = () => {
    const { reopened } = reopenClosedTabsOf({ tabs, closed: closedTabs }, canReopen);
    if (reopened.length === 0) return;
    reopenClosedTabs(canReopen);
    if (reopened.length === 1) {
      setSwitching({ from: activeKey, to: reopened[0].repositoryId });
      navigate(reopened[0].path);
    }
  };

  /**
   * Closes every tab but the one with `key`. Home always stays. If the open tab is among
   * those closed, the kept one opens in its place, as in a browser.
   */
  const handleCloseOthers = (key) => {
    if (activeKey !== key && activeKey !== HOME_TAB) handleChange(key);
    closeOtherTabs(key);
  };

  /** What right-clicking a tab offers. */
  const contextMenuItems = (key) => {
    const others = items.filter((item) => item.key !== key && item.key !== HOME_TAB);
    return [
      { key: 'close', label: 'Close', disabled: key === HOME_TAB },
      {
        key: 'close-others',
        label: key === HOME_TAB ? 'Close all tabs' : 'Close other tabs',
        disabled: others.length === 0,
      },
      { type: 'divider' },
      {
        key: 'reopen',
        label: 'Reopen closed tab',
        extra: 'Ctrl+Shift+T',
        disabled: !canReopenAny,
      },
    ];
  };

  const withContextMenu = (node) => (
    <Dropdown
      key={node.key}
      trigger={['contextMenu']}
      menu={{
        items: contextMenuItems(node.key),
        onClick: ({ key: action }) => {
          if (action === 'close') handleClose(node.key);
          else if (action === 'close-others') handleCloseOthers(node.key);
          else if (action === 'reopen') handleReopen();
        },
      }}
    >
      {node}
    </Dropdown>
  );

  /**
   * Middle-clicking anywhere on a tab closes it, as in a browser: on letting go, and only if
   * the press started on the same tab. Ant Design closes on the press instead, and then
   * moves keyboard focus to the next tab, which lights up as if picked. Its handler, on the
   * tab's label, never sees a middle press, as this one stops it on the way down.
   */
  const middlePressed = useRef(null);
  const withMiddleClickClose = (node) => {
    if (node.key === HOME_TAB) return node;
    return cloneElement(node, {
      onMouseDownCapture: (event) => {
        if (event.button !== 1) return;
        // Stops Windows and Linux starting to autoscroll the page.
        event.preventDefault();
        event.stopPropagation();
        middlePressed.current = node.key;
      },
      onMouseUp: (event) => {
        if (event.button !== 1) return;
        const pressedHere = middlePressed.current === node.key;
        middlePressed.current = null;
        if (pressedHere) handleClose(node.key);
      },
    });
  };

  // Ctrl+W (Cmd+W) closes the open tab, not the app. The home tab stays.
  const closeActiveTab = useEffectEvent(() => {
    if (activeKey !== HOME_TAB) handleClose(activeKey);
  });
  // Ctrl+Shift+T (Cmd+Shift+T) reopens the last tab closed. A browser keeps this one for
  // itself, so it only reaches the page in the desktop app.
  const reopenLastClosed = useEffectEvent(() => handleReopen());
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (document.querySelector('.ant-modal')) return;
      if (KeyboardHelper.isCloseTabShortcut(event)) {
        event.preventDefault();
        closeActiveTab();
      } else if (KeyboardHelper.isReopenTabShortcut(event)) {
        event.preventDefault();
        reopenLastClosed();
      }
    };
    const handleCloseRequest = () => {
      if (!document.querySelector('.ant-modal')) closeActiveTab();
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener(CLOSE_TAB_EVENT, handleCloseRequest);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener(CLOSE_TAB_EVENT, handleCloseRequest);
    };
  }, []);

  return (
    <header className={styles.tabBar}>
      <Tabs
        className={styles.tabs}
        type="editable-card"
        hideAdd
        size="small"
        activeKey={switching?.to ?? activeKey}
        items={items}
        tabBarExtraContent={{
          left: <Logo />,
          right: (
            <div className={styles.actions}>
              <UpdateButton />
              <Tooltip title="Settings" placement="bottomRight">
                <Button
                  type="text"
                  aria-label="Settings"
                  aria-pressed={isSettings}
                  icon={isSettings ? <SettingFilled /> : <SettingOutlined />}
                  onClick={() => navigate(paths.settings())}
                />
              </Tooltip>
            </div>
          ),
        }}
        renderTabBar={(tabBarProps, DefaultTabBar) => (
          <DefaultTabBar {...tabBarProps}>
            {(node) => withContextMenu(wrapTab(withMiddleClickClose(node)))}
          </DefaultTabBar>
        )}
        onChange={handleChange}
        onEdit={(key, action) => {
          if (action === 'remove') handleClose(key);
        }}
      />
    </header>
  );
}

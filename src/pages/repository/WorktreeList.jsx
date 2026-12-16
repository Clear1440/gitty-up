import {
  CheckCircleFilled,
  LockOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { Button, Tag } from 'antd';
import clsx from 'clsx';
import { useNavigate } from 'react-router';
import { MenuRow } from '../../components/MenuRow.jsx';
import { TreeIcon } from '../../components/TreeIcon.jsx';
import { paths } from '../../paths.js';
import { CommitHelper } from './CommitHelper.js';
import { HotswapHelper } from './HotswapHelper.js';
import { useRepositoryContext } from './RepositoryContext.js';
import { useWorktreeActions } from './useWorktreeActions.jsx';
import styles from './WorktreeList.module.css';

function WorktreeIcon({ worktree }) {
  if (worktree.isCurrent) return <CheckCircleFilled className={styles.iconCurrent} />;
  if (worktree.prunable) return <WarningOutlined className={styles.iconWarning} />;
  return <TreeIcon className={styles.icon} />;
}

/** What a double click does, for the tooltip. */
const DOUBLE_CLICK_HINTS = {
  open: 'Double-click to open it in a tab',
  swapIn: 'Double-click to preview it here',
  refresh: 'Previewed here. Double-click to refresh',
  swapOut: 'Double-click to swap back',
};

function describe(worktree, { isSource, isHost, hotswap }) {
  if (isHost) return HotswapHelper.parkedName(hotswap);
  // Taking a branch over leaves its worktree on no branch until it is given back.
  if (isSource && hotswap.source.branch) return hotswap.source.branch;
  if (worktree.branch) return worktree.branch;
  return `detached at ${CommitHelper.shortHash(worktree.head)}`;
}

function WorktreeRow({ worktree, actions }) {
  const navigate = useNavigate();
  const { repository, status } = useRepositoryContext();
  const { hotswap } = status;
  const items = actions.menuItems(worktree);
  const isSource = HotswapHelper.isSource(status, worktree.path);
  const isHost = worktree.isMain && HotswapHelper.isSwapped(status);

  // The same as clicking its branch. One on no branch has nothing to go to.
  const branch = isHost
    ? hotswap.parked.branch
    : isSource
      ? hotswap.source.branch
      : worktree.branch;
  const focus = () => {
    if (!branch) return;
    navigate(paths.focusBranch(repository.id, branch), { state: { focusBranch: Date.now() } });
  };

  return (
    <MenuRow
      items={items}
      className={clsx(styles.row, worktree.isCurrent && styles.current)}
      menuLabel={`Actions for worktree ${worktree.name}`}
      menuClassName={styles.menu}
    >
      <button
        type="button"
        className={styles.button}
        title={[
          worktree.path,
          worktree.lockReason && `Locked: ${worktree.lockReason}`,
          worktree.prunable && 'Its folder is gone. Prune to clear it away.',
          DOUBLE_CLICK_HINTS[HotswapHelper.worktreeAction(status, worktree)],
        ]
          .filter(Boolean)
          .join('\n')}
        onClick={focus}
        onDoubleClick={() => actions.activate(worktree)}
      >
        <WorktreeIcon worktree={worktree} />
        <span className={styles.text}>
          <span className={styles.name}>{worktree.name}</span>
          <span className={styles.meta}>{describe(worktree, { isSource, isHost, hotswap })}</span>
        </span>
        {isSource && (
          <Tag color="processing" className={styles.tag}>
            {hotswap.mode === 'preview' ? 'previewing' : 'swapped'}
          </Tag>
        )}
        {isHost && (
          <Tag color="gold" className={styles.tag}>
            parked
          </Tag>
        )}
        {worktree.isMain && <Tag className={styles.tag}>main</Tag>}
        {worktree.locked && <LockOutlined className={styles.icon} aria-label="Locked" />}
        {worktree.prunable && (
          <Tag color="warning" className={styles.tag}>
            missing
          </Tag>
        )}
      </button>
    </MenuRow>
  );
}

/** The repository's working trees: where else its branches are checked out. */
export function WorktreeList({ worktrees }) {
  const actions = useWorktreeActions();
  const missing = worktrees.filter((worktree) => worktree.prunable).length;

  return (
    <>
      <ul className={styles.list}>
        {worktrees.map((worktree) => (
          <WorktreeRow key={worktree.path} worktree={worktree} actions={actions} />
        ))}
      </ul>
      {worktrees.length === 1 && (
        <p className={styles.hint}>
          Work on another branch in its own folder, without switching here.
        </p>
      )}
      <div className={styles.footer}>
        <Button size="small" type="text" onClick={() => actions.createWorktree()}>
          New worktree…
        </Button>
        {missing > 0 && (
          <Button size="small" type="text" disabled={actions.blocked} onClick={actions.prune}>
            Prune {missing} missing
          </Button>
        )}
      </div>
    </>
  );
}

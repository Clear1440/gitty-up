import { Alert, Button, Space } from 'antd';
import { HotswapHelper } from './HotswapHelper.js';
import { useRepositoryContext } from './RepositoryContext.js';
import { useHotswap } from './useHotswap.js';
import { useWorktreeActions } from './useWorktreeActions.jsx';

/** In the swapped in worktree's own tab, says where else its code is. */
function SourceBanner({ hotswap }) {
  const { open } = useWorktreeActions();
  const isPreview = hotswap.mode === 'preview';
  return (
    <Alert
      banner
      type="info"
      title={
        isPreview
          ? 'The main working tree is previewing this worktree. Changes made here show there once it is refreshed.'
          : `${hotswap.source.branch} is checked out in the main working tree, and comes back here when it swaps back.`
      }
      action={
        <Button size="small" onClick={() => open(hotswap.hostPath)}>
          Open main tab
        </Button>
      }
    />
  );
}

/** In the main working tree's tab, says what is swapped in, and offers the way back. */
function HostBanner({ hotswap }) {
  const { refresh, swapOut, blocked } = useHotswap();
  const { source, mode, interrupted } = hotswap;
  const parked = HotswapHelper.describeParked(hotswap);
  const isPreview = mode === 'preview';

  let title = isPreview
    ? `Previewing ${HotswapHelper.describeSource(hotswap)}. ${parked} ${hotswap.parked.changedCount > 0 ? 'are' : 'is'} parked.`
    : `${source.branch} is taken over from ${HotswapHelper.describeSource(hotswap)}. ${parked} ${hotswap.parked.changedCount > 0 ? 'are' : 'is'} parked.`;
  if (interrupted) {
    title = `Hotswapping ${source.worktreeName} was interrupted. Swap back to restore ${parked}.`;
  }

  return (
    <Alert
      banner
      type={interrupted ? 'warning' : 'info'}
      title={title}
      action={
        <Space>
          {isPreview && !interrupted && (
            <Button size="small" disabled={blocked} onClick={() => refresh()}>
              Refresh
            </Button>
          )}
          <Button size="small" type="primary" disabled={blocked} onClick={() => swapOut()}>
            Swap back
          </Button>
        </Space>
      }
    />
  );
}

/** Appears while a worktree is hotswapped, in the tabs of both working trees. */
export function HotswapBanner() {
  const { status } = useRepositoryContext();
  const { hotswap } = status;
  if (!hotswap?.active) return null;
  if (hotswap.isHost) return <HostBanner hotswap={hotswap} />;
  return hotswap.isSource ? <SourceBanner hotswap={hotswap} /> : null;
}

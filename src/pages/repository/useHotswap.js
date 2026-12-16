import { App } from 'antd';
import { useConfirmDanger } from '../../components/useConfirmDanger.js';
import { HotswapHelper } from './HotswapHelper.js';
import { useRepositoryContext } from './RepositoryContext.js';
import { StatusHelper } from './StatusHelper.js';

/** Edits were made here since the hotswap, so the server asks what to do with them. */
const EDITS = 'HOTSWAP_EDITS';
/** There are a lot of untracked files to copy. */
const TOO_LARGE = 'HOTSWAP_TOO_LARGE';

/**
 * Swapping a worktree into the main working tree, refreshing it and swapping back, with
 * the questions each can raise. The server decides when to ask, as only it can tell edits
 * made here from changes that came along with the worktree.
 */
export function useHotswap() {
  const { status, attempt, openDialog, isBusy } = useRepositoryContext();
  const { modal, notification } = App.useApp();
  const confirmDanger = useConfirmDanger();

  const askAboutSize = (error, onOk) =>
    modal.confirm({ title: 'Copy that many files?', content: error.message, okText: 'Copy anyway', onOk });

  const swapIn = async (path, { name, mode = 'preview', allowLargeUntracked }) => {
    const { error } = await attempt(
      'hotswapIn',
      { path, name, mode, allowLargeUntracked },
      { handledCodes: [TOO_LARGE] },
    );
    if (error?.code === TOO_LARGE) {
      askAboutSize(error, () => swapIn(path, { name, mode, allowLargeUntracked: true }));
    }
  };

  const refresh = async ({ force, allowLargeUntracked } = {}) => {
    const name = status.hotswap.source.worktreeName;
    const { error } = await attempt(
      'hotswapRefresh',
      { name, force, allowLargeUntracked },
      { handledCodes: [EDITS, TOO_LARGE] },
    );
    if (error?.code === EDITS) {
      confirmDanger({
        title: 'Discard what was done in this preview?',
        content: error.message,
        okText: 'Discard and refresh',
        onOk: () => refresh({ force: true, allowLargeUntracked }),
      });
    } else if (error?.code === TOO_LARGE) {
      askAboutSize(error, () => refresh({ force, allowLargeUntracked: true }));
    }
  };

  /** Resolves true once swapped back. `onChanges` is 'carry' or 'discard', if already chosen. */
  const swapOut = async (onChanges) => {
    const { ok, error, result } = await attempt(
      'hotswapOut',
      { onChanges },
      { handledCodes: onChanges ? [] : [EDITS] },
    );
    if (error?.code === EDITS && !onChanges) openDialog('swapBack', { edits: error.details });
    if (result?.detachedReason) {
      notification.warning({
        title: 'Your work is back, but on no branch',
        description: `${result.detachedReason}, so it was restored on commit ${result.restoredCommit.slice(0, 7)}, where you left it.`,
        duration: 0,
      });
    }
    return ok;
  };

  return {
    swapIn,
    refresh,
    swapOut,
    isSwapped: HotswapHelper.isSwapped(status),
    blocked: StatusHelper.isBlocked(status, isBusy),
  };
}

/**
 * Menu items for a worktree swapped in, or one that could be. `path` and `name` are the
 * worktree's, and `hasBranch` is whether it has one to take over.
 */
export function hotswapItems(hotswapActions, status, { path, name, hasBranch }) {
  const { swapIn, refresh, swapOut, blocked } = hotswapActions;
  if (!status.hotswap?.canHost) return [];

  const isSource = HotswapHelper.isSource(status, path);
  if (HotswapHelper.isSwapped(status) && status.hotswap.interrupted) {
    return isSource ? [swapBackItem(status, { swapOut, blocked })] : [];
  }
  const isPreview = isSource && status.hotswap.mode === 'preview';
  const takeover = {
    key: 'hotswap-takeover',
    label: 'Take over its branch here',
    title: hasBranch
      ? 'Checks its branch out in this folder, to commit and push from here'
      : 'It has no branch checked out',
    disabled: blocked || !hasBranch,
    onClick: () => swapIn(path, { name, mode: 'takeover' }),
  };
  if (!isSource) {
    return [
      {
        key: 'hotswap-preview',
        label: 'Preview here (hotswap)',
        title: 'Runs its code in this folder, with your own work parked until you swap back',
        disabled: blocked,
        onClick: () => swapIn(path, { name }),
      },
      takeover,
    ];
  }
  return [
    ...(isPreview
      ? [
          {
            key: 'hotswap-refresh',
            label: 'Refresh preview',
            disabled: blocked,
            onClick: () => refresh(),
          },
          takeover,
        ]
      : []),
    swapBackItem(status, { swapOut, blocked }),
  ];
}

export function swapBackItem(status, { swapOut, blocked }) {
  return {
    key: 'hotswap-out',
    label: `Swap back to ${HotswapHelper.parkedName(status.hotswap)}`,
    disabled: blocked,
    onClick: () => swapOut(),
  };
}

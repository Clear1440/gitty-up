import { App } from 'antd';
import { useConfirmDanger } from '../../components/useConfirmDanger.js';
import { HotswapHelper } from './HotswapHelper.js';
import { useRepositoryContext } from './RepositoryContext.js';
import { StatusHelper } from './StatusHelper.js';

/** Edits were made here since the hotswap, so the server asks what to do with them. */
const EDITS = 'HOTSWAP_EDITS';
/** There are a lot of untracked files to copy. */
const TOO_LARGE = 'HOTSWAP_TOO_LARGE';
/** The worktree's .env files differ from those here, so someone has to say whose to use. */
const ENV = 'HOTSWAP_ENV';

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

  const askAboutEnv = (error, { name, okText, onChoose }) =>
    openDialog('hotswapEnv', { name, files: error.details.files, okText, onChoose });

  /**
   * `answers` are those given so far, `allowLargeUntracked` and `envChoice`. Resolves true
   * once swapped in, or asking something else.
   */
  const swapIn = async (path, { name, mode = 'preview', ...answers }) => {
    const { ok, error } = await attempt(
      'hotswapIn',
      { path, name, mode, ...answers },
      { handledCodes: [TOO_LARGE, ENV] },
    );
    const goOn = (answer) => swapIn(path, { name, mode, ...answers, ...answer });
    if (error?.code === TOO_LARGE) {
      askAboutSize(error, () => goOn({ allowLargeUntracked: true }));
      return true;
    }
    if (error?.code === ENV) {
      askAboutEnv(error, {
        name,
        okText: mode === 'takeover' ? 'Take over' : 'Preview',
        onChoose: (envChoice) => goOn({ envChoice }),
      });
      return true;
    }
    return ok;
  };

  /** Like swapIn, with `force` as one more answer, to discard edits. */
  const refresh = async (answers = {}) => {
    const name = status.hotswap.source.worktreeName;
    const { ok, error } = await attempt(
      'hotswapRefresh',
      { name, ...answers },
      { handledCodes: [EDITS, TOO_LARGE, ENV] },
    );
    const goOn = (answer) => refresh({ ...answers, ...answer });
    if (error?.code === EDITS) {
      confirmDanger({
        title: 'Discard what was done in this preview?',
        content: error.message,
        okText: 'Discard and refresh',
        onOk: () => goOn({ force: true }),
      });
    } else if (error?.code === TOO_LARGE) {
      askAboutSize(error, () => goOn({ allowLargeUntracked: true }));
    } else if (error?.code === ENV) {
      askAboutEnv(error, {
        name,
        okText: 'Refresh',
        onChoose: (envChoice) => goOn({ envChoice }),
      });
    } else {
      return ok;
    }
    return true;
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

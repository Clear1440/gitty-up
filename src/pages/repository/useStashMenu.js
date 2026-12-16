import { App } from 'antd';
import { useConfirmDanger } from '../../components/useConfirmDanger.js';
import { TextHelper } from '../../utils/TextHelper.js';
import { useRepositoryContext } from './RepositoryContext.js';
import { StashHelper } from './StashHelper.js';
import { StatusHelper } from './StatusHelper.js';
import { usePatchActions } from './usePatchActions.js';
import { useRestoreStash } from './useRestoreStash.js';

const namesOf = (repositories) => TextHelper.joinWithAnd(repositories.map(({ name }) => name));

/** Asks, then deletes a stash, or only its part in `repositoryIds`. */
function useDeleteStash() {
  const { run } = useRepositoryContext();
  const confirmDanger = useConfirmDanger();

  return (stash, { repositoryIds } = {}) => {
    const repositories = StashHelper.repositoriesIn(stash, repositoryIds);
    const rest = StashHelper.describeRest(stash, repositoryIds);
    const names = namesOf(repositories);
    const what = rest
      ? `The part of "${stash.message}" in ${names} will be deleted. ${rest}`
      : `"${stash.message}" will be deleted${names && ` in ${names}`}.`;
    confirmDanger({
      title: rest ? `Delete this stash in ${names}?` : 'Delete this stash?',
      content: `${what} Deleting cannot be undone.`,
      okText: 'Delete',
      onOk: () =>
        run('stashDrop', {
          ref: stash.ref,
          repositoryIds,
          repositoryCount: repositories.length,
        }),
    });
  };
}

/** Asks, then splits a mono repo's stash into an ordinary one in each of its repositories. */
function useUngroupStash() {
  const { run } = useRepositoryContext();
  const { modal } = App.useApp();

  return (stash) =>
    modal.confirm({
      title: 'Ungroup this stash?',
      content: `"${stash.message}" becomes an ordinary stash in each of ${namesOf(stash.repositories)}. Nothing is deleted, but it shows only in their own tabs from then on, and can't be put back together.`,
      okText: 'Ungroup',
      onOk: () => run('ungroupStash', { ref: stash.ref }),
    });
}

/**
 * What can be done with a stash, as menu items. The sidebar, the history tree and
 * the stash's own pane all offer the same menu. `extraItems` go first, such as "Preview".
 */
export function useStashMenu(stash, { extraItems = [] } = {}) {
  const { repository, status, isBusy } = useRepositoryContext();
  const { savePatch } = usePatchActions();
  const restore = useRestoreStash();
  const deleteStash = useDeleteStash();
  const ungroup = useUngroupStash();
  const blocked = StatusHelper.isBlocked(status, isBusy);

  return [
    ...extraItems,
    {
      key: 'apply',
      label: 'Apply and keep stash',
      disabled: blocked,
      onClick: () => restore('stashApply', stash),
    },
    {
      key: 'pop',
      label: 'Pop (apply and remove)',
      disabled: blocked,
      onClick: () => restore('stashPop', stash),
    },
    // A patch is of one repository's files, so a mono repo has none. Only its stashes are
    // made of one in each repository, to ungroup.
    repository.isMono
      ? { key: 'ungroup', label: 'Ungroup…', disabled: isBusy, onClick: () => ungroup(stash) }
      : {
          key: 'patch',
          label: 'Save as patch…',
          onClick: () => savePatch({ source: 'stash', ref: stash.ref }),
        },
    { type: 'divider' },
    {
      key: 'delete',
      label: 'Delete…',
      danger: true,
      disabled: isBusy,
      onClick: () => deleteStash(stash),
    },
  ];
}

/** Returns a function giving the menu for one repository's part of a mono repo's stash. */
export function useStashPartMenu(stash) {
  const { status, isBusy } = useRepositoryContext();
  const restore = useRestoreStash();
  const deleteStash = useDeleteStash();
  const blocked = StatusHelper.isBlocked(status, isBusy);

  return ({ id, name }) => {
    const part = { repositoryIds: [id] };
    return [
      {
        key: 'apply',
        label: `Apply only in ${name}`,
        disabled: blocked,
        onClick: () => restore('stashApply', stash, part),
      },
      {
        key: 'pop',
        label: `Pop only in ${name}`,
        disabled: blocked,
        onClick: () => restore('stashPop', stash, part),
      },
      { type: 'divider' },
      {
        key: 'delete',
        label: `Delete only in ${name}…`,
        danger: true,
        disabled: isBusy,
        onClick: () => deleteStash(stash, part),
      },
    ];
  };
}

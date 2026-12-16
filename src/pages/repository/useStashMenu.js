import { useConfirmDanger } from '../../components/useConfirmDanger.js';
import { useStashes } from '../../queries/git.js';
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
    const isPart = repositories.length < (stash.repositories?.length ?? 0);
    const what = isPart
      ? `The part of "${stash.message}" in ${namesOf(repositories)} will be deleted. The rest stays.`
      : `"${stash.message}" will be deleted${stash.isGroup ? ` in ${namesOf(repositories)}` : ''}.`;
    confirmDanger({
      title: isPart ? `Delete this stash in ${namesOf(repositories)}?` : 'Delete this stash?',
      content: `${what} This cannot be undone.`,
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

/**
 * What can be done with a stash, as menu items. The sidebar, the history tree and
 * the stash's own pane all offer the same menu. `extraItems` go first, such as "Preview".
 */
export function useStashMenu(stash, { extraItems = [] } = {}) {
  const { repository, status, run, openDialog, isBusy } = useRepositoryContext();
  const { data: stashes = [] } = useStashes(repository.id);
  const { savePatch } = usePatchActions();
  const restore = useRestoreStash();
  const deleteStash = useDeleteStash();
  const blocked = StatusHelper.isBlocked(status, isBusy);
  const canGroup = StashHelper.groupableWith(stash, stashes).length > 0;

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
    // A patch is of one repository's files, so a mono repo has none.
    ...(repository.isMono
      ? []
      : [
          {
            key: 'patch',
            label: 'Save as patch…',
            onClick: () => savePatch({ source: 'stash', ref: stash.ref }),
          },
        ]),
    ...(canGroup
      ? [
          {
            key: 'group',
            label: 'Group with other stashes…',
            disabled: isBusy,
            onClick: () => openDialog('groupStashes', { stash }),
          },
        ]
      : []),
    ...(stash.isGroup
      ? [
          {
            key: 'ungroup',
            label: 'Ungroup',
            title: 'Lists each repository’s stash on its own again. Nothing is deleted.',
            disabled: isBusy,
            onClick: () => run('ungroupStash', { ref: stash.ref }),
          },
        ]
      : []),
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

/** Returns a function giving the menu for one repository's part of a grouped stash. */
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

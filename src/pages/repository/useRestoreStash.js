import { useRepositoryContext } from './RepositoryContext.js';
import { StashHelper } from './StashHelper.js';

/**
 * Returns `restore(action, stash, { repositoryIds })`, where `action` is "stashApply" or
 * "stashPop". In a mono repo, a stash with a repository that has since moved to another
 * branch asks first, as its changes would land there. `repositoryIds` restores only part
 * of a stash across repositories.
 */
export function useRestoreStash() {
  const { run, openDialog } = useRepositoryContext();

  return (action, stash, { repositoryIds } = {}) => {
    const repositories = StashHelper.repositoriesIn(stash, repositoryIds);
    if (StashHelper.elsewhere(repositories).length > 0) {
      openDialog('monoStashAction', { action, stash, repositoryIds });
      return;
    }
    run(action, { ref: stash.ref, repositoryIds, repositoryCount: repositories.length });
  };
}

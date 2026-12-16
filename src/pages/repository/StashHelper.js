/**
 * Questions about stashes. A mono repo lists only those made across several of its
 * repositories, each with `repositories`: the ones it is in, and the branch every one of
 * them is on now. A stash in a repository's own tab has none.
 */
export class StashHelper {
  /** The repositories a stash is in, or just those of them in `repositoryIds`. */
  static repositoriesIn(stash, repositoryIds) {
    const repositories = stash.repositories ?? [];
    if (!repositoryIds) return repositories;
    return repositories.filter(({ id }) => repositoryIds.includes(id));
  }

  /** Those of `repositories` on another branch than the mono repo, so restoring has to ask. */
  static elsewhere(repositories = []) {
    return repositories.filter(({ onDifferentBranch }) => onDifferentBranch);
  }

  /** Which repositories of a mono repo a stash of every change, or of just `paths`, is made in. */
  static repositoriesToStash(mono, paths) {
    if (!paths) return mono.members.filter(({ changes }) => changes > 0);
    return mono.members.filter(({ prefix }) =>
      paths.some((filePath) => filePath.startsWith(`${prefix}/`)),
    );
  }

  /**
   * What becomes of a stash once its part in `repositoryIds` is gone, or null if that is
   * all of it. What is left in a single repository is listed in that one's own tab.
   */
  static describeRest(stash, repositoryIds) {
    const rest = (stash.repositories ?? []).filter(({ id }) => !repositoryIds?.includes(id));
    if (!repositoryIds || rest.length === 0) return null;
    if (rest.length > 1) return 'The rest stays in the stash.';
    return `The part in ${rest[0].name} is kept, and shows in ${rest[0].name}'s own tab.`;
  }
}

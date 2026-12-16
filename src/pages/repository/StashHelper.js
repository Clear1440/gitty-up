/**
 * Questions about stashes. In a mono repo each has `repositories`: those it is in, every
 * one with the branch it is on now. A stash in a repository's own tab has none.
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

  /** The stashes that `stash` could be grouped with: single ones, in other repositories. */
  static groupableWith(stash, stashes) {
    if (stash.isGroup !== false) return [];
    return stashes.filter(
      (other) => other.isGroup === false && other.repositories[0].id !== stash.repositories[0].id,
    );
  }
}

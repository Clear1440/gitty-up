import { StashSelection } from '../../../paths.js';

/**
 * Puts each stash in the history, just above the commit it was made on, so the tree
 * draws it as a short branch off that commit. Stashes are newest first, and so are
 * the ones sharing a commit here. A stash whose commit isn't loaded is left out, as
 * the tree would have nothing to join it to.
 *
 * A mono repo's grouped stash was made on a commit in each of its repositories. It joins
 * only the newest of those loaded, as lines to the rest could run most of the way down.
 *
 * A stash entry stands in for a commit, with `stash` holding the stash itself.
 */
export function interleaveStashes(commits, stashes) {
  if (stashes.length === 0) return commits;

  const places = new Map(commits.map(({ hash }, index) => [hash, index]));
  const byBase = new Map();
  for (const stash of stashes) {
    // Any other stash's parents after the first are its index and untracked files.
    const bases = stash.isGroup ? stash.parents : (stash.parents ?? []).slice(0, 1);
    const [base] = bases
      .filter((hash) => places.has(hash))
      .sort((a, b) => places.get(a) - places.get(b));
    if (!stash.hash || !base) continue;
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push({
      hash: StashSelection.toValue(stash.hash),
      parents: [base],
      refs: [],
      subject: stash.message,
      stash,
    });
  }

  return commits.flatMap((commit) => [...(byBase.get(commit.hash) ?? []), commit]);
}

/** What is left to do once nothing conflicts. Conflicts from a stash leave nothing. */
const NEXT_STEPS = {
  merge: 'The merge is ready to commit.',
  'cherry-pick': 'The cherry-pick is ready to commit.',
  revert: 'The revert is ready to commit.',
  rebase: 'The rebase is ready to continue.',
};

/**
 * What to say when `name`, run with `input`, resolved the last of the conflicts, or null
 * when it didn't. Staging a conflicted file resolves it as well. `statusBefore` is the
 * status from before it ran.
 */
export function describeAllResolved(name, input, statusBefore) {
  const conflicted = statusBefore?.conflicted ?? [];
  if (conflicted.length === 0) return null;

  let resolved;
  if (name === 'resolveConflict') resolved = [input.path];
  else if (name === 'stage') resolved = input?.paths ?? conflicted.map((file) => file.path);
  else return null;

  if (conflicted.some((file) => !resolved.includes(file.path))) return null;
  return ['All conflicts resolved.', NEXT_STEPS[statusBefore.operation]].filter(Boolean).join(' ');
}

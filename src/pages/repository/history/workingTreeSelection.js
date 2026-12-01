const toSelection = (file, staged, index) => ({
  file: { path: file.path, staged, untracked: file.status === 'untracked' },
  index,
});

/**
 * The file to show among the uncommitted changes, as `{ file, index }`, where `index` is
 * where it sits in its list. `choice` is the one picked, as `{ path, staged }`, with the
 * `index` it was at the last time it was shown.
 *
 * It stays on the chosen file while that is in its list. Once it leaves, by having its
 * last lines staged, unstaged or discarded, the file that came after it takes its place,
 * so a list can be worked through one file at a time. Only when that list is empty does
 * it follow the file to the other list, and failing that, show whichever file comes first.
 */
export function findSelectedFile({ staged, unstaged, conflicted }, choice) {
  const areas = [
    { files: [...conflicted, ...unstaged], isStaged: false },
    { files: staged, isStaged: true },
  ];
  if (choice?.staged) areas.reverse();
  const [own, other] = areas;

  const index = own.files.findIndex(({ path }) => path === choice?.path);
  if (index !== -1) return toSelection(own.files[index], own.isStaged, index);

  if (Number.isInteger(choice?.index) && own.files.length > 0) {
    const next = Math.min(choice.index, own.files.length - 1);
    return toSelection(own.files[next], own.isStaged, next);
  }

  const moved = other.files.findIndex(({ path }) => path === choice?.path);
  if (moved !== -1) return toSelection(other.files[moved], other.isStaged, moved);

  for (const { files, isStaged } of areas) {
    if (files.length > 0) return toSelection(files[0], isStaged, 0);
  }
  return null;
}

/** What a file's change is called once staged, where that differs from its name before. */
const STAGED_AS = { untracked: 'added', conflicted: 'modified' };
/** What a file's change is called once unstaged. Git no longer knows a new path by then. */
const UNSTAGED_AS = { added: 'untracked', copied: 'untracked', renamed: 'untracked' };

/** Orders files as git's status lists them: by repository, new files last, then by path. */
function compareFiles(memberNames) {
  const rank = (file) => [
    memberNames.indexOf(file.repository),
    file.status === 'untracked' ? 1 : 0,
    file.path,
  ];
  return (a, b) => {
    const [left, right] = [rank(a), rank(b)];
    const index = left.findIndex((value, position) => value !== right[position]);
    if (index === -1) return 0;
    return left[index] < right[index] ? -1 : 1;
  };
}

/** `files` with `moved` added, less any of them it has already. */
function addFiles(files, moved, compare) {
  const known = new Set(files.map((file) => file.path));
  const added = moved.filter((file) => !known.has(file.path));
  return added.length > 0 ? [...files, ...added].sort(compare) : files;
}

const renameStatus = (files, names) =>
  files.map((file) => ({ ...file, originalPath: null, status: names[file.status] ?? file.status }));

/**
 * The status that `name`, run on `input.paths`, should leave, so its files can move on
 * screen at once rather than when git is done. Null for an action this can't foresee.
 *
 * It is only a stand-in until the real status is read, which settles what this leaves
 * out, such as a rename that git only notices once both of its halves are staged.
 */
export function predictStatus(status, name, input) {
  if (!status || !input?.paths) return null;
  const paths = new Set(input.paths);
  const isTaken = (file) => paths.has(file.path);
  const isLeft = (file) => !paths.has(file.path);
  const compare = compareFiles(status.mono?.members.map((member) => member.name) ?? []);

  switch (name) {
    case 'stage': {
      const moved = [...status.conflicted, ...status.unstaged].filter(isTaken);
      return {
        ...status,
        conflicted: status.conflicted.filter(isLeft),
        unstaged: status.unstaged.filter(isLeft),
        staged: addFiles(status.staged, renameStatus(moved, STAGED_AS), compare),
      };
    }
    case 'unstage': {
      const moved = status.staged.filter(isTaken);
      return {
        ...status,
        staged: status.staged.filter(isLeft),
        unstaged: addFiles(status.unstaged, renameStatus(moved, UNSTAGED_AS), compare),
      };
    }
    case 'discard':
      return { ...status, unstaged: status.unstaged.filter(isLeft) };
    default:
      return null;
  }
}

/**
 * Whether another of these can be asked for while this one runs. Those that name their
 * files can: each is queued behind the last, and none depends on how another turns out.
 */
export function canQueueBehind({ name, input }) {
  return ['stage', 'unstage', 'discard'].includes(name) && Boolean(input?.paths);
}

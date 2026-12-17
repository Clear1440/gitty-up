/**
 * What Ctrl+Z takes back, per repository. Each git action that can be reversed leaves a
 * step saying how. Actions that move the branch, such as a pull or a checkout, clear the
 * steps before them, as those no longer apply to what is checked out.
 *
 * A step is `{ kind: 'actions', actions: [{ name, input }], label }`, run in order, or
 * `{ kind: 'commit' }`, which undoes the latest commit.
 */

const MAX_STEPS = 50;

/** Actions that leave the branch and its commits as they were, so earlier steps still apply. */
const KEEPS_HISTORY = new Set([
  'fetch',
  'push',
  'publishBranch',
  'deleteRemoteBranch',
  'stage',
  'unstage',
  'stageLines',
  'discardLines',
  'resolveConflict',
  'unresolveConflict',
  'discard',
  'restoreFiles',
  'ignore',
  'rewordLastCommit',
  'renameBranch',
  'createTag',
  'pushTag',
  'deleteTag',
  'ungroupStash',
  'addWorktree',
  'removeWorktree',
  'lockWorktree',
  'unlockWorktree',
  'pruneWorktrees',
]);

const histories = new Map();

const describePaths = (paths) => (paths.length === 1 ? paths[0] : `${paths.length} files`);

/**
 * Splits the paths being staged into the conflicted ones, which staging resolves, and
 * the rest. `status` is the status from before staging.
 */
function splitConflicted(paths, status) {
  const conflicted = new Set((status?.conflicted ?? []).map((file) => file.path));
  return {
    resolved: paths.filter((path) => conflicted.has(path)),
    staged: paths.filter((path) => !conflicted.has(path)),
  };
}

/**
 * The step that takes back `name` run with `input`, or null if it can't be taken back.
 * `result` is what the action answered with, such as the backup a discard keeps.
 */
export function undoStepFor(name, input = {}, statusBefore = null, result = null) {
  switch (name) {
    case 'discard':
    case 'discardLines': {
      const files = result?.backup;
      if (!files?.length) return null;
      return {
        kind: 'actions',
        actions: [{ name: 'restoreFiles', input: { files } }],
        label:
          name === 'discard'
            ? `Brought back the changes to ${describePaths(files.map((file) => file.path))}`
            : `Brought back the discarded lines in ${files[0].path}`,
      };
    }
    case 'stage': {
      const everything = [
        ...(statusBefore?.unstaged ?? []),
        ...(statusBefore?.conflicted ?? []),
      ].map((file) => file.path);
      const paths = input.paths ?? everything;
      if (paths.length === 0) return null;
      const { resolved, staged } = splitConflicted(paths, statusBefore);
      return {
        kind: 'actions',
        actions: [
          ...(staged.length > 0 ? [{ name: 'unstage', input: { paths: staged } }] : []),
          ...resolved.map((path) => ({ name: 'unresolveConflict', input: { path } })),
        ],
        label: `Undid staging ${describePaths(paths)}`,
      };
    }
    case 'unstage': {
      const staged = statusBefore?.staged ?? [];
      const paths = input.paths ?? staged.map((file) => file.path);
      if (paths.length === 0) return null;
      // A staged rename is the old path's deletion as well as the new path's addition, so
      // staging it again takes both, or the deletion would be left unstaged.
      const originals = staged
        .filter((file) => file.originalPath && paths.includes(file.path))
        .map((file) => file.originalPath)
        .filter((original) => !paths.includes(original));
      return {
        kind: 'actions',
        actions: [{ name: 'stage', input: { paths: [...paths, ...originals] } }],
        label: `Staged ${describePaths(paths)} again`,
      };
    }
    case 'resolveConflict':
      return {
        kind: 'actions',
        actions: [{ name: 'unresolveConflict', input: { path: input.path } }],
        label: `${input.path} is back in conflict`,
      };
    case 'renameBranch':
      return {
        kind: 'actions',
        actions: [
          {
            name: 'renameBranch',
            input: { name: input.newName, newName: input.name, renameRemote: input.renameRemote },
          },
        ],
        label: `Renamed ${input.newName} back to ${input.name}`,
      };
    case 'createTag':
      // Once pushed, deleting it here would leave it on the remote, which isn't what undo means.
      if (input.push) return null;
      return {
        kind: 'actions',
        actions: [{ name: 'deleteTag', input: { name: input.name } }],
        label: `Deleted the tag ${input.name} again`,
      };
    case 'commit':
      return { kind: 'commit' };
    default:
      return null;
  }
}

function historyOf(repositoryId) {
  if (!histories.has(repositoryId)) histories.set(repositoryId, []);
  return histories.get(repositoryId);
}

/**
 * Notes that `name` ran with `input`, with the status from before it ran and what it
 * answered with. Returns the step that takes it back, or null.
 */
export function recordAction(repositoryId, name, input, statusBefore, result = null) {
  const history = historyOf(repositoryId);
  if (!KEEPS_HISTORY.has(name)) history.length = 0;
  const step = undoStepFor(name, input, statusBefore, result);
  if (!step) return null;
  history.push(step);
  if (history.length > MAX_STEPS) history.shift();
  return step;
}

/**
 * Takes `step` off the history wherever it is, as an Undo button for one action does.
 * False when it is gone already, having been undone or cleared.
 */
export function takeUndoStepOf(repositoryId, step) {
  const history = historyOf(repositoryId);
  const index = history.indexOf(step);
  if (index === -1) return false;
  history.splice(index, 1);
  return true;
}

/**
 * Notes that `name` failed. A failure can still change the repository, as a merge that
 * stops on conflicts does, so one that could move the branch clears the earlier steps.
 */
export function recordFailedAction(repositoryId, name) {
  if (!KEEPS_HISTORY.has(name)) historyOf(repositoryId).length = 0;
}

/** Takes the latest step off the history, or null when there is none or `matches` turns it down. */
export function takeUndoStep(repositoryId, matches) {
  const history = historyOf(repositoryId);
  if (history.length === 0) return null;
  if (matches && !matches(history.at(-1))) return null;
  return history.pop();
}

/** For tests: forgets every repository's history. */
export function clearUndoHistories() {
  histories.clear();
}

import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import { createElement, useCallback, useEffect, useRef } from 'react';
import { gitApi } from '../api';
import { UndoableMessage } from '../components/UndoableMessage.jsx';
import { MonoIdHelper } from '../utils/MonoIdHelper.js';
import { TextHelper } from '../utils/TextHelper.js';
import { canQueueBehind, predictStatus } from './predictStatus.js';
import { mutationKeys, queryKeys } from './queryKeys.js';
import { refreshTogether } from './refreshTogether.js';
import { describeAllResolved } from './conflictProgress.js';
import { statusQuery } from './git.js';
import {
  recordAction,
  recordFailedAction,
  takeUndoStep,
  takeUndoStepOf,
} from './undoHistory.js';

/** A mono repo reports on each of its repositories, a line apiece. */
const MULTILINE = { whiteSpace: 'pre-line' };

/** ", in 3 repositories" for an action across a mono repo, and nothing for one repository. */
const inRepositories = (count = 0) =>
  count > 1 ? ` in ${TextHelper.countOf(count, 'repository', 'repositories')}` : '';

/** Says when a hotswap changed what has to be installed, as the installed packages stay put. */
const dependencyNote = ({ changedDependencyFiles: files }) =>
  files?.length > 0 ? `. Dependencies may differ: ${TextHelper.joinWithAnd(files)} changed` : '';

/** Every git action the UI can run, with the message shown when it succeeds. */
const GIT_ACTIONS = {
  fetch: { run: gitApi.fetch, title: 'Fetch', success: () => 'Fetched from all remotes' },
  // A pull or push can legitimately do nothing, so these don't claim anything moved.
  pull: { run: gitApi.pull, title: 'Pull', success: () => 'Pull complete' },
  push: {
    run: gitApi.push,
    title: 'Push',
    success: ({ toUpstream, target }) => (toUpstream && target ? `Pushed into ${target}` : 'Push complete'),
  },
  publishBranch: {
    run: gitApi.push,
    title: 'Publish',
    success: ({ remote, upstreamName }) => `Published to ${remote}/${upstreamName}`,
  },
  checkout: {
    run: gitApi.checkout,
    title: 'Checkout',
    success: ({ branch }) => `Checked out ${branch}`,
  },
  switchSpan: {
    run: gitApi.switchSpan,
    title: 'Switch branch',
    success: ({ branch, onBranch, otherBranches = [] }) =>
      [
        `Switched ${TextHelper.countOf(onBranch, 'repository', 'repositories')} to ${branch}`,
        otherBranches.length > 0 && `The rest are on ${otherBranches.join(' and ')}`,
      ]
        .filter(Boolean)
        .join('. '),
  },
  createBranch: {
    run: gitApi.createBranch,
    title: 'Create branch',
    success: ({ name }) => `Created ${name}`,
  },
  renameBranch: {
    run: gitApi.renameBranch,
    title: 'Rename branch',
    success: ({ name, newName, renameRemote }) =>
      `Renamed ${name} to ${newName}${renameRemote ? ', here and on the remote' : ''}`,
  },
  deleteBranch: {
    run: gitApi.deleteBranch,
    title: 'Delete branch',
    success: ({ name, upstream }) => (upstream ? `Deleted ${name} and ${upstream}` : `Deleted ${name}`),
  },
  deleteRemoteBranch: {
    run: gitApi.deleteRemoteBranch,
    title: 'Delete remote branch',
    success: ({ name }) => `Deleted ${name}`,
  },
  pruneBranches: {
    run: gitApi.pruneBranches,
    title: 'Prune branches',
    // With some kept, the dialog that ran this lists what became of each instead.
    success: (_input, { deleted, kept }) =>
      kept.length > 0 ? null : `Deleted ${TextHelper.countOf(deleted.length, 'branch', 'branches')}`,
  },
  merge: {
    run: gitApi.merge,
    title: 'Merge',
    success: ({ branch, into, repositoryCount }) =>
      `Merged ${branch}${into ? ` into ${into}` : ''}${inRepositories(repositoryCount)}`,
  },
  mergeInto: {
    run: gitApi.mergeInto,
    title: 'Merge',
    success: ({ source, target, repositoryCount }) =>
      `Merged ${source} into ${target}${inRepositories(repositoryCount)}`,
  },
  rebase: { run: gitApi.rebase, title: 'Rebase', success: ({ branch }) => `Rebased onto ${branch}` },
  checkoutCommit: {
    run: gitApi.checkoutCommit,
    title: 'Checkout',
    success: ({ shortHash }) => `Checked out ${shortHash}, on no branch`,
  },
  cherryPick: {
    run: gitApi.cherryPick,
    title: 'Cherry-pick',
    success: ({ subject }) => `Cherry-picked "${subject}"`,
  },
  revert: {
    run: gitApi.revert,
    title: 'Revert',
    success: ({ shortHash, keepMessage }) =>
      keepMessage === false
        ? `Staged the revert of ${shortHash}. Write its message to commit it.`
        : `Reverted ${shortHash}`,
  },
  resetToCommit: {
    run: gitApi.resetToCommit,
    title: 'Reset',
    success: ({ shortHash, mode }) =>
      mode === 'soft' ? `Reset to ${shortHash}. Later changes are staged.` : `Reset to ${shortHash}`,
  },
  abortOperation: { run: gitApi.abortOperation, title: 'Abort', success: () => 'Aborted' },
  continueOperation: { run: gitApi.continueOperation, title: 'Continue', success: () => 'Done' },
  stage: { run: gitApi.stage, title: 'Stage' },
  unstage: { run: gitApi.unstage, title: 'Unstage' },
  stageLines: { run: gitApi.stageLines, title: 'Stage lines' },
  discardLines: {
    run: gitApi.discardLines,
    title: 'Discard lines',
    success: ({ lines }) => `Discarded ${TextHelper.countOf(lines.length, 'line')}`,
  },
  resolveConflict: {
    run: gitApi.resolveConflict,
    title: 'Resolve conflict',
    success: ({ path, remove }) => (remove ? `Deleted ${path}` : `Resolved ${path}`),
  },
  unresolveConflict: { run: gitApi.unresolveConflict, title: 'Undo resolving' },
  discard: {
    run: gitApi.discard,
    title: 'Discard',
    success: ({ paths }) =>
      paths.length === 1
        ? `Discarded the changes to ${paths[0]}`
        : `Discarded the changes to ${TextHelper.countOf(paths.length, 'file')}`,
  },
  // Only ever an undo, which says what it brought back itself.
  restoreFiles: { run: gitApi.restoreFiles, title: 'Undo discard' },
  discardAll: {
    run: gitApi.discardAll,
    title: 'Discard all',
    success: () => 'All changes discarded',
  },
  ignore: {
    run: gitApi.ignore,
    title: 'Ignore',
    success: ({ paths, kind }) =>
      kind === 'file' && paths.length === 1
        ? `Added ${paths[0]} to .gitignore`
        : 'Updated .gitignore',
  },
  rewordLastCommit: {
    run: gitApi.rewordLastCommit,
    title: 'Edit message',
    success: () => 'Commit message updated',
  },
  commit: {
    run: gitApi.commit,
    title: 'Commit',
    success: ({ repositoryCount = 1 }) =>
      repositoryCount > 1 ? `Committed to ${repositoryCount} repositories` : 'Committed',
  },
  undoCommit: {
    run: gitApi.undoCommit,
    title: 'Undo commit',
    success: ({ subject }) => `Undid "${subject}". Its changes and message are ready to commit.`,
  },
  createTag: {
    run: gitApi.createTag,
    title: 'Create tag',
    success: ({ name, push }) => (push ? `Created ${name} and pushed it` : `Created ${name}`),
  },
  pushTag: {
    run: gitApi.pushTag,
    title: 'Push tag',
    success: ({ name, remote }) => `Pushed ${name}${remote ? ` to ${remote}` : ''}`,
  },
  deleteTag: {
    run: gitApi.deleteTag,
    title: 'Delete tag',
    success: ({ name, remotes = [] }) =>
      remotes.length > 0 ? `Deleted ${name} here and from ${remotes.join(', ')}` : `Deleted ${name}`,
  },
  stash: {
    run: gitApi.stash,
    title: 'Stash',
    // `ownTab` is the one repository a mono repo's stash went to, which lists it instead.
    success: ({ repositoryCount, ownTab }) =>
      ownTab
        ? `Changes stashed. Find them in ${ownTab}'s own tab`
        : `Changes stashed${inRepositories(repositoryCount)}`,
  },
  stashApply: {
    run: gitApi.stashApply,
    title: 'Apply stash',
    success: ({ repositoryCount }) => `Stash applied${inRepositories(repositoryCount)}`,
  },
  stashPop: {
    run: gitApi.stashPop,
    title: 'Pop stash',
    success: ({ repositoryCount }) => `Stash restored${inRepositories(repositoryCount)}`,
  },
  stashDrop: {
    run: gitApi.stashDrop,
    title: 'Delete stash',
    success: ({ repositoryCount }) => `Stash deleted${inRepositories(repositoryCount)}`,
  },
  ungroupStash: { run: gitApi.ungroupStash, title: 'Ungroup stash', success: () => 'Stash ungrouped' },
  addWorktree: {
    run: gitApi.addWorktree,
    title: 'Create worktree',
    success: ({ path }) => `Created a worktree at ${path}`,
  },
  removeWorktree: {
    run: gitApi.removeWorktree,
    title: 'Remove worktree',
    success: ({ name }) => `Removed ${name}`,
  },
  lockWorktree: { run: gitApi.lockWorktree, title: 'Lock worktree', success: () => 'Locked' },
  unlockWorktree: { run: gitApi.unlockWorktree, title: 'Unlock worktree', success: () => 'Unlocked' },
  pruneWorktrees: {
    run: gitApi.pruneWorktrees,
    title: 'Prune worktrees',
    success: () => 'Cleared away missing worktrees',
  },
  hotswapIn: {
    run: gitApi.hotswapIn,
    title: 'Hotswap',
    blockedTitle: ({ name }) => `Can't hotswap ${name}`,
    success: ({ name, mode }, result) =>
      `${mode === 'takeover' ? 'Took over the branch of' : 'Previewing'} ${name}${dependencyNote(result)}`,
  },
  hotswapRefresh: {
    run: gitApi.hotswapRefresh,
    title: 'Refresh preview',
    blockedTitle: ({ name }) => `Can't refresh from ${name}`,
    success: ({ name }, result) => `Refreshed the preview of ${name}${dependencyNote(result)}`,
  },
  hotswapOut: {
    run: gitApi.hotswapOut,
    title: 'Swap back',
    blockedTitle: () => "Can't swap back yet",
    // Work that couldn't go back on its branch is explained by whoever ran this instead.
    success: (_input, result) =>
      result.detachedReason
        ? null
        : `Swapped back to ${result.restoredBranch ?? result.restoredCommit.slice(0, 7)}${dependencyNote(result)}`,
  },
  applyPatch: {
    run: gitApi.applyPatch,
    title: 'Apply patch',
    success: ({ mode, name }) =>
      mode === 'commit' ? `Committed ${name}` : `Applied ${name} to your working tree`,
  },
  /** Runs on the repository being brought in, not on the mono repo that asked. */
  joinMono: {
    run: (_monoId, { repositoryId, branch }) => gitApi.checkout(repositoryId, { branch }),
    title: 'Switch branch',
    success: ({ name, branch }) => `${name} is now on ${branch} and part of this tab`,
  },
};

const partialKey = (repositoryId, name) => `partial-${repositoryId}-${name}`;

/** Actions that change two working trees, which can each have a tab open. */
const TOUCHES_OTHER_TABS = new Set(['hotswapIn', 'hotswapRefresh', 'hotswapOut']);

/** Actions that run without asking first, as their toast offers to take them back. */
const OFFERS_UNDO = new Set(['discard', 'discardLines']);
/** Long enough to read the toast and reach its Undo button. */
const UNDO_OFFER_SECONDS = 8;

/**
 * Runs git actions for a repository. Results are reported to the user here, so
 * callers only need to know whether to carry on.
 */
export function useGitActions(repositoryId) {
  const queryClient = useQueryClient();
  const { message, notification } = App.useApp();
  const mutationKey = mutationKeys.gitAction(repositoryId);
  /** Takes back one step from a toast's Undo button. Set below, once `run` exists. */
  const undoRef = useRef(null);
  /** Non-undo commands still running git (before onSuccess/onError records their undo step). */
  const runningCommands = useRef(new Set());

  // A mono repo's actions land in its members, which have tabs of their own.
  const affectedKey = MonoIdHelper.isMonoId(repositoryId)
    ? queryKeys.allRepositories()
    : queryKeys.repository(repositoryId);

  const { mutateAsync } = useMutation({
    mutationKey,
    // One at a time, in the order asked for, as git allows only one change to the index at once.
    scope: { id: mutationKey.join('/') },
    // A status read while the action runs could catch it halfway, as a merge into
    // another branch does by switching first, and flash that on screen. This runs as soon as
    // the action is asked for, even when it has to wait its turn.
    onMutate: async ({ name, input, isUndo }) => {
      // Registered synchronously so a Ctrl+Z pressed mid-flight waits for this action to record.
      let finishCommand;
      if (!isUndo) {
        let resolve;
        const promise = new Promise((done) => {
          resolve = done;
        });
        runningCommands.current.add(promise);
        finishCommand = (ok) => {
          runningCommands.current.delete(promise);
          resolve(ok);
        };
      }
      try {
        await queryClient.cancelQueries({ queryKey: queryKeys.status(repositoryId) });
        const cached = queryClient.getQueryData(queryKeys.status(repositoryId));
        // Undoing "stage all" or "unstage all" takes back exactly the files it touched, so
        // it needs them as they are now rather than as of the last read.
        const touchesEverything = (name === 'stage' || name === 'unstage') && !input?.paths;
        if (isUndo || !touchesEverything) {
          const predicted = predictStatus(cached, name, input);
          if (predicted) queryClient.setQueryData(queryKeys.status(repositoryId), predicted);
          return { statusBefore: cached, finishCommand };
        }
        const statusBefore = await queryClient
          .fetchQuery({ ...statusQuery(repositoryId), staleTime: 0 })
          .catch(() => cached);
        return { statusBefore, finishCommand };
      } catch (error) {
        finishCommand?.(false);
        throw error;
      }
    },
    mutationFn: ({ name, input }) => GIT_ACTIONS[name].run(repositoryId, input),
    onSuccess: (result, { name, input, isUndo }, context) => {
      const step = isUndo
        ? null
        : recordAction(repositoryId, name, input, context?.statusBefore, result);
      context?.finishCommand?.(true);
      // Many actions run with no input, such as a plain push, and messages read from it.
      const text =
        describeAllResolved(name, input, context?.statusBefore) ??
        GIT_ACTIONS[name].success?.(input ?? {}, result);
      if (text && step && OFFERS_UNDO.has(name)) {
        const key = `undo-${repositoryId}-${name}`;
        message.success({
          key,
          duration: UNDO_OFFER_SECONDS,
          content: createElement(UndoableMessage, {
            text,
            onUndo: () => {
              message.destroy(key);
              undoRef.current?.(step);
            },
          }),
        });
      } else if (text) {
        message.success(text);
      }
      // A retry that worked has dealt with whatever this action last left unfinished.
      notification.destroy(partialKey(repositoryId, name));
    },
    onError: (error, { name, input, isUndo, handledCodes = [] }, context) => {
      // A failed merge or pull can still have moved things, so earlier steps may no longer apply.
      if (!isUndo) recordFailedAction(repositoryId, name);
      context?.finishCommand?.(false);
      const { title } = GIT_ACTIONS[name];
      // The caller asked to deal with this one itself, as it has a question to ask.
      if (handledCodes.includes(error.code)) return;
      if (error.code === 'CONFLICTS') {
        notification.warning({
          title: `${title} paused`,
          description: error.message,
          style: MULTILINE,
        });
      } else if (error.code === 'PARTIAL') {
        notification.warning({
          key: partialKey(repositoryId, name),
          title: `${title} finished in some repositories`,
          description: error.message,
          style: MULTILINE,
          // There is a step left to take, so this stays until it has been read.
          duration: 0,
        });
      } else if (error.code === 'HOTSWAP_BLOCKED') {
        // It held off to protect a file, so this must not read as something breaking. It
        // stays until it has been read, as it says what to do.
        notification.warning({
          title: GIT_ACTIONS[name].blockedTitle(input ?? {}),
          description: error.message,
          duration: 0,
        });
      } else {
        notification.error({ title: `${title} failed`, description: error.message });
      }
    },
    // Failed commands can still change the repository, as a conflicted merge does.
    // Everything on screen changes in one go, rather than a panel at a time. The
    // repository list is only shown on the repositories page, which rereads it on opening,
    // so it is just marked stale: rereading it runs git in every linked repository.
    // With more actions queued, the last of them does this for them all.
    onSettled: (_result, _error, { name }) => {
      const isSuperseded = () => queryClient.isMutating({ mutationKey }) > 1;
      if (isSuperseded()) return undefined;
      const refreshKey = TOUCHES_OTHER_TABS.has(name) ? queryKeys.allRepositories() : affectedKey;
      return Promise.all([
        refreshTogether(queryClient, refreshKey, { isSuperseded }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.repositoryList(),
          refetchType: 'none',
        }),
      ]);
    },
  });

  const pendingActions = useMutationState({
    filters: { mutationKey, status: 'pending' },
    select: ({ state: { variables } }) => ({
      name: variables.name,
      canQueue: canQueueBehind(variables),
    }),
  });

  /**
   * Resolves true once the action has run its course. A stop on conflicts counts,
   * because the conflict banner takes over from there.
   */
  const run = useCallback(
    async (name, input, { isUndo = false } = {}) => {
      try {
        await mutateAsync({ name, input, isUndo });
        return true;
      } catch (error) {
        return error.code === 'CONFLICTS';
      }
    },
    [mutateAsync],
  );

  /**
   * Like `run`, but resolves with `{ ok, error, result }`, `result` being what the action
   * answered, and leaves errors whose code is in
   * `handledCodes` unreported, for the caller to deal with. Others are reported as usual.
   */
  const attempt = useCallback(
    async (name, input, { handledCodes = [] } = {}) => {
      try {
        const result = await mutateAsync({ name, input, handledCodes });
        return { ok: true, error: null, result };
      } catch (error) {
        return { ok: error.code === 'CONFLICTS', error };
      }
    },
    [mutateAsync],
  );

  /** Takes this repository's latest undo step, or null. See undoHistory.js. */
  const takeUndo = useCallback(
    (matches) => takeUndoStep(repositoryId, matches),
    [repositoryId],
  );

  /**
   * Waits for any queued non-undo actions to finish git and record their undo steps,
   * without waiting for their follow-up refresh. Resolves false if any of them failed.
   */
  const waitForCommands = useCallback(async () => {
    let allSucceeded = true;
    while (runningCommands.current.size > 0) {
      const batch = [...runningCommands.current];
      const outcomes = await Promise.all(batch);
      if (outcomes.some((ok) => !ok)) allSucceeded = false;
    }
    return allSucceeded;
  }, []);

  // An Undo button on a toast takes back that one action, if Ctrl+Z hasn't already.
  useEffect(() => {
    undoRef.current = async (step) => {
      if (!takeUndoStepOf(repositoryId, step)) {
        message.info('That was undone already');
        return;
      }
      for (const { name, input } of step.actions) {
        if (!(await run(name, input, { isUndo: true }))) return;
      }
      message.success(step.label);
    };
  }, [repositoryId, run, message]);

  return {
    run,
    attempt,
    takeUndo,
    waitForCommands,
    pendingAction: pendingActions[0]?.name ?? null,
    isBusy: pendingActions.length > 0,
    /**
     * Whether files can be staged, unstaged or discarded now. Unlike `isBusy`, doing that to
     * other files doesn't stand in the way, so a list can be worked through at any speed.
     */
    canChangeFiles: pendingActions.every(({ canQueue }) => canQueue),
  };
}

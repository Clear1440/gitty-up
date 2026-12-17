import { useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import { useEffect, useRef } from 'react';
import { gitApi } from '../../api';
import { useConfirmDanger } from '../../components/useConfirmDanger.js';
import { canQueueBehind } from '../../queries/predictStatus.js';
import { mutationKeys } from '../../queries/queryKeys.js';
import { KeyboardHelper } from '../../utils/KeyboardHelper.js';
import { useRepositoryContext } from './RepositoryContext.js';
import { restoreCommitMessage } from './useCommitDraft.js';

const EDITABLE = 'input, textarea, select, [contenteditable="true"]';

/** Whether a key press means undo for the app, rather than for the field being typed in. */
export function isUndoCommitKey(event) {
  const { key, shiftKey, altKey, repeat, target } = event;
  const isUndo =
    key.toLowerCase() === 'z' &&
    KeyboardHelper.hasCommandKey(event) &&
    !shiftKey &&
    !altKey &&
    !repeat;
  return isUndo && !target.closest?.(EDITABLE);
}

/**
 * Why the latest commit can't be undone right now, or null if it can. A paused merge
 * or rebase has its own changes under way, which undoing a commit would tangle with.
 */
export function whyCommitUndoIsBlocked(status) {
  if (status?.operation) return `Finish or abort the ${status.operation} first`;
  if (status?.conflicted?.length > 0) return 'Resolve the conflicts first';
  return null;
}

/**
 * Whether Ctrl+Z can proceed while these git actions are pending: either nothing is
 * running, or only queueable file actions (stage, unstage, discard by path) are in flight.
 */
export function canUndoWhilePending(pendingVariables) {
  return pendingVariables.every((variables) => Boolean(variables) && canQueueBehind(variables));
}

/** Whether undoing `step` can queue behind pending file actions without blocking the next Ctrl+Z. */
export function isQueueableUndoStep(step) {
  return step?.kind === 'actions' && step.actions.length > 0 && step.actions.every(canQueueBehind);
}

/**
 * Ctrl+Z, or Cmd+Z, takes back the latest change made in this tab: staging or unstaging
 * files puts them back, resolving a conflict brings the conflict back, and a commit is
 * undone with its changes staged and its message back in the commit box. With nothing
 * else to take back, it undoes the latest commit, as long as no merge or rebase is under
 * way. Undoing a commit that is already on a remote asks first, as replacing it there
 * means force pushing later.
 */
export function useUndoCommitShortcut() {
  const { repository, status, run, takeUndo, waitForCommands } = useRepositoryContext();
  const queryClient = useQueryClient();
  const { message } = App.useApp();
  const confirmDanger = useConfirmDanger();
  const isChecking = useRef(false);
  // Read when the key is pressed, without listening again on every status change.
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    let isCancelled = false;
    const mutationKey = mutationKeys.gitAction(repository.id);
    const pendingVariables = () =>
      queryClient
        .getMutationCache()
        .findAll({ mutationKey, status: 'pending' })
        .map(({ state: { variables } }) => variables);

    const undoLastCommit = async () => {
      if (repository.isMono) {
        message.info('To undo a commit, open its repository on its own');
        return;
      }
      const blocked = whyCommitUndoIsBlocked(statusRef.current);
      if (blocked) {
        message.info(`Nothing to undo here. ${blocked} before undoing a commit.`);
        return;
      }

      const commit = await gitApi.getLastCommit(repository.id);
      if (!commit) {
        message.info('There is nothing to undo');
        return;
      }

      const { hash, subject, message: commitMessage, pushed } = commit;
      const undoCommit = async (input) => {
        const undone = await run('undoCommit', { hash, subject, ...input });
        if (undone) restoreCommitMessage(repository.id, commitMessage);
      };

      if (!pushed) {
        await undoCommit();
        return;
      }
      confirmDanger({
        title: `Undo "${subject}"?`,
        content:
          'This commit is already on a remote. Undoing it here leaves it there, so you would need to force push to replace it.',
        okText: 'Undo commit',
        onOk: () => undoCommit({ allowPushed: true }),
      });
    };

    const runStep = async (step) => {
      try {
        for (const { name, input } of step.actions) {
          if (!(await run(name, input, { isUndo: true }))) return;
        }
        message.success(step.label);
      } catch (error) {
        message.error(error.message);
      }
    };

    const handleKeyDown = async (event) => {
      // First, as this sees every key typed, and looking for a dialog searches the whole page.
      if (!isUndoCommitKey(event)) return;
      // An open dialog owns the keyboard, even with nothing in it focused.
      if (KeyboardHelper.hasOpenModal()) return;
      // Claimed even when busy, so the key never falls through to anything else.
      event.preventDefault();
      const pending = pendingVariables();
      const wasBusy = pending.length > 0;
      if (isChecking.current || !canUndoWhilePending(pending)) return;

      isChecking.current = true;
      try {
        if (wasBusy) {
          // Wait for queued file actions to finish git and record their undo steps first.
          const allSucceeded = await waitForCommands();
          if (
            isCancelled ||
            !allSucceeded ||
            KeyboardHelper.hasOpenModal() ||
            !canUndoWhilePending(pendingVariables())
          ) {
            return;
          }
        }

        // While file actions are settling, only undo a recorded action — never fall through to a commit.
        const allowCommit = !wasBusy && pendingVariables().length === 0;
        const step = takeUndo(allowCommit ? undefined : (candidate) => candidate.kind === 'actions');
        if (!step || step.kind === 'commit') {
          if (allowCommit) await undoLastCommit();
          return;
        }

        if (isQueueableUndoStep(step)) {
          // Queueable undos update the UI at once and serialize in useGitActions, so another Ctrl+Z needn't wait.
          runStep(step);
          return;
        }
        await runStep(step);
      } catch (error) {
        message.error(error.message);
      } finally {
        isChecking.current = false;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      isCancelled = true;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [repository.id, repository.isMono, queryClient, run, takeUndo, waitForCommands, message, confirmDanger]);
}

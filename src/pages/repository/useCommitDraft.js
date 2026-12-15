import { useCallback, useSyncExternalStore } from 'react';
import { StorageHelper } from '../../utils/StorageHelper.js';

const draftKey = (repositoryId) => `gitty-up.commit-draft.${repositoryId}`;
/** Holds the edited message of a merge or cherry-pick, apart from the draft. */
const operationKey = (repositoryId) => `gitty-up.operation-message.${repositoryId}`;

// Kept here as well as in storage, so a draft still works when storage is blocked.
const drafts = new Map();
const listeners = new Set();

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function read(key, fallback) {
  if (!drafts.has(key)) drafts.set(key, StorageHelper.read(key, fallback));
  return drafts.get(key);
}

function write(key, value) {
  drafts.set(key, value);
  StorageHelper.write(key, value);
  listeners.forEach((listener) => listener());
}

/**
 * The draft to offer once a commit is undone. Its changes are staged alongside whatever
 * the draft was written for, so the draft stays, after the older commit's message.
 */
export function addToDraft(message, draft) {
  return [message, draft].filter((text) => text.trim()).join('\n\n');
}

/** Puts an undone commit's message back in the commit box, even if the box isn't open. */
export function restoreCommitMessage(repositoryId, message) {
  const key = draftKey(repositoryId);
  write(key, addToDraft(message, read(key, '')));
}

/**
 * The message to show for the merge or cherry-pick in progress: what the user made of it,
 * or git's own until they change it. `edit` is `{ headHash, original, text }`, and one
 * saved for an earlier operation no longer counts.
 */
export function operationMessageOf({ headHash, operationMessage }, edit) {
  const isCurrent = edit?.headHash === headHash && edit?.original === operationMessage;
  return isCurrent ? edit.text : operationMessage;
}

/**
 * The commit box's message as `[message, setMessage, clearMessage]`, which survives
 * switching tabs and reloading the app. During a merge or cherry-pick it starts as the
 * message git prepared, and the user's own draft is kept for the commit after.
 */
export function useCommitDraft(repositoryId, status) {
  const { headHash, operationMessage } = status;
  const draft = useSyncExternalStore(subscribe, () => read(draftKey(repositoryId), ''));
  const edit = useSyncExternalStore(subscribe, () => read(operationKey(repositoryId), null));

  const setMessage = useCallback(
    (text) => {
      if (operationMessage) {
        write(operationKey(repositoryId), { headHash, original: operationMessage, text });
      } else {
        write(draftKey(repositoryId), text);
      }
    },
    [repositoryId, headHash, operationMessage],
  );
  const clearMessage = useCallback(() => {
    if (operationMessage) write(operationKey(repositoryId), null);
    else write(draftKey(repositoryId), '');
  }, [repositoryId, operationMessage]);

  return [operationMessage ? operationMessageOf(status, edit) : draft, setMessage, clearMessage];
}

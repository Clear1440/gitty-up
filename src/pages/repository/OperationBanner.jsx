import { Alert, Button, Popconfirm, Space } from 'antd';
import { TextHelper } from '../../utils/TextHelper.js';
import { useRepositoryContext } from './RepositoryContext.js';
import { useCommitDraft } from './useCommitDraft.js';

const LABELS = { merge: 'Merge', rebase: 'Rebase', 'cherry-pick': 'Cherry-pick', revert: 'Revert' };
const CONTINUE_LABELS = {
  merge: 'Finish merge',
  rebase: 'Continue rebase',
  'cherry-pick': 'Finish cherry-pick',
  revert: 'Finish revert',
};

/** Appears while a merge, rebase, cherry-pick or revert is paused and waiting on the user. */
export function OperationBanner() {
  const { repository, status, run, isBusy } = useRepositoryContext();
  const [message, , clearMessage] = useCommitDraft(repository.id, status);
  if (!status.operation) return null;

  // Only a message that belongs to the operation, never a draft for some later commit.
  const ownsMessage = Boolean(status.operationMessage);
  const finish = async (action, input) => {
    if ((await run(action, input)) && ownsMessage) clearMessage();
  };

  const label = LABELS[status.operation];
  const conflictCount = status.conflicted.length;
  const files = TextHelper.pluralize(conflictCount, 'file');
  const conflictedFiles = `${conflictCount} conflicted ${files}`;
  const title =
    conflictCount > 0
      ? `${label} in progress: ${conflictedFiles}. Resolve each one from Uncommitted changes.`
      : `${label} in progress: all conflicts resolved.`;

  return (
    <Alert
      banner
      type="warning"
      title={title}
      action={
        <Space>
          <Button
            size="small"
            type="primary"
            disabled={isBusy || conflictCount > 0}
            onClick={() => finish('continueOperation', ownsMessage ? { message } : undefined)}
          >
            {CONTINUE_LABELS[status.operation]}
          </Button>
          <Popconfirm
            title={`Abort this ${status.operation}?`}
            description="Your branch returns to how it was before it started."
            okText="Abort"
            okButtonProps={{ danger: true }}
            onConfirm={() => finish('abortOperation')}
          >
            <Button size="small" disabled={isBusy}>
              Abort
            </Button>
          </Popconfirm>
        </Space>
      }
    />
  );
}

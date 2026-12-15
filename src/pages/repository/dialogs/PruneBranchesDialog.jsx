import { App, Checkbox, Flex } from 'antd';
import { useState } from 'react';
import { ActionDialog } from '../../../components/ActionDialog.jsx';
import { TextHelper } from '../../../utils/TextHelper.js';
import { useRepositoryContext } from '../RepositoryContext.js';
import styles from './PruneBranchesDialog.module.css';

const countBranches = (names) => TextHelper.countOf(names.length, 'branch', 'branches');

/** Branch names one below the other, scrolling when there are many. */
function BranchNames({ title, names }) {
  if (names.length === 0) return null;
  return (
    <div>
      <p className={styles.title}>{title}</p>
      <ul className={styles.names}>
        {names.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Confirms deleting `names`, the local branches a fetch found gone from the remote. When
 * git keeps any of them, another dialog then lists which were kept and which deleted.
 */
export function PruneBranchesDialog({ names, onClose }) {
  const { attempt } = useRepositoryContext();
  const { modal } = App.useApp();
  const [force, setForce] = useState(false);

  const prune = async () => {
    const { ok, result } = await attempt('pruneBranches', { force });
    if (ok && result.kept.length > 0) {
      const { deleted, kept } = result;
      modal.info({
        title: `Deleted ${countBranches(deleted)}, kept ${kept.length}`,
        width: 520,
        content: (
          <Flex vertical gap={12}>
            <BranchNames title="Kept" names={kept} />
            <p className={styles.title}>
              {force
                ? 'Git would not delete these. They may be checked out in another worktree.'
                : 'They have commits that are not merged, or are checked out in another worktree.'}
            </p>
            <BranchNames title="Deleted" names={deleted} />
          </Flex>
        ),
      });
    }
    return ok;
  };

  return (
    <ActionDialog
      title={`Delete ${TextHelper.countOf(names.length, 'local branch', 'local branches')}?`}
      okText="Delete branches"
      danger
      onSubmit={prune}
      onClose={onClose}
    >
      <Flex vertical gap={12}>
        <BranchNames title="These no longer exist on the remote:" names={names} />
        <Checkbox checked={force} onChange={(event) => setForce(event.target.checked)}>
          Delete even if they have unmerged commits, such as squash merged branches
        </Checkbox>
      </Flex>
    </ActionDialog>
  );
}

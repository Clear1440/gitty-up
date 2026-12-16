import { Flex, Radio } from 'antd';
import { useState } from 'react';
import { ActionDialog } from '../../../components/ActionDialog.jsx';
import { Outcome } from '../../../components/Field.jsx';
import { TextHelper } from '../../../utils/TextHelper.js';
import { useRepositoryContext } from '../RepositoryContext.js';
import { RepositoryTag } from '../RepositoryTag.jsx';
import { StashHelper } from '../StashHelper.js';
import planStyles from './MergePlan.module.css';
import styles from './MonoStashActionDialog.module.css';

const VERBS = { stashApply: 'Apply', stashPop: 'Pop' };

const namesOf = (repositories) => TextHelper.joinWithAnd(repositories.map(({ name }) => name));

/**
 * Asks before a mono repo's stash is restored while some of its repositories are on
 * another branch, where its changes may not belong: into all of them anyway, or only
 * those still on the mono repo's branch. `repositoryIds` is the part of it being restored.
 */
export function MonoStashActionDialog({ action, stash, repositoryIds, onClose }) {
  const { status, run } = useRepositoryContext();
  const repositories = StashHelper.repositoriesIn(stash, repositoryIds);
  const elsewhere = StashHelper.elsewhere(repositories);
  const matching = repositories.filter(({ onDifferentBranch }) => !onDifferentBranch);
  const [scope, setScope] = useState(matching.length > 0 ? 'matching' : 'all');

  const rest = StashHelper.describeRest(
    stash,
    matching.map(({ id }) => id),
  );
  const verb = VERBS[action];
  const chosen = scope === 'all' ? repositories : matching;
  const restore = () =>
    run(action, {
      ref: stash.ref,
      repositoryIds: chosen.map(({ id }) => id),
      allowBranchMismatch: scope === 'all',
      repositoryCount: chosen.length,
    });

  return (
    <ActionDialog
      title={`${verb} "${stash.message}"`}
      okText={`${verb} in ${namesOf(chosen)}`}
      onSubmit={restore}
      onClose={onClose}
    >
      <Flex vertical gap={12}>
        <Outcome>
          {namesOf(elsewhere)} {elsewhere.length === 1 ? 'is' : 'are'} not on{' '}
          <strong>{status.branch}</strong>. The stash&apos;s changes would go into whatever branch
          each repository is on.
        </Outcome>
        <div className={planStyles.plan}>
          <ul className={planStyles.list} aria-label="Where each repository is">
            {repositories.map(({ id, name, branch, currentBranch, onDifferentBranch }) => (
              <li key={id} className={planStyles.row}>
                <span className={planStyles.name}>
                  <RepositoryTag name={name} />{' '}
                  {branch && <span className={planStyles.muted}>stashed on {branch}</span>}
                </span>
                <span className={onDifferentBranch ? styles.elsewhere : planStyles.muted}>
                  {currentBranch ? `Now on ${currentBranch}` : 'Not on a branch'}
                </span>
              </li>
            ))}
          </ul>
        </div>
        {matching.length > 0 && (
          <Radio.Group
            aria-label="Where to restore the stash"
            value={scope}
            onChange={(event) => setScope(event.target.value)}
          >
            <Flex vertical gap={4}>
              <Radio value="matching">
                Only in {namesOf(matching)}
                {action === 'stashPop' && `. ${rest}`}
              </Radio>
              <Radio value="all">In all of them, whatever branch they are on</Radio>
            </Flex>
          </Radio.Group>
        )}
      </Flex>
    </ActionDialog>
  );
}

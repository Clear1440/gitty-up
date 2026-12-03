import { ClusterOutlined, MoreOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Dropdown } from 'antd';
import { useState } from 'react';
import { spanPlanQuery } from '../../queries/git.js';
import { TextHelper } from '../../utils/TextHelper.js';
import { useRepositoryContext } from './RepositoryContext.js';
import { canSwitchStraightAway, switchSpanInput } from './spanPlan.js';
import rowStyles from './BranchRow.module.css';
import styles from './SpanningBranchList.module.css';

/**
 * One branch some of the group's repositories have. Double-clicking it lines the whole
 * group up on it straight away, unless a repository would carry changes along or can't
 * switch: then SwitchSpanDialog shows where each one goes first. The menu always does.
 */
function SpanningBranchRow({ name, repositories, total }) {
  const queryClient = useQueryClient();
  const { repository, openDialog, run, isBusy } = useRepositoryContext();
  const [isChecking, setIsChecking] = useState(false);
  const names = TextHelper.joinWithAnd(repositories.map((each) => each.name));
  const review = () => openDialog('switchSpan', { branch: name });

  const switchGroup = async () => {
    if (isBusy || isChecking) return;
    setIsChecking(true);
    try {
      const plan = await queryClient.fetchQuery(spanPlanQuery(repository.id, name));
      if (canSwitchStraightAway(plan)) await run('switchSpan', switchSpanInput(plan, name));
      else review();
    } catch {
      // The dialog reads the plan again, and says what went wrong.
      review();
    } finally {
      setIsChecking(false);
    }
  };

  const menu = {
    items: [
      {
        key: 'switch',
        label: `Switch the group to ${name}…`,
        disabled: isBusy,
        onClick: review,
      },
    ],
  };

  return (
    <Dropdown menu={menu} trigger={['contextMenu']}>
      <li className={rowStyles.row}>
        <button
          type="button"
          className={rowStyles.button}
          title={`${names} ${repositories.length === 1 ? 'has' : 'have'} ${name}.\nDouble-click to switch the group to it.`}
          disabled={isBusy || isChecking}
          aria-busy={isChecking || undefined}
          onDoubleClick={switchGroup}
        >
          <ClusterOutlined />
          <span className={rowStyles.name}>{name}</span>
          <span className={styles.count} aria-label={`In ${names}`}>
            {repositories.length}/{total}
          </span>
        </button>
        <Dropdown menu={menu} trigger={['click']}>
          <Button
            className={rowStyles.menu}
            type="text"
            size="small"
            icon={<MoreOutlined />}
            aria-label={`Actions for ${name}`}
          />
        </Dropdown>
      </li>
    </Dropdown>
  );
}

/** Branches some of the group's repositories have, to line the whole group up on. */
export function SpanningBranchList({ branches }) {
  if (branches.length === 0) return <p className={styles.empty}>No branches</p>;

  return (
    <ul className={styles.list}>
      {branches.map((branch) => (
        <SpanningBranchRow key={branch.name} {...branch} />
      ))}
    </ul>
  );
}

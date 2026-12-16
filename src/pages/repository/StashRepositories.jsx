import { WarningOutlined } from '@ant-design/icons';
import { Tooltip } from '../../components/Tooltip.jsx';
import { TextHelper } from '../../utils/TextHelper.js';
import { RepositoryDot } from './RepositoryTag.jsx';
import { StashHelper } from './StashHelper.js';
import styles from './StashRepositories.module.css';

const describeBranch = ({ name, currentBranch }) =>
  currentBranch ? `${name} is on ${currentBranch}` : `${name} is not on a branch`;

/** Warns that a repository in a mono repo's stash has moved to another branch since. */
export function StashBranchWarning({ stash }) {
  const elsewhere = StashHelper.elsewhere(stash.repositories);
  if (elsewhere.length === 0) return null;
  const hint = elsewhere.map(describeBranch).join(', ');
  return (
    <Tooltip title={hint}>
      <WarningOutlined className={styles.warning} aria-label={hint} />
    </Tooltip>
  );
}

/** The repositories of a mono repo's stash as a dot each, then `children` or their names. */
export function StashRepositoryDots({ stash, children }) {
  const names = stash.repositories.map(({ name }) => name);
  return (
    <span className={styles.repositories} title={TextHelper.joinWithAnd(names)}>
      <span className={styles.dots} aria-hidden>
        {stash.repositories.map(({ id, name }) => (
          <RepositoryDot key={id} name={name} />
        ))}
      </span>
      {children ?? names.join(', ')}
    </span>
  );
}

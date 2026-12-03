import { CheckCircleFilled, CloudOutlined, FolderOutlined, LaptopOutlined } from '@ant-design/icons';
import clsx from 'clsx';
import { layoutCommitGraph } from '../repository/history/commitGraph.js';
import { CommitGraphCell, labelOffset } from '../repository/history/CommitGraphCell.jsx';
import styles from './ThemePreview.module.css';

/*
 * A made-up repository, newest first, as the history list would show it: work in
 * progress on main, a merged feature, one still open, and a release tag below.
 */
const UNCOMMITTED = 'uncommitted';
const COMMITS = [
  { hash: UNCOMMITTED, parents: ['c1'], refs: [{ type: 'head', name: 'main' }] },
  {
    hash: 'c1',
    parents: ['c2', 'c3'],
    subject: "Merge branch 'feature/search'",
    author: 'Robin',
    shortHash: '4f1c2ab',
    labels: [{ kind: 'head', name: 'main', remote: true }],
  },
  { hash: 'c2', parents: ['c4'], subject: 'Fix tab order in dialogs', author: 'Sam', shortHash: '9d03e7f' },
  {
    hash: 'c3',
    parents: ['c4'],
    subject: 'Add fuzzy branch search',
    author: 'Alex',
    shortHash: 'b72a1c4',
    labels: [{ kind: 'branch', name: 'feature/search' }],
  },
  {
    hash: 'c5',
    parents: ['c4'],
    subject: 'Try a softer glass blur',
    author: 'Robin',
    shortHash: 'e15f0d9',
    labels: [{ kind: 'branch', name: 'feature/themes' }],
  },
  {
    hash: 'c4',
    parents: [],
    subject: 'Release 0.4.2',
    author: 'Sam',
    shortHash: '0c8b3a6',
    labels: [{ kind: 'tag', name: 'v0.4.2' }],
  },
];

const GRAPH = layoutCommitGraph(COMMITS);

const BRANCHES = [
  { name: 'main', icon: 'current', depth: 0 },
  { name: 'feature', icon: 'folder', depth: 0 },
  { name: 'search', icon: 'local', depth: 1 },
  { name: 'themes', icon: 'local', depth: 1, selected: true },
];

const BRANCH_ICONS = {
  current: <CheckCircleFilled className={styles.iconCurrent} />,
  folder: <FolderOutlined />,
  local: <LaptopOutlined />,
};

const LABEL_STYLES = { head: styles.labelHead, branch: styles.labelBranch, tag: styles.labelTag };

/** A palette as the --color-* custom properties every stylesheet reads. */
const paletteVariables = (palette) =>
  Object.fromEntries(Object.entries(palette).map(([name, value]) => [`--color-${name}`, value]));

function CommitLabels({ labels, offset }) {
  return (
    <span className={styles.labels} style={{ marginLeft: offset }}>
      {labels.map(({ kind, name, remote }) => (
        <span key={name} className={clsx(styles.label, LABEL_STYLES[kind])}>
          {name}
          {kind !== 'tag' && <LaptopOutlined />}
          {remote && <CloudOutlined />}
        </span>
      ))}
    </span>
  );
}

function PreviewRow({ commit, row }) {
  const isUncommitted = commit.hash === UNCOMMITTED;
  return (
    <li className={clsx(styles.commit, commit.hash === 'c3' && styles.selectedCommit)}>
      <span className={styles.tree}>
        <CommitGraphCell
          row={row}
          columnCount={GRAPH.columnCount}
          isHead={commit.hash === 'c1'}
          isMerge={commit.parents.length > 1}
          isUncommitted={isUncommitted}
        />
        {commit.labels && <CommitLabels labels={commit.labels} offset={labelOffset(row)} />}
      </span>
      {isUncommitted ? (
        <span className={clsx(styles.subject, styles.uncommitted)}>Uncommitted changes (3 files)</span>
      ) : (
        <>
          <span className={styles.subject}>{commit.subject}</span>
          <span className={styles.author}>{commit.author}</span>
          <code className={styles.hash}>{commit.shortHash}</code>
        </>
      )}
    </li>
  );
}

/**
 * A small window of the app, drawn in `palette` rather than the colors on show, so a
 * scheme can be tried before it is picked. Its tree is the history page's own.
 */
export function ThemePreview({ palette, isDark }) {
  return (
    <div
      className={styles.window}
      style={{ ...paletteVariables(palette), colorScheme: isDark ? 'dark' : 'light' }}
      aria-hidden
    >
      <div className={styles.titleBar}>
        <span className={styles.dots}>
          <span />
          <span />
          <span />
        </span>
        <span className={styles.tab}>gitty-up</span>
      </div>
      <div className={styles.body}>
        <div className={styles.sidebar}>
          <div className={styles.heading}>Branches</div>
          <ul className={styles.branches}>
            {BRANCHES.map(({ name, icon, depth, selected }) => (
              <li
                key={name}
                className={clsx(
                  styles.branch,
                  icon === 'current' && styles.currentBranch,
                  selected && styles.selectedBranch,
                )}
                style={{ '--branch-depth': depth }}
              >
                {BRANCH_ICONS[icon]}
                <span className={styles.branchName}>{name}</span>
              </li>
            ))}
          </ul>
          <div className={styles.heading}>Remotes</div>
          <ul className={styles.branches}>
            <li className={styles.branch}>
              <CloudOutlined />
              <span className={styles.branchName}>origin</span>
            </li>
          </ul>
        </div>
        <ol className={styles.history}>
          {COMMITS.map((commit, index) => (
            <PreviewRow key={commit.hash} commit={commit} row={GRAPH.rows[index]} />
          ))}
        </ol>
      </div>
    </div>
  );
}

import {
  DisconnectOutlined,
  PlusOutlined,
  SearchOutlined,
  SortAscendingOutlined,
} from '@ant-design/icons';
import { Button, Collapse, Dropdown, Input, Spin } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Tooltip } from '../../components/Tooltip.jsx';
import {
  useBranches,
  useSpanningBranches,
  useStashes,
  useTags,
  useWorktrees,
} from '../../queries/git.js';
import { TextHelper } from '../../utils/TextHelper.js';
import { useStoredState } from '../../utils/useStoredState.js';
import { BRANCH_SORTS, buildBranchTree, sortBranches } from './branchTree.js';
import { BranchTree, useFolderChoices } from './BranchTree.jsx';
import { CommitHelper } from './CommitHelper.js';
import { useRepositoryContext } from './RepositoryContext.js';
import { SpanningBranchList } from './SpanningBranchList.jsx';
import { StashList } from './StashList.jsx';
import { TagHelper } from './TagHelper.js';
import { TagList } from './TagList.jsx';
import { useBranchSort } from './useBranchSort.js';
import { WorktreeList } from './WorktreeList.jsx';
import styles from './BranchSidebar.module.css';

const SORT_ITEMS = BRANCH_SORTS.map(({ value, label, hint }) => ({
  key: value,
  label,
  title: hint,
}));

const HIDE_GONE_KEY = 'gitty-up.hide-gone-branches';
const OPEN_SECTIONS_KEY = 'gitty-up.sidebar-open-sections';
const DEFAULT_OPEN_SECTIONS = ['local', 'remote', 'spanning', 'stashes', 'worktrees'];
const isSectionList = (value) =>
  Array.isArray(value) && value.every((key) => typeof key === 'string');

function filterBranches(branches, filter) {
  return branches.filter((branch) => TextHelper.includesIgnoringCase(branch.name, filter));
}

/** A branch whose upstream was deleted. The checked out one always shows, gone or not. */
const isHideableGone = (branch) => branch.upstreamGone && !branch.isCurrent;

function GoneToggle({ hidden, goneCount, onChange }) {
  const hint = hidden
    ? `Show branches whose upstream is gone (${goneCount} hidden)`
    : 'Hide branches whose upstream is gone';
  return (
    <Tooltip title={hint}>
      <Button
        icon={<DisconnectOutlined />}
        aria-label={hint}
        aria-pressed={hidden}
        color={hidden ? 'primary' : 'default'}
        variant={hidden ? 'filled' : 'outlined'}
        onClick={() => onChange(!hidden)}
      />
    </Tooltip>
  );
}

function SortMenu({ sort, onChange }) {
  return (
    <Tooltip title="Sort branches">
      {/* The dropdown needs the button itself, so the tooltip wraps it from out here. */}
      <span>
        <Dropdown
          menu={{
            items: SORT_ITEMS,
            selectable: true,
            selectedKeys: [sort],
            onClick: ({ key }) => onChange(key),
          }}
          trigger={['click']}
        >
          <Button icon={<SortAscendingOutlined />} aria-label="Sort branches" />
        </Dropdown>
      </span>
    </Tooltip>
  );
}

/** Tags the checked out commit. Any other is tagged from its own menu in the history. */
function CreateTagButton({ onOpen }) {
  const { status, openDialog, isBusy } = useRepositoryContext();
  const hash = status.headHash;
  const shortHash = CommitHelper.shortHash(hash);
  return (
    <Tooltip title={hash ? `Create a tag on ${shortHash}, the checked out commit` : 'No commit to tag yet'}>
      {/* The heading would open or close its section on a click, or on Enter and Space. */}
      <span
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <Button
          type="text"
          size="small"
          className={styles.sectionAction}
          icon={<PlusOutlined />}
          aria-label="Create tag"
          disabled={isBusy || !hash}
          onClick={() => {
            onOpen();
            openDialog('createTag', { hash, shortHash });
          }}
        />
      </span>
    </Tooltip>
  );
}

export function BranchSidebar({ resizeHandle }) {
  const { repository, status } = useRepositoryContext();
  const { data: branches, isPending } = useBranches(repository.id);
  const { data: stashes = [] } = useStashes(repository.id);
  const { data: worktrees = [] } = useWorktrees(repository.id);
  const { data: allTags = [] } = useTags(repository.id, { enabled: !repository.isMono });
  const { data: spanningBranches = [] } = useSpanningBranches(repository.id, {
    enabled: Boolean(repository.isMono),
  });
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useBranchSort();
  // One setting for the whole app, like the sort.
  const [hideGone, setHideGone] = useStoredState(HIDE_GONE_KEY, false, {
    isValid: (value) => typeof value === 'boolean',
  });
  // Which sections are open is one choice for every repository, kept between sessions.
  const [openSections, setOpenSections] = useStoredState(
    OPEN_SECTIONS_KEY,
    DEFAULT_OPEN_SECTIONS,
    { isValid: isSectionList },
  );
  const [folderChoices, setFolderOpen] = useFolderChoices(repository.id);
  const [searchParams] = useSearchParams();
  const selectedRef = searchParams.get('focus') ?? searchParams.get('ref');

  const matchingLocal = filterBranches(branches?.local ?? [], filter);
  const goneCount = matchingLocal.filter(isHideableGone).length;
  const local = sortBranches(
    hideGone ? matchingLocal.filter((branch) => !isHideableGone(branch)) : matchingLocal,
    sort,
  );
  const remote = sortBranches(filterBranches(branches?.remote ?? [], filter), sort);
  const spanning = filterBranches(spanningBranches, filter);
  const tags = TagHelper.filter(allTags, filter);

  // Counted before filtering, or the folders would come and go while typing.
  const showRemotes = new Set(branches?.remote.map(({ remote: name }) => name)).size > 1;

  const renderBranches = (list, kind) => {
    if (list.length === 0) return <p className={styles.empty}>No branches</p>;
    return (
      <BranchTree
        nodes={buildBranchTree(list, { showRemotes })}
        kind={kind}
        selectedRef={selectedRef}
        // A match inside a closed folder would otherwise look like no match at all.
        showAll={Boolean(filter.trim())}
        folderChoices={folderChoices}
        onFolderToggle={setFolderOpen}
      />
    );
  };

  const sections = [
    {
      key: 'local',
      label:
        hideGone && goneCount > 0
          ? `Local (${local.length}, ${goneCount} gone hidden)`
          : `Local (${local.length})`,
      children: renderBranches(local, 'local'),
    },
    // A mono repo also has the branches only some of its repositories have.
    ...(repository.isMono
      ? [
          {
            key: 'spanning',
            label: `Across some repositories (${spanning.length})`,
            children: <SpanningBranchList branches={spanning} />,
          },
        ]
      : []),
    {
      key: 'remote',
      label: `Remote (${remote.length})`,
      children: renderBranches(remote, 'remote'),
    },
    // Tags, stashes and worktrees stay with each repository's own tab in a mono repo.
    ...(repository.isMono
      ? []
      : [
          {
            key: 'stashes',
            label: `Stashes (${stashes.length})`,
            children: <StashList stashes={stashes} />,
          },
          {
            key: 'tags',
            label: `Tags (${tags.length})`,
            children: <TagList tags={tags} filtered={allTags.length > 0} />,
            // Opens the section too, so that the new tag shows, with its menu to push it.
            extra: (
              <CreateTagButton
                onOpen={() => setOpenSections([...new Set([...openSections, 'tags'])])}
              />
            ),
          },
          {
            key: 'worktrees',
            label: `Worktrees (${worktrees.length})`,
            children: <WorktreeList worktrees={worktrees} />,
          },
        ]),
  ];

  return (
    <aside className={styles.sidebar} aria-label="Branches and stashes">
      <div className={styles.header}>
        <Input
          allowClear
          prefix={<SearchOutlined />}
          placeholder="Filter branches"
          aria-label="Filter branches"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
        <GoneToggle hidden={hideGone} goneCount={goneCount} onChange={setHideGone} />
        <SortMenu sort={sort} onChange={setSort} />
      </div>
      {status.mono && (
        <p className={styles.monoNote}>
          Only branches every repository here has. The rest are in each repository&apos;s own
          tab.
        </p>
      )}
      <div className={styles.body}>
        {isPending ? (
          <Spin className="centered" />
        ) : (
          <Collapse
            ghost
            size="small"
            activeKey={openSections}
            onChange={(keys) => {
              // A section this repository doesn't show, such as a mono repo's, keeps its choice.
              const shown = new Set(sections.map(({ key }) => key));
              const kept = openSections.filter((key) => !shown.has(key));
              setOpenSections([...new Set([...kept, ...[keys].flat()])]);
            }}
            items={sections}
          />
        )}
      </div>
      {resizeHandle}
    </aside>
  );
}

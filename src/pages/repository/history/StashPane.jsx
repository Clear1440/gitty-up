import { CloseOutlined, DownOutlined, MoreOutlined, WarningOutlined } from '@ant-design/icons';
import { Alert, Button, Dropdown, Empty, Spin } from 'antd';
import { useMemo, useState } from 'react';
import { RelativeTime } from '../../../components/RelativeTime.jsx';
import {
  useStashDetails,
  useStashDiff,
  useStashImage,
  useStashes,
} from '../../../queries/git.js';
import { ImageHelper } from '../../../utils/ImageHelper.js';
import { DiffContent, DiffViewToggle, EmptyDiff, useDiffViewMode } from '../diff/DiffContent.jsx';
import { parseDiff } from '../diff/diffRows.js';
import { DiffScroller } from '../diff/DiffScroller.jsx';
import { ImageDiff } from '../diff/ImageDiff.jsx';
import { FileSection } from '../FileSection.jsx';
import { useRepositoryContext } from '../RepositoryContext.js';
import { RepositoryTag } from '../RepositoryTag.jsx';
import { StatusHelper } from '../StatusHelper.js';
import { useRestoreStash } from '../useRestoreStash.js';
import { useStashMenu, useStashPartMenu } from '../useStashMenu.js';
import styles from './CommitPane.module.css';
import { FilesAndDiff } from './FilesAndDiff.jsx';
import stashStyles from './StashPane.module.css';

function StashTextDiff({ hash, file }) {
  const { repository } = useRepositoryContext();
  const { view, changeView, fullFile, ignoreWhitespace } = useDiffViewMode();
  const { path, originalPath, untracked } = file;
  const { data, error, isPending } = useStashDiff(
    repository.id,
    hash,
    { path, originalPath, untracked },
    { fullFile, ignoreWhitespace },
  );
  const hunks = useMemo(() => parseDiff(data?.diff ?? ''), [data]);

  const renderContent = () => {
    if (isPending) return <Spin className="centered" />;
    if (error) return <Alert type="error" showIcon title={error.message} />;
    if (!data.diff.trim()) return <EmptyDiff ignoreWhitespace={ignoreWhitespace} />;
    return <DiffContent diff={data.diff} hunks={hunks} view={view} />;
  };

  return (
    <>
      <div className={styles.toolbar}>
        <DiffViewToggle view={view} onChange={changeView} />
      </div>
      <DiffScroller>{renderContent()}</DiffScroller>
    </>
  );
}

function StashImage({ hash, file }) {
  const { repository } = useRepositoryContext();
  const query = useStashImage(repository.id, hash, file);
  return (
    <DiffScroller>
      <ImageDiff query={query} />
    </DiffScroller>
  );
}

function StashFileDiff({ hash, file }) {
  return ImageHelper.isImage(file.path) ? (
    <StashImage hash={hash} file={file} />
  ) : (
    <StashTextDiff hash={hash} file={file} />
  );
}

const fileKey = ({ path, untracked }) => `${untracked ? 'untracked' : 'tracked'}:${path}`;

function StashBody({ hash }) {
  const { repository } = useRepositoryContext();
  const { data, error, isPending } = useStashDetails(repository.id, hash);
  const [selectedKey, setSelectedKey] = useState(null);

  if (isPending) return <Spin className="centered" />;
  if (error) return <Alert type="error" showIcon title={error.message} />;

  const { files } = data;
  const tracked = files.filter((file) => !file.untracked);
  const untracked = files.filter((file) => file.untracked);
  const file = files.find((candidate) => fileKey(candidate) === selectedKey) ?? files[0];
  if (!file) return <Empty className="centered" description="This stash holds no changes" />;

  const section = (title, list) => (
    <FileSection
      title={title}
      files={list}
      isSelected={(candidate) => fileKey(candidate) === fileKey(file)}
      onSelect={(candidate) => setSelectedKey(fileKey(candidate))}
      renderActions={() => null}
    />
  );

  return (
    <FilesAndDiff
      files={
        <>
          {section('Changed', tracked)}
          {section('Untracked', untracked)}
        </>
      }
    >
      <StashFileDiff hash={hash} file={file} />
    </FilesAndDiff>
  );
}

function StashActions({ stash }) {
  const { status, isBusy } = useRepositoryContext();
  const restore = useRestoreStash();
  const items = useStashMenu(stash);
  const blocked = StatusHelper.isBlocked(status, isBusy);

  return (
    <div className={stashStyles.actions}>
      <Button size="small" disabled={blocked} onClick={() => restore('stashApply', stash)}>
        Apply
      </Button>
      <Button size="small" disabled={blocked} onClick={() => restore('stashPop', stash)}>
        Pop
      </Button>
      <Dropdown menu={{ items }} trigger={['click']}>
        <Button size="small" icon={<MoreOutlined />} aria-label="More stash actions" />
      </Dropdown>
    </div>
  );
}

/** Where a repository in a mono repo's stash has gone, if it is on another branch now. */
function MovedTo({ repository: { currentBranch, onDifferentBranch } }) {
  if (!onDifferentBranch) return null;
  return (
    <span className={stashStyles.moved}>
      <WarningOutlined /> {currentBranch ? `now on ${currentBranch}` : 'not on a branch'}
    </span>
  );
}

/**
 * The repositories a mono repo's stash is in. Each of a grouped stash's has a menu to
 * restore or delete only its part.
 */
function StashParts({ stash }) {
  const partItems = useStashPartMenu(stash);
  if (!stash.isGroup) {
    const [repository] = stash.repositories;
    return (
      <div className={stashStyles.parts}>
        <RepositoryTag name={repository.name} />
        <code className={styles.hash}>{repository.ref}</code>
        <MovedTo repository={repository} />
      </div>
    );
  }
  return (
    <ul className={stashStyles.parts} aria-label="Repositories in this stash">
      {stash.repositories.map((repository) => (
        <li key={repository.id}>
          <Dropdown menu={{ items: partItems(repository) }} trigger={['click']}>
            <button
              type="button"
              className={stashStyles.part}
              aria-label={`Actions for the stash in ${repository.name}`}
              title={repository.ref}
            >
              <RepositoryTag name={repository.name} />
              <MovedTo repository={repository} />
              <DownOutlined className={stashStyles.caret} />
            </button>
          </Dropdown>
        </li>
      ))}
    </ul>
  );
}

/** A stash's files and diffs. Mount it with a key per stash, to reset the chosen file. */
export function StashPane({ hash, onClose, resizeHandle }) {
  const { repository } = useRepositoryContext();
  const { data: stashes, isPending } = useStashes(repository.id);
  const stash = stashes?.find((candidate) => candidate.hash === hash);

  const renderContent = () => {
    if (isPending) return <Spin className="centered" />;
    // Popped or deleted since, perhaps from a terminal.
    if (!stash) return <Empty className="centered" description="This stash is gone" />;
    return (
      <>
        <header className={styles.header}>
          <h3 className={styles.subject}>{stash.message}</h3>
          <p className={styles.meta}>
            Stash{stash.branch && ` on ${stash.branch}`} · <RelativeTime date={stash.date} />
            {!stash.repositories && (
              <>
                {' '}
                · <code className={styles.hash}>{stash.ref}</code>
              </>
            )}
          </p>
          {stash.repositories && <StashParts stash={stash} />}
          <StashActions stash={stash} />
        </header>
        <StashBody hash={hash} />
      </>
    );
  };

  return (
    <aside className={styles.pane} aria-label="Stash details">
      <Button
        className={styles.close}
        type="text"
        size="small"
        icon={<CloseOutlined />}
        aria-label="Close stash details"
        onClick={onClose}
      />
      {renderContent()}
      {resizeHandle}
    </aside>
  );
}

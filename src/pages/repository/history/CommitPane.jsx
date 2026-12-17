import { CloseOutlined, ExportOutlined, GithubOutlined, GitlabOutlined } from '@ant-design/icons';
import { Alert, Button, Empty, Spin } from 'antd';
import { useMemo, useState } from 'react';
import { RelativeTime } from '../../../components/RelativeTime.jsx';
import { Tooltip } from '../../../components/Tooltip.jsx';
import {
  useCommitDetails,
  useCommitDiff,
  useCommitImage,
  useCommitLink,
} from '../../../queries/git.js';
import { ImageHelper } from '../../../utils/ImageHelper.js';
import { LinkHelper } from '../../../utils/LinkHelper.js';
import { CommitHelper } from '../CommitHelper.js';
import { DiffContent, DiffViewToggle, EmptyDiff, useDiffViewMode } from '../diff/DiffContent.jsx';
import { parseDiff } from '../diff/diffRows.js';
import { DiffScroller } from '../diff/DiffScroller.jsx';
import { ImageDiff } from '../diff/ImageDiff.jsx';
import { FileSection } from '../FileSection.jsx';
import { useRepositoryContext } from '../RepositoryContext.js';
import { RepositoryTag } from '../RepositoryTag.jsx';
import styles from './CommitPane.module.css';
import { FilesAndDiff } from './FilesAndDiff.jsx';
import stashStyles from './StashPane.module.css';
import { useFileMenu } from './useFileMenu.js';

function CommitTextDiff({ hash, file }) {
  const { repository } = useRepositoryContext();
  const { view, changeView, fullFile, ignoreWhitespace } = useDiffViewMode();
  const { path, originalPath } = file;
  const { data, error, isPending } = useCommitDiff(
    repository.id,
    hash,
    { path, originalPath },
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
      <DiffScroller showRuler={fullFile}>{renderContent()}</DiffScroller>
    </>
  );
}

function CommitImage({ hash, file }) {
  const { repository } = useRepositoryContext();
  const query = useCommitImage(repository.id, hash, file);
  return (
    <DiffScroller>
      <ImageDiff query={query} />
    </DiffScroller>
  );
}

function CommitFileDiff({ hash, file }) {
  return ImageHelper.isImage(file.path) ? (
    <CommitImage hash={hash} file={file} />
  ) : (
    <CommitTextDiff hash={hash} file={file} />
  );
}

function CommitBody({ commit }) {
  const [selectedPath, setSelectedPath] = useState(null);
  const { copyItems } = useFileMenu();
  const { files } = commit;
  const file = files.find(({ path }) => path === selectedPath) ?? files[0];

  if (!file) return <Empty className="centered" description="This commit changed no files" />;

  return (
    <FilesAndDiff
      files={
        <FileSection
          title="Files"
          files={files}
          isSelected={({ path }) => path === file.path}
          onSelect={({ path }) => setSelectedPath(path)}
          renderActions={() => null}
          getMenuItems={(row) => copyItems([row])}
        />
      }
    >
      <CommitFileDiff hash={commit.hash} file={file} />
    </FilesAndDiff>
  );
}

const HOST_ICONS = { GitHub: GithubOutlined, GitLab: GitlabOutlined };

/**
 * Opens the commit on its remote's website. Greyed out until it is pushed, as the page
 * would not be found, and left out for remotes on no host Gitty Up knows.
 */
function OpenOnHostButton({ hash }) {
  const { repository } = useRepositoryContext();
  const { data: link } = useCommitLink(repository.id, hash);
  if (!link) return null;

  const Icon = HOST_ICONS[link.hostName] ?? ExportOutlined;
  const button = (
    <Button
      size="small"
      icon={<Icon />}
      disabled={!link.pushed}
      onClick={() => LinkHelper.openExternal(link.url)}
    >
      Open on {link.hostName}
    </Button>
  );
  return (
    <div className={stashStyles.actions}>
      {link.pushed ? (
        button
      ) : (
        // A disabled button fires no hover events, so a wrapper carries the tooltip.
        <Tooltip title={`Not on ${link.remote} yet. Push it to see it on ${link.hostName}.`}>
          <span>{button}</span>
        </Tooltip>
      )}
    </div>
  );
}

/** A commit's details and diffs. Mount it with a key per commit, to reset the chosen file. */
export function CommitPane({ hash, onClose, resizeHandle }) {
  const { repository } = useRepositoryContext();
  const { data: commit, error, isPending } = useCommitDetails(repository.id, hash);

  const renderContent = () => {
    if (isPending) return <Spin className="centered" />;
    if (error) return <Alert type="error" showIcon title={error.message} />;

    // The subject is the first paragraph of the message, and the rest is the body.
    const body = commit.message.slice(commit.subject.length).trim();
    return (
      <>
        <header className={styles.header}>
          <h3 className={styles.subject}>{commit.subject}</h3>
          {body && <p className={styles.body}>{body}</p>}
          <p className={styles.meta}>
            {commit.repository && (
              <>
                <RepositoryTag name={commit.repository} /> ·{' '}
              </>
            )}
            {commit.author} · <RelativeTime date={commit.date} /> ·{' '}
            <code className={styles.hash} title={commit.hash}>
              {commit.shortHash}
            </code>
          </p>
          {CommitHelper.isMerge(commit) && (
            <p className={styles.meta}>Merge commit, compared with its first parent.</p>
          )}
          <OpenOnHostButton hash={commit.hash} />
        </header>
        <CommitBody commit={commit} />
      </>
    );
  };

  return (
    <aside className={styles.pane} aria-label="Commit details">
      <Button
        className={styles.close}
        type="text"
        size="small"
        icon={<CloseOutlined />}
        aria-label="Close commit details"
        onClick={onClose}
      />
      {renderContent()}
      {resizeHandle}
    </aside>
  );
}

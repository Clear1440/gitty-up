import { Alert, Button, Empty, Spin } from 'antd';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDiff, useImage } from '../../queries/git.js';
import { ImageHelper } from '../../utils/ImageHelper.js';
import { ListHelper } from '../../utils/ListHelper.js';
import { SetHelper } from '../../utils/SetHelper.js';
import { TextHelper } from '../../utils/TextHelper.js';
import { DiffContent, DiffViewToggle, EmptyDiff, useDiffViewMode } from './diff/DiffContent.jsx';
import { scrollToFirstChange } from './diff/changeRuns.js';
import { DiffScroller } from './diff/DiffScroller.jsx';
import { parseDiff, selectableIds } from './diff/diffRows.js';
import { ImageDiff } from './diff/ImageDiff.jsx';
import { useRepositoryContext } from './RepositoryContext.js';
import styles from './DiffView.module.css';

const NO_SELECTION = new Set();

function ImageView({ file }) {
  const { repository } = useRepositoryContext();
  const query = useImage(repository.id, file);
  return (
    <div className={styles.column}>
      <DiffScroller>
        <ImageDiff query={query} />
      </DiffScroller>
    </div>
  );
}

function TextDiffView({ file }) {
  const { repository, run, isBusy } = useRepositoryContext();
  const { view, changeView, fullFile, ignoreWhitespace } = useDiffViewMode();
  const { data, error, isPending } = useDiff(repository.id, file, { fullFile, ignoreWhitespace });
  const hash = data?.hash;

  const hunks = useMemo(() => parseDiff(data?.diff ?? ''), [data]);
  const orderedIds = useMemo(() => selectableIds(hunks), [hunks]);

  // A file opens at its first change, which with the whole file on show can be far down it.
  // Staging some of it changes the diff, but must leave the view where the user had it.
  const scrollerRef = useRef(null);
  const isLoaded = data !== undefined;
  useLayoutEffect(() => {
    if (isLoaded) scrollToFirstChange(scrollerRef.current);
  }, [isLoaded, file?.path, file?.staged, fullFile]);

  // Tied to one exact diff, since line ids mean nothing in any other. None can be made
  // while whitespace is ignored, as that diff's lines don't match the file.
  const [selection, setSelection] = useState({ hash: null, ids: NO_SELECTION });
  const selected = selection.hash === hash && !ignoreWhitespace ? selection.ids : NO_SELECTION;
  const rangeStart = useRef(null);

  /** Selects or clears a line. `extendRange` (shift) selects every line since the last one. */
  const toggleLine = useCallback(
    (id, extendRange) => {
      setSelection((current) => {
        const previous = current.hash === hash ? current.ids : NO_SELECTION;
        const from = orderedIds.indexOf(rangeStart.current);
        if (extendRange && from !== -1) {
          const range = ListHelper.sliceBetween(orderedIds, from, orderedIds.indexOf(id));
          return { hash, ids: SetHelper.addAll(previous, range) };
        }
        return { hash, ids: SetHelper.toggle(previous, id) };
      });
      rangeStart.current = id;
    },
    [hash, orderedIds],
  );

  const clearSelection = useCallback(() => setSelection({ hash, ids: NO_SELECTION }), [hash]);

  const applyLines = useCallback(
    (lines) => run('stageLines', { ...file, fullFile, hash, lines }),
    [run, file, fullFile, hash],
  );

  const verb = file?.staged ? 'Unstage' : 'Stage';

  // Only unstaged changes can be thrown away here: staged ones are unstaged first. There
  // is no need to ask first, as the toast it leaves, and Ctrl+Z, bring the lines back.
  const canDiscard = Boolean(file) && !file.staged;
  const discardLines = useCallback(
    (lines) => run('discardLines', { ...file, fullFile, hash, lines }),
    [run, file, fullFile, hash],
  );

  const renderContent = () => {
    if (!file) return <Empty className="centered" description="Select a file to see its changes" />;
    if (isPending) return <Spin className="centered" />;
    if (error) return <Alert type="error" showIcon title={error.message} />;
    if (!data.diff.trim()) return <EmptyDiff ignoreWhitespace={ignoreWhitespace} />;
    return (
      <DiffContent
        diff={data.diff}
        hunks={hunks}
        view={view}
        selected={selected}
        onToggle={toggleLine}
        hunkLabel={`${verb} hunk`}
        lineLabel={verb}
        disabled={isBusy}
        onApply={applyLines}
        onDiscard={canDiscard ? discardLines : undefined}
        onClearSelection={clearSelection}
      />
    );
  };

  return (
    <div className={styles.column}>
      {file && (
        <div className={styles.toolbar}>
          <DiffViewToggle view={view} onChange={changeView} />
          {selected.size > 0 && (
            <div className={styles.selectionActions}>
              <Button
                size="small"
                type="text"
                onClick={clearSelection}
              >
                Clear
              </Button>
              {canDiscard && (
                <Button
                  size="small"
                  danger
                  disabled={isBusy}
                  onClick={() => discardLines([...selected])}
                >
                  Discard {TextHelper.countOf(selected.size, 'line')}
                </Button>
              )}
              <Button
                size="small"
                type="primary"
                disabled={isBusy}
                onClick={() => applyLines([...selected])}
              >
                {verb} {TextHelper.countOf(selected.size, 'line')}
              </Button>
            </div>
          )}
        </div>
      )}
      <DiffScroller ref={scrollerRef} showRuler={fullFile}>
        {renderContent()}
      </DiffScroller>
    </div>
  );
}

/** What changed in an uncommitted file, to stage or discard. Images show as pictures. */
export function DiffView({ file }) {
  return ImageHelper.isImage(file?.path) ? <ImageView file={file} /> : <TextDiffView file={file} />;
}

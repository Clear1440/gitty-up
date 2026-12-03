import {
  ArrowLeftOutlined,
  ArrowRightOutlined,
  BranchesOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  CloseOutlined,
  DoubleLeftOutlined,
  DoubleRightOutlined,
  DownOutlined,
  MergeOutlined,
  RedoOutlined,
  RollbackOutlined,
  UndoOutlined,
  UpOutlined,
} from '@ant-design/icons';
import { Button, Divider, Space } from 'antd';
import clsx from 'clsx';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Tooltip } from '../../../components/Tooltip.jsx';
import { KeyboardHelper } from '../../../utils/KeyboardHelper.js';
import { TextHelper } from '../../../utils/TextHelper.js';
import {
  acceptAllConflicts,
  applyAction,
  canPlaceBelow,
  describeResolution,
  differsFromMerged,
  isChunkDirty,
  isMergeable,
  startingState,
} from './conflictState.js';
import { detectEol, joinLines, merge3, splitLines } from './merge3.js';
import styles from './ConflictPage.module.css';

/** Where every chunk starts in each side's file, for line numbers. */
function lineStarts(chunks, side) {
  let line = 1;
  return chunks.map((chunk) => {
    const start = line;
    line += chunk[side].length;
    return start;
  });
}

/**
 * Whether the merged file ends in a newline: whatever a side changed it to, or where
 * neither did, as it was.
 */
function endsInNewline({ base, ours, theirs }) {
  const [b, o, t] = [base, ours, theirs].map((text) => splitLines(text).finalNewline);
  if (ours === null) return t;
  if (theirs === null) return o;
  return o === b ? t : o;
}

function prepare(conflict) {
  const [base, ours, theirs] = [conflict.base, conflict.ours, conflict.theirs].map(
    (text) => splitLines(text).lines,
  );
  const chunks = merge3(base, ours, theirs);
  return {
    chunks,
    starts: { ours: lineStarts(chunks, 'ours'), theirs: lineStarts(chunks, 'theirs') },
    eol: detectEol(conflict.working, conflict.ours, conflict.theirs),
    finalNewline: endsInNewline(conflict),
  };
}

/**
 * Directional icon showing existing lines on top and a curved arrow placing this side's
 * lines underneath them in the middle working file.
 */
function PlaceBelowIcon({ side }) {
  const fromLeft = side === 'ours';
  return (
    <span role="img" aria-hidden="true" className="anticon">
      <svg viewBox="0 0 16 16" width="1em" height="1em" fill="none">
        <rect
          x={fromLeft ? 4 : 2}
          y="2"
          width="10"
          height="3.2"
          rx="1"
          fill="currentColor"
          opacity="0.38"
        />
        {fromLeft ? (
          <>
            <path
              d="M3 4.5v4.8A2.2 2.2 0 0 0 5.2 11.5H13"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M10.5 8.8 13.2 11.5 10.5 14.2"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        ) : (
          <>
            <path
              d="M13 4.5v4.8a2.2 2.2 0 0 1-2.2 2.2H3"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M5.5 8.8 2.8 11.5 5.5 14.2"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}
      </svg>
    </span>
  );
}

const Lines = memo(function Lines({ lines, start }) {
  return lines.map((line, index) => (
    <div key={index} className={styles.line}>
      <span className={styles.lineNumber}>{start + index}</span>
      {/* An empty line still needs its height. */}
      <span className={styles.code}>{line || ' '}</span>
    </div>
  ));
});

/** A textarea that grows to fit its text, so the three panes scroll as one. */
function GrowingTextarea({ value, onChange, ...props }) {
  const ref = useRef(null);

  const fit = useCallback(() => {
    const textarea = ref.current;
    if (!textarea) return;
    textarea.style.height = '0px';
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, []);

  useLayoutEffect(fit, [value, fit]);

  // Lines wrap, so a change of width or font changes the height too.
  useEffect(() => {
    const textarea = ref.current;
    if (!textarea) return;
    document.fonts?.ready.then(fit);
    let width = textarea.clientWidth;
    const observer = new ResizeObserver(() => {
      if (textarea.clientWidth === width) return;
      width = textarea.clientWidth;
      fit();
    });
    observer.observe(textarea);
    return () => observer.disconnect();
  }, [fit]);

  return (
    <textarea
      ref={ref}
      rows={1}
      spellCheck={false}
      autoCapitalize="off"
      autoComplete="off"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      {...props}
    />
  );
}

function SideBadge({ pickOrder, bothPicked, dismissed }) {
  if (bothPicked && pickOrder >= 0) {
    return (
      <span className={clsx(styles.sideBadge, styles.orderBadge)}>
        {pickOrder === 0 ? '1st · top' : '2nd · below'}
      </span>
    );
  }
  if (dismissed) {
    return <span className={clsx(styles.sideBadge, styles.ignoredBadge)}>Ignored</span>;
  }
  return null;
}

function SideCell({ index, chunk, side, start, state, label, act, hoverIntent, onHoverIntent }) {
  const lines = chunk[side];
  const isConflict = chunk.kind === 'conflict';
  const changed = chunk.kind === side || chunk.kind === 'both';
  const picked = state.picks.includes(side);
  const dismissed = state.dismissed.includes(side);
  const pickOrder = state.picks.indexOf(side);
  const canBelow = canPlaceBelow(chunk, state, side);
  const isSolePick = picked && state.picks.length === 1 && !state.edited;
  const hasWorkingLines = Boolean(state.lines && state.lines.length > 0);
  const arrow = side === 'ours' ? <ArrowRightOutlined /> : <ArrowLeftOutlined />;

  const isHoveredBelow = hoverIntent?.side === side && hoverIntent.action === 'addBelow' && canBelow;
  const isHoveredDismiss = hoverIntent?.side === side && hoverIntent.action === 'dismiss' && !dismissed;

  const useLabel = isSolePick
    ? `Using ${label}'s lines`
    : picked
      ? `Use only ${label}'s lines (replace both)`
      : hasWorkingLines
        ? `Replace working file with ${label}'s lines`
        : `Use ${label}'s lines`;

  const placeBelowLabel =
    pickOrder === 1
      ? `${label}'s lines are placed below`
      : picked
        ? `${label}'s lines are already in the working file`
        : lines.length === 0
          ? `${label} has no lines to place below`
          : canBelow
            ? `Place ${label}'s lines below current working file`
            : `Place below (use the other side or type in the working file first)`;

  const dismissLabel = dismissed
    ? `Ignored — click to re-highlight ${label}'s changes`
    : `Don't use ${label}'s changes (unhighlight)`;

  const clearHover = () => onHoverIntent(null);

  const useButton = (
    <Tooltip title={useLabel}>
      <Button
        size="small"
        type={picked ? 'primary' : 'default'}
        className={clsx(styles.iconAction, picked && styles.pickedAction)}
        icon={picked ? <CheckOutlined /> : arrow}
        aria-label={useLabel}
        aria-pressed={picked}
        onMouseEnter={() => !isSolePick && onHoverIntent({ side, action: 'take' })}
        onMouseLeave={clearHover}
        onFocus={() => !isSolePick && onHoverIntent({ side, action: 'take' })}
        onBlur={clearHover}
        onClick={() => {
          clearHover();
          act('take', index, side);
        }}
      />
    </Tooltip>
  );

  const placeBelowButton = (
    <Tooltip title={placeBelowLabel}>
      <Button
        size="small"
        type={pickOrder === 1 ? 'primary' : 'default'}
        className={clsx(
          styles.iconAction,
          canBelow && styles.readyPlaceBelow,
          pickOrder === 1 && styles.placedBelowAction,
        )}
        icon={<PlaceBelowIcon side={side} />}
        aria-label={placeBelowLabel}
        aria-pressed={pickOrder === 1}
        disabled={!canBelow}
        onMouseEnter={() => canBelow && onHoverIntent({ side, action: 'addBelow' })}
        onMouseLeave={clearHover}
        onFocus={() => canBelow && onHoverIntent({ side, action: 'addBelow' })}
        onBlur={clearHover}
        onClick={() => {
          clearHover();
          act('addBelow', index, side);
        }}
      />
    </Tooltip>
  );

  const dismissButton = (
    <Tooltip title={dismissLabel}>
      <Button
        size="small"
        type="text"
        className={clsx(styles.iconAction, styles.dismissAction, dismissed && styles.dismissedAction)}
        icon={<CloseOutlined />}
        aria-label={dismissLabel}
        aria-pressed={dismissed}
        onMouseEnter={() => !dismissed && onHoverIntent({ side, action: 'dismiss' })}
        onMouseLeave={clearHover}
        onFocus={() => !dismissed && onHoverIntent({ side, action: 'dismiss' })}
        onBlur={clearHover}
        onClick={() => {
          clearHover();
          act('dismiss', index, side);
        }}
      />
    </Tooltip>
  );

  const badge = (
    <SideBadge pickOrder={pickOrder} bothPicked={state.picks.length === 2} dismissed={dismissed} />
  );

  return (
    <div
      className={clsx(
        styles.cell,
        styles.side,
        side === 'ours' ? styles.left : styles.right,
        isConflict && !dismissed && styles.conflictSide,
        isConflict && dismissed && styles.dismissedSide,
        changed && styles.changedSide,
        picked && styles.pickedSide,
        isHoveredBelow && styles.placeBelowSource,
        isHoveredDismiss && styles.dismissPreview,
      )}
    >
      {isConflict && (
        <div className={styles.chunkBar}>
          {side === 'ours' ? (
            <>
              {badge}
              <div className={styles.chunkActions}>
                {dismissButton}
                {placeBelowButton}
                {useButton}
              </div>
            </>
          ) : (
            <>
              <div className={styles.chunkActions}>
                {useButton}
                {placeBelowButton}
                {dismissButton}
              </div>
              {badge}
            </>
          )}
        </div>
      )}
      <div className={styles.lines}>
        <Lines lines={lines} start={start} />
        {lines.length === 0 && chunk.kind !== 'stable' && (
          <div className={styles.noLines}>No lines here</div>
        )}
      </div>
    </div>
  );
}

function MiddleCell({ index, chunk, state, labels, conflictNumber, act, hoverIntent }) {
  const isConflict = chunk.kind === 'conflict';
  const open = state.lines === null;
  const isEmptyResolved = isConflict && !open && state.lines.length === 0;
  const autoMerged = chunk.kind !== 'stable' && !isConflict;
  const dirty = isConflict && isChunkDirty(state);

  const showPlaceBelowCue =
    isConflict &&
    hoverIntent?.action === 'addBelow' &&
    canPlaceBelow(chunk, state, hoverIntent.side);

  const showReplaceCue =
    isConflict &&
    hoverIntent?.action === 'take' &&
    !open &&
    !(state.picks.length === 1 && state.picks[0] === hoverIntent.side && !state.edited);

  // A side's taller chunk leaves space under the text, and a click there edits it too.
  const focusEnd = (event) => {
    if (event.target !== event.currentTarget) return;
    const textarea = event.currentTarget.querySelector('textarea');
    if (!textarea) return;
    event.preventDefault();
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  };

  return (
    // The textarea inside is what keyboard users reach. This only widens its click target.
    <div
      data-chunk={index}
      onMouseDown={focusEnd}
      className={clsx(
        styles.cell,
        styles.middle,
        isConflict && (open ? styles.openConflict : styles.resolvedConflict),
        autoMerged && styles.autoMerged,
        showPlaceBelowCue && styles.placeBelowTarget,
        showReplaceCue && styles.replaceTarget,
      )}
    >
      {isConflict && (
        <div className={styles.chunkBar}>
          <span className={styles.conflictTag}>#{conflictNumber}</span>
          <span className={styles.chunkStatus} title={describeResolution(state, labels)}>
            {describeResolution(state, labels)}
          </span>
          {dirty && (
            <Tooltip title="Reset this conflict">
              <Button
                size="small"
                type="text"
                className={styles.iconAction}
                icon={<RollbackOutlined />}
                aria-label="Reset this conflict"
                onClick={() => act('reset', index)}
              />
            </Tooltip>
          )}
        </div>
      )}
      <GrowingTextarea
        className={clsx(styles.editor, isEmptyResolved && styles.emptyEditor)}
        aria-label={`Working file, part ${index + 1}`}
        placeholder={
          open
            ? 'Unresolved — pick a side or type here'
            : isEmptyResolved
              ? 'Empty (no lines)'
              : undefined
        }
        value={state.lines?.join('\n') ?? ''}
        onChange={(text) => act('edit', index, text)}
      />
      {showPlaceBelowCue && (
        <div className={styles.placeBelowCue} aria-hidden="true">
          <span className={styles.placeBelowLine} />
          <span className={styles.placeBelowPill}>
            <PlaceBelowIcon side={hoverIntent.side} />
            <span>Place {labels[hoverIntent.side]} below</span>
          </span>
          <span className={styles.placeBelowLine} />
        </div>
      )}
    </div>
  );
}

/** One chunk across the three panes. Rows share a grid, so each side stays level. */
const ChunkRow = memo(function ChunkRow({
  index,
  chunk,
  starts,
  state,
  labels,
  conflictNumber,
  act,
}) {
  const [hoverIntent, setHoverIntent] = useState(null);

  return (
    <>
      <SideCell
        index={index}
        chunk={chunk}
        side="ours"
        start={starts.ours[index]}
        state={state}
        label={labels.ours}
        act={act}
        hoverIntent={hoverIntent}
        onHoverIntent={setHoverIntent}
      />
      <MiddleCell
        index={index}
        chunk={chunk}
        state={state}
        labels={labels}
        conflictNumber={conflictNumber}
        act={act}
        hoverIntent={hoverIntent}
      />
      <SideCell
        index={index}
        chunk={chunk}
        side="theirs"
        start={starts.theirs[index]}
        state={state}
        label={labels.theirs}
        act={act}
        hoverIntent={hoverIntent}
        onHoverIntent={setHoverIntent}
      />
    </>
  );
});

const OPEN_DIALOG = '.ant-modal';

/**
 * Ctrl+Z (Cmd+Z) undoes, and Ctrl+Y or Ctrl+Shift+Z redoes. Gives 'undo', 'redo' or null.
 */
function readHistoryKey(event) {
  if (!KeyboardHelper.hasCommandKey(event) || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !event.shiftKey) return 'redo';
  return null;
}

/**
 * The working file's chunks with their undo history. `change` gets the current states
 * and gives the next. Changes with the same `group`, such as typing into one chunk,
 * undo together.
 */
function useStatesHistory(chunks) {
  const [history, setHistory] = useState(() => ({
    past: [],
    present: chunks.map(startingState),
    future: [],
    group: null,
  }));

  const update = useCallback((change, group = null) => {
    setHistory((current) => {
      const next = change(current.present);
      if (next === current.present) return current;
      const merges = group !== null && group === current.group;
      return {
        past: merges ? current.past : [...current.past, current.present],
        present: next,
        future: [],
        group,
      };
    });
  }, []);

  const undo = useCallback(() => {
    setHistory(({ past, present, future }) =>
      past.length === 0
        ? { past, present, future, group: null }
        : { past: past.slice(0, -1), present: past.at(-1), future: [present, ...future], group: null },
    );
  }, []);

  const redo = useCallback(() => {
    setHistory(({ past, present, future }) =>
      future.length === 0
        ? { past, present, future, group: null }
        : { past: [...past, present], present: future[0], future: future.slice(1), group: null },
    );
  }, []);

  return {
    states: history.present,
    update,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  };
}

/**
 * Three panes: the branch being merged into, the working file, and the branch being
 * merged in. The working file starts with every change that doesn't conflict already
 * taken, and can be edited freely.
 */
export function ConflictEditor({ conflict, isBusy, onSave, onCancel }) {
  const { chunks, starts, eol, finalNewline } = useMemo(() => prepare(conflict), [conflict]);
  const { states, update, undo, redo, canUndo, canRedo } = useStatesHistory(chunks);
  const scrollerRef = useRef(null);
  const lastJump = useRef(-1);

  /** Changes one chunk of the working file. See `applyAction` for what each `type` does. */
  const act = useCallback(
    (type, index, value) => {
      update(
        (current) => {
          const nextState = applyAction(type, chunks[index], current[index], value);
          if (nextState === current[index]) return current;
          return current.map((state, position) => (position === index ? nextState : state));
        },
        // A run of typing in one chunk undoes as one change, not a letter at a time.
        type === 'edit' ? `edit:${index}` : null,
      );
    },
    [chunks, update],
  );

  const acceptAll = (side) => {
    update((current) => acceptAllConflicts(chunks, current, side));
  };

  /** Puts back every change git merged from either side, leaving the conflicts as they are. */
  const acceptMergeable = () => {
    update((current) => {
      let changed = false;
      const next = current.map((state, index) => {
        if (isMergeable(chunks[index]) && differsFromMerged(chunks[index], state)) {
          changed = true;
          return startingState(chunks[index]);
        }
        return state;
      });
      return changed ? next : current;
    });
  };

  // Undo here is for the working file, not the latest commit as elsewhere in the app.
  useEffect(() => {
    const handleKeyDown = (event) => {
      const action = readHistoryKey(event);
      if (!action || document.querySelector(OPEN_DIALOG)) return;
      event.preventDefault();
      event.stopPropagation();
      if (action === 'undo') undo();
      else redo();
    };
    // Capturing, so the commit shortcut and a textarea's own undo never see the key.
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [undo, redo]);

  const { conflictIndexes, conflictNumbers } = useMemo(() => {
    const indexes = [];
    const numbers = new Map();
    chunks.forEach((chunk, index) => {
      if (chunk.kind === 'conflict') {
        indexes.push(index);
        numbers.set(index, indexes.length);
      }
    });
    return { conflictIndexes: indexes, conflictNumbers: numbers };
  }, [chunks]);

  const openIndexes = conflictIndexes.filter((index) => states[index].lines === null);
  const navTargets = openIndexes.length > 0 ? openIndexes : conflictIndexes;

  /** Scrolls a chunk to the middle of the view, and remembers it for conflict navigation. */
  const scrollToChunk = useCallback((index, behavior) => {
    lastJump.current = index;
    scrollerRef.current
      ?.querySelector(`[data-chunk="${index}"]`)
      ?.scrollIntoView({ block: 'center', behavior });
  }, []);

  const jumpConflict = (direction) => {
    if (navTargets.length === 0) return;
    const target =
      direction > 0
        ? (navTargets.find((index) => index > lastJump.current) ?? navTargets[0])
        : ([...navTargets].reverse().find((index) => index < lastJump.current) ?? navTargets.at(-1));
    if (target !== undefined) scrollToChunk(target, 'smooth');
  };

  // Start at the first conflict rather than the top of a long file.
  useEffect(() => {
    const first = chunks.findIndex((chunk) => chunk.kind === 'conflict');
    if (first > 0) scrollToChunk(first);
  }, [chunks, scrollToChunk]);

  const save = () => {
    const lines = states.flatMap((state) => state.lines ?? []);
    onSave(joinLines(lines, { eol, finalNewline }));
  };

  const hasConflicts = conflictIndexes.length > 0;
  const openCount = openIndexes.length;
  const hasMergeableChanges = chunks.some(
    (chunk, index) => isMergeable(chunk) && differsFromMerged(chunk, states[index]),
  );

  const acceptLeftLabel = `Accept all conflicts from ${conflict.labels.ours} (left)`;
  const acceptBothLabel =
    "Restore all non-conflicting changes from both sides (conflicts stay as they are)";
  const acceptRightLabel = `Accept all conflicts from ${conflict.labels.theirs} (right)`;

  return (
    <div className={styles.editorPage}>
      <div className={styles.toolbar}>
        <Space size="small" className={styles.toolbarGroup}>
          <Space.Compact size="small">
            <Tooltip title={acceptLeftLabel}>
              <Button
                size="small"
                icon={<DoubleRightOutlined />}
                aria-label={acceptLeftLabel}
                disabled={!hasConflicts}
                onClick={() => acceptAll('ours')}
              />
            </Tooltip>
            <Tooltip title={acceptBothLabel}>
              <Button
                size="small"
                icon={<MergeOutlined />}
                aria-label={acceptBothLabel}
                disabled={!hasMergeableChanges}
                onClick={acceptMergeable}
              />
            </Tooltip>
            <Tooltip title={acceptRightLabel}>
              <Button
                size="small"
                icon={<DoubleLeftOutlined />}
                aria-label={acceptRightLabel}
                disabled={!hasConflicts}
                onClick={() => acceptAll('theirs')}
              />
            </Tooltip>
          </Space.Compact>
        </Space>
        <div className={styles.summary}>
          <span className={styles.filePath} title={conflict.path}>
            {conflict.path}
          </span>
          {hasConflicts ? (
            <div className={styles.conflictNav}>
              <Tooltip
                title={openCount > 0 ? 'Jump to next open conflict' : 'Jump to next conflict'}
              >
                <button
                  type="button"
                  className={clsx(
                    styles.statusPill,
                    openCount > 0 ? styles.openPill : styles.donePill,
                  )}
                  onClick={() => jumpConflict(1)}
                >
                  {openCount === 0 && <CheckCircleOutlined />}
                  <span>
                    {openCount > 0
                      ? `${openCount} of ${TextHelper.countOf(conflictIndexes.length, 'conflict')} left`
                      : 'All conflicts resolved'}
                  </span>
                </button>
              </Tooltip>
              {conflictIndexes.length > 1 && (
                <Space.Compact size="small">
                  <Tooltip title={openCount > 0 ? 'Previous open conflict' : 'Previous conflict'}>
                    <Button
                      size="small"
                      type="text"
                      icon={<UpOutlined />}
                      aria-label={openCount > 0 ? 'Previous open conflict' : 'Previous conflict'}
                      onClick={() => jumpConflict(-1)}
                    />
                  </Tooltip>
                  <Tooltip title={openCount > 0 ? 'Next open conflict' : 'Next conflict'}>
                    <Button
                      size="small"
                      type="text"
                      icon={<DownOutlined />}
                      aria-label={openCount > 0 ? 'Next open conflict' : 'Next conflict'}
                      onClick={() => jumpConflict(1)}
                    />
                  </Tooltip>
                </Space.Compact>
              )}
            </div>
          ) : (
            <span className={clsx(styles.statusPill, styles.donePill)}>
              <CheckCircleOutlined />
              <span>No conflicting lines — ready to save</span>
            </span>
          )}
        </div>
        <Space size="small" className={styles.toolbarGroup}>
          <Tooltip title="Undo (Ctrl+Z)">
            <Button
              size="small"
              type="text"
              icon={<UndoOutlined />}
              aria-label="Undo"
              disabled={!canUndo}
              onClick={undo}
            />
          </Tooltip>
          <Tooltip title="Redo (Ctrl+Y)">
            <Button
              size="small"
              type="text"
              icon={<RedoOutlined />}
              aria-label="Redo"
              disabled={!canRedo}
              onClick={redo}
            />
          </Tooltip>
          <Divider orientation="vertical" className={styles.toolbarDivider} />
          <Tooltip title="Discard changes and go back">
            <Button size="small" onClick={onCancel}>
              Cancel
            </Button>
          </Tooltip>
          <Tooltip
            title={
              openCount > 0
                ? 'Resolve every conflict first'
                : 'Save merged file and mark conflict resolved'
            }
          >
            <Button
              size="small"
              type="primary"
              icon={<CheckOutlined />}
              disabled={openCount > 0 || isBusy}
              loading={isBusy}
              onClick={save}
            >
              Save &amp; resolve
            </Button>
          </Tooltip>
        </Space>
      </div>
      <div ref={scrollerRef} className={styles.scroller}>
        <div className={styles.grid}>
          <div className={clsx(styles.heading, styles.left)}>
            <span className={styles.headingLabel}>Branch merging to</span>
            <span className={styles.branch} title={conflict.labels.ours}>
              <BranchesOutlined className={styles.branchIcon} />
              {conflict.labels.ours}
            </span>
            {conflict.ours === null && <span className={styles.deleted}>deleted</span>}
          </div>
          <div className={clsx(styles.heading, styles.headingMiddle)}>
            <span className={styles.headingLabel}>Working file</span>
            <span className={styles.headingHint}>editable result</span>
          </div>
          <div className={clsx(styles.heading, styles.right)}>
            <span className={styles.headingLabel}>Branch merging from</span>
            <span className={styles.branch} title={conflict.labels.theirs}>
              <BranchesOutlined className={styles.branchIcon} />
              {conflict.labels.theirs}
            </span>
            {conflict.theirs === null && <span className={styles.deleted}>deleted</span>}
          </div>
          {chunks.map((chunk, index) => (
            <ChunkRow
              key={index}
              index={index}
              chunk={chunk}
              starts={starts}
              state={states[index]}
              labels={conflict.labels}
              conflictNumber={conflictNumbers.get(index)}
              act={act}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

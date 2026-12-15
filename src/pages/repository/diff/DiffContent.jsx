import { ColumnWidthOutlined } from '@ant-design/icons';
import { Button, Dropdown, Empty, Segmented } from 'antd';
import clsx from 'clsx';
import { useMemo, useState } from 'react';
import { Tooltip } from '../../../components/Tooltip.jsx';
import { useCopyToClipboard } from '../../../utils/useCopyToClipboard.js';
import { useStoredState } from '../../../utils/useStoredState.js';
import styles from '../DiffView.module.css';
import { HunkRow, LineRow, PairRow } from './DiffRows.jsx';
import { buildRows, shownRows, toDiffView } from './diffRows.js';
import { lineMenuItems } from './lineMenu.js';
import { annotateWordChanges } from './wordDiff.js';

const MAX_ROWS = 3_000;
const VIEW_STORAGE_KEY = 'gitty-up.diff-view';
const WHITESPACE_STORAGE_KEY = 'gitty-up.diff-ignore-whitespace';
const NO_SELECTION = new Set();

const CONTEXTS = [
  { value: 'hunk', label: 'Hunk' },
  { value: 'full', label: 'Full' },
];

const LAYOUTS = [
  { value: 'inline', label: 'Inline' },
  { value: 'split', label: 'Split' },
];

/**
 * How diffs show, remembered between sessions: `view.context` is just the hunks or the
 * full file, `view.layout` inline or side by side, and `view.ignoreWhitespace` whether
 * changes to spaces and tabs are left out. `changeView` takes any of them.
 */
export function useDiffViewMode() {
  const [stored, setStored] = useStoredState(VIEW_STORAGE_KEY, 'hunk');
  const [ignoreWhitespace, setIgnoreWhitespace] = useStoredState(WHITESPACE_STORAGE_KEY, false, {
    isValid: (value) => typeof value === 'boolean',
  });
  const layout = toDiffView(stored);
  const view = { ...layout, ignoreWhitespace };
  const changeView = ({ ignoreWhitespace: nextIgnore, ...change }) => {
    if (nextIgnore !== undefined) setIgnoreWhitespace(nextIgnore);
    if (Object.keys(change).length > 0) setStored({ ...layout, ...change });
  };
  // Only hunk context shows git's hunks. The full file needs every line to lay out.
  return { view, changeView, fullFile: view.context === 'full', ignoreWhitespace };
}

function WhitespaceToggle({ ignored, onChange }) {
  return (
    <Tooltip title={ignored ? 'Show whitespace changes' : 'Ignore whitespace changes'}>
      <Button
        size="small"
        icon={<ColumnWidthOutlined />}
        aria-label="Ignore whitespace"
        aria-pressed={ignored}
        color={ignored ? 'primary' : 'default'}
        variant={ignored ? 'filled' : 'outlined'}
        onClick={() => onChange(!ignored)}
      />
    </Tooltip>
  );
}

export function DiffViewToggle({ view, onChange }) {
  return (
    <span className={styles.viewToggles}>
      <Segmented
        size="small"
        aria-label="Diff context"
        options={CONTEXTS}
        value={view.context}
        onChange={(context) => onChange({ context })}
      />
      <Segmented
        size="small"
        aria-label="Diff layout"
        options={LAYOUTS}
        value={view.layout}
        onChange={(layout) => onChange({ layout })}
      />
      <WhitespaceToggle
        ignored={Boolean(view.ignoreWhitespace)}
        onChange={(ignoreWhitespace) => onChange({ ignoreWhitespace })}
      />
    </span>
  );
}

/**
 * In place of a diff with nothing in it. With whitespace ignored, that is almost always
 * a file whose only changes are to spaces and tabs.
 */
export function EmptyDiff({ ignoreWhitespace }) {
  return (
    <Empty
      className="centered"
      description={
        ignoreWhitespace
          ? 'Only whitespace changed. Turn off Ignore whitespace to see it.'
          : 'No text changes'
      }
    />
  );
}

/**
 * Why single lines and hunks can't be staged from a diff that ignores whitespace: its
 * lines no longer match the file, so a patch built from them could go wrong.
 */
function whitespaceBlockReason(verb, canDiscard) {
  const verbs = canDiscard ? `${verb.toLowerCase()} or discard` : verb.toLowerCase();
  return (
    "Whitespace is ignored, so these lines don't match the file. " +
    `Turn off Ignore whitespace to ${verbs} single lines and hunks.`
  );
}

function TruncationNotice({ start = 0, total }) {
  if (total <= MAX_ROWS) return null;
  const end = Math.min(start + MAX_ROWS, total);
  return (
    <p className={styles.truncated}>
      {start === 0
        ? `Showing the first ${end.toLocaleString()} of ${total.toLocaleString()} lines.`
        : `Showing lines ${(start + 1).toLocaleString()} to ${end.toLocaleString()} of ${total.toLocaleString()}, around the first change.`}
    </p>
  );
}

/** For diffs with no parsed lines, such as a binary file or a conflict. */
function PlainDiff({ diff }) {
  const lines = diff.split('\n');
  const firstHunk = lines.findIndex((line) => line.startsWith('@@'));
  const body = firstHunk === -1 ? lines : lines.slice(firstHunk);

  return (
    <>
      <pre className={styles.diff}>
        {body.slice(0, MAX_ROWS).map((line, index) => (
          <div key={index} className={styles.plainLine}>
            {line || ' '}
          </div>
        ))}
      </pre>
      <TruncationNotice total={body.length} />
    </>
  );
}

/** The changed line under the pointer or focused, by its id, or null. */
function useActiveLine() {
  const [activeId, setActiveId] = useState(null);
  const follow = (event) => {
    const id = event.target.closest?.('[data-line-id]')?.dataset.lineId;
    const next = id === undefined ? null : Number(id);
    if (next !== activeId) setActiveId(next);
  };
  return {
    activeId,
    handlers: { onMouseOver: follow, onFocus: follow, onMouseLeave: () => setActiveId(null) },
  };
}

/** Text highlighted inside `container`, or '' if there is none there. */
function selectedTextIn(container) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return '';
  return container.contains(selection.anchorNode) ? selection.toString() : '';
}

/**
 * The right-click menu on a diff's lines. One menu serves every line, held open at the
 * pointer by an empty anchor, so a long diff doesn't carry one per line. A right-click
 * anywhere but on a line keeps the browser's own menu.
 */
function useLineMenu({ hunks, selected, buildActions, menuProps }) {
  const [menu, setMenu] = useState(null);
  const copy = useCopyToClipboard();
  const lines = useMemo(() => hunks.flatMap((hunk) => hunk.lines), [hunks]);
  const lineById = useMemo(() => new Map(lines.map((line) => [line.id, line])), [lines]);

  const onContextMenu = (event) => {
    const id = event.target.closest?.('[data-menu-line]')?.dataset.menuLine;
    const line = id === undefined ? undefined : lineById.get(Number(id));
    if (!line) return;
    event.preventDefault();
    setMenu({
      x: event.clientX,
      y: event.clientY,
      line,
      textSelected: selectedTextIn(event.currentTarget),
    });
  };

  const close = () => setMenu(null);
  const items = menu
    ? lineMenuItems({
        ...menuProps,
        line: menu.line,
        lines,
        selected,
        textSelected: menu.textSelected,
        actions: { ...buildActions(), copy },
      })
    : [];

  const element = menu && (
    <Dropdown
      open
      trigger={['contextMenu']}
      placement="bottomLeft"
      menu={{ items, onClick: close }}
      onOpenChange={(open) => !open && close()}
    >
      <span
        className={styles.menuAnchor}
        style={{ left: menu.x, top: menu.y }}
        aria-hidden="true"
      />
    </Dropdown>
  );

  return { onContextMenu, element };
}

/**
 * Renders a parsed diff in one of the views. Without `onApply` it is read-only, with
 * nothing to click or select and no hunk actions. With it, a click on a changed line
 * calls `onApply` with just that line, and a shift or ctrl click calls `onToggle`. With
 * `onDiscard` too, hunks and lines offer to throw their changes away. While
 * `view.ignoreWhitespace` is on, those actions stay in sight but are turned off.
 * Right-clicking a line offers the same, plus copying it, and `onClearSelection`.
 */
export function DiffContent({
  diff,
  hunks,
  view,
  selected = NO_SELECTION,
  onToggle,
  hunkLabel,
  lineLabel,
  disabled,
  onApply,
  onDiscard,
  onClearSelection,
}) {
  const { context, layout } = toDiffView(view);
  const hasActions = Boolean(onApply);
  const { rows, start, total } = useMemo(() => {
    const built = buildRows(hunks, { context, layout });
    // Outside the hunk view, a hunk row only exists to hold its action.
    const all = hasActions ? built : built.filter((row) => row.type !== 'hunk' || row.text);
    const shown = shownRows(all, MAX_ROWS);
    // Marks the lines these rows hold.
    annotateWordChanges(hunks, { maxRows: shown.end });
    return { rows: all.slice(shown.start, shown.end), start: shown.start, total: all.length };
  }, [hunks, context, layout, hasActions]);
  const { activeId, handlers } = useActiveLine();
  const blockedReason =
    onApply && view?.ignoreWhitespace
      ? whitespaceBlockReason(lineLabel ?? 'Stage', Boolean(onDiscard))
      : null;

  const actions = useMemo(() => {
    if (blockedReason) return { blockedReason };
    return onApply && !disabled
      ? {
          onToggle,
          onStage: (id) => onApply([id]),
          onDiscard,
          stageLabel: lineLabel ?? 'Stage',
        }
      : {};
  }, [onApply, onDiscard, onToggle, disabled, lineLabel, blockedReason]);

  const lineMenu = useLineMenu({
    hunks,
    selected,
    menuProps: { verb: lineLabel ?? 'Stage', disabled, blockedReason },
    buildActions: () => ({ onApply, onDiscard, onToggle, onClearSelection }),
  });

  if (hunks.length === 0) return <PlainDiff diff={diff} />;

  return (
    <>
      {start > 0 && <TruncationNotice start={start} total={total} />}
      <div
        className={clsx(styles.diff, layout === 'split' && styles.splitDiff)}
        {...(onApply && !blockedReason ? handlers : {})}
        onContextMenu={lineMenu.onContextMenu}
      >
        {rows.map((row) => {
          if (row.type === 'hunk') {
            return (
              <HunkRow
                key={row.key}
                text={row.text}
                ids={row.ids}
                label={hunkLabel}
                disabled={disabled}
                blockedReason={blockedReason}
                onApply={onApply}
                onDiscard={onDiscard}
              />
            );
          }
          if (row.type === 'pair') {
            const isActive = row.left?.id === activeId || row.right?.id === activeId;
            return (
              <PairRow
                key={row.key}
                left={row.left}
                right={row.right}
                leftSelected={row.left ? selected.has(row.left.id) : false}
                rightSelected={row.right ? selected.has(row.right.id) : false}
                activeId={isActive ? activeId : null}
                actions={actions}
              />
            );
          }
          return (
            <LineRow
              key={row.key}
              line={row.line}
              selected={selected.has(row.line.id)}
              active={row.line.id === activeId}
              actions={actions}
            />
          );
        })}
      </div>
      <TruncationNotice start={start} total={total} />
      {lineMenu.element}
    </>
  );
}

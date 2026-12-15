import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { rememberRows, restoreScroll, visibleRange } from './virtualRows.js';

/** How near an end of the list comes into view before more is loaded there. */
const LOAD_AHEAD_PX = 800;

const isSameRange = (a, b) => a.start === b.start && a.end === b.end;

/**
 * A list of any length that only draws the rows near the view, with empty space standing
 * in for the rest. It scrolls within the nearest element marked `data-scroll-area`. Each of
 * `items` has a `hash`, which `renderRow(index)` puts on its row as `data-hash`, and every
 * row is `rowHeight` high.
 *
 * Rows that are added or removed above the view leave what is on screen where it was,
 * except at the very top of the list, where new ones push the others down. `isStart` says
 * the list has nothing left to load above its first item.
 *
 * `onNearEnd({ start, end })` is called when either end comes near the view, and again when
 * `items` or `isLoading` changes while it still is. `onDraw` gets the list's element after
 * each change of rows.
 *
 * The `ref` has `reveal(hash, { block, focus })`, which scrolls to a row now or as soon as
 * it is in `items`, and `firstVisibleHash()`.
 */
export function VirtualRows({
  ref,
  className,
  items,
  rowHeight,
  renderRow,
  isStart,
  isLoading,
  onNearEnd,
  onDraw,
}) {
  const listRef = useRef(null);
  const [range, setRange] = useState({ start: 0, end: 0 });
  /** The items last laid out and where they started, to tell what was in view before a change. */
  const shownRef = useRef({ items: [], listTop: 0, isStart: true });
  const pendingRef = useRef(null);

  const readGeometry = () => {
    const area = listRef.current.closest('[data-scroll-area]');
    const areaTop = area.getBoundingClientRect().top + area.clientTop;
    return {
      area,
      scrollTop: area.scrollTop,
      viewHeight: area.clientHeight,
      listTop: listRef.current.getBoundingClientRect().top - areaTop + area.scrollTop,
      rowHeight,
    };
  };

  /** Draws the rows for where the list is scrolled to now. */
  const update = () => {
    const geometry = readGeometry();
    const next = visibleRange({ ...geometry, count: items.length });
    setRange((current) => (isSameRange(current, next) ? current : next));
    shownRef.current = { items, listTop: geometry.listTop, isStart };
  };

  /**
   * Scrolls to the row asked for, first bringing it near the view if it isn't drawn yet.
   * Returns whether there was one to go to.
   */
  const settle = () => {
    const pending = pendingRef.current;
    const index = pending ? items.findIndex(({ hash }) => hash === pending.hash) : -1;
    if (index === -1) return false;

    const row = listRef.current.querySelector(`[data-hash="${CSS.escape(pending.hash)}"]`);
    if (row) {
      pendingRef.current = null;
      row.scrollIntoView({ block: pending.block });
      if (pending.focus) row.querySelector('button[aria-pressed]')?.focus({ preventScroll: true });
    } else {
      const { area, listTop, viewHeight } = readGeometry();
      area.scrollTop = listTop + index * rowHeight - (viewHeight - rowHeight) / 2;
    }
    update();
    return true;
  };

  useImperativeHandle(ref, () => ({
    reveal: (hash, { block = 'center', focus = false } = {}) => {
      pendingRef.current = { hash, block, focus };
      settle();
    },
    firstVisibleHash: () => {
      const { scrollTop, listTop } = readGeometry();
      return items[Math.max(Math.ceil((scrollTop - listTop) / rowHeight), 0)]?.hash;
    },
  }));

  const checkEnds = useEffectEvent(() => {
    const { scrollTop, viewHeight, listTop } = readGeometry();
    const listBottom = listTop + items.length * rowHeight;
    const start = scrollTop - listTop < LOAD_AHEAD_PX;
    const end = listBottom - (scrollTop + viewHeight) < LOAD_AHEAD_PX;
    if (start || end) onNearEnd({ start, end });
  });

  // Before the change is painted, so that the rows in view never jump.
  const followItems = useEffectEvent(() => {
    if (settle()) return;
    const shown = shownRef.current;
    const geometry = readGeometry();
    const isAtTop = shown.isStart && geometry.scrollTop <= 0;
    if (!isAtTop) {
      const inView = rememberRows(shown.items, { ...geometry, listTop: shown.listTop });
      const scrollTop = restoreScroll(inView, items, geometry);
      if (scrollTop !== null) geometry.area.scrollTop = scrollTop;
    }
    update();
  });
  // Which rows to draw depends on where they are, which only the page laid out can tell.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useLayoutEffect(() => followItems(), [items]);

  const afterDraw = useEffectEvent(() => {
    // A row scrolled to from far away is only drawn by now.
    settle();
    onDraw?.(listRef.current);
  });
  useLayoutEffect(() => afterDraw(), [range, items]);

  useEffect(() => checkEnds(), [items, isLoading]);

  const handleScroll = useEffectEvent(() => {
    // Drawn within the scroll event, as a long jump would show blank space until it is.
    flushSync(update);
    checkEnds();
  });
  useEffect(() => {
    const area = listRef.current.closest('[data-scroll-area]');
    const onScroll = () => handleScroll();
    area.addEventListener('scroll', onScroll, { passive: true });
    const observer = new ResizeObserver(onScroll);
    observer.observe(area);
    return () => {
      area.removeEventListener('scroll', onScroll);
      observer.disconnect();
    };
  }, []);

  // The list can have shrunk since the range was worked out.
  const end = Math.min(range.end, items.length);
  const start = Math.min(range.start, end);
  return (
    <ol
      ref={listRef}
      className={className}
      style={{ paddingTop: start * rowHeight, paddingBottom: (items.length - end) * rowHeight }}
    >
      {items.slice(start, end).map((_item, offset) => renderRow(start + offset))}
    </ol>
  );
}

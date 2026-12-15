/** Rows drawn past each edge of the view, so a quick scroll doesn't run into blank space. */
const OVERSCAN = 10;

/** Rows come and go this many at a time, so most scrolling draws nothing new at all. */
const STEP = 10;

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

/**
 * Which rows of a long list to draw: those in view and a few either side, as `start` up to
 * but not including `end`. Every row is `rowHeight` high, and the first starts `listTop`
 * down the area that scrolls.
 */
export function visibleRange({ scrollTop, viewHeight, listTop, rowHeight, count }) {
  const first = Math.floor((scrollTop - listTop) / rowHeight) - OVERSCAN;
  const last = Math.ceil((scrollTop + viewHeight - listTop) / rowHeight) + OVERSCAN;
  return {
    start: clamp(Math.floor(first / STEP) * STEP, 0, count),
    end: clamp(Math.ceil(last / STEP) * STEP, 0, count),
  };
}

/**
 * Remembers the rows in view and how far down the view each is, to find them again with
 * restoreScroll once the list has changed. `items` each have a `hash`.
 */
export function rememberRows(items, { scrollTop, viewHeight, listTop, rowHeight }) {
  const first = clamp(Math.floor((scrollTop - listTop) / rowHeight), 0, items.length);
  const last = clamp(Math.ceil((scrollTop + viewHeight - listTop) / rowHeight), 0, items.length);
  return items.slice(first, last).map(({ hash }, offset) => ({
    hash,
    top: listTop + (first + offset) * rowHeight - scrollTop,
  }));
}

/**
 * Where to scroll so that the rows remembered stay put on screen, though rows came or went
 * above them. It goes by the topmost one that is still there, and is null if none is.
 */
export function restoreScroll(remembered, items, { listTop, rowHeight }) {
  const indexes = new Map(items.map(({ hash }, index) => [hash, index]));
  const row = remembered.find(({ hash }) => indexes.has(hash));
  return row ? listTop + indexes.get(row.hash) * rowHeight - row.top : null;
}

/**
 * Lines left in view above a change gone to, to see where in the file it is. Enough for
 * a hunk's header and the lines it starts with.
 */
const LINES_ABOVE = 5;

/** How far apart two rows can be, in pixels, and still touch: heights are rarely whole. */
const TOUCHING = 1.5;

/** The smallest mark that can still be seen and clicked, in pixels. */
const MIN_MARK_HEIGHT = 3;

/** Joins `{ top, bottom }` spans that touch or overlap, top to bottom. */
function joinSpans(spans) {
  const joined = [];
  for (const { top, bottom } of [...spans].sort((a, b) => a.top - b.top)) {
    const last = joined.at(-1);
    if (last && top <= last.bottom + TOUCHING) last.bottom = Math.max(last.bottom, bottom);
    else joined.push({ top, bottom });
  }
  return joined;
}

/**
 * Finds the changes in a diff from where its changed lines were drawn, each as
 * `{ kind, top, bottom }`. `runs` are the stretches of changed lines with nothing
 * unchanged between them, to step through. `deleted` and `added` are the same stretches
 * of each kind alone, to draw.
 */
export function findRuns(lines) {
  const ofKind = (kind) => joinSpans(lines.filter((line) => line.kind === kind));
  return { runs: joinSpans(lines), deleted: ofKind('deleted'), added: ofKind('added') };
}

/** Where a mark goes on a ruler `rulerHeight` tall, for a diff `contentHeight` tall. */
export function toMark({ top, bottom }, contentHeight, rulerHeight) {
  const scale = rulerHeight / contentHeight;
  const height = Math.max((bottom - top) * scale, MIN_MARK_HEIGHT);
  // Kept whole at the very end of the ruler, where its least height could stick out.
  return { top: Math.min(top * scale, rulerHeight - height), height };
}

/** The scroll position that shows a run near the top of the view, not yet kept in range. */
export const positionOf = ({ top }, lineHeight) => Math.max(top - LINES_ABOVE * lineHeight, 0);

/** Scrolls to the first change, which is the very top of a diff of just the hunks. */
export function scrollToFirstChange(scroller) {
  const line = scroller.querySelector('[data-change]')?.getBoundingClientRect();
  if (!line) {
    scroller.scrollTop = 0;
    return;
  }
  const top = line.top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  scroller.scrollTop = positionOf({ top }, line.height);
}

/**
 * Which run to go to from scroll position `scrollTop`, or -1 for none. `current` is the
 * one last gone to, while the view is still where that left it: changes near the end of
 * a file share one position, as it can't scroll any further, so that alone can't tell them
 * apart. `positions` are where the view would sit for each run.
 */
export function findStep(positions, { scrollTop, current, step }) {
  if (current !== null) {
    const next = current + step;
    return next >= 0 && next < positions.length ? next : -1;
  }
  if (step > 0) return positions.findIndex((position) => position > scrollTop + TOUCHING);
  return positions.findLastIndex((position) => position < scrollTop - TOUCHING);
}

/** The run nearest to `y`, in the diff's own pixels. */
export function nearestRun(runs, y) {
  const distance = ({ top, bottom }) => Math.max(top - y, y - bottom, 0);
  let nearest = 0;
  runs.forEach((run, index) => {
    if (distance(run) < distance(runs[nearest])) nearest = index;
  });
  return nearest;
}

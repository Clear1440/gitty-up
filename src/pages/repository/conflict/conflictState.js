import { initialLines } from './merge3.js';

export const otherSide = (side) => (side === 'ours' ? 'theirs' : 'ours');

/**
 * Each chunk of the working file: its lines (null while a conflict is open), which sides
 * were taken and in what order, which sides the user marked as unwanted, and whether it
 * was edited by hand.
 */
export const startingState = (chunk) => ({
  lines: initialLines(chunk),
  picks: [],
  dismissed: [],
  edited: false,
});

/** Whether a chunk is a change one or both sides made that git could merge on its own. */
export const isMergeable = (chunk) => chunk.kind !== 'stable' && chunk.kind !== 'conflict';

/** Whether a mergeable chunk no longer holds what git merged, as after an edit. */
export const differsFromMerged = (chunk, state) =>
  state.edited ||
  state.lines !== initialLines(chunk) ||
  state.picks.length > 0 ||
  state.dismissed.length > 0;

/** Whether a conflict chunk has any user choice, edit, or dismissed pane to reset. */
export const isChunkDirty = (state) =>
  state.lines !== null || state.picks.length > 0 || state.dismissed.length > 0 || state.edited;

/**
 * Whether `side`'s lines can be placed below what is currently in the working file: the
 * working file must already have lines, this side must not already be in it, and this
 * side must have lines to append.
 */
export function canPlaceBelow(chunk, state, side) {
  if (chunk.kind !== 'conflict') return false;
  if (state.picks.includes(side)) return false;
  if (!state.lines || state.lines.length === 0) return false;
  return chunk[side].length > 0;
}

/**
 * A chunk's state after the user acts on it.
 * - `take`: replaces the working file chunk with `value`'s lines.
 * - `addBelow`: appends `value`'s lines below the current working file chunk.
 * - `dismiss`: toggles marking `value` as not wanted (unhighlighting its pane).
 * - `edit`: replaces the working file chunk with the typed text.
 * - `reset`: puts the chunk back as it started.
 */
export function applyAction(type, chunk, state, value) {
  switch (type) {
    case 'take': {
      if (
        !state.edited &&
        state.picks.length === 1 &&
        state.picks[0] === value &&
        !state.dismissed.includes(value)
      ) {
        return state;
      }
      return {
        lines: chunk[value],
        picks: [value],
        dismissed: state.dismissed.filter((side) => side !== value),
        edited: false,
      };
    }
    case 'addBelow': {
      if (!canPlaceBelow(chunk, state, value)) return state;
      return {
        lines: [...state.lines, ...chunk[value]],
        picks: [...state.picks, value],
        dismissed: state.dismissed.filter((side) => side !== value),
        edited: state.edited,
      };
    }
    case 'dismiss': {
      if (state.dismissed.includes(value)) {
        const nextDismissed = state.dismissed.filter((side) => side !== value);
        const wasBothDismissed =
          chunk.kind === 'conflict' &&
          state.picks.length === 0 &&
          !state.edited &&
          state.dismissed.length === 2;
        return {
          ...state,
          lines: wasBothDismissed ? null : state.lines,
          dismissed: nextDismissed,
        };
      }

      const nextDismissed = [...state.dismissed, value];
      const nextPicks = state.picks.filter((side) => side !== value);
      let nextLines = state.lines;
      if (!state.edited) {
        if (nextPicks.length > 0) {
          nextLines = nextPicks.flatMap((side) => chunk[side]);
        } else if (chunk.kind === 'conflict' && nextDismissed.length === 2) {
          nextLines = [];
        } else if (chunk.kind === 'conflict') {
          nextLines = null;
        }
      }

      return {
        lines: nextLines,
        picks: nextPicks,
        dismissed: nextDismissed,
        edited: state.edited,
      };
    }
    case 'edit':
      return { ...state, lines: value === '' ? [] : value.split('\n'), edited: true };
    case 'reset':
      return startingState(chunk);
    default:
      return state;
  }
}

/** Accepts one side across every conflict chunk and marks the opposite side as not wanted. */
export function acceptAllConflicts(chunks, states, side) {
  const rejected = otherSide(side);
  let changed = false;
  const next = states.map((state, index) => {
    const chunk = chunks[index];
    if (chunk.kind !== 'conflict') return state;
    if (
      !state.edited &&
      state.picks.length === 1 &&
      state.picks[0] === side &&
      state.dismissed.length === 1 &&
      state.dismissed[0] === rejected
    ) {
      return state;
    }
    changed = true;
    return {
      lines: chunk[side],
      picks: [side],
      dismissed: [rejected],
      edited: false,
    };
  });
  return changed ? next : states;
}

/** Human-readable status line shown in the middle pane's conflict bar. */
export function describeResolution(state, labels) {
  if (state.lines === null) {
    if (state.dismissed.length === 1) {
      const ignored = labels[state.dismissed[0]];
      const remaining = labels[otherSide(state.dismissed[0])];
      return `${ignored} ignored — pick ${remaining} or edit`;
    }
    return 'Pick a side or edit here';
  }
  if (state.edited) return 'Edited by hand';
  if (state.picks.length === 2) {
    return `${labels[state.picks[0]]}, then ${labels[state.picks[1]]} below`;
  }
  if (state.picks.length === 1) return `Using ${labels[state.picks[0]]}`;
  if (state.dismissed.length === 2) return 'Neither side used';
  return 'Resolved';
}

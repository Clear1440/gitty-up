// Past this many tokens that could differ, comparing them all costs more than it is worth.
const MAX_TOKENS = 400;
// Below this share of text in common, two lines are different lines, not an edit of one.
const MIN_SHARED = 0.4;
// The most pairs of lines weighed up to find which line became which, in one edit.
const MAX_LINE_PAIRS = 2_500;

/** Words, runs of spaces, and single punctuation marks, so edits snap to whole words. */
const tokenize = (text) => text.match(/\w+|\s+|[^\w\s]/g) ?? [];
const isSpace = (token) => !token.trim();

/** Marks in `keptBefore` and `keptAfter` the longest common run of tokens, in order. */
function markCommon(before, after, keptBefore, keptAfter, { from, beforeEnd, afterEnd }) {
  const rows = beforeEnd - from + 1;
  const columns = afterEnd - from + 1;
  const lengths = new Uint16Array(rows * columns);
  const at = (i, j) => (i - from) * columns + (j - from);
  for (let i = beforeEnd - 1; i >= from; i -= 1) {
    for (let j = afterEnd - 1; j >= from; j -= 1) {
      lengths[at(i, j)] =
        before[i] === after[j]
          ? lengths[at(i + 1, j + 1)] + 1
          : Math.max(lengths[at(i + 1, j)], lengths[at(i, j + 1)]);
    }
  }

  let i = from;
  let j = from;
  while (i < beforeEnd && j < afterEnd) {
    if (before[i] === after[j]) {
      keptBefore[i] = true;
      keptAfter[j] = true;
      i += 1;
      j += 1;
    } else if (lengths[at(i + 1, j)] >= lengths[at(i, j + 1)]) {
      i += 1;
    } else {
      j += 1;
    }
  }
}

/** Which tokens of each side are in their longest common subsequence. */
function commonTokens(before, after) {
  const keptBefore = new Array(before.length).fill(false);
  const keptAfter = new Array(after.length).fill(false);
  const shortest = Math.min(before.length, after.length);

  // What both start and end with needs no comparing, which keeps most long lines cheap.
  let from = 0;
  while (from < shortest && before[from] === after[from]) {
    keptBefore[from] = true;
    keptAfter[from] = true;
    from += 1;
  }
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > from && afterEnd > from && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd -= 1;
    afterEnd -= 1;
    keptBefore[beforeEnd] = true;
    keptAfter[afterEnd] = true;
  }

  // With too much between them to compare, all of it counts as changed.
  if (beforeEnd - from <= MAX_TOKENS && afterEnd - from <= MAX_TOKENS) {
    markCommon(before, after, keptBefore, keptAfter, { from, beforeEnd, afterEnd });
  }
  return { keptBefore, keptAfter };
}

/**
 * Joins tokens into segments, merging neighbours that are both changed or both kept. The
 * space between two changed words goes with them, so they show as one change.
 */
function toSegments(tokens, kept) {
  const segments = [];
  tokens.forEach((text, index) => {
    const joinsChanges = isSpace(text) && kept[index - 1] === false && kept[index + 1] === false;
    const changed = !kept[index] || joinsChanges;
    const last = segments.at(-1);
    if (last?.changed === changed) last.text += text;
    else segments.push({ text, changed });
  });
  return segments;
}

const sharedLength = (tokens, kept) =>
  tokens.reduce((total, token, index) => total + (kept[index] && !isSpace(token) ? token.length : 0), 0);

/**
 * Finds what changed within a line: `before` and `after` as `{ text, changed }` segments,
 * or null when they are the same, or too different to be one line edited.
 */
export function diffWords(before, after) {
  if (before === after) return null;

  const beforeTokens = tokenize(before);
  const afterTokens = tokenize(after);
  const { keptBefore, keptAfter } = commonTokens(beforeTokens, afterTokens);
  const shared = sharedLength(beforeTokens, keptBefore);
  const longest = Math.max(before.trim().length, after.trim().length);
  if (longest === 0 || shared / longest < MIN_SHARED) return null;

  return {
    before: toSegments(beforeTokens, keptBefore),
    after: toSegments(afterTokens, keptAfter),
  };
}

/** A line with nothing kept from the other side: all of it changed, but for its indent. */
function wholeLine(text) {
  const indent = text.match(/^\s*/)[0];
  if (indent.length === text.length) return undefined;
  const changed = { text: text.slice(indent.length), changed: true };
  return indent ? [{ text: indent, changed: false }, changed] : [changed];
}

/** How often each word and punctuation mark is in a line, to weigh lines up quickly. */
function countTokens({ text }) {
  const counts = new Map();
  for (const token of tokenize(text)) {
    if (!isSpace(token)) counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return { counts, length: text.trim().length };
}

/** The share of text two lines have in common, whatever its order, from 0 to 1. */
function similarity(a, b) {
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 0;
  let shared = 0;
  for (const [token, count] of a.counts) {
    shared += token.length * Math.min(count, b.counts.get(token) ?? 0);
  }
  return shared / longest;
}

/**
 * Works out which deleted line became which added one, as `[deletedIndex, addedIndex]`
 * pairs in order. Pairing them off by position alone goes wrong from the first line that
 * was added or removed among edited ones, so this takes the pairs most alike overall.
 */
function matchLines(deleted, added) {
  if (deleted.length * added.length > MAX_LINE_PAIRS) {
    const count = Math.min(deleted.length, added.length);
    return Array.from({ length: count }, (_, index) => [index, index]);
  }

  const before = deleted.map(countTokens);
  const after = added.map(countTokens);
  const likeness = before.map((a) => after.map((b) => similarity(a, b)));
  const best = Array.from({ length: before.length + 1 }, () => new Array(after.length + 1).fill(0));
  const paired = (i, j) =>
    likeness[i][j] >= MIN_SHARED ? likeness[i][j] + best[i + 1][j + 1] : -1;
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      best[i][j] = Math.max(paired(i, j), best[i + 1][j], best[i][j + 1]);
    }
  }

  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (paired(i, j) === best[i][j]) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (best[i + 1][j] >= best[i][j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}

/** Gives the first `limit` lines of each side of an edit the `segments` that changed. */
function annotateEdit(deleted, added, limit) {
  // With only one side there is nothing to compare: the lines are new, or gone, whole.
  if (deleted.length === 0 || added.length === 0 || limit <= 0) return;

  const done = new Set();
  for (const [from, to] of matchLines(deleted, added)) {
    if (Math.min(from, to) >= limit) break;
    const before = deleted[from];
    const after = added[to];
    const result = diffWords(before.text, after.text);
    // The same text on both sides is a change to the line's ending, not to its words.
    if (!result && before.text !== after.text) continue;
    done.add(before).add(after);
    if (!result) continue;
    before.segments = result.before;
    after.segments = result.after;
  }
  for (const line of [...deleted.slice(0, limit), ...added.slice(0, limit)]) {
    if (!done.has(line)) line.segments = wholeLine(line.text);
  }
}

/**
 * Marks the words that changed in each edit, which is deleted lines followed by the added
 * ones that replace them. Every word that isn't on the line it became, or came from, is
 * marked, all of a line when it has no such partner. So changed words look the same
 * across an edit, however much of each line changed. Lines only added, or only deleted,
 * are left unmarked, as all of them changed. Each marked line gets `segments`.
 *
 * Only lines that can be among the first `maxRows` rows on screen are compared, as a huge
 * diff shows no more than that and comparing every line of it could stall the page.
 * Either layout may be on show, so this counts the fewest rows either could put first.
 */
export function annotateWordChanges(hunks, { maxRows = Infinity } = {}) {
  // Rows before the current run of changes: one per context line, and one per pair of
  // changes, as the split view draws them. Hunk headers only add to that, so are left out.
  let rowsBefore = 0;
  for (const hunk of hunks) {
    if (rowsBefore >= maxRows) break;
    let deleted = [];
    let added = [];
    // Changes earlier in the same run, which the split view draws beside these.
    let runDeleted = 0;
    let runAdded = 0;

    const endEdit = () => {
      const firstRow = rowsBefore + Math.min(runDeleted, runAdded);
      annotateEdit(deleted, added, maxRows - firstRow);
      runDeleted += deleted.length;
      runAdded += added.length;
      deleted = [];
      added = [];
    };
    const endRun = () => {
      endEdit();
      rowsBefore += Math.max(runDeleted, runAdded);
      runDeleted = 0;
      runAdded = 0;
    };

    for (const line of hunk.lines) {
      if (line.kind === 'context') {
        endRun();
        rowsBefore += 1;
      }
      // A deletion after additions starts a new edit, as git lists deletions first.
      else if (line.kind === 'deleted' && added.length > 0) {
        endEdit();
        deleted.push(line);
      } else if (line.kind === 'deleted') deleted.push(line);
      else added.push(line);
    }
    endRun();
  }
  return hunks;
}

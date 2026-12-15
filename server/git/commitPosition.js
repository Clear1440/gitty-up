/**
 * Looks for one commit while the history goes by, newest first, and remembers where it
 * was: the one at a moment in time, or the first of some hashes.
 */

/**
 * The newest commit made at or before `time`, by the date the history shows for it.
 * Rebased commits keep their first dates, so the history is not strictly in date order,
 * and the newest one is looked for rather than the first. When every commit is newer, the
 * oldest listed is as near as it gets, and `reached` is false.
 */
export class FindByTime {
  #time;
  #found = null;
  #foundTime = -Infinity;
  #last = null;

  constructor(time) {
    this.#time = time;
  }

  /** Returns whether the search is over, which takes the whole history here. */
  pass({ hash, date }, index) {
    const commitTime = Date.parse(date);
    this.#last = { index, hash };
    if (commitTime <= this.#time && commitTime > this.#foundTime) {
      this.#found = { index, hash };
      this.#foundTime = commitTime;
    }
    return false;
  }

  /** `{ index, hash, reached }`, or null for an empty history. */
  get result() {
    if (this.#found) return { ...this.#found, reached: true };
    return this.#last && { ...this.#last, reached: false };
  }
}

/** The first commit listed out of `hashes`. */
export class FindByHash {
  #hashes;
  #found = null;

  constructor(hashes) {
    this.#hashes = new Set(hashes);
  }

  /** Returns whether the search is over. */
  pass({ hash }, index) {
    if (this.#hashes.has(hash)) this.#found = { index, hash, reached: true };
    return this.#found !== null;
  }

  /** `{ index, hash, reached }`, or null when the history has none of them. */
  get result() {
    return this.#found;
  }
}

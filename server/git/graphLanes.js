/**
 * Where the git tree stands partway down the history: which commit each of its vertical
 * lines is waiting to reach. The client draws the rows from there on as if it had laid out
 * every row above them, so loading those later moves and recolors nothing.
 *
 * This follows the same rules as layoutCommitGraph in the client's commitGraph.js, which
 * says how they work, and has to change along with it. A test holds the two together.
 */
export class GraphLanes {
  #lanes = [];
  #colorsUsed = 0;

  /** Passes one row, newest first. `parents` are hashes. */
  pass(hash, parents) {
    let column = this.#lanes.findIndex((lane) => lane?.hash === hash);
    if (column === -1) {
      column = this.#firstFree();
      this.#lanes[column] = { hash, color: this.#nextColor() };
    }
    const { color } = this.#lanes[column];
    this.#lanes[column] = null;

    parents.forEach((parent, index) => {
      if (this.#lanes.some((lane) => lane?.hash === parent)) return;
      const isFirstParent = index === 0;
      const target = isFirstParent ? column : this.#firstFree();
      this.#lanes[target] = { hash: parent, color: isFirstParent ? color : this.#nextColor() };
    });

    while (this.#lanes.length > 0 && !this.#lanes.at(-1)) this.#lanes.pop();
  }

  /** `lanes` has null where a column is free. Colors count up without end. */
  toJSON() {
    return { lanes: this.#lanes, colorsUsed: this.#colorsUsed };
  }

  #firstFree() {
    const index = this.#lanes.findIndex((lane) => !lane);
    return index === -1 ? this.#lanes.length : index;
  }

  #nextColor() {
    this.#colorsUsed += 1;
    return this.#colorsUsed - 1;
  }
}

import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ApiError } from '../errors.js';
import { listIgnored, listTree } from './snapshot.js';

/**
 * The .env files of a hotswap. Git ignores them, so moving between captured trees leaves
 * them out, yet the code swapped in may need its own. These decide whose are used, and
 * see to it that those of the main working tree always come back.
 *
 * Theirs are kept as plain files inside the .git folder, never as git objects, so that no
 * secret can end up in a commit or be pushed. Each file has an entry in the state:
 *
 * - `path`, and `choice`: whether the main working tree has its own, `mine`, or `theirs`.
 * - `saved`: the name of the copy of its own, or null if it had none.
 * - `replaced`: whether theirs may be in its place, so that its own has to be put back.
 * - `answer`: what was chosen when the two differed, so that refreshing needn't ask again.
 * - `placed`: a fingerprint of theirs, which tells edits made since.
 * - `tracked`: whether git tracks it in the working tree swapped in. With `mine`, the file
 *   then differs from what git expects, and is hidden from it so it can't be committed.
 * - `dirty`: whether theirs had uncommitted changes there.
 *
 * No git command ever moves one that has an entry. They are left out of the trees moved
 * between, and written from here instead. Having no entry, a file of theirs that the main
 * working tree lacks, and that git sees, is swapped like any other.
 */

const FOLDER = path.join('gitty-up', 'env');
const IS_ENV = /^\.env(\..+)?$/;

const isEnvFile = (filePath) => IS_ENV.test(path.posix.basename(filePath));

const locateSaved = (commonDir, name) => path.join(commonDir, FOLDER, name);

/** The same for two files that differ only in their line endings, which git may convert. */
const fingerprint = (bytes) =>
  createHash('sha256').update(bytes.toString('latin1').replaceAll('\r\n', '\n')).digest('hex');

const isMissing = (error) => error.code === 'ENOENT' || error.code === 'ENOTDIR';

async function readOrNull(file) {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

/**
 * Whether `filePath` is an ordinary file, or could become one. A folder named .env is
 * likely a Python environment, and a link leads to a file kept elsewhere.
 */
async function isPlain(folder, filePath) {
  const parts = filePath.split('/');
  for (let depth = 1; depth <= parts.length; depth += 1) {
    const stats = await fs.lstat(path.join(folder, ...parts.slice(0, depth))).catch(() => null);
    if (!stats) return true;
    if (depth === parts.length ? !stats.isFile() : !stats.isDirectory()) return false;
  }
  return true;
}

const entriesOf = (state) => state?.env ?? [];

export const envPathsOf = (state) => entriesOf(state).map((entry) => entry.path);

/** Those git tracks here but must not look at, as they are the main working tree's own. */
export const hiddenPathsOf = (state) =>
  entriesOf(state)
    .filter(({ choice, tracked }) => choice === 'mine' && tracked)
    .map((entry) => entry.path);

/**
 * Those that moving files back to the other working tree must leave alone there. Git only
 * has its version of one that is tracked, and may only replace it if that is all there was.
 */
export const pathsToLeaveThere = (state) =>
  entriesOf(state)
    .filter(({ choice, tracked, dirty }) => !tracked || (choice === 'mine' && dirty))
    .map((entry) => entry.path);

/** Whether what is there for an entry is theirs, though it wasn't chosen, as git put it there. */
const isPutByGit = (entry, bytes) =>
  Boolean(entry.tracked && bytes && fingerprint(bytes) === entry.placed);

/**
 * The main working tree's own file, as `{ bytes, saved, isThere }`: what it holds, or null
 * if it has none, the name of its copy, and whether that is what is in its place now.
 * `isTheirs` is for one with no entry that came with the working tree already swapped in.
 */
async function readMine(repoPath, commonDir, filePath, { prior, isTheirs }) {
  const bytes = await readOrNull(path.join(repoPath, filePath));
  const isLost = prior
    ? prior.replaced || isPutByGit(prior, bytes) || Boolean(prior.saved && !bytes)
    : isTheirs;
  if (!isLost) return { bytes, saved: null, isThere: true };
  const saved = prior?.saved ?? null;
  return {
    bytes: saved && (await fs.readFile(locateSaved(commonDir, saved))),
    saved,
    isThere: false,
  };
}

/**
 * Works out what becomes of each .env file when the working tree at `folder` is swapped
 * in. `choice` is `mine` or `theirs`, for those that differ. With `isSame`, when that
 * working tree is swapped in already, what was chosen for a file before still goes.
 *
 * `state` is the hotswap already there, if any, `current` a snapshot of the main working
 * tree, `ignored` what is ignored in it now, and `incoming` the snapshot to swap in.
 *
 * Resolves with the state's new `entries`, `contents`, a map from path to what to write, and
 * `undecided`, those that differ with nothing chosen, as `{ path, isMissing }`. With any
 * of these the rest is not to be used. `isMissing` is for one the main working tree lacks.
 */
export async function planEnv(
  repoPath,
  commonDir,
  { state, current, ignored, folder, incoming, isSame, choice },
) {
  const [parkedFiles, currentFiles, theirFiles, theirIndex, theirIgnored] = await Promise.all([
    listTree(repoPath, (state?.parked ?? current).workTree),
    listTree(repoPath, current.workTree),
    listTree(repoPath, incoming.workTree),
    listTree(repoPath, incoming.indexTree),
    listIgnored(folder),
  ]);
  const toHashes = (files) =>
    new Map(files.filter((file) => isEnvFile(file.path)).map((file) => [file.path, file.hash]));
  const parked = toHashes(parkedFiles);
  const here = toHashes(currentFiles);
  const inTree = toHashes(theirFiles);
  const inIndex = toHashes(theirIndex);
  const priors = new Map(entriesOf(state).map((entry) => [entry.path, entry]));

  const theirs = new Set([...inTree.keys(), ...theirIgnored.filter(isEnvFile)]);
  const paths = new Set([...ignored.filter(isEnvFile), ...theirs, ...priors.keys()]);

  const found = [];
  for (const filePath of paths) {
    // One that isn't ignored here is parked and swapped like any other file.
    if (parked.has(filePath)) continue;
    const prior = priors.get(filePath);
    if (!(await isPlain(repoPath, filePath))) {
      if (!prior) continue;
      throw ApiError.gitFailure(`${filePath} is no longer an ordinary file here. Move it away first.`);
    }
    const hasTheirs = theirs.has(filePath) && (await isPlain(folder, filePath));
    const [mine, bytes] = await Promise.all([
      readMine(repoPath, commonDir, filePath, { prior, isTheirs: here.has(filePath) }),
      hasTheirs ? readOrNull(path.join(folder, filePath)) : null,
    ]);
    // With none here to protect, git can place one it knows by itself.
    if (!mine.bytes && !prior && (!bytes || inTree.has(filePath))) continue;
    const differs = Boolean(
      bytes && (!mine.bytes || fingerprint(bytes) !== fingerprint(mine.bytes)),
    );
    found.push({
      path: filePath,
      mine,
      bytes,
      differs,
      answer: (isSame && prior?.answer) || (differs && choice) || null,
      tracked: inIndex.has(filePath),
      dirty: inIndex.get(filePath) !== inTree.get(filePath),
    });
  }

  const undecided = found
    .filter(({ differs, answer }) => differs && !answer)
    .map((file) => ({ path: file.path, isMissing: !file.mine.bytes }));

  const contents = new Map();
  const entries = found.map(({ path: filePath, mine, bytes, differs, answer, tracked, dirty }) => {
    // One that is the same only counts as theirs if git has it too, to need no hiding.
    const usesTheirs = Boolean(bytes) && answer !== 'mine' && (differs || tracked);
    if (usesTheirs) contents.set(filePath, bytes);
    return {
      path: filePath,
      choice: usesTheirs ? 'theirs' : 'mine',
      answer,
      saved: mine.saved,
      needsSaving: Boolean(mine.bytes && !mine.saved),
      replaced: usesTheirs || !mine.isThere,
      placed: bytes && fingerprint(bytes),
      tracked,
      dirty,
    };
  });
  return { entries, contents, undecided };
}

/** Copies the main working tree's own files aside. Resolves with the entries to keep. */
export async function saveEnv(repoPath, commonDir, entries) {
  await fs.mkdir(path.join(commonDir, FOLDER), { recursive: true });
  return Promise.all(
    entries.map(async ({ needsSaving, ...entry }) => {
      if (!needsSaving) return entry;
      const saved = randomUUID();
      await fs.copyFile(path.join(repoPath, entry.path), locateSaved(commonDir, saved));
      return { ...entry, saved };
    }),
  );
}

async function writeEnv(repoPath, filePath, write) {
  const file = path.join(repoPath, filePath);
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await write(file);
  } catch (error) {
    throw ApiError.gitFailure(
      `${filePath} could not be replaced. Close whatever has it open.`,
      error.message,
    );
  }
}

/** Puts one of the main working tree's own files back, or removes theirs if it had none. */
async function putBack(repoPath, commonDir, entry) {
  if (entry.saved) {
    const saved = locateSaved(commonDir, entry.saved);
    await writeEnv(repoPath, entry.path, (file) => fs.copyFile(saved, file));
    return;
  }
  await writeEnv(repoPath, entry.path, (file) => fs.rm(file, { force: true }));
  // Its folder may only have been there for it. Removing one that isn't empty fails.
  for (
    let folder = path.posix.dirname(entry.path);
    folder !== '.';
    folder = path.posix.dirname(folder)
  ) {
    try {
      await fs.rmdir(path.join(repoPath, folder));
    } catch {
      return;
    }
  }
}

/** Puts the chosen files in place. `entries` and `contents` are from planEnv. */
export async function placeEnv(repoPath, commonDir, { entries, contents }) {
  for (const entry of entries) {
    if (entry.choice === 'theirs') {
      const bytes = contents.get(entry.path);
      await writeEnv(repoPath, entry.path, (file) => fs.writeFile(file, bytes));
    } else if (entry.replaced) {
      await putBack(repoPath, commonDir, entry);
    }
  }
}

/** The entries once placeEnv is done: only theirs still stand in for its own. */
export const settleEnv = (entries) =>
  entries.map((entry) => ({ ...entry, replaced: entry.choice === 'theirs' }));

/**
 * Puts every one of the main working tree's own files back. One that was used all along is
 * left as it is, with any changes made to it, unless it has gone missing. Trying again after
 * a failure halfway through does no harm.
 *
 * `keepStrays` is for a hotswap that was cut off, when nobody was asked about edits to
 * theirs: those are kept beside the copies instead of being dropped.
 */
export async function restoreEnv(repoPath, commonDir, entries, { keepStrays = false } = {}) {
  for (const entry of entries) {
    const bytes = await readOrNull(path.join(repoPath, entry.path));
    const print = bytes && fingerprint(bytes);
    if (entry.replaced) {
      const own =
        entry.saved && fingerprint(await fs.readFile(locateSaved(commonDir, entry.saved)));
      if (keepStrays && bytes && print !== entry.placed && print !== own) {
        await fs.writeFile(locateSaved(commonDir, `leftover-${randomUUID()}`), bytes);
      }
      await putBack(repoPath, commonDir, entry);
    } else if (isPutByGit(entry, bytes) || (entry.saved && !bytes)) {
      await putBack(repoPath, commonDir, entry);
    }
  }
}

/** Deletes copies that are no longer needed, as `before` had them and `after` doesn't. */
export async function forgetEnv(commonDir, before, after = []) {
  const kept = new Set(after.map((entry) => entry.saved));
  for (const { saved } of before) {
    if (!saved || kept.has(saved)) continue;
    await fs.rm(locateSaved(commonDir, saved), { force: true }).catch(() => {});
  }
}

/**
 * Theirs that were edited here since, as entries. `tree` is what git sees here now. One in
 * it is left out, as git can tell about that by itself.
 */
export async function findEnvEdits(repoPath, state, tree) {
  const theirs = entriesOf(state).filter(({ choice }) => choice === 'theirs');
  if (theirs.length === 0) return [];
  const seen = new Set((await listTree(repoPath, tree)).map((file) => file.path));
  const edited = [];
  for (const entry of theirs) {
    if (seen.has(entry.path)) continue;
    const bytes = await readOrNull(path.join(repoPath, entry.path));
    if (bytes && fingerprint(bytes) !== entry.placed) edited.push(entry);
  }
  return edited;
}

/** Fails if one of the `edited` entries was changed in the other working tree as well. */
export async function assertCanCarryEnv(repoPath, folder, name, edited) {
  for (const { path: filePath, placed } of edited) {
    const [here, there] = await Promise.all(
      [repoPath, folder].map((root) => readOrNull(path.join(root, filePath))),
    );
    // It is the same as here when an earlier try got as far as carrying it.
    const isExpected =
      !there || [placed, here && fingerprint(here)].includes(fingerprint(there));
    if (!isExpected || !(await isPlain(folder, filePath))) {
      throw ApiError.gitFailure(
        `${filePath} has changed in ${name} too since the swap. Copy your edits to it there, then swap back and discard them here.`,
      );
    }
  }
}

/** Takes the `edited` entries to the other working tree. */
export async function carryEnv(repoPath, folder, edited) {
  for (const { path: filePath } of edited) {
    await writeEnv(folder, filePath, (file) => fs.copyFile(path.join(repoPath, filePath), file));
  }
}

/** The state's entries after the `edited` ones were carried, so they no longer count. */
export async function markCarried(repoPath, state, edited) {
  const carried = new Set(edited.map((entry) => entry.path));
  return Promise.all(
    entriesOf(state).map(async (entry) => {
      if (!carried.has(entry.path)) return entry;
      const bytes = await fs.readFile(path.join(repoPath, entry.path));
      return { ...entry, placed: fingerprint(bytes) };
    }),
  );
}

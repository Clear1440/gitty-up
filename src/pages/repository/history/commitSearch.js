/**
 * Whether a commit matches what was typed in the history's search box: its message,
 * author, email, branch or tag names, or the start of its hash. Case is ignored, and so
 * are spaces around the query. An empty query matches nothing.
 */
export function matchesCommit(commit, query) {
  const needle = query.trim().toLowerCase();
  if (!needle || commit.stash) return false;

  if (commit.hash?.toLowerCase().startsWith(needle)) return true;
  const fields = [
    commit.subject,
    commit.author,
    commit.email,
    commit.repository,
    ...(commit.refs ?? []).map((ref) => ref.name),
  ];
  return fields.some((field) => field?.toLowerCase().includes(needle));
}

/** The hashes of the commits that match, in the order they are listed. */
export function findMatches(entries, query) {
  return entries.filter((entry) => matchesCommit(entry, query)).map((entry) => entry.hash);
}

/**
 * The commit to go to for a moment in time: the newest one made at or before `time`, by
 * the date the history shows for it, or null when every one is newer. Rebased commits
 * keep their first dates, so the list is not strictly in date order, and the newest one
 * is looked for rather than the first. Stashes are passed over.
 */
export function findCommitAt(entries, time) {
  let found = null;
  let foundTime = -Infinity;
  for (const entry of entries) {
    if (entry.stash) continue;
    const entryTime = Date.parse(entry.date);
    if (entryTime <= time && entryTime > foundTime) {
      found = entry;
      foundTime = entryTime;
    }
  }
  return found;
}

/** Whether history loaded newest first goes back as far as `time`. */
export function reachesBackTo(commits, time) {
  const oldest = commits.findLast((commit) => !commit.stash);
  return Boolean(oldest) && Date.parse(oldest.date) <= time;
}

import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query';
import { gitApi } from '../api';
import { cancellable } from './cancellable.js';
import { pagesAround, readPages } from './pages.js';
import { queryKeys } from './queryKeys.js';

const COMMIT_PAGE_SIZE = 100;
/** The most commits the server sends for one request. */
const MAX_COMMITS_PER_REQUEST = 500;
// The server keeps each list for a minute too, so rereading sooner only gets the same one.
const PULL_REQUESTS_STALE_MS = 60_000;
/**
 * Diffs are the biggest answers there are, one per file looked at, so they are let go
 * soon after leaving them rather than kept as long as the rest. Going back to a recent
 * one still shows it at once.
 */
const DIFF_GC_MS = 2 * 60_000;

export const statusQuery = (repositoryId) =>
  queryOptions({
    queryKey: queryKeys.status(repositoryId),
    queryFn: cancellable(({ signal }) => gitApi.getStatus(repositoryId, { signal })),
  });

export const branchesQuery = (repositoryId) =>
  queryOptions({
    queryKey: queryKeys.branches(repositoryId),
    queryFn: cancellable(({ signal }) => gitApi.getBranches(repositoryId, { signal })),
  });

export const stashesQuery = (repositoryId) =>
  queryOptions({
    queryKey: queryKeys.stashes(repositoryId),
    queryFn: cancellable(({ signal }) => gitApi.getStashes(repositoryId, { signal })),
  });

/** Where the git tree stands above the newest commit: nowhere yet. */
const NO_LANES = { lanes: [], colorsUsed: 0 };

const readLanes = (repositoryId, ref, skip, options) =>
  skip === 0 ? NO_LANES : gitApi.getGraphLanes(repositoryId, { ref, skip }, options);

/**
 * Reads `pageCount` pages of history from offset `start` on, in a few large requests rather
 * than one per page. The first gets the `lanes` the git tree goes on from.
 */
async function readHistory(repositoryId, ref, { start = 0, pageCount, signal }) {
  const [{ pages, pageParams }, lanes] = await Promise.all([
    readPages(
      ({ limit, skip }) => gitApi.getCommits(repositoryId, { ref, limit, skip }, { signal }),
      { start, pageCount, pageSize: COMMIT_PAGE_SIZE, maxPerRequest: MAX_COMMITS_PER_REQUEST },
    ),
    readLanes(repositoryId, ref, start, { signal }),
  ]);
  // The history can have become shorter than that, as after a reset or a deleted branch.
  if (start > 0 && pages[0].length === 0) {
    return readHistory(repositoryId, ref, { pageCount: 1, signal });
  }
  return {
    pages: pages.map((commits, index) => (index === 0 ? { commits, lanes } : { commits })),
    pageParams,
  };
}

/**
 * One page per fetch, as `{ commits, lanes }`. `ref` is a branch, or undefined for every
 * branch. The pages loaded are always one unbroken stretch, though it need not start at the
 * newest commit: see loadCommitsAround. Only the first page needs `lanes`, so reading older
 * ones leaves them out. `meta.readPages` rereads all of them together: see refreshTogether.
 */
export const commitsQuery = (repositoryId, ref) =>
  infiniteQueryOptions({
    queryKey: queryKeys.commits(repositoryId, ref),
    queryFn: cancellable(async ({ pageParam, signal, client }) => {
      const loaded = client.getQueryData(queryKeys.commits(repositoryId, ref));
      const isOlder = loaded !== undefined && pageParam > loaded.pageParams[0];
      const [commits, lanes] = await Promise.all([
        gitApi.getCommits(
          repositoryId,
          { ref, limit: COMMIT_PAGE_SIZE, skip: pageParam },
          { signal },
        ),
        isOlder ? undefined : readLanes(repositoryId, ref, pageParam, { signal }),
      ]);
      return { commits, lanes };
    }),
    initialPageParam: 0,
    getNextPageParam: ({ commits }, _pages, skip) =>
      commits.length < COMMIT_PAGE_SIZE ? undefined : skip + COMMIT_PAGE_SIZE,
    getPreviousPageParam: (_page, _pages, skip) =>
      skip > 0 ? Math.max(skip - COMMIT_PAGE_SIZE, 0) : undefined,
    meta: {
      readPages: (pages) => readHistory(repositoryId, ref, pages),
    },
  });

/** Puts another stretch of the history on show, in place of the one there now. */
async function showHistory(queryClient, repositoryId, ref, stretch) {
  const { queryKey } = commitsQuery(repositoryId, ref);
  const data = await readHistory(repositoryId, ref, stretch);
  // A page still loading would land on top of these, and drop them.
  await queryClient.cancelQueries({ queryKey, exact: true });
  stretch.signal?.throwIfAborted();
  queryClient.setQueryData(queryKey, data);
  return data;
}

/**
 * Finds a commit and loads the history around it, unless it is loaded already. However far
 * back it is, this loads only a few pages, and the list goes on from there both ways as it
 * is scrolled. `target` is `{ time }`, `{ branch }` or `{ tag }`.
 *
 * Resolves with what gitApi.locateCommit found: `{ index, hash, reached }`, or null.
 */
export async function loadCommitsAround(queryClient, repositoryId, ref, target, { signal } = {}) {
  const position = await gitApi.locateCommit(repositoryId, { ref, ...target }, { signal });
  if (!position) return null;

  const loaded = queryClient.getQueryData(queryKeys.commits(repositoryId, ref));
  const isLoaded = loaded?.pages.some(({ commits }) =>
    commits.some(({ hash }) => hash === position.hash),
  );
  if (!isLoaded) {
    await showHistory(queryClient, repositoryId, ref, {
      ...pagesAround(position.index, COMMIT_PAGE_SIZE),
      signal,
    });
  }
  return position;
}

/** Goes back to the newest commits from further down, resolving with the first one's hash. */
export async function loadNewestCommits(queryClient, repositoryId, ref) {
  const { pages } = await showHistory(queryClient, repositoryId, ref, { pageCount: 1 });
  return pages[0].commits[0]?.hash;
}

/**
 * Not polled. Changes made outside the app, in editors and terminals, show on switching
 * to the tab or coming back to the window (see useAutoFetch), and after any git action.
 */
export function useStatus(repositoryId) {
  return useQuery(statusQuery(repositoryId));
}

export function useBranches(repositoryId) {
  return useQuery(branchesQuery(repositoryId));
}

export function useRemotes(repositoryId) {
  return useQuery({
    queryKey: queryKeys.remotes(repositoryId),
    queryFn: cancellable(({ signal }) => gitApi.getRemotes(repositoryId, { signal })),
  });
}

/** Out here so that it keeps its identity, as React Query runs it again whenever that changes. */
const selectHistory = ({ pages }) => ({
  commits: pages.flatMap(({ commits }) => commits),
  lanes: pages[0].lanes ?? NO_LANES,
});

/**
 * The stretch of history loaded, as `data.commits`, and where the git tree stands at its
 * top, as `data.lanes`. There are newer commits above it while `hasPreviousPage`.
 */
export function useCommits(repositoryId, ref) {
  return useInfiniteQuery({ ...commitsQuery(repositoryId, ref), select: selectHistory });
}

export function useCommitDetails(repositoryId, hash) {
  return useQuery({
    queryKey: queryKeys.commit(repositoryId, hash),
    queryFn: cancellable(({ signal }) => gitApi.getCommitDetails(repositoryId, hash, { signal })),
  });
}

/** Where a commit can be seen on its remote's website: see gitApi.getCommitLink. */
export const commitLinkQuery = (repositoryId, hash) =>
  queryOptions({
    queryKey: queryKeys.commitLink(repositoryId, hash),
    queryFn: cancellable(({ signal }) => gitApi.getCommitLink(repositoryId, hash, { signal })),
  });

export function useCommitLink(repositoryId, hash) {
  return useQuery(commitLinkQuery(repositoryId, hash));
}

export function useCommitDiff(repositoryId, hash, file, { fullFile, ignoreWhitespace = false }) {
  return useQuery({
    queryKey: queryKeys.commitDiff(repositoryId, hash, { ...file, fullFile, ignoreWhitespace }),
    queryFn: cancellable(({ signal }) =>
      gitApi.getCommitDiff(repositoryId, hash, { ...file, fullFile, ignoreWhitespace }, { signal }),
    ),
    gcTime: DIFF_GC_MS,
    enabled: Boolean(file),
  });
}

/** Both versions of an image a commit changed. `file` is `{ path, originalPath }`. */
export function useCommitImage(repositoryId, hash, file) {
  return useQuery({
    queryKey: queryKeys.commitImage(repositoryId, hash, file),
    queryFn: cancellable(({ signal }) =>
      gitApi.getCommitImage(repositoryId, hash, file, { signal }),
    ),
    gcTime: DIFF_GC_MS,
  });
}

/**
 * Open pull requests, with their reviews and checks where the host says. These change on
 * the host rather than here, so git actions leave them be.
 */
export function usePullRequests(repositoryId) {
  return useQuery({
    queryKey: queryKeys.pullRequests(repositoryId),
    queryFn: cancellable(({ signal }) => gitApi.getPullRequests(repositoryId, { signal })),
    staleTime: PULL_REQUESTS_STALE_MS,
  });
}

export function useTags(repositoryId, { enabled = true } = {}) {
  return useQuery({
    queryKey: queryKeys.tags(repositoryId),
    queryFn: cancellable(({ signal }) => gitApi.getTags(repositoryId, { signal })),
    enabled,
  });
}

/** Which remotes have a tag. Read fresh each time, as someone else may have pushed or deleted it. */
export function useTagRemotes(repositoryId, name) {
  return useQuery({
    queryKey: queryKeys.tagRemotes(repositoryId, name),
    queryFn: cancellable(({ signal }) => gitApi.getTagRemotes(repositoryId, { name }, { signal })),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

export function useStashes(repositoryId) {
  return useQuery(stashesQuery(repositoryId));
}

/** HEAD's reflog, newest first, each entry marked with whether a branch still has it. */
export function useReflog(repositoryId) {
  return useQuery({
    queryKey: queryKeys.reflog(repositoryId),
    queryFn: cancellable(({ signal }) => gitApi.getReflog(repositoryId, {}, { signal })),
  });
}

/** The repository's working trees, the main one first. */
export function useWorktrees(repositoryId) {
  return useQuery({
    queryKey: queryKeys.worktrees(repositoryId),
    queryFn: cancellable(({ signal }) => gitApi.getWorktrees(repositoryId, { signal })),
  });
}

/** A stash's files. A stash never changes, so its hash is enough to cache it by. */
export function useStashDetails(repositoryId, hash) {
  return useQuery({
    queryKey: queryKeys.stash(repositoryId, hash),
    queryFn: cancellable(({ signal }) => gitApi.getStashDetails(repositoryId, hash, { signal })),
  });
}

export function useStashDiff(repositoryId, hash, file, { fullFile, ignoreWhitespace = false }) {
  return useQuery({
    queryKey: queryKeys.stashDiff(repositoryId, hash, { ...file, fullFile, ignoreWhitespace }),
    queryFn: cancellable(({ signal }) =>
      gitApi.getStashDiff(repositoryId, hash, { ...file, fullFile, ignoreWhitespace }, { signal }),
    ),
    gcTime: DIFF_GC_MS,
    enabled: Boolean(file),
  });
}

/** Both versions of an image in a stash. `file` is `{ path, originalPath, untracked }`. */
export function useStashImage(repositoryId, hash, file) {
  return useQuery({
    queryKey: queryKeys.stashImage(repositoryId, hash, file),
    queryFn: cancellable(({ signal }) => gitApi.getStashImage(repositoryId, hash, file, { signal })),
    gcTime: DIFF_GC_MS,
  });
}

/** What the repository's .gitty file offers to run. `found` is false when it has none. */
export function useScripts(repositoryId) {
  return useQuery({
    queryKey: queryKeys.scripts(repositoryId),
    queryFn: cancellable(({ signal }) => gitApi.getScripts(repositoryId, { signal })),
  });
}

/**
 * Every version of a conflicted file. Read once: refetching while someone is resolving
 * it would reset their work, and resolving it ends the conflict anyway.
 */
export function useConflict(repositoryId, path) {
  return useQuery({
    queryKey: queryKeys.conflict(repositoryId, path),
    queryFn: cancellable(({ signal }) => gitApi.getConflict(repositoryId, { path }, { signal })),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/** Both versions of an uncommitted image. `file` is `{ path, staged }`. */
export function useImage(repositoryId, { path, staged }) {
  return useQuery({
    queryKey: queryKeys.image(repositoryId, { path, staged }),
    queryFn: cancellable(({ signal }) => gitApi.getImage(repositoryId, { path, staged }, { signal })),
    gcTime: DIFF_GC_MS,
  });
}

/** `file` is `{ path, staged, untracked }`, or null when nothing is selected. */
export function useDiff(repositoryId, file, { fullFile, ignoreWhitespace = false }) {
  return useQuery({
    queryKey: queryKeys.diff(repositoryId, { ...file, fullFile, ignoreWhitespace }),
    queryFn: cancellable(({ signal }) =>
      gitApi.getDiff(repositoryId, { ...file, fullFile, ignoreWhitespace }, { signal }),
    ),
    gcTime: DIFF_GC_MS,
    enabled: Boolean(file),
  });
}

/**
 * What merging `source` into `target` would bring in. Waits for both, and keeps the last
 * answer on screen while the next branch's loads, so the dialog doesn't jump.
 */
export function useMergePreview(repositoryId, source, target) {
  return useQuery({
    queryKey: queryKeys.mergePreview(repositoryId, source, target),
    queryFn: cancellable(({ signal }) =>
      gitApi.previewMerge(repositoryId, { source, target }, { signal }),
    ),
    enabled: Boolean(source && target),
    placeholderData: (previous) => previous,
    retry: false,
  });
}

/** Branches that some of a mono repo's repositories have. None outside a mono repo. */
export function useSpanningBranches(repositoryId, { enabled }) {
  return useQuery({
    queryKey: queryKeys.spanningBranches(repositoryId),
    queryFn: cancellable(({ signal }) => gitApi.getSpanningBranches(repositoryId, { signal })),
    enabled,
  });
}

/** Where each repository would go to work on `branch` across a mono repo's group. */
export const spanPlanQuery = (repositoryId, branch) => ({
  queryKey: queryKeys.spanPlan(repositoryId, branch),
  queryFn: cancellable(({ signal }) => gitApi.getSpanPlan(repositoryId, { branch }, { signal })),
  // Read fresh each time, as staged changes anywhere decide whether it can go ahead.
  staleTime: 0,
  retry: false,
});

export function useSpanPlan(repositoryId, branch) {
  return useQuery(spanPlanQuery(repositoryId, branch));
}

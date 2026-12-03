import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query';
import { gitApi } from '../api';
import { cancellable } from './cancellable.js';
import { readPages, splitIntoPages } from './pages.js';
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

/**
 * One page per fetch. `ref` is a branch, or undefined for every branch. `meta.readPages`
 * rereads the pages loaded so far in a few large requests rather than one per page:
 * see refreshTogether.
 */
export const commitsQuery = (repositoryId, ref) =>
  infiniteQueryOptions({
    queryKey: queryKeys.commits(repositoryId, ref),
    queryFn: cancellable(({ pageParam, signal }) =>
      gitApi.getCommits(
        repositoryId,
        { ref, limit: COMMIT_PAGE_SIZE, skip: pageParam },
        { signal },
      ),
    ),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length < COMMIT_PAGE_SIZE ? undefined : allPages.length * COMMIT_PAGE_SIZE,
    meta: {
      readPages: (pageCount, { signal }) =>
        readPages(
          ({ limit, skip }) => gitApi.getCommits(repositoryId, { ref, limit, skip }, { signal }),
          { pageCount, pageSize: COMMIT_PAGE_SIZE, maxPerRequest: MAX_COMMITS_PER_REQUEST },
        ),
    },
  });

/**
 * Loads older history into the cached list until `isDone(commits)` says it has what it
 * needs, history runs out, or `max` commits are loaded. Reads up to
 * MAX_COMMITS_PER_REQUEST at a time, rather than a page per request as scrolling does.
 * Resolves with every commit loaded and whether that is the whole history.
 */
export async function loadCommitsUntil(queryClient, repositoryId, ref, isDone, { max }) {
  const { queryKey } = commitsQuery(repositoryId, ref);
  // A page still loading would land on top of these, and drop them.
  await queryClient.cancelQueries({ queryKey, exact: true });
  const data = queryClient.getQueryData(queryKey);
  let commits = data?.pages.flat() ?? [];
  let isComplete = Boolean(data) && data.pages.at(-1).length < COMMIT_PAGE_SIZE;

  while (!isDone(commits) && !isComplete && commits.length < max) {
    // Whole pages, so each one still starts where scrolling would ask for it.
    const limit = Math.min(MAX_COMMITS_PER_REQUEST, max - commits.length);
    const batch = await gitApi.getCommits(repositoryId, { ref, limit, skip: commits.length });
    commits = [...commits, ...batch];
    isComplete = batch.length < limit;
    queryClient.setQueryData(queryKey, splitIntoPages(commits, COMMIT_PAGE_SIZE));
  }
  return { commits, isComplete };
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

export function useCommits(repositoryId, ref) {
  return useInfiniteQuery({
    ...commitsQuery(repositoryId, ref),
    select: (data) => data.pages.flat(),
  });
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

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { gitApi } from '../api';
import { isFetchDue, isReturnRefreshDue } from './autoFetch.js';
import { mutationKeys, queryKeys } from './queryKeys.js';
import { refreshTogether } from './refreshTogether.js';
import { useFetchAllRepositories } from './repositories.js';

/** When every repository was last fetched automatically, this app start. */
let fetchedAllAt = null;
/** When each repository was last fetched automatically, by id. */
const fetchedAt = new Map();
/** Repositories with a fetch on its way, so one visit never starts two. */
const fetching = new Set();
/** What is watching `fetching`, to show a fetch under way. */
const fetchingListeners = new Set();

function setFetching(repositoryId, isFetching) {
  if (isFetching) fetching.add(repositoryId);
  else fetching.delete(repositoryId);
  for (const listener of fetchingListeners) listener();
}

function watchFetching(listener) {
  fetchingListeners.add(listener);
  return () => fetchingListeners.delete(listener);
}

/** True while a repository is being fetched in the background, on entering or returning to it. */
export function useIsAutoFetching(repositoryId) {
  return useSyncExternalStore(watchFetching, () => fetching.has(repositoryId));
}

/**
 * Rereads everything on screen for a repository, in one go. The repository list is only
 * marked stale: rereading it runs git in every linked repository, and only the
 * repositories page shows what changed, which rereads it on opening.
 */
function refreshRepository(queryClient, repositoryId) {
  return Promise.all([
    refreshTogether(queryClient, queryKeys.repository(repositoryId), {
      isSuperseded: () =>
        queryClient.isMutating({ mutationKey: mutationKeys.gitAction(repositoryId) }) > 0,
    }),
    queryClient.invalidateQueries({ queryKey: queryKeys.repositoryList(), refetchType: 'none' }),
  ]);
}

/**
 * Fetches a repository from its remotes quietly, then refreshes it if anything came in.
 * Usually nothing has, and the page read everything a moment ago on opening.
 */
function fetchRepository(queryClient, repositoryId) {
  if (fetching.has(repositoryId)) return;
  setFetching(repositoryId, true);
  fetchedAt.set(repositoryId, Date.now());
  gitApi
    .fetch(repositoryId)
    .then((result) => result?.changed !== false && refreshRepository(queryClient, repositoryId))
    .catch(() => {})
    .finally(() => setFetching(repositoryId, false));
}

/**
 * Fetches from the remotes quietly on switching tabs. Entering a repository's tab,
 * or opening a new one, fetches that repository every time. The repositories page
 * fetches every repository, at most once a minute. Failures are left for a manual
 * fetch to report.
 *
 * Coming back to the app, from another app or after minimizing it, rereads the open
 * tab straight away, so changes made elsewhere, such as a commit in a terminal, show
 * up. It also fetches from the remotes if that hasn't happened in the last minute.
 */
export function useAutoFetch(activeRepositoryId) {
  const queryClient = useQueryClient();
  const { mutate: fetchAll } = useFetchAllRepositories();

  useEffect(() => {
    if (activeRepositoryId === null) {
      const now = Date.now();
      if (!isFetchDue(fetchedAllAt, now)) return;
      // Marked before it finishes, so a failing remote is not retried on every visit.
      fetchedAllAt = now;
      fetchAll();
      return;
    }
    fetchRepository(queryClient, activeRepositoryId);
  }, [activeRepositoryId, fetchAll, queryClient]);

  useEffect(() => {
    let refreshedAt = null;

    // Switching to another app and back fires `focus` but leaves the page visible, so
    // React Query's own refetch on focus, which waits for it to become visible, misses it.
    const onReturn = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (!isReturnRefreshDue(refreshedAt, now)) return;
      refreshedAt = now;

      if (activeRepositoryId === null) {
        if (isFetchDue(fetchedAllAt, now)) {
          fetchedAllAt = now;
          fetchAll();
        } else {
          refreshTogether(queryClient, queryKeys.repositoryList()).catch(() => {});
        }
        return;
      }

      // A git action under way refreshes everything itself once it's done.
      const isActing = queryClient.isMutating({
        mutationKey: mutationKeys.gitAction(activeRepositoryId),
      });
      if (isActing > 0) return;
      refreshRepository(queryClient, activeRepositoryId).catch(() => {});
      if (isFetchDue(fetchedAt.get(activeRepositoryId) ?? null, now)) {
        fetchRepository(queryClient, activeRepositoryId);
      }
    };

    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [activeRepositoryId, fetchAll, queryClient]);
}

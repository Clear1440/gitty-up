import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { gitApi } from '../api';
import { cancellable } from './cancellable.js';
import { queryKeys } from './queryKeys.js';

/** Every repository's profile, as a mono repo and its members share their config. */
const isProfileQuery = ({ queryKey }) =>
  queryKey[0] === queryKeys.allRepositories()[0] && queryKey.at(-1) === 'profile';

/**
 * The git profile a repository is on, as `{ profileId, userName, userEmail, sign }`, with
 * `mixed` for a mono repo whose repositories are on different ones.
 */
export function useRepositoryProfile(repositoryId) {
  return useQuery({
    queryKey: queryKeys.profile(repositoryId),
    queryFn: cancellable(({ signal }) => gitApi.getProfile(repositoryId, { signal })),
  });
}

/** Switches a repository to a profile, or with null back to the global config. */
export function useSetRepositoryProfile(repositoryId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (profileId) => gitApi.setProfile(repositoryId, { profileId }),
    onSuccess: async (profile) => {
      queryClient.setQueryData(queryKeys.profile(repositoryId), profile);
      await queryClient.invalidateQueries({
        predicate: (query) => isProfileQuery(query) && query.queryKey[2] !== repositoryId,
      });
    },
  });
}

/**
 * The profiles of several repositories at once, read only while `enabled`, such as while
 * a menu offering to change them is open.
 */
export function useRepositoryProfiles(repositoryIds, { enabled = true } = {}) {
  return useQueries({
    queries: repositoryIds.map((repositoryId) => ({
      queryKey: queryKeys.profile(repositoryId),
      queryFn: cancellable(({ signal }) => gitApi.getProfile(repositoryId, { signal })),
      enabled,
    })),
  });
}

/**
 * Switches several repositories to one profile, or with null back to the global config.
 * Each is tried, so one that fails doesn't stop the rest. Resolves with those that
 * failed, as `{ repositoryId, error }`.
 */
export function useSetProfileOfMany() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ repositoryIds, profileId }) => {
      const results = await Promise.allSettled(
        repositoryIds.map((repositoryId) => gitApi.setProfile(repositoryId, { profileId })),
      );
      return results.flatMap((result, index) =>
        result.status === 'rejected'
          ? [{ repositoryId: repositoryIds[index], error: result.reason }]
          : [],
      );
    },
    // A worktree shares its config with the repository it came from, so all are reread.
    onSettled: () => invalidateProfiles(queryClient),
  });
}

/** Reads every repository's profile again, after the profiles themselves have changed. */
export const invalidateProfiles = (queryClient) =>
  queryClient.invalidateQueries({ predicate: isProfileQuery });

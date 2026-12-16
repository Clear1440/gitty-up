import { notifyManager } from '@tanstack/react-query';

/** How many pages an infinite query holds, and the param of its first, if it has any. */
function loadedPages({ state: { data } }) {
  return { pageCount: Math.max(data?.pages.length ?? 1, 1), start: data?.pageParams[0] };
}

/** The data an infinite query would hold after refetching as many pages as it has now. */
async function fetchInfinite(query, fetchPage) {
  const { initialPageParam, getNextPageParam } = query.options;
  const { pageCount, start } = loadedPages(query);
  const pages = [];
  const pageParams = [];

  let pageParam = start ?? initialPageParam;
  for (let index = 0; index < pageCount; index += 1) {
    const page = await fetchPage(pageParam);
    pages.push(page);
    pageParams.push(pageParam);
    pageParam = getNextPageParam(page, pages, pageParam, pageParams);
    if (pageParam === undefined || pageParam === null) break;
  }
  return { pages, pageParams };
}

/**
 * Runs a query's own fetch without putting the result in the cache. An infinite query
 * whose `meta.readPages({ pageCount, start, signal })` is set rereads its pages through that
 * instead, `start` being the param of the first, as the commit history does to read many pages in one request.
 */
function fetchFresh(queryClient, query) {
  const { queryFn } = query.options;
  if (typeof queryFn !== 'function') throw new Error('No query function to call');
  const signal = new AbortController().signal;
  const fetchPage = (pageParam) =>
    queryFn({
      client: queryClient,
      queryKey: query.queryKey,
      meta: query.meta,
      signal,
      pageParam,
      direction: 'forward',
    });
  const isInfinite = typeof query.options.getNextPageParam === 'function';
  if (!isInfinite) return fetchPage(undefined);
  const readPages = query.meta?.readPages;
  if (typeof readPages !== 'function') return fetchInfinite(query, fetchPage);
  return readPages({ ...loadedPages(query), signal });
}

/**
 * Refetches every query under `queryKey` that is on screen, and puts all the answers in
 * the cache at once. Invalidating instead lets each one land as it arrives, so the page
 * changes several times over, the status before the branches before the history, and
 * can show a mix of before and after. Those not on screen are marked stale, to refetch
 * when next shown, and so are any that left the screen while this was reading them.
 *
 * A query that fails is left to refetch the usual way, so it shows its error as usual.
 *
 * `isSuperseded` is asked once everything is read. When it says so, the answers are dropped:
 * a git action asked for meanwhile already shows what it will do, which they would take
 * back off the screen, and it refreshes everything itself once it is done.
 */
export async function refreshTogether(queryClient, queryKey, { isSuperseded = () => false } = {}) {
  const queries = queryClient.getQueryCache().findAll({ queryKey });
  const shown = queries.filter((query) => query.isActive());

  const results = await Promise.all(
    shown.map(async (query) => {
      try {
        return { query, ok: true, data: await fetchFresh(queryClient, query) };
      } catch {
        return { query, ok: false };
      }
    }),
  );

  if (isSuperseded()) return;

  notifyManager.batch(() => {
    for (const { query, ok, data } of results) {
      // One left meanwhile may have been trimmed, and must not get every page back.
      if (ok && query.isActive()) queryClient.setQueryData(query.queryKey, data);
    }
  });

  await Promise.all([
    queryClient.invalidateQueries({
      queryKey,
      refetchType: 'none',
      predicate: (query) => !query.isActive(),
    }),
    ...results
      .filter(({ ok }) => !ok)
      .map(({ query }) => queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true })),
  ]);
}

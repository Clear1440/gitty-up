import { InfiniteQueryObserver, QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gitApi } from '../api';
import { commitsQuery, loadCommitsAround, loadNewestCommits } from './git.js';
import { refreshTogether } from './refreshTogether.js';

vi.mock('../api', () => ({
  gitApi: { getCommits: vi.fn(), getGraphLanes: vi.fn(), locateCommit: vi.fn() },
}));

const REPO = 'r1';
let history;
let queryClient;
let observer;
let hide;

/** Every commit loaded, checking that they are one unbroken stretch. */
function loaded() {
  const { pages, pageParams } = queryClient.getQueryData(commitsQuery(REPO).queryKey);
  const hashes = pages.flatMap(({ commits }) => commits.map(({ hash }) => hash));
  const start = pageParams[0];
  expect(hashes).toEqual(history.slice(start, start + hashes.length).map(({ hash }) => hash));
  return { start, end: start + hashes.length, lanes: pages[0].lanes };
}

const goTo = (index) => {
  gitApi.locateCommit.mockResolvedValue({ index, hash: `c${index}`, reached: true });
  return loadCommitsAround(queryClient, REPO, undefined, { time: 0 });
};

beforeEach(async () => {
  vi.clearAllMocks();
  history = Array.from({ length: 50_030 }, (_, index) => ({ hash: `c${index}` }));
  gitApi.getCommits.mockImplementation(async (_id, { limit, skip }) =>
    history.slice(skip, skip + limit),
  );
  gitApi.getGraphLanes.mockImplementation(async (_id, { skip }) => ({ lanes: [], after: skip }));
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  observer = new InfiniteQueryObserver(queryClient, { ...commitsQuery(REPO), staleTime: Infinity });
  hide = observer.subscribe(() => {});
  await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
});

afterEach(() => {
  hide();
  queryClient.clear();
});

describe('going to a commit', () => {
  it('loads only the pages around one far back, with where the tree stands there', async () => {
    gitApi.getCommits.mockClear();

    await goTo(40_250);

    expect(loaded()).toEqual({
      start: 40_100,
      end: 40_400,
      lanes: { lanes: [], after: 40_100 },
    });
    expect(gitApi.getCommits).toHaveBeenCalledTimes(1);
  });

  it('loads nothing for one that is loaded already', async () => {
    gitApi.getCommits.mockClear();
    await goTo(50);
    expect(gitApi.getCommits).not.toHaveBeenCalled();
    expect(loaded()).toMatchObject({ start: 0, end: 100 });
  });

  it('then loads on both ways, without reading the tree again for older commits', async () => {
    await goTo(40_250);
    gitApi.getGraphLanes.mockClear();

    await observer.fetchNextPage();
    expect(loaded()).toMatchObject({ start: 40_100, end: 40_500 });
    expect(gitApi.getGraphLanes).not.toHaveBeenCalled();

    await observer.fetchPreviousPage();
    expect(loaded()).toMatchObject({ start: 40_000, end: 40_500, lanes: { after: 40_000 } });
  });

  it('knows where the history starts and ends', async () => {
    await goTo(150);
    expect(observer.getCurrentResult().hasPreviousPage).toBe(false);

    await goTo(50_029);
    expect(loaded().end).toBe(50_030);
    expect(observer.getCurrentResult().hasNextPage).toBe(false);
    expect(observer.getCurrentResult().hasPreviousPage).toBe(true);
  });

  it('leaves the list alone when there is no such commit', async () => {
    gitApi.locateCommit.mockResolvedValue(null);
    expect(await loadCommitsAround(queryClient, REPO, undefined, { branch: 'x' })).toBeNull();
    expect(loaded()).toMatchObject({ start: 0, end: 100 });
  });

  it('can go back to the newest commits', async () => {
    await goTo(40_250);
    expect(await loadNewestCommits(queryClient, REPO)).toBe('c0');
    expect(loaded()).toMatchObject({ start: 0, end: 100 });
  });
});

describe('refreshing part of the history', () => {
  it('stays where it is', async () => {
    await goTo(40_250);
    await refreshTogether(queryClient, commitsQuery(REPO).queryKey);
    expect(loaded()).toMatchObject({ start: 40_100, end: 40_400, lanes: { after: 40_100 } });
  });

  it('stays where it is when React Query refetches it page by page', async () => {
    await goTo(40_250);
    await observer.refetch();
    expect(loaded()).toMatchObject({ start: 40_100, end: 40_400, lanes: { after: 40_100 } });
  });

  it('starts from the top when the history no longer goes that far', async () => {
    await goTo(40_250);
    history = history.slice(0, 30);
    await refreshTogether(queryClient, commitsQuery(REPO).queryKey);
    expect(loaded()).toMatchObject({ start: 0, end: 30 });
  });
});

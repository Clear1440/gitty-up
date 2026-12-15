/**
 * Reads `pageCount` pages of an offset-paged list, from offset `start` on, in as few
 * requests as `maxPerRequest` allows, and splits the answer into pages as an infinite
 * query keeps them, with page `i` at offset `start + i * pageSize`.
 *
 * Git can only answer for an offset by walking every commit before it, so each page of
 * history costs more than the one before. Reading them one at a time costs a walk per
 * page; reading them together costs one walk per request.
 *
 * `fetchBatch({ limit, skip })` resolves with up to `limit` items from offset `skip`.
 */
export async function readPages(
  fetchBatch,
  { start = 0, pageCount, pageSize, maxPerRequest },
) {
  const wanted = Math.max(pageCount, 1) * pageSize;
  const items = [];
  while (items.length < wanted) {
    const limit = Math.min(maxPerRequest, wanted - items.length);
    const batch = await fetchBatch({ limit, skip: start + items.length });
    items.push(...batch);
    if (batch.length < limit) break;
  }
  return splitIntoPages(items, pageSize, start);
}

/**
 * Pages of `pageSize` items, and the offset each starts at, the first at `start`. Always at
 * least one page.
 */
export function splitIntoPages(items, pageSize, start = 0) {
  const count = Math.max(Math.ceil(items.length / pageSize), 1);
  const pages = [];
  const pageParams = [];
  for (let index = 0; index < count; index += 1) {
    pages.push(items.slice(index * pageSize, (index + 1) * pageSize));
    pageParams.push(start + index * pageSize);
  }
  return { pages, pageParams };
}

/**
 * Where to start loading so that the item at `index` has a page of its own, one before it
 * and one after: enough to scroll either way at once. Pages start at multiples of
 * `pageSize`, so loading newer ones ends exactly at the top of the list.
 */
export function pagesAround(index, pageSize) {
  const page = Math.floor(index / pageSize);
  const firstPage = Math.max(page - 1, 0);
  return { start: firstPage * pageSize, pageCount: page - firstPage + 2 };
}

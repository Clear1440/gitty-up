import { describe, expect, it } from 'vitest';
import { canQueueBehind, predictStatus } from './predictStatus.js';

const file = (path, status = 'modified', more = {}) => ({
  path,
  originalPath: null,
  status,
  ...more,
});
const statusWith = (areas) => ({
  branch: 'main',
  staged: [],
  unstaged: [],
  conflicted: [],
  ...areas,
});

describe('predictStatus', () => {
  it('moves staged files over, in the order git lists them', () => {
    const before = statusWith({
      staged: [file('a.js'), file('c.js')],
      unstaged: [file('b.js', 'deleted'), file('d.js'), file('new.js', 'untracked')],
    });

    const after = predictStatus(before, 'stage', { paths: ['new.js', 'b.js'] });

    expect(after.unstaged).toEqual([file('d.js')]);
    expect(after.staged).toEqual([
      file('a.js'),
      file('b.js', 'deleted'),
      file('c.js'),
      file('new.js', 'added'),
    ]);
    expect(after.branch).toBe('main');
  });

  it('leaves the status it is given as it was', () => {
    const before = statusWith({ staged: [file('b.js')], unstaged: [file('a.js')] });
    const copy = structuredClone(before);
    predictStatus(before, 'stage', { paths: ['a.js'] });
    expect(before).toEqual(copy);
  });

  it('lists a partly staged file once when the rest of it is staged', () => {
    const before = statusWith({ staged: [file('a.js', 'added')], unstaged: [file('a.js')] });
    const after = predictStatus(before, 'stage', { paths: ['a.js'] });
    expect(after.staged).toEqual([file('a.js', 'added')]);
    expect(after.unstaged).toEqual([]);
  });

  it('resolves a conflicted file by staging it', () => {
    const before = statusWith({ conflicted: [file('a.js', 'conflicted'), file('b.js', 'conflicted')] });
    const after = predictStatus(before, 'stage', { paths: ['a.js'] });
    expect(after.conflicted).toEqual([file('b.js', 'conflicted')]);
    expect(after.staged).toEqual([file('a.js')]);
  });

  it('puts unstaged files back, with new ones after the rest', () => {
    const before = statusWith({
      staged: [file('a.js', 'added'), file('c.js')],
      unstaged: [file('b.js'), file('z.js', 'untracked')],
    });
    const after = predictStatus(before, 'unstage', { paths: ['a.js', 'c.js'] });
    expect(after.staged).toEqual([]);
    expect(after.unstaged).toEqual([
      file('b.js'),
      file('c.js'),
      file('a.js', 'untracked'),
      file('z.js', 'untracked'),
    ]);
  });

  it('keeps what is staged of a file when discarding the rest', () => {
    const before = statusWith({ staged: [file('a.js')], unstaged: [file('a.js'), file('b.js')] });
    const after = predictStatus(before, 'discard', { paths: ['a.js'] });
    expect(after.staged).toEqual([file('a.js')]);
    expect(after.unstaged).toEqual([file('b.js')]);
  });

  it("keeps each of a mono repo's repositories together, in their own order", () => {
    const web = { repository: 'web' };
    const api = { repository: 'api' };
    const before = statusWith({
      mono: { members: [{ name: 'web' }, { name: 'api' }] },
      staged: [file('web/b.js', 'modified', web), file('api/a.js', 'modified', api)],
      unstaged: [file('web/c.js', 'modified', web)],
    });
    const after = predictStatus(before, 'stage', { paths: ['web/c.js'] });
    expect(after.staged.map(({ path }) => path)).toEqual(['web/b.js', 'web/c.js', 'api/a.js']);
  });

  it('has no answer for other actions, for every file at once, or before the first status', () => {
    expect(predictStatus(statusWith({}), 'commit', { message: 'x' })).toBeNull();
    expect(predictStatus(statusWith({}), 'stage', undefined)).toBeNull();
    expect(predictStatus(undefined, 'stage', { paths: ['a.js'] })).toBeNull();
  });
});

describe('canQueueBehind', () => {
  it('is true only of staging, unstaging and discarding files by name', () => {
    expect(canQueueBehind({ name: 'stage', input: { paths: ['a'] } })).toBe(true);
    expect(canQueueBehind({ name: 'discard', input: { paths: ['a'] } })).toBe(true);
    expect(canQueueBehind({ name: 'stage' })).toBe(false);
    expect(canQueueBehind({ name: 'commit', input: { message: 'x' } })).toBe(false);
  });
});

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getStatus } from '../server/git/gitService.js';
import { createDemoRepositories } from './demoRepositories.js';

let root;

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'gitty-up-demo-test-'));
});

afterAll(() => fs.rm(root, { recursive: true, force: true, maxRetries: 5 }));

it('stops each repository where the demo needs it', async () => {
  const found = {};
  for (const folder of createDemoRepositories(root)) {
    const { operation, conflicted, staged, unstaged } = await getStatus(folder);
    expect([...staged, ...unstaged]).toEqual([]);
    found[path.basename(folder)] = [operation, conflicted.length];
  }

  expect(found).toEqual({
    '1-merge-in-progress': ['merge', 3],
    '2-merge-not-started': [null, 0],
    '3-cherry-pick': ['cherry-pick', 3],
    '4-rebase': ['rebase', 3],
  });
});

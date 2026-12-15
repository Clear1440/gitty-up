/**
 * Runs this checkout's build of Gitty Up on practice repositories full of conflicts.
 * Each run has its own repositories, settings and port, so several can run at once, and
 * none of them touch ~/.gitty-up. They are deleted when it stops.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/start.js';
import { RepositoryStore } from '../server/store/repositoryStore.js';
import { createDemoRepositories } from './demoRepositories.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gitty-up-demo-'));

process.on('exit', () => {
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    // Something still has a file open. The system clears its temporary folder in time.
  }
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(0));

try {
  const dataDir = path.join(root, 'settings');
  const store = new RepositoryStore(dataDir);
  for (const folder of createDemoRepositories(path.join(root, 'repositories'))) {
    await store.add(folder);
  }

  const { port } = await startServer({
    host: '127.0.0.1',
    // Any free port, unless one is asked for.
    port: Number(process.env.GITTY_UP_PORT ?? 0),
    dataDir,
  });
  console.log(`\nGitty Up demo: http://localhost:${port}`);
  console.log(`Repositories:  ${path.join(root, 'repositories')}`);
  console.log('Ctrl+C stops the demo and deletes them. Run it again to start afresh.');
} catch (error) {
  console.error(`Could not start the demo: ${error.message}`);
  process.exit(1);
}

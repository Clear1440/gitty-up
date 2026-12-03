import { execFile } from 'node:child_process';
import { loadShellEnv } from '../../scripts/shellEnv.js';

const CLI_TIMEOUT_MS = 10_000;

/**
 * The token a host's own command line tool is signed in with, such as `gh auth token`,
 * or null when the tool isn't installed or isn't signed in. Many sign in with the tool
 * alone and clone over SSH, so git has no credential for the host to give.
 *
 * It runs with the environment a new terminal would have: an app opened from a launcher
 * may not have the tool on its PATH, nor a token the shell profile exports, which the
 * tool hands back too.
 */
export async function readCliToken({ command, args }) {
  const env = await loadShellEnv();
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { env, timeout: CLI_TIMEOUT_MS, windowsHide: true },
      (error, stdout) => {
        const token = error ? '' : String(stdout).trim();
        // One line of plain characters, never a message about signing in.
        resolve(/^[\w.-]+$/.test(token) ? token : null);
      },
    );
  });
}

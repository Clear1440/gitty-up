import { spawn } from 'node:child_process';

/** The program that opens a folder in the platform's file manager. */
function fileManagerCommand(platform) {
  if (platform === 'win32') return 'explorer.exe';
  if (platform === 'darwin') return 'open';
  return 'xdg-open';
}

/** Opening folders in the platform's own file manager: Explorer, Finder and so on. */
export class FileManagerHelper {
  static command(platform = process.platform) {
    return fileManagerCommand(platform);
  }

  /**
   * Opens `folder` in a file manager window. Settles once the program has started:
   * Explorer exits with 1 even when it succeeds, so its exit code says nothing.
   */
  static openFolder(folder) {
    return new Promise((resolve, reject) => {
      const child = spawn(FileManagerHelper.command(), [folder], {
        detached: true,
        stdio: 'ignore',
      });
      child.once('error', reject);
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
    });
  }
}

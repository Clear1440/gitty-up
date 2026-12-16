import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

/** Questions about files and folders on disk. */
export class FileSystemHelper {
  /** Whether anything exists at `target` that this process can reach. */
  static async exists(target) {
    try {
      await fs.access(target);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Compares folders the way the file system does: Windows ignores case and slash style, and
   * a symlinked folder is the folder it points to, as git names it (on macOS, /var is
   * /private/var). A folder that no longer exists is compared as written.
   */
  static isSame(a, b) {
    const normalize = (folder) => {
      let resolved = path.resolve(folder);
      try {
        resolved = realpathSync.native(resolved);
      } catch {
        // Gone, such as a worktree whose folder was deleted: git still lists it.
      }
      return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    };
    return normalize(a) === normalize(b);
  }

  /** Whether a folder is the top of a git working tree, going by its .git entry. */
  static isRepository(folder) {
    return FileSystemHelper.exists(path.join(folder, '.git'));
  }
}

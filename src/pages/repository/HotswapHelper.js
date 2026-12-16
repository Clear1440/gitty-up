import { PathHelper } from '../../utils/PathHelper.js';
import { TextHelper } from '../../utils/TextHelper.js';

/**
 * Questions about a repository's hotswap, as `status.hotswap` describes it: a worktree's
 * code swapped into the main working tree, whose own work is parked meanwhile.
 */
export class HotswapHelper {
  /** Why something that switches branches has to wait. */
  static SWAP_BACK_FIRST = 'Swap back first, as a worktree is hotswapped in here';

  /** Whether another worktree's code is swapped into the working tree of this tab. */
  static isSwapped({ hotswap }) {
    return Boolean(hotswap?.active && hotswap.isHost);
  }

  /** What was parked, by its branch, or its commit when it was on none. */
  static parkedName({ parked }) {
    return parked.branch ?? `commit ${parked.headHash.slice(0, 7)}`;
  }

  /** "main and its 3 changed files", or just "main" when nothing uncommitted is parked. */
  static describeParked(hotswap) {
    const name = HotswapHelper.parkedName(hotswap);
    const { changedCount } = hotswap.parked;
    if (changedCount === 0) return name;
    return `${name} and its ${TextHelper.countOf(changedCount, 'changed file')}`;
  }

  /** Whether the worktree in `folder` is the one swapped in. */
  static isSource({ hotswap }, folder) {
    return (
      HotswapHelper.isSwapped({ hotswap }) && PathHelper.isSame(folder, hotswap.source.worktreePath)
    );
  }

  /**
   * What a double click does to a row of the worktree list: 'swapOut', 'refresh',
   * 'swapIn' or 'open', or null for nothing. From a linked worktree's own tab nothing can
   * be swapped in, so it opens the other one.
   */
  static worktreeAction(status, worktree) {
    if (worktree.prunable) return null;
    if (worktree.isMain && HotswapHelper.isSwapped(status)) return 'swapOut';
    if (worktree.isCurrent) return null;
    // One cut off partway has to be put right before anything else is swapped in.
    if (HotswapHelper.isSwapped(status) && status.hotswap.interrupted) return null;
    if (!status.hotswap?.canHost) return 'open';
    if (!HotswapHelper.isSource(status, worktree.path)) return 'swapIn';
    return status.hotswap.mode === 'preview' ? 'refresh' : null;
  }

  /**
   * The same for a branch, in the sidebar or on a label in the history, with 'checkout' as
   * the usual answer, and 'blocked' for a branch that has to wait for swapping back.
   */
  static branchAction(status, branch, kind) {
    if (branch.isCurrent) return null;
    const isSwapped = HotswapHelper.isSwapped(status);
    const isLocal = kind === 'local';
    if (isLocal && isSwapped && branch.name === status.hotswap.parked.branch) return 'swapOut';
    if (isLocal && branch.worktreePath) {
      return HotswapHelper.worktreeAction(status, { path: branch.worktreePath });
    }
    return isSwapped ? 'blocked' : 'checkout';
  }
}

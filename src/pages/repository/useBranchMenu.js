import { useNavigate } from 'react-router';
import { paths } from '../../paths.js';
import { usePullRequests } from '../../queries/git.js';
import { useRemoteHosts } from '../../queries/pullRequests.js';
import { BranchHelper } from '../../utils/BranchHelper.js';
import { LinkHelper } from '../../utils/LinkHelper.js';
import { PathHelper } from '../../utils/PathHelper.js';
import { useCopyToClipboard } from '../../utils/useCopyToClipboard.js';
import { HotswapHelper } from './HotswapHelper.js';
import { PullRequestHelper } from './PullRequestHelper.js';
import { useRepositoryContext } from './RepositoryContext.js';
import { StatusHelper } from './StatusHelper.js';
import { hotswapItems, swapBackItem, useHotswap } from './useHotswap.js';
import { useWorktreeActions } from './useWorktreeActions.jsx';

/**
 * Opens the branch's pull request if it has one, or else offers to create one when its
 * remote is on a host that takes them. Pull requests stay with each repository's own
 * tab, so a mono repo gets neither. A main line is what pull requests go into, so it
 * isn't offered one.
 */
function usePullRequestItems(branch, kind) {
  const { repository, openDialog } = useRepositoryContext();
  const { data: pullRequests } = usePullRequests(repository.id);
  const { data: remoteHosts } = useRemoteHosts(repository.id);
  if (repository.isMono) return [];

  const remote = PullRequestHelper.remoteOf(branch, kind, remoteHosts?.defaultRemote);
  const host = remote ? remoteHosts?.hosts[remote] : null;
  const term = host?.term ?? 'pull request';
  const pullRequest = PullRequestHelper.findForBranch(pullRequests, branch, kind);
  if (pullRequest) {
    return [
      {
        key: 'open-pull-request',
        label: `Open ${term} #${pullRequest.number}`,
        title: PullRequestHelper.describe(pullRequest),
        onClick: () => LinkHelper.openExternal(pullRequest.url),
      },
    ];
  }
  const isMainLine = BranchHelper.isMainBranch(PullRequestHelper.remoteNameOf(branch, kind));
  if (!host || isMainLine) return [];
  return [
    {
      key: 'create-pull-request',
      label: `Create ${term}…`,
      onClick: () =>
        openDialog('createPullRequest', { branch: branch.name, remote: kind === 'remote' }),
    },
  ];
}

/**
 * What can be done with a branch, wherever it is shown. `kind` is 'local' or 'remote',
 * and `branch` is one from useBranches. Gives the menu's `items`, and `activate` for a
 * double click, which `hint` describes. That checks the branch out, except that the
 * checked out branch's upstream, or a remote branch of its name, is pulled instead, and one
 * checked out in another worktree is previewed here, or opened when it can't be.
 */
export function useBranchMenu(branch, kind) {
  const navigate = useNavigate();
  const { repository, status, run, openDialog, isBusy } = useRepositoryContext();
  const { open: openWorktree, createWorktree } = useWorktreeActions();
  const copy = useCopyToClipboard();
  const hotswap = useHotswap();

  const isRemote = kind === 'remote';
  const isProtected = isRemote && BranchHelper.isProtectedOnRemote(branch.localName);
  const isFixed = !isRemote && BranchHelper.isFixedBranch(branch);
  // A mono repo merges in every repository at once, but rebasing stays with each one.
  const canRebase = !repository.isMono;
  const blocked = StatusHelper.isBlocked(status, isBusy);
  const currentName = StatusHelper.currentBranchName(status);

  // Git checks a branch out in one working tree at a time, so one taken there stays there.
  const worktreePath = !isRemote && !branch.isCurrent ? branch.worktreePath : null;

  // The remote branch the checked out one tracks, or one of the same name, is already
  // checked out through it, so opening it brings in what it has instead. One that isn't
  // tracked, as when the branch was made from origin/main, is pulled from by name.
  const isUpstream = !status.upstreamGone && status.upstream === branch.name;
  const pullsInto =
    isRemote && status.branch && (isUpstream || status.branch === branch.localName)
      ? status.branch
      : null;
  const pull = () => run('pull', isUpstream ? { mode: 'merge' } : { mode: 'merge', from: branch.name });

  const checkout = () => run('checkout', { branch: branch.name, remote: isRemote });

  const action = pullsInto ? 'pull' : HotswapHelper.branchAction(status, branch, kind);
  const { isSwapped } = hotswap;
  const parkedName = isSwapped ? HotswapHelper.parkedName(status.hotswap) : null;
  const isParked = !isRemote && isSwapped && branch.name === status.hotswap.parked.branch;
  // Taken over, the branch is checked out here, and its worktree is on no branch.
  const isSwappedIn = !isRemote && isSwapped && branch.name === status.hotswap.source.branch;
  // Swapping back needs both to be as they were.
  const isHeld = isParked || isSwappedIn;
  const worktreeOf = isSwappedIn ? status.hotswap.source.worktreePath : worktreePath;

  const hint = {
    pull: `Double-click to pull it into ${pullsInto}`,
    checkout: 'Double-click to check out',
    open: 'Double-click to open its worktree',
    swapIn: 'Double-click to preview it here',
    refresh: 'Previewed here. Double-click to refresh it from its worktree',
    swapOut: 'Parked by the hotswap. Double-click to swap back',
    blocked: `Swap back to ${parkedName} before checking out another branch`,
  }[action];

  const activate = () => {
    if (action === 'open') openWorktree(worktreePath);
    else if (blocked) return;
    else if (action === 'pull') pull();
    else if (action === 'checkout') checkout();
    else if (action === 'swapIn') {
      hotswap.swapIn(worktreePath, { name: PathHelper.folderNameOf(worktreePath) });
    } else if (action === 'refresh') hotswap.refresh();
    else if (action === 'swapOut') hotswap.swapOut();
  };

  const copyName = () => copy(branch.name);

  const pullRequestItems = usePullRequestItems(branch, kind);

  const worktreeItems = repository.isMono
    ? []
    : [
        worktreePath
          ? {
              key: 'open-worktree',
              label: 'Open its worktree',
              title: worktreePath,
              onClick: () => openWorktree(worktreePath),
            }
          : {
              key: 'worktree',
              label: 'Check out in a new worktree…',
              disabled: branch.isCurrent,
              onClick: () => createWorktree({ branch: branch.name }),
            },
        {
          key: 'worktree-new-branch',
          label: 'New branch in a new worktree…',
          onClick: () => createWorktree({ startPoint: branch.name }),
        },
      ];

  const items = [
    {
      key: 'show-only',
      label: 'Show only this branch',
      onClick: () => navigate(paths.history(repository.id, branch.name)),
    },
    isParked
      ? swapBackItem(status, hotswap)
      : {
          key: 'checkout',
          label: 'Checkout',
          title: worktreePath
            ? `Checked out in ${worktreePath}`
            : isSwapped && !branch.isCurrent
              ? `Swap back to ${parkedName} first`
              : undefined,
          disabled: branch.isCurrent || blocked || isSwapped || Boolean(worktreePath),
          onClick: checkout,
        },
    ...(worktreeOf
      ? hotswapItems(hotswap, status, {
          path: worktreeOf,
          name: PathHelper.folderNameOf(worktreeOf),
          hasBranch: true,
        })
      : []),
    ...(pullsInto
      ? [
          {
            key: 'pull',
            label: `Pull into ${pullsInto}`,
            disabled: blocked,
            onClick: pull,
          },
        ]
      : []),
    ...(branch.isCurrent
      ? []
      : [
          {
            key: 'merge',
            label: `Merge ${branch.name} into ${currentName}`,
            disabled: blocked,
            onClick: () => openDialog('merge', { branch: branch.name }),
          },
        ]),
    // A remote branch can't be committed to, and a detached HEAD has no branch to merge.
    ...(branch.isCurrent || isRemote || !status.branch
      ? []
      : [
          {
            key: 'merge-into',
            label: `Merge ${status.branch} into ${branch.name}`,
            title: isSwapped ? `Swap back to ${parkedName} first` : undefined,
            disabled: blocked || isSwapped,
            onClick: () => openDialog('mergeInto', { target: branch.name }),
          },
        ]),
    ...(canRebase
      ? [
          {
            key: 'rebase',
            label: `Rebase ${currentName} onto this`,
            disabled: branch.isCurrent || blocked,
            onClick: () => openDialog('merge', { branch: branch.name, mode: 'rebase' }),
          },
        ]
      : []),
    {
      key: 'new',
      label: 'New branch from here…',
      onClick: () => openDialog('createBranch', { startPoint: branch.name }),
    },
    ...worktreeItems,
    ...(pullRequestItems.length > 0 ? [{ type: 'divider' }, ...pullRequestItems] : []),
    { type: 'divider' },
    ...(isRemote
      ? []
      : [
          {
            key: 'rename',
            label: repository.isMono ? 'Rename in every repository…' : 'Rename…',
            title: isFixed
              ? `${branch.name} is a main line and keeps its name`
              : isHeld
                ? 'Swap back first'
                : undefined,
            disabled: isBusy || isFixed || isHeld,
            onClick: () =>
              openDialog('renameBranch', {
                name: branch.name,
                upstream: branch.upstreamGone ? null : branch.upstream,
              }),
          },
        ]),
    { key: 'copy-name', label: 'Copy branch name', onClick: copyName },
    { type: 'divider' },
    isRemote
      ? {
          key: 'delete-remote',
          label: branch.remote ? `Delete from ${branch.remote}…` : 'Delete from remote…',
          danger: true,
          title: isProtected ? `${branch.localName} is protected on its remote` : undefined,
          disabled: blocked || !branch.remote || isProtected,
          onClick: () =>
            openDialog('deleteRemoteBranch', {
              name: branch.name,
              remote: branch.remote,
              localName: branch.localName,
            }),
        }
      : {
          key: 'delete',
          label: 'Delete…',
          danger: true,
          title: isHeld ? 'Swap back first' : undefined,
          disabled: branch.isCurrent || isHeld,
          onClick: () =>
            openDialog('deleteBranch', {
              name: branch.name,
              upstream: branch.upstreamGone ? null : branch.upstream,
            }),
        },
  ];

  return { items, activate, hint };
}

import { useQueryClient } from '@tanstack/react-query';
import { App } from 'antd';
import { useConfirmDanger } from '../../../components/useConfirmDanger.js';
import { commitLinkQuery } from '../../../queries/git.js';
import { useRemoteHosts } from '../../../queries/pullRequests.js';
import { LinkHelper } from '../../../utils/LinkHelper.js';
import { CommitHelper } from '../CommitHelper.js';
import { HotswapHelper } from '../HotswapHelper.js';
import { useRepositoryContext } from '../RepositoryContext.js';
import { StatusHelper } from '../StatusHelper.js';
import { usePatchActions } from '../usePatchActions.js';
import { groupRefs } from './groupRefs.js';

/**
 * What can be done with a commit in the history: its menu `items`, and `checkout` for a
 * double click. A commit that one local branch ends on checks out that branch, as that
 * is nearly always what was meant, rather than leaving HEAD on no branch.
 */
export function useCommitMenu(commit) {
  const { repository, status, run, openDialog, isBusy } = useRepositoryContext();
  const confirmDanger = useConfirmDanger();
  const { savePatch } = usePatchActions();
  const queryClient = useQueryClient();
  const { message } = App.useApp();
  const { data: remoteHosts } = useRemoteHosts(repository.id);

  // Each of a mono repo's commits belongs to one member, so these act on that repository.
  if (repository.isMono) return { items: null, checkout: () => {} };

  // Named for the host the commit will most likely be on. Which remote has it is only
  // worked out on a click, as that asks git about every remote branch.
  const hosts = remoteHosts?.hosts ?? {};
  const likelyHost = hosts[remoteHosts?.defaultRemote] ?? Object.values(hosts)[0];
  const openOnHost = async () => {
    try {
      const link = await queryClient.fetchQuery(commitLinkQuery(repository.id, commit.hash));
      if (!link) {
        message.info('No remote here is on GitHub, GitLab or Bitbucket');
      } else if (!link.pushed) {
        message.info(`${commit.shortHash} is not on ${link.remote} yet. Push it to see it on ${link.hostName}.`);
      } else {
        LinkHelper.openExternal(link.url);
      }
    } catch (error) {
      message.error(error.message);
    }
  };

  const blocked = StatusHelper.isBlocked(status, isBusy);
  const isSwapped = HotswapHelper.isSwapped(status);
  const isHead = CommitHelper.isHead(commit);
  const isMerge = CommitHelper.isMerge(commit);
  const current = StatusHelper.currentBranchName(status);
  const localBranches = groupRefs(commit.refs).filter((group) => group.local);
  const branch = localBranches.length === 1 ? localBranches[0].name : null;
  const { hash, shortHash, subject } = commit;

  const checkout = () => {
    if (isHead || blocked || isSwapped) return;
    if (branch) run('checkout', { branch });
    else run('checkoutCommit', { hash, shortHash });
  };

  const confirmHardReset = () =>
    confirmDanger({
      title: `Reset ${current} to ${shortHash}?`,
      content:
        'Discards every commit after it and all uncommitted changes. Files git has never tracked stay.',
      okText: 'Reset',
      onOk: () => run('resetToCommit', { hash, shortHash, mode: 'hard' }),
    });

  const items = [
    {
      key: 'checkout',
      label: branch ? `Check out ${branch}` : 'Check out this commit',
      title: isSwapped ? HotswapHelper.SWAP_BACK_FIRST : undefined,
      disabled: isHead || blocked || isSwapped,
      onClick: checkout,
    },
    {
      key: 'cherry-pick',
      label: `Cherry-pick onto ${current}`,
      title: isMerge ? 'Merge commits cannot be cherry-picked' : undefined,
      disabled: isHead || isMerge || blocked,
      onClick: () => run('cherryPick', { hash, subject }),
    },
    {
      key: 'revert',
      label: 'Revert commit…',
      title: isMerge ? 'Merge commits cannot be reverted here' : undefined,
      disabled: isMerge || blocked,
      onClick: () => openDialog('revertCommit', { hash, shortHash, subject }),
    },
    {
      key: 'reset',
      label: `Reset ${current} to here`,
      disabled: blocked,
      children: [
        {
          key: 'reset-soft',
          label: 'Soft: keep changes',
          disabled: isHead,
          onClick: () => run('resetToCommit', { hash, shortHash, mode: 'soft' }),
        },
        {
          key: 'reset-hard',
          label: 'Hard: discard changes…',
          danger: true,
          onClick: confirmHardReset,
        },
      ],
    },
    // Rewording an older commit would mean rewriting every commit after it.
    ...(isHead
      ? [
          {
            key: 'reword',
            label: 'Edit commit message…',
            disabled: blocked,
            onClick: () => openDialog('rewordCommit', { hash, shortHash }),
          },
        ]
      : []),
    { type: 'divider' },
    {
      key: 'new-branch',
      label: 'New branch from here…',
      onClick: () => openDialog('createBranch', { commit: { hash, shortHash, subject } }),
    },
    {
      key: 'new-tag',
      label: 'Create tag…',
      onClick: () => openDialog('createTag', { hash, shortHash }),
    },
    {
      key: 'patch',
      label: 'Save as patch…',
      onClick: () => savePatch({ source: 'commit', hash }),
    },
    ...(likelyHost
      ? [
          { type: 'divider' },
          { key: 'open-on-host', label: `Open on ${likelyHost.name}`, onClick: openOnHost },
        ]
      : []),
  ];

  return { items, checkout };
}

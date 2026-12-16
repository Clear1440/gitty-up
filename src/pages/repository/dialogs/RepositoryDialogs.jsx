import { ApplyPatchDialog } from './ApplyPatchDialog.jsx';
import { CreateBranchDialog } from './CreateBranchDialog.jsx';
import { CreatePullRequestDialog } from './CreatePullRequestDialog.jsx';
import { CreateTagDialog } from './CreateTagDialog.jsx';
import { CreateWorktreeDialog } from './CreateWorktreeDialog.jsx';
import { DeleteBranchDialog } from './DeleteBranchDialog.jsx';
import { DeleteRemoteBranchDialog } from './DeleteRemoteBranchDialog.jsx';
import { DeleteTagDialog } from './DeleteTagDialog.jsx';
import { HotswapEnvDialog } from './HotswapEnvDialog.jsx';
import { MergeDialog } from './MergeDialog.jsx';
import { MergeIntoDialog } from './MergeIntoDialog.jsx';
import { MonoStashActionDialog } from './MonoStashActionDialog.jsx';
import { PruneBranchesDialog } from './PruneBranchesDialog.jsx';
import { PublishBranchDialog } from './PublishBranchDialog.jsx';
import { PushTargetDialog } from './PushTargetDialog.jsx';
import { RenameBranchDialog } from './RenameBranchDialog.jsx';
import { RevertCommitDialog } from './RevertCommitDialog.jsx';
import { RewordCommitDialog } from './RewordCommitDialog.jsx';
import { StashDialog } from './StashDialog.jsx';
import { SwapBackDialog } from './SwapBackDialog.jsx';
import { SwitchSpanDialog } from './SwitchSpanDialog.jsx';

const DIALOGS = {
  applyPatch: ApplyPatchDialog,
  createBranch: CreateBranchDialog,
  createPullRequest: CreatePullRequestDialog,
  createTag: CreateTagDialog,
  createWorktree: CreateWorktreeDialog,
  deleteBranch: DeleteBranchDialog,
  deleteRemoteBranch: DeleteRemoteBranchDialog,
  deleteTag: DeleteTagDialog,
  hotswapEnv: HotswapEnvDialog,
  merge: MergeDialog,
  mergeInto: MergeIntoDialog,
  monoStashAction: MonoStashActionDialog,
  pruneBranches: PruneBranchesDialog,
  publishBranch: PublishBranchDialog,
  pushTarget: PushTargetDialog,
  renameBranch: RenameBranchDialog,
  revertCommit: RevertCommitDialog,
  rewordCommit: RewordCommitDialog,
  stash: StashDialog,
  swapBack: SwapBackDialog,
  switchSpan: SwitchSpanDialog,
};

/** Renders whichever dialog `openDialog` from the repository context asked for. */
export function RepositoryDialogs({ dialog, onClose }) {
  if (!dialog) return null;
  const Dialog = DIALOGS[dialog.type];
  return <Dialog {...dialog.props} onClose={onClose} />;
}

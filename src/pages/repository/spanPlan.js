/** The branches the rest of the group goes to, those without `branch`: their main lines. */
export function otherBranchesOf(plan, branch) {
  const others = (plan?.repositories ?? [])
    .filter(({ missing, to }) => !missing && to && to !== branch)
    .map(({ to }) => to);
  return [...new Set(others)];
}

/** What the switchSpan action takes, so it can say where everything went. */
export const switchSpanInput = (plan, branch) => ({
  branch,
  onBranch: plan.onBranch,
  otherBranches: otherBranchesOf(plan, branch),
});

/**
 * Whether a plan to line a mono repo's group up on a branch, from planSpan, can go ahead
 * without asking: every repository can switch, and none that moves has changes it would
 * carry along. Changes in a repository that stays where it is are left alone.
 */
export function canSwitchStraightAway(plan) {
  if (!plan?.canSwitch) return false;
  return plan.repositories.every(
    ({ missing, from, to, unstaged }) => missing || from === to || unstaged === 0,
  );
}

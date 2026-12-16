import { ApiError } from '../errors.js';
import { groupIdsOf } from '../store/repositoryStore.js';
import { AsyncHelper } from '../utils/AsyncHelper.js';
import { DateHelper } from '../utils/DateHelper.js';
import { TextHelper } from '../utils/TextHelper.js';
import { FindByHash, FindByTime } from './commitPosition.js';
import { GitRefHelper } from './GitRefHelper.js';
import * as git from './gitService.js';
import { GraphLanes } from './graphLanes.js';
import { MonoIdHelper } from './MonoIdHelper.js';
import {
  assignPrefixes,
  interleaveCommits,
  mergeBranches,
  mergeStatuses,
  toMonoCommit,
  toMonoFile,
  toMonoHash,
} from './monoMerge.js';
import { GIT_CONCURRENCY } from './runGit.js';

/**
 * A mono repo makes a group of repositories look like one repository. Every function
 * here matches the one of the same name in gitService, taking a mono repo where that
 * takes a path, so the routes and the client can treat the two alike.
 *
 * Its members are the group's repositories that have its branch checked out, worked out
 * afresh on every request. So a repository that moves to another branch simply leaves,
 * and one that moves to this branch joins. Files appear under a folder per member.
 */

const COMMIT_HASH = /^([0-9a-f]+)-([0-9a-f]+)$/;

/** @deprecated Use MonoIdHelper.isMonoId. */
export const isMonoId = MonoIdHelper.isMonoId;

/** @deprecated Use MonoIdHelper.toGroupId. */
export const groupIdOf = MonoIdHelper.toGroupId;

const namesOf = (members) => TextHelper.joinWithAnd(members.map(({ name }) => name));

/** Reads a group as a mono repo on `group.monoBranch`, or null if it was never opened. */
export async function resolveMono(store, group) {
  if (!group.monoBranch) return null;

  const linked = (await store.list()).filter((entry) => groupIdsOf(entry).includes(group.id));
  // A slot is a repository's lasting place in the group, so the page can give each a color
  // that stays put as others join or leave.
  const placed = assignPrefixes(linked).map((repository, slot) => ({ ...repository, slot }));
  const repositories = await readEach(placed, async (repository) => {
    const missing = { ...repository, branch: null, missing: true };
    // A stub has no folder, and git would otherwise run in the server's own.
    if (!repository.path) return missing;
    try {
      return { ...repository, branch: await git.getCurrentBranch(repository.path) };
    } catch {
      return missing;
    }
  });

  return {
    id: MonoIdHelper.fromGroupId(group.id),
    name: group.name,
    branch: group.monoBranch,
    repositories,
    members: repositories.filter(({ branch }) => branch === group.monoBranch),
    leftOut: repositories.filter(({ branch }) => branch !== group.monoBranch),
    setBranch: (branch) => store.setMonoBranch(group.id, branch),
    groupId: group.id,
    stashGroups: {
      list: () => store.listStashGroups(group.id),
      get: (id) => store.getStashGroup(id),
      add: (stashGroup) => store.addStashGroup({ ...stashGroup, groupId: group.id }),
      update: (id, entries) => store.updateStashGroup(id, entries),
      remove: (id) => store.removeStashGroup(id),
    },
  };
}

/** What a mono repo is called in place of a repository entry. */
export function describeMono({ id, name, branch, members }) {
  return {
    id,
    name,
    branch,
    path: null,
    isMono: true,
    available: members.length > 0,
    summary: null,
  };
}

/** Points a group at `branch`, which at least one of its repositories must be on. */
export async function openMono(store, group, branch) {
  const mono = await resolveMono(store, { ...group, monoBranch: branch });
  if (mono.members.length === 0) {
    throw ApiError.badRequest(`No repository in ${group.name} has ${branch} checked out.`);
  }
  await store.setMonoBranch(group.id, branch);
  return describeMono(mono);
}

/** Runs `read` on every member, a few at a time, with results in the members' order. */
function readEach(members, read) {
  return AsyncHelper.mapWithLimit(members, GIT_CONCURRENCY, read);
}

function readStatuses(members) {
  return readEach(members, async (member) => ({
    member,
    status: await git.getStatus(member.path),
  }));
}

/**
 * Runs an action on each member, carrying on past failures so one repository cannot
 * hold up the others, then reports what happened to each, a line apiece. Stopping on
 * conflicts stays a CONFLICTS error, so that the conflict banner takes over as it does
 * for one repository. PARTIAL means some members did finish, so it is not a plain failure.
 */
async function forEachMember(members, action, { doneIn = 'Done in', nextStep = '' } = {}) {
  const results = await readEach(members, async (member) => {
    try {
      return { member, value: await action(member) };
    } catch (error) {
      return { member, error };
    }
  });

  const failures = results.filter(({ error }) => error);
  if (failures.length > 0) {
    const succeeded = results.filter(({ error }) => !error).map(({ member }) => member);
    const message = [
      succeeded.length > 0 && `${doneIn} ${namesOf(succeeded)}.`,
      ...failures.map(({ member, error }) => `${member.name}: ${error.message}`),
      nextStep,
    ]
      .filter(Boolean)
      .join('\n');
    const details = failures.map(({ error }) => error.details).filter(Boolean).join('\n');
    if (failures.every(({ error }) => error.code === 'CONFLICTS')) {
      throw ApiError.conflicts(message, details);
    }
    if (succeeded.length > 0) throw ApiError.partial(message, details);
    throw ApiError.gitFailure(message, details);
  }
  return results.map(({ value }) => value);
}

/**
 * For steps that only make sense everywhere at once: a member left behind on the old
 * branch would drop out of the mono repo. So the first failure undoes the rest.
 */
async function allOrNone(members, action, undo, describeFailure) {
  const done = [];
  for (const member of members) {
    try {
      await action(member);
      done.push(member);
    } catch (error) {
      await Promise.allSettled(done.map(undo));
      throw ApiError.gitFailure(`${describeFailure(member)} ${error.message}`, error.details);
    }
  }
}

/** Finds which of `repositories` a mono path is in, and its path in there. */
function findByPrefix(repositories, monoPath) {
  const separator = monoPath.indexOf('/');
  const prefix = monoPath.slice(0, separator);
  const member = repositories.find((candidate) => candidate.prefix === prefix);
  if (separator === -1 || !member) {
    throw ApiError.badRequest(`${monoPath} is not in this mono repo.`);
  }
  return { member, path: monoPath.slice(separator + 1) };
}

const findMember = (mono, monoPath) => findByPrefix(mono.members, monoPath);

/** Sorts mono paths by the member they are in, as that member's own paths. */
function groupByMember(mono, paths) {
  const byMember = new Map();
  for (const monoPath of paths) {
    const { member, path } = findMember(mono, monoPath);
    byMember.set(member, [...(byMember.get(member) ?? []), path]);
  }
  return byMember;
}

/** Runs an action per member with that member's own paths, or on all with no paths. */
function onPaths(mono, paths, action) {
  if (!paths) return forEachMember(mono.members, (member) => action(member, undefined));

  const byMember = groupByMember(mono, paths);
  return forEachMember([...byMember.keys()], (member) => action(member, byMember.get(member)));
}

/** Splits a mono hash. Any repository of the group will do, as old commits outlive a checkout. */
function resolveCommit(mono, monoHash) {
  const [, id, hash] = COMMIT_HASH.exec(monoHash) ?? [];
  const member = mono.repositories.find((repository) => repository.id === id);
  if (!member || member.missing) throw ApiError.badRequest(`Invalid commit: ${monoHash}`);
  return { member, hash };
}

/** Says why a repository is left out, and whether switching branch would bring it in. */
async function describeLeftOut(mono, repository) {
  const { id, name, slot, branch, missing, path } = repository;
  if (missing) return { id, name, slot, branch: null, missing: true, canJoin: false };
  const canJoin = await git.hasLocalBranch(path, mono.branch).catch(() => false);
  return { id, name, slot, branch, missing: false, canJoin };
}

/**
 * A repository with no copy of the branch, sitting on its own main line, is where a
 * branch across some of the group puts it. That is no reason to warn: it rides along.
 */
const isFollowingMain = ({ missing, canJoin, branch }) =>
  !missing && !canJoin && GitRefHelper.isMainBranch(branch);

/** Where one member stands, so the page can say which repository a total comes from. */
function describeMember({ member, status }) {
  const { id, name, prefix, slot } = member;
  const { upstream, upstreamGone, ahead, behind, staged, unstaged, conflicted, operation } = status;
  const changes = new Set([...staged, ...unstaged, ...conflicted].map(({ path }) => path)).size;
  return { id, name, prefix, slot, upstream, upstreamGone, ahead, behind, changes, operation };
}

export async function getStatus(mono) {
  const [results, leftOut] = await Promise.all([
    readStatuses(mono.members),
    readEach(mono.leftOut, (repository) => describeLeftOut(mono, repository)),
  ]);
  return {
    ...mergeStatuses(mono.branch, results),
    mono: {
      members: results.map(describeMember),
      following: leftOut.filter(isFollowingMain),
      leftOut: leftOut.filter((repository) => !isFollowingMain(repository)),
    },
  };
}

const describeRepository = ({ id, name, slot }) => ({ id, name, slot });

/**
 * Branches that two or more of the group's repositories have, but not every member: a
 * feature that only touches some of them. The shared branches are listed already.
 */
export async function getSpanningBranches(mono) {
  const available = mono.repositories.filter(({ missing }) => !missing);
  const lists = await readEach(available, async (repository) => ({
    repository,
    names: await git.listLocalBranchNames(repository.path).catch(() => []),
  }));

  const memberIds = new Set(mono.members.map(({ id }) => id));
  const memberLists = lists.filter(({ repository }) => memberIds.has(repository.id));
  const isShared = (name) =>
    memberLists.length > 0 && memberLists.every(({ names }) => names.includes(name));

  const byName = new Map();
  for (const { repository, names } of lists) {
    for (const name of names) byName.set(name, [...(byName.get(name) ?? []), repository]);
  }

  return [...byName]
    .filter(([name, repositories]) => repositories.length > 1 && !isShared(name))
    .map(([name, repositories]) => ({
      name,
      repositories: repositories.map(describeRepository),
      total: available.length,
    }))
    .sort((a, b) => b.repositories.length - a.repositories.length || a.name.localeCompare(b.name));
}

/** Why one repository can't switch, or null when it can. */
function findSwitchProblem({ status, to, branch }) {
  if (status.operation) return `${status.operation} in progress`;
  if (status.conflicted.length > 0) return 'has conflicts';
  if (!to) return `has neither ${branch} nor a main or master branch`;
  // Staged changes would be carried to another branch, or block the switch halfway.
  if (status.staged.length > 0) {
    return TextHelper.countOf(status.staged.length, 'staged change');
  }
  return null;
}

/**
 * Where each of the group's repositories goes to work on `branch` across the group: onto
 * it if it has a copy, else onto its main line, so they all start from the same place.
 * Repositories not on this machine are left out. Nothing is changed.
 */
function readSwitchSteps(mono, branch) {
  return readEach(mono.repositories, async (repository) => {
    const described = describeRepository(repository);
    if (repository.missing) return { ...described, missing: true, from: null, to: null };

    const [names, status] = await Promise.all([
      git.listLocalBranchNames(repository.path),
      git.getStatus(repository.path),
    ]);
    const to = names.includes(branch) ? branch : GitRefHelper.pickMainBranch(names);
    const from = status.branch ?? null;
    const plan = { ...described, missing: false, from, fromHash: status.headHash, to };
    // A repository already where it should be has nothing to switch, so nothing to block.
    const problem = from === to ? null : findSwitchProblem({ status, to, branch });
    return { ...plan, problem, unstaged: status.unstaged.length };
  });
}

/** What switching the group to `branch` would do to each repository, and whether it can. */
export async function planSpan(mono, { branch }) {
  const steps = await readSwitchSteps(mono, branch);
  const present = steps.filter(({ missing }) => !missing);
  const onBranch = present.filter(({ to }) => to === branch).length;
  return {
    branch,
    repositories: steps.map(({ id, name, slot, missing, from, to, problem, unstaged }) => ({
      id,
      name,
      slot,
      missing,
      from,
      to,
      problem: problem ?? null,
      unstaged: unstaged ?? 0,
    })),
    onBranch,
    canSwitch: onBranch > 0 && present.every(({ problem }) => !problem),
  };
}

/**
 * Switches the whole group as planSpan says, then makes `branch` the mono repo's. All or
 * nothing: any problem stops it before it starts, and a switch that fails puts every
 * repository already switched back where it was.
 */
export async function switchSpan(mono, { branch }) {
  const steps = await readSwitchSteps(mono, branch);
  if (!steps.some(({ to }) => to === branch)) {
    throw ApiError.badRequest(`No repository in ${mono.name} has ${branch}.`);
  }
  const blocked = steps.filter(({ problem }) => problem);
  if (blocked.length > 0) {
    const lines = blocked.map(({ name, problem }) => `${name}: ${problem}`);
    throw ApiError.badRequest(
      [`Nothing was switched, because ${namesOf(blocked)} can't switch yet.`, ...lines].join('\n'),
    );
  }

  const byId = new Map(mono.repositories.map((repository) => [repository.id, repository]));
  const moves = steps
    .filter(({ missing, from, to }) => !missing && from !== to)
    .map((step) => ({ ...step, path: byId.get(step.id).path }));

  await allOrNone(
    moves,
    ({ path, to }) => git.checkout(path, { branch: to }),
    ({ path, from, fromHash }) =>
      from ? git.checkout(path, { branch: from }) : git.checkoutCommit(path, { hash: fromHash }),
    ({ name, to }) => `Nothing was switched, because ${name} could not switch to ${to}.`,
  );
  await mono.setBranch(branch);
}

export async function getBranches(mono) {
  return mergeBranches(await readEach(mono.members, ({ path }) => git.getBranches(path)));
}

export async function getRemoteOptions(mono) {
  const options = await readEach(mono.members, ({ path }) => git.getRemoteOptions(path));
  // Only remotes every member has, as one push goes to the same remote name in each.
  const [first, ...rest] = options.map(({ remotes }) => remotes);
  const remotes = (first ?? []).filter((remote) => rest.every((list) => list.includes(remote)));
  return { remotes, defaultRemote: GitRefHelper.pickDefaultRemote(remotes) };
}

/** Labels on commits can't say which repository a pull request belongs to, so none show. */
export async function getPullRequests() {
  return [];
}

/** Pull requests stay with each repository's own tab, so none of the remotes offer them. */
export async function getRemoteHosts(mono) {
  const { defaultRemote } = await getRemoteOptions(mono);
  return { defaultRemote, hosts: {} };
}

const PULL_REQUESTS_ELSEWHERE =
  "Pull requests aren't offered in a mono repo. Open the repository on its own to make one.";

export async function getPullRequestDraft() {
  throw ApiError.badRequest(PULL_REQUESTS_ELSEWHERE);
}

export async function openPullRequest() {
  throw ApiError.badRequest(PULL_REQUESTS_ELSEWHERE);
}

/**
 * Which commits of each member a history takes in. All branches means all shared branches,
 * as the mono repo has no others.
 */
function memberHistory(ref, branches) {
  if (ref) return { ref };
  return {
    revisions: [
      'HEAD',
      ...branches.local.map(({ name }) => GitRefHelper.toLocalRef(name)),
      ...branches.remote.map(({ name }) => GitRefHelper.toRemoteRef(name)),
    ],
  };
}

/**
 * The first `limit` commits of every member as one list, or all of them without a limit,
 * each only as `{ member, hash, parents, date }`. Where a commit sits among the others
 * depends on every member's history, so placing any of them starts from the top.
 */
async function listPlaces(mono, history, limit) {
  const lists = await readEach(mono.members, async (member) => {
    const places = [];
    await git.walkHistory(member.path, { ...history, limit }, ({ hash, parents, date }) => {
      places.push({
        member,
        hash: toMonoHash(member, hash),
        parents: parents.map((parent) => toMonoHash(member, parent)),
        date,
      });
    });
    return places;
  });
  return interleaveCommits(lists).slice(0, limit);
}

/** Lists commits from every member, newest first. */
export async function getCommits(mono, { ref, limit = 100, skip = 0 } = {}) {
  const branches = await getBranches(mono);
  const history = memberHistory(ref, branches);
  // Placing the commits first means only the ones on the page are read in full.
  const places = await listPlaces(mono, history, skip + limit);
  const countOf = (member, list) => list.filter((place) => place.member === member).length;

  const lists = await readEach(mono.members, async (member) => {
    const count = countOf(member, places.slice(skip));
    if (count === 0) return [];
    const commits = await git.getCommits(member.path, {
      ...history,
      limit: count,
      skip: countOf(member, places.slice(0, skip)),
    });
    return commits.map((commit) => toMonoCommit(member, commit, branches));
  });
  return interleaveCommits(lists);
}

export async function getGraphLanes(mono, { ref, skip = 0 } = {}) {
  const lanes = new GraphLanes();
  const history = memberHistory(ref, await getBranches(mono));
  for (const { hash, parents } of await listPlaces(mono, history, skip)) lanes.pass(hash, parents);
  return lanes.toJSON();
}

/** A branch or tag is on a commit in each member. This finds the newest of them. */
export async function locateCommit(mono, { ref, time, branch, tag } = {}) {
  let search;
  if (time !== undefined) {
    search = new FindByTime(time);
  } else {
    const hashes = await readEach(mono.members, async (member) => {
      const hash = await git.resolveLabel(member.path, { branch, tag });
      return hash && toMonoHash(member, hash);
    });
    search = new FindByHash(hashes.filter(Boolean));
  }
  const history = memberHistory(ref, await getBranches(mono));
  (await listPlaces(mono, history)).some((place, index) => search.pass(place, index));
  return search.result;
}

export async function getCommitDetails(mono, monoHash) {
  const { member, hash } = resolveCommit(mono, monoHash);
  return toMonoCommit(member, await git.getCommitDetails(member.path, hash));
}

/** A commit's web page, on its own repository's host. */
export function getCommitLink(mono, monoHash) {
  const { member, hash } = resolveCommit(mono, monoHash);
  return git.getCommitLink(member.path, hash);
}

export function getCommitDiff(mono, { hash: monoHash, ...options }) {
  const { member, hash } = resolveCommit(mono, monoHash);
  return git.getCommitDiff(member.path, { ...options, hash });
}

export function getCommitImage(mono, { hash: monoHash, ...options }) {
  const { member, hash } = resolveCommit(mono, monoHash);
  return git.getCommitImage(member.path, { ...options, hash });
}

export function getImage(mono, { filePath, ...options }) {
  const { member, path } = findMember(mono, filePath);
  return git.getImage(member.path, { ...options, filePath: path });
}

export function getDiff(mono, { filePath, ...options }) {
  const { member, path } = findMember(mono, filePath);
  return git.getDiff(member.path, { ...options, filePath: path });
}

export function stageLines(mono, { filePath, ...options }) {
  const { member, path } = findMember(mono, filePath);
  return git.stageLines(member.path, { ...options, filePath: path });
}

export async function discardLines(mono, { filePath, ...options }) {
  const { member, path } = findMember(mono, filePath);
  const { backup } = await git.discardLines(member.path, { ...options, filePath: path });
  return { backup: toMonoBackup(member, backup) };
}

export async function getConflict(mono, { filePath, ...options }) {
  const { member, path } = findMember(mono, filePath);
  const conflict = await git.getConflict(member.path, { ...options, filePath: path });
  // The client knows the file by its mono path, so it gets that back.
  return { ...conflict, path: filePath };
}

export function resolveConflict(mono, { filePath, ...options }) {
  const { member, path } = findMember(mono, filePath);
  return git.resolveConflict(member.path, { ...options, filePath: path });
}

export function unresolveConflict(mono, { filePath }) {
  const { member, path } = findMember(mono, filePath);
  return git.unresolveConflict(member.path, { filePath: path });
}

export async function fetchAll(mono) {
  const results = await forEachMember(mono.members, ({ path }) => git.fetchAll(path));
  return { changed: results.some(({ changed }) => changed) };
}

export async function pull(mono, options) {
  if (options.from !== undefined) {
    // A remote branch can be on only some of the repositories, which pull from it alone.
    const found = await Promise.all(
      mono.members.map(({ path }) => git.hasRemoteBranch(path, options.from)),
    );
    const holding = mono.members.filter((_member, index) => found[index]);
    if (holding.length === 0) throw ApiError.badRequest(`Unknown remote branch: ${options.from}`);
    await forEachMember(holding, ({ path }) => git.pull(path, options));
    return;
  }
  const results = await readStatuses(mono.members);
  // A branch that was never pushed has nothing to pull, which is no reason to fail.
  const tracking = results.filter(({ status }) => status.upstream).map(({ member }) => member);
  if (tracking.length === 0) {
    throw ApiError.gitFailure('None of these branches are on a remote yet.');
  }
  await forEachMember(tracking, ({ path }) => git.pull(path, options));
}

export async function push(mono, options) {
  await forEachMember(mono.members, ({ path }) => git.push(path, options), {
    doneIn: 'Pushed',
    nextStep: 'Fix that, then push again. Repositories already pushed are not affected.',
  });
}

export async function checkout(mono, options) {
  const { members, branch: previous } = mono;
  await allOrNone(
    members,
    ({ path }) => git.checkout(path, options),
    ({ path }) => git.checkout(path, { branch: previous }),
    ({ name }) => `Everything stayed on ${previous}, because ${name} could not switch.`,
  );
  if (members.length > 0) await mono.setBranch(await git.getCurrentBranch(members[0].path));
}

export async function createBranch(mono, options) {
  const { name, switchTo = true } = options;
  await allOrNone(
    mono.members,
    ({ path }) => git.createBranch(path, options),
    async ({ path }) => {
      if (switchTo) await git.checkout(path, { branch: mono.branch });
      await git.deleteBranch(path, { name, force: true });
    },
    (member) => `No branch was created, because ${member.name} could not create ${name}.`,
  );
  if (switchTo) await mono.setBranch(name);
}

/**
 * Renames a shared branch in every repository at once, so the mono repo's branches stay
 * named together. Repositories of the group that are left out, being on another branch,
 * are renamed too where they have it. If any one can't be renamed, those already done
 * are put back, so the name is never split between repositories.
 *
 * With `renameRemote`, each repository whose branch tracks a remote branch then renames
 * that too. Those go one by one, as a remote can't be put back as surely as a branch.
 */
export async function renameBranch(mono, { name, newName, renameRemote = false }) {
  const others = await readEach(
    mono.leftOut.filter(({ missing }) => !missing),
    async (repository) => ((await git.hasLocalBranch(repository.path, name)) ? repository : null),
  );
  const renamed = [...mono.members, ...others.filter(Boolean)];
  await allOrNone(
    renamed,
    ({ path }) => git.renameBranch(path, { name, newName }),
    ({ path }) => git.renameBranch(path, { name: newName, newName: name, allowFixed: true }),
    (member) => `No branch was renamed, because ${member.name} could not rename ${name}.`,
  );
  // The members are found by the branch they are on, which now has its new name.
  if (name === mono.branch) await mono.setBranch(newName);
  if (!renameRemote) return;

  const tracking = await readEach(renamed, async (repository) =>
    (await git.hasLiveUpstream(repository.path, newName)) ? repository : null,
  );
  await forEachMember(
    tracking.filter(Boolean),
    ({ path }) => git.renameUpstream(path, { name: newName }),
    { doneIn: `Renamed ${name} to ${newName} everywhere, and on the remote in` },
  );
}

export async function deleteBranch(mono, options) {
  await forEachMember(mono.members, ({ path }) => git.deleteBranch(path, options), {
    doneIn: 'Deleted in',
  });
}

export async function deleteRemoteBranch(mono, options) {
  await forEachMember(mono.members, ({ path }) => git.deleteRemoteBranch(path, options), {
    doneIn: 'Deleted in',
  });
}

/** Only shared branches: the rest were never shown, so they were never agreed to. */
export async function pruneGoneBranches(mono, { force = false } = {}) {
  const { local } = await getBranches(mono);
  const names = local.filter(({ upstreamGone }) => upstreamGone).map(({ name }) => name);
  const results = await forEachMember(mono.members, ({ path }) =>
    git.pruneGoneBranches(path, { force, names }),
  );

  // A branch kept anywhere still exists, so it can't also count as deleted.
  const kept = new Set(results.flatMap((result) => result.kept));
  const deleted = new Set(results.flatMap((result) => result.deleted));
  return { deleted: [...deleted].filter((name) => !kept.has(name)), kept: [...kept] };
}

/**
 * Checks every member before any of them merges, so that a reason not to merge, such as
 * a branch behind its remote or a merge already under way, stops all of them alike
 * rather than leaving some merged and some not.
 */
async function assertMembersCanMerge(mono, branches) {
  const results = await readStatuses(mono.members);
  const busy = results.filter(({ status }) => status.operation);
  if (busy.length > 0) {
    const names = namesOf(busy.map(({ member }) => member));
    throw ApiError.gitFailure(`Finish or abort what is under way in ${names} before merging.`);
  }
  const problems = await readEach(mono.members, async (member) => {
    try {
      await git.assertNotBehind(member.path, branches);
      return null;
    } catch (error) {
      if (error.code !== 'BRANCH_BEHIND') throw error;
      return `${member.name}: ${error.message}`;
    }
  });
  const behind = problems.filter(Boolean);
  if (behind.length > 0) throw ApiError.branchBehind(behind.join('\n'));
}

const MERGE_NEXT_STEP =
  'Fix that, then merge again. Repositories already merged are not affected.';

/** What merging `source` into `target` would do in each member, and in all of them. */
export async function previewMerge(mono, { source, target }) {
  const repositories = await readEach(mono.members, async (member) => ({
    id: member.id,
    name: member.name,
    slot: member.slot,
    ...(await git.previewMerge(member.path, { source, target })),
  }));
  return {
    source,
    target,
    commits: repositories.reduce((total, { commits }) => total + commits, 0),
    fastForward: repositories.every(({ commits, fastForward }) => fastForward || commits === 0),
    repositories,
  };
}

/** Merges `branch` into the mono repo's branch, in every member. */
export async function merge(mono, options) {
  await assertMembersCanMerge(mono, [mono.branch, options.branch]);
  await forEachMember(mono.members, ({ path }) => git.merge(path, options), {
    doneIn: `Merged ${options.branch} into ${mono.branch} in`,
    nextStep: MERGE_NEXT_STEP,
  });
}

/**
 * Merges the mono repo's branch into `target` in every member, leaving them on `target`.
 * The mono repo follows them there. A member that could not switch stays behind on the
 * old branch, and the report says which.
 */
export async function mergeInto(mono, options) {
  await assertMembersCanMerge(mono, [mono.branch, options.target]);
  try {
    await forEachMember(mono.members, ({ path }) => git.mergeInto(path, options), {
      doneIn: `Merged ${mono.branch} into ${options.target} in`,
      nextStep: MERGE_NEXT_STEP,
    });
  } finally {
    const branches = await readEach(mono.members, ({ path }) =>
      git.getCurrentBranch(path).catch(() => null),
    );
    if (branches.includes(options.target)) await mono.setBranch(options.target);
  }
}

/**
 * Rebasing is kept to each repository on its own, as it rewrites history and across a
 * mono repo would do so in several repositories at once.
 */
export async function rebase() {
  throw ApiError.badRequest('Open the repository on its own to rebase.');
}

async function membersInOperation(mono) {
  const results = await readStatuses(mono.members);
  const active = results.filter(({ status }) => status.operation).map(({ member }) => member);
  if (active.length === 0) throw ApiError.gitFailure('There is no merge or rebase in progress.');
  return active;
}

export async function abortOperation(mono) {
  await forEachMember(await membersInOperation(mono), ({ path }) => git.abortOperation(path));
}

export async function continueOperation(mono, { message } = {}) {
  await forEachMember(await membersInOperation(mono), ({ path }) =>
    git.continueOperation(path, { message }),
  );
}

export async function stage(mono, { paths } = {}) {
  await onPaths(mono, paths, ({ path }, ownPaths) => git.stage(path, { paths: ownPaths }));
}

export async function unstage(mono, { paths } = {}) {
  await onPaths(mono, paths, ({ path }, ownPaths) => git.unstage(path, { paths: ownPaths }));
}

/** A member's backup from a discard, with its paths as the mono repo knows them. */
function toMonoBackup(member, backup) {
  return backup && backup.map((file) => ({ ...file, path: `${member.prefix}/${file.path}` }));
}

/** One backup for the whole discard, or null if any repository could not keep its files. */
function joinBackups(backups) {
  return backups.some((backup) => !backup) ? null : backups.flat();
}

export async function discard(mono, { paths }) {
  const results = await onPaths(mono, paths, async (member, ownPaths) =>
    toMonoBackup(member, (await git.discard(member.path, { paths: ownPaths })).backup),
  );
  return { backup: joinBackups(results) };
}

/** Puts back what a discard threw away, each file in its own repository. */
export async function restoreFiles(mono, { files }) {
  if (!Array.isArray(files) || files.some((file) => typeof file?.path !== 'string')) {
    throw ApiError.badRequest('"files" must be a backup from a discard.');
  }
  const byMember = new Map();
  for (const file of files) {
    const { member, path } = findMember(mono, file.path);
    byMember.set(member, [...(byMember.get(member) ?? []), { ...file, path }]);
  }
  await forEachMember([...byMember.keys()], (member) =>
    git.restoreFiles(member.path, { files: byMember.get(member) }),
  );
}

export async function discardAll(mono) {
  await forEachMember(mono.members, ({ path }) => git.discardAll(path));
}

/** Each file goes in its own repository's .gitignore. */
export async function ignore(mono, { paths, kind }) {
  await onPaths(mono, paths, ({ path }, ownPaths) => git.ignore(path, { paths: ownPaths, kind }));
}

export async function rewordLastCommit() {
  throw ApiError.badRequest('Open the repository on its own to edit a commit message.');
}

/**
 * Commits to every member with something to commit, all with the same message. Whatever
 * can be checked is checked first, so a commit only ever stops halfway on a hook. Then
 * the failed members keep their staged changes, so committing again picks up just those.
 */
export async function commit(mono, { message, amend = false, stageAll = false }) {
  if (amend) throw ApiError.badRequest('Amending is not available across repositories.');

  const results = await readStatuses(mono.members);
  const conflicted = results.filter(({ status }) => status.conflicted.length > 0);
  if (conflicted.length > 0) {
    const names = namesOf(conflicted.map(({ member }) => member));
    throw ApiError.gitFailure(`Resolve the conflicts in ${names} before committing.`);
  }

  const targets = results.filter(
    ({ status }) =>
      status.staged.length > 0 ||
      status.operation === 'merge' ||
      (stageAll && status.unstaged.length > 0),
  );
  if (targets.length === 0) throw ApiError.gitFailure('There is nothing to commit.');

  const needsMessage = targets.some(({ status }) => status.operation !== 'merge');
  if (!message?.trim() && needsMessage) throw ApiError.badRequest('A commit message is required.');

  await forEachMember(
    targets.map(({ member }) => member),
    ({ path }) => git.commit(path, { message, stageAll }),
    {
      doneIn: 'Committed to',
      nextStep: 'The rest are still staged, so commit again once that is fixed.',
    },
  );
}

/** One commit per member can't be taken back as one, so undo stays with each repository. */
export async function getLastCommit() {
  return null;
}

export async function checkoutCommit() {
  throw ApiError.badRequest('Open the repository on its own to check out a commit.');
}

export async function cherryPick() {
  throw ApiError.badRequest('Open the repository on its own to cherry-pick a commit.');
}

export async function revert() {
  throw ApiError.badRequest('Open the repository on its own to revert a commit.');
}

export async function resetToCommit() {
  throw ApiError.badRequest('Open the repository on its own to reset to a commit.');
}

export async function undoCommit() {
  throw ApiError.badRequest('Open the repository on its own to undo a commit.');
}

// Stashes

const GROUP_STASH = /^group-([0-9a-f]{12})$/;

const toGroupStashId = ({ id }) => `group-${id}`;

/**
 * The live stashes of `repositories`, by repository id, as `{ repository, stashes }`.
 * One that can't be read is left out, which is not the same as having no stashes.
 */
async function readStashes(repositories) {
  const results = await readEach(
    repositories.filter(({ missing }) => !missing),
    async (repository) => {
      try {
        return { repository, stashes: await git.getStashes(repository.path) };
      } catch {
        return null;
      }
    },
  );
  return new Map(results.filter(Boolean).map((result) => [result.repository.id, result]));
}

/** Finds the stash each of a stash group's entries stands for, leaving out any that is gone. */
function findEntries(entries, live) {
  return entries.flatMap(({ repositoryId, hash }) => {
    const { repository, stashes = [] } = live.get(repositoryId) ?? {};
    const stash = stashes.find((candidate) => candidate.hash === hash);
    return stash ? [{ repository, stash }] : [];
  });
}

function describeStashRepository(mono, { repository, stash }) {
  const { id, name, prefix, slot, branch: currentBranch } = repository;
  return {
    id,
    name,
    prefix,
    slot,
    ref: stash.ref,
    hash: stash.hash,
    monoRef: toMonoHash(repository, stash.hash),
    branch: stash.branch,
    currentBranch,
    onDifferentBranch: currentBranch !== mono.branch,
  };
}

/** The commit a stash was made on, as the mono repo's history names it. */
const toMonoBase = ({ repository, stash }) =>
  stash.parents[0] ? [toMonoHash(repository, stash.parents[0])] : [];

function toGroupStash(mono, stashGroup, targets) {
  const id = toGroupStashId(stashGroup);
  const [{ stash: first }] = targets;
  return {
    ref: id,
    hash: id,
    message: stashGroup.message || first.message,
    branch: stashGroup.branch ?? first.branch,
    date: stashGroup.createdAt,
    parents: targets.flatMap(toMonoBase),
    isGroup: true,
    repositories: targets.map((target) => describeStashRepository(mono, target)),
  };
}

function toSingleStash(mono, target) {
  const { repository, stash } = target;
  const id = toMonoHash(repository, stash.hash);
  return {
    ref: id,
    hash: id,
    message: stash.message,
    branch: stash.branch,
    date: stash.date,
    parents: toMonoBase(target),
    repository: repository.name,
    isGroup: false,
    repositories: [describeStashRepository(mono, target)],
  };
}

/**
 * Drops entries whose stash is gone, as after a pop in the repository's own tab or a
 * terminal. Entries of a repository that can't be read just now are kept, as it may only
 * be on a drive that isn't plugged in.
 */
async function tidyStashGroup(mono, stashGroup, live) {
  const entries = stashGroup.entries.filter(({ repositoryId, hash }) => {
    const found = live.get(repositoryId);
    return !found || found.stashes.some((stash) => stash.hash === hash);
  });
  if (entries.length === stashGroup.entries.length) return;
  // Only housekeeping, so failing to write it is no reason to fail to list the stashes.
  await mono.stashGroups.update(stashGroup.id, entries).catch(() => {});
}

/**
 * The stashes of every repository in the group, newest first. Those stashed together show
 * as one, and the rest each on their own. Repositories on another branch count too, or a
 * stash would disappear whenever one of them switched.
 *
 * A stash's `hash` and `ref` are both an id that lasts, never git's own "stash@{0}",
 * which comes to mean another stash as others are added and removed.
 */
export async function getStashes(mono) {
  // Groups first: one saved between the two reads would look as if its stashes were gone.
  const stashGroups = await mono.stashGroups.list();
  const live = await readStashes(mono.repositories);

  const grouped = new Set();
  const listed = [];
  for (const stashGroup of stashGroups) {
    await tidyStashGroup(mono, stashGroup, live);
    const targets = findEntries(stashGroup.entries, live);
    if (targets.length === 0) continue;
    for (const { repository, stash } of targets) grouped.add(toMonoHash(repository, stash.hash));
    listed.push(toGroupStash(mono, stashGroup, targets));
  }
  for (const { repository, stashes } of live.values()) {
    for (const stash of stashes) {
      if (grouped.has(toMonoHash(repository, stash.hash))) continue;
      listed.push(toSingleStash(mono, { repository, stash }));
    }
  }
  return listed.sort((a, b) => DateHelper.newestFirst(a.date, b.date));
}

/** A stash group's record, if `ref` names one of this mono repo's, or null if it names no group. */
async function findStashGroup(mono, ref) {
  const [, id] = GROUP_STASH.exec(ref) ?? [];
  if (!id) return null;
  const stashGroup = await mono.stashGroups.get(id);
  if (stashGroup?.groupId !== mono.groupId) {
    throw ApiError.notFound('That stash no longer exists.');
  }
  return stashGroup;
}

/**
 * What a stash from getStashes is made of: each repository in it with its git stash, as
 * `targets`, and the `stashGroup` if it is one. `repositoryIds` narrows it to some of them.
 */
async function resolveStash(mono, ref, { repositoryIds } = {}) {
  const stashGroup = await findStashGroup(mono, ref);
  let entries = stashGroup?.entries;
  if (!entries) {
    const [, repositoryId, hash] = COMMIT_HASH.exec(ref) ?? [];
    if (!hash) throw ApiError.badRequest(`Invalid stash: ${ref}`);
    entries = [{ repositoryId, hash }];
  }
  if (repositoryIds) {
    entries = entries.filter(({ repositoryId }) => repositoryIds.includes(repositoryId));
  }

  const ids = new Set(entries.map(({ repositoryId }) => repositoryId));
  const targets = findEntries(
    entries,
    await readStashes(mono.repositories.filter(({ id }) => ids.has(id))),
  );
  if (targets.length === 0) throw ApiError.notFound('That stash no longer exists.');
  return { stashGroup, targets };
}

/** Like forEachMember, for a stash's targets. `action` gets the repository and its stash. */
function forEachTarget(targets, action, options) {
  return forEachMember(
    targets.map(({ repository, stash }) => ({ ...repository, stash })),
    ({ stash, ...repository }) => action(repository, stash),
    options,
  );
}

/** Git's own name for a stash right now, or null when it is gone. */
async function currentStashRef({ path }, { hash }) {
  return (await git.getStashes(path)).find((stash) => stash.hash === hash)?.ref ?? null;
}

async function applyTarget(repository, stash) {
  const ref = await currentStashRef(repository, stash);
  if (!ref) throw ApiError.gitFailure('That stash no longer exists.');
  await git.stashApply(repository.path, { ref });
}

/** Deletes each target's git stash, and takes those that went out of their stash group. */
async function dropTargets({ stashGroup, targets }, mono, options) {
  const dropped = new Set();
  try {
    await forEachTarget(
      targets,
      async (repository, stash) => {
        const ref = await currentStashRef(repository, stash);
        // One that is gone already is what was asked for.
        if (ref) await git.stashDrop(repository.path, { ref });
        dropped.add(repository.id);
      },
      options,
    );
  } finally {
    if (stashGroup && dropped.size > 0) {
      await mono.stashGroups.update(
        stashGroup.id,
        stashGroup.entries.filter(({ repositoryId }) => !dropped.has(repositoryId)),
      );
    }
  }
}

/**
 * Checks every repository before any of them is touched, so that one which can't take its
 * changes back stops them all alike. A repository on another branch than the mono repo's
 * would get changes meant for elsewhere, so that takes `allowBranchMismatch`.
 */
async function assertCanRestore(mono, targets, { allowBranchMismatch }) {
  const elsewhere = targets.filter(({ repository }) => repository.branch !== mono.branch);
  if (elsewhere.length > 0 && !allowBranchMismatch) {
    const lines = elsewhere.map(({ repository: { name, branch } }) =>
      branch ? `${name} is on ${branch}, not ${mono.branch}.` : `${name} is not on a branch.`,
    );
    throw ApiError.badRequest(['Nothing was restored.', ...lines].join('\n'));
  }
  assertNotBusy(await readStatuses(targets.map(({ repository }) => repository)), 'restoring a stash');
}

/** Stops on a conflict or an unfinished merge. `statuses` are from readStatuses. */
function assertNotBusy(statuses, doing) {
  const busy = statuses.filter(
    ({ status }) => status.operation || status.conflicted.length > 0,
  );
  if (busy.length === 0) return;
  const names = namesOf(busy.map(({ member }) => member));
  throw ApiError.gitFailure(`Finish or resolve what is under way in ${names} before ${doing}.`);
}

/** The members to stash, each with its `ownPaths`, or undefined for all of its changes. */
async function findStashable(mono, paths) {
  if (paths) {
    const byMember = groupByMember(mono, paths);
    const statuses = await readStatuses([...byMember.keys()]);
    return statuses.map((result) => ({ ...result, ownPaths: byMember.get(result.member) }));
  }
  const statuses = await readStatuses(mono.members);
  return statuses.filter(
    ({ status }) => status.staged.length + status.unstaged.length + status.conflicted.length > 0,
  );
}

/** Puts back what stashSave just set aside, staged files staged again if git can. */
async function unstash(repository, hash) {
  const pop = async (keepIndex) => {
    const ref = await currentStashRef(repository, { hash });
    await git.stashPop(repository.path, { ref, keepIndex });
  };
  await pop(true).catch(() => pop(false));
}

/**
 * Stashes every repository with changes, or with `paths` those files' repositories. Each
 * keeps a git stash of its own, and more than one are tied together as a stash group, to
 * show and act as one stash here. If any can't be stashed, the rest are put back.
 */
export async function stashSave(mono, { message, paths }) {
  const stashable = await findStashable(mono, paths);
  const nothing = paths
    ? 'Those files have no changes to stash.'
    : 'There are no changes to stash.';
  if (stashable.length === 0) throw ApiError.gitFailure(nothing);
  assertNotBusy(stashable, 'stashing');

  const entries = [];
  const keptIn = [];
  await allOrNone(
    stashable.map(({ member, ownPaths }) => ({ ...member, ownPaths })),
    async ({ id, path, ownPaths }) => {
      const { hash } = await git.stashSave(path, { message, paths: ownPaths });
      if (hash) entries.push({ repositoryId: id, hash });
    },
    async (repository) => {
      const entry = entries.find(({ repositoryId }) => repositoryId === repository.id);
      if (entry) await unstash(repository, entry.hash).catch(() => keptIn.push(repository));
    },
    ({ name }) =>
      [
        keptIn.length > 0 && `The changes in ${namesOf(keptIn)} are still in a stash there.`,
        `${keptIn.length > 0 ? 'The rest' : 'Everything'} was left as it was, because ${name} could not be stashed.`,
      ]
        .filter(Boolean)
        .join(' '),
  );
  if (entries.length === 0) throw ApiError.gitFailure(nothing);
  if (entries.length === 1) return;
  await mono.stashGroups.add({ message: message?.trim() || null, branch: mono.branch, entries });
}

/** Restores a stash in each of its repositories, or those in `repositoryIds`, and keeps it. */
export async function stashApply(mono, { ref, repositoryIds, allowBranchMismatch = false }) {
  const { targets } = await resolveStash(mono, ref, { repositoryIds });
  await assertCanRestore(mono, targets, { allowBranchMismatch });
  await forEachTarget(targets, applyTarget, { doneIn: 'Applied the stash in' });
}

/**
 * Restores a stash and removes it. Without `ref`, uses the latest. Git's own pop would
 * remove it from the repositories it worked in and keep it in those it didn't, so this
 * applies it everywhere first, and only then removes it.
 */
export async function stashPop(mono, { ref, repositoryIds, allowBranchMismatch = false } = {}) {
  const chosen = ref ?? (await getStashes(mono))[0]?.ref;
  if (!chosen) throw ApiError.gitFailure('There are no stashes to restore.');

  const { stashGroup, targets } = await resolveStash(mono, chosen, { repositoryIds });
  await assertCanRestore(mono, targets, { allowBranchMismatch });
  await forEachTarget(targets, applyTarget, {
    doneIn: 'Applied the stash in',
    nextStep: targets.length > 1 ? 'No part of the stash has been removed.' : '',
  });
  await dropTargets({ stashGroup, targets }, mono, {
    doneIn: 'The changes are back, and the stash was removed from',
  });
}

export async function stashDrop(mono, { ref, repositoryIds }) {
  const resolved = await resolveStash(mono, ref, { repositoryIds });
  await dropTargets(resolved, mono, { doneIn: 'Deleted the stash in' });
}

/** What a stash holds in all of its repositories, each file under its repository's folder. */
export async function getStashDetails(mono, hash) {
  const { targets } = await resolveStash(mono, hash);
  const lists = await readEach(targets, async ({ repository, stash }) => {
    const { files } = await git.getStashDetails(repository.path, stash.hash);
    return files.map(toMonoFile(repository));
  });
  return { hash, files: lists.flat() };
}

/** The git stash holding a file, and the file's path in its own repository. */
async function findStashedFile(mono, { hash, filePath, originalPath }) {
  // Not only the members, as a stash can be from a repository now on another branch.
  const repositories = mono.repositories.filter(({ missing }) => !missing);
  const { member, path } = findByPrefix(repositories, filePath);
  const { targets } = await resolveStash(mono, hash);
  const target = targets.find(({ repository }) => repository.id === member.id);
  if (!target) throw ApiError.badRequest(`${filePath} is not in that stash.`);
  return {
    repoPath: member.path,
    file: {
      hash: target.stash.hash,
      filePath: path,
      originalPath: originalPath && findByPrefix(repositories, originalPath).path,
    },
  };
}

export async function getStashDiff(mono, { hash, filePath, originalPath, ...options }) {
  const { repoPath, file } = await findStashedFile(mono, { hash, filePath, originalPath });
  return git.getStashDiff(repoPath, { ...options, ...file });
}

export async function getStashImage(mono, { hash, filePath, originalPath, ...options }) {
  const { repoPath, file } = await findStashedFile(mono, { hash, filePath, originalPath });
  return git.getStashImage(repoPath, { ...options, ...file });
}

/**
 * Ties stashes that were made apart into one, such as those from each repository's own
 * tab. A repository can only be in it once, as restoring has to know which to bring back.
 */
export async function groupStashes(mono, { refs, message }) {
  const chosen = new Set(refs);
  const stashes = (await getStashes(mono)).filter(({ ref }) => chosen.has(ref));
  if (stashes.length < chosen.size) throw ApiError.notFound('One of those stashes no longer exists.');
  if (stashes.length < 2) throw ApiError.badRequest('Pick at least two stashes to group.');
  if (stashes.some(({ isGroup }) => isGroup)) {
    throw ApiError.badRequest('Ungroup a stash before grouping it with others.');
  }
  const entries = stashes.map(({ repositories: [{ id, hash }] }) => ({ repositoryId: id, hash }));
  if (new Set(entries.map(({ repositoryId }) => repositoryId)).size < entries.length) {
    throw ApiError.badRequest('A stash group can hold at most one stash per repository.');
  }

  // Newest first, so it takes its place and its name from the latest of them.
  const [latest] = stashes;
  const created = await mono.stashGroups.add({
    message: message?.trim() || latest.message,
    branch: stashes.every(({ branch }) => branch === latest.branch) ? latest.branch : mono.branch,
    createdAt: latest.date,
    entries,
  });
  return { ref: toGroupStashId(created), hash: toGroupStashId(created) };
}

/** Takes a stash group apart. Each repository keeps its git stash. */
export async function ungroupStash(mono, { ref }) {
  const stashGroup = await findStashGroup(mono, ref);
  if (!stashGroup) throw ApiError.badRequest('That stash is not a group.');
  await mono.stashGroups.remove(stashGroup.id);
}

/**
 * Tags are kept to each repository on its own: a name can mean a different commit in each
 * repository, so tagging across a mono repo would be easy to get wrong.
 */
export async function getTags() {
  return [];
}

const tagsNotForMono = () => {
  throw ApiError.badRequest('Open the repository on its own to manage its tags.');
};
export const createTag = tagsNotForMono;
export const pushTag = tagsNotForMono;
export const deleteTag = tagsNotForMono;
export const deleteRemoteTag = tagsNotForMono;
export const getTagRemotes = tagsNotForMono;

/** Each repository has its own reflog, so a mono repo shows none. */
export async function getReflog() {
  return [];
}

/** Each repository has its own working trees, so a mono repo lists none. */
export async function getWorktrees() {
  return [];
}

const notForMono = () => {
  throw ApiError.badRequest('Open the repository on its own to manage its working trees.');
};
export const addWorktree = notForMono;
export const removeWorktree = notForMono;
export const lockWorktree = notForMono;
export const unlockWorktree = notForMono;
export const pruneWorktrees = notForMono;

/** A patch spans one repository's files, so it belongs to that repository's own tab. */
export async function createPatch() {
  throw ApiError.badRequest('Open the repository on its own to create a patch.');
}

export async function applyPatch() {
  throw ApiError.badRequest('Open the repository on its own to apply a patch.');
}

/**
 * The profile every repository here is on. When they differ, `profileId` is null and
 * `mixed` says so, and the identity is given only where they all agree.
 */
export async function getProfile(mono) {
  const profiles = await readEach(mono.members, ({ path }) => git.getProfile(path));
  const shared = (field) => {
    const values = new Set(profiles.map((profile) => profile[field]));
    return values.size === 1 ? [...values][0] : null;
  };
  const mixed = new Set(profiles.map(({ profileId }) => profileId)).size > 1;
  return {
    profileId: shared('profileId'),
    mixed,
    userName: shared('userName'),
    userEmail: shared('userEmail'),
    sign: profiles.length > 0 && profiles.every(({ sign }) => sign),
  };
}

export async function applyProfile(mono, profile) {
  await forEachMember(mono.members, ({ path }) => git.applyProfile(path, profile), {
    doneIn: 'Switched profile in',
    nextStep: 'Fix that, then pick the profile again.',
  });
}

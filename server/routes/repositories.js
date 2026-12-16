import fs from 'node:fs/promises';
import { Router } from 'express';
import { ApiError } from '../errors.js';
import * as git from '../git/gitService.js';
import { MonoIdHelper } from '../git/MonoIdHelper.js';
import * as mono from '../git/monoService.js';
import { parseRemoteUrl } from '../git/remoteUrl.js';
import { GIT_CONCURRENCY } from '../git/runGit.js';
import { describeScript, loadGittyConfig } from '../scripts/gittyConfig.js';
import { findRun, runScript, startScript } from '../scripts/runScript.js';
import { AsyncHelper } from '../utils/AsyncHelper.js';
import { FileManagerHelper } from '../utils/FileManagerHelper.js';
import { ValidationHelper } from '../utils/ValidationHelper.js';

const DEFAULT_COMMIT_PAGE_SIZE = 100;
const MAX_COMMIT_PAGE_SIZE = 500;
/** The labels a group can be colored with. The page picks the shade for each. */
/** Whose .env files a hotswap uses: those already here, or the worktree's. */
const ENV_CHOICES = ['mine', 'theirs'];

const GROUP_COLORS =['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'];

async function assertGroupsExist(store, groupIds) {
  const groups = await store.listGroups();
  if (!groupIds.every((id) => groups.some((group) => group.id === id))) {
    throw ApiError.notFound('That group does not exist.');
  }
}

/** Adds what the repositories page shows about a repository: its branch, changes and so on. */
async function withSummary(repository) {
  const unavailable = { ...repository, available: false, summary: null };
  if (!repository.path) return unavailable;
  try {
    return { ...repository, available: true, summary: await git.getSummary(repository.path) };
  } catch {
    // The folder may have been moved or deleted. Keep it listed so it can be unlinked.
    return unavailable;
  }
}

async function assertDirectory(folderPath) {
  const stats = await fs.stat(folderPath).catch(() => null);
  if (!stats?.isDirectory()) throw ApiError.badRequest(`${folderPath} is not a folder.`);
}

async function resolveFolder(folderPath) {
  await assertDirectory(folderPath);
  return git.resolveWorkingTree(folderPath);
}

/** Resolves each folder on its own, so one bad folder cannot fail the rest. */
async function resolveFolders(folderPaths) {
  const results = await AsyncHelper.mapWithLimit(folderPaths, GIT_CONCURRENCY, async (folder) => {
    try {
      return { workingTree: await resolveFolder(folder.trim()) };
    } catch (error) {
      return { failure: { path: folder, message: error.message } };
    }
  });
  return {
    workingTrees: results.flatMap(({ workingTree }) => workingTree ?? []),
    failures: results.flatMap(({ failure }) => failure ?? []),
  };
}

function requireStub(repository) {
  if (repository.path || repository.isMono) {
    throw ApiError.badRequest(`${repository.name} is already on this machine.`);
  }
  return repository;
}

/** The script named in the request body. Read afresh, so only what .gitty lists right now can run. */
async function findScript(request) {
  if (request.repository.isMono) {
    throw ApiError.badRequest('Scripts are not available in a mono repo.');
  }
  const name = ValidationHelper.requireString(request.body?.name, 'name');
  const { scripts } = await loadGittyConfig(request.target);
  const script = scripts.find((candidate) => candidate.name === name);
  if (!script) throw ApiError.notFound(`.gitty has no script named "${name}".`);
  return script;
}

/** The mono service, for routes that only a mono repo has. `what` says what they do. */
function requireMono(request, what = 'switch across repositories') {
  if (!request.repository.isMono) {
    throw ApiError.badRequest(`Only a group opened as a mono repo can ${what}.`);
  }
  return mono;
}

/** A stub has no folder. Without this guard git would run in the server's own folder. */
function requireWorkingCopy(request, _response, next) {
  if (!request.repository.path && !request.repository.isMono) {
    throw ApiError.badRequest(`${request.repository.name} has not been cloned or located yet.`);
  }
  next();
}

/**
 * Registers a POST route that runs a git action and replies 204 on success. `run` gets
 * the service and target that the repositoryId param chose: gitService and a folder for
 * a repository, or monoService and the mono repo for a group.
 */
function action(router, route, run) {
  router.post(route, async (request, response) => {
    await run(request.service, request.target, request.body ?? {});
    response.status(204).end();
  });
}

/** Like `action`, for one that answers with what the client needs to know about it. */
function answeringAction(router, route, run) {
  router.post(route, async (request, response) => {
    response.json(await run(request.service, request.target, request.body ?? {}));
  });
}

function createGitRouter(settings) {
  const router = Router({ mergeParams: true });

  router.get('/status', async (request, response) => {
    response.json(await request.service.getStatus(request.target));
  });

  router.get('/branches', async (request, response) => {
    response.json(await request.service.getBranches(request.target));
  });

  router.get('/remotes', async (request, response) => {
    response.json(await request.service.getRemoteOptions(request.target));
  });

  router.get('/last-commit', async (request, response) => {
    response.json(await request.service.getLastCommit(request.target));
  });

  router.get('/pull-requests', async (request, response) => {
    response.json(await request.service.getPullRequests(request.target));
  });

  // Which remotes are on a host that pull requests can be opened on. Reads no network.
  router.get('/remote-hosts', async (request, response) => {
    response.json(await request.service.getRemoteHosts(request.target));
  });

  router.get('/pull-requests/draft', async (request, response) => {
    const { branch, remote, base } = request.query;
    response.json(
      await request.service.getPullRequestDraft(request.target, {
        branch: ValidationHelper.requireString(branch, 'branch'),
        remote: remote === 'true',
        base: base || undefined,
      }),
    );
  });

  // Answers `{ created, url, hostName, number?, reason? }`. When not created, the client
  // opens `url` for the user to finish it on the host.
  router.post('/pull-requests', async (request, response) => {
    const { branch, remote, base, title, body, draft } = request.body ?? {};
    response.json(
      await request.service.openPullRequest(request.target, {
        branch: ValidationHelper.requireString(branch, 'branch'),
        remote: remote === true,
        base: ValidationHelper.requireString(base, 'base'),
        title: ValidationHelper.requireTrimmedString(title, 'title'),
        body: typeof body === 'string' ? body : '',
        draft: draft === true,
      }),
    );
  });

  /** Which history a request is about. Without a ref, it covers every branch. */
  const historyOf = ({ query: { ref } }) => ({ ref: ref || undefined, allBranches: !ref });

  router.get('/commits', async (request, response) => {
    const { limit, skip } = request.query;
    response.json(
      await request.service.getCommits(request.target, {
        ...historyOf(request),
        limit: ValidationHelper.toCount(limit, DEFAULT_COMMIT_PAGE_SIZE, MAX_COMMIT_PAGE_SIZE),
        skip: ValidationHelper.toCount(skip, 0),
      }),
    );
  });

  // How far down the history a commit is, as `{ index, hash, reached }`, or null. Takes one
  // of `time`, in milliseconds, `branch` or `tag`.
  router.get('/commits/position', async (request, response) => {
    const { time, branch, tag } = request.query;
    let target;
    if (time !== undefined) target = { time: ValidationHelper.requireNumber(time, 'time') };
    else if (tag !== undefined) target = { tag: ValidationHelper.requireString(tag, 'tag') };
    else target = { branch: ValidationHelper.requireString(branch, 'branch') };
    response.json(
      await request.service.locateCommit(request.target, { ...historyOf(request), ...target }),
    );
  });

  // Where the git tree stands after `skip` commits, to draw the rows from there on.
  router.get('/commits/lanes', async (request, response) => {
    response.json(
      await request.service.getGraphLanes(request.target, {
        ...historyOf(request),
        skip: ValidationHelper.toCount(request.query.skip, 0),
      }),
    );
  });

  // Answers `{ url, hostName, remote, pushed }`, or null off any known host. No network.
  router.get('/commits/:hash/link', async (request, response) => {
    response.json(await request.service.getCommitLink(request.target, request.params.hash));
  });

  router.get('/commits/:hash', async (request, response) => {
    response.json(await request.service.getCommitDetails(request.target, request.params.hash));
  });

  router.get('/commits/:hash/diff', async (request, response) => {
    const { path: filePath, originalPath, fullFile, ignoreWhitespace } = request.query;
    const diff = await request.service.getCommitDiff(request.target, {
      hash: request.params.hash,
      filePath: ValidationHelper.requireString(filePath, 'path'),
      originalPath: originalPath || undefined,
      fullFile: fullFile === 'true',
      ignoreWhitespace: ignoreWhitespace === 'true',
    });
    response.json({ diff });
  });

  // The `/image` routes answer `{ before, after }`, each `{ type, size, data }` or null. They
  // send JSON, not the image itself, so that no other website can load one from here.
  router.get('/commits/:hash/image', async (request, response) => {
    const { path: filePath, originalPath } = request.query;
    response.json(
      await request.service.getCommitImage(request.target, {
        hash: request.params.hash,
        filePath: ValidationHelper.requireString(filePath, 'path'),
        originalPath: originalPath || undefined,
      }),
    );
  });

  // Scripts from the repository's .gitty file. A mono repo spans many folders, so has none.
  router.get('/scripts', async (request, response) => {
    if (request.repository.isMono) {
      response.json({ found: false, scripts: [], errors: [] });
      return;
    }
    const { found, scripts, errors } = await loadGittyConfig(request.target);
    response.json({ found, scripts: scripts.map(describeScript), errors });
  });

  // Runs a script to the end and replies with all its output at once.
  router.post('/scripts/run', async (request, response) => {
    const script = await findScript(request);
    response.json(await runScript(request.target, script, request.body?.params));
  });

  // Starts a script and replies at once. Its output follows from /events as it comes.
  router.post('/scripts/runs', async (request, response) => {
    const script = await findScript(request);
    const run = await startScript(request.target, script, request.body?.params);
    response.status(201).json(run.summary());
  });

  // Server-sent events: a 'snapshot' of the run and its output so far, then 'output' as
  // the script writes more, then 'end' once it exits.
  router.get('/scripts/runs/:runId/events', (request, response) => {
    const run = findRun(request.target, request.params.runId);
    if (!run) throw ApiError.notFound('That script run is no longer kept.');

    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    const send = (event, data) => response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    send('snapshot', { ...run.summary(), output: run.output.text() });
    if (run.status !== 'running') {
      send('end', run.summary());
      response.end();
      return;
    }

    const onOutput = (text) => send('output', { text });
    const onEnd = (summary) => {
      send('end', summary);
      response.end();
    };
    // A comment now and then keeps an idle connection from being dropped.
    const heartbeat = setInterval(() => response.write(': still running\n\n'), 15_000);
    run.on('output', onOutput);
    run.once('end', onEnd);
    response.on('close', () => {
      clearInterval(heartbeat);
      run.off('output', onOutput);
      run.off('end', onEnd);
    });
  });

  router.post('/scripts/runs/:runId/stop', async (request, response) => {
    const run = findRun(request.target, request.params.runId);
    if (!run) throw ApiError.notFound('That script run is no longer kept.');
    run.stop();
    response.status(204).end();
  });

  router.get('/worktrees', async (request, response) => {
    response.json(await request.service.getWorktrees(request.target));
  });

  router.post('/worktrees', async (request, response) => {
    const { path: folder, branch, newBranch, startPoint } = request.body ?? {};
    response.status(201).json(
      await request.service.addWorktree(request.target, {
        folder: ValidationHelper.requireString(folder, 'path'),
        branch: newBranch ? undefined : ValidationHelper.requireString(branch, 'branch'),
        newBranch: newBranch || undefined,
        startPoint: startPoint || undefined,
      }),
    );
  });

  router.get('/stashes', async (request, response) => {
    response.json(await request.service.getStashes(request.target));
  });

  router.get('/tags', async (request, response) => {
    response.json(await request.service.getTags(request.target));
  });

  // A GET, as it only reads. It asks each remote, so it can take a moment.
  router.get('/tags/remotes', async (request, response) => {
    const name = ValidationHelper.requireString(request.query.name, 'name');
    response.json(await request.service.getTagRemotes(request.target, { name }));
  });

  router.get('/reflog', async (request, response) => {
    const { ref, limit } = request.query;
    response.json(
      await request.service.getReflog(request.target, {
        ref: ref || undefined,
        limit: limit || undefined,
      }),
    );
  });

  router.get('/stashes/:hash', async (request, response) => {
    response.json(await request.service.getStashDetails(request.target, request.params.hash));
  });

  router.get('/stashes/:hash/diff', async (request, response) => {
    const { path: filePath, originalPath, untracked, fullFile, ignoreWhitespace } = request.query;
    const diff = await request.service.getStashDiff(request.target, {
      hash: request.params.hash,
      filePath: ValidationHelper.requireString(filePath, 'path'),
      originalPath: originalPath || undefined,
      untracked: untracked === 'true',
      fullFile: fullFile === 'true',
      ignoreWhitespace: ignoreWhitespace === 'true',
    });
    response.json({ diff });
  });

  router.get('/stashes/:hash/image', async (request, response) => {
    const { path: filePath, originalPath, untracked } = request.query;
    response.json(
      await request.service.getStashImage(request.target, {
        hash: request.params.hash,
        filePath: ValidationHelper.requireString(filePath, 'path'),
        originalPath: originalPath || undefined,
        untracked: untracked === 'true',
      }),
    );
  });

  // A GET, as making a patch only reads the repository.
  router.get('/patch', async (request, response) => {
    const { source, hash, ref } = request.query;
    response.json(await request.service.createPatch(request.target, { source, hash, ref }));
  });

  router.get('/diff', async (request, response) => {
    const { path: filePath, staged, untracked, fullFile, ignoreWhitespace } = request.query;
    const diff = await request.service.getDiff(request.target, {
      filePath: ValidationHelper.requireString(filePath, 'path'),
      staged: staged === 'true',
      untracked: untracked === 'true',
      fullFile: fullFile === 'true',
      ignoreWhitespace: ignoreWhitespace === 'true',
    });
    response.json({ diff, hash: git.hashDiff(diff) });
  });

  router.get('/image', async (request, response) => {
    const { path: filePath, staged } = request.query;
    response.json(
      await request.service.getImage(request.target, {
        filePath: ValidationHelper.requireString(filePath, 'path'),
        staged: staged === 'true',
      }),
    );
  });

  // Git profiles, kept in the settings and written into the repository's own config.
  router.get('/profile', async (request, response) => {
    response.json(await request.service.getProfile(request.target));
  });

  /** A `profileId` of null takes the repository back to the global config. */
  router.put('/profile', async (request, response) => {
    const { profileId } = request.body ?? {};
    let profile = null;
    if (profileId !== null) {
      ValidationHelper.requireString(profileId, 'profileId');
      const profiles = settings ? (await settings.get()).profiles : [];
      profile = profiles.find(({ id }) => id === profileId);
      if (!profile) throw ApiError.notFound('That profile does not exist.');
    }
    await request.service.applyProfile(request.target, profile);
    response.json(await request.service.getProfile(request.target));
  });

  // Branches across part of a group only mean something for a mono repo.
  router.get('/spanning-branches', async (request, response) => {
    response.json(request.repository.isMono ? await mono.getSpanningBranches(request.target) : []);
  });

  router.get('/span-plan', async (request, response) => {
    const branch = ValidationHelper.requireString(request.query.branch, 'branch');
    response.json(await requireMono(request).planSpan(request.target, { branch }));
  });

  router.post('/switch-span', async (request, response) => {
    const branch = ValidationHelper.requireString(request.body?.branch, 'branch');
    await requireMono(request).switchSpan(request.target, { branch });
    response.status(204).end();
  });

  router.get('/merge-preview', async (request, response) => {
    response.json(
      await request.service.previewMerge(request.target, {
        source: ValidationHelper.requireString(request.query.source, 'source'),
        target: ValidationHelper.requireString(request.query.target, 'target'),
      }),
    );
  });

  router.get('/conflict', async (request, response) => {
    const filePath = ValidationHelper.requireString(request.query.path, 'path');
    response.json(await request.service.getConflict(request.target, { filePath }));
  });

  router.delete('/branches/:branch', async (request, response) => {
    await request.service.deleteBranch(request.target, {
      name: request.params.branch,
      force: request.query.force === 'true',
      deleteRemote: request.query.deleteRemote === 'true',
    });
    response.status(204).end();
  });

  router.delete('/remote-branches/:branch', async (request, response) => {
    await request.service.deleteRemoteBranch(request.target, { name: request.params.branch });
    response.status(204).end();
  });

  router.post('/prune-branches', async (request, response) => {
    const force = request.body?.force === true;
    response.json(await request.service.pruneGoneBranches(request.target, { force }));
  });

  // Syncing
  // Answers whether anything moved, so a fetch that brought nothing needs no reread.
  router.post('/fetch', async (request, response) => {
    response.json(await request.service.fetchAll(request.target));
  });
  action(router, '/pull', (service, target, { mode, from }) =>
    service.pull(target, { mode, from: ValidationHelper.optionalString(from, 'from') }),
  );
  action(router, '/push', (service, target, { force, remote, upstreamName, toUpstream }) =>
    service.push(target, {
      force: force === true,
      remote,
      upstreamName,
      toUpstream: toUpstream === true,
    }),
  );

  // Branches and commits
  action(router, '/branches', (service, target, { name, startPoint, switchTo }) =>
    service.createBranch(target, {
      name: ValidationHelper.requireString(name, 'name'),
      startPoint: startPoint || undefined,
      switchTo: switchTo !== false,
    }),
  );
  action(router, '/branches/rename', (service, target, { name, newName, renameRemote }) =>
    service.renameBranch(target, {
      name: ValidationHelper.requireString(name, 'name'),
      newName: ValidationHelper.requireString(newName, 'newName'),
      renameRemote: renameRemote === true,
    }),
  );
  action(router, '/checkout', (service, target, { branch, remote }) =>
    service.checkout(target, {
      branch: ValidationHelper.requireString(branch, 'branch'),
      remote: remote === true,
    }),
  );
  action(router, '/checkout-commit', (service, target, { hash }) =>
    service.checkoutCommit(target, { hash: ValidationHelper.requireString(hash, 'hash') }),
  );
  action(router, '/cherry-pick', (service, target, { hash }) =>
    service.cherryPick(target, { hash: ValidationHelper.requireString(hash, 'hash') }),
  );
  action(router, '/revert', (service, target, { hash, keepMessage }) =>
    service.revert(target, {
      hash: ValidationHelper.requireString(hash, 'hash'),
      keepMessage: keepMessage !== false,
    }),
  );
  action(router, '/reset', (service, target, { hash, mode }) =>
    service.resetToCommit(target, { hash: ValidationHelper.requireString(hash, 'hash'), mode }),
  );
  action(router, '/merge', (service, target, { branch, noFastForward }) =>
    service.merge(target, {
      branch: ValidationHelper.requireString(branch, 'branch'),
      noFastForward: noFastForward === true,
    }),
  );
  action(router, '/merge-into', (service, target, { target: into, noFastForward }) =>
    service.mergeInto(target, {
      target: ValidationHelper.requireString(into, 'target'),
      noFastForward: noFastForward === true,
    }),
  );
  action(router, '/rebase', (service, target, { branch }) =>
    service.rebase(target, { branch: ValidationHelper.requireString(branch, 'branch') }),
  );
  action(router, '/operation/abort', (service, target) => service.abortOperation(target));
  action(router, '/operation/continue', (service, target, { message }) =>
    service.continueOperation(target, { message }),
  );

  // Working tree
  action(router, '/stage', (service, target, { paths }) =>
    service.stage(target, { paths: ValidationHelper.optionalPaths(paths) }),
  );
  action(router, '/unstage', (service, target, { paths }) =>
    service.unstage(target, { paths: ValidationHelper.optionalPaths(paths) }),
  );
  action(router, '/stage-lines', (service, target, body) =>
    service.stageLines(target, {
      filePath: ValidationHelper.requireString(body.path, 'path'),
      staged: body.staged === true,
      untracked: body.untracked === true,
      fullFile: body.fullFile === true,
      hash: ValidationHelper.requireString(body.hash, 'hash'),
      lines: ValidationHelper.requireLines(body.lines),
    }),
  );
  // Answers `{ backup }`, which /restore-files takes to undo it.
  answeringAction(router, '/discard-lines', (service, target, body) =>
    service.discardLines(target, {
      filePath: ValidationHelper.requireString(body.path, 'path'),
      untracked: body.untracked === true,
      fullFile: body.fullFile === true,
      hash: ValidationHelper.requireString(body.hash, 'hash'),
      lines: ValidationHelper.requireLines(body.lines),
    }),
  );
  action(router, '/resolve-conflict', (service, target, { path, content, side, remove }) =>
    service.resolveConflict(target, {
      filePath: ValidationHelper.requireString(path, 'path'),
      content,
      side: side ?? undefined,
      remove: remove === true,
    }),
  );
  action(router, '/unresolve-conflict', (service, target, { path }) =>
    service.unresolveConflict(target, { filePath: ValidationHelper.requireString(path, 'path') }),
  );
  // Answers `{ backup }`, which /restore-files takes to undo it.
  answeringAction(router, '/discard', (service, target, { paths }) =>
    service.discard(target, { paths: ValidationHelper.requirePaths(paths) }),
  );
  action(router, '/restore-files', (service, target, { files }) =>
    service.restoreFiles(target, { files }),
  );
  action(router, '/discard-all', (service, target) => service.discardAll(target));
  action(router, '/ignore', (service, target, { paths, kind }) =>
    service.ignore(target, { paths: ValidationHelper.requirePaths(paths), kind }),
  );
  action(router, '/reword', (service, target, { hash, message }) =>
    service.rewordLastCommit(target, {
      hash: ValidationHelper.requireString(hash, 'hash'),
      message: ValidationHelper.requireString(message, 'message'),
    }),
  );
  action(router, '/commit', (service, target, { message, amend, stageAll }) =>
    service.commit(target, { message, amend: amend === true, stageAll: stageAll === true }),
  );
  action(router, '/undo-commit', (service, target, { hash, allowPushed }) =>
    service.undoCommit(target, {
      hash: ValidationHelper.requireString(hash, 'hash'),
      allowPushed: allowPushed === true,
    }),
  );

  // Tags
  action(router, '/tags', (service, target, { name, hash, message, push, remote }) =>
    service.createTag(target, {
      name: ValidationHelper.requireString(name, 'name'),
      hash: ValidationHelper.requireString(hash, 'hash'),
      message: typeof message === 'string' ? message : undefined,
      push: push === true,
      remote: remote || undefined,
    }),
  );
  action(router, '/tags/push', (service, target, { name, remote }) =>
    service.pushTag(target, {
      name: ValidationHelper.requireString(name, 'name'),
      remote: remote || undefined,
    }),
  );
  action(router, '/tags/delete', (service, target, { name, remotes }) =>
    service.deleteTag(target, {
      name: ValidationHelper.requireString(name, 'name'),
      remotes: ValidationHelper.optionalNames(remotes, 'remotes'),
    }),
  );

  // Stashes. Only a mono repo reads `repositoryIds`, to act on part of a stash across
  // repositories, and `allowBranchMismatch`, to restore one onto another branch.
  action(router, '/stash', (service, target, { message, paths }) =>
    service.stashSave(target, { message, paths: ValidationHelper.optionalPaths(paths) }),
  );
  const restoreOptions = ({ ref, repositoryIds, allowBranchMismatch }) => ({
    ref,
    repositoryIds: ValidationHelper.optionalIds(repositoryIds, 'repositoryIds'),
    allowBranchMismatch: allowBranchMismatch === true,
  });
  action(router, '/stash/apply', (service, target, body) =>
    service.stashApply(target, restoreOptions(body)),
  );
  action(router, '/stash/pop', (service, target, body) =>
    service.stashPop(target, restoreOptions(body)),
  );
  action(router, '/stash/drop', (service, target, { ref, repositoryIds }) =>
    service.stashDrop(target, {
      ref,
      repositoryIds: ValidationHelper.optionalIds(repositoryIds, 'repositoryIds'),
    }),
  );

  router.post('/stashes/ungroup', async (request, response) => {
    const ref = ValidationHelper.requireString(request.body?.ref, 'ref');
    await requireMono(request, 'ungroup a stash').ungroupStash(request.target, { ref });
    response.status(204).end();
  });

  // Worktrees
  action(router, '/worktrees/remove', (service, target, { path: folder, force }) =>
    service.removeWorktree(target, { folder, force: force === true }),
  );
  action(router, '/worktrees/lock', (service, target, { path: folder, reason }) =>
    service.lockWorktree(target, { folder, reason }),
  );
  action(router, '/worktrees/unlock', (service, target, { path: folder }) =>
    service.unlockWorktree(target, { folder }),
  );
  action(router, '/worktrees/prune', (service, target) => service.pruneWorktrees(target));

  // Hotswapping a worktree into the main working tree: see hotswap.js.
  router.get('/worktrees/hotswap', async (request, response) => {
    response.json(await request.service.getHotswapStatus(request.target));
  });
  // Answers `{ hotswap, changedDependencyFiles }`, as refreshing does.
  answeringAction(
    router,
    '/worktrees/hotswap/in',
    (service, target, { path: folder, mode, allowLargeUntracked, envChoice }) =>
      service.swapInWorktree(target, {
        folder: ValidationHelper.requireString(folder, 'path'),
        mode: ValidationHelper.optionalChoice(mode, 'mode', ['preview', 'takeover']) ?? 'preview',
        allowLargeUntracked: allowLargeUntracked === true,
        envChoice: ValidationHelper.optionalChoice(envChoice, 'envChoice', ENV_CHOICES),
      }),
  );
  answeringAction(
    router,
    '/worktrees/hotswap/refresh',
    (service, target, { force, allowLargeUntracked, envChoice }) =>
      service.refreshHotswapPreview(target, {
        force: force === true,
        allowLargeUntracked: allowLargeUntracked === true,
        envChoice: ValidationHelper.optionalChoice(envChoice, 'envChoice', ENV_CHOICES),
      }),
  );
  // Answers `{ restoredBranch, restoredCommit, detachedReason, changedDependencyFiles }`.
  answeringAction(router, '/worktrees/hotswap/out', (service, target, { onChanges }) =>
    service.swapOutWorktree(target, {
      onChanges: ValidationHelper.optionalChoice(onChanges, 'onChanges', ['carry', 'discard']),
    }),
  );

  // Patches
  action(router, '/patch/apply', (service, target, { patch, mode }) =>
    service.applyPatch(target, {
      patch: ValidationHelper.requireString(patch, 'patch'),
      mode: mode === 'commit' ? 'commit' : 'changes',
    }),
  );

  return router;
}

function createGroupsRouter(store) {
  const router = Router();

  router.param('groupId', async (request, _response, next, id) => {
    if (await store.getGroup(id)) next();
    else next(ApiError.notFound('That group does not exist.'));
  });

  router.get('/', async (_request, response) => {
    response.json(await store.listGroups());
  });

  router.post('/', async (request, response) => {
    const name = ValidationHelper.requireTrimmedString(request.body?.name, 'name');
    response.status(201).json(await store.addGroup(name));
  });

  /**
   * Puts many repositories in exactly the groups listed for each, in one go:
   * `{ changes: [{ repositoryId, groupIds }] }`. Nothing changes if any is invalid.
   */
  router.put('/membership', async (request, response) => {
    const changes = request.body?.changes;
    const isChange = (change) =>
      typeof change?.repositoryId === 'string' &&
      Array.isArray(change.groupIds) &&
      change.groupIds.every((id) => typeof id === 'string');
    if (!Array.isArray(changes) || !changes.every(isChange)) {
      throw ApiError.badRequest(
        '"changes" must be a list of { repositoryId, groupIds } with lists of group ids.',
      );
    }
    const repositories = await store.list();
    if (!changes.every(({ repositoryId }) => repositories.some(({ id }) => id === repositoryId))) {
      throw ApiError.notFound('That repository is not linked.');
    }
    await assertGroupsExist(store, changes.flatMap(({ groupIds }) => groupIds));
    await store.setGroupsOfMany(
      Object.fromEntries(changes.map(({ repositoryId, groupIds }) => [repositoryId, groupIds])),
    );
    response.status(204).end();
  });

  router.put('/order', async (request, response) => {
    const ids = request.body?.ids;
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
      throw ApiError.badRequest('"ids" must be a list of group ids.');
    }
    response.json(await store.reorderGroups(ids));
  });

  router.patch('/:groupId', async (request, response) => {
    const name = ValidationHelper.requireTrimmedString(request.body?.name, 'name');
    response.json(await store.renameGroup(request.params.groupId, name));
  });

  router.put('/:groupId/color', async (request, response) => {
    const color = request.body?.color ?? null;
    if (color !== null && !GROUP_COLORS.includes(color)) {
      throw ApiError.badRequest(`"color" must be one of ${GROUP_COLORS.join(', ')}.`);
    }
    response.json(await store.setGroupColor(request.params.groupId, color));
  });

  router.post('/:groupId/mono', async (request, response) => {
    const branch = ValidationHelper.requireTrimmedString(request.body?.branch, 'branch');
    const group = await store.getGroup(request.params.groupId);
    response.json(await mono.openMono(store, group, branch));
  });

  router.delete('/:groupId', async (request, response) => {
    await store.removeGroup(request.params.groupId);
    response.status(204).end();
  });

  return router;
}

export function createRepositoriesRouter(store, { settings } = {}) {
  const router = Router();

  /** Sets which service handles the request, and what it works on: a folder or a mono repo. */
  router.param('repositoryId', async (request, _response, next, id) => {
    if (MonoIdHelper.isMonoId(id)) {
      const group = await store.getGroup(MonoIdHelper.toGroupId(id));
      const target = group && (await mono.resolveMono(store, group));
      if (!target) {
        next(ApiError.notFound('That group has not been opened as a mono repo.'));
        return;
      }
      request.repository = mono.describeMono(target);
      request.service = mono;
      request.target = target;
      next();
      return;
    }

    const repository = await store.get(id);
    if (!repository) {
      next(ApiError.notFound('That repository is not linked.'));
      return;
    }
    request.repository = repository;
    request.service = git;
    request.target = repository.path;
    next();
  });

  router.get('/', async (_request, response) => {
    const repositories = await store.list();
    response.json(await AsyncHelper.mapWithLimit(repositories, GIT_CONCURRENCY, withSummary));
  });

  router.post('/', async (request, response) => {
    const folder = ValidationHelper.requireTrimmedString(request.body?.path, 'path');
    const workingTree = await resolveFolder(folder);
    response.status(201).json(await withSummary(await store.add(workingTree)));
  });

  router.post('/bulk', async (request, response) => {
    const groupName = ValidationHelper.optionalString(request.body?.groupName, 'groupName');
    const folders = ValidationHelper.requirePaths(request.body?.paths);
    const { workingTrees, failures } = await resolveFolders(folders);
    await store.addMany(workingTrees, { groupName });
    // Two of the folders can be inside the same working tree, which is linked once.
    response.status(201).json({ linkedCount: new Set(workingTrees).size, failures });
  });

  /** Fetches every linked folder. One failing remote cannot stop the rest. */
  router.post('/fetch', async (_request, response) => {
    const repositories = (await store.list()).filter((repository) => repository.path);
    const fetchOne = async ({ id, name, path }) => {
      try {
        await git.fetchAll(path);
        return null;
      } catch (error) {
        return { id, name, message: error.message };
      }
    };
    const results = await AsyncHelper.mapWithLimit(repositories, GIT_CONCURRENCY, fetchOne);
    const failures = results.filter(Boolean);
    response.json({ fetchedCount: repositories.length - failures.length, failures });
  });

  router.use('/groups', createGroupsRouter(store));

  router.post('/stubs', async (request, response) => {
    const remote = parseRemoteUrl(ValidationHelper.requireString(request.body?.url, 'url'));
    response.status(201).json(await withSummary(await store.addStub(remote)));
  });

  router.get('/:repositoryId', async (request, response) => {
    const { repository } = request;
    response.json(repository.isMono ? repository : await withSummary(repository));
  });

  router.delete('/:repositoryId', async (request, response) => {
    await store.remove(request.repository.id);
    response.status(204).end();
  });

  /** Puts a repository in exactly one group, or none when `groupId` is null. */
  router.put('/:repositoryId/group', async (request, response) => {
    const groupId = request.body?.groupId ?? null;
    const groupIds = groupId === null ? [] : [groupId];
    await assertGroupsExist(store, groupIds);
    await store.setGroups(request.repository.id, groupIds);
    response.status(204).end();
  });

  /** Puts a repository in exactly the groups listed. An empty list leaves it ungrouped. */
  router.put('/:repositoryId/groups', async (request, response) => {
    const groupIds = request.body?.groupIds;
    if (!Array.isArray(groupIds) || !groupIds.every((id) => typeof id === 'string')) {
      throw ApiError.badRequest('"groupIds" must be a list of group ids.');
    }
    await assertGroupsExist(store, groupIds);
    await store.setGroups(request.repository.id, groupIds);
    response.status(204).end();
  });

  router.post('/:repositoryId/clone', async (request, response) => {
    const { id, name, remoteUrl } = requireStub(request.repository);
    const parentPath = ValidationHelper.requireTrimmedString(
      request.body?.parentPath,
      'parentPath',
    );
    await assertDirectory(parentPath);
    const workingTree = await git.clone(remoteUrl, parentPath, name);
    response.status(201).json(await withSummary(await store.resolveStub(id, workingTree)));
  });

  router.post('/:repositoryId/locate', async (request, response) => {
    const { id } = requireStub(request.repository);
    const folder = ValidationHelper.requireTrimmedString(request.body?.path, 'path');
    const workingTree = await resolveFolder(folder);
    response.json(await withSummary(await store.resolveStub(id, workingTree)));
  });

  /** Opens the repository's folder in the platform's file manager. */
  router.post('/:repositoryId/reveal', async (request, response) => {
    const { name, path: folder } = request.repository;
    if (!folder) throw ApiError.badRequest(`${name} has no folder on this machine.`);
    await assertDirectory(folder);
    try {
      await FileManagerHelper.openFolder(folder);
    } catch (error) {
      throw ApiError.badRequest(`Could not open the folder: ${error.message}`);
    }
    response.status(204).end();
  });

  router.use('/:repositoryId', requireWorkingCopy, createGitRouter(settings));

  return router;
}

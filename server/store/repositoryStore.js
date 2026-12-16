import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { HashHelper } from '../utils/HashHelper.js';

const FILE_NAME = 'repositories.json';
/** Repository and group ids are this many characters long. */
const ID_LENGTH = 12;

/** The same folder must always map to the same id, whatever its casing on Windows. */
function repositoryId(repositoryPath) {
  const key = process.platform === 'win32' ? repositoryPath.toLowerCase() : repositoryPath;
  return HashHelper.sha256(key).slice(0, ID_LENGTH);
}

function createEntry(repositoryPath) {
  return {
    id: repositoryId(repositoryPath),
    name: path.basename(repositoryPath),
    path: repositoryPath,
    linkedAt: new Date().toISOString(),
  };
}

const createGroup = (name) => ({ id: randomUUID().slice(0, ID_LENGTH), name });

/** Only hex, unlike a shortened UUID, as these ids go in URLs after a "group-" of their own. */
const createStashGroupId = () => randomBytes(ID_LENGTH / 2).toString('hex');

const findGroupByName = (groups, name) =>
  groups.find((group) => group.name.toLowerCase() === name.toLowerCase());

/** The groups a repository is in. Older files kept a single `groupId` instead. */
export const groupIdsOf = (repository) =>
  repository.groupIds ?? (repository.groupId ? [repository.groupId] : []);

/** The repository in exactly `groupIds`, dropping the field when there are none. */
function withGroups(repository, groupIds) {
  const updated = { ...repository };
  delete updated.groupId;
  delete updated.groupIds;
  const unique = [...new Set(groupIds)];
  return unique.length > 0 ? { ...updated, groupIds: unique } : updated;
}

/**
 * Brings an entry from an older file up to date. Colors used to belong to repositories;
 * they belong to groups now, so a repository's own is dropped.
 */
function normalize(repository) {
  const updated = { ...repository };
  delete updated.color;
  return withGroups(updated, groupIdsOf(repository));
}

/** Carries the user's choices over from one entry to the one that replaces it. */
const keepChoices = (from, to) => withGroups(to, groupIdsOf(from));

/**
 * Persists the linked repositories and their groups as a JSON file in the data directory.
 * A stub is an entry known only by its remote URL. Its `path` stays null until
 * it is cloned or located, when `resolveStub` swaps it for a real entry.
 * A repository can belong to any number of groups, through its optional `groupIds`.
 * Groups are kept in the order they are shown, and can carry a `color` label. A group
 * opened as a mono repo also remembers the branch it is on, as `monoBranch`.
 *
 * A stash group ties together the git stashes that one stash across a mono repo made, as
 * `{ id, groupId, message, branch, createdAt, entries }`, each entry a repository's id and
 * its stash's commit hash. They are kept here so that git's own stash list stays clean.
 */
export class RepositoryStore {
  #filePath;
  #data = null;
  /** The write under way, which the next one waits for. */
  #lastSave = Promise.resolve();

  constructor(dataDir) {
    this.#filePath = RepositoryStore.fileIn(dataDir);
  }

  /** Where the store keeps its file in a given data folder. */
  static fileIn(dataDir) {
    return path.join(dataDir, FILE_NAME);
  }

  /** Reads and writes in another folder from now on. Nothing is copied over. */
  useDataDir(dataDir) {
    this.#filePath = RepositoryStore.fileIn(dataDir);
    this.#data = null;
  }

  async list() {
    this.#data ??= await this.#load();
    return [...this.#data.repositories];
  }

  async get(id) {
    return (await this.list()).find((repository) => repository.id === id) ?? null;
  }

  /** Links a repository. Linking the same folder twice returns the existing entry. */
  async add(repositoryPath) {
    const repository = createEntry(repositoryPath);
    const existing = await this.get(repository.id);
    if (existing) return existing;

    await this.#save({ repositories: [...(await this.list()), repository] });
    return repository;
  }

  /**
   * Links many repositories in one write. With a `groupName` they join that group,
   * creating it if needed, except for any already placed in a group of their own.
   */
  async addMany(repositoryPaths, { groupName } = {}) {
    if (repositoryPaths.length === 0) return;

    const byId = new Map((await this.list()).map((repository) => [repository.id, repository]));
    const groups = await this.listGroups();
    const group = groupName && (findGroupByName(groups, groupName) ?? createGroup(groupName));

    for (const repositoryPath of repositoryPaths) {
      const entry = createEntry(repositoryPath);
      const repository = byId.get(entry.id) ?? entry;
      const joinsGroup = group && groupIdsOf(repository).length === 0;
      byId.set(entry.id, joinsGroup ? withGroups(repository, [group.id]) : repository);
    }

    await this.#save({
      repositories: [...byId.values()],
      groups: group && !groups.includes(group) ? [...groups, group] : groups,
    });
  }

  /** Adds a stub. Adding the same URL twice returns the existing entry. */
  async addStub({ url, name }) {
    const id = repositoryId(`remote:${url}`);
    const existing = await this.get(id);
    if (existing) return existing;

    const stub = { id, name, path: null, remoteUrl: url, linkedAt: new Date().toISOString() };
    await this.#save({ repositories: [...(await this.list()), stub] });
    return stub;
  }

  /** Turns a stub into a linked repository, keeping its place and its groups. */
  async resolveStub(stubId, repositoryPath) {
    const repository = createEntry(repositoryPath);
    const existing = await this.get(repository.id);
    if (existing) {
      await this.remove(stubId);
      return existing;
    }
    const repositories = await this.list();
    const stub = repositories.find((entry) => entry.id === stubId);
    const resolved = keepChoices(stub, repository);
    await this.#save({
      repositories: repositories.map((entry) => (entry.id === stubId ? resolved : entry)),
    });
    return resolved;
  }

  async remove(id) {
    await this.list();
    await this.#save(({ repositories, stashGroups }) => ({
      repositories: repositories.filter((repository) => repository.id !== id),
      stashGroups: stashGroups
        .map((stashGroup) => ({
          ...stashGroup,
          entries: stashGroup.entries.filter(({ repositoryId: entryId }) => entryId !== id),
        }))
        .filter(({ entries }) => entries.length > 0),
    }));
  }

  async listGroups() {
    await this.list();
    return [...this.#data.groups];
  }

  async getGroup(id) {
    return (await this.listGroups()).find((group) => group.id === id) ?? null;
  }

  /** Adds a group. A name already in use returns that group. */
  async addGroup(name) {
    const groups = await this.listGroups();
    const existing = findGroupByName(groups, name);
    if (existing) return existing;

    const group = createGroup(name);
    await this.#save({ groups: [...groups, group] });
    return group;
  }

  async renameGroup(id, name) {
    const groups = await this.listGroups();
    const renamed = groups.map((group) => (group.id === id ? { ...group, name } : group));
    await this.#save({ groups: renamed });
    return renamed.find((group) => group.id === id);
  }

  /** Labels a group with a color, or clears the label when `color` is null. */
  async setGroupColor(id, color) {
    const groups = await this.listGroups();
    const updated = groups.map((group) => {
      if (group.id !== id) return group;
      const uncolored = { ...group };
      delete uncolored.color;
      return color ? { ...uncolored, color } : uncolored;
    });
    await this.#save({ groups: updated });
    return updated.find((group) => group.id === id);
  }

  /** Sets the branch a group opens on as a mono repo. Having one is what marks it opened. */
  async setMonoBranch(id, monoBranch) {
    const groups = await this.listGroups();
    await this.#save({
      groups: groups.map((group) => (group.id === id ? { ...group, monoBranch } : group)),
    });
  }

  /**
   * Puts the groups in the order of `ids`. Any group left out keeps its place after
   * those named, so a group created meanwhile is never lost.
   */
  async reorderGroups(ids) {
    const groups = await this.listGroups();
    const byId = new Map(groups.map((group) => [group.id, group]));
    const named = [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
    const reordered = [...named, ...groups.filter((group) => !named.includes(group))];
    await this.#save({ groups: reordered });
    return reordered;
  }

  /** Removes a group. Its repositories stay linked and just leave that group. */
  async removeGroup(id) {
    await this.list();
    await this.#save(({ repositories, groups, stashGroups }) => ({
      repositories: repositories.map((repository) => {
        const groupIds = groupIdsOf(repository);
        if (!groupIds.includes(id)) return repository;
        return withGroups(repository, groupIds.filter((groupId) => groupId !== id));
      }),
      groups: groups.filter((group) => group.id !== id),
      stashGroups: stashGroups.filter(({ groupId }) => groupId !== id),
    }));
  }

  /** The stash groups of one group of repositories, or all of them without `groupId`. */
  async listStashGroups(groupId) {
    await this.list();
    return this.#data.stashGroups.filter(
      (stashGroup) => groupId === undefined || stashGroup.groupId === groupId,
    );
  }

  async getStashGroup(id) {
    return (await this.listStashGroups()).find((stashGroup) => stashGroup.id === id) ?? null;
  }

  /** Ties stashes together. `entries` is a list of `{ repositoryId, hash }`. */
  async addStashGroup({ groupId, message = null, branch = null, entries }) {
    const stashGroup = {
      id: createStashGroupId(),
      groupId,
      message,
      branch,
      createdAt: new Date().toISOString(),
      entries,
    };
    await this.list();
    await this.#save(({ stashGroups }) => ({ stashGroups: [...stashGroups, stashGroup] }));
    return stashGroup;
  }

  /** Replaces a stash group's entries. One left with none is removed. */
  async updateStashGroup(id, entries) {
    if (entries.length === 0) {
      await this.removeStashGroup(id);
      return;
    }
    await this.list();
    await this.#save(({ stashGroups }) => ({
      stashGroups: stashGroups.map((stashGroup) =>
        stashGroup.id === id ? { ...stashGroup, entries } : stashGroup,
      ),
    }));
  }

  /** Forgets a stash group. The git stashes in it are left as they are. */
  async removeStashGroup(id) {
    await this.list();
    await this.#save(({ stashGroups }) => ({
      stashGroups: stashGroups.filter((stashGroup) => stashGroup.id !== id),
    }));
  }

  /** Puts a repository in exactly these groups. An empty list leaves it ungrouped. */
  async setGroups(id, groupIds) {
    await this.#update(id, (repository) => withGroups(repository, groupIds));
  }

  /**
   * Puts each repository in exactly the groups given for it, in one write.
   * `changes` maps repository ids to lists of group ids.
   */
  async setGroupsOfMany(changes) {
    const repositories = await this.list();
    await this.#save({
      repositories: repositories.map((repository) =>
        Object.hasOwn(changes, repository.id)
          ? withGroups(repository, changes[repository.id])
          : repository,
      ),
    });
  }

  async #update(id, change) {
    const repositories = await this.list();
    await this.#save({
      repositories: repositories.map((repository) =>
        repository.id === id ? change(repository) : repository,
      ),
    });
  }

  async #load() {
    try {
      const {
        repositories,
        groups = [],
        stashGroups = [],
      } = JSON.parse(await fs.readFile(this.#filePath, 'utf8'));
      return { repositories: repositories.map(normalize), groups, stashGroups };
    } catch (error) {
      if (error.code === 'ENOENT') return { repositories: [], groups: [], stashGroups: [] };
      throw error;
    }
  }

  /**
   * Writes the given parts of the data, keeping the rest as it is. `changes` can be a
   * function of the data, for a change that builds on what is there. Writes take turns, as
   * merely listing a mono repo's stashes can tidy its stash groups while something else
   * is being saved.
   */
  #save(changes) {
    const saving = this.#lastSave.then(() => this.#write(changes));
    this.#lastSave = saving.catch(() => {});
    return saving;
  }

  async #write(changes) {
    this.#data ??= await this.#load();
    const changed = typeof changes === 'function' ? changes(this.#data) : changes;
    const data = { ...this.#data, ...changed };
    await fs.mkdir(path.dirname(this.#filePath), { recursive: true });
    // Write then rename, so a crash can never leave a half-written file.
    const temporaryPath = `${this.#filePath}.tmp`;
    await fs.writeFile(temporaryPath, JSON.stringify(data, null, 2));
    await fs.rename(temporaryPath, this.#filePath);
    this.#data = data;
  }
}

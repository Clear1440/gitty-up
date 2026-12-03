import { http } from './client.js';

export const repositoriesApi = {
  list: () => http.get('/repositories'),
  get: (repositoryId, options) => http.get(`/repositories/${repositoryId}`, undefined, options),
  link: (path) => http.post('/repositories', { path }),
  linkMany: ({ paths, groupName }) => http.post('/repositories/bulk', { paths, groupName }),
  fetchAll: () => http.post('/repositories/fetch'),
  unlink: (repositoryId) => http.delete(`/repositories/${repositoryId}`),
  addStub: (url) => http.post('/repositories/stubs', { url }),
  clone: (repositoryId, parentPath) =>
    http.post(`/repositories/${repositoryId}/clone`, { parentPath }),
  revealFolder: (repositoryId) => http.post(`/repositories/${repositoryId}/reveal`),
  locate: (repositoryId, path) => http.post(`/repositories/${repositoryId}/locate`, { path }),
  setGroups: (repositoryId, groupIds) =>
    http.put(`/repositories/${repositoryId}/groups`, { groupIds }),
  /** `changes` is a list of `{ repositoryId, groupIds }`, saved together. */
  setGroupsOfMany: (changes) => http.put('/repositories/groups/membership', { changes }),
  listGroups: () => http.get('/repositories/groups'),
  reorderGroups: (ids) => http.put('/repositories/groups/order', { ids }),
  createGroup: (name) => http.post('/repositories/groups', { name }),
  renameGroup: (groupId, name) => http.patch(`/repositories/groups/${groupId}`, { name }),
  setGroupColor: (groupId, color) =>
    http.put(`/repositories/groups/${groupId}/color`, { color }),
  deleteGroup: (groupId) => http.delete(`/repositories/groups/${groupId}`),
  openMono: (groupId, branch) => http.post(`/repositories/groups/${groupId}/mono`, { branch }),
};

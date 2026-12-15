import path from 'node:path';
import { GitRefHelper } from '../git/GitRefHelper.js';
import { runGit } from '../git/runGit.js';
import { TextHelper } from '../utils/TextHelper.js';

/**
 * A branch name as it is, and in forms that are safe where one can't go as it is: a
 * folder, a Docker tag, a subdomain or a database name. All are empty for no branch.
 */
export function branchEnv(branch) {
  const hyphens = TextHelper.joinWords(branch, '-');
  const underscores = TextHelper.joinWords(branch, '_');
  return {
    GITTY_BRANCH_NAME: branch,
    GITTY_BRANCH_NAME_HYPHENS: hyphens,
    GITTY_BRANCH_NAME_HYPHENS_LOWER: hyphens.toLowerCase(),
    GITTY_BRANCH_NAME_UNDERSCORES: underscores,
    GITTY_BRANCH_NAME_UNDERSCORES_LOWER: underscores.toLowerCase(),
  };
}

/**
 * What a script is told about the repository it runs in, as environment variables. One
 * that has no value, such as the branch when HEAD is detached, is empty rather than left
 * out. Git failing leaves them empty too, as the script may not need them.
 */
export async function repositoryEnv(repoPath) {
  const read = (...args) =>
    runGit(repoPath, args).then(
      (output) => output.trim(),
      () => '',
    );
  const [headRef, hash, shortHash] = await Promise.all([
    // Not --short, which gives "heads/x" when a tag is also named x.
    read('symbolic-ref', '--quiet', 'HEAD'),
    read('rev-parse', '--verify', '--quiet', 'HEAD'),
    read('rev-parse', '--verify', '--quiet', '--short', 'HEAD'),
  ]);
  return {
    GITTY_REPO_PATH: repoPath,
    GITTY_REPO_NAME: path.basename(repoPath),
    ...branchEnv(GitRefHelper.fromLocalRef(headRef)),
    GITTY_COMMIT_HASH: hash,
    GITTY_COMMIT_SHORT_HASH: shortHash,
  };
}

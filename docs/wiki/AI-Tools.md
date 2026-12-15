Gitty Up can serve an [MCP](https://modelcontextprotocol.io) server, so AI tools can work with the
repositories you have linked. It is off until you turn it on, and read-only until you allow more.

- [Set it up](#set-it-up)
- [Choose what AI tools can do](#choose-what-ai-tools-can-do)
- [The token](#the-token)
- [Read-only tools](#read-only-tools)
- [Full access tools](#full-access-tools)
- [Activity and undo](#activity-and-undo)

## Set it up

1. Turn on **Settings › AI tools › MCP server**.
2. Pick your app from the list to see its config: Claude Code, Claude Desktop, opencode, Cursor,
   VS Code, Windsurf, Codex or Gemini CLI.
3. Copy the config to the place it names, then restart or reconnect the app.

The server speaks Streamable HTTP at `http://127.0.0.1:4317/mcp`. The settings show the real port.

> The config holds your token, so it is a secret. Keep it out of files you share or commit, such as a
> project's `.mcp.json`, `.cursor/mcp.json` or `.vscode/mcp.json`. The settings point each app at its
> config for every project, which stays in your home folder.

## Choose what AI tools can do

- **Access** is **Read-only tools** by default, which offers only the tools that read. **Full
  access** adds git commands.
- **Repositories** limits which linked repositories AI tools can see and use: all of them (`*`, the
  default), or chosen groups and repositories. A group covers whatever is in it at the time, so
  repositories added to it later are included. Any other repository is left out of
  `list_repositories` and refused by every tool.

Both are read for every request, so a change applies at once, though an AI tool may need reconnecting
to see the new list of tools.

## The token

AI tools must send a token with every request, as `Authorization: Bearer <token>`. It is made the
first time the server is turned on, and each config the settings show already has it. Turning the
server off keeps the token, so AI tools set up before still connect when it is back on.

**Regenerate token** makes a new one, and every AI tool then needs its config copied again. Do this if
the token leaks.

**Require a token** is on by default. Unticking it, after a warning, lets any program on this machine
connect without one, and the configs leave the header out. The token is kept, so ticking it again
turns away anything without it once more.

If a request is refused, the answer says why:

| Answer | Meaning                                                           |
| ------ | ----------------------------------------------------------------- |
| 403    | The server is off, or the request isn't from this machine         |
| 401    | The token is missing or wrong. Copy the config again              |

## Read-only tools

Every tool takes a repository by the id, name or folder that `list_repositories` gives.

| Tool                   | What it reads                                                       |
| ---------------------- | ------------------------------------------------------------------- |
| `list_repositories`    | Linked repositories, with branch, ahead/behind, changes, last commit |
| `get_status`           | Staged, unstaged, untracked and conflicted files, and any operation |
| `list_branches`        | Local and remote branches, with upstreams and tracking              |
| `get_log`              | History with parents, by ref or every branch, filtered by path, message or author |
| `get_commit`           | One commit's message and the files it changed                       |
| `get_commit_diff`      | A commit's patch, whole or for one path                             |
| `get_uncommitted_diff` | The staged and unstaged changes                                     |
| `compare_refs`         | What a branch has that its base does not, as a pull request shows it |
| `list_files`           | The files tracked at a ref                                          |
| `read_file`            | A file as committed at a ref, whole or a range of lines             |
| `read_working_file`    | A file as it is on disk, untracked too, but never one git ignores    |
| `search_code`          | Text or a regex in a commit's files or on disk, with file and line   |
| `blame`                | Who last changed each line, at a ref or on disk                      |
| `find_merge`           | The merge, branch and pull request that brought a commit onto a branch |
| `search_log_across`    | Commits by message, author or date in every repository, or one group |
| `find_branch_across`   | Which repositories have a branch, and where each stands             |
| `preview_merge`        | What a merge would bring in, and which files would conflict          |
| `get_conflicts`        | Each conflict of the merge or rebase in progress, or one file's versions |
| `list_scripts`         | The scripts in the repository's `.gitty` file                       |
| `fetch`                | Fetches every remote. It only moves remote branches                 |
| `get_reflog`           | Where HEAD or a branch has pointed, marking commits on no branch     |
| `list_pull_requests`   | Open pull requests on GitHub, GitLab or Bitbucket, with status      |
| `list_tags`, `list_stashes`, `list_worktrees` | Just that                                    |

Worth knowing:

- **Large diffs:** `get_commit_diff` and `get_uncommitted_diff` take `files_only`, which lists the
  files changed with lines added and deleted instead of the patch, so a large change can be read a
  file at a time. Those two and `compare_refs` also take `ignore_whitespace`.
- **How fresh it is:** `list_repositories` and `get_status` give `fetchedAt`, when the repository last
  fetched, as ahead and behind are only as fresh as that.
- **`fetch`** is the one tool offered read-only that changes anything. It moves remote branches only,
  never a local branch, the index or a file, and is logged as a write.
- **`read_working_file`** refuses files git ignores, which keeps `.env` files and build output away
  from AI tools, and anything that leads outside the repository through `..` or a symlink.
- **`get_reflog`** is how an AI tool finds lost work. An entry with `reachable: false` is a commit no
  branch, remote branch or tag holds. With full access, `create_branch` with that hash as its
  `start_point` brings it back without changing anything else.
- **`list_pull_requests`** asks the hosting service, so it is the one read tool marked as reaching
  outside this machine.

## Full access tools

| For                  | Tools                                                                                  |
| -------------------- | -------------------------------------------------------------------------------------- |
| Remotes              | `pull`, `push`                                                                         |
| Branches             | `checkout`, `checkout_commit`, `create_branch`, `rename_branch`, `delete_branch`       |
| Changes and commits  | `stage`, `unstage`, `discard`, `commit`, `cherry_pick`, `revert`, `reset`              |
| Merging              | `merge`, `rebase`, `resolve_conflict`, `continue_operation`, `abort_operation`         |
| Tags                 | `create_tag`, `delete_tag`, `push_tag`                                                 |
| Stashes              | `stash_save`, `stash_apply`, `stash_pop`, `stash_drop`                                 |
| Worktrees            | `add_worktree`, `remove_worktree`                                                      |
| Pull requests        | `create_pull_request`                                                                  |
| Scripts              | `run_script`                                                                           |

They make the same checks as the app's own buttons, and each answers with where the repository stands
afterwards. Those that can lose work are marked destructive, so AI tools that honor the hint ask
first.

- **`push` and `push_tag`** never force. Force pushing is left to you, in the app.
- **`delete_tag`** deletes the local tag only, never one on a remote.
- **`create_pull_request`** never pushes. It opens a pull request for a branch already on its remote,
  as a draft unless told otherwise, or gives back the host's page for you to finish it on when it
  can't be made from here.
- **`run_script`** runs a [`.gitty` script](Scripts.md) and waits for it, up to its 10-minute limit. It
  can do whatever the script does, so it is marked destructive.

## Activity and undo

**Settings › AI tools › Activity** lists every call: when, the tool, the repository, whether it worked
and how long it took, and its arguments, with long text cut short and nothing that could be a file's
contents or a diff. Changes are shown unless **Everything** is picked. For a write tool, the log also
records where `HEAD` and the checked out branch stood before and after. A request refused for its token
never shows.

The last 500 calls that change a repository are kept in `ai-activity.json` in `~/.gitty-up` (or
`GITTY_UP_DATA_DIR`). The last 200 that only read are kept until the server stops.

Some changes can be undone from the log, after asking. Each undo first checks the repository is still
as the call left it, and refuses, changing nothing, if not:

| Tool | Undo |
| ---- | ---- |
| `commit`, `reset` (soft) | Moves the branch back with `git reset --soft`, so what was committed comes back staged |
| `merge`, `rebase`, `pull`, `cherry_pick`, `revert`, `reset` (hard) | Moves the branch back with `git reset --keep`, which keeps uncommitted changes, or refuses if they are in the way |
| `checkout`, `checkout_commit` | Checks the branch from before back out |
| `create_branch` | Deletes the branch, checking out the previous one first if needed |
| `create_tag` | Deletes the tag here. Remotes are never touched |
| `stash_save` | Pops the stash, if it is still the latest |

A branch must still be checked out and at the commit the call left it on, a new branch or tag must
still point where it was made, and nothing can be mid-merge or mid-rebase. Anything else, such as
`push`, `discard`, `delete_branch` or `stash_drop`, has no undo. Undo is your own action, so it is not
limited to the repositories AI tools may use, and AI tools cannot reach it.

[Development](Development.md#ai-tools) covers how the server is built.

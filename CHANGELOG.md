# Changelog

What changed in each release of Gitty Up. The app shows this file under Settings › About, and
after an update. Add to **Unreleased** as you go: `npm run release` turns it into the new
version's section.

## Unreleased

## 0.5.1 - 2026-12-17

### Changed

- **The map of changes beside a diff shows only in Full view**, where it helps to find them, and its
  marks are fainter.

## 0.5.0 - 2026-12-16

### Added

- **Hotswap a worktree into the main folder**, to run and try its code with the dependencies and
  settings you already have there. Double-click a worktree, or its branch, to preview it. Your own
  branch and uncommitted changes are parked, staged or not, and **Swap back** returns them exactly
  as they were. **Refresh** brings in what the worktree has changed since.
- **Take over its branch here**, in the same menus, checks the branch out in the main folder as
  well, to commit and push from there. Swapping back returns it to its worktree.
- **Edits made during a hotswap are never dropped unasked.** Swapping back offers to carry them over
  to the worktree or discard them.
- **Choose whose `.env` to run with.** When a worktree's `.env` files differ from yours, a hotswap
  asks whether to keep yours or use the worktree's. Yours always come back when you swap back, and
  never end up in a commit on a branch that tracks them.
- **Stash across a mono repo.** Stashing sets aside the changes in every repository that has some, as
  one stash you can look through, apply, pop or delete together, or one repository at a time. A pop
  that conflicts anywhere keeps the whole stash, and restoring onto another branch asks first.
  Stashes in only one repository stay in that repository's own tab.

### Changed

- **Clicking a worktree shows its branch in the history**, as clicking a branch does. It used to open
  the worktree in a tab, which is now in its menu. From a worktree's own tab, double-clicking another
  still opens it.

### Fixed

- **Stage, unstage or discard files as fast as you can click.** Each file moves as soon as you
  click, and the buttons on the others stay ready instead of greying out until git is done.

## 0.4.4 - 2026-12-15

### Added

- **See images instead of "Binary files differ".** PNG, JPEG, GIF, WebP, AVIF, BMP and ICO files
  show as pictures, the old version beside the new one with the size of each, in uncommitted
  changes, commits and stashes. Click one to enlarge it.
- **A map of the changes beside every diff.** Marks next to the scrollbar show where in the file
  something was deleted or added, which helps most in **Full** view. Click one to go there, or step
  through the changes with the arrows above and below.
- **A message once every conflict is resolved**, saying what is left to do, such as committing
  the merge.
- **Scripts know the branch they run on.** `GITTY_BRANCH_NAME` is in their environment, along with
  forms that use hyphens or underscores for everything but letters and digits, in lowercase too,
  for naming things like folders and Docker tags. The commit and the repository's name are there
  as well.
- **Run a script without opening the console.** Give it `"terminal": false` in `.gitty`, and a
  notification says how it ended instead.

### Changed

- **Fetch & Prune lists the branches it kept** in a dialog, one per line beside those it deleted,
  instead of running them together in a message.
- **Go to any date, however old the repository.** Going to a date used to stop after 5,000
  commits. It now goes straight there and loads only the commits around it, with newer and
  older ones loading as you scroll either way. **Newest commits** takes you back to the top.
  Picking a branch or tag in the sidebar finds it the same way, where it used to give up after
  2,000 commits.
- **Long histories stay quick.** Only the commits near the view are drawn, however many are
  loaded.
- **The full file opens at its first change** in the uncommitted changes, rather than at the top
  of the file. In any diff too long to show whole, the part shown is now the one with the first
  change in it.
- **Creating a tag is easier to find.** The **+** on the sidebar's Tags heading, and **Create
  tag…** in the menu beside **Branch** in the toolbar, tag the checked out commit. As before,
  right-click any other commit in the history to tag it, tick the box in the dialog to push the
  tag straight away, or push it later from the tag's own menu.
- **The commit box starts with the merge's own message** during a merge or cherry-pick, ready to
  commit or edit. *Finish merge* uses your edits too. A draft you had already written is kept for
  the commit after.

### Fixed

- **Changed words are highlighted evenly in a diff.** A line that was mostly rewritten had no words
  highlighted, so it looked fainter than lines around it with smaller edits. A line added among
  edited ones also threw off the highlights below it, as lines were compared purely by position.
- **Typing a commit message no longer lags** beside a large diff or a long history. Each key
  pressed had every line of the diff, and every commit loaded, laid out again.
- Finishing a merge, cherry-pick or revert no longer leaves git's `# Conflicts:` list of files in
  the commit message.

## 0.4.3 - 2026-12-03

### Added

- **Switch the git profile of many repositories at once.** Select repositories on the
  Repositories page with ctrl or shift clicks, right-click, and pick a profile under **Git
  profile**. The one they share is ticked.
- **Preview a color scheme before picking it.** Settings › Appearance shows a small window of a
  repository, its branch list and history tree included. Hover a scheme in the list, or move to it
  with the arrow keys, and the window shows it in that scheme's colors.
- **zsh for `.gitty` scripts.** `"shell": "zsh"` runs a command after loading your `.zshrc`, so
  its aliases and functions work as in a terminal, and `.zsh` files run with zsh. Scripts also
  find your login shell's setup when the app was started without `SHELL` set.
- **Go to a date in the history.** Ctrl+F (Cmd+F) now has a date and time picker beside the
  search box. Pick a moment and the history opens the last commit made by then, loading older
  commits as far back as it needs to.
- **Open a commit on GitHub**, GitLab or Bitbucket, from its right-click menu or the button in
  its details. Until a commit is pushed the button stays greyed out and says so.
- **Copy a file's name.** Changed files have *Copy file name* in their right-click menu, beside
  *Copy path*, in the uncommitted changes and in a commit's files.
- **Right-click a line of a diff** to stage, unstage or discard just that line, pick it out
  for later, or copy it. On a line that is already picked, the menu acts on every picked line.

### Changed

- **Discarding changes no longer asks first.** A file's discard button, its menu's *Discard
  changes* and discarding lines in a diff act at once, and the message after it has an
  **Undo** button. Ctrl+Z (Cmd+Z) brings them back too. *Discard all changes…* still asks.
- **Older commits load as you scroll** down the history, instead of with a *Load more* button.
- **The sidebar remembers which sections you closed.** Close Tags or Stashes once and they
  stay closed, in every repository and after a restart. Tags now sit below Stashes, above
  Worktrees.
- **Reflog and the git profile share one menu.** The button at the right of the toolbar, with
  the profile's icon, holds both, which leaves the toolbar room for the actions used most.

### Fixed

- **Pull requests show for those signed in with the GitHub CLI.** Whoever clones over SSH has
  no https credential stored for git to give, so private repositories showed no pull requests.
  Gitty Up now also asks `gh auth token`, after `GH_TOKEN` and git's own credentials.
- **Double-clicking a remote branch of the checked out branch's name pulls it**, even when the
  branch tracks another one. A `topic` made from `origin/main` tracks `main`, so double-clicking
  `origin/topic` used to do nothing. It now pulls `origin/topic` into `topic`, as does its menu's
  *Pull into topic*, and the branch keeps tracking what it did.

## 0.4.2 - 2026-12-01

### Added

- **A setup for `.gitty` scripts.** `setup` runs before every script, so it can activate a
  virtual environment, pick a node version or set variables, and the script runs with whatever
  it left. A script can opt out with `"setup": false`.
- **Close other tabs.** Right-click a tab to close it or every tab but it. On the
  Repositories tab, it closes them all.
- **Dates or "how long ago", your pick.** Click the Time heading in the history to show
  each commit's date and time instead, everywhere in the app. Click it again to go back.
- **Double-click the remote branch you track to pull.** With `main` checked out, double-clicking
  `origin/main` pulls it in. Its menu has *Pull into main* too.

### Changed

- **Worktrees get a group of their own.** A worktree in no group now shows under
  **Worktrees** on the Repositories page, not Ungrouped. The section goes away with the last
  of them.
- **Every repository in a mono repo gets its own color.** The colors share the whole rainbow
  out evenly, so they no longer come round again past eight repositories.
- **Main lines keep their names.** `main`, `master`, `prod`, `production` and the branch
  tracking the remote's default branch can no longer be renamed.

## 0.4.1 - 2026-11-21

### Added

- **More for AI tools to work with.** The MCP server gains tools for what agents ask most:
  - `search_code` finds text or a regex in a commit's files or on disk, with file and line.
  - `blame` says who last changed each line, and `find_merge` which merge, branch and pull
    request brought a commit in, with a link on GitHub, GitLab and Bitbucket.
  - `search_log_across` and `find_branch_across` search the history or branches of every
    repository, or one group, at once. `list_repositories` can be narrowed to a group, or to
    those with changes, commits to push or pull, or a branch checked out.
  - `read_working_file` reads a file as it is on disk, untracked ones too, but never one git
    ignores, such as `.env`. It and `read_file` can read a range of lines.
  - `get_log` takes `follow`, to go on back through a file's renames, and `since`. The diff
    tools take `files_only`, to list the files changed before reading each one.
  - `preview_merge` says what a merge would bring in and which files would conflict, without
    merging. `get_conflicts` shows each conflict of a merge or rebase in progress, and
    `list_scripts` the scripts in `.gitty`.
  - `list_repositories` and `get_status` say when each repository last fetched, and **`fetch`
    is now offered read-only too**, as it only updates remote branches.
  - With full access, `resolve_conflict` settles a conflicted file, and `run_script` runs a
    `.gitty` script and gives back its output.

- **Create, push and delete tags.** **Create tag…** is in a commit's menu in the history. A
  message makes the tag annotated, and a checkbox pushes it to the remote straight away. Tags
  have their own section in the sidebar, and a right-click menu there and on a tag's label in
  the history: check it out, push it, copy its name or delete it. Deleting asks first, and
  offers to delete it from the remote too when the remote has it. Clicking a tag in the sidebar
  scrolls to its commit. Creating a tag can be undone with Ctrl+Z (Cmd+Z). Mono repo tabs leave
  tags to each repository.
- **Tags for AI tools.** With full access, `delete_tag` deletes a local tag and `push_tag`
  pushes one, never forcing. `create_tag` now makes the same checks as the app's own dialog.
- **Lost work, pull requests and whitespace for AI tools.** `get_reflog` lists where HEAD has
  been and marks the commits no branch holds any more, so an AI tool can find work lost to a
  reset or rebase and, with full access, bring it back with `create_branch`.
  `list_pull_requests` reads the open pull requests with their reviews and checks, and with
  full access `create_pull_request` opens one, as a draft, for a branch that is already pushed.
  The diff tools take `ignore_whitespace`.
- **Ignore whitespace.** The new button beside **Inline** and **Split** hides changes to
  spaces and tabs in every diff, as `git diff -w` does, and is remembered next time. A file
  whose only changes are whitespace says so. While it is on, single lines and hunks can't be
  staged, unstaged or discarded, as the lines shown no longer match the file. Whole files
  still can.
- **See what AI tools did, and undo it.** **Settings › AI tools › Activity** lists every call
  AI tools make through the MCP server: when, which tool, which repository, and whether it
  worked, with the details a click away. It shows the changes they made unless you pick
  **Everything**. Commits, merges, rebases, resets, pulls, checkouts, new branches, tags and
  stashes can be undone from there, once Gitty Up has checked nothing has moved since. It says
  exactly what undoing will do and asks first, and never touches a remote. The last 500 changes
  are kept between launches; **Clear the log** empties it.
- **Recover lost work from the reflog.** The new **Reflog** button lists where HEAD has been,
  newest first. Commits left behind by a reset, a rebase, an amend or a deleted branch are
  marked **Not on any branch**, and a switch shows only those. Open one to see its files, then
  make a **New branch from here**, check it out, cherry-pick it or reset to it. Ctrl+Z only
  takes back the latest change made in the app, but the reflog goes back much further.

- **Create a pull request.** A branch's menu, in the sidebar or on its label in the history,
  has **Create pull request…**. Pick the branch it goes into, and change the title and
  description filled in from its commits, or make it a draft. A branch that isn't pushed, or
  is ahead of its remote, says so and offers to push first. On GitHub with a token it is
  created from the app, with a link to it. Otherwise the host's page opens in the browser,
  filled in.
- **Open pull request** in a branch's menu, for a branch that has one.
- **GitLab and Bitbucket.** Open merge requests on gitlab.com and pull requests on
  bitbucket.org show on branch labels too, and **Create merge request…** opens the host's
  page for one. Tokens come from `GITLAB_TOKEN` or `BITBUCKET_TOKEN`, or what git pushes with.

### Changed

- **AI tools need a token.** The MCP server now turns away any request without the token
  shown under **Settings › AI tools**, so other programs on this computer can no longer
  connect. **AI tools you have already set up stop connecting until you copy their config
  again** from **Settings › AI tools**: every snippet now holds the token. It is a secret, so
  the settings point each app at its config for every project, not a project's own file that
  may be shared. **Regenerate token** makes a new one, after asking, and every AI tool then
  needs its config again. To keep old configs working, untick **Require a token**: after a
  warning, any program on this computer can connect without one, as before.
- **Reviews and checks on pull request labels.** On GitHub, a branch's pull request label
  marks failing checks, changes requested, checks still running, or all clear, and its
  tooltip says which. This needs a token (`GH_TOKEN`, `GITHUB_TOKEN` or what git pushes
  with). Lists are kept for a minute, so switching tabs doesn't ask GitHub again.

### Fixed

- Locking, unlocking and removing a worktree finds it when its folder is given through a
  symlink, such as /var on macOS, which git names by the folder it points to.

## 0.4.0 - 2026-11-20

### Added

- **Discard lines and hunks.** Point at a changed line in the diff for buttons that stage
  (or unstage) and discard just that line. Unstaged hunks have **Discard hunk** beside
  **Stage hunk**, and lines picked with shift or ctrl can be discarded together. Discarding
  asks first, as it can't be undone.
- **Rename a branch on its remote too.** The rename dialog can also rename the branch it
  tracks, such as origin/topic, and keep tracking it under the new name.
- **Arrow keys.** Up and Down step through the files of a commit, a stash or the
  uncommitted changes, and through the commit history.
- **Let AI tools work with your repositories.** Turn on **Settings › AI tools › MCP server** and
  Gitty Up serves an MCP server that Claude Code, Claude Desktop, opencode, Cursor, VS Code,
  Windsurf, Codex and Gemini CLI can connect to. It is off until turned on, and read-only until
  you choose **Full access**: read-only lets them list your linked repositories and read their
  status, branches, history, commits, diffs, tags, stashes, worktrees and committed files. Full
  access adds git commands such as commit, branch, merge, rebase, stash, reset and push, after a
  warning. Force pushing is never offered. **Repositories** limits them to chosen groups or
  repositories, or allows all (`*`, the default). The settings show the config to paste into
  each app: pick it from the list to see its snippet.

### Changed

- A branch checked out in another worktree shows a tree in the branch list and on its
  label in the history, and the worktree list uses the same tree.
- Ctrl+W (Cmd+W on a Mac) closes the open tab instead of the app.
- Middle-clicking a tab closes it when the button is let go, as in a browser, and only if
  it was pressed on that tab.
- The desktop app runs on Electron 44 instead of 45, whose windows resized and snapped
  badly on macOS.

### Fixed

- Closing a tab with the middle button no longer leaves another tab outlined.
- Staging or unstaging a line keeps the same file on screen, rather than jumping to its
  other copy when the file ends up both staged and unstaged.

## 0.3.1 - 2026-11-18

### Added

- **Drag several repositories at once.** Ctrl-click or shift-click repositories on the home
  page, then drag any one of them to move them all into a group. Hold Ctrl (Option on a Mac)
  to copy instead. The drag shows how many repositories it carries.

### Fixed

- A group's repository count now lines up with the group's name.
- Outside the desktop app, the page no longer asks the server about updates twice a second.
- Opening a repository's tab no longer loads everything in it twice. The quiet fetch from the
  remotes on opening it only reloads the tab when it brings in something new.

### Changed

- **Easier to tell characters apart.** Text uses the complete Inter font with its
  disambiguation set: a tail on l, serifs on I, a flagged 1 and a slashed zero, so branch
  names, hashes and versions such as `illegal-Il1` or `1.10.0` read without guessing.
- Lines divide the local branches, remote branches, stashes and worktrees in the sidebar.
- **Counts beside the branch.** On the home page, a repository's changed files and commits to
  push and pull now follow its branch name directly, centered on it, instead of sitting in
  columns sized to the longest branch in the list.

## 0.3.0 - 2026-11-17

### Added

- **Rename a branch.** Right-click a local branch and choose **Rename…**. Its commits and
  upstream stay with it. In a mono repo, **Rename in every repository…** renames it in each
  repository of the group that has it, so the names stay together, or in none if any can't.
- **Stacked branch labels.** A commit with several branches shows them as a stack in the tree,
  the selected or checked out branch in front and readable in full. Hover to drop the rest
  down, and click one to select it.

### Changed

- The repository list shows uncommitted changes right beside the branch, with the counts after
  the widest branch name so they still line up.
- Toasts show at the top right, clear of the toolbar and branches.
- Stash, save as patch and discard in Uncommitted changes, and Open as mono repo, are icon
  buttons named by their tooltips.
- The branch list makes the checked out branch bold, sets back branches whose upstream is
  gone, and says on hover what each branch tracks.

## 0.2.5 - 2026-11-17

Nothing in the app changed. Releases are now prepared as a pull request, which the Release
workflow tags and builds once it merges.

## 0.2.4 - 2026-11-17

### Added

- **Revert a commit.** Right-click a commit in the history and choose **Revert commit…**. Keep
  the commit message to commit straight away as `Revert "…"`, or untick it to stage the undoing
  changes and commit them with a message of your own.
- The branch list can hide local branches whose upstream is gone, with the button beside the
  filter. The checked out branch always shows.
- **Updates from inside the app.** Gitty Up checks for a new release when it starts, and shows
  **Update available** beside the settings button when there is one. Click it to download and
  install the update; the app restarts into it. **Settings › About › Updates** checks on demand.
- **See a merge before you make it.** The merge dialogs show which branch goes into which, how
  many commits that brings in, and whether it fast-forwards. In a mono repo they do so for each
  repository, and name the ones the merge leaves alone.
- **Branches across part of a mono repo.** A branch that two or more of a group's repositories
  have is listed under **Across some repositories**. Choosing one lines the whole group up on
  it: those with the branch switch to it, and the rest go to their main or master branch. The
  dialog shows where each repository goes, and nothing switches if any of them has staged
  changes, conflicts or something under way, or if one fails to switch.
- Repositories riding along on their main branch show beside the branch name, with the branch
  they are on, rather than as left out.

### Changed

- **Mono repos read as one repository, made of several.** Each repository keeps one color
  throughout the tab: on its commits, its folder in the file lists, and the member dots by the
  branch name. The members list says where each one's branch stands, and opens any of them in a
  tab of its own.
- Merge messages name both branches, and in a mono repo the repositories they were merged in.
- Opening a group as a mono repo picks **main**, or else **master**, when some of its repositories
  are on it. The merge dialog offers the same branch to merge in.

- **Clearer dialogs.** Fields in the branch, merge, stash, publish and worktree dialogs have
  labels that stay on show, and each dialog says in a sentence what its button will do.
- The commit box always says which files a commit takes, and why Commit is greyed out.
- Hovering a toolbar button says what its count means, and why it can't be used right now.
- Linking a repository names its two choices **Folder on this machine** and **Git URL**, and
  shows the folder that will be linked.
- Discarding a file's changes shows as a trash can.
- Tooltips show below their button, and go away as soon as the pointer leaves it, even onto
  the tooltip.
- The repository list keeps its counts and times in columns that line up from row to row.
- The Stash button no longer shows a count.

## 0.2.3 - 2026-11-12

### Added

- **Script parameters.** A script in `.gitty` can ask for values before it runs: text, a
  number, a checkbox or a choice. They reach the script as `{{name}}` placeholders, quoted for
  the shell, and as `GITTY_PARAM_<NAME>` environment variables. The form remembers your last
  answers.
- **Script console.** A script's output streams into a console at the bottom of the window as
  it runs, with Stop, Run again and Copy. Close it and the script carries on; reopen it from
  the scripts menu.
- **What's new.** This changelog, under Settings › About, and shown once after an update.
- Ctrl+Z undoes the latest change in the open repository.
- Merging works across every repository in a mono repo.
- The app version shows at the bottom of Settings.
- Middle-clicking anywhere on a tab closes it, not just on its name.

### Changed

- Scripts run with the environment a new terminal would have, so tools set up in your shell
  profile, or added to the PATH since the app started, are found.
- Stopping a script, or its 10-minute timeout, ends everything it started.
- Coming back to the app refreshes the open tab, and the screen refreshes in one go after
  merges, pushes and fetches.
- The Fetch button spins during background fetches.
- The window reopens where it was, sized to fit its screen.

### Fixed

- The window repaints after sleep and display changes.
- The HEAD pulse in the commit graph no longer animates forever.
- Resize handles no longer grab a pane on hover.
- A long command no longer makes the scripts menu scroll sideways.

## 0.2.2 - 2026-11-09

### Added

- Repository groups you can reorder and color, with repositories dragged between them or kept
  in several, and a condensed view of the list.
- Stash previews, stashes in the branch tree, and creating and applying patches.
- The changes view gains file menus, multi-select, finer diffs, click to stage, and amend.
- Git worktrees in the repository sidebar.
- Commit search, protected branches, undo while resolving conflicts, and a theme that follows
  the system.
- A Linux AppImage.

### Changed

- Pushing into an upstream that belongs to another branch asks first.
- Groups are colored, rather than individual repositories.

## 0.2.1 - 2026-11-07

### Added

- A Settings page, with several color schemes.
- Scripts from a `.gitty` file, as files or inline commands.

### Changed

- Mono repos no longer offer actions that are risky across many repositories.

### Fixed

- The notification icon no longer sits under the button.

## 0.2.0 - 2026-11-07

### Added

- Cherry-pick a commit, or check one out.
- Fetching when you switch tabs.
- A new logo.

### Changed

- Renamed from gity-up to Gitty Up.

## 0.1.0 - 2026-11-07

The first release.

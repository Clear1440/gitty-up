The first tab lists every repository you have linked, with its branch, its uncommitted changes and
how far it is ahead of or behind its remote.

![The Repositories page, with repositories in colored groups](images/repositories.png)

## Link a repository

**Link repository** adds one, in either of two ways:

- **Folder on this machine:** pick a folder that already holds a repository.
- **Git URL:** adds a repository you haven't cloned yet. Its row then offers **Clone
  repository**, or **Locate in file system** if you turn out to have it already.

Linking changes nothing in the repository. **Unlink**, in a row's menu, only takes it off the
list.

### Import a whole folder

**Bulk import** looks through a folder and lists every repository in it. Untick the ones you don't
want. **Import all sub-repositories of this folder into a group** also puts them in a group
together.

## Find and open one

- **Search repositories and branches** narrows the list by name or by the branch checked out.
- Click a repository to open it in a tab. Tabs stay open between launches.
- **Fetch all repositories** updates every row's ahead and behind counts in one go.
- The **Condensed** and **Detailed** buttons change how much each row shows.

Right-click a tab to close it, or every tab but it. On the Repositories tab, it closes them all.

## Groups

**New group** makes one, and dragging a repository onto it moves it there. Hold Ctrl (Option on a
Mac) while dragging to copy it instead, as a repository can be in several groups. A group's menu
renames it, colors it or deletes it, and its handle drags it into a new order.

Two sections look after themselves: **Ungrouped**, and **Worktrees** for
[worktrees](Stashes-Tags-and-Worktrees.md#worktrees) in no group.

A group can also open as one repository: see [Mono repos](Mono-Repos.md).

## Work with several at once

Ctrl-click (Cmd-click) or shift-click to select repositories, and press Esc to clear. Then:

- **Drag** any one of them to move them all into a group.
- **Right-click** to open them all in tabs, or to switch them all to another
  [git profile](Settings.md#git-profiles).

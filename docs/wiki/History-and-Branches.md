Opening a repository shows its history: every branch in one tree, newest first, with your
uncommitted changes at the top.

![The history of a repository, with the branch list on the left](images/history.png)

- **Along the top** is the action bar. A count on **Pull**, **Push** or **Commit** says how many
  commits or files are waiting, and hovering a button says what it will do or why it can't.
- **On the left** are the branches, stashes, tags and worktrees.
- **In the middle** is the tree. A laptop on a branch's label means the branch is here, a cloud
  that it is on the remote, and a tree that it is checked out in another worktree.

## Read a commit

Click a commit to see its message and the files it changed, and a file to see its diff. The Up and
Down keys step through the commits, and through the files of the one that is open.

Older commits load as you scroll down. Click the **Time** heading to switch between "3 days ago" and
the date and time.

## Search

Press Ctrl+F (Cmd+F). The search looks at messages, authors, emails, branch and tag names, and the
start of a commit's hash. Enter and Shift+Enter go to the next and previous match, and Esc closes
it.

The search covers the commits loaded so far. **Go to date**, beside it, goes as far back as it
needs to: pick a moment, and the history opens the last commit made by then.

## Do something with a commit

Right-click a commit, or double-click it to check it out.

| Action                  | What it does                                                             |
| ----------------------- | ------------------------------------------------------------------------ |
| Check out               | Switches to the branch that ends there, or else to the commit itself     |
| Cherry-pick             | Copies the commit onto your current branch                               |
| Revert commit…          | Undoes the commit with a new one, or just stages the undoing changes     |
| Reset to here           | **Soft** keeps the changes and **Hard** discards them, after asking      |
| Edit commit message…    | Rewords it. Only for the newest commit                                   |
| New branch from here…   | Starts a branch at the commit                                            |
| Create tag…             | See [Tags](Stashes-Tags-and-Worktrees.md#tags)                           |
| Save as patch…          | Saves it as a file that can be applied elsewhere                         |
| Open on GitHub          | Opens its page on GitHub, GitLab or Bitbucket, once it is pushed         |

## Branches

In the branch list:

- **Click** a branch to scroll the history to it.
- **Double-click** to check it out. Double-clicking the remote branch that your current branch
  tracks, or one with the same name, pulls it. One checked out in another worktree is
  [previewed here](Stashes-Tags-and-Worktrees.md#hotswap-a-worktree).
- **Right-click** for everything else. The labels in the history have the same menu.

The box above the list filters it. The buttons beside the box hide branches whose remote branch is
gone, and change the order.

**Branch** in the action bar makes a new one. **Rename…** can rename the branch on its remote too.
The main lines, `main`, `master`, `prod` and `production`, keep their names, and can't be deleted
from a remote.

## Fetch, pull and push

- **Fetch** downloads updates from every remote. Gitty Up also does this quietly when you open a
  repository. **Fetch & Prune**, in its menu, then offers to delete local branches that are gone
  from the remote. It lists any that git kept, such as those with unmerged commits.
- **Pull** merges in what the remote has. Its menu has **Pull with rebase** and **Pull
  fast-forward only**.
- **Push** sends your commits, and offers to publish a branch that has never been pushed.
  **Force push…** asks first, and stops if someone else has pushed since your last fetch.

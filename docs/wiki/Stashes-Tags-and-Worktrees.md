## Stashes

A stash sets your uncommitted changes aside, so you can switch branches with a clean folder and come
back to them later.

- **Stash** in the action bar takes every change. A message is optional, and helps you recognize it.
  To stash only some files, pick them in **Uncommitted changes** and right-click.
- **Pop** brings back the latest stash and removes it from the list.

Stashes are listed in the sidebar and drawn in the history where they were made. Click one to see
what it holds.

A stash's menu has **Apply and keep stash**, **Pop (apply and remove)**, **Save as patch…** and
**Delete…**.

### Stashes in a mono repo

In a [mono repo](Mono-Repos.md), **Stash** makes one stash of the changes in all of its repositories.
Only stashes across two or more repositories are listed there. One that is in a single repository,
wherever it was made, is in that repository's own tab.

- **Pop** applies the stash everywhere before removing any of it. If one repository conflicts, the
  whole stash is kept.
- **Only one repository:** open a stash and pick a repository at its top to apply, pop or delete just
  that part. The rest stays, in that repository's own tab once only one has any left.
- **Another branch:** a warning marks a stash with a repository that has since switched branch.
  Restoring it asks first, and can leave that repository out.
- **Ungroup…** in a stash's menu turns it into an ordinary stash in each repository's own tab. They
  can't be put back together.

## Tags

A tag names a commit for good, usually a release. Right-click a commit and choose **Create tag…**.
With a message it is an annotated tag, which records who made it and when. A checkbox pushes it to the
remote straight away.

Tags are in the sidebar and on labels in the history. Right-click one to check it out, push it, copy
its name or delete it. Deleting asks first, and offers to delete it from the remote too if it is
there.

## Worktrees

A worktree is another folder with its own checkout of the same repository, so you can have two
branches open at once without stashing or cloning again.

Choose **New worktree…** in the sidebar, or **Check out in a new worktree…** in a branch's menu.

Click a worktree in the sidebar to find its branch in the history. Each one can also have a tab of
its own: choose **Open in a tab** in its menu. Git checks a branch out in one worktree at a time, so a
branch already taken shows a tree.

A worktree's menu in the sidebar also copies its path, locks it or removes it. Removing deletes
the folder, but its branch and commits stay. Locking keeps git from clearing away a worktree whose
folder is out of reach, such as one on a drive that isn't plugged in.

## Hotswap a worktree

A hotswap puts a worktree's code in the main folder, the one the repository was cloned into, so you
can run it with the dependencies, `.env` files and dev server already there. Your own work is parked
meanwhile and comes back exactly as it was, with the same files staged.

Start one from the main folder's tab:

| To                                              | Do this                                                          |
| ----------------------------------------------- | ---------------------------------------------------------------- |
| Try a worktree's code, uncommitted changes too  | Double-click the worktree or its branch                          |
| Bring in what it has changed since              | **Refresh**, or double-click it again                            |
| Commit and push its branch from the main folder | **Take over its branch here** in its menu                        |
| Go back to your own work                        | **Swap back**, or double-click the branch marked as parked       |

- **A preview** has no branch checked out, and leaves the worktree alone, so an AI tool can carry on
  working there.
- **Taking over** moves the branch to the main folder. The worktree keeps its files but is on no
  branch until you swap back, so don't work in both at once.

If you edited files during a hotswap, swapping back asks whether to carry the edits over to the
worktree or discard them. Other branches can't be checked out until you swap back.

Deleting the worktree during a hotswap loses nothing of yours. Your parked work is kept in the main
repository, so **Swap back** still works. Edits made in a preview then have nowhere to be carried to, so
commit them to a new branch first, or discard them.

Ignored files, such as `node_modules`, stay where they are. When the swap changes a file such as
`package.json`, the message says so, as you may need to install again. A hotswap that would overwrite
an ignored file stops before changing anything, except for `.env` files.

### `.env` files

Your `.env` files stay in place too, unless the worktree has some that differ. This goes for variants
such as `.env.local` as well, in any folder. The hotswap then asks whose to use:

- **Keep mine** runs the worktree's code with yours. If its branch tracks the file, yours is hidden from
  git until you swap back, so it can't be committed there by accident.
- **Use the worktree's** sets yours aside, inside the `.git` folder and outside git's history, and puts
  them back when you swap back. Edits to the worktree's are asked about like any others.

Refreshing a preview doesn't ask again about the same files. To choose differently, swap back and start
over.

If your branch moved or was deleted meanwhile, your work is restored on the commit it was on, on no
branch, and a message says why. Mono-repo tabs can't start a hotswap. Open the repository's own tab
for that.

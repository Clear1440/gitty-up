When a feature spans several repositories, a group can open as a mono repo: one tab that treats them
as a single repository, with one history, one list of changes and one commit message.

## Open one

Put the repositories in a [group](Repositories.md#groups), then use **Open as mono repo** on the
group's heading.

Only repositories on the same branch join. If they are on different ones, you pick the branch, and
the rest are left out. The chip beside the branch name lists every repository, says where each one's
branch stands, and can switch the others over. Each repository keeps one color throughout the tab.

## Work in it

- **Committing:** changed files appear under a folder per repository. Stage from any of them, and one
  message goes to every repository with something staged.
- **Branches:** the sidebar lists the branches that every repository in the tab has. Checking one out,
  creating one or renaming one happens in all of them, or in none if any can't.
- **Across some repositories** lists branches that only some of the group have. Choosing one switches
  those repositories to it and the rest to `main` or `master`. The dialog shows where each one goes
  first, and nothing switches if any of them can't.
- **Merging:** the dialog shows what the merge brings into each repository. A reason not to merge, such
  as a branch behind its remote, stops them all before any has merged.
- **Stashes:** stashing sets aside the changes in every repository that has some, as one stash. It is
  applied, popped and deleted as one, and shows the files of them all. Git keeps an ordinary stash in
  each repository, so they also show in each one's own tab. See
  [stashes in a mono repo](Stashes-Tags-and-Worktrees.md#stashes-in-a-mono-repo).
- **Fetch, pull, push and everything else** runs in every repository, and says which ones failed.

## What needs a repository's own tab

Some things belong to one repository, or would be risky to do in several at once. Open the repository
on its own for:

- amending, undoing, reverting, cherry-picking or resetting commits, and editing a commit's message
- rebasing
- tags, patches, worktrees and the reflog
- [pull requests](Pull-Requests.md)
- [scripts](Scripts.md)

If a repository was left mid-merge or mid-rebase elsewhere, the banner can still abort or continue it.

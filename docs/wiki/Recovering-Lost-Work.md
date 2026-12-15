Git rarely loses a commit for good. Try these in order.

## Ctrl+Z

Ctrl+Z (Cmd+Z) takes back the latest change you made in the open repository, such as staging a file,
discarding changes, resolving a conflict or creating a tag.

With nothing else to take back, it undoes the latest commit. The commit's changes come back staged
and its message goes back in the box. It asks first if the commit is already pushed, as replacing it
there means a force push.

While you are typing in a box, Ctrl+Z undoes your typing as usual.

## The reflog

The reflog is git's record of where your repository has been, and it goes back much further. Open it
from the menu at the right of the action bar.

Commits left behind by a reset, a rebase, an amend or a deleted branch are marked **Not on any
branch**. **Only commits on no branch** hides the rest.

To bring one back, click it to check its files are the ones you want, then use **New branch from
here**. That changes nothing else. You can also check it out, cherry-pick it or reset to it.

## Changes an AI tool made

If an [AI tool](AI-Tools.md) made the change, **Settings › AI tools › Activity** lists what it did and
can undo much of it.

## What can't be brought back

- Uncommitted changes lost to a hard reset, as they were never in a commit.
- Commits git has since cleaned up. By default it keeps those on no branch for about 30 days.

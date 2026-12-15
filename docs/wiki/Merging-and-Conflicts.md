## Merge or rebase

**Merge** in the action bar brings another branch into the one you have checked out. The dialog
says which branch goes into which, how many commits that brings in, and whether it fast-forwards,
before anything happens.

The dialog can **Rebase** instead. A branch's right-click menu has both, and can also merge your
current branch the other way, into that one.

If either branch is behind its remote, the merge is cancelled until you pull, so you don't merge
into something out of date.

## Conflicts

When git can't combine the two sides, a banner says what is in progress and how many files are
left. **Abort** puts everything back as it was before.

Open **Uncommitted changes** and click a conflicted file to settle it.

Your branch is on the left, the branch coming in is on the right, and the file you will end up with
is in the middle. Everything git could merge by itself is already there. For each conflict:

- **The arrow** uses that side's lines.
- **The bent arrow** places that side's lines below the ones already there, to keep both.
- **The cross** sets that side's changes aside.
- **Typing in the middle** writes the result yourself.

The outer two buttons at the top left settle every conflict from one side. The one between them puts
back the changes that didn't conflict. The arrows beside the file's name go to the next and previous
conflict. Ctrl+Z and Ctrl+Y undo and redo.

**Save & resolve** saves the file once no conflicts are left. When every file is done, finish with
the button in the banner.

Some files need a choice instead of an edit. For a **binary file** you keep one side's version. For a
file that **one side deleted**, you save the merged version or delete the file.

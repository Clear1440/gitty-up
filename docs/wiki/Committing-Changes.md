Click **Uncommitted changes** at the top of the history, or **Commit** in the action bar.

![Unstaged and staged files beside a diff, with the commit box below](images/uncommitted-changes.png)

1. **Stage** the files you want in the commit, with the button on each file or the one for them all.
2. **Write a message** in the box at the bottom.
3. Press **Commit**, or Ctrl+Enter (Cmd+Enter).

If nothing is staged, the commit takes every changed file. The line above the button always says
which files are going in, and why the button is greyed out when it is.

- **Amend previous** adds to the last commit, or rewords it, instead of making a new one. It says
  when that commit is already pushed, as you would then need to force push.
- **Push after commit** pushes as soon as the commit is made. It applies to that one commit only.

Which name, email and signature a commit gets comes from the repository's
[git profile](Settings.md#git-profiles).

## Stage part of a file

Click a file to see its diff, then:

- **Stage hunk** takes one block of changes, and **Discard hunk** throws it away.
- **Click a line** to stage just that line.
- **Shift-click or Ctrl-click** to pick several lines first.
- **Right-click a line** to stage, discard or copy it, or every line you picked.

A staged file's diff works the same way in reverse.

## Change how a diff looks

| Buttons               | What they do                                                             |
| --------------------- | ------------------------------------------------------------------------ |
| **Hunk** / **Full**   | Show only what changed, or the whole file                                |
| **Inline** / **Split** | Show old and new together, or side by side                              |
| **Ignore whitespace** | Hides changes to spaces and tabs. Only whole files can be staged while it is on, as the lines shown no longer match the file |

In **Full** view, the strip beside the scrollbar marks where the changes are, deletions on its left
and additions on its right. Click a mark to go to that change, or use the arrows at either end to
step through them.

Words with a stronger color are the ones that changed in an edited line. Lines that were only added
or only deleted have no such words, as everything in them changed.

## Images

PNG, JPEG, GIF, WebP, AVIF, BMP and ICO files show as pictures, with the old version beside the new
one. Click one to enlarge it. An SVG is text, so it shows as a diff.

## Discard changes

The trash can on a file, **Discard changes** in its menu and discarding lines in a diff all act at
once. The message that follows has an **Undo** button, and Ctrl+Z (Cmd+Z) brings the changes back
too. **Discard all changes…** asks first.

## More in a file's menu

Right-click a file, or several picked with shift or ctrl, to:

- **Stash** just those files.
- **Ignore** a new file, its whole folder, or every file with its extension. This adds a line to
  `.gitignore`. Git keeps tracking files it already has, so it's offered for new files only.
- **Copy** the file's name, its path or its full path.

## Patches

A patch is a file holding changes, to send to someone or apply elsewhere. **Patch** in the action
bar applies a `.patch` or `.diff` file, and you can drop one anywhere on the window instead. Its
menu saves your uncommitted changes as a patch. Commits and stashes have **Save as patch…** in their
menus.

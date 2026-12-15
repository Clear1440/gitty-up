The gear at the top right opens the settings.

## Appearance

![The same repository in four color schemes](images/themes.png)

**Color scheme** is Blue, Twilight, Neon, Coral, Glacier, Forest, Sand or **Custom**, where you pick
four colors and the rest is worked out from them. Hover a scheme in the list to preview it.

**Mode** is dark, light, or **System** to follow your computer. Every scheme comes in both.

## Git profiles

A profile is a name, an email and whether to sign commits, such as one for work and one for your own
projects. Switching a repository to a profile writes it into that repository's own git config, so it
applies there and nowhere else.

Make profiles here. Anything left empty keeps your global git config's value. Signing works with GPG,
SSH or X.509. Then switch from:

- the menu at the right of an open repository's action bar, whose button shows the profile's icon
- a repository's right-click menu on the [Repositories page](Repositories.md), for one or several

## Data folder

This is where the list of linked repositories and groups is kept, `~/.gitty-up` unless you change it.
Choosing a folder that already holds Gitty Up data uses that data, and otherwise your current list is
copied into it. The settings themselves stay where they are, so they can find it again.

## AI tools

Turns on the MCP server and sets what AI tools may do: see [AI tools](AI-Tools.md).

## About

Shows the version and **What's new**, which lists the changes in every release. In the desktop app,
**Updates** checks for a newer one and installs it.

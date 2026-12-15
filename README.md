# Gitty Up

A dark mode git client built for clarity. Link the repositories on your machine, see every branch,
and run the common git actions from a bar at the top.

**[Download](https://github.com/Clear1440/gitty-up/releases/latest)** for Windows, macOS or Linux ·
**[Read the docs](https://github.com/Clear1440/gitty-up/wiki)** ·
[What's new](CHANGELOG.md)

![A repository's history in Gitty Up, with every branch in one tree](docs/wiki/images/history.png)

## What it does

- **Every branch in one tree.** Search the history, jump to a date, and check out, merge, rebase,
  cherry-pick or revert from a right-click.
  [History and branches](https://github.com/Clear1440/gitty-up/wiki/History-and-Branches)
- **Commits made of exactly what you mean.** Stage a file, a hunk or a single line.
  [Committing changes](https://github.com/Clear1440/gitty-up/wiki/Committing-Changes)
- **Conflicts side by side.** Pick a side, keep both, or type the result yourself.
  [Merging and conflicts](https://github.com/Clear1440/gitty-up/wiki/Merging-and-Conflicts)
- **Mistakes you can take back.** Ctrl+Z undoes the latest change, and the reflog finds commits
  you thought were gone. [Recovering lost work](https://github.com/Clear1440/gitty-up/wiki/Recovering-Lost-Work)
- **Several repositories as one.** Open a group as a mono repo and commit across it with one
  message. [Mono repos](https://github.com/Clear1440/gitty-up/wiki/Mono-Repos)
- **Pull requests where you work.** See them on their branches, with reviews and checks, and create
  them from the app. [Pull requests](https://github.com/Clear1440/gitty-up/wiki/Pull-Requests)
- **Your own scripts and AI tools.** Run a repository's scripts from its tab, and let Claude Code,
  Cursor and others work with your repositories, read-only unless you say otherwise.
  [Scripts](https://github.com/Clear1440/gitty-up/wiki/Scripts) ·
  [AI tools](https://github.com/Clear1440/gitty-up/wiki/AI-Tools)

### All your repositories in one place

![The Repositories page, with repositories in colored groups](docs/wiki/images/repositories.png)

### Review and commit side by side

![Changed files beside a diff, with the commit box below](docs/wiki/images/uncommitted-changes.png)

### Seven color schemes, light and dark, or your own

![The same repository in four color schemes](docs/wiki/images/themes.png)

## Install

You need [git](https://git-scm.com/downloads) on your machine. Then download the
[latest release](https://github.com/Clear1440/gitty-up/releases/latest): an `.exe` for Windows, a
`.dmg` for macOS or an `.AppImage` for Linux. The app isn't signed yet, so your system may warn you
the first time: [here is how to open it](https://github.com/Clear1440/gitty-up/wiki/Installation#the-first-launch).

You can also [run it in Docker](https://github.com/Clear1440/gitty-up/wiki/Installation#docker), or
from source with Node 22 or newer:

```bash
npm install
npm run build
npm start
```

Then open http://localhost:4317.

## Develop

```bash
npm install
npm run dev
```

Then open http://localhost:5173. Run `npm test` and `npm run lint` before opening a pull request, as
changes reach `main` only through them.

[Development](https://github.com/Clear1440/gitty-up/wiki/Development) explains how the code fits
together, and [Releasing](https://github.com/Clear1440/gitty-up/wiki/Releasing) how a version gets
out. The wiki is written in [docs/wiki](docs/wiki) and published from there, so edit it in a pull
request too.

## Security

The server can run git on any folder and has no login, so it only listens on this machine and refuses
requests from anywhere else. Don't expose it to a network.
[Security](https://github.com/Clear1440/gitty-up/wiki/Security) has the details.

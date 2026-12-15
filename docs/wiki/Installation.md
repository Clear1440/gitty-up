Gitty Up uses the git on your machine, so [install git](https://git-scm.com/downloads) first.

- [Desktop app](#desktop-app): the simplest way
- [From source](#from-source): runs in your browser
- [Docker](#docker): runs in your browser, with git included
- [Environment variables](#environment-variables)

## Desktop app

Download the file for your system from the
[latest release](https://github.com/Clear1440/gitty-up/releases/latest):

| System  | File                                      |
| ------- | ----------------------------------------- |
| Windows | `.exe` installer                          |
| macOS   | `.dmg`, for both Intel and Apple Silicon  |
| Linux   | `.AppImage`, x64                          |

### The first launch

The app isn't signed yet, so your system may warn you the first time.

- **Windows:** SmartScreen says "Windows protected your PC". Choose **More info**, then
  **Run anyway**.
- **macOS:** Gatekeeper blocks the first launch. Open the app, then allow it under
  **System Settings → Privacy & Security → Open Anyway**. You can also run
  `xattr -cr "/Applications/Gitty Up.app"`.
- **Linux:** make the file executable with `chmod +x gitty-up-*.AppImage`, then run it.
  Distributions without FUSE 2, such as Ubuntu 22.04 and later, need `libfuse2` installed first
  (`libfuse2t64` on Ubuntu 24.04).

### Updates

Gitty Up checks for a new release when it starts, and shows **Update available** beside the
settings button when there is one. Click it to download and install the update; the app restarts
into it. **Settings › About › Updates** checks on demand.

## From source

You need Node 22 or newer, and git on your `PATH`.

```bash
git clone https://github.com/Clear1440/gitty-up.git
cd gitty-up
npm install
npm run build
npm start
```

Then open http://localhost:4317. To change the code and see it as you go, use `npm run dev`
instead: see [Development](Development.md).

The desktop app and `npm start` share `~/.gitty-up`, so both list the same repositories.

## Docker

The image builds the client and runs the server with git installed. Your repositories are mounted
in from the host.

```bash
docker compose up -d --build
```

Then open http://localhost:4317.
[compose.yaml](https://github.com/Clear1440/gitty-up/blob/main/compose.yaml) sets up:

- **Repositories:** the folder named by `GITTY_UP_REPOS`, which defaults to `~/projects`. It is
  mounted at `/home/node/repos`, the `repos` folder in the folder picker. Repository paths are the
  container's paths, so the container keeps its own list in the `gitty-up-data` volume.
- **Port:** published on `127.0.0.1` only. The server has no sign-in, so don't publish it to
  your network.
- **Pushing:** over HTTPS to GitHub, set `GH_TOKEN` in your shell or a `.env` file next to
  `compose.yaml`. The image's credential helper uses it. SSH keys are not mounted.
- **Commits:** need your name and email. Uncomment the `.gitconfig` mount, or run
  `git config user.name` and `git config user.email` inside each repository.
- **Windows hosts:** uncomment the `core.autocrlf` lines in `compose.yaml`. Otherwise files
  checked out with Windows line endings can all show as changed.
- **Linux hosts:** the container runs as uid 1000. If your user's uid is different, add
  `user: "<uid>:<gid>"` to the service so it can write to your repositories.

## Environment variables

| Variable            | What it sets                                                             | Default       |
| ------------------- | ------------------------------------------------------------------------ | ------------- |
| `GITTY_UP_PORT`     | The server's port                                                        | `4317`        |
| `GITTY_UP_DATA_DIR` | Where settings and the list of linked repositories are kept              | `~/.gitty-up` |
| `GITTY_UP_HOST`     | The address the server binds to. Requests must still be addressed to `localhost`, so this only matters inside a container | `127.0.0.1` |

The list of repositories can also be [moved from the settings](Settings.md#data-folder).
`settings.json` stays in `GITTY_UP_DATA_DIR` and records where it went.

The desktop app uses any free port if `4317` is taken.

Tokens for pull requests come from the environment too: see
[Pull requests](Pull-Requests.md#tokens).

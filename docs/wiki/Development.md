You need Node 22 or newer and git on your `PATH`.

```bash
npm install
npm run dev
```

Then open http://localhost:5173.

| Command           | What it does                                        |
| ----------------- | --------------------------------------------------- |
| `npm run dev`     | Starts the server and the Vite client               |
| `npm run build`   | Builds the client into `dist/`                      |
| `npm start`       | Runs the server, which also hosts `dist/`           |
| `npm run demo`    | Builds the client and opens it on practice repositories |
| `npm test`        | Runs the tests, using real temporary git repos      |
| `npm run lint`    | Runs ESLint                                         |
| `npm run desktop` | Builds the client and opens it in the desktop app   |
| `npm run package` | Builds an installer for this OS into `release/`     |

`npm run demo` is for trying a change out, above all in the conflict resolver. It makes small
repositories stopped partway through a merge, a cherry-pick and a rebase, and prints the address to
open. Each run has repositories, settings and a free port of its own, so several checkouts can run
one at the same time, and it leaves `~/.gitty-up` alone. Stopping it deletes them. Set
`GITTY_UP_PORT` to choose the port.

[Environment variables](Installation.md#environment-variables) change the port and the data folder.

Only `express` is a runtime dependency. Everything the client uses is a dev dependency, because Vite
bundles it into `dist/`. Keeping it that way keeps the installers and Docker image small.

## How it fits together

A browser cannot run git, so a small local server does that and the React app talks to it over
HTTP.

```
React pages -> src/queries (cache, hooks) -> src/api (HTTP) -> server/routes -> server/git -> git
```

### Client (`src/`)

| Folder                  | Purpose                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| `api/`                  | All network traffic. `client.js` is the only file that calls `fetch` |
| `queries/`              | TanStack Query hooks. `useGitActions.js` runs and reports git actions |
| `pages/home/`           | The repository list in the permanent first tab                     |
| `pages/repository/`     | The workspace: action bar, branch sidebar, history, commit panel   |
| `pages/repository/history/` | The git tree. `commitGraph.js` lays it out, with no UI code    |
| `layouts/`              | The app shell and tab bar                                          |
| `tabs/`                 | Open tab state, saved to `localStorage`                            |
| `styles/`               | Design tokens, global styles and the Ant Design theme              |
| `utils/`                | Shared helper classes, such as `TextHelper` and `ListHelper`       |

Routes are declared in `src/router.jsx`, and `src/paths.js` builds URLs to them.

Code used in more than one place lives in a static helper class named for what it works on, such
as `ListHelper.toggle()` or `StatusHelper.countChangedFiles()`. General ones are in `src/utils/`,
and ones about a repository's status or commits are in `src/pages/repository/`. Older function
exports, such as `readStored`, still work and point at the helpers. They are marked
`@deprecated`, so new code uses the helper instead.

ESLint rejects `fetch` anywhere outside `src/api/client.js`, so the API layer stays the single
path to the network.

To add a git action:

1. Add a function to `server/git/gitService.js`.
2. Register a route in `server/routes/repositories.js`.
3. Add a call to `src/api/git.js`.
4. Add an entry to `GIT_ACTIONS` in `src/queries/useGitActions.js`.

### Styling

| To change                                   | Edit                                       |
| ------------------------------------------- | ------------------------------------------ |
| Colors of a color scheme (light and dark)   | `src/styles/themes.js`                     |
| Fonts, sizes, spacing, corners              | `src/styles/tokens.css`                    |
| One component's look                        | The `.module.css` file next to it          |
| How Ant Design components use the tokens    | `src/styles/antdTheme.js`                  |
| Ant Design details with no theme token      | `src/styles/antd-overrides.css`            |
| App-wide element defaults                   | `src/styles/base.css`                      |

`tokens.css` and `themes.js` are the single source of truth. Each scheme in `themes.js` sets every
`--color-*` token for dark and light mode; the settings page picks one, and `antdTheme.js` builds
Ant Design's theme from the same palette, so one edit restyles our components and Ant Design's
together. Keep palette colors in hex, because Ant Design derives its hover and active shades from
them. A new scheme needs every key the others have.

Use tokens in stylesheets rather than raw colors or sizes, so the look stays easy to change.

### Server (`server/`)

| File or folder       | Purpose                                                     |
| -------------------- | ----------------------------------------------------------- |
| `routes/`            | HTTP endpoints, kept thin                                   |
| `git/gitService.js`  | One function per git operation                              |
| `git/parsers.js`     | Turns git's machine-readable output into objects            |
| `git/runGit.js`      | Runs git without a shell, with timeouts                     |
| `git/GitRefHelper.js` | Branch, remote and commit names as git spells them         |
| `store/`             | The list of linked repositories and their groups            |
| `utils/`             | Shared helper classes, such as `ValidationHelper`           |
| `errors.js`          | `ApiError`, whose static methods make every error code sent |

The client and server each have their own helpers, as they are built and shipped separately.

### Desktop app (`electron/`)

The desktop app is the same server and client inside [Electron](https://www.electronjs.org/).
`electron/main.js` starts the server on `127.0.0.1` and opens a window on it. If port `4317` is taken,
it uses any free port.

## How features are built

### Mono repos

`server/git/monoService.js` does this. It matches `gitService.js` function for function, so the routes
and most of the client work with a mono repo without knowing it is one.

### Pull requests

Each host is an adapter in `server/git/hosts/` that reads its remote URLs (HTTPS and SSH), lists open
pull requests, builds the page that starts one and, optionally, creates one. Add a host by writing
another and listing it in `hosts/index.js`. Status on GitHub needs its GraphQL API, which needs a
token.

### AI tools

The server lives in `server/mcp/`, and `server/routes/mcp.js` serves it:

| File                                    | Purpose                                          |
| --------------------------------------- | ------------------------------------------------ |
| `gitTools.js`, `gitInsightTools.js`     | The tools that read                              |
| `gitWriteTools.js`                      | The tools that change things, through `gitService.js` |
| `activityLog.js`, `activityRecorder.js` | The log of calls                                 |
| `activityUndo.js`                       | The undos                                        |
| `mcpToken.js`                           | The token                                        |

Requests are checked in this order: from this machine, then turned on, then the token. The token is
checked before the request is read or logged. It is saved as `mcp.token` in `settings.json`, and
`mcp.requireToken: false` there turns the check off. The app reads the token with the rest of the
settings at `/api/settings`, which gives it only while the server is on, and makes a new one with
`POST /api/settings/mcp/token`. The config for each app is in `src/pages/settings/mcpClients.js`.

Logging happens in `callTool`, the one place every call passes through, and a failure to log never
fails the call. The app reads, clears and undoes the log at `/api/ai-activity`. A new tool in
`gitWriteTools.js` is logged as a write with no other change, and has no undo until one is added to
`activityUndo.js`.

### Scripts

`server/scripts/` reads `.gitty` files and runs their scripts.

## This wiki

These pages live in
[`docs/wiki/`](https://github.com/Clear1440/gitty-up/tree/main/docs/wiki) and are published from
there whenever they change on `main`. Edit them in a pull request: changes made on the wiki itself are
overwritten. Link to another page as `Page-Name.md` and to a picture as `images/name.png`, and
publishing turns both into links that work here. A new page also needs a line in `_Sidebar.md`.

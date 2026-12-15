A repository with a `.gitty` file at its top level gets an **Available scripts** dropdown in its
tab, beside the current branch. Picking a script runs it in the repository's folder and shows its
output.

> Scripts run with your permissions and can do anything you can. Only run ones from repositories and
> shared files you trust.

- [Write a `.gitty` file](#write-a-gitty-file)
- [Setup](#setup)
- [Parameters](#parameters)
- [Console](#console)

## Write a `.gitty` file

The file is JSON:

```json
{
  "extends": ["../team-config/.gitty", "https://example.com/shared.gitty"],
  "scripts": [
    { "name": "Build", "path": "tools/build.ps1", "args": ["-Release"], "description": "Release build" },
    { "name": "Lint", "command": "npm run lint" },
    { "name": "Tidy", "shell": "bash", "command": ["git fetch --prune", "git branch --merged | grep -v main"] },
    "tools/deploy.sh"
  ]
}
```

- `extends` is one or more shared `.gitty` files to inherit scripts from: a path relative to this
  file, an absolute path, or an `http(s)` URL. Shared files can extend others. A script here
  replaces an inherited one with the same name.
- `scripts` is a list, or an object mapping names to scripts. Each script is a path to a file, or
  an object with a `name` and either a `path` or a `command`, plus optional `args` and
  `description`.
- A `path` is relative to the file that lists it. For a shared file fetched over HTTP, it is
  relative to the repository instead. Files run by extension: `.js` with node, `.ps1` with
  PowerShell, `.sh` with bash (Git for Windows' bash on Windows), `.zsh` with zsh, `.py` with
  Python, `.cmd` and `.bat` with cmd, and anything else directly.
- A `command` is a terminal command, or a list of them to run in order. It stops at the first
  one that fails. `shell` picks what runs it: `bash`, `sh`, `zsh`, `powershell`, `pwsh` or
  `cmd`. Without one it runs in the system shell (cmd on Windows, sh elsewhere). On Windows, `bash`
  and `sh` use the bash that comes with Git for Windows. `zsh` loads your `.zshrc` first (from
  `$ZDOTDIR` or your home folder), so its aliases and functions work as in a new terminal, and a
  line in it that fails doesn't stop the script. Any `args` are quoted and added to the end of
  the last command.
- Scripts get `GITTY_REPO_PATH` and `GITTY_SCRIPT_NAME` in their environment, and stop after 10
  minutes.

## Setup

`setup` runs before every script, to get the terminal ready: activate a virtual environment,
pick a node version, set variables. Whatever it leaves in the environment is what the script
runs with, whichever shell or file the script uses:

```json
{
  "setup": { "shell": "bash", "command": ["source .venv/bin/activate", "export APP_ENV=dev"] },
  "scripts": [
    { "name": "Test", "command": "pytest" },
    { "name": "Clean", "command": "git clean -n", "setup": false }
  ]
}
```

- `setup` is a command, a list of them, or an object with a `command` and an optional `shell`,
  as for a script. It stops at the first command that fails, and then the script does not run.
- Its output shows in the console before the script's, as part of the same run, and the
  10-minute limit covers both.
- A setup in a `.gitty` file replaces one it inherits through `extends`.
- A script with `"setup": false` runs without it.

## Parameters

A script can ask for values before it runs. Picking it opens a form, which remembers the last
answers for next time:

```json
{
  "name": "Deploy",
  "shell": "bash",
  "command": "npm run deploy -- --env {{env}} {{dryRun}} --tag {{tag}}",
  "params": [
    { "name": "env", "label": "Environment", "options": ["staging", "production"], "default": "staging" },
    { "name": "tag", "required": true, "placeholder": "v1.2.3" },
    { "name": "dryRun", "label": "Dry run", "type": "boolean", "flag": "--dry-run", "default": true },
    { "name": "retries", "type": "number", "default": 3, "description": "How often to retry" }
  ]
}
```

- `params` is a list, or an object mapping names to parameters. A parameter has a `name` (letters,
  digits, `_` and `-`), and optionally a `type`, `label`, `description`, `placeholder`, `default`
  and `required`.
- `type` is `string` (the default), `number`, `boolean` (a checkbox) or `choice`, which needs
  `options`, a list of strings. Giving `options` alone makes it a choice.
- `{{name}}` in a `command` or in `args` is replaced by the answer. In a `command` it is quoted for
  the shell, so don't put quotes around it yourself. An empty answer leaves nothing behind, and an
  arg that is just a placeholder is dropped when its answer is empty.
- A boolean gives `true` or `false`. With a `flag`, it gives the flag when ticked and nothing when
  not.
- Every answer is also in the environment as `GITTY_PARAM_<NAME>` (in capitals, `-` as `_`), and
  all of them as JSON in `GITTY_PARAMS`.

## Console

A running script's output streams into a console at the bottom of the window, which can be
closed and reopened from the dropdown while the script carries on. It can stop the script, and
everything it started, or run it again with the same answers. When the console is closed, a
notification says how the script ended.

Problems in the file, such as a shared file that cannot be loaded, show at the bottom of the
dropdown. Mono repo tabs do not offer scripts.

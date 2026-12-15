The server can run git on any folder and has no login, so it must stay private to this machine:

- It only listens on `127.0.0.1`.
- It rejects any request whose `Host` or `Origin` is not local. Without this, any website you
  visit could send requests to it.
- Git runs without a shell, and refs starting with `-` are refused, so input cannot become a
  command or an option.
- The MCP server for AI tools is off until turned on in the settings, and has the same
  local-only checks. It also wants a token, a random secret made by `node:crypto` and compared in
  constant time, so another program on this machine cannot connect unless it has the token.
  **Require a token** can turn that off, which lets any program on this machine connect, so
  the settings warn first. The token is in `settings.json` and in the config of each AI tool you set up, so anything
  that can read those files can connect: keep the config out of shared repositories, and
  regenerate the token if it leaks. The token is never logged. An AI tool with the token can
  read every repository it is allowed, which is all of them unless limited under
  **Repositories**, including files committed to them. Its git commands are offered only with
  **Full access**, which lets it change every such repository, so it starts read-only and
  warns before allowing that.
- Every call an AI tool makes is logged, so you can see what it did. Those that change a repository
  are kept in `ai-activity.json` in the home folder. The log keeps tool names,
  repositories and short arguments, such as commit messages and file paths, but never file contents or diffs. Only the app can read, clear or
  undo it, through its own API, which has the same local-only checks.
- Tokens for pull requests are only sent to the API of the host they are for, such as
  `api.github.com` for `GH_TOKEN` or a github.com credential, and are never logged.
- Scripts from a `.gitty` file are the exception: they run whatever the file says, with your
  permissions, so only run scripts from repositories and shared files you trust. Only scripts the
  file lists can run, and it is reread before each one.

Revisit all of this before exposing the server to other users.

See also [AI tools](AI-Tools.md#the-token), [Scripts](Scripts.md) and
[the tokens pull requests use](Pull-Requests.md#tokens).

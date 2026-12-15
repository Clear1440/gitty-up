A branch with an open pull request has an icon on its label in the history, which opens it. On
GitHub, a mark beside it sums up the reviews and the checks on its newest commit: failing, changes
requested, running, or all clear. Its tooltip has the details.

## Create one

Right-click a branch and choose **Create pull request…**. It's there when the branch's remote is on a
host Gitty Up knows and the branch has no pull request yet.

1. Pick the branch to merge **into**. It starts on the remote's default branch, or else `main` or
   `master`.
2. Check the **title** and **description**, which are filled in from the commits.
3. Create it, as a draft if you like.

A branch that isn't pushed, or has commits that aren't, says so and offers to push first. Nothing is
pushed without asking, and nothing is force pushed.

On GitHub with a token, the pull request is created from the app. Otherwise the host's own page opens
in your browser, filled in as far as it allows.

## Hosts

| Host                      | Labels              | Status | Create         |
| ------------------------- | ------------------- | ------ | -------------- |
| GitHub (github.com)       | Open pull requests  | Yes    | In the app     |
| GitLab (gitlab.com)       | Open merge requests | No     | In the browser |
| Bitbucket (bitbucket.org) | Open pull requests  | No     | In the browser |

Self-hosted servers, such as GitHub Enterprise, aren't supported, so their remotes get no pull
requests.

## Tokens

Gitty Up uses the first of these it finds:

| Host      | Where the token comes from                                                                |
| --------- | ----------------------------------------------------------------------------------------- |
| GitHub    | `GH_TOKEN`, then `GITHUB_TOKEN`, then git, then the GitHub CLI if you are signed in to it  |
| GitLab    | `GITLAB_TOKEN`, then git                                                                  |
| Bitbucket | `BITBUCKET_TOKEN`, then git                                                               |

"Git" means the password git would push to that host with, from `git credential fill` with
`GCM_INTERACTIVE=never`, so a sign-in window never opens. The GitHub CLI's comes from
`gh auth token`. GitHub and GitLab take it as a bearer token. Bitbucket only uses git's with its
username, as an app password; `BITBUCKET_TOKEN` is sent as a bearer token.

Each token is only ever sent to the host it is for.

## Nothing shows up?

- **Without a token,** only public repositories are listed, and GitHub shows no status.
- **The list is kept for a minute,** so a new pull request can take that long to appear.
- **Any failure** only means no labels, not an error. Check that your token still works.

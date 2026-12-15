Changes reach `main` only through pull requests, and a release is one too. Run the release
script with the new version, from any branch with no uncommitted changes:

```bash
npm run release -- 0.3.0
```

[scripts/release.js](https://github.com/Clear1440/gitty-up/blob/main/scripts/release.js) fetches `origin` and checks that the version is new.
On a `release/v0.3.0` branch cut from `origin/main`, it sets the version in `package.json` and
commits it as `Release v0.3.0`. It pushes that branch and opens a pull request into `main`,
with the [GitHub CLI](https://cli.github.com) (`gh`) when it is installed and signed in, or else
by printing the link that opens one. It shows what it will do and asks before changing anything,
and leaves the branch you ran it from checked out.

- `patch`, `minor` or `major` in place of a version bumps the one on `main`.
- `-y` skips the question.

Merging the pull request releases it: the merge changes the version in `package.json` on `main`,
so [the Release workflow](https://github.com/Clear1440/gitty-up/blob/main/.github/workflows/release.yml) tags that commit as `v0.3.0` and builds
it. To release the version already on `main` as it is, or to retry a release whose build failed,
run the Release workflow from the repository's **Actions** tab.

## Changelog

[CHANGELOG.md](https://github.com/Clear1440/gitty-up/blob/main/CHANGELOG.md) is bundled into the app, which shows it from **Settings › About ›
What's new**, and once after an update with the releases since the last version that ran. Add
what changes under `## Unreleased` as you go, in `### Added`, `### Changed` and `### Fixed`
sections of `- ` items (`**bold**`, `` `code` `` and links work). The release script moves those
notes under the new version's heading, dated, in the release commit. It stops if there are
none, as every version needs its own section: the Release workflow's tests check for it, and a
release without one fails before anything is built. When nothing in the app changed, a line
under `## Unreleased` saying so is enough.

## Builds

[The Release workflow](https://github.com/Clear1440/gitty-up/blob/main/.github/workflows/release.yml) builds a Windows
installer (`.exe`), a macOS disk image (`.dmg`, for both Intel and Apple Silicon) and a Linux
AppImage (`.AppImage`, x64), attaches them to a GitHub release, and publishes it as the latest
release once all three have built. If one fails, the release stays a draft with whatever did build.

## Code signing

Nothing is signed yet, so systems warn on the [first launch](Installation.md#the-first-launch).

To sign later, add these secrets to the repository and the workflow's env:

- **macOS:** `CSC_LINK` and `CSC_KEY_PASSWORD` (a Developer ID certificate), plus `APPLE_ID`,
  `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` for notarization. Then remove
  `"identity": "-"` and `"hardenedRuntime": false` from `build.mac` in `package.json`.
- **Windows:** a certificate in `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD`, or Azure Trusted
  Signing through `build.win.azureSignOptions`.

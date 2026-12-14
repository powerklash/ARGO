---
name: release
description: Prepare an Argo release (version bump, CHANGELOG, English release notes). Maintainer only; run it explicitly with /release.
disable-model-invocation: true
---

# Release Argo

Prepare the release in a pull request. Never push `main`, never create the tag or the GitHub release: cloud sessions cannot (the proxy refuses), and `argo-update` on every installation follows the newest `vYYYY.M.N` tag, so a tag created by mistake becomes an update offer. The maintainer, or a session on their PC, tags after merging.

## Steps
1. Work on a branch from an up-to-date `main`. Run `npm test` first; stop if it fails.
2. Find the new version `YYYY.M.N`: calendar year and month of today, no leading zeros, N = number of releases already made this month + 1 (check `git tag --list 'v2026.12.*'` and the top of `CHANGELOG.md`; a new month restarts at 1). Example: `2026.12.4`, then `2027.1.1`.
3. Set the same version in `package.json` (and the matching entries of `package-lock.json` with `npm version <version> --no-git-tag-version`; the lockfile may only change this way).
4. Add a section at the top of `CHANGELOG.md`, below the intro: `## YYYY.M.N — YYYY-MM-DD` with `### Added`, `### Changed`, `### Fixed` as needed, built from `git log <last tag>..main` and the merged PRs. English only, written for users, no private IPs, hostnames or personal names.
5. Write the release notes (English, short: highlights, update instructions, anything to do by hand) in `/mnt/project-files/argo-release/v<version>-release-notes.md` if that folder exists, otherwise in the PR description. Do not commit them to the repository.
6. Open the PR titled `Release <version>`, assign the maintainer, do not merge.

## Tell the maintainer afterwards (in Italian)
- After merging: create tag `v<version>` on the merge commit and publish the GitHub release with the notes (maintainer or PC session).
- Installations see the new version in the top bar within a day; the CT can also be updated at once (see the `deploy-ct` skill). Back up the database of the CT before updating.

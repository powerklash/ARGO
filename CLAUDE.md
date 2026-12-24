# Argo — notes for Claude

Argo is a lightweight, local-first web app to manage multiple cameras (Reolink, Eufy, ONVIF, RTSP) with events, smart search and on-device recognition. Node >= 22, no framework: `server.js` + `lib/`, vanilla JS frontend in `public/`, SQLite, onnxruntime-web. MIT.

## Working with the maintainer
- Talk to the maintainer in Italian. Code, comments, commit messages, PRs, CHANGELOG and release notes are in English.
- Every change goes in a pull request. Never push to `main`; the maintainer decides when to merge.
- Do not add Claude signatures: no `Co-Authored-By: Claude` in commits and no "Generated with Claude Code" line in PR bodies.
- Ask before pushing tags, publishing releases, or installing/updating anything on the maintainer's server.

## Never commit
- Secrets, passwords, tokens, camera credentials, certificates, or anything from `data/`, `cameras.json`, `settings.json`, `eufy-account.json`, `*.db` (see `.gitignore`).
- Private IP addresses, hostnames, the maintainer's personal name, or details of their home network. Use neutral examples (e.g. `192.0.2.10`, `example.local`, a generic user name).

## Tested cameras list
- README.md and README.it.md have a "Tested cameras" / "Telecamere provate" table. When the maintainer reports that a new camera model works (or one is verified in a PR), add a row to both files and a line to the CHANGELOG. Never list a model that was not actually tested, and never include IP addresses or serial numbers.

## Tests and checks
- `npm test` runs `tools/check-errors.mjs` (error-message translations) and then `node --test test/*.test.js`. CI (`.github/workflows/test.yml`) also runs `npm audit --omit=dev --audit-level=high` for the app and for `tools/eufy-login`.
- A new user-facing error message needs its translation in all five languages (it, en, fr, de, es) in `lib/errors-i18n.js`, otherwise `check-errors.mjs` fails.
- Add or update a test in `test/` for behaviour you change in `lib/` or the API.

## Versioning and releases
- Calendar versions like Home Assistant: `YYYY.M.N` (no leading zeros; N counts the releases of the month), e.g. `2026.12.3`. Tag `vYYYY.M.N`.
- A release bumps `package.json`, adds a section to `CHANGELOG.md`, and has release notes in English. The in-app updater (`argo-update`) follows the newest `vYYYY.M.N` tag, so never create such a tag by accident.
- Cloud sessions cannot create tags or GitHub releases (the proxy refuses); the maintainer or a session on their PC does it.

## Deploy
- Install and update on a host with `deploy/install.sh` (use `--update` for an existing installation); never hand-copy files over a running install. Back up the database before updating.
- The in-app update runs through the root service `argo-update` (`deploy/argo-update`); do not change its validation of tags without a test (`test/updates.test.js`).

## Behaviour to keep
- Retention: auto-delete settings stay in the app even if the maintainer uses archive-only; videos imported from USB are never cleaned up automatically.
- Anything destructive (deleting events, images, subjects) needs an explicit user confirmation and is never automatic.

## Hooks
`.claude/settings.json` registers four hooks (scripts in `.claude/hooks/`): one blocks edits to installation data, keys and `package-lock.json`; one runs `node --check` on each JS file after an edit; one scans the lines about to be committed (`git commit`) for private IPs, the maintainer's name, tokens and private keys; one (Stop) runs `npm test` when the session changed code and sends failures back to Claude. `permissions` in the same file allow read-only git and the test commands without asking and deny reading installation data and keys, force-pushes, pushes to `main` and `git tag`. If a block is wrong for a legitimate change, tell the maintainer instead of working around it.

## Skills and subagents (`.claude/`)
- `/release` and `/deploy-ct` are run by the maintainer only (`disable-model-invocation`): prepare a release PR, and update a host with backup and checks (the in-app update through `argo-update` is the preferred way).
- Subagents: `code-reviewer` (read-only review for bugs and readability, proposes a fix for each defect; use it on any change before opening a PR), `security-reviewer` (auth, secrets, network, USB, updater, routes, root helpers in `deploy/`) and `i18n-checker` (texts in the five languages, `tools/check-errors.mjs`). Use the last two after touching those areas.
- `/nuovo-messaggio` walks through adding an error message or interface text with all translations; `/diagnosi` guides a read-only diagnosis from a bug report (Settings → Report a problem) and the service log.
- `.github/workflows/security-review.yml` asks Claude to review, as a comment only, pull requests (from this repository's branches) that touch the sensitive files listed in it. It needs the Claude GitHub App and the `CLAUDE_CODE_OAUTH_TOKEN` secret (from `claude setup-token`), set up by the maintainer; until then the review step is skipped.

## MCP servers (optional, on the maintainer's PC)
`.mcp.json` declares `context7` (up-to-date library docs) and `playwright` (drive a browser to try the UI). They start with `npx` on the PC the first time Claude Code asks to approve them; nothing is installed on the server. Cloud sessions may not be able to use them.

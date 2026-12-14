---
name: diagnosi
description: Diagnose a fault of an Argo installation from a bug report (Settings → Report a problem) and the service log, read-only, without touching the server. Use when the maintainer pastes a bug report or log, or says something is not working.
---

# Diagnose an Argo problem

Goal: find the cause from evidence and propose a fix, without touching the maintainer's server. Everything here is read-only; any change goes in a pull request, and anything on the host (restart, update, edit) is for the maintainer or the `deploy-ct` skill, with confirmation.

## 1. Get the evidence
- The **bug report**: Settings → Report a problem → BUG REPORT (administrator). It is built by `lib/bug-report.js` and is already masked by `lib/redact.js`. Sections: System (version, Node, uptime, disk, ffmpeg, go2rtc, HTTPS), Cameras, Features (events, recognition and its models, hazard monitors, archive, Reolink hub, Eufy push, Home Assistant, database counts), Browser, Server log since the last start. Ask for it if it was not provided, together with what the maintainer was doing, the time, and which camera.
- If the log is not enough, ask the maintainer to run on the host (do not run it yourself) `journalctl -u cam-app -n 300 --no-pager`, plus the unit that matters: `argo-update`, `argo-backup`, `argo-netconfig` or `argo-usb` for those features, and `/var/lib/argo-update/update-status.json` for updates.
- Raw journal output is **not** masked. Before quoting it anywhere public (PR, issue, commit, test) replace addresses, camera and person names, user names, tokens with the same placeholders the report uses (`camera-1`, `subject-3`, `<ip1>`, `<host>`).

## 2. Read the report
- Placeholders are stable inside one report: `camera-N` is the Nth camera of the list, `<ipN>` the same address everywhere. Do not try to guess the real values.
- Compare the **version** with `package.json` and `CHANGELOG.md` of main: a bug may already be fixed, or may come from a recent change (`git log`, `git blame` on the file named in the log).
- Check the cheap causes first: disk space, uptime (recent restart or crash loop), ffmpeg or go2rtc "not found", recognition models not installed, archive unreachable, HTTPS or proxy settings, a camera with no producers or viewers.
- Find the code that wrote each log line: `grep -rn "<text of the line>" lib server.js` (messages are in Italian in the code; the report shows the same text). Read the surrounding code before concluding.
- Known cases: Eufy cameras must use the account that administers them (a shared account makes the camera refuse video); battery cameras are woken on demand and renew a key; errors from cameras are mapped in `lib/errors-i18n.js` (`DEVICE_ROWS`).

## 3. Reproduce and fix
- Reproduce with a test in `test/` when the cause is in code (`npm test`, then only the failing test while iterating).
- Fix on a branch, open a PR, never push main. Add a CHANGELOG line under the next version only if the maintainer is preparing a release (see the `release` skill). New user-visible messages need the five translations (`nuovo-messaggio` skill).
- If the cause is in the installation (configuration, network, disk, a camera setting), say so and give the maintainer the exact steps; do not change the server yourself.

## 4. Report (in Italian)
Cause (with the evidence: the log line, the file and line), how sure you are and what would confirm it, the fix or the steps for the maintainer, and what you did not check.

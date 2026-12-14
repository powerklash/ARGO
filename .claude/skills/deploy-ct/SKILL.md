---
name: deploy-ct
description: Update an Argo installation (the maintainer's CT or any host) safely, with backup and checks. Maintainer only; run it explicitly with /deploy-ct.
disable-model-invocation: true
---

# Update an Argo host

This touches the maintainer's real server. **Always ask for explicit confirmation before running anything on it**, naming the host and the version, and never act on it from a cloud session: use a session on the maintainer's PC, or give the commands to the maintainer. Details of the home network are in the private project context, never in the repository.

## Preferred: update from the app
Since 2026.12.3 an administrator can update from the top bar ("New version …" button, Settings → Updates). It runs the root service `argo-update`, which re-validates the tag, downloads it from GitHub, backs up app, configuration, service files and database (`/var/lib/argo-update/backups`, last 3 kept), runs `install.sh --update`, checks that the service answers and restores the backup if it does not. By hand: `argo-update vYYYY.M.N` as root. Use this whenever the version is already tagged on GitHub.

## Manual: untagged code (a branch in test) or the updater is broken
1. Say which branch or commit goes on the host and wait for confirmation.
2. Backup on the host: the database (`cp` of the SQLite file in the data directory, or `sqlite3 .backup`), plus `tar czf /root/argo-pre-<what>-<YYYYMMDD-HHMM>.tar.gz` of the app directory and configuration.
3. Build the package from the commit (`deploy/pack.ps1` on Windows, or `tar` of the tracked files) and copy it over.
4. `bash deploy/install.sh --update --tarball <package>`. Never hand-copy files over a running install. After an update from a Windows package, check the permissions (`chmod -R go-w /opt/cam-app`).
5. Check: `systemctl is-active cam-app` (and `argo-update.path`), `journalctl -u cam-app -n 50`, the version in the app's top bar, that cameras show live video.
6. If something is wrong: restore the backup from step 2 and report. The database is not restored automatically after a migration.

## Report (in Italian)
Version before and after, backup path, result of the checks.

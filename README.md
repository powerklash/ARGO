![Argo - local-first cameras, open source](docs/banner.jpg)

# Argo

*[Leggi in italiano](README.it.md)*

A **local-first multi-camera viewer** for PC and phone. Watch Reolink, Eufy (local P2P, no cloud video), ONVIF and plain RTSP cameras on one screen, with events, alerts, smart search and on-device recognition of people, pets and vehicles. Everything stays on your network.

## Features

- **Live view** of many cameras (WebRTC through [go2rtc](https://github.com/AlexxIT/go2rtc)), responsive UI for phone and desktop, installable as a home-screen app, 5 languages (it, en, fr, de, es).
- **Automatic camera search** in the *New camera* dialog: a progress bar while Argo looks on the local network (ONVIF discovery, Eufy broadcast, port scan with Reolink/Hikvision/Dahua/RTSP recognition) and lists only the cameras that are not added yet, ready to fill in the form. Cameras paired to a **Reolink Home Hub / NVR** have no address of their own: the search also asks the hub for its channels (using the credentials of a camera already added on that hub, or those typed in the form for a new hub) and lists the channels not added yet; the password never reaches the browser. It scans the server's own private network (up to a /22).
- **Brands**: Reolink (direct or through a Home Hub, including battery cameras), Eufy over local P2P (no RTSP needed, battery cameras can be woken on request where the model allows it), ONVIF, generic RTSP/HTTP.
- **Events** (motion, person, vehicle, pet, package, doorbell, fire, flood) with snapshot, clip and a lightweight H.264 preview for playback; the original clip stays at full quality for download.
- **Smart search** in natural language ("white cars last Tuesday evening").
- **Audio transcription** (no cloud): the speech in each event's video is transcribed on this computer with Whisper, in the language chosen in Settings (Italian by default) or detected automatically; off by default: turn it on in Settings for every event, or transcribe a single event from its details.
- **Local recognition** (no cloud): faces, individual pets and individual vehicles get their own tab where you name them; new subjects that look like a known one are *suggested* for merging. A video can show several people, pets or vehicles at once: each is recognised and shown on the event, and the admin can change, remove or add subjects (and move or remove the learned images) when a match is wrong.
- **Red overlay box** that follows the subject in event clips (drawn on top of the video, can be switched off).
- **Fire / flood alerts** (heuristic checks on camera video, per camera, with siren and banner). They are approximate and **do not replace** a smoke or flood detector.
- **Eufy events from the cloud**: the push notifications Eufy sends to its phone app (person, motion, pet, vehicle, doorbell) become Argo events with the preview image, also for battery cameras. Needs the Eufy sign-in and the helper tool (`install.sh --with-eufy-login`).
- **Reolink hub recordings** appear in the event list (light copy downloaded from the hub or SD card, original downloadable), each event tagged with its source (internal, archive, Reolink hub, Eufy cloud).
- **Event tags and false alarms**: filter events by several tags at once; remove a tag; mark a fire/flood event as a false alarm and the camera learns to ignore that area.
- **Live view controls**: stop/start any camera, a floating (picture-in-picture) window for the selected camera, an offline camera shows its last image in green, and a per-camera button opens its events.
- **Activity log**: a collapsible banner floating on the left of the grid that lists, as plain text lines, everything that happens, newest first and grouped by day: "Person detected at Garden", "Doorbell rang at Front door", "Garage is offline", "Low disk space on the server"… It has filters (events, motion, alerts) and an unread counter, and a line that belongs to an event opens that event. A search box understands phrases such as "gate person yesterday", "white car after 18" or "battery", all locally.
- **System alerts** (administrator): low free space on the server disk and on the archive disk, camera offline (and back online; battery cameras that are asleep never count as offline), battery low, archive unreachable, backup failed or outdated, HTTPS certificate about to expire, and generic program errors. Thresholds and which alerts are on are in Settings → System alerts; an alert opens when the problem starts and is marked as resolved when it is over (with a margin, so it does not flap around the threshold).
- **Push notifications on phone and PC** (Web Push, no app and no account): each device chooses what it wants to hear about (person, vehicle, pet, face, package, motion, doorbell, fire, flood), which cameras to leave out, which system alerts to receive and, for the administrator, **which recognised people, pets and vehicles to ignore by name** (an event with only muted subjects stays silent; if someone unknown or not muted is there too, the alert goes out). Tapping a notification opens the event. Enable it in Settings → Notifications on phone and PC. It needs HTTPS (a phone must trust the certificate) and, on iPhone/iPad, Argo added to the Home Screen (iOS 16.4 or later). Only a short encrypted text (camera name and what was seen) goes through your browser's push service (Google, Mozilla, Apple or Microsoft); video and images never do.
- **Zoom with the mouse wheel** on a live camera: enlarges the picture inside its window up to 8× around the pointer (digital zoom, not PTZ), drag to move it, Esc or the "N×" button to go back to 1×. With the scrolling grid layouts the wheel zooms only the selected or enlarged camera, so it can still scroll the grid.
- **Timeline**: clips laid out like in a video editor, one track per camera (overlaps on separate rows), played in time order over the range you choose. Mouse-wheel zoom, draggable playhead, cameras active at the same moment shown beside the main view, slow-motion and fast speeds.
- **Recording exclusions**: per camera, choose the event types that are not recorded (fire and flood always are).
- **Recognition visibility sliders** for faces, pets and vehicles; named subjects are coloured by type.
- **CPU and memory** of the Argo container in the top bar (administrator only).
- **Network archive**: move old clips to SMB, WebDAV or a mounted folder while keeping them searchable and playable.
- **Users and permissions**: admin and per-camera *watch* / *control* levels, scrypt passwords, brute-force lockout, CSRF protection.
- Doorbell popup with two-way audio, Home Assistant icons/state (read-only token stored server side; monochrome Home Assistant icons with a multilingual search box, plus emoji), battery level icons, certificate download page for phones.

## Tested cameras

Cameras Argo has been tried with on a real installation. Other models of the same brands usually work too; if you try one that is not listed, please say so in an issue.

| Brand | Model | How it is connected | Notes |
|---|---|---|---|
| Reolink | Cameras behind a Reolink Home Hub (wired and battery) | Hub channels, via the hub | Events, privacy mode and hub recordings work; battery cameras can be woken |
| Reolink | RLC-510A | Direct or through the Home Hub | Events, privacy mode |
| Reolink | RLC-520A | Direct or through the Home Hub | Events, privacy mode |
| Reolink | E1 | Direct or through the Home Hub | Events, privacy mode |
| Reolink | E1 Pro | Direct or through the Home Hub | Events, privacy mode |
| Reolink | E1 Zoom | Direct or through the Home Hub | Events, privacy mode |
| Reolink | Doorbell PoE | Direct or through the Home Hub | Doorbell events and two-way audio |
| Reolink | Argus Solar | Direct or through the Home Hub | Battery camera; can be woken |
| Reolink | Argus 4 Pro | Direct or through the Home Hub | Battery camera; can be woken |
| Eufy | S340 (SoloCam, battery) | Local P2P | H.265: browsers that cannot decode it get an H.264 conversion |
| Eufy | S40 (SoloCam, battery) | Local P2P | Woken at once on a push event; needs the account that owns the camera |
| Eufy | T84A1 (wired entrance cameras) | Local P2P | Needs the account that owns the camera |
| Tapo | C210 | ONVIF (port 2020) / RTSP | Found by the camera search; create a camera account in the Tapo app first |

## Screenshots

> Demo data only: the cameras, people, pets and vehicles below are fictional, illustrated placeholders.

**Live view** of all cameras on one screen:

![Live view](docs/screenshots/grid.png)

**Events** with search, and the thin red box that follows the subject in the clip (it can be switched off):

![Events and red tracking box](docs/screenshots/event-tracking.png)

**People, pets and vehicles** each get their own tab, where you name them. When a new one looks like a known subject, Argo suggests merging them:

![People with a merge suggestion](docs/screenshots/people.png)

![Vehicles with a merge suggestion](docs/screenshots/vehicles.png)

![Pets](docs/screenshots/pets.png)

**Activity log**: events and system alerts as plain text lines, newest first. A line that has an event opens it:

![Activity log](docs/screenshots/journal.png)

**Fire and flood alerts**: a siren and a banner appear when a camera sees flames or water on the floor.

![Fire alert banner](docs/screenshots/alarm.png)

Choose per camera what to watch (heuristic checks, not a replacement for a smoke or flood detector):

![Fire and flood settings](docs/screenshots/settings-alerts.png)

## Quick start (Windows or Linux, for testing)

Requirements: Node.js 22+, ffmpeg in `PATH`, and the [go2rtc](https://github.com/AlexxIT/go2rtc/releases) binary in `bin/` (`go2rtc.exe` / `go2rtc`).

```bash
npm install
node tools/get-models.mjs   # optional: recognition models (~100 MB)
node tools/get-models.mjs --transcribe   # optional: speech-to-text model for event audio (~80 MB)
node tools/get-models.mjs --attire   # optional: swimwear/nudity search, to find and delete those events (~89 MB)
node server.js              # http://localhost:8780
```

On first start an `admin` user is created with a random password, printed in the log and written to `data/first-run-admin.txt` (deleted after you change it). You can also set `ADMIN_USERNAME` / `ADMIN_PASSWORD` before the first start. `start.bat` launches it on Windows.

## Install on Proxmox (recommended)

You need a Proxmox VE host on the same layer-2 network as the cameras (needed for Eufy discovery) and internet access.

1. Build the package on your PC: `powershell -File deploy\pack.ps1` → `dist\cam-app.tar.gz`
2. Copy the package and the `deploy` folder to the Proxmox host (`scp`).
3. On the host, as root:

   ```bash
   bash deploy/proxmox/create-ct.sh --tarball cam-app.tar.gz --ip dhcp
   # static IP: --ip 192.168.1.90/24 --gw 192.168.1.1     VLAN: --vlan 20
   # other options: --ctid, --cores, --memory, --disk, --storage, --bridge, --pubkey FILE, --with-models, --with-eufy-login
   ```

   It creates an unprivileged Debian container (2 cores, 2 GB RAM, 32 GB disk), installs Node 22, ffmpeg, go2rtc, a self-signed HTTPS certificate and the `cam-app` service, then prints the address.
4. Open `https://CT-IP:8780` (accept the self-signed certificate once; the *Certificate* page helps install it on phones).

**Ports**: `8780/tcp` (UI) and `8555/tcp+udp` (WebRTC). If clients are on another network make sure 8555 is reachable, otherwise video falls back to a heavier HTTP stream. `WEBRTC_CANDIDATES` in `/etc/cam-app.env` must hold the CT address.

**Update**: build a new package, copy it and `deploy/install.sh` into the container and run `bash /root/install.sh --update --tarball /root/cam-app.tar.gz`. It also updates Node.js (latest 22.x), the system packages and the service; data in `/var/lib/cam-app` and `/etc/cam-app.env` is kept. Don't update by copying files by hand: changes to the service and the certificates would not arrive. Take a Proxmox snapshot first.

**Update from GitHub** (Settings → Updates, administrator; or `argo-update vYYYY.M.N` as root): every evening (about 21:00) Argo asks GitHub which is the newest tag of this repository (one request to `api.github.com`, no data about you; if the host is offline it fails silently and nothing is shown; it can be switched off in Settings). When a newer version exists, administrators see a blue "New version …" button in the top bar: it opens the release notes and, only after you confirm, updates Argo. Nothing is ever updated by itself. The app itself has no privileges, so it only leaves a request containing the tag it found; a root service (`argo-update.path` → `argo-update --request`, installed by `install.sh`) re-validates it (only `vYYYY.M.N`, newer than the installed one), downloads that tag's package from `github.com/powerklash/ARGO` (address fixed in the script, never taken from the request; no signature, so you trust GitHub over TLS and the repository), checks it, makes a backup in `/var/lib/argo-update/backups` (app, configuration, service files and a consistent copy of the database; the last 3 are kept), runs that version's `install.sh --update` and checks the service answers. If anything fails it restores the backup and says so (the database is not restored automatically; its copy sits next to the backup). Progress and the result are shown in the dialog; logs are in `/var/lib/argo-update`. Needs one `install.sh --update` first to install the service. Where `UPDATE_HELPER` is not set (running from a checkout, Windows) the notice still appears but the update is done by hand.

**Data and backup**: everything lives in `/var/lib/cam-app` (`cameras.json` with camera credentials, `cam-app.db`, `settings.json`, `eufy-account.json`, `events/`, `models/`). Never share these files.

**Backup and restore** (`argo-backup`, `argo-restore`, installed by `install.sh`): an encrypted copy of cameras and credentials, settings, database (users, events, subjects), Eufy/Home Assistant/archive settings, recognised faces, the secret key in `/etc/cam-app.env` and the certificates in `/etc/cam-app`, written to an external device (USB drive, NAS share) that is already mounted. Models, last images and the archive cache are left out; event clips and snapshots only with `--with-events`.
```
argo-backup --setup --dest /mnt/backup --require-mount   # once: saves the choices, creates the encryption password
                                                         # (shown ONCE: keep it somewhere else) and enables the daily timer
argo-backup                                              # run a copy now
argo-restore --latest /mnt/backup                        # on a new machine, after install.sh
```
Settings → Backup shows the last result and lets an administrator pick the destination among the mounted devices, the schedule and how many copies to keep, run one now, and restore a copy (with its password; the service restarts and what was there is kept aside). Needs `install.sh --update`. To replace a broken machine: install Argo with `install.sh`, plug in the device, run `argo-restore`. Data, key and certificates come back (the phones keep trusting the same local CA); what was there before is kept aside as `*.prima-del-ripristino-<date>`. Never run the old and the new machine together with the same cameras. The copy contains secrets: it is always encrypted (AES-256, PBKDF2) and cannot be opened without the password, which is not stored in the copy.

**Changing the IP address** (Settings → Network, administrator; or `argo-netconfig`): switch the wired network card between an automatic address (DHCP) and a fixed one (address, mask, gateway, DNS), e.g. after installing from the ISO on your own hardware. Only private addresses are accepted (10.x, 172.16–31.x, 192.168.x): the local certificate authority cannot sign for others. Argo rewrites the card's configuration (`ifupdown`, `/etc/network/interfaces`, or `systemd-networkd`), updates `WEBRTC_CANDIDATES` in `/etc/cam-app.env` and restarts, which renews the HTTPS certificate for the new address; phones do not need to reinstall the authority. Because a wrong address would make Argo unreachable, the change stays **pending**: open Argo at the new address (you sign in again) and press "Confirm" within a few minutes, otherwise — or if the computer restarts first — the previous settings come back by themselves. A card with bridges, VLANs, bonds, Wi-Fi or `up`/`down` commands is refused rather than rewritten, and nothing is available in containers (Proxmox/LXC: change the network from the host) or with NetworkManager. Needs `install.sh --update` on a computer or VM; not tested on every hardware.
```
argo-netconfig                                            # current network and pending change
argo-netconfig --static 192.168.1.50/24 --gateway 192.168.1.1 --dns 192.168.1.1,1.1.1.1
argo-netconfig --dhcp                                     # back to an automatic address
argo-netconfig --confirm                                  # or --revert; --no-rollback skips the safety timer
```

**USB drives** (Settings → USB drives, administrator; or `argo-usb`): lists the USB sticks and external drives plugged into the computer Argo runs on (only partitions of USB or removable disks with an ext4, XFS, Btrfs, exFAT, NTFS or FAT file system, never the system disk) and lets you **Mount** one with a click and **Unmount** it before unplugging. Nothing is mounted by itself and after a restart drives must be mounted again. A drive is mounted in `/mnt/usb-<label>` with `nosuid,nodev,noexec`; on ext4/XFS/Btrfs Argo creates a folder `Argo` in its root, owned by the app's user, which is what the archive uses (Settings → Network archive → Folder lists it, with the free space); on exFAT/NTFS/FAT the whole drive belongs to the app's user. For the backup, pick the drive's mount point (`/mnt/usb-<label>`) among the destinations. The app never mounts anything itself: it leaves a request that a root service re-validates against the disks the system sees at that moment (the partition is chosen from that list, never from a path in the request; it only unmounts what it mounted under `/mnt/usb-…`). Not available in containers (Proxmox/LXC: attach the disk to the host and pass it to the container as a mount point). Needs `install.sh --update` on a computer or VM; not tested on every hardware. Only mount drives you trust: the kernel parses the file system of whatever is plugged in.
```
argo-usb                       # USB drives seen by the system and where they are mounted
argo-usb --mount sdb1          # mount (the name is the one in the list)
argo-usb --umount sdb1         # unmount, then unplug
```

## Eufy cameras

Eufy video and settings are read locally over P2P. **Sign in to Eufy with the account that owns the cameras** (the administrator): if Argo is signed in with an account a camera is only *shared* with, the camera refuses to start the video ("invalid account") and the log says so. A **one-time cloud login** is needed to read your account id and device keys:

```bash
cd tools/eufy-login && npm install
EUFY_CIPHERS="<serial>=<cipherId>,..." DATA_DIR=/var/lib/cam-app node login.mjs
```

You type the credentials in your terminal; they are not stored. Use `node tools/eufy-discover.js` to find cameras and their cipher IDs on the LAN. Battery cameras (SoloCam) sleep: the app sends discovery packets until they answer and connects immediately. Some models (for example the S340) do not answer local packets while asleep, so the app can also **wake them through the Eufy P2P servers, like the official app does** (only the wake request goes through the cloud; video stays local). The easiest way is **Settings → Eufy cameras → Connect account** in the app (admin only): enter your Eufy email and password (and the captcha/code if Eufy asks). They are sent only to the Eufy servers and are not stored; the cameras of the account are then listed with an **Add** button. This needs the login tool installed on the server (`install.sh --with-eufy-login`). The same can be done from a terminal:

```bash
cd tools/eufy-login && DATA_DIR=/var/lib/cam-app node login.mjs --wake-only
```

This saves `eufy-cloud.json` (P2P servers and a temporary wake key that lasts about 30 minutes) and `eufy-session.json` (your Eufy **access token, not the password**, valid about 30 days), both with restricted permissions. The app renews the key by itself with the token; when the token expires (the log says so) run the command again. Use `--no-session` to skip saving the token (the wake then works only for 30 minutes after each login), or delete `eufy-session.json` to remove access.

## Configuration (environment variables)

| Variable | Meaning |
|---|---|
| `DATA_DIR` | data folder (default `./data`) |
| `HOST`, `PORT` | listen address/port (defaults `127.0.0.1`, `8780`; `0.0.0.0` in the container) |
| `TLS_CERT`, `TLS_KEY` | certificate and key for HTTPS |
| `TRUST_PROXY` | IP address(es) of the reverse proxy, comma separated: `X-Forwarded-*` headers are read only from there (the proxy must also forward WebSockets). `1` = from any sender, not recommended |
| `WEBRTC_CANDIDATES` | `IP:8555` clients use to reach WebRTC |
| `GO2RTC_BIN` | path to go2rtc |
| `INTERNAL_PORT` | loopback port for the Eufy stream (default `PORT+1`) |
| `GO2RTC_HARDWARE` | `1` tries hardware acceleration for the H.264 conversion offered to browsers without H.265 (needs `/dev/dri`) |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | first-start admin |
| `PUSH_ALLOWED_HOSTS` | extra notification services (host names, comma separated) allowed for push notifications, besides those of Chrome/Edge, Firefox, Safari and Windows; for example a self-hosted UnifiedPush/ntfy server |
| `PUSH_SUBJECT` | contact address (`https://…` or `mailto:`) sent to the push services with the server's signature (default: the project page) |
| `CAMAPP_SECRET_KEY` | key that encrypts camera credentials and tokens at rest (generated in `/etc/cam-app.env` by the installer; back it up). `CAMAPP_KEY_FILE` points to a key file instead; `CAMAPP_SECRETS=off` keeps files in clear text |

Microphone (doorbell talk-back) and browser notifications require HTTPS.

## Known limits

- Error messages reported by the cameras themselves (the text after the colon, e.g. a refused-login reason) are translated when they match a known case (refused or timed-out connection, wrong password, too many attempts, path not found…), with the original text kept next to the translation; an unknown device message is shown as the device sends it. Argo's own messages are translated too (it, en, fr, de, es — see `lib/errors-i18n.js`, check with `node tools/check-errors.mjs`).
- Credentials are encrypted at rest, but a program that talks to a camera needs them in clear text in memory (Argo, go2rtc): keep cameras and server on a dedicated network and treat anyone with access to the container as an administrator (see [SECURITY.md](SECURITY.md)). Argo does not put them on command lines, and the secret key is kept away from go2rtc, ffmpeg and smbclient.
- Eufy H.265 cameras (S340): browsers that decode H.265 get the direct stream; the others get an H.264 conversion made by ffmpeg while someone is watching, which uses CPU in the container (`GO2RTC_HARDWARE=1` tries hardware acceleration if `/dev/dri` is available).
- Fire/flood detection is heuristic; recognition accuracy depends on camera quality and thresholds (adjustable in Settings).

See [SECURITY.md](SECURITY.md) and [THIRD_PARTY.md](THIRD_PARTY.md). Licensed under the [MIT License](LICENSE).

## Reporting problems

In the app, **Settings → Report a problem → BUG REPORT** (administrator only) creates a text with the state of the installation and the latest logs, with addresses, passwords and names masked. Read it, then attach it to a [GitHub issue](https://github.com/powerklash/ARGO/issues) with the camera brand and model and what you were doing.

## Support the project

[GitHub Sponsors](https://github.com/sponsors/powerklash) · [Ko-fi](https://ko-fi.com/powerklash) · [Buy Me a Coffee](https://buymeacoffee.com/powerklash)

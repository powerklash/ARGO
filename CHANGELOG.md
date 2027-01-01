# Changelog

From 2026.12.1 on, versions follow the calendar like Home Assistant: `year.month.number` (the number counts the releases of that month, starting at 1). Earlier versions are numbered 0.x.

## 2027.1.1 — 2027-01-01

### Fixed
- Eufy cameras: a camera that disappears without closing its connection (restart, network drop) left the live video hanging forever, shown as offline in Argo while it was online in the Eufy app, until the service was restarted. After 30 seconds without video the connection is now closed, and a new one is opened at the next request.

## 2026.12.12 — 2026-12-29

### Changed
- Events: videos no longer start on their own. Opening the Events page or choosing an event shows the player with its picture, and the video starts when you press play.

### Security
- Hardened the live video proxy and the handling of malformed requests. Updating is recommended.

## 2026.12.11 — 2026-12-26

### Added
- Smart search for people in swimwear or undressed (administrator): searching "swimsuit", "costume", "nudo" and similar words shows the events whose picture was classified that way, so they can be checked and deleted in bulk with the usual confirmation. A button analyses the events that have not been analysed yet; nothing runs on its own and nothing is deleted automatically. It uses an extra local model (CLIP ViT-B/32 image encoder, about 89 MB), which `install.sh` downloads by itself on every update (also from the app) and with `--with-models`; if the download fails the update still succeeds. Running from a checkout: `node tools/get-models.mjs --attire`. No picture leaves the server.

## 2026.12.10 — 2026-12-26

### Added
- Cameras with both Ethernet and Wi-Fi (for example the Reolink E1 family) can have a backup Wi-Fi address next to the main one. Argo uses the cable address while it answers, switches the streams and the camera API to the Wi-Fi address when it does not (checked every 30 seconds), and goes back to the cable as soon as it answers again. The saved camera is not changed. Available for Reolink, Eufy (RTSP), RTSP and ONVIF cameras.

## 2026.12.9 — 2026-12-24

### Fixed
- Camera search: a Tapo camera found without credentials was added as generic ONVIF on port 80 and never connected. The search now recognises Tapo from the realm of its RTSP login request, and any ONVIF camera that does not use port 80 (for example 2020) gets the port it answered on filled in the form.

### Added
- README: a table of the cameras tested so far (Reolink Home Hub and eight Reolink models, Eufy S340, S40 and T84A1, Tapo C210), kept up to date from now on.

### Changed
- Development only: tests also pass on macOS (the backup tests are skipped when `findmnt` or the GNU `realpath`/`stat` are missing, the video import test resolves the real temp path) and no longer leave a real go2rtc running that could take the cameras away from an Argo in use on the same computer. Nothing changes for installations.

## 2026.12.8 — 2026-12-21

### Fixed
- Event clips were skipped when two recordings were already running (the limit was 2 for all cameras), so events from busy cameras such as the two cabled entrance cameras had an image but no video. Up to 6 clips can now be recorded at the same time, a clip that fails to start is retried once, and a skipped or failed clip is written to the log.
- Archive: events whose clip file is already gone no longer block newer events from being archived (the pass now scans the backlog in batches and only real move attempts count against its budget).
- Events: the "Include videos imported from USB" label now comes before its checkbox on one line, and the checkbox is no longer visible all the time.

### Changed
- People, Animals and Vehicles: the Images button of a subject now opens all its images in a pop-up window instead of unfolding them inside the card (remove and move still work from the pop-up).
- Extract 24-hour video moved from Settings to the Timeline (administrator): it uses the day and camera chosen there. The extracted video is now temporary: it stays downloadable for 24 hours, or until another one is requested (the previous file is deleted at once), then it is removed from `data/exports`.

### Added
- New interface design: side rail (bottom tab bar on a phone in portrait) with Live, Recordings, Timeline, Settings and Fullscreen; a status bar with cameras online, main disk free space and ArgoNAS free space (disk figures for administrators only); tile states written out with an icon (live, alert, offline, asleep, stopped, private, connecting), never colour alone; visible keyboard focus, 44 px touch targets and reduced-motion support. Presentation only.
- Settings: a search box at the top filters sections and options by word (all words must match, case and accents ignored).
- Cameras: per-camera "Steady-noise filter for audio" (off / light / strong) that cleans hiss and white noise from the audio of newly recorded event clips (`lib/audio-filter.js`); already recorded clips are not changed. The same filter also cleans the live audio of that camera (go2rtc, a few tens of ms of delay, applied as soon as the camera is saved).
- Video import: the duplicates report now shows the date of the event already stored; Argo's own archive folders are skipped; the folder to import can be chosen from this computer; clips imported from disk older than the archive threshold are archived right after analysis.
- Archive: images and previews of old events are now moved to the archive together with the clip and are still shown in Events and the Timeline (read back from the archive); the backlog already archived is completed too. Deleting or expiring an event also removes its archived files.
- People / Pets / Vehicles: a registered subject now has an "Identify among unknowns" button. It opens a pop-up with the unnamed subjects that look like it (same kind, most similar first, with the similarity), to tick and import under that subject.
- Event player: a strip under the video marks in red where something moves (from the tracked figures, so only events with boxes have it); click a mark to jump there.
- Audio transcription of events (`lib/transcribe.js`, off by default because it stores what people say near the cameras): when an event's video is ready, the speech in it is transcribed on this computer with Whisper (ONNX, run by onnxruntime-web in a low-priority child process; no audio or text ever leaves the machine) and shown to the administrator in the event details, with a button to transcribe again. Settings → Audio transcription has a checkbox to turn it on for every new event (the administrator can always transcribe a single event from its details), the spoken language (Italian by default; English, French, German, Spanish, Portuguese, Dutch, or detected automatically) and the model (`base`, ~77 MB, or the more accurate and slower `small`, ~250 MB). Silence and noise are skipped (no invented sentences), at most 5 minutes of audio per event are transcribed, and the text is stored in a new `transcript` column of the events table. The models are not installed by default: `node tools/get-models.mjs --transcribe[=small]` downloads them (SHA-256 checked) and `deploy/install.sh --with-models` now includes the base one. API (administrator): `GET /api/transcription/status`, `POST /api/events/:id/transcribe`.
- Timeline: right-click a video to open it in Events or (administrator, with confirmation) delete it.
- Timeline: videos that overlap in time are now all shown together (one tile each, also from the same camera); an eye icon on every row of the track list hides or shows that row's videos; a "Hide vehicles" option hides every video with a vehicle.
- Timeline: whole-day picker (date field plus previous/next day buttons) that shows a full day from midnight to midnight.

## 2026.12.7 — 2026-12-19

### Added
- Settings → Extract 24-hour video (administrator, `lib/day-export.js`): pick a day (and optionally one camera) and Argo joins all the videos of that day into a single downloadable MP4, one after the other in time order; videos that overlap in time (for example from different cameras) are still placed one after the other, so the file lasts as long as the videos added together. Clips with different sizes or codecs are brought to 1280×720, 15 fps, H.264, without audio, at low priority in the background (progress and cancel in the page; archived clips are fetched from the archive; unreadable ones are skipped and counted). Only the last extraction is kept, in `data/exports`; the original videos are never touched. API: `POST /api/admin/day-export/start`, `GET .../status`, `POST .../cancel`, `GET .../download`.

### Changed
- Video import: a video whose name, size and date match one already imported is no longer imported again, whatever the folder, the disk or the way it arrived (folder scan or browser upload). The skipped duplicates are listed in a report under the import status.

## 2026.12.6 — 2026-12-18

### Fixed
- Server-screen user: converting an existing user who still had to change the password no longer leaves the server screen stuck on the password dialog; the kiosk can no longer wake battery cameras (that is not view only); its allowed routes are now matched by method as well as path; automatic kiosk sign-ins are limited to 20 per minute; the note in Settings and the changelog now warn that a tunnel or local port forwarding to Argo (`ssh -L`, IDE forwarding) also looks like the server's own screen. The Donate button tooltip no longer talks about a banner.

### Changed
- Donate button: next to each QR code the link is back and clickable (opens in a new tab); on the server's own screen (localhost, where there is no way back) it stays plain text and only the QR codes are meant to be scanned. The "I donated: hide it" button is removed: the Donate button is always shown to administrators.

## 2026.12.5 — 2026-12-16

### Added
- Server-screen user ("kiosk"): in Settings → Users an administrator can mark a user (role "user") as "Server-screen user (view only)". When Argo is opened on the server's own screen, the login page signs that user in by itself, without a password (`POST /api/auth/kiosk`), and does it again whenever the session expires, so the monitor of the host never asks for a login. The request must come from loopback with no reverse proxy configured (`TRUST_PROXY` unset), no proxy headers, a `localhost`/`127.0.0.1`/`[::1]` site name (against DNS rebinding) and no cross-site `Sec-Fetch-Site`; so do not combine a kiosk user with a reverse proxy on the same machine. That user never signs in with a password, always has view-only access to its cameras whatever level is assigned, and the server refuses it everything except the cameras, the settings read by the interface and the live status stream (no events, event images or clips, timeline, journal, notifications or password change); there is a single kiosk user; and anyone with access to the server itself (a local account or process) can obtain that view-only session; the interface hides those buttons. Without such a user nothing changes.

### Changed
- Donate button: instead of opening external links (which cannot be left again on the server's own screen), it shows the QR codes of the three sponsor pages to scan with a phone. The QR codes are static SVG files in `public/qr/`, so they also work offline.

## 2026.12.4 — 2026-12-14

### Added
- Settings → Home Assistant → "Show Argo inside another page": administrators can list the addresses (e.g. a Home Assistant "Webpage" card) that may embed Argo in a frame; an address without `http://`/`https://` allows both. They go into `frame-ancestors` of the Content-Security-Policy (and `X-Frame-Options` is dropped for them); empty keeps the previous behaviour (no site can frame Argo). Invalid addresses are refused. When embedding is enabled and Argo is served over HTTPS, the session cookies are `SameSite=None; Secure` so the login works inside the frame; over plain HTTP they stay `SameSite=Strict` (works only if Argo and the embedding page share the same host name or address, ports aside).

### Changed
- Development only: the repository now carries project notes and tooling for Claude Code (`CLAUDE.md`, hooks, release/deploy/diagnosis skills, review subagents, an optional automatic security review of sensitive pull requests). Nothing changes for installations.

## 2026.12.3 — 2026-12-11

### Added
- Top bar: when Argo is opened on the server's own screen (localhost), it shows "address:port" to open Argo from other devices (`GET /api/host-info`; nothing is shown to devices already on the network or behind a reverse proxy).
- Events: a button to sort the list from newest or from oldest (the choice applies to the filtered list too; `order=asc` on `GET /api/events`).
- Events → "Videos with nothing detected" (admins): lists motion-only events with no person, animal, vehicle or plate recognised, in selection mode, so they can be kept (do nothing) or deleted (with the usual confirmation, never automatic). Videos imported from USB are left out unless "Include videos imported from USB" is ticked (`empty=1`, `imported=1`).
- Update from GitHub: every evening Argo checks the newest `vYYYY.M.N` tag of the repository (`lib/updates.js`; also at start-up if the last check is older than 20 hours; silent when offline; can be turned off in Settings → Updates). Administrators see a "New version …" button in the top bar that shows the release notes and, after confirmation, updates Argo. The app only leaves a request with the tag it found; the root service `argo-update` (path unit `argo-update.path`, installed by `install.sh`, also usable by hand as `argo-update vYYYY.M.N`) re-validates it, downloads that tag from `github.com/powerklash/ARGO`, backs up app, configuration, service files and database (`/var/lib/argo-update/backups`, last 3 kept), runs the new `install.sh --update`, checks the service answers and otherwise restores the backup. Never updates by itself.
- Vehicles are now recognised (and their images learned) only when the whole vehicle is in view: a vehicle cut by the image edge, or smaller than 1% of the image, no longer creates or feeds a vehicle subject (the event is still flagged as a vehicle event). Too many small, unusable pieces were being recognised.
- People → Vehicles → "Check vehicles": a background check of the images already learned; those that, re-detected on the event image, would now be cut off or too small are listed and, after confirmation, removed (named vehicles are never deleted) and the events re-analysed with the new rule. The progress fills the button.
- Auto recognition now also for named **pets and vehicles** (People → Pets / Vehicles), same switch as for people: with at least 8 confirmed images, an animal or vehicle that looks like this one slightly below the similarity threshold (up to 0.03 below, no other named one almost as close) is assigned without the "Looks like X. Same one?" question. Such matches link the event to the subject but are not stored as new reference images, so the subject cannot drift.

### Changed
- "Check faces", "Check vehicles" and "Check pets" now sort out the images instead of only deleting them. Every profile is compared with the majority of its own images (median similarity, so a few wrong ones do not skew it): an image that looks like another profile is moved there if that profile exists, otherwise into a new unnamed subject among the ones to identify (one per profile it came from); images that are unusable (side views and blurry faces, cut-off or tiny vehicles, pet images showing a person) are still removed. Nothing changes until you confirm, and the question tells how many images are moved and how many removed. Events are kept.
- People → Pets → "Check pets (remove people)" now works like "Check faces" and "Check vehicles": it runs in the background and the progress fills the button ("N of M"), instead of a separate bar.
- People → "Check faces": the progress now fills the button itself, with "N of M" inside it, instead of a separate bar.
- "Check faces" also flags a face that is closer to another named person's centroid than to the centroid of its own person's other faces (margin 0.03), or that barely resembles it (below 0.2). Each person's profile is cleaned first (`personCore` in `lib/face-match.js`: far faces are left out and the average is recomputed a few times), so a group of wrong faces that look alike no longer pulls the profile or hides itself. Nothing is removed without the confirmation.
- `node tools/face-centroids.mjs Name…` (read-only) lists, for the given people, each face's similarity to its own cleaned profile and to the closest other person's, and whether "Check faces" would flag it.

## 2026.12.2 — 2026-12-11

### Changed
- Eufy wake key: when the renewal of the key that wakes battery cameras fails, the log now shows the line with the error instead of the last line of Node's output ("Node.js v22.x").
- Face matching is more robust (`lib/face-match.js`): each known person is scored on their two best samples instead of the single closest one, so one wrong or blurry sample no longer pulls other faces in. If another person *with a name* also scores above the threshold and is closer than 0.03, the face is not assigned (people still without a name do not count: they are often the same person split in several): it becomes a new unnamed subject with the closest person suggested for merging.
- A face that matches nobody is no longer turned into a new person when it is blurry or turned away (`lib/face-quality.js`: sharpness of the aligned face and head turn from the five landmarks); it is skipped and the reason is written to the log. A blurry or turned-away face that does match a known person still links the event to that person, but its fingerprint is not stored as a new sample, so it cannot worsen later comparisons.
- `node tools/face-check.mjs [threshold]` (read-only) replays the old and the new rule on the faces already stored for named people and counts right, wrong, unmatched and ambiguous assignments.

- People are now identified only from frontal, sharp, confident faces: a face turned away, blurry or with low detector confidence no longer links an event to a person, creates a person or becomes a sample (the event stays in the general search as a person event). The head-turn limit is stricter (0.45 → 0.35).
- A face that matches a *named* person only slightly above the threshold (less than 0.08 over it) links the event but is not stored as a new sample, so people with mixed faces (e.g. couriers) stop growing on their own.

### Fixed
- People tab: moving or removing an image now refreshes the counts and thumbnails of every card (a card could show "0 faces / no image" while its image list showed one).

### Added
- Eufy live view with the cameras' current start command (`lib/eufy-start.js`): recent cameras without a HomeBase (SoloCam, wired Eufy cameras) refused the old start forms (the Eufy log said "invalid account" or "invalid parameter") or hung up after a few seconds. The first start is now the form used by the current app (command 1700, encrypted with the serial+DID key, stream 11), then the two older forms every 5 seconds until video arrives. While the session is open Argo sends a keep-alive command (1139) every 5 seconds and, if the video stops for more than 10 seconds, sends the start again: without it a battery SoloCam hung up about 10 seconds after the first picture. Tested on a SoloCam (event clip recorded live, 24 s at 1280x720) and on two wired cameras (2048x1536). The scheme was learned from the MIT-licensed project mscodemonkey/eufy-mega-security.
- Eufy login must be the administrator's: the cameras reject the start of the video if Argo is logged in to Eufy with an account the camera is only shared with. The log now says so once per camera (`tools/eufy-login/admin-check.mjs`, one cloud request, no ids printed); the fix is to sign in again from Settings with the account that owns the cameras. Documented in the README.
- Eufy P2P sessions keep a short trace (commands sent, replies received with their result code, packets per channel, when the camera closed it; shapes and numbers only, never values) and write it to the log when a session ends without video (at most once every 10 minutes per camera, with the number of identical ones skipped, because a camera that sends no video is retried all the time) or when video starts, to see which step a camera refuses.
- Eufy push notifications: the event image in the new `v8_eufysecurity:` format (recent cameras such as the SoloCam T8170, which showed "no image") is now decrypted with the account's elliptic key (`ecc_private_key` of the cipher named in the image header, asked to the Eufy cloud once per cipher; P-256 key wrapping plus AES-256-GCM). The scheme was learned from the MIT-licensed project mscodemonkey/eufy-mega-security (`lib/eufy-v8-image.js`, rewritten, with a test). Not tested on a real camera yet.
- Battery Eufy cameras (e.g. SoloCam): on a push event Argo wakes the camera at once and records the configured clip length live (not the original footage; uses battery; at most once a minute per camera, retried up to 3 times because the camera often closes the session while it is still recording the event; suspended for 6 hours after 3 events in a row without success, to spare the battery) and takes the event image from the clip when the notification had none; afterwards it asks the camera for the original clip from its internal storage (local P2P via `tools/eufy-login/download.mjs`) and, if it arrives, the original replaces the live one. Most models do not accept that request (tested on two: the camera does not answer or refuses the command), so the live clip is what stays. Turned off with the clip length set to 0.
- People tab → "Check faces": background check of the stored faces of named people (side views, blurry, doubtful, mixed with another person), with a confirmation before removing them. Events are kept.
- Auto recognition per person (People → People): once a named person has at least 8 confirmed images, a switch lets Argo assign to them, without the "Looks like X. Same one?" question, the faces that look like them even slightly below the similarity threshold (up to 0.04 below) and are not within 0.03 of another named person. Such faces link the event to the person but are not stored as new reference images, so the person cannot drift. The server enforces the minimum; switching off or dropping below 8 images disables it. Faces only (pets and vehicles unchanged).
- Per-camera alerts: in a camera's settings, "Alerts for this camera" lets you choose, for each event type (person, vehicle, pet, face, package, motion, doorbell), "Same as general settings", "Always alert" or "Never alert". The camera's choice beats the general ones: with "person alerts" on in the app but "Never alert" on a camera, that camera sends no person alert (push notification, red flash, pop-up; for the doorbell also the chime and ring pop-up); "Always alert" turns the alert on even for devices that did not tick that type. A device that excluded the camera, a silenced subject and the camera's own "Red flash and notifications" switch still apply. Fire and flood always alert. Stored as `notify` in `cameras.json`.
- Smart search in the activity log: a search box at the top of the banner that understands a free phrase, entirely locally (no language model, no external service), in Italian, English, French, German and Spanish. It recognises cameras by name ("gate"), event kinds and subjects (person, vehicle and its type or colour, pet, package, doorbell, fire, flood), recognised people by name (administrator only), plates, system alerts ("alerts", "battery", "offline", "disk space", "backup", "certificate", "errors"), and time references ("yesterday", "last 3 days", "15/01/2025", "after 18", "between 8 and 12", "evening"). Examples: "gate person yesterday", "white car after 18", "battery". The recognised criteria are shown as chips under the box; a phrase with nothing recognisable says so instead of listing everything. `GET /api/journal?q=...` applies the same visibility rules as the plain log.
- Settings → Import videos from an external drive (administrator, `lib/video-import.js`): pick a mounted drive (see "USB drives", or any folder under `/mnt`, `/media`, `/srv`), a folder and optionally a camera, check how many videos are new, and import. Every video becomes an event like those Argo records: it is copied into Argo's data folder (MP4/MOV as they are, other formats converted to MP4), gets a snapshot and a light preview, goes through the same analysis (people, faces, vehicles, boxes in the clip) and shows up in search, the activity log and the Timeline. The event date is the recording date stored in the video (`creation_time`), otherwise a date and time found in the file name (`20240301081805`, `VID_20240301_081805`, `2024-03-01_08-18-05`), otherwise the file date; the events selection has "Date from file name" to fix videos already imported with the file date. Files on the drive are never changed, symbolic links are not followed, a file already imported (same path, size and date) is skipped on later runs, and the import stops when free space gets low. Without a camera the videos go to an "Importato" (imported) source that only administrators see; imported events carry an "Imported" tag, and in the events list administrators can select them and move them to an existing camera (so videos from the same area line up), or ask for a whole-video analysis (frames sampled along the whole video, about one every 5 s, up to 40: people and faces, animals, vehicles type/colour/ID, boxes in the clip). Limits: 5000 files per run, 8 GB per file. A drop box in the same section also imports one or more videos dragged from the computer that runs the browser (or picked with a click): they are uploaded one at a time (`POST /api/admin/import/upload`, up to 60 minutes per file), go through the same steps and are skipped if already imported (name, size and date).
- Videos dragged into Settings → Import are now queued app-wide: a badge at the bottom right shows the overall percentage, and clicking it opens the list of operations (stop / clear). You can close Settings or change screen while uploading; closing or reloading the page still stops the upload, so the browser asks for confirmation.

### Fixed
- Pets: people were being recognised as cats or dogs. Object detection now keeps, at each point of the image, only the single most likely class (as YOLOX is meant to), and a "pet" box that coincides with a person box is dropped. New button "Check pets (remove people)" in People → Pets (`POST /api/persons/pets/audit`) re-checks the saved images of existing pets, removes the ones showing a person (named pets are never deleted) and re-analyses the affected events.
- Event detail: the buttons and tags under an event (subjects, re-analyse, camera picker, download link, box, delete) are spaced out instead of sitting against each other.
- Recognised subjects: the "Images (N)" button under a subject can now collapse the images again (they opened but never closed, because the grid layout overrode the hidden state).
- Dragging videos into the import box did nothing (they stayed "waiting"): a name clash in the page code broke every upload, and the file chooser showed up inside the box. Fixed; a failed upload now shows its error on its line.
- Events search: a year on its own (`2024`), a month with its year (`marzo 2024`, `03/2024`, `2024-03`) and a month on its own (the last one that has passed) now filter by that period; before, only full dates and "last N days" worked, so searching `2024` found nothing.
- Messages shown at the bottom left ("deleted", "camera changed", "date fixed"…) were hidden behind the open Events window, so actions like "Date from file name" looked like they did nothing. They now show above windows, and "Date from file name" moves the videos in the list at once and writes its result next to the buttons.
- Imported videos: the date and time read from the file name (`20240301081805`) is now taken in the time zone of the browser that starts the import, upload or "Date from file name" action (the server runs in UTC, so camera local times came out 1 or 2 hours off).
- Timeline: videos imported without a camera ("Importato") now show up for the administrator (they were missing because Timeline only listed real cameras).
- Videos imported from an external drive are never removed by the automatic clean-up of old events (they carry the date they were shot, often years ago, so the retention period deleted them at the next restart or daily run); delete them by hand.
- Activity log: the Node.js "ExperimentalWarning: SQLite is an experimental feature" message (and its "Use `node --trace-warnings`" line) no longer shows up as an error at every restart. It came from the child process that computes the boxes around people and vehicles in event clips, whose output was copied into the log as errors; the child now starts with the warning disabled and Node warnings are filtered out of its output.
- A snapshot that could not be taken for an event ("timed out") is now a warning, not an error: the event is saved anyway, only without the picture.


### Changed
- Eufy push notifications: the log now records the shape of the data that could allow downloading the clip from a battery camera (field names, file path pattern with digits and letters masked, cipher id, storage type), and the first 24 bytes of a thumbnail that cannot be decoded (new `v8_eufysecurity:` format). No values or secrets are logged.
- Settings → Notifications: the "Do not notify me about these recognised subjects" list is now a collapsible section (closed by default, shows how many are muted) with a search box, so it stays manageable with many faces.


### Security
- `install.sh` (installation and `--update`) now sets the permissions of `/opt/cam-app`: owned by root, directories 755, files 644 (executable only where needed: `bin/go2rtc` and the scripts in `deploy/`), nothing writable by group or others. Packages prepared on Windows arrive with wide permissions (for example `lib` 777, `server.js` 666), which would let the service user change its own code. The service writes only in `/var/lib/cam-app`.

## 2026.12.1 — 2026-12-04

### Security
- The secret key (`CAMAPP_SECRET_KEY`) and the first-start admin password are no longer passed to go2rtc, ffmpeg, ffprobe and smbclient (a test checks every start of those programs).
- `/etc/cam-app.env` is now `root:root 600` (installer, `--update` and restore): systemd passes it to the service, which does not need to open it, so programs started by the service cannot read the secret key from the file.
- Hardening drop-in for `cam-app.service` (no core dumps, `ProtectProc=invisible` so the service cannot see other users' processes, read-only `/usr` and `/etc`, no kernel/cgroup tuning, no setuid, `LockPersonality`). If the system cannot apply it and the service fails to start, `install.sh` removes it and restarts the service without it, with a warning.

### Added
- Activity log: a banner floating on the left of the grid (collapsible, with an unread counter and filters for events, motion and alerts) that lists events and system alerts as plain text lines, newest first and grouped by day. A line that has an event opens it (also an old one that is not in the most recent list). It is fed by the real-time channel and by `GET /api/journal` (a user sees only the cameras they can watch, without the names of recognised people or vehicles and without system alerts).
- System alerts (`lib/alerts.js`, Settings → System alerts, administrator): low free space on the data disk and on the archive disk (free GB and free %, with a 25% margin before an alert closes), camera offline after a wait (Reolink from the hub's state, battery cameras from the last reading, others with a TCP check; asleep battery cameras and cameras with alerts turned off never count) and back online, low battery, archive unreachable, backup failed or outdated (only where the backup service is installed), HTTPS certificate expiring (14 days, critical at 3) and generic errors taken from the program's log (the same error at most every 30 minutes, 12 an hour, credentials and addresses masked). Each condition is one row that is marked resolved when it ends; rows survive a restart and are kept for 60 days.
- Push notifications on phone and PC (Web Push, `lib/webpush.js`, `lib/notify.js`, Settings → Notifications on phone and PC, every user): no library and no account; the message is encrypted for the device (RFC 8291, checked against the RFC's own example) and signed with a VAPID key kept encrypted in `push-vapid.json`. Each device chooses its event types (default: person, vehicle, pet, package, doorbell, fire, flood), the cameras to leave out, the system alerts (administrator: on by default, all but generic errors; other users: off by default, they can pick only offline/online/battery of the cameras they can watch) and, for the administrator, recognised people, pets and vehicles to ignore **by name**: an event is silent only if all its recognised subjects are muted. A motion event that the analysis turns into a person still reaches devices that asked for motion; devices that depend on the recognition wait for it (up to 25 s), the others are notified at once. One notification per device, camera and type every 30 s (fire, flood and doorbell are never held back). The text is translated into the device's language; names of recognised people are shown only to the administrator. Tapping a notification opens the event (`/?event=ID`) or the log. Service worker `/sw.js` (no cache, no request interception). Closing all of a user's sessions and signing out remove that browser's subscription; at most 20 devices per user.
- Push endpoints are limited to the browsers' own services (`fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`; `PUSH_ALLOWED_HOSTS` adds more) over HTTPS on port 443, never IP addresses or local names: a subscription cannot make the server call the home network. `PUSH_SUBJECT` changes the contact address in the VAPID signature.
- Zoom with the mouse wheel on a live camera tile (digital, up to 8×, around the pointer), drag to move, Esc or the "N×" button to go back; it survives a change of stream quality. With the scrolling layouts only the selected or enlarged camera zooms.
- New README banner.
- Settings → Network archive: with a folder destination it shows the archive disk's free and total space (and the days left at the current pace), warns when the folder is on the same disk as Argo's data, and lists the disks the CT sees mounted (for example a USB disk attached from Proxmox) to pick from instead of typing the path. SMB and WebDAV do not report free space. Sizes above 1 TB are shown in TB.
- USB drives from Settings (administrator) or with `argo-usb`: lists the USB sticks and external drives plugged into the computer (partitions of USB/removable disks with ext4, XFS, Btrfs, exFAT, NTFS or FAT, never the system disk) with a **Mount** / **Unmount** button. Mounted in `/mnt/usb-<label>` with `nosuid,nodev,noexec` (an `Argo` folder owned by the app on ext4/XFS/Btrfs, which the archive's folder list proposes); nothing is mounted automatically, drives must be mounted again after a restart. Same request-file + root-service pattern as backups (the partition is chosen from what `lsblk` shows, never from a path). Not available in containers. Installed and enabled by `install.sh` where it can work (`USB_HELPER=1`, `argo-usb.path`).
- Change the IP address from Settings → Network (administrator) or with `argo-netconfig`: automatic (DHCP) or fixed address, mask, gateway and DNS for the wired card, with `ifupdown` or `systemd-networkd`. Only private addresses (10.x, 172.16–31.x, 192.168.x) so the HTTPS certificate keeps working; `WEBRTC_CANDIDATES` follows the new address and the restart renews the certificate. The change stays pending until it is confirmed from the new address; without confirmation (or after a restart) the previous settings come back by themselves. The request goes through a root service that validates it again (same rules as the server), refuses cards with bridges, VLANs, bonds, Wi-Fi or `up`/`down` commands, and is not offered in containers or with NetworkManager. Not tested on real hardware yet.
- Messages that come from cameras or the network (refused/timed-out connection, wrong password, too many attempts, session expired, path not found, busy device, certificate…) are translated in the 5 languages, with the original text kept after the translation; unknown messages are shown as sent.
- Cameras that stream H.265 (Eufy S340): browsers that cannot decode H.265 now get an H.264 conversion made by ffmpeg through go2rtc while someone is watching (`<camera>_main_h264`, `_sub_h264`), instead of a black tile. `GO2RTC_HARDWARE=1` tries hardware acceleration.

## 0.4.0 — 2026-12-03

### Added
- Backup and restore: `argo-backup` writes an encrypted copy (AES-256, PBKDF2) of the configuration (cameras and credentials, settings, database, recognised faces, the secret key in `/etc/cam-app.env`, the certificates) to an external device, with rotation, `--require-mount` and a daily systemd timer (`argo-backup --setup`); `argo-restore` brings everything back on a new machine, keeping what was there before. `install.sh` installs both.
- Settings → Backup (administrator): result of the last backup, "Back up now", destination (mounted devices under `/mnt`, `/media`, `/srv`), copies to keep, schedule (off / daily / weekly at a time), first-time encryption password (can be generated), list of copies and restore with the password. The app, which has no privileges, only leaves a request file; a systemd path unit runs `argo-backup --request` as root, which validates every field (destination resolved and restricted to those folders on an external mount, times and days from fixed lists, copy to restore by name inside the configured destination, password never logged) and writes the result to `/var/lib/argo-backup`.

### Changed
- `install.sh` also installs `argo-backup` and `argo-restore` in `/usr/local/bin`, the `argo-backup` timer (off until configured), the request service and path unit used by Settings, and `BACKUP_HELPER=1` in `/etc/cam-app.env`. After updating, configure the backup once from Settings → Backup (or `argo-backup --setup --dest <folder>`).

## 0.3.3 — 2026-12-02

### Security
- Sign-in page: the page to return to after signing in (`next`) could point to another site by using a tab character; now only pages of this site are accepted.
- Per-account sign-in limit: the count no longer resets every 15 minutes, and a successful sign-in no longer resets it; it clears after 24 hours without failures, so a continuous attack stays at about 100 attempts a day. The browser a user already signed in from is exempt from this wait (signed "known device" cookie): an attack can no longer lock the owner out.
- New local certificate authorities have name constraints: they can only sign for private addresses and local names. Authorities created before: `install.sh --update --renew-ca` (then reinstall it on the devices).
- Eufy sign-in tool: exact dependency versions, installed with `npm ci --ignore-scripts`; the tests also check the dependencies for known serious vulnerabilities.
- `install.sh` checks the signature of the Node.js checksums with the Node.js release keys.

### Changed
- `install.sh --update`: updates the app, Node.js (latest of the same major line), the system packages and the service, keeping data, configuration, the HTTPS choice and the Eufy tool.
- Installs without the systemd runtime folder no longer leave a temporary folder behind at every restart.
- Example IP addresses in the tests and messages.

## 0.3.2 — 2026-12-02

**Security fixes: updating is recommended.**

### Security
- Open live video and event streams are closed as soon as access ends: logout, expired or revoked session, user disabled or deleted, role or password changed, camera access removed.
- The direct WebRTC offer through the video proxy is blocked: video goes only through the WebSocket that the server tracks (the interface already used only that).
- With privacy mode on, a camera's last image is neither stored nor shown, and the one already saved is deleted.
- Home Assistant locks and covers can be operated only by administrators by default; a checkbox on each icon changes it.
- Login attempts are also limited per account (a growing wait after 10 failures, from any address); IPv6 addresses are counted per /64 network; password checks run in a bounded queue.
- `TRUST_PROXY` now takes the IP address of the reverse proxy, and only the address added by the proxy in `X-Forwarded-For` counts. `TRUST_PROXY=1` still works, with a warning in the log.
- Clips are fetched from the network archive only when the database says they are archived, at most two at a time.
- `install.sh` verifies the SHA-256 checksum of the go2rtc download.

### Fixed
- Imported videos: the date and time read from the file name (`20240301081805`) is now taken in the time zone of the browser that starts the import, upload or "Date from file name" action (the server runs in UTC, so camera local times came out 1 or 2 hours off).
- Dragged-in videos with no recording date in the file nor in its name got the date the file was copied; use "Date from file name" (events selection) to fix those whose name has a date.
- Timeline: videos imported without a camera ("Importato") now show up for the administrator (they were missing because Timeline only listed real cameras).
- Videos imported from an external drive are never removed by the automatic clean-up of old events (they carry the date they were shot, often years ago, so the retention period deleted them at the next restart or daily run); delete them by hand.
- The "original from the hub" download returned the event data instead of the video.
- A request on an unknown sub-path of a camera could update or delete the camera (administrators only).
- The hour filter in the event search now works correctly with paging.

### Changed
- API routes are declared in one table, each with its permission (`lib/router.js`); a test checks every route for every role.
- Interface files are kept in memory, compressed, with ETag: pages reload faster.
- The installed version is shown at the bottom of Settings (administrator only).

## 0.3.1 — 2026-12-01

- **Bug report** button at the bottom of Settings (administrator only): a text with the state of the installation and the latest logs, with addresses, passwords, keys and names masked, to review and attach to an issue.
- Fixed: a frozen video in the floating window is reconnected while the app is minimised.

## 0.3.0 — 2026-12-01

**This release fixes security problems present in 0.2.0: updating is recommended.**

### New
- **Timeline**: clips laid out like in a video editor, one track per camera. Choose the time range and the cameras, zoom with the mouse wheel (Shift + wheel scrolls), drag the red playhead. Cameras active at the same moment play beside the main view; double click a view for full screen. Speeds from slow motion (−4×, −2×, −1.5×) through normal (0) to fast (+1.5×, +2×, +4×).
- **Recording exclusions per camera**: choose which event types a camera does not record (for example a doorbell that keeps people, pets and vehicles but not plain motion). Fire and flood are always recorded.
- **Recognition visibility sliders**: how much of a face, pet or vehicle must be visible before it is recognised (5 levels each).
- **CPU and memory** of the Argo container in the top bar (administrator only).
- **Named subjects are coloured** by type: people, pets, vehicles.
- Click a recognition image to enlarge it.
- Donation button (administrator only, can be hidden).

### Security
- Fixed a path traversal in the media routes and a crash caused by a crafted `Range` header.
- Users who are not administrators no longer receive private recognition data.
- Setting a camera's last image now requires the *control* permission.
- API errors no longer expose internal details.
- Deleting events also deletes the related biometric data.

### Changed
- Recognition models run in a separate thread, so the interface stays responsive during analysis.
- Excluded motion is classified before being stored, so unwanted events are never written to disk.
- Faster event and recognition queries; Reolink hub import is safer and stops when disk space runs low.
- Animals can be merged across species (for example a dog recognised once as a cat).

### Fixed
- Imported videos: the date and time read from the file name (`20240301081805`) is now taken in the time zone of the browser that starts the import, upload or "Date from file name" action (the server runs in UTC, so camera local times came out 1 or 2 hours off).
- Dragged-in videos with no recording date in the file nor in its name got the date the file was copied; use "Date from file name" (events selection) to fix those whose name has a date.
- Timeline: videos imported without a camera ("Importato") now show up for the administrator (they were missing because Timeline only listed real cameras).
- Videos imported from an external drive are never removed by the automatic clean-up of old events (they carry the date they were shot, often years ago, so the retention period deleted them at the next restart or daily run); delete them by hand.
- Live streams that stop advancing are reopened automatically.
- False fire/flood alarms no longer create permanent blind zones: they expire and can be forgotten.
- Registered subjects missing from the *Merge with* list.
- Failures that were silently ignored are now logged.

### For developers
- Automated tests (`npm test`) and a GitHub Actions workflow.

### Updating
Build a new package and run the installer again (see the README). Data in `/var/lib/cam-app` is kept; take a snapshot or backup first.

# UI design preview

`public/ui-preview.html` (with `public/ui-preview.js`) is a static mock-up of the proposed main interface: live grid, single camera with 24-hour timeline, recordings archive and status. It uses placeholder data only, no external fonts or CDNs, and does not call the API.

The app serves it at `/ui-preview.html` for logged-in users. It can also be opened directly from the file system. The "Show state" menu at the top switches between mixed camera states, loading, empty archive and ArgoNAS unavailable.

---
name: nuovo-messaggio
description: Add a new user-facing text to Argo in all five languages (it, en, fr, de, es): a server error message (lib/errors-i18n.js) or an interface label (public/i18n*.js), with a test. Use when adding or changing error messages or UI text.
---

# Add a user-facing message (or UI text) to Argo

Argo speaks five languages: Italian (default and the language written in the code), English, French, German, Spanish. A missing translation is a bug: `npm test` fails for error messages, and a missing key in the interface falls back to English, which looks wrong to Italian users.

## A. Server error message (`HttpError`, `new Error`, `new AuthError`)
1. Write the message **in Italian** at the throw site, as plain text or a template literal: `throw new HttpError(400, 'Nome non valido')`, or with a variable `` throw new HttpError(400, `Disco ${name} non trovato`) `` (the checker reads each `${…}` as `{1}`, `{2}`…). Never build the sentence by concatenation (`'a' + b`): the checker cannot see it.
2. Add one row to `ROWS` in `lib/errors-i18n.js`, in the matching section, with exactly five entries in the order `[it, en, fr, de, es]`. The Italian entry must be identical to the code, with each variable written `{1}`, `{2}`… (same count and order in all five languages). Typographic apostrophes (’) are fine in fr/de/es; escape or switch quotes for the apostrophes inside single-quoted strings.
3. Run `node tools/check-errors.mjs`: it lists any message of `server.js` and `lib/*.js` without a row; it must print "Tutti i messaggi hanno una traduzione". Text that arrives from cameras or the network is handled by `DEVICE_ROWS` (regular expressions), not by `ROWS`.
4. `test/errors-device.test.js` already checks that every row has five languages and that Italian maps to itself. If the error is raised by new behaviour, also add a test for the behaviour in `test/` (assert the status and the Italian message; with `localize(msg, 'en')` you can assert the English).

## B. Interface text (labels, buttons, toasts, confirmations)
1. Find the file that owns the screen: `public/i18n.js` (main interface), `i18n-panel.js` (settings and people), `i18n-journal.js`, `i18n-push.js`, `i18n-update.js`. For a new area create `public/i18n-<area>.js` starting with `import { add } from './i18n.js';` and import it from the page script that uses it (as `public/update.js` does with `./i18n-update.js`).
2. Add `'area.key': ['it', 'en', 'fr', 'de', 'es']` to an `add({ … })` block. Variables are named placeholders such as `{n}` or `{v}`, replaced by `t('key', { n: 3 })`, and must be identical in all five entries. Keys are lowercase, dotted, grouped by area (`upd.banner`).
3. In scripts use `t('area.key', vars)` from `public/i18n.js` instead of a hard-coded string. In HTML use `data-i18n`, `data-i18n-title` or `data-i18n-placeholder` (the element keeps the Italian text as content).
4. Check by loading the page in two languages (the language comes from the `X-Lang` header or the browser) and look for raw keys or untranslated Italian.

## Final checks
- `npm test` (includes `check-errors.mjs`).
- No private IPs, hostnames or personal names in any example text.
- For a wider review of texts you changed, use the `i18n-checker` subagent.

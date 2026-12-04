// Rotte delle notifiche push (iscrizione di un dispositivo, scelte, prova). Ogni utente gestisce solo i propri dispositivi.
import * as db from './db.js';
import * as webpush from './webpush.js';
import * as notify from './notify.js';
import { langOf } from './notify-text.js';

const MAX_DEVICES = 20; // iscrizioni per utente

export function register(api, { json, readBody, HttpError }) {
  const own = (user, endpoint) => {
    const sub = typeof endpoint === 'string' ? db.getPushSub(endpoint) : null;
    return sub && sub.userId === user.id ? sub : null;
  };

  // Chiave pubblica del server: serve al browser per iscriversi.
  api.get('/api/push/config', 'user', ({ res }) => json(res, 200, { publicKey: webpush.publicKey() }));

  // Questo browser è già iscritto? Con quali scelte?
  api.post('/api/push/state', 'user', async ({ req, res, user, isAdmin }) => {
    const sub = own(user, (await readBody(req)).endpoint);
    return json(res, 200, sub ? { subscribed: true, prefs: sub.prefs, lang: sub.lang } : { subscribed: false, prefs: notify.defaultPrefs(isAdmin) });
  });

  // Iscrive il browser (o ne aggiorna le scelte).
  api.put('/api/push/subscription', 'user', async ({ req, res, user, isAdmin }) => {
    const body = await readBody(req);
    const { endpoint, keys } = body.subscription || {};
    if (!webpush.endpointAllowed(endpoint)) throw new HttpError(400, 'Servizio di notifiche non riconosciuto');
    if (!webpush.keysValid(keys?.p256dh, keys?.auth)) throw new HttpError(400, 'Iscrizione non valida');
    if (!own(user, endpoint) && db.countPushSubs(user.id) >= MAX_DEVICES) throw new HttpError(409, 'Troppi dispositivi iscritti: toglierne qualcuno');
    const prefs = notify.sanitizePrefs(body.prefs, { isAdmin });
    db.upsertPushSub({ userId: user.id, endpoint, p256dh: keys.p256dh, auth: keys.auth, prefs, lang: langOf(body.lang) });
    return json(res, 200, { subscribed: true, prefs });
  });

  // Toglie l'iscrizione di questo browser.
  api.del('/api/push/subscription', 'user', async ({ req, res, user }) => {
    const { endpoint } = await readBody(req);
    return json(res, 200, { removed: typeof endpoint === 'string' && db.deletePushSub(endpoint, user.id) });
  });

  // Notifica di prova a questo browser.
  api.post('/api/push/test', 'user', async ({ req, res, user }) => {
    const sub = own(user, (await readBody(req)).endpoint);
    if (!sub) throw new HttpError(404, 'Dispositivo non iscritto');
    const r = await notify.sendTest(sub);
    return json(res, 200, { ok: r.ok, status: r.status, gone: r.gone });
  });
}

// Notifiche push su telefono e PC: decide chi avvisare per un evento o un allarme di sistema e le spedisce (lib/webpush.js).
//
// Ogni dispositivo iscritto ha le sue scelte (`prefs`):
//   kinds       tipi di evento che vuole (persona, veicolo, animale, volto, pacco, movimento, campanello, incendio, allagamento)
//   excludeCams telecamere da cui non vuole avvisi
//   muted       soggetti riconosciuti (persone, animali, veicoli, per nome) di cui non vuole avvisi; solo amministratore
//   (sopra a tutto: le scelte per telecamera, cam.notify, vedi lib/cam-notify.js: «off» comanda su queste, «on» le supera)
//   alerts      allarmi di sistema che vuole (spazio, telecamera offline…); gli altri utenti solo quelli delle proprie telecamere
// Un evento che riguarda solo soggetti silenziati non avvisa; basta uno non silenziato (o uno sconosciuto) per avvisare.
// Il riconoscimento gira dopo il salvataggio: se serve a decidere (soggetti silenziati, movimento che può diventare
// persona) la notifica aspetta il suo esito, al massimo per RECOGNISE_WAIT_MS.
import { bus } from './events.js';
import * as db from './db.js';
import * as auth from './auth.js';
import * as webpush from './webpush.js';
import { getSettings, ALERT_TYPES } from './settings.js';
import { eventText, alertText, tr, langOf } from './notify-text.js';
import { override } from './cam-notify.js';

export const PUSH_KINDS = ['person', 'vehicle', 'pet', 'face', 'package', 'motion', 'visitor', 'fire', 'flood'];
const CAM_ALERTS = ['cam-offline', 'cam-online', 'battery-low']; // gli altri allarmi di sistema sono solo per l'amministratore
const DEFAULT_KINDS = ['person', 'vehicle', 'pet', 'package', 'visitor', 'fire', 'flood'];
const DEFAULT_ALERTS = ['disk-host', 'disk-archive', 'cam-offline', 'cam-online', 'battery-low', 'archive-down', 'backup', 'cert'];
const URGENT = new Set(['fire', 'flood', 'visitor']);
const COOLDOWN_MS = 30_000; // la stessa telecamera e lo stesso tipo non rimandano una notifica allo stesso dispositivo prima
const RECOGNISE_WAIT_MS = 25_000;
const MAX_FAILS = 50;

let ctx = { getCameras: () => [] };
export const clock = { now: () => Date.now() };

// ---------- scelte di un dispositivo ----------
export const defaultPrefs = (isAdmin) => ({ kinds: [...DEFAULT_KINDS], excludeCams: [], muted: [], alerts: isAdmin ? [...DEFAULT_ALERTS] : [] });

const uniq = (list) => [...new Set(list)];

/** Valida le scelte arrivate dal browser: ciò che manca prende il valore predefinito; un non amministratore non ha i soggetti né gli allarmi di sistema. */
export function sanitizePrefs(input, { isAdmin }) {
  const base = defaultPrefs(isAdmin);
  const i = input && typeof input === 'object' ? input : {};
  const alertsAllowed = isAdmin ? ALERT_TYPES : CAM_ALERTS;
  return {
    kinds: Array.isArray(i.kinds) ? uniq(i.kinds.filter((k) => PUSH_KINDS.includes(k))) : base.kinds,
    excludeCams: Array.isArray(i.excludeCams) ? uniq(i.excludeCams.filter((c) => typeof c === 'string' && /^[\w-]{1,64}$/.test(c))).slice(0, 200) : base.excludeCams,
    muted: isAdmin && Array.isArray(i.muted) ? uniq(i.muted.map(Number).filter((n) => Number.isInteger(n) && n > 0)).slice(0, 500) : [],
    alerts: Array.isArray(i.alerts) ? uniq(i.alerts.filter((a) => alertsAllowed.includes(a))) : base.alerts.filter((a) => alertsAllowed.includes(a)),
  };
}

// ---------- chi riceve ----------
/**
 * Questo dispositivo vuole la notifica per l'evento `ev`? `canSee`: l'utente vede la telecamera. `was`: tipo originale
 * dell'evento (un movimento può diventare persona dopo l'analisi: chi vuole il movimento lo riceve comunque).
 */
export function wants(prefs, ev, { canSee, was = ev.kind, cam = null }) {
  if (!canSee || prefs.excludeCams.includes(ev.camId)) return false;
  // Le scelte della telecamera superano quelle generali: «off» spegne, «on» accende (lib/cam-notify.js).
  const mine = override(cam, ev.kind);
  const original = was !== ev.kind ? override(cam, was) : null; // un movimento che diventa persona: «movimento off» lo spegne comunque
  if (mine === 'off' || original === 'off') return false;
  const forced = mine === 'on' || original === 'on';
  if (!forced && !prefs.kinds.includes(ev.kind) && !(was === 'motion' && prefs.kinds.includes('motion'))) return false;
  const subjects = ev.subjects || [];
  if (prefs.muted.length && subjects.length && subjects.every((s) => prefs.muted.includes(s.id))) return false;
  return true;
}

const camera = (id) => ctx.getCameras().find((c) => c.id === id);
function userOf(id) {
  const u = db.getUserById(id);
  return u && !u.disabled ? u : null;
}

const lastSent = new Map(); // `${dispositivo}:${telecamera}:${tipo}` -> istante
const cooled = (sub, ev) => {
  if (URGENT.has(ev.kind)) return true;
  const key = `${sub.id}:${ev.camId}:${ev.kind}`;
  const now = clock.now();
  if (now - (lastSent.get(key) || 0) < COOLDOWN_MS) return false;
  lastSent.set(key, now);
  if (lastSent.size > 2000) for (const [k, t] of lastSent) if (now - t > COOLDOWN_MS) lastSent.delete(k);
  return true;
};

const warned = new Map();
async function push(sub, message, opts) {
  const r = await webpush.send(sub, message, opts);
  if (r.gone) db.deletePushSub(sub.endpoint); // il dispositivo ha tolto l'iscrizione
  else if (r.ok) db.pushOk(sub.id);
  else {
    const fails = db.pushFailed(sub.id);
    if (fails >= MAX_FAILS) db.deletePushSub(sub.endpoint);
    const now = clock.now();
    if (now - (warned.get(sub.id) || 0) > 3600_000) { // un avviso l'ora per dispositivo, e non come errore: non deve generare altri allarmi
      warned.set(sub.id, now);
      console.warn(`[push] notifica non consegnata (dispositivo ${sub.id}): ${r.error || `HTTP ${r.status}`}`);
    }
  }
  return r;
}

const namesOf = (e) => uniq([e.personName, e.vehicleName, ...(e.subjects || []).map((s) => s.name)].filter(Boolean));

// ---------- eventi ----------
const waiters = new Map(); // id evento -> funzioni da chiamare a riconoscimento finito
bus.on('recognised', ({ id }) => { for (const done of waiters.get(id) || []) done(); waiters.delete(id); });
function waitRecognised(id, ms) {
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { const l = (waiters.get(id) || []).filter((f) => f !== done); if (l.length) waiters.set(id, l); else waiters.delete(id); resolve(); }, ms);
    timer.unref?.();
    waiters.set(id, [...(waiters.get(id) || []), done]);
  });
}

const analysisWillRun = (ev) => { const r = getSettings().recognition; return !!(ev.snapshot && (r.faces || r.vehicles || r.pets || r.vehicleIds)); };

async function deliverEvent(ev, was, subs) {
  const url = ev.id ? `/?event=${ev.id}` : '/';
  const cam = camera(ev.camId);
  const jobs = [];
  for (const sub of subs) {
    const user = userOf(sub.userId);
    if (!user) continue;
    const canSee = auth.levelFor(user, ev.camId) >= 1;
    if (!wants(sub.prefs, ev, { canSee, was, cam }) || !cooled(sub, ev)) continue;
    const { title, body } = eventText(sub.lang, ev, { who: user.role === 'admin' ? namesOf(ev) : [], plate: ev.plate });
    jobs.push(push(sub, { title, body, tag: `ev-${ev.camId}-${ev.kind}`, url, urgent: URGENT.has(ev.kind) && ev.kind !== 'visitor', ts: ev.ts }, {
      ttl: ev.kind === 'fire' || ev.kind === 'flood' ? 3600 : 900, urgency: URGENT.has(ev.kind) ? 'high' : 'normal', topic: `${ev.camId}${ev.kind}`,
    }));
  }
  await Promise.all(jobs);
}

const NAMED_KINDS = ['person', 'vehicle', 'pet', 'face'];

async function onEvent(ev) {
  if (ev.meta?.test) return;
  const cam = camera(ev.camId);
  if (!cam || cam.alerts === false) return; // «Avvisi» spenti per questa telecamera
  const subs = db.listPushSubs().filter((s) => !s.prefs.excludeCams.includes(ev.camId));
  if (!subs.length) return;
  // Chi dipende dal riconoscimento (ha soggetti silenziati, o vuole persone/veicoli/animali e l'evento è un semplice
  // movimento che l'analisi può trasformare) aspetta il suo esito; tutti gli altri ricevono subito.
  const analysed = analysisWillRun(ev);
  const dependsOnAnalysis = (s) => analysed && (ev.kind === 'motion'
    ? ['person', 'vehicle', 'pet'].some((k) => override(cam, k) === 'on' || (s.prefs.kinds.includes(k) && override(cam, k) !== 'off'))
    : NAMED_KINDS.includes(ev.kind) && s.prefs.muted.length > 0);
  const waiting = subs.filter(dependsOnAnalysis);
  const now = deliverEvent(ev, ev.kind, subs.filter((s) => !waiting.includes(s)));
  if (waiting.length) {
    await waitRecognised(ev.id, RECOGNISE_WAIT_MS);
    await deliverEvent(db.getEvent(ev.id) || ev, ev.kind, waiting);
  }
  await now;
}

// ---------- allarmi di sistema ----------
async function onAlert(a) {
  const jobs = [];
  for (const sub of db.listPushSubs()) {
    const user = userOf(sub.userId);
    if (!user || !sub.prefs.alerts.includes(a.type)) continue;
    if (a.camId) {
      if (auth.levelFor(user, a.camId) < 1 || sub.prefs.excludeCams.includes(a.camId)) continue;
    } else if (user.role !== 'admin') continue;
    const { title, body } = alertText(sub.lang, a);
    jobs.push(push(sub, { title, body, tag: `al-${a.type}-${a.camId || ''}`, url: '/?journal=1', urgent: false, ts: a.ts }, {
      ttl: 3600, urgency: a.level === 'crit' ? 'high' : 'normal', topic: `al${a.type}${a.camId || ''}`,
    }));
  }
  await Promise.all(jobs);
}

/** Notifica di prova a un dispositivo (pulsante nelle impostazioni). */
export const sendTest = (sub) => push(sub, { title: 'Argo', body: tr(sub.lang, 'test'), tag: 'argo-test', url: '/', ts: clock.now() }, { ttl: 300, urgency: 'high' });

// ---------- avvio ----------
const pending = new Set();
const track = (p) => { const t = p.catch((err) => console.warn(`[push] ${err.message}`)).finally(() => pending.delete(t)); pending.add(t); };
/** Per le prove: attende che le notifiche in corso finiscano. */
export const flush = async () => { while (pending.size) await Promise.allSettled([...pending]); };

let started = false;
export function start(context) {
  ctx = context;
  if (started) return;
  started = true;
  bus.on('event', (ev) => track(onEvent(ev)));
  bus.on('alert', (a) => track(onAlert(a)));
  // Una telecamera esclusa dal database non salva eventi: l'avviso parte dal rilevamento (senza collegamento a un evento).
  bus.on('detect', (d) => {
    if (d.test || d.kind === 'fire' || d.kind === 'flood') return; // incendio e allagamento si salvano sempre: li gestisce 'event'
    const cam = camera(d.camId);
    if (cam?.saveEvents === false && cam.alerts !== false) track(deliverEvent({ id: null, ts: d.ts, camId: d.camId, camName: d.camName, kind: d.kind, subjects: [] }, d.kind, db.listPushSubs()));
  });
}

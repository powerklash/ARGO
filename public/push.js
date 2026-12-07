// Notifiche push su telefono e PC: iscrizione di questo browser e scelte (tipi di evento, telecamere, allarmi di sistema,
// soggetti riconosciuti da non segnalare). Le scelte sono per dispositivo e si salvano da sole a ogni modifica.
import './i18n-push.js';
import { t, getLang } from './i18n.js';
import { state, api, el, toast, errorText, isAdmin } from './state.js';

const PUSH_KINDS = ['person', 'vehicle', 'pet', 'face', 'package', 'motion', 'visitor', 'fire', 'flood'];
const ALERTS_ADMIN = ['disk-host', 'disk-archive', 'cam-offline', 'cam-online', 'battery-low', 'archive-down', 'backup', 'cert', 'error'];
const ALERTS_USER = ['cam-offline', 'cam-online', 'battery-low']; // un utente normale riceve solo gli allarmi delle sue telecamere
const VEHICLES = new Set(['car', 'truck', 'bus', 'motorcycle', 'bicycle']);

const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

/** Perché su questo dispositivo le notifiche non si possono attivare (null se si può). */
export function pushBlocked() {
  if (!window.isSecureContext) return 'insecure';
  if (IOS && !standalone()) return 'ios'; // su iPhone e iPad solo dall'app aggiunta alla schermata Home
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  return null;
}

const keyBytes = (s) => {
  const raw = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const sameBytes = (a, b) => !!a && a.byteLength === b.byteLength && new Uint8Array(a).every((v, i) => v === b[i]);

async function currentSub() {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Iscrive questo browser: permesso, service worker, sottoscrizione presso il servizio del browser, registrazione sul server. */
async function enable() {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error(t('push.denied'));
  await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await api('GET', '/api/push/config');
  const key = keyBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameBytes(sub.options?.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; } // chiavi del server cambiate
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  try {
    return await api('PUT', '/api/push/subscription', { subscription: sub.toJSON(), lang: getLang() });
  } catch (err) {
    await sub.unsubscribe().catch(() => {}); // il server non l'ha accettata: non lasciarla a metà
    throw err;
  }
}

async function disable() {
  const sub = await currentSub();
  if (!sub) return;
  await api('DELETE', '/api/push/subscription', { endpoint: sub.endpoint });
  await sub.unsubscribe().catch(() => {});
}

/** All'uscita da questo browser le notifiche si tolgono (solo se l'iscrizione era di questo utente). Non blocca mai l'uscita. */
export async function pushLogout() {
  if (pushBlocked()) return;
  await Promise.race([
    (async () => {
      const sub = await currentSub();
      if (!sub) return;
      const r = await api('DELETE', '/api/push/subscription', { endpoint: sub.endpoint });
      if (r.removed) await sub.unsubscribe().catch(() => {});
    })(),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]).catch(() => {});
}

const check = (label, checked) => {
  const input = el('input', { type: 'checkbox', checked });
  return { input, node: el('label', { class: 'check' }, input, el('span', {}, label)) };
};

/** Soggetti da non segnalare: sezione richiudibile con ricerca, perché con molti volti la lista diventa lunga. */
function mutedSection(muted) {
  const count = el('span', { class: 'note' });
  const summary = el('summary', {}, el('strong', {}, t('push.muted')), ' ', count);
  const box = el('details', { class: 'push-muted' }, summary, el('p', { class: 'note' }, t(muted.length ? 'push.mutedHint' : 'push.mutedNone')));
  const refresh = () => { count.textContent = muted.length ? `(${muted.filter((m) => m.input.checked).length}/${muted.length})` : ''; };
  refresh();
  if (!muted.length) return box;
  const none = el('p', { class: 'note', hidden: true }, t('push.mutedNoMatch'));
  const q = el('input', { type: 'search', placeholder: t('push.mutedSearch'), autocomplete: 'off', spellcheck: false, maxLength: 60 });
  q.addEventListener('input', () => {
    const needle = q.value.trim().toLocaleLowerCase();
    let shown = 0;
    for (const m of muted) { const hit = !needle || m.node.textContent.toLocaleLowerCase().includes(needle); m.node.hidden = !hit; if (hit) shown++; }
    none.hidden = shown > 0;
  });
  for (const m of muted) m.input.addEventListener('change', refresh);
  box.append(q, el('div', { class: 'checks push-muted-list' }, muted.map((m) => m.node)), none);
  return box;
}

/** Le scelte di questo dispositivo, con i soggetti con un nome (solo amministratore). */
function prefsForm(prefs, onChange, subjects) {
  const admin = isAdmin();
  const kinds = Object.fromEntries(PUSH_KINDS.map((k) => [k, check(t(`kind.${k}`), prefs.kinds.includes(k))]));
  const cams = state.cameras.map((c) => ({ id: c.id, ...check(c.name, !prefs.excludeCams.includes(c.id)) }));
  const alertTypes = admin ? ALERTS_ADMIN : ALERTS_USER;
  const alerts = Object.fromEntries(alertTypes.map((a) => [a, check(t(`al.${a}`), prefs.alerts.includes(a))]));
  const muted = subjects.map((s) => ({ id: s.id, ...check(s.name, prefs.muted.includes(s.id)) }));
  const all = [...Object.values(kinds), ...cams, ...Object.values(alerts), ...muted];
  for (const c of all) c.input.addEventListener('change', onChange);

  const nodes = [
    el('h4', {}, t('push.kinds')), el('div', { class: 'checks' }, Object.values(kinds).map((k) => k.node)),
    ...(cams.length > 1 ? [el('h4', {}, t('push.cams')), el('div', { class: 'checks' }, cams.map((c) => c.node))] : []),
    el('h4', {}, t('push.alerts')), el('div', { class: 'checks' }, Object.values(alerts).map((a) => a.node)),
  ];
  if (admin) {
    nodes.push(mutedSection(muted));
  }
  return {
    nodes,
    read: () => ({
      kinds: PUSH_KINDS.filter((k) => kinds[k].input.checked),
      excludeCams: cams.filter((c) => !c.input.checked).map((c) => c.id),
      muted: muted.filter((m) => m.input.checked).map((m) => m.id),
      alerts: alertTypes.filter((a) => alerts[a].input.checked),
    }),
  };
}

/** Persone, animali e veicoli che hanno un nome (si possono silenziare per nome). */
async function namedSubjects() {
  try {
    return (await api('GET', '/api/persons')).filter((p) => p.name).map((p) => ({ id: p.id, name: p.name, group: !p.species ? 0 : VEHICLES.has(p.species) ? 2 : 1 }))
      .sort((a, b) => a.group - b.group || a.name.localeCompare(b.name));
  } catch { return []; /* riconoscimento non attivo */ }
}

async function paint(box) {
  box.replaceChildren();
  const blocked = pushBlocked();
  if (blocked) { box.append(el('p', { class: 'note err' }, t(`push.${blocked}`))); return; }
  const sub = await currentSub().catch(() => null);
  const saved = sub ? await api('POST', '/api/push/state', { endpoint: sub.endpoint }).catch(() => null) : null;
  const active = !!saved?.subscribed;
  const note = el('span', { class: 'note' }, t(active ? 'push.active' : 'push.inactive'));

  if (!active) {
    const denied = Notification.permission === 'denied';
    const on = el('button', { type: 'button', class: 'primary', disabled: denied, onclick: async () => {
      on.disabled = true;
      try { await enable(); } catch (err) { toast(t('push.failed', { why: err?.message || errorText(err) }), { kind: 'err' }); }
      paint(box);
    } }, t('push.on'));
    box.append(el('div', { class: 'srow-inline' }, on, note), ...(denied ? [el('p', { class: 'note err' }, t('push.denied'))] : []));
    return;
  }

  const result = el('span', { class: 'note' });
  let timer = null;
  const subjects = isAdmin() ? await namedSubjects() : [];
  const form = prefsForm(saved.prefs, () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try { await api('PUT', '/api/push/subscription', { subscription: sub.toJSON(), prefs: form.read(), lang: getLang() }); result.textContent = t('push.saved'); } catch (err) { toast(errorText(err), { kind: 'err' }); }
    }, 500);
  }, subjects);
  const off = el('button', { type: 'button', onclick: async () => { off.disabled = true; try { await disable(); } catch (err) { toast(errorText(err), { kind: 'err' }); } paint(box); } }, t('push.off'));
  const test = el('button', { type: 'button', onclick: async () => {
    test.disabled = true;
    try {
      const r = await api('POST', '/api/push/test', { endpoint: sub.endpoint });
      result.textContent = r.ok ? t('push.testSent') : r.gone ? t('push.testGone') : t('push.testFail', { status: r.status || '—' });
    } catch (err) { result.textContent = errorText(err); }
    test.disabled = false;
  } }, t('push.test'));
  box.append(el('div', { class: 'srow-inline' }, off, test, note), ...form.nodes, el('div', { class: 'srow-inline' }, result));
  // La lingua dell'interfaccia è cambiata dall'ultima volta: le notifiche seguono la lingua scelta.
  if (saved.lang && saved.lang !== getLang()) api('PUT', '/api/push/subscription', { subscription: sub.toJSON(), prefs: form.read(), lang: getLang() }).catch(() => {});
}

/** La sezione delle Impostazioni (per tutti gli utenti). */
export function pushSection() {
  const box = el('div');
  paint(box).catch((err) => box.replaceChildren(el('p', { class: 'note err' }, errorText(err))));
  return el('fieldset', {}, el('legend', {}, t('push.title')), el('p', { class: 'note' }, t('push.hint')), box);
}

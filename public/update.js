// Aggiornamento di Argo da GitHub (solo amministratore): avviso nella barra in alto quando c'è una versione nuova, finestra con le
// novità e conferma, avanzamento. L'app non si aggiorna mai da sola: ogni sera controlla (lib/updates.js) e l'aggiornamento parte solo
// dal pulsante "Aggiorna ora". Lo esegue un servizio di sistema (deploy/argo-update), che fa la copia di sicurezza e, se la versione
// nuova non parte, ripristina quella di prima. Durante il riavvio il server non risponde per un minuto: si continua a chiedere lo stato.
import { t, has, getLang } from './i18n.js';
import './i18n-update.js';
import { state, api, el, $, toast, errorText } from './state.js';

let st = null;
let dlg = null;
let poll = null;
let target = null; // tag che si sta installando (per riconoscere l'esito giusto)
let down = false; // il server non risponde (riavvio in corso)
let result = null; // { ok, text } dell'ultimo esito mostrato nella finestra

const running = () => !!st && (st.requestPending || st.status?.state === 'running');
const stepText = () => t(`upd.step.${st?.status?.step && has(`upd.step.${st.status.step}`) ? st.status.step : 'start'}`);
const errText = (code) => t(has(`upd.err.${code}`) ? `upd.err.${code}` : 'upd.err.unknown');

function paintSpot() {
  const spot = $('#update-spot');
  if (!spot) return;
  if (running() || target) {
    spot.replaceChildren(el('button', { type: 'button', class: 'update-btn', onclick: openDialog }, t('upd.running')));
  } else if (st?.available) {
    spot.replaceChildren(el('button', { type: 'button', class: 'update-btn', title: t('upd.bannerTitle'), onclick: openDialog }, t('upd.banner', { v: st.latest.version })));
  } else {
    spot.replaceChildren();
  }
}

function paintDialog() {
  if (!dlg?.isConnected) return;
  const body = $('.upd-body', dlg);
  const foot = $('.upd-foot', dlg);
  const busy = running() || !!target;
  const kids = [];
  if (st?.latest) {
    kids.push(el('p', {}, el('b', {}, `${st.current} → ${st.latest.version}`)));
    if (!busy && !result) {
      kids.push(el('h4', {}, t('upd.notes')), el('pre', { class: 'upd-notes' }, st.latest.notes || t('upd.noNotes')));
      kids.push(el('a', { href: st.latest.url, target: '_blank', rel: 'noopener noreferrer' }, t('upd.github')));
      kids.push(el('p', { class: 'note' }, t(st.helper ? 'upd.warn' : 'upd.manual')));
    }
  }
  if (busy && !result) kids.push(el('p', { class: 'note upd-step' }, down ? t('upd.step.install') : stepText()));
  if (result) {
    kids.push(el('p', { class: result.ok ? 'note ok' : 'note err' }, result.text));
    if (result.more) kids.push(el('p', { class: 'note' }, result.more));
  }
  body.replaceChildren(...kids);
  const buttons = [];
  if (!busy && !result && st?.available && st.helper) buttons.push(el('button', { type: 'button', class: 'primary', onclick: apply }, t('upd.go')));
  if (!busy) buttons.push(el('button', { type: 'button', onclick: () => dlg.close() }, t(result ? 'upd.close' : st?.helper && st?.available ? 'upd.cancel' : 'upd.close')));
  foot.replaceChildren(...buttons);
}

function openDialog() {
  if (!dlg || !dlg.isConnected) {
    dlg = el('dialog', { class: 'wide-sm' }, el('h2', {}, t('upd.title')), el('div', { class: 'upd-body' }), el('div', { class: 'srow-inline upd-foot' }));
    document.body.append(dlg);
    dlg.addEventListener('close', () => { result = null; });
  }
  if (!dlg.open) dlg.showModal();
  paintDialog();
}

async function apply() {
  if (!st?.latest || !confirm(t('upd.confirm', { v: st.latest.version }))) return;
  try {
    st = await api('POST', '/api/admin/update/apply', { tag: st.latest.tag });
  } catch (err) {
    toast(errorText(err), { kind: 'err' });
    return;
  }
  target = st.latest.tag;
  result = null;
  paintSpot();
  paintDialog();
  watch();
}

// Si chiede lo stato finché l'aggiornamento non finisce; mentre il servizio si riavvia le richieste falliscono ed è normale.
function watch() {
  clearInterval(poll);
  const started = Date.now();
  poll = setInterval(async () => {
    if (Date.now() - started > 45 * 60_000) { clearInterval(poll); target = null; paintSpot(); paintDialog(); return; }
    let s;
    try { s = await api('GET', '/api/admin/update'); down = false; } catch { down = true; paintDialog(); return; }
    st = s;
    const mine = s.status && (!target || s.status.tag === target);
    if (mine && s.status.state === 'done' && (!target || s.current === target.slice(1))) {
      clearInterval(poll);
      const v = s.current;
      target = null;
      toast(t('upd.done', { v }), { kind: 'ok', ms: 6000 });
      result = { ok: true, text: t('upd.done', { v }) };
      paintDialog();
      setTimeout(() => location.reload(), 1500); // l'interfaccia nuova si carica da sola
      return;
    }
    if (mine && s.status.state === 'failed') {
      clearInterval(poll);
      target = null;
      result = { ok: false, text: t('upd.failed', { err: errText(s.status.error) }), more: t(s.status.rolledBack ? 'upd.rolled' : 'upd.notRolled') };
      paintSpot();
      paintDialog();
      return;
    }
    paintSpot();
    paintDialog();
  }, 3000);
}

async function load(check) {
  try { st = await api(check ? 'POST' : 'GET', check ? '/api/admin/update/check' : '/api/admin/update'); } catch { return null; }
  return st;
}

/** Avviso nella barra in alto (solo amministratore). Se un aggiornamento era già in corso (pagina ricaricata) ne riprende l'avanzamento. */
export async function initUpdate() {
  if (state.me?.role !== 'admin' || !$('#update-spot')) return;
  if (!(await load(false))) return;
  paintSpot();
  if (running()) { target = st.status?.tag || null; openDialog(); watch(); }
  // La pagina resta aperta per giorni su una parete: ogni tanto si rilegge lo stato (il controllo vero lo fa il server la sera).
  setInterval(async () => { if (!running() && !target && await load(false)) paintSpot(); }, 30 * 60_000);
}

/** Sezione delle Impostazioni → Aggiornamenti (solo amministratore). */
export function updateSection() {
  const info = el('p', { class: 'note' });
  const enabled = el('input', { type: 'checkbox' });
  const now = el('button', { type: 'button' }, t('upd.set.now'));
  const open = el('button', { type: 'button', class: 'primary', hidden: true, onclick: openDialog }, t('upd.set.open'));
  const when = (ms) => new Date(ms).toLocaleString(getLang());
  const paint = () => {
    if (!st) return;
    enabled.checked = st.enabled;
    const lines = [t('upd.set.current', { v: st.current })];
    if (st.available) lines.push(t('upd.set.available', { v: st.latest.version }));
    else if (st.checkedAt && st.checkError) lines.push(t('upd.set.offline'));
    else if (st.checkedAt) lines.push(t('upd.set.uptodate', { when: when(st.checkedAt) }));
    else lines.push(t('upd.set.never'));
    info.textContent = lines.join(' ');
    open.hidden = !st.available;
  };
  enabled.addEventListener('change', async () => {
    try { state.settings = await api('PUT', '/api/settings', { updates: { check: enabled.checked } }); if (st) st.enabled = enabled.checked; } catch (err) { toast(errorText(err), { kind: 'err' }); enabled.checked = !enabled.checked; }
  });
  now.onclick = async () => { now.disabled = true; await load(true); now.disabled = false; paint(); paintSpot(); };
  const box = el('fieldset', {}, el('legend', {}, t('upd.set.title')), el('p', { class: 'note' }, t('upd.set.hint')),
    el('label', { class: 'check' }, enabled, el('span', {}, t('upd.set.check'))), info, el('div', { class: 'srow-inline' }, now, open));
  (st ? Promise.resolve(st) : load(false)).then(paint);
  return box;
}

// Impostazioni → Rete (solo amministratore): cambia l'indirizzo IP del computer (automatico o fisso).
// L'app non tocca la rete: lascia una richiesta che un servizio di sistema (root, deploy/argo-netconfig) convalida e applica;
// poi aspetta una conferma fatta DAL NUOVO indirizzo e, se non arriva, rimette com'era (vedi server.js).
import { t, getLang } from './i18n.js';
import { api, el, errorText } from './state.js';

const row = (labelText, input) => el('label', { class: 'srow' }, el('span', {}, labelText), input);
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const text = (placeholder) => el('input', { type: 'text', inputMode: 'decimal', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, placeholder });

export function networkSection() {
  const info = el('p', { class: 'note' });
  const out = el('p', { class: 'note' });
  const lastBox = el('p', { class: 'note' });
  const mode = el('select', {});
  mode.add(new Option(t('net.modeDhcp'), 'dhcp'));
  mode.add(new Option(t('net.modeStatic'), 'static'));
  const address = text('192.168.1.50');
  const prefix = el('input', { type: 'number', min: 8, max: 30, value: 24 });
  const gateway = text('192.168.1.1');
  const dns = text('192.168.1.1, 1.1.1.1');
  const fields = el('div', {}, row(t('net.address'), address), row(t('net.prefix'), prefix), row(t('net.gateway'), gateway), row(t('net.dns'), dns));
  const applyBtn = el('button', { type: 'button', class: 'primary' }, t('net.apply'));
  const form = el('div', {}, row(t('net.mode'), mode), fields, el('div', { class: 'srow-inline' }, applyBtn));
  const pendingText = el('p', { class: 'note' });
  const openNew = el('p', { class: 'note' });
  const confirmBtn = el('button', { type: 'button', class: 'primary' }, t('net.confirmBtn'));
  const revertBtn = el('button', { type: 'button', class: 'danger' }, t('net.revertBtn'));
  const pendingBox = el('div', {}, pendingText, openNew, el('div', { class: 'srow-inline' }, confirmBtn, revertBtn));
  pendingBox.hidden = true;
  const https = el('p', { class: 'note' }, t('net.https'));
  const box = el('fieldset', { dataset: { net: '1' } }, el('legend', {}, t('net.title')), el('p', { class: 'note' }, t('net.hint')), info, pendingBox, form, https, out, lastBox);

  let st = null;
  let filled = false;
  let poll = null;
  let tick = null;
  let left = 0;
  const when = (iso) => new Date(iso).toLocaleString(getLang());
  const urlOf = (addr) => `${location.protocol}//${addr}${location.port ? `:${location.port}` : ''}/`;
  const fail = (err) => { out.className = 'note err'; out.textContent = errorText(err); };
  const say = (msg, cls = 'note') => { out.className = cls; out.textContent = msg; };

  const render = (d) => {
    st = d;
    const c = d.current;
    if (!filled && c) { // si riempie una volta sola: gli aggiornamenti non cancellano ciò che si sta scrivendo
      mode.value = d.mode === 'static' ? 'static' : 'dhcp';
      address.value = c.address; prefix.value = c.prefix || 24; gateway.value = c.gateway || ''; dns.value = (c.dns || []).join(', ');
      filled = true;
    }
    fields.hidden = mode.value !== 'static';
    form.hidden = !d.available || !!d.pending;
    https.hidden = !d.https || !d.available;
    applyBtn.disabled = d.requestPending;
    if (!d.available) {
      info.className = 'note'; info.textContent = t('net.unavailable');
    } else {
      info.className = 'note';
      info.textContent = c
        ? t('net.current', {
          iface: d.iface, mode: t(d.mode === 'static' ? 'net.modeStaticShort' : 'net.modeDhcpShort'), address: c.address,
          prefix: c.prefix ?? '?', gateway: c.gateway || '—', dns: (c.dns || []).join(', ') || '—',
        })
        : '';
    }
    // modifica in attesa di conferma (con il conto alla rovescia)
    const p = d.pending;
    pendingBox.hidden = !p;
    if (p) {
      left = p.secondsLeft;
      const showLeft = () => { pendingText.textContent = t('net.pending', { address: p.address || '…', left: mmss(Math.max(0, left)) }); };
      showLeft();
      clearInterval(tick);
      tick = setInterval(() => { left -= 1; showLeft(); if (left <= 0) clearInterval(tick); }, 1000);
      const there = !!p.address && d.viaNew !== false;
      confirmBtn.disabled = !p.address || d.viaNew === false || d.requestPending;
      revertBtn.disabled = d.requestPending;
      openNew.hidden = there || !p.address;
      if (!openNew.hidden) {
        const url = urlOf(p.address);
        const [before, after = ''] = t('net.openNew', { url: '\u0000' }).split('\u0000');
        openNew.replaceChildren(before, el('a', { href: url }, url), after);
      }
    } else {
      clearInterval(tick);
    }
    // ultimo esito
    const l = d.last;
    lastBox.className = 'note';
    lastBox.textContent = '';
    if (l && !p) {
      if (l.action === 'confirm' && l.ok) { lastBox.className = 'note ok'; lastBox.textContent = t('net.confirmed', { when: when(l.at) }); }
      else if (l.action === 'rollback') lastBox.textContent = t('net.rolledBack', { when: when(l.at) });
      else if (l.action === 'revert' && l.ok) lastBox.textContent = t('net.reverted', { when: when(l.at) });
      else if (!l.ok) { lastBox.className = 'note err'; lastBox.textContent = t('net.failed', { when: when(l.at), err: l.error || t('net.unknownErr') }); }
    }
  };
  const load = async () => { const d = await api('GET', '/api/admin/network'); render(d); return d; };

  // Dopo "Applica" l'indirizzo cambia e il collegamento cade: si continua a chiedere lo stato finché risponde.
  let lost = null;
  const watch = (before, expectUrl) => {
    clearInterval(poll);
    let misses = 0;
    poll = setInterval(async () => {
      if (!box.isConnected) { clearInterval(poll); poll = null; return; }
      try {
        const d = await load();
        misses = 0;
        if (d.pending || (d.last && d.last.at !== before && !d.requestPending)) { clearInterval(poll); poll = null; if (!d.pending) say(''); else out.textContent = ''; }
      } catch {
        misses += 1;
        if (misses >= 2 && !lost) { lost = true; say(expectUrl ? t('net.lostStatic', { url: expectUrl }) : t('net.lostDhcp')); }
      }
    }, 2000);
  };

  mode.onchange = () => { fields.hidden = mode.value !== 'static'; };
  applyBtn.onclick = async () => {
    const body = { mode: mode.value };
    if (mode.value === 'static') {
      Object.assign(body, {
        address: address.value.trim(), prefix: Number(prefix.value), gateway: gateway.value.trim(),
        dns: dns.value.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean),
      });
    }
    const q = mode.value === 'static' ? t('net.confirmApplyStatic', { address: body.address, prefix: body.prefix }) : t('net.confirmApplyDhcp');
    if (!confirm(q)) return;
    try {
      const before = st?.last?.at || null;
      const d = await api('PUT', '/api/admin/network', body);
      render(d);
      lost = null;
      applyBtn.disabled = true;
      say(t('net.applying'));
      watch(before, mode.value === 'static' ? urlOf(body.address) : null);
    } catch (err) { fail(err); }
  };
  confirmBtn.onclick = async () => {
    try {
      const before = st?.last?.at || null;
      render(await api('POST', '/api/admin/network/confirm'));
      confirmBtn.disabled = revertBtn.disabled = true;
      say(t('net.applying'));
      watch(before, null);
    } catch (err) { fail(err); }
  };
  revertBtn.onclick = async () => {
    if (!confirm(t('net.revertConfirm'))) return;
    try {
      const before = st?.last?.at || null;
      render(await api('POST', '/api/admin/network/revert'));
      confirmBtn.disabled = revertBtn.disabled = true;
      say(t('net.applying'));
      watch(before, null);
    } catch (err) { fail(err); }
  };

  load().catch(() => { info.textContent = t('net.unavailable'); form.hidden = true; });
  return box;
}

/** Vero se c'è una modifica in attesa di conferma (per aprire subito le Impostazioni dal nuovo indirizzo). */
export const networkPending = async () => {
  try { return !!(await api('GET', '/api/admin/network')).pending; } catch { return false; }
};

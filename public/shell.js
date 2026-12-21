// Guscio dell'interfaccia: barra laterale (in basso sul telefono), stato di telecamere e dischi nella barra in alto,
// etichetta di stato con icona e testo su ogni riquadro. Non cambia il comportamento delle telecamere: osserva soltanto.
import { t } from './i18n.js';
import { state, api, el, $, $$, isAdmin } from './state.js';

const NS = 'http://www.w3.org/2000/svg';
const icon = (d) => {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ic');
  svg.setAttribute('aria-hidden', 'true');
  for (const part of d) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', part); svg.append(p); }
  return svg;
};
const ICONS = {
  live: ['M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18', 'M8.5 12.5l2.5 2.5 4.5-5'],
  alert: ['M12 3l10 18H2z', 'M12 10v5M12 18h.01'],
  offline: ['M3 7h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H3z', 'M15 11l6-3v8l-6-3', 'M3 3l18 18'],
  asleep: ['M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z'],
  stopped: ['M8 5v14M16 5v14'],
  private: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z', 'M3 3l18 18'],
  connecting: ['M12 3a9 9 0 1 0 9 9'],
  camera: ['M3 7h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H3z', 'M15 11l6-3v8l-6-3'],
  disk: ['M3 13h18v7H3z', 'M5 13l2-8h10l2 8', 'M7 16.5h.01M11 16.5h6'],
  diskoff: ['M3 13h18v7H3z', 'M5 13l2-8h10l2 8', 'M3 3l18 18'],
};

// ---------- stato su ogni riquadro ----------
const STATE_KEY = { live: 'state.live', alert: 'state.alert', offline: 'state.offline', asleep: 'state.asleep', stopped: 'state.stopped', private: 'state.private', connecting: 'state.connecting' };

function stateOf(tile) {
  if (tile.dataset.private) return 'private';
  if (tile.classList.contains('is-offline')) return tile.dataset.stopped ? 'stopped' : tile.dataset.paused ? 'asleep' : 'offline';
  if (tile.dataset.alert) return 'alert';
  if (tile.dataset.stopped) return 'stopped';
  if (tile.classList.contains('live')) return 'live';
  return 'connecting';
}

function paintState(tile) {
  const bar = $('.bar', tile);
  if (!bar) return;
  let badge = $('.state', bar);
  if (!badge) { badge = el('span', { class: 'state' }); $('.dot', bar)?.after(badge); }
  const s = stateOf(tile);
  const lang = document.documentElement.lang;
  if (badge.dataset.s === s && badge.dataset.l === lang) return;
  badge.dataset.s = s;
  badge.dataset.l = lang;
  tile.dataset.state = s;
  badge.replaceChildren(icon(ICONS[s]), el('span', {}, t(STATE_KEY[s])));
}

function watchTile(tile) {
  if (tile._watched) return;
  tile._watched = true;
  paintState(tile);
  new MutationObserver(() => { paintState(tile); scheduleStatus(); })
    .observe(tile, { attributes: true, attributeFilter: ['class', 'data-private', 'data-paused', 'data-stopped', 'data-alert'] });
  // Allarme: il lampo rosso del riquadro segna un evento; l'etichetta "Allarme" resta 20 secondi.
  const flash = $('.flash', tile);
  if (flash) {
    new MutationObserver(() => {
      if (!flash.classList.contains('go')) return;
      tile.dataset.alert = '1';
      clearTimeout(tile._alertTimer);
      tile._alertTimer = setTimeout(() => { delete tile.dataset.alert; }, 20_000);
    }).observe(flash, { attributes: true, attributeFilter: ['class'] });
  }
}

// ---------- barra di stato ----------
const bar = $('#statusbar');
let timer = 0;
export function scheduleStatus() { clearTimeout(timer); timer = setTimeout(renderStatus, 300); }

const gb = (b) => (b >= 1e12 ? `${(b / 1e12).toFixed(1)} TB` : `${Math.round(b / 1e9)} GB`);
let disks = null; // { host: {total, free}, archive: {total, free, missing} | null } (solo amministratore)

function chip({ kind, ic, label, value, level = '', meter = null }) {
  const node = el('button', { type: 'button', class: `st ${level}`.trim(), dataset: { kind }, title: `${label}: ${value}` },
    el('span', { class: 'l' }, icon(ICONS[ic]), el('span', {}, label)),
    el('span', { class: 'v' }, value));
  if (meter !== null) {
    const m = el('span', { class: 'meter', role: 'img' }, el('i', { style: `width:${Math.round(meter * 100)}%` }));
    m.setAttribute('aria-label', `${Math.round(meter * 100)}%`);
    node.append(m);
  }
  return node;
}

function renderStatus() {
  if (!bar) return;
  const tiles = $$('#grid .tile');
  const total = state.cameras.length;
  bar.setAttribute('aria-label', t('status.label'));
  const nodes = [];
  if (total) {
    // "In diretta" = il flusso sta davvero arrivando adesso (riquadro in diretta o in allarme); tutto il resto non conta.
    const live = tiles.filter((x) => x.dataset.state === 'live' || x.dataset.state === 'alert').length;
    nodes.push(chip({
      kind: 'cameras', ic: live < total ? 'offline' : 'camera', label: t('status.cameras'), level: live < total ? 'warn' : '',
      value: t('status.online', { n: live, m: total }),
    }));
  }
  if (disks?.host?.total) {
    const used = 1 - disks.host.free / disks.host.total;
    nodes.push(chip({ kind: 'host', ic: 'disk', label: t('status.mainDisk'), level: used > 0.92 ? 'warn' : '', value: t('status.free', { n: gb(disks.host.free) }), meter: used }));
  }
  if (disks?.archive) {
    const a = disks.archive;
    if (a.missing || !a.total) nodes.push(chip({ kind: 'archive', ic: 'diskoff', label: t('status.nas'), level: 'warn', value: t('status.nasDown') }));
    else {
      const used = 1 - a.free / a.total;
      nodes.push(chip({ kind: 'archive', ic: 'disk', label: t('status.nas'), level: used > 0.92 ? 'warn' : '', value: t('status.free', { n: gb(a.free) }), meter: used }));
    }
  }
  bar.replaceChildren(...nodes);
}

async function refreshDisks() {
  if (!isAdmin() || document.hidden) return;
  try {
    const u = (await api('GET', '/api/admin/archive')).usage;
    disks = { host: u.disk, archive: u.archiveDisk };
    renderStatus();
  } catch { /* lo stato dei dischi è facoltativo */ }
}

// ---------- barra laterale ----------
function markRail() {
  let any = false;
  for (const [btn, dlg] of [['#btn-events', '#events'], ['#btn-settings', '#settings']]) {
    const on = !!$(dlg)?.open;
    $(btn)?.toggleAttribute('data-on', on);
    any ||= on;
  }
  const tl = !!$('dialog.timeline[open]');
  $('#btn-timeline')?.toggleAttribute('data-on', tl);
  any ||= tl;
  const live = $('#nav-live');
  if (any) live?.removeAttribute('aria-current'); else live?.setAttribute('aria-current', 'page');
}

export function initShell({ setFocus }) {
  $('#nav-live')?.addEventListener('click', () => {
    if (state.focusedId) setFocus(null);
    $('#grid')?.focus({ preventScroll: true });
  });
  const grid = $('#grid');
  grid?.setAttribute('tabindex', '-1');
  new MutationObserver(() => { $$('.tile', grid).forEach(watchTile); scheduleStatus(); }).observe(grid, { childList: true });
  $$('.tile', grid).forEach(watchTile);
  new MutationObserver(markRail).observe(document.body, { attributes: true, attributeFilter: ['open'], subtree: true });
  document.addEventListener('close', markRail, true);
  bar?.addEventListener('click', (e) => {
    const c = e.target.closest('.st');
    if (!c) return;
    if (c.dataset.kind === 'cameras') $('#nav-live')?.click();
    else if (isAdmin()) $('#btn-settings')?.click();
  });
  renderStatus();
  refreshDisks();
  setInterval(refreshDisks, 300_000); // la rotta calcola anche le statistiche degli eventi: non serve di più
  setInterval(() => { $$('#grid .tile').forEach(paintState); }, 5000); // ricalcola anche il cambio di lingua
  document.addEventListener('visibilitychange', refreshDisks);
}

// Registro: banner flottante a sinistra, espandibile, con una riga di testo per ogni evento (persona rilevata in…,
// telecamera offline, spazio insufficiente…). Le righe che hanno un evento si aprono sull'evento.
import './i18n-journal.js';
import { t, has, fmtDate } from './i18n.js';
import { $, api, el, camById, pref, isAdmin } from './state.js';
import { svgIcon } from './icons.js';
import { openEventById, chipText } from './events.js';

const PAGE = 60;
const KIND_ICON = { person: 'walk', face: 'account', vehicle: 'car', pet: 'paw', package: 'package-variant-closed', motion: 'run', visitor: 'bell-ring', fire: 'fire', flood: 'water' };
const ALERT_ICON = { 'disk-host': 'harddisk', 'disk-archive': 'harddisk', 'archive-down': 'archive', 'cam-offline': 'camera', 'cam-online': 'camera', 'battery-low': 'camera', backup: 'archive', cert: 'server-network', error: 'alert' };
const CONDITIONS = new Set(['disk-host', 'disk-archive', 'cam-offline', 'battery-low', 'archive-down', 'backup', 'cert']);
const NAMED_KINDS = new Set(['person', 'face', 'pet', 'vehicle']);

let box = null;
let items = [];
let more = true;
let loading = false;
let timer = null;
let query = ''; // ricerca attiva (frase libera); vuota = elenco normale
let interpreted = [];
let filters = { events: true, motion: true, alerts: true };
try { Object.assign(filters, JSON.parse(pref.get('journalFilters') || '{}')); } catch { /* preferenza illeggibile */ }

const fmtBytes = (b) => (b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0, Math.round(b / 1e6))} MB`);
const clock = (ts) => fmtDate(ts, { timeStyle: 'short' });
const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

function dayLabel(ts) {
  const now = Date.now();
  if (dayKey(ts) === dayKey(now)) return t('j.today');
  if (dayKey(ts) === dayKey(now - 86400_000)) return t('j.yesterday');
  return fmtDate(ts, { weekday: 'long', day: 'numeric', month: 'long' });
}

/** Il testo di una riga, nella lingua dell'interfaccia. */
export function lineText(it) {
  const cam = camById(it.camId)?.name || it.camName || '';
  if (it.t === 'event') {
    const names = [...new Set([it.personName, it.vehicleName, ...(it.subjects || []).map((s) => s.name)].filter(Boolean))];
    if (names.length && NAMED_KINDS.has(it.kind)) return t('j.ev.known', { who: names.join(', '), cam });
    let s = has(`j.ev.${it.kind}`) ? t(`j.ev.${it.kind}`, { cam }) : `${t(`kind.${it.kind}`, null, it.kind)} · ${cam}`;
    if (it.plate) s += ` · ${it.plate}`;
    return s;
  }
  const m = it.meta || {};
  switch (it.type) {
    case 'disk-host':
    case 'disk-archive': return t(`j.al.${it.type}`, { free: fmtBytes(m.free ?? 0), pct: m.pct ?? '?' });
    case 'battery-low': return t('j.al.battery-low', { cam, percent: m.percent ?? '?' });
    case 'backup': return t(`j.al.backup.${m.reason === 'old' ? 'old' : 'failed'}`);
    case 'cert': return m.expired ? t('j.al.cert.expired') : t('j.al.cert', { days: m.days ?? '?' });
    case 'error': return t('j.al.error', { text: m.text || '' });
    default: return has(`j.al.${it.type}`) ? t(`j.al.${it.type}`, { cam }) : it.type;
  }
}

const level = (it) => (it.t === 'alert' ? it.level : it.kind === 'fire' || it.kind === 'flood' ? 'crit' : 'event');
const isMotion = (it) => it.t === 'event' && it.kind === 'motion';
const visible = (it) => query ? true : (it.t === 'alert' ? filters.alerts : isMotion(it) ? filters.motion : filters.events);

function row(it) {
  const lvl = level(it);
  const icon = it.t === 'alert' ? ALERT_ICON[it.type] || 'alert' : KIND_ICON[it.kind] || 'camera';
  const done = it.t === 'alert' && CONDITIONS.has(it.type) && it.resolved;
  const kids = [
    el('time', {}, clock(it.ts)),
    el('span', { class: 'ic', innerHTML: svgIcon(icon, 15) }),
    el('span', { class: 'tx' }, lineText(it), done ? el('small', { class: 'res' }, ` ✓ ${t('j.resolved', { t: clock(it.resolved) })}`) : null),
  ];
  const cls = `j-row lvl-${lvl}${done ? ' done' : ''}`;
  if (it.t === 'event') return el('button', { type: 'button', class: `${cls} link`, title: t('j.openEvent'), dataset: { id: it.id }, onclick: () => openEventById(it.id) }, ...kids);
  return el('div', { class: cls }, ...kids);
}

// ---------- non letti ----------
const seenAt = () => Number(pref.get('journalSeen')) || 0;
const markSeen = () => { pref.set('journalSeen', String(Date.now())); paintBadge(); };
const isOpen = () => !box.classList.contains('closed');

function paintBadge() {
  const since = seenAt();
  const fresh = query ? [] : items.filter((i) => i.ts > since && !isMotion(i) && visible(i));
  const n = fresh.length;
  const badge = $('#j-badge');
  badge.textContent = n > 99 ? '99+' : String(n);
  badge.hidden = n === 0 || isOpen();
  badge.classList.toggle('alert', fresh.some((i) => i.t === 'alert' ? i.level !== 'info' : i.kind === 'fire' || i.kind === 'flood'));
}

// ---------- disegno ----------
function render() {
  const list = $('#j-list');
  const shown = items.filter(visible);
  list.replaceChildren();
  if (!shown.length) list.append(el('p', { class: 'j-empty' }, query ? t(interpreted.length ? 'j.search.nothing' : 'j.search.none') : t('j.empty')));
  let day = null;
  for (const it of shown) {
    const k = dayKey(it.ts);
    if (k !== day) { day = k; list.append(el('div', { class: 'j-day' }, dayLabel(it.ts))); }
    list.append(row(it));
  }
  if (more && items.length) list.append(el('button', { type: 'button', class: 'j-more', onclick: () => load(true) }, t('j.more')));
  paintBadge();
}

function renderFilters() {
  const bar = $('#j-filters');
  bar.replaceChildren(...['events', 'motion', 'alerts'].map((k) => {
    if (query) return '';
    if (k === 'alerts' && !items.some((i) => i.t === 'alert') && !isAdmin()) return '';
    return el('button', { type: 'button', class: `chip${filters[k] ? ' on' : ''}`, ariaPressed: String(filters[k]), onclick: () => {
      filters[k] = !filters[k];
      pref.set('journalFilters', JSON.stringify(filters));
      renderFilters();
      render();
    } }, t(`j.f.${k}`));
  }));
}

async function load(older = false) {
  if (loading) return;
  loading = true;
  try {
    const before = older && items.length ? items[items.length - 1].ts : null;
    const asked = query;
    const r = await api('GET', `/api/journal?limit=${PAGE}${before ? `&before=${before}` : ''}${asked ? `&q=${encodeURIComponent(asked)}` : ''}`);
    if (asked !== query) return; // nel frattempo la ricerca è cambiata
    interpreted = r.interpreted || [];
    $('#j-chips').replaceChildren(...(asked && interpreted.length ? [el('span', { class: 'note' }, t('j.search.understood')), ...interpreted.map((c) => el('span', { class: 'chip' }, chipText(c)))] : []));
    if (asked) { // con una ricerca si mostra tutto ciò che corrisponde, senza i filtri di visibilità né il "non letto"
      items = older ? items.concat(r.items) : r.items;
      more = r.items.length >= PAGE;
    } else if (older) {
      const have = new Set(items.map((i) => `${i.t}${i.id}`));
      items = items.concat(r.items.filter((i) => !have.has(`${i.t}${i.id}`)));
      more = r.items.length >= PAGE;
    } else {
      // la prima pagina si rinnova; le pagine già aperte più in basso si tengono
      const keep = items.filter((i) => r.items.length && i.ts < r.items[r.items.length - 1].ts);
      items = r.items.concat(keep);
      more = items.length >= PAGE;
    }
    renderFilters();
    render();
  } catch { /* il registro è un di più: se il server non risponde si riprova */ } finally { loading = false; }
}

const nudge = () => { clearTimeout(timer); timer = setTimeout(() => load(), 700); };

function setOpen(open) {
  box.classList.toggle('closed', !open);
  $('#j-tab').setAttribute('aria-expanded', String(open));
  pref.set('journalOpen', open ? '1' : '0');
  if (open) { load(); markSeen(); } else paintBadge();
}

/** Colloca il banner sotto la barra in alto (che va a capo su schermi stretti). */
function place() {
  const header = $('header');
  const top = header && getComputedStyle(header).display !== 'none' ? Math.round(header.getBoundingClientRect().bottom) + 8 : 8;
  document.documentElement.style.setProperty('--j-top', `${top}px`);
}

/** Apre il banner del Registro (da una notifica di sistema). */
export function openJournal() { if (box) setOpen(true); }

export function initJournal() {
  box = $('#journal');
  if (!box) return;
  const tab = $('#j-tab');
  tab.replaceChildren(el('span', { class: 'j-tab-text' }, t('j.title')), el('b', { id: 'j-badge', hidden: true }));
  tab.title = t('j.open');
  tab.addEventListener('click', () => setOpen(true));
  $('#j-close').addEventListener('click', () => setOpen(false));
  $('#j-close').title = t('j.close');
  const qInput = $('#j-q');
  qInput.placeholder = t('j.search');
  qInput.setAttribute('aria-label', t('j.search.label'));
  let qTimer = null;
  const runQuery = () => { clearTimeout(qTimer); loading = false; query = qInput.value.trim(); items = []; more = true; load(); };
  qInput.addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(runQuery, 350); });
  $('#j-search').addEventListener('submit', (e) => { e.preventDefault(); runQuery(); });
  $('#j-title').textContent = t('j.title');
  box.hidden = false;
  if (!pref.get('journalSeen')) pref.set('journalSeen', String(Date.now())); // la prima volta non ci sono "non letti" arretrati
  place();
  window.addEventListener('resize', place);
  if (window.ResizeObserver) new ResizeObserver(place).observe($('header'));
  document.addEventListener('journal-nudge', () => { nudge(); });
  document.addEventListener('langchange', () => { $('#j-q').placeholder = t('j.search'); tab.replaceChildren(el('span', { class: 'j-tab-text' }, t('j.title')), el('b', { id: 'j-badge', hidden: true })); tab.title = t('j.open'); $('#j-title').textContent = t('j.title'); renderFilters(); render(); });
  // Aperto o chiuso come l'ultima volta; sugli schermi stretti si parte chiuso per non coprire le telecamere.
  const narrow = matchMedia('(max-width: 700px)').matches;
  setOpen(pref.get('journalOpen') === '1' && !narrow);
  load();
  setInterval(() => { if (!document.hidden) load(); }, 60_000);
  // Un evento nuovo con il banner aperto è subito "letto".
  document.addEventListener('journal-nudge', () => { if (isOpen()) markSeen(); });
}

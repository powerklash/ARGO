// Coda dei caricamenti dal browser (Impostazioni → Importa video → riquadro "trascina qui").
// Vive a livello di app, non della finestra: si può chiudere Impostazioni o cambiare schermata e il caricamento continua.
// In basso a destra compare una pastiglia con la percentuale; un clic apre l'elenco delle operazioni.
// Chiudere o ricaricare la pagina interrompe l'invio (il file in corso e quelli in coda); il browser avvisa prima.
import { t, getLang } from './i18n.js';
import { el, errorText, ApiError } from './state.js';

const VIDEO_RE = /\.(mp4|m4v|mov|mkv|avi|webm|ts|mts|m2ts|mpg|mpeg|3gp|wmv|dav)$/i;
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone; // i nomi dei file sono in ora locale: si legge nel fuso di chi importa

const items = []; // { file, cam, tz, state: 'waiting'|'uploading'|'processing'|'done'|'duplicate'|'skipped'|'error'|'cancelled', loaded, text, li }
let running = false;
let current = null; // XMLHttpRequest in corso
let cancelled = false;
let ui = null;

const active = (it) => it.state === 'waiting' || it.state === 'uploading' || it.state === 'processing';
const pending = () => items.some(active);

function percent() {
  const total = items.reduce((s, it) => s + (it.file.size || 1), 0);
  const done = items.reduce((s, it) => s + (active(it) && it.state !== 'processing' ? it.loaded : it.file.size || 1), 0);
  return total ? Math.min(100, Math.floor((100 * done) / total)) : 0;
}

function label(it) {
  if (it.state === 'waiting') return t('imp.waiting');
  if (it.state === 'uploading') return t('imp.uploading', { pct: Math.round((100 * it.loaded) / (it.file.size || 1)) });
  if (it.state === 'processing') return t('imp.processing');
  if (it.state === 'done') return t('imp.upDone');
  if (it.state === 'duplicate') return t('imp.upDuplicate');
  if (it.state === 'cancelled') return t('imp.cancelled');
  if (it.state === 'error') return it.text;
  return t('imp.upSkipped');
}

function build() {
  const chip = el('button', { type: 'button', class: 'upl-chip', 'aria-expanded': 'false' });
  const list = el('ul', { class: 'upl-list' });
  const cancel = el('button', { type: 'button' }, t('imp.opsCancel'));
  const clear = el('button', { type: 'button' }, t('imp.opsClear'));
  const close = el('button', { type: 'button', 'aria-label': 'Close' }, '✕');
  const panel = el('div', { class: 'upl-panel', hidden: true },
    el('div', { class: 'upl-head' }, el('b', {}, t('imp.opsTitle')), el('span', { class: 'spacer' }), close), list,
    el('div', { class: 'upl-foot' }, cancel, clear));
  const root = el('div', { id: 'uploads', popover: 'manual' }, panel, chip);
  document.body.append(root);
  const open = (v) => { panel.hidden = !v; chip.setAttribute('aria-expanded', String(v)); top(); };
  chip.onclick = () => open(panel.hidden);
  close.onclick = () => open(false);
  cancel.onclick = () => {
    cancelled = true;
    for (const it of items) if (it.state === 'waiting') it.state = 'cancelled';
    current?.abort();
    refresh();
  };
  clear.onclick = () => {
    for (let i = items.length - 1; i >= 0; i--) if (!active(items[i])) items.splice(i, 1);
    if (!items.length) { open(false); root.hidePopover?.(); root.hidden = true; }
    refresh();
  };
  ui = { root, chip, panel, list, cancel, clear };
}

// Le finestre modali stanno nello strato superiore: il popover si rimette sopra.
function top() { try { ui.root.hidePopover?.(); ui.root.showPopover?.(); } catch { /* browser senza popover */ } }

function refresh() {
  if (!ui) return;
  const busy = pending();
  const failed = items.filter((it) => it.state === 'error').length;
  ui.chip.className = `upl-chip${busy ? ' busy' : failed ? ' err' : ' ok'}`;
  ui.chip.textContent = busy ? `⬆ ${percent()}%` : failed ? `⚠ ${failed}` : '✓';
  ui.chip.title = t('imp.opsTitle');
  ui.cancel.hidden = !busy;
  ui.clear.hidden = busy;
  ui.root.hidden = !items.length;
  for (const it of items) {
    if (!it.li) it.li = el('li', {});
    it.li.className = it.state === 'error' ? 'note err' : it.state === 'done' ? 'note ok' : 'note';
    it.li.textContent = `${it.file.name} · ${label(it)}`;
  }
  const lis = items.map((it) => it.li);
  if (lis.length !== ui.list.children.length || lis.some((l, i) => ui.list.children[i] !== l)) ui.list.replaceChildren(...lis);
}

function send(it) {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    current = x;
    x.open('POST', `/api/admin/import/upload${it.cam ? `?cam=${encodeURIComponent(it.cam)}` : ''}`);
    x.setRequestHeader('X-Lang', getLang());
    x.setRequestHeader('X-File-Name', encodeURIComponent(it.file.name));
    x.setRequestHeader('X-Time-Zone', it.tz);
    x.setRequestHeader('X-File-Modified', String(it.file.lastModified || 0));
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) { it.loaded = e.loaded; refresh(); } };
    x.upload.onload = () => { it.state = 'processing'; refresh(); };
    x.onerror = () => resolve({ err: t('imp.netError') });
    x.onabort = () => resolve({ aborted: true });
    x.onload = () => {
      let d = {};
      try { d = JSON.parse(x.responseText); } catch { /* vuota */ }
      if (x.status === 200) resolve(d);
      else resolve({ err: errorText(new ApiError(d.error || `HTTP ${x.status}`, d.code, x.status)) });
    };
    x.send(it.file);
  });
}

async function run() {
  if (running) return;
  running = true;
  cancelled = false;
  window.addEventListener('beforeunload', warn);
  let changed = false;
  for (;;) {
    const it = items.find((i) => i.state === 'waiting');
    if (!it) break;
    it.state = 'uploading';
    it.loaded = 0;
    refresh();
    const r = await send(it).catch((err) => ({ err: errorText(err) }));
    current = null;
    if (r.aborted) it.state = 'cancelled';
    else if (r.err) { it.state = 'error'; it.text = r.err; } else { it.state = r.status === 'imported' ? 'done' : r.status === 'duplicate' ? 'duplicate' : 'skipped'; changed ||= it.state === 'done'; }
    refresh();
  }
  running = false;
  window.removeEventListener('beforeunload', warn);
  refresh();
  if (changed) document.dispatchEvent(new CustomEvent('argo:imported'));
}

function warn(e) { if (pending()) { e.preventDefault(); e.returnValue = ''; } }

/** Aggiunge i file alla coda e la avvia. Ritorna quanti video ha accettato e quanti file ha scartato perché non sono video. */
export function enqueueUploads(files, cam = '') {
  const all = [...files];
  const ok = all.filter((f) => VIDEO_RE.test(f.name));
  if (!ok.length) return { added: 0, skipped: all.length };
  if (!ui) build();
  const tz = browserZone();
  for (const file of ok) items.push({ file, cam, tz, state: 'waiting', loaded: 0, text: '' });
  ui.root.hidden = false;
  refresh();
  top();
  run();
  return { added: ok.length, skipped: all.length - ok.length };
}

export const uploadsBusy = pending;

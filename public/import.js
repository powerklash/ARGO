// Impostazioni → Importa video da un disco esterno (solo amministratore).
// Si sceglie un disco montato (vedi "Dischi USB") e una cartella; ogni video diventa un evento come quelli registrati da Argo:
// ha immagine, anteprima, analisi (persone, volti, veicoli) e compare nella ricerca e nel Registro. I file originali non si toccano.
import { t } from './i18n.js';
import { api, el, state, errorText, ApiError } from './state.js';
import { getLang } from './i18n.js';

const fmtBytes = (b) => (b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0, Math.round(b / 1e6))} MB`);

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone; // i nomi dei file sono in ora locale: si legge nel fuso di chi importa
const VIDEO_RE = /\.(mp4|m4v|mov|mkv|avi|webm|ts|mts|m2ts|mpg|mpeg|3gp|wmv|dav)$/i;

/** Riquadro "trascina qui" (o clic per scegliere): carica uno o più video dal computer che sta usando il browser, uno alla volta. */
function dropZone(getCam) {
  const input = el('input', { type: 'file', multiple: true, accept: 'video/*,.mkv,.avi,.ts,.mts,.m2ts,.dav,.wmv', hidden: true });
  const hint = el('div', {}, el('b', {}, t('imp.drop')), el('div', { class: 'note' }, t('imp.dropHint')));
  const list = el('ul', { class: 'imp-up' });
  const zone = el('div', { class: 'imp-drop', tabIndex: 0, role: 'button' }, hint, input);
  const wrap = el('div', {}, zone, list);
  let busy = false;

  const send = (file, line) => new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/admin/import/upload${getCam() ? `?cam=${encodeURIComponent(getCam())}` : ''}`);
    x.setRequestHeader('X-Lang', getLang());
    x.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    x.setRequestHeader('X-Time-Zone', browserZone());
    x.setRequestHeader('X-File-Modified', String(file.lastModified || 0));
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) line.textContent = `${file.name} · ${t('imp.uploading', { pct: Math.round((100 * e.loaded) / e.total) })}`; };
    x.upload.onload = () => { line.textContent = `${file.name} · ${t('imp.processing')}`; };
    x.onerror = () => resolve({ err: t('imp.netError') });
    x.onload = () => {
      let d = {};
      try { d = JSON.parse(x.responseText); } catch { /* vuota */ }
      if (x.status === 200) resolve(d);
      else resolve({ err: errorText(new ApiError(d.error || `HTTP ${x.status}`, d.code, x.status)) });
    };
    x.send(file);
  });

  async function upload(files) {
    if (busy) return;
    const ok = [...files].filter((f) => VIDEO_RE.test(f.name));
    const skipped = files.length - ok.length;
    if (!ok.length) { list.replaceChildren(el('li', { class: 'note err' }, t('imp.noVideos'))); return; }
    busy = true;
    zone.classList.add('busy');
    const lines = ok.map((f) => el('li', { class: 'note' }, `${f.name} · ${t('imp.waiting')}`));
    list.replaceChildren(...lines, ...(skipped ? [el('li', { class: 'note' }, t('imp.notVideos', { n: skipped }))] : []));
    for (let i = 0; i < ok.length; i++) {
      const r = await send(ok[i], lines[i]).catch((err) => ({ err: errorText(err) }));
      lines[i].className = r.err ? 'note err' : 'note ok';
      lines[i].textContent = `${ok[i].name} · ${r.err ? r.err : t(r.status === 'imported' ? 'imp.upDone' : r.status === 'duplicate' ? 'imp.upDuplicate' : 'imp.upSkipped')}`;
    }
    busy = false;
    zone.classList.remove('busy');
    document.dispatchEvent(new CustomEvent('argo:imported'));
  }

  zone.onclick = () => { if (!busy) input.click(); };
  zone.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); zone.click(); } };
  input.onchange = () => { upload(input.files); input.value = ''; };
  for (const ev of ['dragenter', 'dragover']) zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('over'); });
  for (const ev of ['dragleave', 'drop']) zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('over'); });
  zone.addEventListener('drop', (e) => upload(e.dataTransfer?.files || []));
  return wrap;
}

export function importSection() {
  const place = el('select', {});
  const refreshBtn = el('button', { type: 'button' }, t('imp.refresh'));
  const where = el('p', { class: 'note' });
  const list = el('div', { class: 'imp-list' });
  const cam = el('select', {});
  const rec = el('input', { type: 'checkbox', checked: true });
  const checkBtn = el('button', { type: 'button' }, t('imp.check'));
  const startBtn = el('button', { type: 'button', class: 'primary', disabled: true }, t('imp.start'));
  const cancelBtn = el('button', { type: 'button', hidden: true }, t('imp.cancel'));
  const summary = el('p', { class: 'note' });
  const prog = el('progress', { max: 1, value: 0, hidden: true });
  const out = el('p', { class: 'note' });
  const errs = el('ul', { class: 'note' });
  const drop = dropZone(() => cam.value || '');
  const box = el('fieldset', { dataset: { import: '1' } }, el('legend', {}, t('imp.title')), el('p', { class: 'note' }, t('imp.hint')), drop,
    el('div', { class: 'srow-inline' }, place, refreshBtn), where, list,
    el('div', { class: 'srow-inline' }, el('label', {}, t('imp.camera'), ' ', cam)),
    el('label', { class: 'check' }, rec, el('span', {}, t('imp.recursive'))),
    el('div', { class: 'srow-inline' }, checkBtn, startBtn, cancelBtn), summary, prog, out, errs);

  let dir = '';
  let poll = null;
  const say = (msg, cls = 'note') => { out.className = cls; out.textContent = msg; };

  const camList = () => {
    cam.replaceChildren(el('option', { value: '' }, t('imp.noCam')), ...(state.cameras || []).map((c) => el('option', { value: c.id }, c.name)));
  };

  async function open(p) {
    dir = p;
    startBtn.disabled = true;
    summary.textContent = '';
    try {
      const d = await api('GET', `/api/admin/import/browse?path=${encodeURIComponent(p)}`);
      dir = d.path;
      where.textContent = `${d.path} — ${t('imp.folderInfo', { dirs: d.dirs.length, files: d.files.length })}`;
      list.replaceChildren(
        ...(d.parent ? [el('div', {}, el('button', { type: 'button', class: 'link', onclick: () => open(d.parent) }, `↑ ${t('imp.up')}`))] : []),
        ...d.dirs.map((n) => el('div', {}, el('button', { type: 'button', class: 'link', onclick: () => open(`${d.path}/${n}`) }, `📁 ${n}`))),
        ...d.files.slice(0, 50).map((f) => el('div', { class: 'note' }, `🎞 ${f.name} · ${fmtBytes(f.size)}`)),
        ...(d.files.length > 50 ? [el('div', { class: 'note' }, t('imp.more', { n: d.files.length - 50 }))] : []));
    } catch (err) { where.textContent = ''; list.replaceChildren(); say(errorText(err), 'note err'); }
  }

  async function loadPlaces() {
    try {
      const { places } = await api('GET', '/api/admin/import/places');
      place.replaceChildren(...places.map((p) => el('option', { value: p.path }, `${p.label} (${p.path})`)));
      place.hidden = refreshBtn.hidden = !places.length;
      if (!places.length) { where.textContent = t('imp.noPlaces'); list.replaceChildren(); return; }
      await open(place.value);
    } catch (err) { say(errorText(err), 'note err'); }
  }

  const render = (s) => {
    const running = s.running;
    prog.hidden = !running && !s.finishedAt;
    prog.max = Math.max(1, s.total);
    prog.value = s.done;
    cancelBtn.hidden = !running;
    checkBtn.disabled = running;
    if (running) startBtn.disabled = true;
    errs.replaceChildren(...s.errors.map((e) => el('li', {}, e)));
    if (running) say(t('imp.running', { done: s.done, total: s.total, name: s.current }));
    else if (s.finishedAt) {
      const why = s.stopped === 'space' ? ` ${t('imp.stoppedSpace')}` : s.stopped === 'cancelled' ? ` ${t('imp.cancelled')}` : '';
      say(t('imp.done', { imported: s.imported, skipped: s.skipped, failed: s.failed }) + why, s.failed ? 'note err' : 'note ok');
    }
  };
  const watch = () => {
    clearInterval(poll);
    poll = setInterval(async () => {
      if (!box.isConnected) { clearInterval(poll); return; }
      try { const s = await api('GET', '/api/admin/import/status'); render(s); if (!s.running) clearInterval(poll); } catch { /* si riprova */ }
    }, 2000);
  };

  place.onchange = () => open(place.value);
  refreshBtn.onclick = loadPlaces;
  checkBtn.onclick = async () => {
    startBtn.disabled = true;
    summary.textContent = '';
    try {
      const r = await api('POST', '/api/admin/import/preview', { dir, recursive: rec.checked });
      summary.textContent = t('imp.summary', { found: r.found, already: r.already, n: r.toImport, size: fmtBytes(r.bytes) }) + (r.truncated ? ` ${t('imp.truncated', { max: r.max })}` : '');
      startBtn.disabled = r.toImport < 1;
    } catch (err) { say(errorText(err), 'note err'); }
  };
  startBtn.onclick = async () => {
    startBtn.disabled = true;
    try { render(await api('POST', '/api/admin/import/start', { dir, recursive: rec.checked, camId: cam.value || undefined, tz: browserZone() })); watch(); } catch (err) { say(errorText(err), 'note err'); }
  };
  cancelBtn.onclick = async () => { try { render(await api('POST', '/api/admin/import/cancel')); } catch (err) { say(errorText(err), 'note err'); } };

  camList();
  document.addEventListener('argo:usb', loadPlaces); // un disco appena montato compare nell'elenco
  loadPlaces();
  api('GET', '/api/admin/import/status').then((s) => { if (s.running || s.finishedAt) { render(s); if (s.running) watch(); } }).catch(() => {});
  return box;
}

// Impostazioni → Importa video da un disco esterno (solo amministratore).
// Si sceglie un disco montato (vedi "Dischi USB") e una cartella; ogni video diventa un evento come quelli registrati da Argo:
// ha immagine, anteprima, analisi (persone, volti, veicoli) e compare nella ricerca e nel Registro. I file originali non si toccano.
import { t, getLang } from './i18n.js';
import { api, el, state, errorText } from './state.js';

const fmtBytes = (b) => (b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0, Math.round(b / 1e6))} MB`);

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
  const picker = el('input', { type: 'file', multiple: true, hidden: true, accept: 'video/*,.mp4,.m4v,.mov,.mkv,.avi,.webm,.ts,.mts,.m2ts,.mpg,.mpeg,.3gp,.wmv,.dav' });
  const drop = el('div', { class: 'imp-drop', tabindex: '0', role: 'button' }, t('imp.drop'));
  const upProg = el('progress', { max: 1, value: 0, hidden: true });
  const upOut = el('p', { class: 'note' });
  const upErrs = el('ul', { class: 'note' });
  const box = el('fieldset', { dataset: { import: '1' } }, el('legend', {}, t('imp.title')), el('p', { class: 'note' }, t('imp.hint')),
    el('div', { class: 'srow-inline' }, place, refreshBtn), where, list,
    el('div', { class: 'srow-inline' }, el('label', {}, t('imp.camera'), ' ', cam)),
    el('label', { class: 'check' }, rec, t('imp.recursive')),
    el('div', { class: 'srow-inline' }, checkBtn, startBtn, cancelBtn), summary, prog, out, errs,
    drop, picker, upProg, upOut, upErrs);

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

  // ---------- dal dispositivo: file trascinati o scelti ----------
  const CHUNK = 8 * 1024 * 1024;
  const waiting = [];
  let uploading = false;
  let total = 0;
  let count = { imported: 0, skipped: 0, failed: 0 };

  async function send(file, n) {
    const id = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const info = () => ({ done: n, total, name: file.name });
    for (let offset = 0; offset < file.size; offset += CHUNK) {
      upOut.textContent = t('imp.uploading', { ...info(), pct: Math.floor((offset / file.size) * 100) });
      upProg.value = offset / file.size;
      const res = await fetch(`/api/admin/import/upload?id=${id}&offset=${offset}`, {
        method: 'PUT', headers: { 'X-Lang': getLang(), 'Content-Type': 'application/octet-stream' }, body: file.slice(offset, offset + CHUNK),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
    }
    upProg.removeAttribute('value');
    upOut.textContent = t('imp.processing', info());
    return api('POST', '/api/admin/import/upload/finish', { id, name: file.name, size: file.size, mtime: file.lastModified, camId: cam.value || undefined });
  }

  async function add(files) {
    if (!files.length) return;
    if (!uploading) { total = 0; count = { imported: 0, skipped: 0, failed: 0 }; upErrs.replaceChildren(); }
    waiting.push(...files);
    total += files.length;
    if (uploading) return;
    uploading = true;
    upProg.hidden = false;
    upOut.className = 'note';
    for (let n = 1; waiting.length; n++) {
      const file = waiting.shift();
      try {
        const r = await send(file, n);
        count[r.already ? 'skipped' : 'imported']++;
      } catch (err) {
        count.failed++;
        upErrs.append(el('li', {}, `${file.name}: ${errorText(err)}`));
      }
    }
    uploading = false;
    upProg.hidden = true;
    upOut.className = count.failed ? 'note err' : 'note ok';
    upOut.textContent = t('imp.done', count);
  }

  drop.onclick = () => picker.click();
  drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); picker.click(); } };
  picker.onchange = () => { add([...picker.files]); picker.value = ''; };
  // Un file lasciato appena fuori dal riquadro non deve far aprire il video al posto di Argo.
  box.addEventListener('dragover', (e) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    drop.classList.toggle('over', drop.contains(e.target));
  });
  box.addEventListener('dragleave', (e) => { if (!box.contains(e.relatedTarget)) drop.classList.remove('over'); });
  box.addEventListener('drop', (e) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    drop.classList.remove('over');
    if (drop.contains(e.target)) add([...e.dataTransfer.files]);
  });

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
    try { render(await api('POST', '/api/admin/import/start', { dir, recursive: rec.checked, camId: cam.value || undefined })); watch(); } catch (err) { say(errorText(err), 'note err'); }
  };
  cancelBtn.onclick = async () => { try { render(await api('POST', '/api/admin/import/cancel')); } catch (err) { say(errorText(err), 'note err'); } };

  camList();
  document.addEventListener('argo:usb', loadPlaces); // un disco appena montato compare nell'elenco
  loadPlaces();
  api('GET', '/api/admin/import/status').then((s) => { if (s.running || s.finishedAt) { render(s); if (s.running) watch(); } }).catch(() => {});
  return box;
}

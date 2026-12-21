// Impostazioni → Importa video da un disco esterno (solo amministratore).
// Si sceglie un disco montato (vedi "Dischi USB") e una cartella; ogni video diventa un evento come quelli registrati da Argo:
// ha immagine, anteprima, analisi (persone, volti, veicoli) e compare nella ricerca e nel Registro. I file originali non si toccano.
import { t, getLang } from './i18n.js';
import { api, el, state, errorText } from './state.js';
import { enqueueUploads } from './uploads.js';

const VIDEO_RE = /\.(mp4|m4v|mov|mkv|avi|webm|ts|mts|m2ts|mpg|mpeg|3gp|wmv|dav)$/i;

const fmtBytes = (b) => (b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0, Math.round(b / 1e6))} MB`);

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone; // i nomi dei file sono in ora locale: si legge nel fuso di chi importa

/** Riquadro "trascina qui" (o clic per scegliere): mette in coda uno o più video del computer che sta usando il browser.
 *  L'invio e lo stato stanno in `uploads.js` (pastiglia in basso a destra): si può lasciare questa schermata. */
function dropZone(getCam) {
  const input = el('input', { type: 'file', multiple: true, accept: 'video/*,.mkv,.avi,.ts,.mts,.m2ts,.dav,.wmv', hidden: true });
  const hint = el('div', {}, el('b', {}, t('imp.drop')), el('div', { class: 'note' }, t('imp.dropHint')));
  const msg = el('p', { class: 'note' });
  const zone = el('div', { class: 'imp-drop', tabIndex: 0, role: 'button' }, hint, input);
  const wrap = el('div', {}, zone, msg);

  const add = (files) => {
    const { added, skipped } = enqueueUploads(files, getCam());
    msg.className = added ? 'note ok' : 'note err';
    msg.textContent = added ? t('imp.queued', { n: added }) + (skipped ? ` ${t('imp.notVideos', { n: skipped })}` : '') : t('imp.noVideos');
  };

  zone.onclick = () => input.click();
  zone.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); zone.click(); } };
  input.onchange = () => { add(input.files); input.value = ''; };
  for (const ev of ['dragenter', 'dragover']) zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('over'); });
  for (const ev of ['dragleave', 'drop']) zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('over'); });
  zone.addEventListener('drop', (e) => add(e.dataTransfer?.files || []));
  return wrap;
}

export function importSection() {
  const place = el('select', {});
  const pickInput = el('input', { type: 'file', webkitdirectory: true, multiple: true, hidden: true });
  const pickBtn = el('button', { type: 'button' }, t('imp.pickFolder'));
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
  const dups = el('details', { class: 'note', hidden: true }); // report dei duplicati non importati
  const drop = dropZone(() => cam.value || '');
  const box = el('fieldset', { dataset: { import: '1' } }, el('legend', {}, t('imp.title')), el('p', { class: 'note' }, t('imp.hint')), drop,
    el('div', { class: 'srow-inline' }, place, refreshBtn, pickBtn, pickInput), where, list,
    el('div', { class: 'srow-inline' }, el('label', {}, t('imp.camera'), ' ', cam)),
    el('label', { class: 'check' }, rec, el('span', {}, t('imp.recursive'))),
    el('div', { class: 'srow-inline' }, checkBtn, startBtn, cancelBtn), summary, prog, out, errs, dups);

  let dir = '';
  let poll = null;
  let picked = null; // { files: File[], name, fresh: File[] | null }: cartella scelta su questo computer (al posto di un disco del server)
  const msgQueued = (n) => say(t('imp.queued', { n }), 'note ok');
  const say = (msg, cls = 'note') => { out.className = cls; out.textContent = msg; };

  const camList = () => {
    cam.replaceChildren(el('option', { value: '' }, t('imp.noCam')), ...(state.cameras || []).map((c) => el('option', { value: c.id }, c.name)));
  };

  async function open(p) {
    picked = null;
    for (const o of [...place.options]) if (o.value === '\0pc') o.remove(); // si torna a un disco del server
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

  const PC = '\0pc'; // voce del menu per la cartella scelta su questo computer
  const pcOption = () => el('option', { value: PC }, `${t('imp.thisComputer')}: ${picked.name || '—'}`);
  async function loadPlaces() {
    try {
      const { places } = await api('GET', '/api/admin/import/places');
      place.replaceChildren(...places.map((p) => el('option', { value: p.path }, `${p.label} (${p.path})`)));
      refreshBtn.hidden = !places.length;
      if (picked) { place.append(pcOption()); place.value = PC; place.hidden = false; return; } // la cartella del computer resta selezionata
      place.hidden = !places.length;
      if (!places.length) { where.textContent = t('imp.noPlaces'); list.replaceChildren(); return; }
      await open(place.value);
    } catch (err) { say(errorText(err), 'note err'); }
  }

  let dupSig = '';
  const renderDuplicates = (s) => {
    const list = s.duplicates || [];
    dups.hidden = !s.duplicatesTotal;
    if (!s.duplicatesTotal) { dupSig = ''; return; }
    const sig = `${s.startedAt}:${s.duplicatesTotal}`;
    if (sig === dupSig) return; // non si ricostruisce a ogni controllo: l'elenco aperto resta aperto
    dupSig = sig;
    const rest = s.duplicatesTotal - list.length;
    dups.replaceChildren(el('summary', {}, t('imp.dupTitle', { n: s.duplicatesTotal })),
      el('ul', {}, ...list.map((d) => el('li', {}, `${d.path || d.name} · ${fmtBytes(d.size)} · ${t(d.reason === 'repeated' ? 'imp.dupRepeated' : 'imp.dupImported')}${d.eventTs ? ` (${new Date(d.eventTs).toLocaleString(getLang())})` : ''}`)),
        ...(rest > 0 ? [el('li', {}, t('imp.dupMore', { n: rest }))] : [])));
  };

  const render = (s) => {
    const running = s.running;
    prog.hidden = !running && !s.finishedAt;
    prog.max = Math.max(1, s.total);
    prog.value = s.done;
    cancelBtn.hidden = !running;
    checkBtn.disabled = running;
    if (running) startBtn.disabled = true;
    errs.replaceChildren(...s.errors.map((e) => el('li', {}, e)));
    renderDuplicates(s);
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

  place.onchange = () => { if (place.value !== PC) open(place.value); };
  refreshBtn.onclick = loadPlaces;
  pickBtn.onclick = () => pickInput.click();
  pickInput.onchange = () => {
    const all = [...pickInput.files].filter((f) => VIDEO_RE.test(f.name));
    pickInput.value = '';
    const name = (all[0]?.webkitRelativePath || '').split('/')[0] || '';
    picked = { all, files: all, name, fresh: null };
    for (const o of [...place.options]) if (o.value === PC) o.remove();
    place.append(pcOption()); // il menu mostra la cartella scelta
    place.value = PC;
    place.hidden = false;
    applyRecursive();
  };
  /** Il selettore del browser dà sempre tutte le sottocartelle: senza la spunta si tengono solo i file direttamente nella cartella. */
  function applyRecursive() {
    if (!picked) return;
    picked.files = rec.checked ? picked.all : picked.all.filter((f) => (f.webkitRelativePath || '').split('/').length <= 2);
    picked.fresh = null;
    startBtn.disabled = true;
    summary.textContent = '';
    dups.hidden = true;
    dupSig = '';
    showPicked();
  }
  /** Elenco della cartella scelta: sottocartelle (con i video che contengono) e video direttamente dentro, come per i dischi del server. */
  function showPicked() {
    const sub = new Map();
    const direct = [];
    for (const f of picked.all) {
      const parts = (f.webkitRelativePath || f.name).split('/');
      if (parts.length <= 2) direct.push(f);
      else sub.set(parts[1], (sub.get(parts[1]) || 0) + 1);
    }
    where.textContent = `${t('imp.thisComputer')}: ${picked.name || '—'} — ${t('imp.folderInfo', { dirs: sub.size, files: picked.files.length })}`;
    list.replaceChildren(
      ...[...sub].sort((a, b) => a[0].localeCompare(b[0])).slice(0, 200).map(([n, c]) => el('div', { class: 'note' }, `📁 ${n} · ${t('imp.videosCount', { n: c })}`)),
      ...direct.slice(0, 50).map((f) => el('div', { class: 'note' }, `🎞 ${f.name} · ${fmtBytes(f.size)}`)),
      ...(direct.length > 50 ? [el('div', { class: 'note' }, t('imp.more', { n: direct.length - 50 }))] : []));
  }
  rec.onchange = applyRecursive;
  /** Controllo dei video scelti sul computer: si mandano solo nome, dimensione e data; i ripetuti nella scelta si tolgono qui. */
  async function checkPicked() {
    const seen = new Set();
    const repeated = [];
    const unique = [];
    for (const f of picked.files) {
      const id = `${f.name}|${f.size}|${f.lastModified}`;
      if (seen.has(id)) repeated.push({ name: f.name, path: f.webkitRelativePath || f.name, size: f.size, reason: 'repeated' });
      else { seen.add(id); unique.push(f); }
    }
    const fresh = [];
    const dupList = [];
    let dupTotal = 0;
    let truncated = false;
    for (let i = 0; i < unique.length; i += 100) { // 100 voci stanno sempre sotto il limite di 100 KB del corpo
      const part = unique.slice(i, i + 100);
      const r = await api('POST', '/api/admin/import/check-files', { files: part.map((f) => ({ name: f.name, size: f.size, modified: f.lastModified, path: f.webkitRelativePath || f.name })) });
      for (const k of r.fresh) fresh.push(part[k]);
      dupTotal += r.duplicatesTotal;
      dupList.push(...r.duplicates);
      truncated ||= r.truncated;
    }
    dupTotal += repeated.length;
    dupList.push(...repeated);
    picked.fresh = fresh;
    renderDuplicates({ startedAt: Date.now(), duplicatesTotal: dupTotal, duplicates: dupList.slice(0, 500) });
    const bytes = fresh.reduce((n, f) => n + f.size, 0);
    summary.textContent = t('imp.summary', { found: picked.files.length, already: dupTotal, n: fresh.length, size: fmtBytes(bytes) });
    startBtn.disabled = fresh.length < 1;
  }
  checkBtn.onclick = async () => {
    startBtn.disabled = true;
    summary.textContent = '';
    if (picked) {
      try { await checkPicked(); } catch (err) { say(errorText(err), 'note err'); }
      return;
    }
    try {
      const r = await api('POST', '/api/admin/import/preview', { dir, recursive: rec.checked });
      summary.textContent = t('imp.summary', { found: r.found, already: r.already, n: r.toImport, size: fmtBytes(r.bytes) }) + (r.truncated ? ` ${t('imp.truncated', { max: r.max })}` : '');
      startBtn.disabled = r.toImport < 1;
    } catch (err) { say(errorText(err), 'note err'); }
  };
  startBtn.onclick = async () => {
    startBtn.disabled = true;
    if (picked) { // cartella del computer: i video controllati passano alla coda di caricamento (pastiglia in basso a destra)
      const r = enqueueUploads(picked.fresh || [], cam.value || '');
      picked.fresh = null;
      msgQueued(r.added);
      return;
    }
    try { render(await api('POST', '/api/admin/import/start', { dir, recursive: rec.checked, camId: cam.value || undefined, tz: browserZone() })); watch(); } catch (err) { say(errorText(err), 'note err'); }
  };
  cancelBtn.onclick = async () => { try { render(await api('POST', '/api/admin/import/cancel')); } catch (err) { say(errorText(err), 'note err'); } };

  camList();
  document.addEventListener('argo:usb', loadPlaces); // un disco appena montato compare nell'elenco
  loadPlaces();
  api('GET', '/api/admin/import/status').then((s) => { if (s.running || s.finishedAt) { render(s); if (s.running) watch(); } }).catch(() => {});
  return box;
}

/** Impostazioni → Estrai video 24 ore: sceglie un giorno e prepara un solo MP4 con tutti i filmati, uno dopo l'altro. */
export function dayExportSection() {
  const pad = (n) => String(n).padStart(2, '0');
  const today = new Date();
  const day = el('input', { type: 'date', value: `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`, max: `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}` });
  const cam = el('select', {}, el('option', { value: '' }, t('dx.allCams')), ...(state.cameras || []).map((c) => el('option', { value: c.id }, c.name)), el('option', { value: 'cam_0000c0de' }, t('src.imported')));
  const startBtn = el('button', { type: 'button', class: 'primary' }, t('dx.start'));
  const cancelBtn = el('button', { type: 'button', hidden: true }, t('imp.cancel'));
  const prog = el('progress', { max: 1, value: 0, hidden: true });
  const out = el('p', { class: 'note' });
  const link = el('a', { href: '/api/admin/day-export/download', class: 'primary', hidden: true, download: '' }, t('dx.download'));
  const box = el('fieldset', {}, el('legend', {}, t('dx.title')), el('p', { class: 'note' }, t('dx.hint')),
    el('div', { class: 'srow-inline' }, el('label', {}, t('dx.day'), ' ', day), el('label', {}, t('imp.camera'), ' ', cam)),
    el('div', { class: 'srow-inline' }, startBtn, cancelBtn, link), prog, out);
  let poll = null;
  const say = (msg, cls = 'note') => { out.className = cls; out.textContent = msg; };
  const render = (s) => {
    const running = s.state === 'running';
    prog.hidden = !running;
    prog.max = Math.max(1, s.total);
    prog.value = s.done;
    cancelBtn.hidden = !running;
    startBtn.disabled = running;
    link.hidden = s.state !== 'done' || !s.available;
    if (running) say(t('dx.running', { done: s.done, total: s.total }));
    else if (s.state === 'done') say(t('dx.done', { n: s.total - s.skipped, skipped: s.skipped, size: fmtBytes(s.bytes) }), 'note ok');
    else if (s.state === 'cancelled') say(t('imp.cancelled'));
    else if (s.state === 'error') say(t(s.error === 'none' ? 'dx.none' : s.error === 'space' ? 'dx.noSpace' : 'dx.failed'), 'note err');
  };
  const watch = () => {
    clearInterval(poll);
    poll = setInterval(async () => {
      if (!box.isConnected) { clearInterval(poll); return; }
      try { const s = await api('GET', '/api/admin/day-export/status'); render(s); if (s.state !== 'running') clearInterval(poll); } catch { /* si riprova */ }
    }, 2000);
  };
  startBtn.onclick = async () => {
    const [y, m, d] = day.value.split('-').map(Number);
    if (!y) return;
    const from = new Date(y, m - 1, d).getTime(); // mezzanotte nel fuso di chi guarda
    const to = new Date(y, m - 1, d + 1).getTime();
    startBtn.disabled = true;
    try { render(await api('POST', '/api/admin/day-export/start', { from, to, camId: cam.value || undefined })); watch(); } catch (err) { startBtn.disabled = false; say(errorText(err), 'note err'); }
  };
  cancelBtn.onclick = async () => { try { render(await api('POST', '/api/admin/day-export/cancel')); } catch (err) { say(errorText(err), 'note err'); } };
  api('GET', '/api/admin/day-export/status').then((s) => { if (s.state !== 'idle') { render(s); if (s.state === 'running') watch(); } }).catch(() => {});
  return box;
}

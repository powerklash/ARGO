// Timeline come in un programma di montaggio: sopra il lettore, sotto le tracce (una per telecamera) con i filmati
// posizionati nel tempo. Play li riproduce uno dopo l'altro in ordine di orario; il cursore rosso segue la riproduzione.
import { t, fmtDate } from './i18n.js';
import { state, $, api, el, toast, errorText, pref, isAdmin } from './state.js';
import { openEventById } from './events.js';
import { dayExportBar } from './day-export.js';
import { layoutTracks, tickStep, ticks, endOf, activeAt, nextStart } from './timeline-layout.js';

const ROW_H = 30;
const MIN_PX = 8;
const RANGES = [['1h', 3600_000], ['6h', 6 * 3600_000], ['24h', 24 * 3600_000], ['7d', 7 * 86400_000]];

let ui = null;
let clips = [];       // in ordine di tempo
let current = -1;     // filmato mostrato in grande
let now = 0;          // istante della barra rossa: guida tutti i video
let playing = false;
let mainId = null;    // filmato scelto per il riquadro grande
const hidden = new Set(); // filmati nascosti con l'occhio di una riga
let noVehicles = false;   // filtro: nasconde i filmati con veicoli
const shown = (c) => !hidden.has(c.id) && !(noVehicles && c.vehicle);
const activeNow = (ms) => activeAt(clips, ms).filter(shown);
const tiles = new Map(); // filmato -> { box, video, label, clip }
// Velocità: i valori negativi rallentano (-2 = metà), 0 è quella normale, i positivi accelerano.
const SPEEDS = [-4, -2, -1.5, 0, 1.5, 2, 4];
const rateOf = (s) => (s < 0 ? 1 / -s : s || 1);
let from = 0;
let to = 0;
let pxPerMs = 0;
let request = 0;      // l'ultima richiesta vince se se ne lanciano più di una

const pad = (n) => String(n).padStart(2, '0');
const dayStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const timeLabel = (ms, step) => fmtDate(ms, step >= 86400_000 ? { day: '2-digit', month: '2-digit' }
  : step < 60_000 ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } : { hour: '2-digit', minute: '2-digit' });

function build() {
  const main = el('div', { class: 'tl-main' }, el('p', { class: 'note tl-gap' }, t('tl.gap')));
  const left = el('div', { class: 'tl-side' });
  const right = el('div', { class: 'tl-side' });
  const info = el('div', { class: 'tl-info note' });
  const playBtn = el('button', { type: 'button', class: 'primary', onclick: toggle }, '▶');
  const speed = el('select', { title: t('tl.speed') }, ...SPEEDS.map((v) => new Option(v ? `${v > 0 ? '+' : '−'}${Math.abs(v)}×` : '0 (1×)', v)));
  speed.value = SPEEDS.includes(Number(pref.get('tlRate'))) ? String(Number(pref.get('tlRate'))) : '0';
  speed.onchange = () => { pref.set('tlRate', speed.value); sync(); };
  const sound = el('button', { type: 'button', title: t('tile.audio'), onclick: () => { muted = !muted; sound.textContent = muted ? '🔇' : '🔊'; sync(); } }, '🔇');
  muted = true;
  const fromIn = el('input', { type: 'datetime-local' });
  const toIn = el('input', { type: 'datetime-local' });
  const camSel = el('select', {}, new Option(t('ev.allCams'), ''), ...state.cameras.map((c) => new Option(c.name, c.id)), ...(state.me?.role === 'admin' ? [new Option(t('src.imported'), 'cam_0000c0de')] : []));
  const apply = () => {
    const a = new Date(fromIn.value).getTime(), b = new Date(toIn.value).getTime();
    if (!(b > a)) { toast(t('tl.badRange'), { kind: 'err' }); return; }
    load(a, b);
  };
  fromIn.onchange = toIn.onchange = apply;
  camSel.onchange = apply;
  // Un giorno intero: si sceglie la data (o ← →) e si vede dalla mezzanotte alla mezzanotte; per oggi fino a adesso.
  const dayIn = el('input', { type: 'date', max: dayStr(new Date()), title: t('tl.day') });
  const loadDay = (str) => {
    const [y, m, d] = str.split('-').map(Number);
    if (!y) return;
    if (new Date(y, m - 1, d).getTime() > Date.now()) { str = dayStr(new Date()); return loadDay(str); } // a typed future day
    dayIn.value = str;
    load(new Date(y, m - 1, d).getTime(), Math.min(new Date(y, m - 1, d + 1).getTime(), Date.now()), true);
  };
  const step = (n) => {
    const [y, m, d] = (dayIn.value || dayStr(new Date())).split('-').map(Number);
    const next = new Date(y, m - 1, d + n);
    if (next > new Date()) return;
    loadDay(dayStr(next));
  };
  dayIn.onchange = () => { loadDay(dayIn.value); exporter?.refresh(); };
  const dayBar = [el('span', { class: 'tl-day' }, el('button', { type: 'button', title: t('tl.dayPrev'), onclick: () => step(-1) }, '◀'), dayIn, el('button', { type: 'button', title: t('tl.dayNext'), onclick: () => step(1) }, '▶'))];
  const presets = RANGES.map(([label, ms]) => el('button', { type: 'button', onclick: () => load(Date.now() - ms, Date.now()) }, t(`tl.r${label}`)));
  presets.push(el('button', { type: 'button', onclick: () => { const d = new Date(); d.setHours(0, 0, 0, 0); load(d.getTime(), Date.now()); } }, t('tl.today')));

  const noVeh = el('input', { type: 'checkbox' });
  noVeh.onchange = () => { noVehicles = noVeh.checked; if (ui) { draw(true); sync(); } };
  const zoom = el('input', { type: 'range', min: 0, max: 100, value: 0, title: t('tl.zoom') });
  zoom.oninput = () => draw(true);

  const labels = el('div', { class: 'tl-labels' });
  const canvas = el('div', { class: 'tl-canvas' });
  const scroll = el('div', { class: 'tl-scroll' }, canvas);
  const head = el('div', { class: 'tl-playhead', hidden: true });

  const exporter = state.me?.role === 'admin' ? dayExportBar({ getDay: () => dayIn.value || dayStr(new Date()), getCam: () => camSel.value }) : null;
  const dlg = el('dialog', { class: 'timeline' },
    el('div', { class: 'dlg-head' }, el('h2', {}, t('tl.title')), el('div', { class: 'spacer' }), el('button', { type: 'button', onclick: () => dlg.close() }, '✕')),
    el('div', { class: 'tl-player' }, left, main, right),
    el('div', { class: 'tl-bar' },
      el('button', { type: 'button', title: t('tl.prev'), onclick: () => skip(-1) }, '⏮'),
      playBtn,
      el('button', { type: 'button', title: t('tl.next'), onclick: () => skip(1) }, '⏭'),
      speed, sound, info),
    el('div', { class: 'tl-bar' }, el('label', {}, t('tl.from'), fromIn), el('label', {}, t('tl.to'), toIn), ...dayBar, ...presets, camSel, el('label', {}, noVeh, t('tl.noVehicles')), el('label', { class: 'tl-zoom' }, t('tl.zoom'), zoom)),
    ...(exporter ? [exporter] : []),
    el('div', { class: 'tl-tracks' }, labels, scroll));
  dlg.addEventListener('close', () => { exporter?.stop(); hidden.clear(); playing = false; dropTiles(); dlg.remove(); ui = null; clips = []; current = -1; });
  // Rotella sulle tracce: zoom attorno al punto sotto il mouse; con Maiusc scorre in orizzontale.
  scroll.addEventListener('wheel', (e) => {
    if (e.shiftKey || !clips.length) return;
    e.preventDefault();
    const x = e.clientX - scroll.getBoundingClientRect().left;
    const at = from + (scroll.scrollLeft + x) / pxPerMs;
    zoom.value = Math.max(0, Math.min(100, Number(zoom.value) - Math.sign(e.deltaY) * 5));
    draw();
    scroll.scrollLeft = (at - from) * pxPerMs - x;
  }, { passive: false });
  // La barra rossa (o il righello) si trascina per andare avanti e indietro a mano.
  const scrubTo = (e) => seek(Math.max(from, Math.min(to, from + (e.clientX - canvas.getBoundingClientRect().left) / pxPerMs)));
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.target.closest('.tl-ruler, .tl-playhead')) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    scrubbing = true;
    scrubTo(e);
  });
  canvas.addEventListener('pointermove', (e) => { if (scrubbing) scrubTo(e); });
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => { if (scrubbing) { scrubbing = false; sync(); } });
  dlg.addEventListener('keydown', (e) => { if (e.code === 'Space' && !['INPUT', 'SELECT', 'BUTTON', 'VIDEO'].includes(e.target.tagName)) { e.preventDefault(); toggle(); } });
  document.body.append(dlg);
  return { exporter, dayIn, dlg, main, left, right, info, playBtn, speed, fromIn, toIn, camSel, zoom, labels, scroll, canvas, head };
}

async function load(a, b, isDay = false) {
  from = a; to = b;
  if (!isDay) ui.dayIn.value = dayStr(new Date(b - 1)); // the day the range ends on
  ui.exporter?.refresh();
  ui.fromIn.value = toInput(a);
  ui.toIn.value = toInput(b);
  const mine = ++request;
  const q = new URLSearchParams({ from: String(Math.round(a)), to: String(Math.round(b)) });
  if (ui.camSel.value) q.set('cam', ui.camSel.value);
  let r;
  try { r = await api('GET', `/api/events/timeline?${q}`); } catch (err) { toast(errorText(err), { kind: 'err' }); return; }
  if (mine !== request || !ui) return;
  clips = r.clips;
  current = -1;
  setPlaying(false);
  dropTiles();
  mainId = null;
  const firstShown = clips.findIndex(shown);
  now = clips[Math.max(0, firstShown)]?.ts ?? a;
  ui.info.textContent = clips.length ? t(r.truncated ? 'tl.truncated' : 'tl.count', { n: clips.length }) : t('tl.empty');
  ui.zoom.value = 0;
  draw();
  if (firstShown >= 0) select(firstShown); else sync();
}

/** Tasto destro su un filmato: aprirlo in Eventi o (solo amministratore) cancellarlo. */
function clipMenu(c, x, y) {
  if (!ui) return;
  closeMenu();
  const when = `${c.camName} · ${fmtDate(c.ts, { dateStyle: 'short', timeStyle: 'medium' })}`;
  const item = (label, fn, cls = '') => el('button', { type: 'button', class: cls, onclick: () => { closeMenu(); fn(); } }, label);
  const menu = el('div', { class: 'tl-menu', style: `left:${Math.min(x, innerWidth - 200)}px;top:${Math.min(y, innerHeight - 110)}px` },
    el('div', { class: 'note' }, when),
    item(t('tl.openInEvents'), () => { setPlaying(false); openEventById(c.id); }),
    isAdmin() ? item(t('ev.delete'), async () => {
      if (!confirm(t('ev.deleteConfirm'))) return;
      try { await api('DELETE', `/api/events/${c.id}`); } catch (err) { toast(errorText(err), { kind: 'err' }); return; }
      if (!ui) return;
      clips = clips.filter((x) => x.id !== c.id);
      hidden.delete(c.id);
      dropTile(c.id);
      current = -1;
      draw(true);
      sync();
    }, 'danger') : null);
  ui.dlg.append(menu);
  const away = (e) => {
    if (e.type === 'pointerdown' && e.target.closest?.('.tl-menu')) return; // the click on an item still has to arrive
    for (const type of ['pointerdown', 'keydown']) document.removeEventListener(type, away, true);
    menu.remove();
  };
  setTimeout(() => { for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, away, true); });
}
function closeMenu() { ui?.dlg.querySelector('.tl-menu')?.remove(); }

/** Ridisegna righello e tracce; con `keep` resta centrato sul punto che si stava guardando. */
function draw(keep = false) {
  if (!ui) return;
  const { scroll, canvas, labels, head, zoom } = ui;
  const middle = keep && pxPerMs ? from + (scroll.scrollLeft + scroll.clientWidth / 2) / pxPerMs : null;
  const fit = Math.max(200, scroll.clientWidth - 4) / (to - from);
  // Zoom esponenziale: da "tutto l'arco visibile" fino a 20 pixel al secondo, senza superare 200.000 pixel in tutto
  // (con archi lunghi migliaia di tacche rallenterebbero il browser).
  const max = Math.max(fit, Math.min(0.02, 200_000 / (to - from)));
  pxPerMs = fit * (max / fit) ** (Number(zoom.value) / 100);
  const width = Math.round((to - from) * pxPerMs);
  const x = (ms) => (ms - from) * pxPerMs;
  const tracks = layoutTracks(clips.filter((c) => !(noVehicles && c.vehicle)), MIN_PX / pxPerMs);
  const step = tickStep(pxPerMs);

  const ruler = el('div', { class: 'tl-ruler' }, ...ticks(from, to, step).map((ms) => el('span', { style: `left:${x(ms)}px` }, timeLabel(ms, step))));
  const index = new Map(clips.map((c, i) => [c.id, i]));
  const lanes = tracks.map((track) => el('div', { class: 'tl-track', style: `height:${track.rows.length * ROW_H}px` },
    ...track.rows.flatMap((row, r) => row.map((c) => el('button', {
      type: 'button', class: `tl-clip k-${c.kind}${index.get(c.id) === current ? ' on' : ''}${hidden.has(c.id) ? ' off' : ''}`, dataset: { id: c.id }, disabled: hidden.has(c.id),
      style: `left:${x(c.ts)}px;width:${Math.max(MIN_PX, c.dur * 1000 * pxPerMs)}px;top:${r * ROW_H + 2}px`,
      title: `${c.camName} · ${t(`kind.${c.kind}`)} · ${fmtDate(c.ts, { dateStyle: 'short', timeStyle: 'medium' })}`,
      onclick: () => { select(index.get(c.id)); setPlaying(true); },
      oncontextmenu: (e) => { e.preventDefault(); clipMenu(c, e.clientX, e.clientY); },
    }, t(`kind.${c.kind}`))))));
  canvas.style.width = `${width}px`;
  canvas.replaceChildren(ruler, ...lanes, head);
  const eye = (row) => {
    const off = row.every((c) => hidden.has(c.id));
    return el('button', {
      type: 'button', class: `tl-eye${off ? ' off' : ''}`, title: t(off ? 'tl.eyeShow' : 'tl.eyeHide'),
      onclick: () => { for (const c of row) { if (off) hidden.delete(c.id); else hidden.add(c.id); } draw(true); sync(); },
    }, '👁');
  };
  labels.replaceChildren(el('div', { class: 'tl-ruler' }), ...tracks.map((track) => el('div', { class: 'tl-track', style: `height:${track.rows.length * ROW_H}px` },
    ...track.rows.map((row, r) => el('div', { class: 'tl-lrow' }, eye(row), r === 0 ? el('span', {}, track.camName) : '')))));
  if (middle !== null) scroll.scrollLeft = x(middle) - scroll.clientWidth / 2;
  moveHead();
}

let muted = true;
let scrubbing = false;
let last = 0; // istante dell'ultimo fotogramma di riproduzione

const rate = () => rateOf(Number(ui.speed.value));

function dropTile(id) {
  const tile = tiles.get(id);
  if (!tile) return;
  tile.video.removeAttribute('src');
  tile.video.load();
  tile.box.remove();
  tiles.delete(id);
}
const dropTiles = () => { for (const id of [...tiles.keys()]) dropTile(id); };

/** Un riquadro per telecamera presente nell'istante corrente. */
function tileFor(c) {
  let tile = tiles.get(c.id);
  if (!tile) {
    const video = el('video', { playsInline: true, muted: true, preload: 'auto' });
    const label = el('span', {});
    const box = el('div', { class: 'tl-view', title: c.camName }, video, label);
    box.onclick = () => { mainId = c.id; sync(); };
    box.ondblclick = () => video.requestFullscreen?.();
    tile = { box, video, label, clip: null };
    video.addEventListener('loadedmetadata', () => { // la durata vera sostituisce quella stimata
      const clip = tile.clip;
      if (!clip || !Number.isFinite(video.duration) || Math.abs(video.duration - clip.dur) < 0.5) return;
      clip.dur = video.duration;
      const node = ui?.canvas.querySelector(`.tl-clip[data-id="${clip.id}"]`);
      if (node) node.style.width = `${Math.max(MIN_PX, clip.dur * 1000 * pxPerMs)}px`;
    });
    video.addEventListener('loadeddata', () => sync());
    tiles.set(c.id, tile);
  }
  if (tile.clip?.id !== c.id) {
    tile.clip = c;
    tile.video.src = `/media/${c.preview || c.clip}`;
    tile.video.poster = c.snapshot ? `/media/${c.snapshot}` : '';
  }
  tile.label.textContent = c.camName;
  return tile;
}

/** Porta un video sull'istante della barra: in riproduzione scorre da sé, in pausa si posiziona. */
function drive(tile, isMain) {
  const { video, clip } = tile;
  const want = Math.max(0, (now - clip.ts) / 1000);
  const forward = playing && !scrubbing;
  video.muted = !isMain || muted || !forward;
  if (forward) {
    video.playbackRate = rate();
    if (Math.abs(video.currentTime - want) > 0.4 * Math.max(1, rate()) && !video.seeking) video.currentTime = want;
    if (video.paused && !video.ended) video.play().catch(() => {});
  } else {
    if (!video.paused) video.pause();
    if (!video.seeking && Math.abs(video.currentTime - want) > 0.08) video.currentTime = want;
  }
}

/** Mette a video i filmati dell'istante `now`: quello grande al centro, gli altri ai lati. */
function sync() {
  if (!ui) return;
  const active = activeNow(now);
  const main = active.find((c) => c.id === mainId) || active[0];
  for (const id of [...tiles.keys()]) if (!active.some((c) => c.id === id)) dropTile(id);
  const others = active.filter((c) => c !== main).sort((a, b) => a.camName.localeCompare(b.camName) || a.ts - b.ts);
  const half = Math.min(others.length, Math.max(3, Math.ceil(others.length / 2)));
  const place = (parent, list) => list.forEach((c, i) => {
    const { box } = tileFor(c);
    if (parent.children[i] !== box) parent.insertBefore(box, parent.children[i] || null);
  });
  if (main) {
    const { box } = tileFor(main);
    if (box.parentNode !== ui.main) ui.main.append(box);
  }
  place(ui.left, others.slice(0, half));
  place(ui.right, others.slice(half));
  ui.main.classList.toggle('gap', !main);
  for (const c of active) {
    const tile = tiles.get(c.id);
    tile.box.classList.toggle('big', c === main);
    drive(tile, c === main);
  }
  const index = main ? clips.indexOf(main) : -1;
  if (index !== current) {
    current = index;
    ui.canvas.querySelector('.tl-clip.on')?.classList.remove('on');
    if (main) ui.canvas.querySelector(`.tl-clip[data-id="${main.id}"]`)?.classList.add('on');
  }
  const clock = fmtDate(now, { dateStyle: 'short', timeStyle: 'medium' });
  const text = main ? `${index + 1}/${clips.length} · ${main.camName} · ${t(`kind.${main.kind}`)} · ${clock}` : clips.length ? clock : ui.info.textContent;
  if (ui.info.textContent !== text) ui.info.textContent = text;
  moveHead();
}

/** Va a un istante (clic o trascinamento). */
function seek(ms) {
  now = ms;
  sync();
}

/** Filmato precedente/successivo, saltando quelli nascosti. */
function skip(dir) {
  for (let i = current + dir; i >= 0 && i < clips.length; i += dir) if (shown(clips[i])) { select(i); return; }
}

function select(i) {
  const c = clips[i];
  if (!c || !ui) return;
  mainId = c.id;
  current = -1;
  seek(c.ts);
  const node = ui.canvas.querySelector(`.tl-clip[data-id="${c.id}"]`);
  const { scroll } = ui;
  if (node && (node.offsetLeft < scroll.scrollLeft || node.offsetLeft > scroll.scrollLeft + scroll.clientWidth - 40)) scroll.scrollLeft = node.offsetLeft - 40;
}

function step(stamp) {
  if (!ui || !playing) return;
  const dt = Math.min(250, stamp - last);
  last = stamp;
  if (!scrubbing) {
    const before = now;
    now += dt * rate();
    if (!activeNow(now).length) { // vuoto: si salta al filmato successivo
      const jump = nextStart(clips.filter(shown), before);
      if (jump === null) { now = before; setPlaying(false); return; }
      now = jump;
    }
    sync();
    keepHeadVisible();
  }
  requestAnimationFrame(step);
}

function setPlaying(value) {
  if (!ui) return;
  const start = value && !playing;
  playing = value;
  ui.playBtn.textContent = value ? '⏸' : '▶';
  if (start) { last = performance.now(); requestAnimationFrame(step); }
  sync();
}

function toggle() {
  if (!ui || !clips.length) return;
  if (playing) return setPlaying(false);
  // Arrivati in fondo, Play ricomincia dal primo.
  const visible = clips.filter(shown);
  if (!visible.length) return;
  if (now >= Math.max(...visible.map(endOf)) - 100) seek(visible[0].ts);
  setPlaying(true);
}

function moveHead() {
  if (!ui) return;
  ui.head.hidden = !clips.length;
  ui.head.style.transform = `translateX(${(now - from) * pxPerMs}px)`;
}

function keepHeadVisible() {
  const { scroll } = ui;
  const x = (now - from) * pxPerMs;
  if (x < scroll.scrollLeft || x > scroll.scrollLeft + scroll.clientWidth - 20) scroll.scrollLeft = x - scroll.clientWidth / 3;
}
export function openTimeline() {
  if (ui) return;
  ui = build();
  ui.dlg.showModal();
  load(Date.now() - 24 * 3600_000, Date.now());
}

export function initTimeline() {
  $('#btn-timeline')?.addEventListener('click', openTimeline);
}

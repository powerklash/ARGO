// Database locale (SQLite integrato in Node): eventi, persone e volti, mezzi.
// File: data/cam-app.db. Le immagini e i filmati stanno in data/events/.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { DATA } from './paths.js';

export const EVENTS_DIR = path.join(DATA, 'events');
fs.mkdirSync(EVENTS_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA, 'cam-app.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,            -- millisecondi
    cam_id TEXT NOT NULL,
    cam_name TEXT NOT NULL,
    kind TEXT NOT NULL,             -- person | vehicle | pet | face | package | motion | visitor
    snapshot TEXT,                  -- percorso relativo a data/events
    clip TEXT,
    vehicle_type TEXT,              -- car | truck | bus | motorcycle | bicycle
    vehicle_color TEXT,             -- white | black | grey | silver | red | blue | green | yellow | orange | brown
    plate TEXT,
    person_id INTEGER,              -- persona riconosciuta (se c'è)
    meta TEXT
  );
  CREATE INDEX IF NOT EXISTS events_ts ON events(ts);
  CREATE INDEX IF NOT EXISTS events_cam ON events(cam_id, ts);
  CREATE TABLE IF NOT EXISTS persons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,                      -- NULL = non ancora identificata
    created INTEGER NOT NULL,
    note TEXT
  );
  CREATE TABLE IF NOT EXISTS faces (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    person_id INTEGER REFERENCES persons(id) ON DELETE CASCADE,
    event_id INTEGER,
    embedding BLOB NOT NULL,        -- vettore Float32 normalizzato
    crop TEXT,                      -- miniatura del volto
    ts INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS faces_person ON faces(person_id);
  CREATE INDEX IF NOT EXISTS faces_event ON faces(event_id);

  -- Accesso: utenti, sessioni e telecamere abilitate per ciascun utente.
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT,
    role TEXT NOT NULL DEFAULT 'user',      -- admin | user
    pw_hash TEXT NOT NULL,                  -- scrypt$N$r$p$sale$hash
    must_change INTEGER NOT NULL DEFAULT 0, -- obbliga a cambiare la password al prossimo accesso
    disabled INTEGER NOT NULL DEFAULT 0,
    created INTEGER NOT NULL,
    last_login INTEGER
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,            -- SHA-256 del cookie: il cookie in chiaro non si salva
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    expires INTEGER NOT NULL,
    ip TEXT,
    ua TEXT
  );
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
  CREATE TABLE IF NOT EXISTS user_cameras (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    camera_id TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 1,       -- 1 = vede, 2 = vede e controlla
    PRIMARY KEY (user_id, camera_id)
  );
  -- Recupero password dell'amministratore: 3 domande scelte da lui; le risposte restano solo come hash scrypt.
  CREATE TABLE IF NOT EXISTS recovery (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    questions TEXT NOT NULL,                -- JSON: 3 domande
    answers TEXT NOT NULL,                  -- JSON: 3 hash scrypt delle risposte normalizzate
    updated INTEGER NOT NULL
  );
`);
db.exec('PRAGMA foreign_keys = ON');
// Utente "schermo dell'host": solo visione, accesso automatico dallo schermo del server (vedi lib/auth.js).
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'kiosk')) db.exec('ALTER TABLE users ADD COLUMN kiosk INTEGER NOT NULL DEFAULT 0');
// Animali riconosciuti: stesse tabelle delle persone, con la specie (cat, dog, bird…); NULL = persona.
if (!db.prepare('PRAGMA table_info(persons)').all().some((c) => c.name === 'species')) db.exec('ALTER TABLE persons ADD COLUMN species TEXT');
// Archivio: `archived` = 1 se il filmato dell'evento è stato spostato nell'archivio di rete, 2 se anche immagine e anteprima; `bytes` = spazio di immagine + filmato.
const eventCols = db.prepare('PRAGMA table_info(events)').all().map((c) => c.name);
if (!eventCols.includes('archived')) db.exec('ALTER TABLE events ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
if (!eventCols.includes('bytes')) db.exec('ALTER TABLE events ADD COLUMN bytes INTEGER');
// Anteprima leggera del filmato (H.264, bassa risoluzione) per la riproduzione; l'originale resta alla massima qualità per il download.
if (!eventCols.includes('preview')) db.exec('ALTER TABLE events ADD COLUMN preview TEXT');
// Veicolo riconosciuto (scheda Veicoli) e percorso dei riquadri che seguono la figura nel filmato.
if (!eventCols.includes('vehicle_id')) db.exec('ALTER TABLE events ADD COLUMN vehicle_id INTEGER');
if (!eventCols.includes('tracks')) db.exec('ALTER TABLE events ADD COLUMN tracks TEXT');
// Trascrizione dell'audio del filmato: JSON { text, lang, model, at } (text vuoto = nessun parlato).
if (!eventCols.includes('transcript')) db.exec('ALTER TABLE events ADD COLUMN transcript TEXT');
// Suggerimento: una persona/animale/veicolo nuovo che somiglia a uno già presente (da unire, se è lo stesso).
const personCols = db.prepare('PRAGMA table_info(persons)').all().map((c) => c.name);
if (!personCols.includes('suggest_id')) db.exec('ALTER TABLE persons ADD COLUMN suggest_id INTEGER');
if (!personCols.includes('auto_recognize')) db.exec('ALTER TABLE persons ADD COLUMN auto_recognize INTEGER NOT NULL DEFAULT 0'); // auto riconoscimento (solo persone con nome)
if (!personCols.includes('suggest_sim')) db.exec('ALTER TABLE persons ADD COLUMN suggest_sim REAL');

// Un evento può mostrare più persone, animali o veicoli: ogni soggetto riconosciuto è un legame (evento, soggetto).
// Le colonne person_id / vehicle_id dell'evento restano come "principale" (la persona o l'animale, e il veicolo, più
// in evidenza) e si ricavano dai legami (syncMains); la ricerca e i badge usano i legami.
db.exec(`
  CREATE TABLE IF NOT EXISTS event_subjects (
    event_id INTEGER NOT NULL,
    person_id INTEGER NOT NULL,
    PRIMARY KEY (event_id, person_id)
  );
  CREATE INDEX IF NOT EXISTS event_subjects_person ON event_subjects(person_id);
`);
// Prima volta: i legami si ricavano dagli eventi e dalle immagini già salvate.
if (!db.prepare('SELECT 1 FROM event_subjects LIMIT 1').get()) {
  db.exec(`
    INSERT OR IGNORE INTO event_subjects SELECT id, person_id FROM events WHERE person_id IS NOT NULL;
    INSERT OR IGNORE INTO event_subjects SELECT id, vehicle_id FROM events WHERE vehicle_id IS NOT NULL;
    INSERT OR IGNORE INTO event_subjects SELECT DISTINCT event_id, person_id FROM faces WHERE event_id IS NOT NULL AND event_id IN (SELECT id FROM events);
  `);
}

// Raggruppamento dei soggetti simili (lib/face-match.js, clusterSubjects): cosa ha risposto l'utente, per imparare.
// `person_apart` = coppie che non sono lo stesso soggetto (non si riproporranno insieme); `group_feedback` = somiglianze
// viste in risposte «stesso» / «non stesso», per spostare la soglia di raggruppamento (una riga per tipo: people, pets, vehicles).
db.exec(`
  CREATE TABLE IF NOT EXISTS person_apart (a INTEGER NOT NULL, b INTEGER NOT NULL, PRIMARY KEY (a, b));
  CREATE TABLE IF NOT EXISTS group_feedback (id INTEGER PRIMARY KEY, grp TEXT NOT NULL, sim REAL NOT NULL, same INTEGER NOT NULL, ts INTEGER NOT NULL);
`);

// Allarmi di sistema (spazio, telecamera offline, errori…): una riga per episodio. `akey` identifica la condizione
// (es. "cam-offline:<id>"); `resolved` = istante in cui è rientrata (NULL = ancora attiva).
db.exec(`
  CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    akey TEXT NOT NULL,
    type TEXT NOT NULL,
    level TEXT NOT NULL,            -- info | warn | crit
    cam_id TEXT,
    cam_name TEXT,
    meta TEXT,
    resolved INTEGER
  );
  CREATE INDEX IF NOT EXISTS alerts_ts ON alerts(ts);
`);

// Notifiche push: un'iscrizione per ogni browser (telefono o PC) che le ha chieste. `prefs` = JSON delle scelte di quel
// dispositivo (tipi di evento, telecamere escluse, soggetti silenziati, allarmi di sistema).
db.exec(`
  CREATE TABLE IF NOT EXISTS push_subs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    prefs TEXT NOT NULL,
    lang TEXT NOT NULL DEFAULT 'it',
    ua TEXT,
    created INTEGER NOT NULL,
    last_ok INTEGER,
    fails INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS push_subs_user ON push_subs(user_id);
`);

// Le query si preparano una volta sola (con un tetto: quelle con elenchi IN di lunghezza diversa sono testi diversi).
const statements = new Map();
const q = (sql) => {
  let st = statements.get(sql);
  if (!st) {
    if (statements.size >= 300) statements.clear();
    statements.set(sql, (st = db.prepare(sql)));
  }
  return st;
};
db.exec('CREATE INDEX IF NOT EXISTS events_snapshot ON events(snapshot)');
db.exec('CREATE INDEX IF NOT EXISTS events_preview ON events(preview)');
db.exec("CREATE INDEX IF NOT EXISTS events_hub ON events(json_extract(meta, '$.hubName'))");
db.exec('CREATE INDEX IF NOT EXISTS events_clip ON events(clip)'); // filmato -> evento (archivio, media)

export function insertEvent(e) {
  const r = q(
    `INSERT INTO events (ts, cam_id, cam_name, kind, snapshot, clip, vehicle_type, vehicle_color, plate, person_id, meta, bytes, vehicle_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    e.ts, e.camId, e.camName, e.kind, e.snapshot ?? null, e.clip ?? null, e.vehicleType ?? null,
    e.vehicleColor ?? null, e.plate ?? null, e.personId ?? null, e.meta ? JSON.stringify(e.meta) : null, e.bytes ?? null, e.vehicleId ?? null,
  );
  return Number(r.lastInsertRowid);
}

const COLS = { ts: 'ts', vehicleId: 'vehicle_id', tracks: 'tracks', preview: 'preview', bytes: 'bytes', kind: 'kind', snapshot: 'snapshot', clip: 'clip', vehicleType: 'vehicle_type', vehicleColor: 'vehicle_color', plate: 'plate', personId: 'person_id' };
export function updateEvent(id, patch) {
  const sets = [];
  const vals = [];
  for (const [k, col] of Object.entries(COLS)) {
    if (patch[k] !== undefined) { sets.push(`${col} = ?`); vals.push(patch[k]); }
  }
  if (patch.meta !== undefined) { sets.push('meta = ?'); vals.push(JSON.stringify(patch.meta)); }
  if (sets.length) q(`UPDATE events SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
}

const rowToEvent = (r) => r && {
  id: r.id, ts: r.ts, camId: r.cam_id, camName: r.cam_name, kind: r.kind, snapshot: r.snapshot, clip: r.clip,
  vehicleType: r.vehicle_type, vehicleColor: r.vehicle_color, plate: r.plate, personId: r.person_id,
  personName: r.person_name ?? null, personSpecies: r.person_species ?? null, vehicleId: r.vehicle_id ?? null,
  vehicleName: r.vehicle_name ?? null, vehicleSpecies: r.vehicle_species ?? null, tracks: r.tracks ?? null,
  archived: !!r.archived, archivedAll: r.archived === 2, preview: r.preview ?? null, transcript: r.transcript ? JSON.parse(r.transcript) : null, meta: r.meta ? JSON.parse(r.meta) : null,
};

const EV_SELECT = `SELECT e.*, p.name AS person_name, p.species AS person_species, v.name AS vehicle_name, v.species AS vehicle_species
  FROM events e LEFT JOIN persons p ON p.id = e.person_id LEFT JOIN persons v ON v.id = e.vehicle_id`;

/** Aggiunge a ogni evento `subjects`: tutte le persone, gli animali e i veicoli riconosciuti ({ id, name, species }). */
function attachSubjects(list) {
  const ids = list.filter(Boolean).map((e) => e.id);
  const by = new Map();
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200);
    const rows = q(
      `SELECT s.event_id AS eventId, p.id, p.name, p.species FROM event_subjects s JOIN persons p ON p.id = s.person_id
       WHERE s.event_id IN (${part.map(() => '?').join(',')}) ORDER BY (p.species IS NOT NULL), s.rowid`,
    ).all(...part);
    for (const r of rows) { if (!by.has(r.eventId)) by.set(r.eventId, []); by.get(r.eventId).push({ id: r.id, name: r.name, species: r.species }); }
  }
  for (const e of list) if (e) e.subjects = by.get(e.id) || [];
  return list;
}

export const getEvent = (id) => attachSubjects([rowToEvent(q(`${EV_SELECT} WHERE e.id = ?`).get(id))])[0];

/**
 * Ricerca eventi. filter: { camIds, kinds, from, to, hours:[da,a], vehicleTypes, colors, personIds,
 * onlyKnown, plate, limit, offset }
 */
/** Quanti eventi (delle telecamere indicate) sono arrivati dopo `since`. */
export function countEventsSince(since, camIds) {
  if (!camIds?.length) return 0;
  return q(`SELECT COUNT(*) AS n FROM events WHERE ts > ? AND cam_id IN (${camIds.map(() => '?').join(',')})`).get(since, ...camIds).n;
}

/** Filmati tra `from` e `to` delle telecamere indicate, in ordine di tempo (se sono troppi, i più recenti). */
export function timelineEvents(from, to, camIds, limit) {
  if (!camIds.length) return [];
  return q(`SELECT id, ts, cam_id AS camId, cam_name AS camName, kind, snapshot, clip, preview, json_extract(meta, '$.hubEnd') AS hubEnd,
      (kind = 'vehicle' OR vehicle_type IS NOT NULL) AS vehicle
      FROM events WHERE clip IS NOT NULL AND ts >= ? AND ts <= ? AND cam_id IN (${camIds.map(() => '?').join(',')}) ORDER BY ts DESC LIMIT ?`)
    .all(from, to, ...camIds, limit).reverse();
}

/** Filmati con inizio tra `from` (incluso) e `to` (escluso), dal più vecchio; a pari orario in ordine di arrivo. */
export function clipsBetween(from, to, camIds = null) {
  if (camIds && !camIds.length) return [];
  const cams = camIds ? ` AND cam_id IN (${camIds.map(() => '?').join(',')})` : '';
  return q(`SELECT id, ts, clip, archived FROM events WHERE clip IS NOT NULL AND ts >= ? AND ts < ?${cams} ORDER BY ts ASC, id ASC`).all(from, to, ...(camIds || []));
}

export function queryEvents(f = {}) {
  const where = [];
  const args = [];
  const inList = (col, list) => {
    if (list?.length) { where.push(`${col} IN (${list.map(() => '?').join(',')})`); args.push(...list); }
  };
  inList('e.cam_id', f.camIds);
  // Tipo di evento: quelli indicati, oppure (con vehicleAny) anche ogni evento in cui è stato riconosciuto un mezzo.
  const kindParts = [];
  if (f.kinds?.length) { kindParts.push(`e.kind IN (${f.kinds.map(() => '?').join(',')})`); args.push(...f.kinds); }
  if (f.vehicleAny) kindParts.push("(e.kind = 'vehicle' OR e.vehicle_type IS NOT NULL)");
  if (kindParts.length) where.push(`(${kindParts.join(' OR ')})`);
  inList('e.vehicle_type', f.vehicleTypes);
  inList('e.vehicle_color', f.colors);
  if (f.personIds?.length) { // persona, animale o veicolo: anche uno solo tra quelli riconosciuti nell'evento
    const ph = f.personIds.map(() => '?').join(',');
    where.push(`(e.person_id IN (${ph}) OR e.vehicle_id IN (${ph}) OR EXISTS (SELECT 1 FROM event_subjects s WHERE s.event_id = e.id AND s.person_id IN (${ph})))`);
    args.push(...f.personIds, ...f.personIds, ...f.personIds);
  }
  for (const pid of f.allPersonIds || []) { // l'evento deve contenere tutti i soggetti scelti
    where.push('(e.person_id = ? OR e.vehicle_id = ? OR EXISTS (SELECT 1 FROM event_subjects s WHERE s.event_id = e.id AND s.person_id = ?))');
    args.push(pid, pid, pid);
  }
  if (f.from != null) { where.push('e.ts >= ?'); args.push(f.from); }
  if (f.to != null) { where.push('e.ts < ?'); args.push(f.to); }
  if (f.plate) { where.push('e.plate LIKE ?'); args.push(`%${f.plate}%`); }
  if (f.onlyKnown) where.push('(e.person_id IS NOT NULL OR e.vehicle_id IS NOT NULL OR EXISTS (SELECT 1 FROM event_subjects s WHERE s.event_id = e.id))');
  // Fascia oraria (es. "di sera"), sull'ora locale del server e anche a cavallo della mezzanotte. Sta nella query, prima
  // di LIMIT: filtrando dopo, una pagina di 60 eventi ne mostrava pochi e la pagina successiva saltava risultati.
  if (Array.isArray(f.hours) && f.hours.length === 2) {
    const [a, b] = f.hours.map((n) => Math.max(0, Math.min(24, Math.trunc(Number(n)) || 0)));
    const h = "CAST(strftime('%H', e.ts / 1000, 'unixepoch', 'localtime') AS INTEGER)";
    where.push(a <= b ? `(${h} >= ? AND ${h} < ?)` : `(${h} >= ? OR ${h} < ?)`);
    args.push(a, b);
  }
  // Eventi "vuoti": movimento senza nessun soggetto, mezzo o targa riconosciuti. I video importati da USB non ne fanno
  // parte, salvo richiesta esplicita (f.emptyImported): non si propongono mai da cancellare per sbaglio.
  if (f.empty) {
    where.push("e.kind = 'motion' AND e.person_id IS NULL AND e.vehicle_id IS NULL AND e.vehicle_type IS NULL AND e.plate IS NULL AND NOT EXISTS (SELECT 1 FROM event_subjects s WHERE s.event_id = e.id)");
    if (!f.emptyImported) where.push("COALESCE(json_extract(e.meta, '$.source'), '') != 'usb-import'");
  }
  const dir = f.order === 'asc' ? 'ASC' : 'DESC';
  const sql = `${EV_SELECT}
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY e.ts ${dir}, e.id ${dir} LIMIT ? OFFSET ?`;
  const limit = Math.max(1, Math.min(500, Math.trunc(Number(f.limit)) || 60));
  const offset = Math.max(0, Math.trunc(Number(f.offset)) || 0);
  return attachSubjects(q(sql).all(...args, limit, offset).map(rowToEvent));
}

export function deleteEvent(id) {
  const e = getEvent(id);
  q('DELETE FROM events WHERE id = ?').run(id);
  const crops = forgetFaces([id]); // volti e impronte di quell'evento spariscono con lui
  return e && { ...e, crops };
}

export const NAMED_SAMPLES_KEPT = 10;

/**
 * Cancella immagini imparate e impronte (dati biometrici) degli eventi indicati, i loro legami e i soggetti senza nome
 * rimasti vuoti. Con `keepNamed` i soggetti con un nome conservano i campioni tra i loro `keepNamed` più recenti,
 * staccati dall'evento. Restituisce le miniature da togliere dal disco.
 */
/** Tante scritture in una sola transazione: niente salvataggio su disco a ogni riga. */
function atomically(fn) {
  db.exec('BEGIN');
  try { const out = fn(); db.exec('COMMIT'); return out; } catch (err) { db.exec('ROLLBACK'); throw err; }
}

function forgetFaces(eventIds, { keepNamed = 0 } = {}) {
  return atomically(() => forgetEach(eventIds, keepNamed));
}
function forgetEach(eventIds, keepNamed) {
  const crops = [];
  const touched = new Set();
  for (const eventId of eventIds) {
    for (const f of q('SELECT f.id, f.person_id AS pid, f.crop, p.name FROM faces f LEFT JOIN persons p ON p.id = f.person_id WHERE f.event_id = ?').all(eventId)) {
      touched.add(f.pid);
      const keep = keepNamed && f.name && q('SELECT 1 FROM (SELECT id FROM faces WHERE person_id = ? ORDER BY ts DESC LIMIT ?) WHERE id = ?').get(f.pid, keepNamed, f.id);
      if (keep) q('UPDATE faces SET event_id = NULL WHERE id = ?').run(f.id);
      else { q('DELETE FROM faces WHERE id = ?').run(f.id); if (f.crop) crops.push(f.crop); }
    }
    for (const r of q('SELECT person_id AS pid FROM event_subjects WHERE event_id = ?').all(eventId)) touched.add(r.pid);
    q('DELETE FROM event_subjects WHERE event_id = ?').run(eventId);
  }
  for (const pid of touched) pruneIfEmpty(pid);
  return crops;
}

/**
 * Elimina gli eventi più vecchi di `days` giorni. Restituisce i file da cancellare: `local` nel CT, `remote` (filmati)
 * nell'archivio. Gli eventi con il filmato in archivio si eliminano solo con `includeArchived`.
 * I video importati da un disco esterno non scadono mai: hanno la data in cui sono stati girati (anche anni fa) e l'amministratore
 * li ha portati qui apposta; si eliminano a mano.
 */
export function purgeEvents(days, { includeArchived = false } = {}) {
  if (!days) return { local: [], remote: [] };
  const cutoff = Date.now() - days * 86400_000;
  const expired = `ts < ? AND COALESCE(json_extract(meta, '$.source'), '') != 'usb-import' ${includeArchived ? '' : 'AND archived = 0'}`;
  const rows = q(`SELECT id, snapshot, clip, archived, preview, tracks FROM events WHERE ${expired}`).all(cutoff);
  q(`DELETE FROM events WHERE ${expired}`).run(cutoff);
  // I campioni degli eventi scaduti si cancellano; dei soggetti con un nome restano i più recenti, o non si riconoscerebbero più.
  const local = forgetFaces(rows.map((r) => r.id), { keepNamed: NAMED_SAMPLES_KEPT });
  const remote = [];
  for (const r of rows) {
    if (r.snapshot) (r.archived === 2 ? remote : local).push(r.snapshot);
    if (r.preview) (r.archived === 2 ? remote : local).push(r.preview);
    if (r.tracks) local.push(r.tracks);
    if (r.clip) (r.archived ? remote : local).push(r.clip);
  }
  return { local, remote };
}

// ---------- archivio di rete ----------
/** Eventi con filmato, immagine o anteprima ancora nel CT (archived 0 o 1), più vecchi di `before` (millisecondi), dal più vecchio. */
export const archivable = (before, limit, after = null) => q(
  `SELECT id, ts, clip, snapshot, preview, archived FROM events WHERE ts < ? AND clip IS NOT NULL AND archived < 2${after ? ' AND (ts > ? OR (ts = ? AND id > ?))' : ''} ORDER BY ts, id LIMIT ?`,
).all(before, ...(after ? [after.ts, after.ts, after.id] : []), limit);
export const markArchived = (id, level = 2) => q('UPDATE events SET archived = ? WHERE id = ?').run(level, id);
/** Vero se il filmato `rel` appartiene a un evento il cui filmato è nell'archivio di rete. */
export const isClipArchived = (rel) => !!q('SELECT 1 FROM events WHERE clip = ? AND archived > 0 LIMIT 1').get(rel);
/** Vero se il file `rel` (filmato, immagine o anteprima) di un evento sta nell'archivio di rete. */
export const isMediaArchived = (rel) => !!q('SELECT 1 FROM events WHERE (clip = ? AND archived > 0) OR (archived = 2 AND (snapshot = ? OR preview = ?)) LIMIT 1').get(rel, rel, rel);
export const eventsWithoutPreview = (limit = 100) => q("SELECT id, clip FROM events WHERE clip IS NOT NULL AND archived = 0 AND preview IS NULL ORDER BY ts DESC LIMIT ?").all(limit);
export const eventsWithoutTranscript = (limit = 30) => q("SELECT id FROM events WHERE clip IS NOT NULL AND preview IS NOT NULL AND transcript IS NULL ORDER BY ts DESC LIMIT ?").all(limit);
/** Registra la trascrizione di un evento ({ text, lang, model, at }). */
export const setTranscript = (id, t) => q('UPDATE events SET transcript = ? WHERE id = ?').run(JSON.stringify(t), id);
export const eventsWithoutTracks = (limit = 60) => q("SELECT id FROM events WHERE preview IS NOT NULL AND tracks IS NULL ORDER BY ts DESC LIMIT ?").all(limit);
export const eventsWithoutBytes = (limit = 500) => q('SELECT id, snapshot, clip FROM events WHERE bytes IS NULL LIMIT ?').all(limit);

/** Conteggi e spazio per l'analisi della crescita (ultimi 7 giorni per giorno locale). */
export function eventStats() {
  const tot = q(`SELECT COUNT(*) AS n, COALESCE(SUM(archived > 0), 0) AS archived,
      COALESCE(SUM(CASE WHEN archived = 0 THEN bytes END), 0) AS localBytes,
      COALESCE(SUM(CASE WHEN archived > 0 THEN bytes END), 0) AS archivedBytes, MIN(ts) AS first FROM events`).get();
  const days = q(`SELECT date(ts / 1000, 'unixepoch', 'localtime') AS day, COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS bytes
      FROM events WHERE ts > ? GROUP BY day ORDER BY day`).all(Date.now() - 7 * 86400_000);
  return { ...tot, days };
}

// ---------- allarmi di sistema e registro ----------
const rowToAlert = (r) => r && { id: r.id, ts: r.ts, key: r.akey, type: r.type, level: r.level, camId: r.cam_id, camName: r.cam_name, meta: r.meta ? JSON.parse(r.meta) : null, resolved: r.resolved ?? null };

export function insertAlert(a) {
  const r = q('INSERT INTO alerts (ts, akey, type, level, cam_id, cam_name, meta) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(a.ts ?? Date.now(), a.key, a.type, a.level, a.camId ?? null, a.camName ?? null, a.meta ? JSON.stringify(a.meta) : null);
  return Number(r.lastInsertRowid);
}
export const getAlert = (id) => rowToAlert(q('SELECT * FROM alerts WHERE id = ?').get(id));
export const resolveAlert = (id, ts = Date.now()) => q('UPDATE alerts SET resolved = ? WHERE id = ? AND resolved IS NULL').run(ts, id);
export const updateAlertMeta = (id, level, meta) => q('UPDATE alerts SET level = ?, meta = ? WHERE id = ?').run(level, meta ? JSON.stringify(meta) : null, id);
export const activeAlerts = () => q('SELECT * FROM alerts WHERE resolved IS NULL').all().map(rowToAlert);
export function purgeAlerts(days) {
  q('DELETE FROM alerts WHERE ts < ? AND resolved IS NOT NULL').run(Date.now() - days * 86400_000);
  q('DELETE FROM alerts WHERE ts < ?').run(Date.now() - 4 * days * 86400_000); // anche quelli rimasti aperti, dopo molto tempo
}

/**
 * Registro: eventi e allarmi di sistema in un solo elenco, dal più recente. `camIds` = telecamere visibili (null =
 * tutte, amministratore); `system` = include gli allarmi che non riguardano una telecamera (solo amministratore).
 * `before` (ms) per la pagina successiva.
 */
export function journal({ camIds = null, system = false, before = null, limit = 80, search = null } = {}) {
  limit = Math.max(1, Math.min(200, Math.trunc(Number(limit)) || 80));
  if (camIds && !camIds.length && !system) return [];
  // Ricerca (frase interpretata da lib/search.js): i criteri sui soggetti valgono solo per gli eventi, quelli su tempo e
  // telecamera anche per gli allarmi. Una parola da allarme ("batteria", "offline") cerca solo tra gli allarmi.
  const f = search || null;
  const eventCriteria = !!f && !!(f.kinds || f.vehicleAny || f.vehicleTypes || f.colors || f.personIds || f.plate);
  const wantEvents = !f?.alertTypes || eventCriteria;
  const wantAlerts = !f || !!f.alertTypes || !eventCriteria;
  const upper = [before, f?.to].filter((x) => x != null);
  const to = upper.length ? Math.min(...upper) : undefined;
  let evCams = camIds || undefined;
  if (f?.camIds) evCams = camIds ? f.camIds.filter((id) => camIds.includes(id)) : f.camIds;
  const evs = !wantEvents || (evCams && !evCams.length) ? [] : queryEvents({ ...(f || {}), alertTypes: undefined, camIds: evCams, to, limit })
    .filter((e) => !e.meta?.test)
    .map((e) => ({ t: 'event', id: e.id, ts: e.ts, kind: e.kind, camId: e.camId, camName: e.camName, plate: e.plate, vehicleType: e.vehicleType, vehicleName: e.vehicleName, personName: e.personName, subjects: e.subjects, clip: !!e.clip, snapshot: !!e.snapshot, meta: e.meta }));
  let als = [];
  if (wantAlerts) {
    const where = ['(? IS NULL OR ts < ?)'];
    const args = [to ?? null, to ?? null];
    const parts = [];
    if (f?.camIds) { // una telecamera scelta: niente allarmi del server
      const ids = camIds ? f.camIds.filter((id) => camIds.includes(id)) : f.camIds;
      parts.push(`cam_id IN (${ids.map(() => '?').join(',') || 'NULL'})`); args.push(...ids);
    } else {
      if (system) parts.push('cam_id IS NULL');
      if (camIds === null) parts.push('cam_id IS NOT NULL');
      else if (camIds.length) { parts.push(`cam_id IN (${camIds.map(() => '?').join(',')})`); args.push(...camIds); }
    }
    where.push(`(${parts.join(' OR ')})`);
    if (f?.from != null) { where.push('ts >= ?'); args.push(f.from); }
    const types = f?.alertTypes?.filter((x) => x !== '*');
    if (types?.length) { where.push(`type IN (${types.map(() => '?').join(',')})`); args.push(...types); }
    if (Array.isArray(f?.hours) && f.hours.length === 2) {
      const [a, b] = f.hours.map((n) => Math.max(0, Math.min(24, Math.trunc(Number(n)) || 0)));
      const h = "CAST(strftime('%H', ts / 1000, 'unixepoch', 'localtime') AS INTEGER)";
      where.push(a <= b ? `(${h} >= ? AND ${h} < ?)` : `(${h} >= ? OR ${h} < ?)`);
      args.push(a, b);
    }
    als = q(`SELECT * FROM alerts WHERE ${where.join(' AND ')} ORDER BY ts DESC LIMIT ?`).all(...args, limit)
      .map(rowToAlert).map((a) => ({ t: 'alert', ...a }));
  }
  return [...evs, ...als].sort((a, b) => b.ts - a.ts).slice(0, limit);
}

// ---------- notifiche push ----------
const rowToPush = (r) => r && { id: r.id, userId: r.user_id, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth, prefs: JSON.parse(r.prefs), lang: r.lang, ua: r.ua, created: r.created, lastOk: r.last_ok, fails: r.fails };
/** Iscrive (o aggiorna) un dispositivo; se l'indirizzo era di un altro utente passa a chi lo chiede. */
export function upsertPushSub({ userId, endpoint, p256dh, auth, prefs, lang, ua }) {
  q(`INSERT INTO push_subs (user_id, endpoint, p256dh, auth, prefs, lang, ua, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
       prefs = excluded.prefs, lang = excluded.lang, ua = excluded.ua, fails = 0`)
    .run(userId, endpoint, p256dh, auth, JSON.stringify(prefs), lang, ua ?? null, Date.now());
  return getPushSub(endpoint);
}
export const getPushSub = (endpoint) => rowToPush(q('SELECT * FROM push_subs WHERE endpoint = ?').get(endpoint));
export const listPushSubs = () => q('SELECT * FROM push_subs').all().map(rowToPush);
export const countPushSubs = (userId) => q('SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?').get(userId).n;
export const deletePushSub = (endpoint, userId = null) => q(`DELETE FROM push_subs WHERE endpoint = ? ${userId == null ? '' : 'AND user_id = ?'}`).run(...(userId == null ? [endpoint] : [endpoint, userId])).changes > 0;
export const deletePushSubsOfUser = (userId) => q('DELETE FROM push_subs WHERE user_id = ?').run(userId).changes;
export const setPushPrefs = (endpoint, userId, prefs, lang) => q('UPDATE push_subs SET prefs = ?, lang = ? WHERE endpoint = ? AND user_id = ?').run(JSON.stringify(prefs), lang, endpoint, userId).changes > 0;
export const pushOk = (id) => q('UPDATE push_subs SET last_ok = ?, fails = 0 WHERE id = ?').run(Date.now(), id);
export function pushFailed(id) {
  q('UPDATE push_subs SET fails = fails + 1 WHERE id = ?').run(id);
  return q('SELECT fails FROM push_subs WHERE id = ?').get(id)?.fails ?? 0;
}

// ---------- persone e volti ----------
export const listPersons = () => q(
  `SELECT p.id, p.name, p.species, p.created, p.note, p.auto_recognize AS autoRecognize, p.suggest_id AS suggestId, p.suggest_sim AS suggestSim,
          (SELECT name FROM persons WHERE id = p.suggest_id) AS suggestName,
          (SELECT COALESCE(f3.crop, e3.snapshot) FROM faces f3 LEFT JOIN events e3 ON e3.id = f3.event_id WHERE f3.person_id = p.suggest_id ORDER BY f3.ts DESC LIMIT 1) AS suggestCrop, COUNT(f.id) AS faces,
          (SELECT COALESCE(f2.crop, e2.snapshot) FROM faces f2 LEFT JOIN events e2 ON e2.id = f2.event_id WHERE f2.person_id = p.id ORDER BY f2.ts DESC LIMIT 1) AS crop,
          (SELECT COUNT(*) FROM event_subjects WHERE person_id = p.id) AS events
   FROM persons p LEFT JOIN faces f ON f.person_id = p.id GROUP BY p.id ORDER BY (p.name IS NULL), p.name, p.id`,
).all();

export const createPerson = (name, species = null) => Number(q('INSERT INTO persons (name, species, created) VALUES (?, ?, ?)').run(name || null, species, Date.now()).lastInsertRowid);
export const personExists = (id) => !!q('SELECT 1 FROM persons WHERE id = ?').get(id);
export const personSpecies = (id) => q('SELECT species FROM persons WHERE id = ?').get(id)?.species ?? null;
export const renamePerson = (id, name) => {
  q('UPDATE persons SET name = ? WHERE id = ?').run(name || null, id);
  if (name) q('UPDATE persons SET suggest_id = NULL, suggest_sim = NULL WHERE id = ?').run(id); // con un nome non serve più il suggerimento di unione
};
export const setAutoRecognize = (id, on) => q('UPDATE persons SET auto_recognize = ? WHERE id = ?').run(on ? 1 : 0, id);
export const faceCount = (id) => q('SELECT COUNT(*) AS n FROM faces WHERE person_id = ?').get(id).n;
export const personByName = (name) => q('SELECT * FROM persons WHERE lower(name) = lower(?)').get(name);
export const allPersonNames = () => q('SELECT id, name FROM persons WHERE name IS NOT NULL').all();

/** Segna che la persona/animale/veicolo `id` somiglia a `similarTo` (suggerimento da confermare nell'interfaccia). */
export const setSuggestion = (id, similarTo, sim) => q('UPDATE persons SET suggest_id = ?, suggest_sim = ? WHERE id = ?').run(similarTo, sim, id);
export const clearSuggestion = (id) => setSuggestion(id, null, null);

const VEHICLE_SPECIES = ['car', 'truck', 'bus', 'motorcycle', 'bicycle'];
/** Gruppo di un evento secondo il tipo (veicoli, animali o persone): i soggetti si scelgono dello stesso gruppo. */
export const subjectGroupOfKind = (kind) => (kind === 'vehicle' ? 'vehicles' : kind === 'pet' ? 'pets' : 'people');
export const subjectGroupOfSpecies = (species) => (!species ? 'people' : VEHICLE_SPECIES.includes(species) ? 'vehicles' : 'pets');

/** Segna che l'evento mostra il soggetto `personId` (persona, animale o veicolo). */
export const linkSubject = (eventId, personId) => { if (eventId && personId) q('INSERT OR IGNORE INTO event_subjects (event_id, person_id) VALUES (?, ?)').run(eventId, personId); };

/** Ricava le colonne "principali" dell'evento dai suoi soggetti: persona (prima) o animale, e veicolo. */
export function syncMains(eventId) {
  const subs = q(
    'SELECT s.person_id AS id, p.species FROM event_subjects s JOIN persons p ON p.id = s.person_id WHERE s.event_id = ? ORDER BY (p.species IS NOT NULL), s.rowid',
  ).all(eventId);
  const main = subs.find((s) => !s.species || !VEHICLE_SPECIES.includes(s.species));
  const vehicle = subs.find((s) => s.species && VEHICLE_SPECIES.includes(s.species));
  q('UPDATE events SET person_id = ?, vehicle_id = ? WHERE id = ?').run(main?.id ?? null, vehicle?.id ?? null, eventId);
}
const syncAll = (ids) => { for (const id of new Set(ids)) syncMains(id); };

const GROUP_FEEDBACK_KEEP = 300; // risposte tenute per tipo: le più recenti contano di più
/** Segna che i soggetti `a` e `b` non sono lo stesso (non saranno più proposti nello stesso gruppo). */
export const setApart = (a, b) => { if (a !== b) q('INSERT OR IGNORE INTO person_apart (a, b) VALUES (?, ?)').run(Math.min(a, b), Math.max(a, b)); };
export const apartPairs = () => new Set(q('SELECT a, b FROM person_apart').all().map((r) => `${r.a}:${r.b}`));
export function addGroupFeedback(grp, sim, same) {
  q('INSERT INTO group_feedback (grp, sim, same, ts) VALUES (?, ?, ?, ?)').run(grp, sim, same ? 1 : 0, Date.now());
  q('DELETE FROM group_feedback WHERE grp = ? AND id NOT IN (SELECT id FROM group_feedback WHERE grp = ? ORDER BY id DESC LIMIT ?)').run(grp, grp, GROUP_FEEDBACK_KEEP);
}
export const groupFeedback = (grp) => q('SELECT sim, same FROM group_feedback WHERE grp = ?').all(grp).map((r) => ({ sim: r.sim, same: !!r.same }));

export function deletePerson(id) {
  q('DELETE FROM person_apart WHERE a = ? OR b = ?').run(id, id);
  const who = q('SELECT name FROM persons WHERE id = ?').get(id);
  if (who?.name) console.log(`[persone] eliminato «${who.name}» (#${id})`); // tracciabile: un soggetto con nome non deve sparire senza lasciare traccia
  const crops = q('SELECT crop FROM faces WHERE person_id = ?').all(id).map((r) => r.crop).filter(Boolean);
  const evs = [
    ...q('SELECT event_id AS id FROM event_subjects WHERE person_id = ?').all(id).map((r) => r.id),
    ...q('SELECT id FROM events WHERE person_id = ? OR vehicle_id = ?').all(id, id).map((r) => r.id),
  ];
  q('DELETE FROM event_subjects WHERE person_id = ?').run(id);
  q('UPDATE persons SET suggest_id = NULL, suggest_sim = NULL WHERE suggest_id = ?').run(id);
  q('DELETE FROM faces WHERE person_id = ?').run(id);
  q('DELETE FROM persons WHERE id = ?').run(id);
  syncAll(evs); // gli eventi con altri soggetti ne prendono un altro come principale
  return crops;
}

export function mergePersons(fromId, intoId) {
  // Il nome non si perde mai: se chi sparisce ce l'ha e chi resta no, lo eredita chi resta.
  const from = q('SELECT name FROM persons WHERE id = ?').get(fromId);
  if (from?.name) q('UPDATE persons SET name = ? WHERE id = ? AND name IS NULL').run(from.name, intoId);
  const evs = q('SELECT event_id AS id FROM event_subjects WHERE person_id = ?').all(fromId).map((r) => r.id);
  for (const r of q('SELECT a, b FROM person_apart WHERE a = ? OR b = ?').all(fromId, fromId)) { // le coppie «non lo stesso» passano a chi resta
    q('DELETE FROM person_apart WHERE a = ? AND b = ?').run(r.a, r.b);
    const other = r.a === fromId ? r.b : r.a;
    if (other !== intoId) setApart(intoId, other);
  }
  q('UPDATE faces SET person_id = ? WHERE person_id = ?').run(intoId, fromId);
  q('INSERT OR IGNORE INTO event_subjects (event_id, person_id) SELECT event_id, ? FROM event_subjects WHERE person_id = ?').run(intoId, fromId);
  q('DELETE FROM event_subjects WHERE person_id = ?').run(fromId);
  q('UPDATE events SET person_id = ? WHERE person_id = ?').run(intoId, fromId);
  q('UPDATE events SET vehicle_id = ? WHERE vehicle_id = ?').run(intoId, fromId);
  q('UPDATE persons SET suggest_id = NULL, suggest_sim = NULL WHERE suggest_id = ? OR id = ?').run(fromId, intoId);
  q('DELETE FROM persons WHERE id = ?').run(fromId);
  syncAll(evs);
}

// ---- correzione delle assegnazioni sbagliate ----
/** Un soggetto senza nome, senza immagini e senza eventi non serve piu. */
function pruneIfEmpty(id) {
  if (!id) return;
  const p = q('SELECT name FROM persons WHERE id = ?').get(id);
  if (!p || p.name) return;
  const n = q('SELECT (SELECT COUNT(*) FROM faces WHERE person_id = ?) + (SELECT COUNT(*) FROM event_subjects WHERE person_id = ?) AS n').get(id, id).n;
  if (!n) deletePerson(id);
}

/**
 * Cambia (`toId`) o toglie (toId = null) un soggetto di un evento, insieme alle immagini imparate da quell'evento per
 * quel soggetto. Con `fromId` null aggiunge semplicemente `toId` all'evento (un altro soggetto che compare nel video).
 * Restituisce i file di miniature da cancellare, oppure null se l'evento non esiste.
 */
export function replaceSubject(eventId, fromId, toId) {
  if (!q('SELECT 1 FROM events WHERE id = ?').get(eventId)) return null;
  const crops = [];
  if (fromId != null) {
    if (toId == null) {
      for (const f of q('SELECT id, crop FROM faces WHERE event_id = ? AND person_id = ?').all(eventId, fromId)) { if (f.crop) crops.push(f.crop); q('DELETE FROM faces WHERE id = ?').run(f.id); }
    } else {
      q('UPDATE faces SET person_id = ? WHERE event_id = ? AND person_id = ?').run(toId, eventId, fromId);
    }
    q('DELETE FROM event_subjects WHERE event_id = ? AND person_id = ?').run(eventId, fromId);
    // Eventi vecchi con la sola colonna principale, senza legame: la colonna si azzera/si riassegna qui sotto.
    q('UPDATE events SET person_id = NULL WHERE id = ? AND person_id = ?').run(eventId, fromId);
    q('UPDATE events SET vehicle_id = NULL WHERE id = ? AND vehicle_id = ?').run(eventId, fromId);
  }
  if (toId != null) linkSubject(eventId, toId);
  syncMains(eventId);
  if (fromId != null && fromId !== toId) pruneIfEmpty(fromId);
  return crops;
}

/** Toglie una singola immagine imparata; se era l'ultima di quel soggetto nell'evento, anche il soggetto dall'evento. */
export function removeFace(faceId) {
  const f = q('SELECT person_id, event_id, crop FROM faces WHERE id = ?').get(faceId);
  if (!f) return null;
  q('DELETE FROM faces WHERE id = ?').run(faceId);
  if (f.event_id && !q('SELECT 1 FROM faces WHERE event_id = ? AND person_id = ?').get(f.event_id, f.person_id)) {
    q('DELETE FROM event_subjects WHERE event_id = ? AND person_id = ?').run(f.event_id, f.person_id);
    q('UPDATE events SET person_id = NULL WHERE id = ? AND person_id = ?').run(f.event_id, f.person_id);
    q('UPDATE events SET vehicle_id = NULL WHERE id = ? AND vehicle_id = ?').run(f.event_id, f.person_id);
    syncMains(f.event_id);
  }
  pruneIfEmpty(f.person_id);
  return f.crop ? [f.crop] : [];
}

/** Sposta una singola immagine (e il soggetto dell'evento da cui viene) su un altro soggetto. */
export function moveFace(faceId, intoId) {
  const f = q('SELECT person_id, event_id FROM faces WHERE id = ?').get(faceId);
  if (!f) return false;
  q('UPDATE faces SET person_id = ? WHERE id = ?').run(intoId, faceId);
  if (f.event_id) {
    linkSubject(f.event_id, intoId);
    if (!q('SELECT 1 FROM faces WHERE event_id = ? AND person_id = ?').get(f.event_id, f.person_id)) {
      q('DELETE FROM event_subjects WHERE event_id = ? AND person_id = ?').run(f.event_id, f.person_id);
      q('UPDATE events SET person_id = NULL WHERE id = ? AND person_id = ?').run(f.event_id, f.person_id);
      q('UPDATE events SET vehicle_id = NULL WHERE id = ? AND vehicle_id = ?').run(f.event_id, f.person_id);
    }
    syncMains(f.event_id);
  }
  pruneIfEmpty(f.person_id);
  return true;
}

export const faceRow = (id) => q('SELECT id, person_id, event_id FROM faces WHERE id = ?').get(id);

export const insertFace = (f) => Number(q(
  'INSERT INTO faces (person_id, event_id, embedding, crop, ts) VALUES (?, ?, ?, ?, ?)',
).run(f.personId, f.eventId ?? null, Buffer.from(f.embedding.buffer, f.embedding.byteOffset, f.embedding.byteLength), f.crop ?? null, f.ts).lastInsertRowid);

export const allFaces = (minAuto = 1e9) => q(
  `SELECT f.id, f.person_id, f.embedding, p.species, p.name IS NOT NULL AS named,
          (p.auto_recognize = 1 AND p.name IS NOT NULL AND (SELECT COUNT(*) FROM faces WHERE person_id = p.id) >= ?) AS auto
   FROM faces f JOIN persons p ON p.id = f.person_id`,
).all(minAuto).map((r) => ({
  id: r.id,
  personId: r.person_id,
  species: r.species ?? null,
  named: !!r.named,
  auto: !!r.auto,
  embedding: new Float32Array(r.embedding.buffer.slice(r.embedding.byteOffset, r.embedding.byteOffset + r.embedding.byteLength)),
}));

export const facesOfPerson = (id, limit = 60) => q(
  'SELECT f.id, COALESCE(f.crop, e.snapshot) AS crop, e.snapshot AS snapshot, f.ts, f.event_id AS eventId, e.cam_name AS camName FROM faces f LEFT JOIN events e ON e.id = f.event_id WHERE f.person_id = ? ORDER BY f.ts DESC LIMIT ?',
).all(id, limit);
/** Registrazione dell'hub Reolink già importata o collegata a un evento? */
/** Cambia la telecamera di un evento importato (solo `meta.source = usb-import`). Restituisce quanti ne ha cambiati. */
export function setImportedCamera(ids, camId, camName) {
  let n = 0;
  for (const id of ids) n += Number(q("UPDATE events SET cam_id = ?, cam_name = ? WHERE id = ? AND json_extract(meta, '$.source') = 'usb-import'").run(camId, camName, id).changes);
  return n;
}
/** Chiavi (percorso|dimensione|data) dei video già importati da un disco esterno. */
/** Eventi importati con la loro chiave: { k, id, ts }. */
export const importedEvents = () => q("SELECT json_extract(meta, '$.importKey') AS k, id, ts FROM events WHERE json_extract(meta, '$.source') = 'usb-import'").all();
export const importedKeys = () => new Set(q("SELECT json_extract(meta, '$.importKey') AS k FROM events WHERE json_extract(meta, '$.source') = 'usb-import'").all().map((r) => r.k));
export const hubSeen = (name) => !!q("SELECT 1 FROM events WHERE json_extract(meta, '$.hubName') = ? LIMIT 1").get(name);
/** Soggetti ancora senza nome, contati per scheda (per i pallini rossi: molto più leggero dell'elenco completo). */
export function unnamedCounts() {
  const out = { people: 0, pets: 0, vehicles: 0 };
  for (const r of q('SELECT species, COUNT(*) AS n FROM persons WHERE name IS NULL GROUP BY species').all()) out[subjectGroupOfSpecies(r.species)] += r.n;
  return out;
}
/** Eventi di `camId` che iniziano tra `from` e `to` (millisecondi), con la loro meta. */
export const eventsBetween = (camId, from, to) => q('SELECT id, ts, clip, meta FROM events WHERE cam_id = ? AND ts BETWEEN ? AND ? ORDER BY ts').all(camId, from, to)
  .map((r) => ({ ...r, meta: r.meta ? JSON.parse(r.meta) : null }));

/** Cancella il riconoscimento di un evento (immagini imparate, soggetti, esito dell'analisi) per rifarlo da zero. Restituisce le miniature da togliere dal disco. */
export function clearEventRecognition(eventId) {
  const crops = [];
  for (const f of q('SELECT id FROM faces WHERE event_id = ?').all(eventId)) crops.push(...(removeFace(f.id) || []));
  q('DELETE FROM event_subjects WHERE event_id = ?').run(eventId);
  q('UPDATE events SET person_id = NULL, vehicle_id = NULL WHERE id = ?').run(eventId);
  const e = getEvent(eventId);
  if (e) {
    const { objects, vehicle, pet, analysedAt, ...meta } = e.meta || {}; // eslint-disable-line no-unused-vars
    updateEvent(eventId, { meta });
  }
  return crops;
}
export const eventsWithoutRecognition = (limit = 200) => q(
  "SELECT * FROM events WHERE snapshot IS NOT NULL AND kind IN ('person','face','vehicle','pet') ORDER BY ts DESC LIMIT ?",
).all(limit).map(rowToEvent);

// ---------- utenti, sessioni, permessi ----------
const rowToUser = (r) => r && {
  id: r.id, username: r.username, displayName: r.display_name || '', role: r.role, pwHash: r.pw_hash,
  mustChange: !!r.must_change, disabled: !!r.disabled, kiosk: !!r.kiosk, created: r.created, lastLogin: r.last_login,
};
export const kioskUser = () => rowToUser(q('SELECT * FROM users WHERE kiosk = 1 AND disabled = 0 AND role = \'user\' ORDER BY id LIMIT 1').get());
export const userCount = () => q('SELECT COUNT(*) AS n FROM users').get().n;
export const adminCount = () => q("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0").get().n;
export const getUserById = (id) => rowToUser(q('SELECT * FROM users WHERE id = ?').get(id));
export const getUserByName = (name) => rowToUser(q('SELECT * FROM users WHERE username = ?').get(name));
export const listUsers = () => q('SELECT * FROM users ORDER BY (role = \'admin\') DESC, username').all().map(rowToUser);
export const insertUser = (u) => Number(q(
  'INSERT INTO users (username, display_name, role, pw_hash, must_change, kiosk, created) VALUES (?, ?, ?, ?, ?, ?, ?)',
).run(u.username, u.displayName || null, u.role, u.pwHash, u.mustChange ? 1 : 0, u.kiosk ? 1 : 0, Date.now()).lastInsertRowid);
export const clearOtherKiosk = (id) => q('UPDATE users SET kiosk = 0 WHERE id != ?').run(id);
export const updateUser = (id, p) => {
  const sets = [];
  const vals = [];
  const map = { username: 'username', displayName: 'display_name', role: 'role', pwHash: 'pw_hash' };
  for (const [k, col] of Object.entries(map)) if (p[k] !== undefined) { sets.push(`${col} = ?`); vals.push(p[k]); }
  if (p.mustChange !== undefined) { sets.push('must_change = ?'); vals.push(p.mustChange ? 1 : 0); }
  if (p.disabled !== undefined) { sets.push('disabled = ?'); vals.push(p.disabled ? 1 : 0); }
  if (p.kiosk !== undefined) { sets.push('kiosk = ?'); vals.push(p.kiosk ? 1 : 0); if (p.kiosk) q('UPDATE users SET kiosk = 0 WHERE id != ?').run(id); } // un solo utente kiosk
  if (sets.length) q(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
};
export const touchLogin = (id) => q('UPDATE users SET last_login = ? WHERE id = ?').run(Date.now(), id);
export const deleteUser = (id) => q('DELETE FROM users WHERE id = ?').run(id);

export const insertSession = (s) => q(
  'INSERT INTO sessions (token_hash, user_id, created, last_seen, expires, ip, ua) VALUES (?, ?, ?, ?, ?, ?, ?)',
).run(s.tokenHash, s.userId, s.created, s.created, s.expires, s.ip || null, (s.ua || '').slice(0, 200));
export const getSession = (hash) => q('SELECT * FROM sessions WHERE token_hash = ?').get(hash);
export const touchSession = (hash, now) => q('UPDATE sessions SET last_seen = ? WHERE token_hash = ?').run(now, hash);
export const deleteOldestSession = (userId) => q('DELETE FROM sessions WHERE token_hash = (SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created LIMIT 1)').run(userId);
export const deleteSession = (hash) => q('DELETE FROM sessions WHERE token_hash = ?').run(hash);
export const getRecovery = (userId) => {
  const r = q('SELECT * FROM recovery WHERE user_id = ?').get(userId);
  return r ? { questions: JSON.parse(r.questions), answers: JSON.parse(r.answers), updated: r.updated } : null;
};
export const setRecovery = (userId, questions, answers) => q(
  'INSERT INTO recovery (user_id, questions, answers, updated) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET questions = excluded.questions, answers = excluded.answers, updated = excluded.updated',
).run(userId, JSON.stringify(questions), JSON.stringify(answers), Date.now());
export const deleteRecovery = (userId) => q('DELETE FROM recovery WHERE user_id = ?').run(userId);
export const deleteUserSessions =(userId, exceptHash = null) => q('DELETE FROM sessions WHERE user_id = ? AND token_hash IS NOT ?').run(userId, exceptHash);
export const purgeSessions = (now) => q('DELETE FROM sessions WHERE expires < ?').run(now);
export const sessionCount = (userId) => q('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(userId).n;

export const getUserCameras = (userId) => new Map(q('SELECT camera_id, level FROM user_cameras WHERE user_id = ?').all(userId).map((r) => [r.camera_id, r.level]));
export function setUserCameras(userId, entries) {
  q('DELETE FROM user_cameras WHERE user_id = ?').run(userId);
  const ins = q('INSERT INTO user_cameras (user_id, camera_id, level) VALUES (?, ?, ?)');
  for (const [camId, level] of entries) if (level > 0) ins.run(userId, camId, level);
}
export const removeCameraFromAll = (camId) => q('DELETE FROM user_cameras WHERE camera_id = ?').run(camId);

export const counts = () => ({
  events: q('SELECT COUNT(*) AS n FROM events').get().n,
  persons: q('SELECT COUNT(*) AS n FROM persons').get().n,
  faces: q('SELECT COUNT(*) AS n FROM faces').get().n,
});

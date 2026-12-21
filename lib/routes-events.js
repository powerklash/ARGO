// Rotte di riconoscimento, soggetti (persone, animali, veicoli) ed eventi. Ogni rotta dichiara il proprio permesso
// (lib/router.js): il server lo controlla, con sessione e origine, prima di chiamare il gestore.
import fs from 'node:fs';
import path from 'node:path';
import * as db from './db.js';
import * as events from './events.js';
import * as recognition from './recognition.js';
import * as transcribe from './transcribe.js';
import { MIN_AUTO_SAMPLES } from './face-match.js';
import { IMPORT_CAM_ID, IMPORT_CAM_NAME, dateFromName, validZone } from './video-import.js';
import * as archive from './archive.js';
import * as search from './search.js';
import * as reolink from './reolink.js';
import * as auth from './auth.js';
import * as hazardLearn from './hazard-learn.js';
import { EVENT_KINDS, getSettings } from './settings.js';
import { publicEvent } from './public-event.js';

const TIMELINE_MAX = 800;

/** Registra le rotte in `api` (lib/router.js). `deps` = ciò che appartiene al server. */
export function register(api, { json, readBody, HttpError, getCameras, byId }) {
  // ----- riconoscimento (volti e mezzi) e soggetti: solo amministratore -----
  api.get('/api/recognition/status', 'admin', async ({ res }) => json(res, 200, { ...(await recognition.status()), ...recognition.progress() }));
  // Trascrizione dell'audio degli eventi (lib/transcribe.js): stato dei modelli e (ri)trascrizione di un evento.
  api.get('/api/transcription/status', 'admin', ({ res }) => json(res, 200, { ...transcribe.status(), ...transcribe.progress() }));
  api.post('/api/events/:eid/transcribe', 'admin', ({ res, params }) => {
    const e = db.getEvent(Number(params.eid));
    if (!e) throw new HttpError(404, 'Evento non trovato');
    if (!e.clip) throw new HttpError(409, 'Evento senza filmato');
    if (!transcribe.status().ready) throw new HttpError(409, 'Modello di trascrizione mancante');
    return json(res, 200, { ok: true, queued: transcribe.enqueue(e.id, { force: true }) });
  });
  api.get('/api/recognition/progress', 'admin', ({ res }) => json(res, 200, recognition.progress()));
  api.get('/api/recognition/reprocess', 'admin', ({ res }) => json(res, 200, recognition.reprocessInfo()));
  api.post('/api/recognition/reprocess', 'admin', async ({ req, res }) => json(res, 200, await recognition.reprocess({ again: (await readBody(req)).again === true })));

  // Controllo degli animali già riconosciuti: elenca (o con `apply` toglie) quelli in cui si vede una persona.
  api.get('/api/persons/pets/audit', 'admin', ({ res }) => json(res, 200, recognition.petAuditStatus()));
  api.post('/api/persons/pets/audit', 'admin', async ({ req, res }) => json(res, 200, await recognition.auditPets({ apply: (await readBody(req)).apply === true })));
  // Controllo dei volti già salvati (profili, sfocati, gruppi eterogenei): parte in background, poi si applica.
  api.post('/api/persons/faces/audit', 'admin', async ({ req, res }) => json(res, 200, await recognition.auditFaces({ apply: (await readBody(req)).apply === true })));
  api.get('/api/persons/faces/audit', 'admin', ({ res }) => json(res, 200, recognition.faceAuditStatus()));
  // Controllo dei veicoli già riconosciuti (tagliati o troppo piccoli): in background, poi si applica.
  api.post('/api/persons/vehicles/audit', 'admin', async ({ req, res }) => json(res, 200, await recognition.auditVehicles({ apply: (await readBody(req)).apply === true })));
  api.get('/api/persons/vehicles/audit', 'admin', ({ res }) => json(res, 200, recognition.vehicleAuditStatus()));
  api.get('/api/persons', 'admin', ({ res }) => json(res, 200, db.listPersons().map((p) => ({ ...p, autoRecognize: !!p.autoRecognize, autoMin: MIN_AUTO_SAMPLES }))));
  api.get('/api/persons/pending', 'admin', ({ res }) => json(res, 200, db.unnamedCounts()));
  // «Raggruppa simili»: propone gruppi di soggetti senza nome che sembrano lo stesso; le risposte insegnano al raggruppamento.
  const KINDS = ['people', 'pets', 'vehicles'];
  const groupIds = (body) => {
    const kind = String(body.kind);
    const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(Number))];
    if (!KINDS.includes(kind) || ids.length < 1 || ids.length > 500 || ids.some((i) => !Number.isInteger(i) || i <= 0)) throw new HttpError(400, 'Soggetto di destinazione non valido');
    const all = db.listPersons();
    const list = ids.map((i) => all.find((p) => p.id === i));
    // Si raggruppano solo soggetti ancora senza nome, della stessa scheda e della stessa specie: niente si perde per errore.
    if (list.some((p) => !p || p.name || db.subjectGroupOfSpecies(p.species) !== kind || (p.species ?? null) !== (list[0].species ?? null))) throw new HttpError(400, 'Soggetto di destinazione non valido');
    return { kind, ids, all };
  };
  const groupKind = (kind) => { if (!KINDS.includes(kind)) throw new HttpError(400, 'Soggetto di destinazione non valido'); return kind; };
  api.post('/api/persons/groups/start', 'admin', async ({ req, res }) => json(res, 200, recognition.startGroupJob(groupKind(String((await readBody(req))?.kind))))); // parte in background
  api.get('/api/persons/groups', 'admin', ({ res, url }) => json(res, 200, recognition.groupJobStatus(groupKind(String(url.searchParams.get('kind') || '')))));
  api.post('/api/persons/groups/accept', 'admin', async ({ req, res }) => { // unisce il gruppo (in uno già con nome, in uno nuovo con nome, o in uno senza nome)
    const body = (await readBody(req)) ?? {};
    const { kind, ids, all } = groupIds(body);
    const nm = String(body.name || '').trim().slice(0, 60);
    let target = ids[0];
    if (body.into != null) {
      const dest = all.find((p) => p.id === Number(body.into));
      if (!dest?.name || db.subjectGroupOfSpecies(dest.species) !== kind || (dest.species ?? null) !== (all.find((p) => p.id === ids[0]).species ?? null) || ids.includes(dest.id)) throw new HttpError(400, 'Persona di destinazione non valida');
      target = dest.id;
    } else {
      if (ids.length < 2) throw new HttpError(400, 'Soggetto di destinazione non valido');
      const same = nm && db.allPersonNames().find((p) => p.name.toLowerCase() === nm.toLowerCase() && db.personSpecies(p.id) === db.personSpecies(ids[0]));
      if (same) target = same.id;
      else if (nm) db.renamePerson(ids[0], nm);
    }
    recognition.confirmGroup(kind, ids);
    for (const id of ids) if (id !== target) db.mergePersons(id, target);
    recognition.invalidateFaces();
    return json(res, 200, { ok: true, into: target, merged: ids.filter((i) => i !== target).length });
  });
  api.post('/api/persons/groups/reject', 'admin', async ({ req, res }) => { // «non è lo stesso»: un soggetto del gruppo (`id`) o tutto il gruppo (`all`)
    const body = (await readBody(req)) ?? {};
    const { kind, ids } = groupIds(body);
    const id = Number(body.id);
    if (body.all !== true && !ids.includes(id)) throw new HttpError(400, 'Soggetto di destinazione non valido');
    recognition.rejectGroup(kind, ids, id, body.all === true);
    return json(res, 200, { ok: true });
  });
  api.get('/api/persons/:pid/similar', 'admin', ({ res, params }) => json(res, 200, recognition.similarUnnamed(Number(params.pid))));
  api.post('/api/persons/:pid/merge', 'admin', async ({ req, res, params }) => {
    const id = Number(params.pid);
    const into = Number((await readBody(req)).into);
    if (!into || into === id) throw new Error('Persona di destinazione non valida');
    if (db.subjectGroupOfSpecies(db.personSpecies(id)) !== db.subjectGroupOfSpecies(db.personSpecies(into))) throw new Error('Si possono unire solo persone con persone e animali con animali, veicoli con veicoli');
    db.mergePersons(id, into);
    recognition.invalidateFaces();
    return json(res, 200, { ok: true });
  });
  api.post('/api/persons/:pid/suggestion', 'admin', async ({ req, res, params }) => { // conferma (unisce) o scarta il suggerimento di somiglianza
    const id = Number(params.pid);
    const p = db.listPersons().find((x) => x.id === id);
    if (!p) throw new HttpError(404, 'Non trovato');
    if ((await readBody(req)).accept === true && p.suggestId) {
      db.mergePersons(id, p.suggestId);
      recognition.invalidateFaces();
    } else db.clearSuggestion(id);
    return json(res, 200, { ok: true });
  });
  // Immagini imparate di un soggetto: elenco, rimozione o spostamento di una sbagliata.
  api.get('/api/persons/:pid/faces', 'admin', ({ res, params }) => json(res, 200, db.facesOfPerson(Number(params.pid))));
  const faceOf = ({ params }) => {
    const id = Number(params.pid);
    const faceId = Number(params.fid);
    if (!db.facesOfPerson(id).some((f) => f.id === faceId)) throw new HttpError(404, 'Immagine non trovata');
    return { id, faceId };
  };
  api.del('/api/persons/:pid/faces/:fid', 'admin', (ctx) => {
    const { faceId } = faceOf(ctx);
    events.removeFiles(db.removeFace(faceId) || []);
    recognition.invalidateFaces();
    return json(ctx.res, 200, { ok: true });
  });
  api.post('/api/persons/:pid/faces/:fid/move', 'admin', async (ctx) => {
    const { id, faceId } = faceOf(ctx);
    const raw = (await readBody(ctx.req)).into;
    const into = raw === 'new' ? db.createPerson(null, db.personSpecies(id)) : Number(raw);
    if (!into || into === id || db.subjectGroupOfSpecies(db.personSpecies(into)) !== db.subjectGroupOfSpecies(db.personSpecies(id))) throw new HttpError(400, 'Soggetto di destinazione non valido');
    db.moveFace(faceId, into);
    recognition.invalidateFaces();
    return json(ctx.res, 200, { ok: true, into });
  });
  api.put('/api/persons/:pid', 'admin', async ({ req, res, params }) => {
    const id = Number(params.pid);
    const name = String((await readBody(req)).name || '').trim().slice(0, 60) || null;
    const same = name && db.personByName(name);
    // Dare a una persona il nome di un'altra già nota significa che sono la stessa: si uniscono.
    if (same && same.id !== id && db.subjectGroupOfSpecies(db.personSpecies(same.id)) === db.subjectGroupOfSpecies(db.personSpecies(id))) db.mergePersons(id, same.id);
    else db.renamePerson(id, name);
    recognition.invalidateFaces();
    return json(res, 200, { ok: true });
  });
  api.post('/api/persons/:pid/auto', 'admin', async ({ req, res, params }) => { // auto riconoscimento: solo persone con nome e almeno MIN_AUTO_SAMPLES immagini
    const id = Number(params.pid);
    const p = db.listPersons().find((x) => x.id === id);
    if (!p) throw new HttpError(404, 'Non trovato');
    const on = (await readBody(req)).on === true;
    if (on && !p.name) throw new Error('L\'auto riconoscimento è per le persone con un nome');
    if (on && p.faces < MIN_AUTO_SAMPLES) throw new Error(`Servono almeno ${MIN_AUTO_SAMPLES} immagini confermate (ora ${p.faces})`);
    db.setAutoRecognize(id, on);
    recognition.invalidateFaces();
    return json(res, 200, { ok: true });
  });
  api.del('/api/persons/:pid', 'admin', ({ res, params }) => {
    events.removeFiles(db.deletePerson(Number(params.pid)));
    recognition.invalidateFaces();
    return json(res, 200, { ok: true });
  });

  // ----- eventi -----
  api.get('/api/events/stream', 'user', ({ req, res, user, isAdmin }) => events.sseHandler(req, res, (camId) => auth.levelFor(user, camId) > 0, isAdmin, { userId: user.id, sessionHash: user.sessionHash }, !!user.kiosk));
  api.post('/api/events/test', 'admin', async ({ req, res }) => {
    const body = await readBody(req);
    const cam = byId(String(body.camId));
    if (!cam) throw new HttpError(404, 'Telecamera non trovata');
    const kind = EVENT_KINDS.includes(body.kind) ? body.kind : 'person';
    events.raise(cam, kind, { test: true, persist: body.persist === true });
    return json(res, 200, { ok: true });
  });
  api.post('/api/events/delete-many', 'admin', async ({ req, res }) => { // eliminazione di più eventi
    const ids = (await readBody(req)).ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 500) throw new HttpError(400, 'Elenco di eventi non valido');
    let n = 0;
    for (const raw of ids) if (events.deleteEventData(Number(raw))) n++;
    if (n) recognition.invalidateFaces();
    return json(res, 200, { deleted: n });
  });
  api.get('/api/events/timeline', 'user', ({ res, url, level, isAdmin }) => { // filmati di un arco di tempo, per la sezione Timeline
    const now = Date.now();
    const from = Number(url.searchParams.get('from')) || now - 86400_000;
    const to = Number(url.searchParams.get('to')) || now;
    const wanted = url.searchParams.get('cam');
    const camIds = getCameras().filter((c) => level(c.id) > 0 && (!wanted || c.id === wanted)).map((c) => c.id);
    if (isAdmin && (!wanted || wanted === IMPORT_CAM_ID)) camIds.push(IMPORT_CAM_ID); // video importati senza telecamera
    const rows = db.timelineEvents(from, to, camIds, TIMELINE_MAX + 1);
    const truncated = rows.length > TIMELINE_MAX;
    const seconds = getSettings().events.clipSeconds || 10;
    const clips = (truncated ? rows.slice(1) : rows).map(({ hubEnd, ...c }) => ({ ...c, vehicle: !!c.vehicle, dur: hubEnd > c.ts ? Math.round((hubEnd - c.ts) / 1000) : seconds }));
    return json(res, 200, { clips, truncated });
  });
  api.get('/api/events/unseen', 'user', ({ res, url, level }) => { // eventi arrivati dopo l'ultima volta che l'utente ha guardato l'elenco
    const since = Number(url.searchParams.get('since')) || 0;
    const allowed = getCameras().filter((c) => level(c.id) > 0).map((c) => c.id);
    return json(res, 200, { n: db.countEventsSince(since, allowed), now: Date.now() });
  });
  // Registro: eventi e allarmi di sistema in un solo elenco (il banner a sinistra). Chi non è amministratore vede solo
  // ciò che riguarda le sue telecamere, senza nomi di persone o veicoli riconosciuti e senza allarmi di sistema.
  api.get('/api/journal', 'user', ({ res, url, isAdmin, level }) => {
    const camIds = getCameras().filter((c) => level(c.id) > 0).map((c) => c.id);
    const before = Number(url.searchParams.get('before')) || null;
    // ?q=frase: ricerca "smart" locale (stessa interpretazione della ricerca eventi, più le parole degli allarmi)
    const text = String(url.searchParams.get('q') || '').slice(0, 200).trim();
    const parsed = text ? search.parse(text, { cameras: getCameras().filter((c) => level(c.id) > 0), usePersons: isAdmin, alerts: true }) : null;
    if (parsed && !parsed.summary.length) return json(res, 200, { items: [], interpreted: [], now: Date.now() }); // niente di riconosciuto: meglio dirlo che mostrare tutto
    const items = db.journal({ camIds: isAdmin ? null : camIds, system: isAdmin, before, limit: url.searchParams.get('limit'), search: parsed?.filter });
    return json(res, 200, { interpreted: parsed?.summary || [], items: isAdmin ? items : items.map((i) => (i.t === 'event' ? { ...i, personName: null, vehicleName: null, subjects: [], meta: null } : i)), now: Date.now() });
  });
  api.get('/api/events', 'user', ({ res, url, isAdmin, level }) => {
    const q = Object.fromEntries(url.searchParams);
    const visible = getCameras().filter((c) => level(c.id) > 0);
    const parsed = search.parse(q.q || '', { cameras: visible, usePersons: isAdmin });
    const filter = { ...parsed.filter };
    if (q.cam) filter.camIds = [q.cam];
    if (q.person && isAdmin) filter.personIds = [Number(q.person)];
    if (q.kind) filter.kinds = [q.kind];
    const csv = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20);
    if (q.kinds) filter.kinds = [...(filter.kinds || []), ...csv(q.kinds).filter((k) => EVENT_KINDS.includes(k))];
    if (q.vtypes) filter.vehicleTypes = csv(q.vtypes);
    if (q.colors) filter.colors = csv(q.colors);
    if (q.subjects && isAdmin) filter.allPersonIds = csv(q.subjects).map(Number).filter(Boolean);
    if (q.cams) filter.camIds = csv(q.cams);
    if (q.from) filter.from = Number(q.from);
    if (q.to) filter.to = Number(q.to);
    if (q.order === 'asc') filter.order = 'asc'; // dal più vecchio; altrimenti dal più recente
    if (q.empty === '1' && isAdmin) { filter.empty = true; filter.emptyImported = q.imported === '1'; } // video dove non è stato riconosciuto nulla
    filter.limit = Math.max(1, Math.min(200, Math.trunc(Number(q.limit)) || 60)); // -1 in SQLite vorrebbe dire "tutti"
    filter.offset = Math.max(0, Math.trunc(Number(q.offset)) || 0);
    if (!isAdmin) {
      // Solo le telecamere abilitate (anche nelle ricerche per nome): senza telecamere non si restituisce nulla.
      const allowed = visible.map((c) => c.id);
      filter.camIds = (filter.camIds || allowed).filter((id) => allowed.includes(id));
      if (!filter.camIds.length) return json(res, 200, { interpreted: parsed.summary, events: [], counts: { events: 0 } });
    }
    const list = db.queryEvents(filter);
    return json(res, 200, {
      interpreted: parsed.summary,
      events: isAdmin ? list : list.map(publicEvent),
      counts: isAdmin ? db.counts() : { events: 0 },
    });
  });
  /** Evento :eid visibile all'utente (404 anche quando esiste ma è di una telecamera senza accesso). */
  const visibleEvent = ({ params, isAdmin, level }) => {
    const e = db.getEvent(Number(params.eid));
    if (!e || (!isAdmin && level(e.camId) < 1)) throw new HttpError(404, 'Evento non trovato');
    return e;
  };
  // Video importati da disco esterno: si assegnano a una telecamera esistente (o si rimettono su "Importato") e si analizzano per intero.
  api.post('/api/events/set-camera', 'admin', async ({ req, res }) => {
    const b = await readBody(req);
    if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 500) throw new HttpError(400, 'Elenco di eventi non valido');
    const ids = b.ids.map(Number).filter(Number.isInteger);
    let camId = IMPORT_CAM_ID;
    let camName = IMPORT_CAM_NAME;
    if (b.camId) {
      const cam = byId(String(b.camId));
      if (!cam) throw new HttpError(404, 'Telecamera non trovata');
      camId = cam.id; camName = cam.name;
    }
    const changed = db.setImportedCamera(ids, camId, camName);
    for (const id of ids) events.bus.emit('event-update', { id, camId, camName });
    return json(res, 200, { changed });
  });
  // Rimette la data degli eventi importati secondo quella scritta nel nome del file (se c'è).
  api.post('/api/events/redate-imported', 'admin', async ({ req, res }) => {
    const b = await readBody(req);
    if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 500) throw new HttpError(400, 'Elenco di eventi non valido');
    let changed = 0;
    const done = [];
    for (const id of b.ids.map(Number).filter(Number.isInteger)) {
      const e = db.getEvent(id);
      const ts = e?.meta?.source === 'usb-import' ? dateFromName(e.meta.importName, validZone(b.tz)) : 0;
      if (!ts || ts === e.ts) continue;
      const meta = { ...e.meta };
      if (meta.hubEnd > e.ts) meta.hubEnd = ts + (meta.hubEnd - e.ts);
      db.updateEvent(id, { ts, meta });
      events.bus.emit('event-update', { id, camId: e.camId, ts });
      done.push({ id, ts, meta });
      changed++;
    }
    return json(res, 200, { changed, events: done });
  });
  api.post('/api/events/analyze-video', 'admin', async ({ req, res }) => {
    const b = await readBody(req);
    if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 200) throw new HttpError(400, 'Elenco di eventi non valido');
    try { return json(res, 200, await recognition.analyzeVideo(b.ids.map(Number).filter(Number.isInteger))); } catch (err) { throw new HttpError(409, err.message); }
  });
  api.get('/api/events/:eid', 'user', (ctx) => {
    const e = visibleEvent(ctx);
    return json(ctx.res, 200, ctx.isAdmin ? e : publicEvent(e));
  });
  api.get('/api/events/:eid/hub-original', 'user', async (ctx) => { // filmato originale (qualità piena) dalla scheda dell'hub Reolink
    const { res } = ctx;
    const e = visibleEvent(ctx);
    const cam = byId(e.camId);
    const name = e.meta?.hubMain || e.meta?.hubName;
    if (!cam || !name) throw new HttpError(404, 'Nessuna registrazione dell’hub per questo evento');
    const src = await reolink.openDownload(cam, name);
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Disposition': `attachment; filename="${cam.name.replace(/[^\w.-]+/g, '_')}_${name.slice(0, 40)}.mp4"`, ...(src.headers['content-length'] ? { 'Content-Length': src.headers['content-length'] } : {}) });
    src.pipe(res);
    res.on('close', () => src.destroy());
  });
  api.post('/api/events/:eid/kind', 'admin', async ({ req, res, params }) => { // toglie o cambia il tag (tipo) di un evento; un falso allarme fa imparare
    const eventId = Number(params.eid);
    const e = db.getEvent(eventId);
    if (!e) throw new HttpError(404, 'Evento non trovato');
    const body = await readBody(req);
    const kind = EVENT_KINDS.includes(body.kind) ? body.kind : 'motion';
    const meta = { ...(e.meta || {}) };
    if (body.falseAlarm === true && ['fire', 'flood'].includes(e.kind)) {
      meta.falseAlarm = { kind: e.kind, at: Date.now() };
      hazardLearn.report(e.camId, e.kind, meta.bbox);
    }
    db.updateEvent(eventId, { kind, meta });
    const fresh = db.getEvent(eventId);
    events.bus.emit('event-update', { id: eventId, camId: e.camId, kind });
    return json(res, 200, fresh);
  });
  api.post('/api/events/:eid/reanalyze', 'admin', async ({ res, params }) => { // rifà da zero il riconoscimento di un solo evento
    const r = await recognition.reanalyze(Number(params.eid));
    events.removeFiles(r.crops);
    return json(res, 200, { ok: true });
  });
  api.post('/api/events/:eid/subject', 'admin', async ({ req, res, params }) => { // corregge chi/cosa e' stato riconosciuto nell'evento
    // Un evento puo' avere piu' soggetti (persone, animali, veicoli): si agisce su uno alla volta.
    //  { action: 'change', from, to: id|'new' }  sostituisce un soggetto
    //  { action: 'remove', from }               toglie un soggetto (e la sua immagine imparata)
    //  { action: 'add', to: id|'new', group }    aggiunge un altro soggetto presente nel video
    const eventId = Number(params.eid);
    const e = db.getEvent(eventId);
    if (!e) throw new HttpError(404, 'Evento non trovato');
    const body = await readBody(req);
    const action = body.action;
    const from = body.from == null ? null : Number(body.from);
    if (action !== 'add' && !e.subjects.some((s) => s.id === from)) throw new HttpError(400, 'Soggetto non presente nell\'evento');
    let to = null;
    if (action === 'change' || action === 'add') {
      const group = action === 'change' ? db.subjectGroupOfSpecies(db.personSpecies(from)) : ['people', 'pets', 'vehicles'].includes(body.group) ? body.group : db.subjectGroupOfKind(e.kind);
      if (body.to === 'new') {
        const species = action === 'change' ? db.personSpecies(from) : group === 'vehicles' ? (e.vehicleType || 'car') : group === 'pets' ? 'dog' : null;
        const nm = String(body.name || '').trim().slice(0, 60) || null;
        const same = nm && db.personByName(nm);
        // Un nome già usato da un soggetto compatibile significa lo stesso soggetto: si assegna quello.
        to = same && db.subjectGroupOfSpecies(same.species) === db.subjectGroupOfSpecies(species) ? same.id : db.createPerson(nm, species);
      } else {
        to = Number(body.to);
        if (!to || !db.personExists(to) || db.subjectGroupOfSpecies(db.personSpecies(to)) !== group) throw new HttpError(400, 'Soggetto non valido');
      }
    } else if (action !== 'remove') throw new HttpError(400, 'Azione non valida');
    for (const rel of db.replaceSubject(eventId, action === 'add' ? null : from, action === 'remove' ? null : to) || []) fs.rm(path.join(db.EVENTS_DIR, rel), { force: true }, () => {});
    recognition.invalidateFaces();
    return json(res, 200, db.getEvent(eventId));
  });
  api.del('/api/events/:eid', 'admin', ({ res, params }) => {
    events.deleteEventData(Number(params.eid));
    recognition.invalidateFaces();
    return json(res, 200, { ok: true });
  });
}

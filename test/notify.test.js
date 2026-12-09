// Notifiche push (lib/notify.js): chi riceve che cosa. Utenti, iscrizioni e database veri; la rete è finta e i messaggi
// si decifrano con le chiavi dei finti dispositivi.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-test-'));
const db = await import('../lib/db.js');
const auth = await import('../lib/auth.js');
const wp = await import('../lib/webpush.js');
const notify = await import('../lib/notify.js');
const { bus } = await import('../lib/events.js');
const { updateSettings } = await import('../lib/settings.js');

const cams = [
  { id: 'cam_aaaa0001', name: 'Giardino', brand: 'onvif' },
  { id: 'cam_aaaa0002', name: 'Garage', brand: 'onvif' },
  { id: 'cam_aaaa0003', name: 'Silenziosa', brand: 'onvif', alerts: false },
  { id: 'cam_aaaa0004', name: 'Senza archivio', brand: 'onvif', saveEvents: false },
];
const IDS = cams.map((c) => c.id);
notify.start({ getCameras: () => cams });

const admin = await auth.createUser({ username: 'admin1', role: 'admin', password: 'Admin-pass-98765', mustChange: false });
const guest = await auth.createUser({ username: 'ospite', role: 'user', password: 'Ospite-pass-98765', mustChange: false });
auth.setCameraAccess(guest.id, { cam_aaaa0001: 1, cam_aaaa0003: 1 }, IDS);

// ---- dispositivi finti ----
const devices = [];
let seq = 0;
function device(user, prefs, lang = 'it') {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  const authSecret = crypto.randomBytes(16);
  const endpoint = `https://fcm.googleapis.com/fcm/send/dev${++seq}`;
  const p = notify.sanitizePrefs(prefs, { isAdmin: user.role === 'admin' });
  const sub = db.upsertPushSub({ userId: user.id, endpoint, p256dh: ua.getPublicKey().toString('base64url'), auth: authSecret.toString('base64url'), prefs: p, lang });
  const d = { sub, ua, authSecret, got: [] };
  devices.push(d);
  return d;
}
let respond = () => 201;
wp.setTransport(async (url, options, body) => {
  const d = devices.find((x) => x.sub.endpoint === url);
  const status = respond(d);
  if (d && status < 300) {
    // decifra come farebbe il browser
    const salt = body.subarray(0, 16);
    const asPublic = body.subarray(21, 21 + body[20]);
    const data = body.subarray(21 + body[20]);
    const h = (k, m) => crypto.createHmac('sha256', k).update(m).digest();
    const ikm = h(h(d.authSecret, d.ua.computeSecret(asPublic)), Buffer.concat([Buffer.from('WebPush: info\0'), d.ua.getPublicKey(), asPublic, Buffer.from([1])]));
    const prk = h(salt, ikm);
    const dec = crypto.createDecipheriv('aes-128-gcm', h(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16), h(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12));
    dec.setAuthTag(data.subarray(-16));
    const plain = Buffer.concat([dec.update(data.subarray(0, -16)), dec.final()]);
    d.got.push({ ...JSON.parse(plain.subarray(0, -1)), headers: options.headers });
  }
  return { status, text: '' };
});

const reset = () => {
  for (const s of db.listPushSubs()) db.deletePushSub(s.endpoint);
  devices.length = 0;
  respond = () => 201;
  updateSettings({ recognition: { faces: false, vehicles: false, pets: false, vehicleIds: false } });
  notify.clock.now = () => tick; // orologio finto: ogni evento di prova arriva un minuto dopo il precedente, senza pestare il cooldown
};
let tick = Date.UTC(2026, 11, 4, 12, 0, 0);
const newEvent = (camId, kind, extra = {}) => {
  const cam = cams.find((c) => c.id === camId);
  tick += 60_000; // gli eventi di prova non si pestano il cooldown a vicenda
  const e = { ts: tick, camId, camName: cam.name, kind, ...extra };
  e.id = db.insertEvent(e);
  return e;
};
const fire = async (e) => { bus.emit('event', e); await notify.flush(); };

test('preferenze: valori sconosciuti scartati; chi non è amministratore non ha soggetti né allarmi di sistema', () => {
  const a = notify.sanitizePrefs({ kinds: ['person', 'ufo', 'person'], excludeCams: ['cam_x', '../etc', 5], muted: [3, '4', -1, 'x', 3], alerts: ['disk-host', 'boh'] }, { isAdmin: true });
  assert.deepEqual(a, { kinds: ['person'], excludeCams: ['cam_x'], muted: [3, 4], alerts: ['disk-host'] });
  const u = notify.sanitizePrefs({ kinds: ['vehicle'], muted: [1, 2], alerts: ['disk-host', 'cam-offline', 'error'] }, { isAdmin: false });
  assert.deepEqual(u, { kinds: ['vehicle'], excludeCams: [], muted: [], alerts: ['cam-offline'] });
  assert.deepEqual(notify.sanitizePrefs(undefined, { isAdmin: false }).alerts, [], 'un utente normale parte senza allarmi');
  assert.ok(notify.sanitizePrefs(null, { isAdmin: true }).alerts.includes('disk-host'));
  assert.ok(!notify.sanitizePrefs(null, { isAdmin: true }).kinds.includes('motion'), 'il movimento è spento di partenza');
});

test('chi riceve: tipo di evento, telecamera, permessi', async () => {
  reset();
  const a = device(admin, {});
  const g = device(guest, {});
  const veh = device(admin, { kinds: ['vehicle'] });
  const noGarden = device(admin, { excludeCams: ['cam_aaaa0001'] });
  await fire(newEvent('cam_aaaa0001', 'person'));
  assert.equal(a.got.length, 1);
  assert.equal(g.got.length, 1, 'l\'ospite vede il giardino');
  assert.equal(veh.got.length, 0, 'vuole solo i veicoli');
  assert.equal(noGarden.got.length, 0, 'giardino escluso');
  await fire(newEvent('cam_aaaa0002', 'person'));
  assert.equal(a.got.length, 2);
  assert.equal(g.got.length, 1, 'il garage l\'ospite non lo vede');
  assert.equal(noGarden.got.length, 1);
  await fire(newEvent('cam_aaaa0002', 'vehicle'));
  assert.equal(veh.got.length, 1);
  await fire(newEvent('cam_aaaa0002', 'motion'));
  assert.equal(a.got.length, 3, 'movimento spento di partenza: nessuna notifica in più'); // person + vehicle + ... (motion no)
});

test('contenuto: titolo, testo nella lingua del dispositivo, collegamento all\'evento, urgenza', async () => {
  reset();
  const it = device(admin, {}, 'it');
  const en = device(admin, {}, 'en');
  const e = newEvent('cam_aaaa0001', 'person');
  await fire(e);
  assert.deepEqual([it.got[0].title, it.got[0].body], ['Giardino', 'Persona rilevata']);
  assert.equal(en.got[0].body, 'Person detected');
  assert.equal(it.got[0].url, `/?event=${e.id}`);
  assert.equal(it.got[0].tag, 'ev-cam_aaaa0001-person');
  assert.equal(it.got[0].headers.Urgency, 'normal');
  await fire(newEvent('cam_aaaa0001', 'fire'));
  assert.equal(it.got[1].body, 'Possibile incendio!');
  assert.equal(it.got[1].urgent, true);
  assert.equal(it.got[1].headers.Urgency, 'high');
  assert.equal(it.got[1].headers.TTL, '3600');
});

test('telecamera con gli avvisi spenti, prove, utente disattivato: nessuna notifica', async () => {
  reset();
  const a = device(admin, {});
  const g = device(guest, {});
  await fire(newEvent('cam_aaaa0003', 'person'));
  assert.equal(a.got.length + g.got.length, 0, 'avvisi spenti per quella telecamera');
  await fire(newEvent('cam_aaaa0001', 'person', { meta: { test: true } }));
  assert.equal(a.got.length, 0, 'gli eventi di prova non avvisano');
  // Disattivare l'utente toglie i suoi dispositivi; se un'iscrizione "fantasma" restasse (copia ripristinata), conta l'utente.
  auth.updateUser(guest.id, { disabled: true }, { id: admin.id });
  assert.ok(!db.getPushSub(g.sub.endpoint), 'disattivare l\'utente cancella le sue iscrizioni');
  db.upsertPushSub({ userId: guest.id, endpoint: g.sub.endpoint, p256dh: g.sub.p256dh, auth: g.sub.auth, prefs: g.sub.prefs, lang: 'it' });
  await fire(newEvent('cam_aaaa0001', 'person'));
  assert.equal(g.got.length, 0, 'utente disattivato');
  auth.updateUser(guest.id, { disabled: false }, { id: admin.id });
});

test('soggetti conosciuti: silenziati per nome, dopo il riconoscimento', async () => {
  reset();
  updateSettings({ recognition: { faces: true } });
  const mario = db.createPerson('Mario');
  const anna = db.createPerson('Anna');
  const ignoto = db.createPerson(null);
  const muteMario = device(admin, { muted: [mario] });
  const everyone = device(admin, {});
  const sees = async (e, subjectIds, ms = 0) => {
    const had = muteMario.got.length;
    bus.emit('event', e); // l'evento è salvato, il riconoscimento non è ancora finito
    await new Promise((r) => setTimeout(r, ms));
    assert.equal(muteMario.got.length, had, 'chi ha soggetti silenziati aspetta il riconoscimento');
    for (const id of subjectIds) db.linkSubject(e.id, id);
    bus.emit('recognised', { id: e.id });
    await notify.flush();
  };
  // solo Mario: silenziato per chi l'ha chiesto; l'altro dispositivo riceve subito, senza aspettare il riconoscimento
  await sees(newEvent('cam_aaaa0001', 'person', { snapshot: 'x.jpg' }), [mario], 20);
  assert.equal(muteMario.got.length, 0, 'Mario è silenziato');
  assert.equal(everyone.got.length, 1, 'l\'altro dispositivo non silenzia nessuno');
  assert.equal(everyone.got[0].body, 'Persona rilevata', 'e non aspetta: il nome non c\'è ancora');
  // Mario e Anna insieme: basta un soggetto non silenziato
  await sees(newEvent('cam_aaaa0001', 'person', { snapshot: 'x.jpg' }), [mario, anna]);
  assert.equal(muteMario.got.length, 1);
  assert.match(muteMario.got[0].body, /Mario, Anna|Anna, Mario/);
  // nessuno riconosciuto: si avvisa
  await sees(newEvent('cam_aaaa0001', 'person', { snapshot: 'x.jpg' }), []);
  assert.equal(muteMario.got.length, 2);
  // un soggetto senza nome che non è in elenco: si avvisa
  await sees(newEvent('cam_aaaa0001', 'person', { snapshot: 'x.jpg' }), [ignoto]);
  assert.equal(muteMario.got.length, 3);
});

test('se il riconoscimento non è attivo non si aspetta nulla, anche con soggetti silenziati', async () => {
  reset();
  const mario = db.createPerson('Mario');
  const d = device(admin, { muted: [mario] });
  await fire(newEvent('cam_aaaa0001', 'person', { snapshot: 'x.jpg' }));
  assert.equal(d.got.length, 1);
});

test('un movimento che diventa persona dopo l\'analisi avvisa chi vuole le persone e chi vuole il movimento', async () => {
  reset();
  updateSettings({ recognition: { faces: true } });
  const wantsPerson = device(admin, { kinds: ['person'] });
  const wantsMotion = device(admin, { kinds: ['motion'] });
  const wantsVehicle = device(admin, { kinds: ['vehicle'] });
  const e = newEvent('cam_aaaa0002', 'motion', { snapshot: 'x.jpg' });
  bus.emit('event', e);
  db.updateEvent(e.id, { kind: 'person' }); // l'analisi lo ha riconosciuto come persona
  bus.emit('recognised', { id: e.id });
  await notify.flush();
  assert.equal(wantsPerson.got.length, 1);
  assert.equal(wantsPerson.got[0].body, 'Persona rilevata');
  assert.equal(wantsMotion.got.length, 1);
  assert.equal(wantsVehicle.got.length, 0);
  // un movimento che resta movimento: solo chi lo vuole
  const m = newEvent('cam_aaaa0002', 'motion', { snapshot: 'x.jpg' });
  bus.emit('event', m);
  bus.emit('recognised', { id: m.id });
  await notify.flush();
  assert.equal(wantsPerson.got.length, 1);
  assert.equal(wantsMotion.got.length, 2);
});

test('lo stesso tipo sulla stessa telecamera non ripete l\'avviso troppo presto; incendio e campanello sempre', async () => {
  reset();
  const d = device(admin, { kinds: ['person', 'visitor', 'fire'] });
  let now = 1_000_000;
  notify.clock.now = () => now;
  await fire(newEvent('cam_aaaa0001', 'person'));
  await fire(newEvent('cam_aaaa0001', 'person'));
  assert.equal(d.got.length, 1, 'il secondo, subito dopo, no');
  await fire(newEvent('cam_aaaa0002', 'person'));
  assert.equal(d.got.length, 2, 'un\'altra telecamera sì');
  now += 31_000;
  await fire(newEvent('cam_aaaa0001', 'person'));
  assert.equal(d.got.length, 3, 'dopo 30 secondi sì');
  await fire(newEvent('cam_aaaa0001', 'visitor'));
  await fire(newEvent('cam_aaaa0001', 'visitor'));
  await fire(newEvent('cam_aaaa0001', 'fire'));
  await fire(newEvent('cam_aaaa0001', 'fire'));
  assert.equal(d.got.length, 7);
});

test('i nomi li vede solo l\'amministratore; la targa chi vede la telecamera', async () => {
  reset();
  updateSettings({ recognition: { faces: true } });
  const mario = db.createPerson('Mario');
  const a = device(admin, {});
  const g = device(guest, {});
  const e = newEvent('cam_aaaa0001', 'vehicle', { snapshot: 'x.jpg', plate: 'AB123CD' });
  bus.emit('event', e);
  db.linkSubject(e.id, mario);
  bus.emit('recognised', { id: e.id });
  await notify.flush();
  // nessun dispositivo ha soggetti silenziati: non si aspetta e il nome non c'è ancora; la targa sì
  assert.match(a.got[0].body, /AB123CD/);
  assert.match(g.got[0].body, /AB123CD/);
  assert.ok(!g.got[0].body.includes('Mario'));
  // con la pubblicazione dopo il riconoscimento (aspetta chi ha soggetti silenziati) il nome compare solo all'amministratore
  const other = db.createPerson('Altro');
  const waits = device(admin, { muted: [other] });
  const e2 = newEvent('cam_aaaa0001', 'person', { snapshot: 'x.jpg' });
  bus.emit('event', e2);
  db.linkSubject(e2.id, mario);
  bus.emit('recognised', { id: e2.id });
  await notify.flush();
  assert.match(waits.got[0].body, /Mario/);
  assert.ok(!g.got.at(-1).body.includes('Mario'));
});

test('allarmi di sistema: solo a chi li ha scelti; quelli senza telecamera solo all\'amministratore', async () => {
  reset();
  const a = device(admin, {});
  const aNone = device(admin, { alerts: [] });
  const g = device(guest, { alerts: ['cam-offline', 'disk-host'] });
  const alert = (type, extra = {}) => ({ id: 1, ts: Date.now(), key: type, type, level: 'warn', camId: null, camName: null, meta: null, ...extra });
  bus.emit('alert', alert('disk-host', { level: 'crit', meta: { free: 2e9, total: 100e9, pct: 2 } }));
  await notify.flush();
  assert.equal(a.got.length, 1);
  assert.equal(a.got[0].title, 'Spazio insufficiente sul server');
  assert.match(a.got[0].body, /2\.0 GB/);
  assert.equal(a.got[0].url, '/?journal=1');
  assert.equal(a.got[0].headers.Urgency, 'high');
  assert.equal(aNone.got.length, 0);
  assert.equal(g.got.length, 0, 'l\'ospite non riceve gli allarmi di sistema');
  bus.emit('alert', alert('cam-offline', { camId: 'cam_aaaa0001', camName: 'Giardino' }));
  bus.emit('alert', alert('cam-offline', { camId: 'cam_aaaa0002', camName: 'Garage' }));
  await notify.flush();
  assert.equal(a.got.length, 3);
  assert.equal(g.got.length, 1, 'solo la telecamera che vede');
  assert.equal(g.got[0].title, 'Giardino è offline');
  bus.emit('alert', alert('error', { meta: { text: 'qualcosa non va' } }));
  await notify.flush();
  assert.equal(a.got.length, 3, 'gli errori generici sono spenti di partenza');
  const withErrors = device(admin, { alerts: ['error'] });
  bus.emit('alert', alert('error', { meta: { text: 'qualcosa non va' } }));
  await notify.flush();
  assert.equal(withErrors.got[0].body, 'qualcosa non va');
});

test('un dispositivo che non esiste più si cancella; uno che sbaglia a lungo pure', async () => {
  reset();
  const gone = device(admin, {});
  const ok = device(admin, {});
  respond = (d) => (d === gone ? 410 : 201);
  await fire(newEvent('cam_aaaa0001', 'person'));
  assert.ok(!db.getPushSub(gone.sub.endpoint));
  assert.ok(db.getPushSub(ok.sub.endpoint));
  assert.equal(ok.got.length, 1);
  const flaky = device(admin, {});
  respond = (d) => (d === flaky ? 503 : 201);
  for (let i = 0; i < 3; i++) await fire(newEvent('cam_aaaa0002', 'vehicle'));
  assert.equal(db.getPushSub(flaky.sub.endpoint).fails, 3);
  respond = () => 201;
  await fire(newEvent('cam_aaaa0002', 'vehicle'));
  assert.equal(db.getPushSub(flaky.sub.endpoint).fails, 0, 'una consegna riuscita azzera il conteggio');
});

test('telecamera esclusa dal database: l\'avviso parte dal rilevamento, senza collegamento', async () => {
  reset();
  const d = device(admin, {});
  bus.emit('detect', { camId: 'cam_aaaa0004', camName: 'Senza archivio', kind: 'person', ts: Date.now(), flash: true, test: false });
  bus.emit('detect', { camId: 'cam_aaaa0001', camName: 'Giardino', kind: 'person', ts: Date.now(), flash: true, test: false });
  bus.emit('detect', { camId: 'cam_aaaa0004', camName: 'Senza archivio', kind: 'vehicle', ts: Date.now(), flash: false, test: true });
  await notify.flush();
  assert.equal(d.got.length, 1, 'solo la telecamera senza archivio, e non la prova');
  assert.equal(d.got[0].url, '/');
});

test('chiudere tutte le sessioni di un utente toglie anche i suoi dispositivi', async () => {
  reset();
  const g1 = device(guest, {});
  const a1 = device(admin, {});
  auth.revokeSessions(guest.id);
  assert.ok(!db.getPushSub(g1.sub.endpoint));
  assert.ok(db.getPushSub(a1.sub.endpoint), 'quelli degli altri utenti restano');
});

test('iscrizione: lo stesso indirizzo passa all\'ultimo utente che lo registra; la lista del dispositivo è sua', () => {
  reset();
  const d = device(admin, {});
  const again = db.upsertPushSub({ userId: guest.id, endpoint: d.sub.endpoint, p256dh: d.sub.p256dh, auth: d.sub.auth, prefs: notify.defaultPrefs(false), lang: 'en' });
  assert.equal(again.userId, guest.id);
  assert.equal(db.countPushSubs(admin.id), 0);
  assert.equal(db.deletePushSub(d.sub.endpoint, admin.id), false, 'non si cancella il dispositivo di un altro');
  assert.equal(db.deletePushSub(d.sub.endpoint, guest.id), true);
});

test('scelte per telecamera: «off» comanda sulle generali, «on» le supera, eredita lascia le generali', async () => {
  reset();
  const cam = { id: 'cam_aaaa0005', name: 'Ingresso', brand: 'onvif', notify: { person: 'off', vehicle: 'on' } };
  cams.push(cam);
  try {
    const a = device(admin, {}); // generale: persone sì, veicoli sì
    const onlyPets = device(admin, { kinds: ['pet'] });
    await fire(newEvent(cam.id, 'person'));
    assert.equal(a.got.length, 0, 'persone ON in generale ma OFF sulla telecamera: niente avviso');
    await fire(newEvent(cam.id, 'vehicle'));
    assert.equal(a.got.length, 1);
    assert.equal(onlyPets.got.length, 1, 'veicoli ON sulla telecamera: avvisa anche chi nel dispositivo vuole solo gli animali');
    await fire(newEvent(cam.id, 'pet'));
    assert.equal(a.got.length, 2, 'animali: eredita, e il dispositivo li vuole');
    assert.equal(onlyPets.got.length, 2);
    await fire(newEvent(cam.id, 'fire'));
    assert.equal(a.got.length, 3, 'l\'incendio non si spegne');
    const excluded = device(admin, { excludeCams: [cam.id] });
    await fire(newEvent(cam.id, 'vehicle'));
    assert.equal(excluded.got.length, 0, 'la telecamera esclusa dal dispositivo resta esclusa');
  } finally {
    cams.pop();
  }
});

test('cleanNotify tiene solo tipi noti con on/off', async () => {
  const { cleanNotify, override } = await import('../lib/cam-notify.js');
  assert.deepEqual(cleanNotify({ person: 'off', vehicle: 'on', fire: 'off', pet: 'boh', motion: '' }), { person: 'off', vehicle: 'on' });
  assert.deepEqual(cleanNotify(null), {});
  assert.equal(override({ notify: { pet: 'on' } }, 'pet'), 'on');
  assert.equal(override({}, 'pet'), null);
});

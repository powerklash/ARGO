// Trascrizione dell'audio degli eventi: spettrogramma, testo, impostazioni, database. Il modello vero non c'è nei test
// (è un download di ~80 MB): è stato provato a mano con un parlato di prova, vedi la descrizione della PR.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-transcribe-'));
const db = await import('../lib/db.js');
const settings = await import('../lib/settings.js');
const tr = await import('../lib/transcribe.js');

test('spettrogramma: forma, intervallo e banda del tono', () => {
  const n = 16000 * 2;
  const tone = new Float32Array(n).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 1000 * i) / 16000));
  const mel = tr.logMel(tone);
  assert.equal(mel.length, 80 * 3000);
  let min = Infinity, max = -Infinity;
  for (const v of mel) { if (v < min) min = v; if (v > max) max = v; }
  assert.ok(max - min <= 2 + 1e-4, `escursione ${max - min}: il minimo si limita a 8 dB sotto il massimo (poi diviso 4)`);
  // A 1 kHz l'energia sta nella banda mel ~ 40 su 80 (scala Slaney: 1 kHz è a metà circa), non nelle bande estreme.
  const col = (m) => mel[m * 3000 + 50];
  let best = 0;
  for (let m = 1; m < 80; m++) if (col(m) > col(best)) best = m;
  assert.ok(best > 20 && best < 45, `banda ${best}`);
  // Dopo la fine dell'audio i fotogrammi sono tutti uguali (silenzio) e più bassi del tono.
  assert.equal(mel[best * 3000 + 2000], mel[best * 3000 + 2999]);
  assert.ok(mel[best * 3000 + 2500] < col(best));
});

test('testo: i byte del vocabolario tornano in UTF-8 e i token speciali spariscono', () => {
  // «Ġ» = spazio, «Ã ... » = byte di "à" (0xC3 0xA0) nella codifica a livello di byte.
  const vocab = { 'Ġciao': 1, 'Ã': 2, 'ł': 3, '<|it|>': 50274, Ġè: 4 };
  const d = tr.makeDetokenizer(vocab);
  assert.equal(d([50274, 1]), 'ciao');
  assert.equal(d([1, 2, 3]), 'ciaoà');
  assert.equal(d([99999]), '');
});

test('una sillaba sola non è una trascrizione', () => {
  assert.equal(tr.meaningful('il'), false);
  assert.equal(tr.meaningful(''), false);
  assert.equal(tr.meaningful('ciao'), true);
  assert.equal(tr.meaningful('non so'), true);
});

test('impostazioni: lingua e modello sconosciuti tornano ai valori attuali', () => {
  assert.deepEqual(settings.getSettings().transcription, { enabled: true, language: 'it', model: 'base' });
  const s = settings.updateSettings({ transcription: { enabled: false, language: 'xx', model: 'huge' } });
  assert.deepEqual(s.transcription, { enabled: false, language: 'it', model: 'base' });
  assert.equal(settings.updateSettings({ transcription: { language: 'auto', model: 'small', enabled: true } }).transcription.language, 'auto');
  settings.updateSettings({ transcription: { language: 'it', model: 'base' } });
});

test('database: la trascrizione si salva nell\'evento e gli eventi senza si ritrovano', () => {
  const id = db.insertEvent({ ts: Date.now(), camId: 'cam_00000001', camName: 'X', kind: 'motion', clip: 'a/b.mp4' });
  db.updateEvent(id, { preview: 'a/b_p.mp4' });
  assert.equal(db.getEvent(id).transcript, null);
  assert.deepEqual(db.eventsWithoutTranscript().map((r) => r.id), [id]);
  db.setTranscript(id, { text: 'buongiorno a tutti', lang: 'it', model: 'base', at: 1 });
  assert.equal(db.getEvent(id).transcript.text, 'buongiorno a tutti');
  assert.deepEqual(db.eventsWithoutTranscript(), []);
  db.setTranscript(id, { text: '', lang: 'it', model: 'base', at: 2 }); // nessun parlato: si registra comunque
  assert.deepEqual(db.eventsWithoutTranscript(), []);
});

test('senza modello non si mette in coda nulla', async () => {
  assert.equal(tr.status().ready, false);
  assert.equal(tr.enqueue(1), false);
  await assert.rejects(tr.loadModel('base'), /modello mancante/);
});

test('un evento visto da chi non è amministratore non mostra la trascrizione', async () => {
  const { publicEvent } = await import('../lib/public-event.js');
  assert.equal('transcript' in publicEvent({ id: 1, clip: 'a', transcript: { text: 'segreto' } }), false);
});

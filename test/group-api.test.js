// Rotte di «Raggruppa simili» con il server vero: proposta dei gruppi, unione, risposta «non è lo stesso» e controlli.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 12400 + Math.floor(Math.random() * 400) * 2;
const B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const unit = (...v) => { const n = Math.hypot(...v); return Float32Array.from(v.map((x) => x / n)); };
let srv, fake, cookie, db;
const ADMIN_PW = `T-${randomBytes(9).toString('hex')}`; // password di prova, diversa a ogni esecuzione
const ids = {};

const call = async (method, url, body, ck = cookie) => {
  const headers = { Origin: B, ...(ck ? { Cookie: ck } : {}) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(B + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non JSON */ }
  return { status: r.status, json, cookie: (r.headers.get('set-cookie') || '').split(';')[0] || null };
};

before(async () => {
  fake = http.createServer((req, res) => res.writeHead(200).end());
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-groupapi-'));
  process.env.DATA_DIR = data;
  db = await import('../lib/db.js');
  const subject = (key, vecs, name = null, species = null) => {
    const id = db.createPerson(name, species);
    for (const v of vecs) db.insertFace({ personId: id, embedding: unit(...v), ts: Date.now() });
    ids[key] = id;
  };
  subject('a1', [[1, 0, 0]]); subject('a2', [[1, 0.1, 0]]); subject('a3', [[1, 0, 0.1]]);
  subject('b1', [[0, 1, 0]]); subject('b2', [[0, 1, 0.1]]);
  subject('n', [[0, 0, 1]], 'Nome');
  srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: ADMIN_PW, GO2RTC_API_PORT: String(fake.address().port), GO2RTC_BIN: path.join(data, 'nessun-go2rtc') },
  });
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${B}/healthz`)).ok) break; } catch { /* non ancora in ascolto */ }
    assert.ok(i < 150, 'il server non è partito');
    await sleep(200);
  }
  cookie = (await call('POST', '/api/auth/login', { username: 'admin', password: ADMIN_PW }, null)).cookie;
  assert.ok(cookie);
});
after(() => { srv?.kill(); fake?.close(); });

/** Avvia il calcolo in background e aspetta il risultato (come fa la pagina con la barra di avanzamento). */
const groups = async (kind = 'people') => {
  const st = await call('POST', '/api/persons/groups/start', { kind });
  assert.equal(st.status, 200);
  for (let i = 0; i < 100; i++) {
    const r = await call('GET', `/api/persons/groups?kind=${kind}`);
    assert.equal(r.status, 200);
    if (!r.json.running) return r.json.result;
    await sleep(100);
  }
  assert.fail('il calcolo dei gruppi non finisce');
};

describe('Raggruppa simili', () => {
  it('serve l\'amministratore e una scheda valida', async () => {
    assert.equal((await call('GET', '/api/persons/groups?kind=people', undefined, null)).status, 401);
    assert.equal((await call('GET', '/api/persons/groups?kind=nonsense')).status, 400);
    assert.equal((await call('POST', '/api/persons/groups/start', { kind: 'nonsense' })).status, 400);
    assert.equal((await call('POST', '/api/persons/groups/start', null)).status, 400);
  });

  it('propone i due gruppi', async () => {
    const r = { json: await groups() };
    const sets = r.json.groups.map((g) => g.members.map((m) => m.id).sort((x, y) => x - y)).sort((x, y) => x[0] - y[0]);
    assert.deepEqual(sets, [[ids.a1, ids.a2, ids.a3], [ids.b1, ids.b2]]);
  });

  it('rifiuta soggetti con nome o inesistenti', async () => {
    assert.equal((await call('POST', '/api/persons/groups/accept', { kind: 'people', ids: [ids.a1, ids.n] })).status, 400);
    assert.equal((await call('POST', '/api/persons/groups/accept', { kind: 'people', ids: [ids.a1, 99999] })).status, 400);
    assert.equal((await call('POST', '/api/persons/groups/accept', { kind: 'pets', ids: [ids.a1, ids.a2] })).status, 400);
    assert.equal((await call('POST', '/api/persons/groups/accept', { kind: 'people', ids: [ids.a1] })).status, 400); // un solo soggetto senza destinazione
  });

  it('non unisce in un soggetto con nome di un\'altra specie', async () => {
    const dog = db.createPerson('Rex', 'dog'), cat = db.createPerson(null, 'cat'), cat2 = db.createPerson(null, 'cat');
    for (const id of [dog, cat, cat2]) db.insertFace({ personId: id, embedding: unit(1, 0, 0), ts: Date.now() });
    assert.equal((await call('POST', '/api/persons/groups/accept', { kind: 'pets', ids: [cat, cat2], into: dog })).status, 400);
  });

  it('«non è lo stesso» toglie un soggetto dal gruppo e lo ricorda', async () => {
    assert.equal((await call('POST', '/api/persons/groups/reject', { kind: 'people', ids: [ids.a1, ids.a2, ids.a3], id: ids.a3 })).status, 200);
    const r = { json: await groups() };
    const a = r.json.groups.find((g) => g.members.some((m) => m.id === ids.a1));
    assert.ok(a && !a.members.some((m) => m.id === ids.a3));
    assert.equal(r.json.learned.apart, 1); // una risposta = una somiglianza ricordata, anche se le coppie vietate sono due
  });

  it('unisce il gruppo con un nome nuovo, o in un soggetto con nome', async () => {
    const a = await call('POST', '/api/persons/groups/accept', { kind: 'people', ids: [ids.a1, ids.a2], name: 'Anna' });
    assert.equal(a.status, 200);
    assert.equal(a.json.merged, 1);
    const people = (await call('GET', '/api/persons')).json;
    assert.equal(people.find((p) => p.id === ids.a1)?.name, 'Anna');
    assert.ok(!people.some((p) => p.id === ids.a2));
    const b = await call('POST', '/api/persons/groups/accept', { kind: 'people', ids: [ids.b1, ids.b2], into: ids.n });
    assert.equal(b.status, 200);
    assert.equal((await call('GET', '/api/persons')).json.find((p) => p.id === ids.n).faces, 3);
  });
});

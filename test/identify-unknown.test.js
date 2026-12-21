// «Identifica tra sconosciuti» con il server vero: elenco dei soggetti senza nome simili a uno registrato, e unione sotto di esso.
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
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-identify-'));
  process.env.DATA_DIR = data;
  db = await import('../lib/db.js');
  const subject = (key, vecs, name = null, species = null) => {
    const id = db.createPerson(name, species);
    for (const v of vecs) db.insertFace({ personId: id, embedding: unit(...v), ts: Date.now() });
    ids[key] = id;
  };
  subject('a1', [[1, 0, 0]]); subject('a2', [[1, 0.1, 0]]); subject('a3', [[1, 0, 0.1]]);
  subject('b1', [[0, 1, 0]]);
  subject('n', [[1, 0.05, 0.05]], 'Anna');
  subject('m', [[0, 1, 0.05]], 'Marco');
  subject('dog', [[1, 0, 0]], 'Rex', 'dog');
  subject('cat', [[1, 0, 0]], null, 'cat');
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

describe('Identifica tra sconosciuti', () => {
  it('serve l\'amministratore', async () => {
    assert.equal((await call('GET', `/api/persons/${ids.n}/similar`, undefined, null)).status, 401);
  });

  it('elenca i senza nome della stessa specie, dal più simile, senza gli altri', async () => {
    const r = await call('GET', `/api/persons/${ids.n}/similar`);
    assert.equal(r.status, 200);
    const got = r.json.map((x) => x.id);
    assert.deepEqual(new Set(got), new Set([ids.a1, ids.a2, ids.a3])); // b1 somiglia a Marco, il gatto è un\'altra specie
    assert.ok(!got.includes(ids.cat) && !got.includes(ids.b1));
    assert.ok(r.json.every((x, i, a) => !i || a[i - 1].score >= x.score));
  });

  it('importa i selezionati sotto il soggetto e lascia stare gli altri', async () => {
    for (const id of [ids.a1, ids.a2]) assert.equal((await call('POST', `/api/persons/${id}/merge`, { into: ids.n })).status, 200);
    const people = (await call('GET', '/api/persons')).json;
    assert.equal(people.find((p) => p.id === ids.n).faces, 3);
    assert.ok(!people.some((p) => p.id === ids.a1 || p.id === ids.a2));
    assert.ok(people.some((p) => p.id === ids.a3 && !p.name)); // non spuntato: resta tra gli sconosciuti
  });

  it('non unisce un animale sotto una persona', async () => {
    assert.equal((await call('POST', `/api/persons/${ids.cat}/merge`, { into: ids.n })).status, 400);
  });
});

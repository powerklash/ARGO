// Handling of malformed requests and of the live video WebSocket. Starts the real server with a fake go2rtc.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 13400 + Math.floor(Math.random() * 400) * 2;
const B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PASS = 'Admin-pass-1234';

let srv;
let fake;
let cam;
let cookie;
const seen = []; // request lines that reached the fake go2rtc
const upstreams = new Set();
let accept = true; // false: the fake go2rtc refuses the WebSocket

before(async () => {
  fake = net.createServer((sock) => {
    upstreams.add(sock);
    sock.on('close', () => upstreams.delete(sock));
    sock.on('error', () => {});
    let buf = '';
    let upgraded = false;
    sock.on('data', (d) => {
      if (upgraded) return;
      buf += d;
      let end;
      while ((end = buf.indexOf('\r\n\r\n')) >= 0) {
        const head = buf.slice(0, end);
        buf = buf.slice(end + 4);
        seen.push(head.split('\r\n')[0]);
        if (accept && /^sec-websocket-key:/im.test(head)) {
          upgraded = true;
          sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
          return;
        }
        sock.write('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n');
      }
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));

  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-proxy-'));
  srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: 'ignore',
    env: {
      ...process.env, DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: PASS,
      GO2RTC_API_PORT: String(fake.address().port), GO2RTC_BIN: path.join(data, 'no-go2rtc'),
    },
  });
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${B}/healthz`)).ok) break; } catch { /* not listening yet */ }
    assert.ok(i < 150, 'the server did not start');
    await sleep(200);
  }
  const post = (url, body, c) => fetch(B + url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B, ...(c && { Cookie: c }) }, body: JSON.stringify(body) });
  cookie = (await post('/api/auth/login', { username: 'admin', password: PASS })).headers.get('set-cookie').split(';')[0];
  cam = (await (await post('/api/cameras', { name: 'A', brand: 'onvif', params: { host: '127.0.0.9', port: 9, username: 'a', password: 'b' } }, cookie)).json()).id;
});

after(() => { srv?.kill('SIGKILL'); for (const s of upstreams) s.destroy(); fake?.close(); });

/** Sends `first`, then `second` on the same connection, and returns everything the server answered. */
function raw(first, second) {
  return new Promise((resolve) => {
    let out = '';
    const s = net.connect(PORT, '127.0.0.1', () => {
      s.write(first);
      if (second) setTimeout(() => s.write(second), 200);
    });
    s.on('data', (d) => (out += d));
    s.on('error', () => {});
    const done = () => { s.destroy(); resolve(out); };
    s.on('close', done);
    setTimeout(done, 700);
  });
}
const alive = async () => { await sleep(200); assert.equal(srv.exitCode, null, 'the server stopped'); assert.equal((await fetch(`${B}/healthz`)).status, 200); };
const upgrade = (extra = '', url = `/go2rtc/api/ws?src=${cam}_sub`) =>
  `GET ${url} HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\nOrigin: ${B}\r\nCookie: ${cookie}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n${extra}\r\n`;
const KEY = 'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n';
const NEXT = 'GET /api/extra HTTP/1.1\r\nHost: x\r\n\r\n';
const reachedExtra = () => seen.some((l) => l.includes('/api/extra'));

test('a valid WebSocket is still relayed', async () => {
  const out = await raw(upgrade(KEY));
  assert.match(out, /^HTTP\/1\.1 101 /);
});

test('an incomplete upgrade is refused', async () => {
  const out = await raw(upgrade(), NEXT);
  assert.match(out, /^HTTP\/1\.1 400 /);
  assert.ok(!reachedExtra(), seen.join(' | '));
});

test('a WebSocket refused by go2rtc closes the connection', async () => {
  accept = false;
  try {
    const out = await raw(upgrade(KEY), NEXT);
    assert.match(out, /^HTTP\/1\.1 502 /);
    assert.ok(!reachedExtra(), seen.join(' | '));
  } finally { accept = true; }
});

test('an unreadable address answers 400 and the server keeps running', async () => {
  assert.match(await raw('GET // HTTP/1.1\r\nHost: x\r\n\r\n'), /^HTTP\/1\.1 400 /);
  await alive();
  await raw('GET // HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
  await alive();
});

test('a connection reset while an upgrade is refused does not stop the server', async () => {
  for (let i = 0; i < 40; i++) {
    await new Promise((resolve) => {
      const s = net.connect(PORT, '127.0.0.1', () => {
        s.write('GET /go2rtc/api/ws HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n', () => setTimeout(() => { s.resetAndDestroy(); resolve(); }, i % 4));
      });
      s.on('error', () => resolve());
    });
  }
  await alive();
});

// Backup Wi-Fi address: the cable address is used first, the Wi-Fi one only while the cable does not answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { hostOf, check, checkAll, probePort, tcpProbe, forget } from '../lib/host-fallback.js';
import { buildSources, normalizeParams } from '../lib/brands.js';

const cam = (extra = {}) => ({
  id: 'c1', brand: 'reolink',
  params: { host: '192.0.2.10', host2: '192.0.2.11', username: 'admin', password: 'x', channel: 1, ...extra },
});
const answering = (...hosts) => async (h) => hosts.includes(h);

test('uses the cable address while it answers', async () => {
  const c = cam();
  forget(c.id);
  assert.equal(await check(c, answering('192.0.2.10', '192.0.2.11')), false);
  assert.equal(hostOf(c), '192.0.2.10');
});

test('falls back to Wi-Fi when the cable does not answer, and returns to the cable', async () => {
  const c = cam();
  forget(c.id);
  assert.equal(await check(c, answering('192.0.2.11')), true);
  assert.equal(hostOf(c), '192.0.2.11');
  assert.match(buildSources(c).main[0], /@192\.0\.2\.11:554\//);
  assert.equal(await check(c, answering('192.0.2.11')), false); // no change: no restart
  assert.equal(await check(c, answering('192.0.2.10', '192.0.2.11')), true);
  assert.equal(hostOf(c), '192.0.2.10');
  assert.match(buildSources(c).main[0], /@192\.0\.2\.10:554\//);
});

test('keeps the current address when neither answers', async () => {
  const c = cam();
  forget(c.id);
  await check(c, answering('192.0.2.11'));
  assert.equal(await check(c, answering()), false);
  assert.equal(hostOf(c), '192.0.2.11');
});

test('without a backup address nothing changes', async () => {
  const c = cam({ host2: undefined });
  assert.equal(await check(c, answering()), false);
  assert.equal(hostOf(c), '192.0.2.10');
});

test('checkAll reports only the cameras that changed', async () => {
  const a = cam();
  const b = { ...cam(), id: 'c2' };
  forget('c1'); forget('c2');
  let seen = null;
  const changed = await checkAll([a, b], (l) => { seen = l; }, async (h) => h !== '192.0.2.10' || false);
  assert.equal(changed.length, 2);
  assert.equal(seen.length, 2);
});

test('probe port follows the protocol', () => {
  assert.equal(probePort(cam()), 554);
  assert.equal(probePort(cam({ protocol: 'flv' })), 80);
  assert.equal(probePort(cam({ port: 8554 })), 8554);
  assert.equal(probePort({ brand: 'onvif', params: {} }), 80);
});

test('tcpProbe sees an open and a closed port', async () => {
  const srv = net.createServer((s) => s.end());
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  assert.equal(await tcpProbe('127.0.0.1', port), true);
  await new Promise((r) => srv.close(r));
  assert.equal(await tcpProbe('127.0.0.1', port), false);
});

test('form accepts the backup address and rejects a bad one', () => {
  const base = { host: '192.0.2.10', username: 'admin', password: 'x' };
  assert.equal(normalizeParams('reolink', { ...base, host2: '192.0.2.11' }).host2, '192.0.2.11');
  assert.equal(normalizeParams('reolink', base).host2, undefined);
  assert.throws(() => normalizeParams('reolink', { ...base, host2: 'a b/c' }), /Indirizzo non valido/);
});

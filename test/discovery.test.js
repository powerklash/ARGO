// Camera search: brand and port of the devices found, against fake cameras on this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { identify } from '../lib/discovery.js';

const HOST = '127.0.0.1';
const listen = (server) => new Promise((resolve) => server.listen(0, HOST, () => resolve(server.address().port)));
const xaddr = (port) => `http://${HOST}:${port}/onvif/device_service`;

/** Fake RTSP server that asks for a login with the given realm. */
const rtspServer = (realm) => net.createServer((s) => {
  s.on('error', () => {});
  s.once('data', () => s.end(`RTSP/1.0 401 Unauthorized\r\nCSeq: 1\r\nWWW-Authenticate: Digest realm="${realm}", nonce="0"\r\n\r\n`));
});

/** Fake ONVIF service: `body` is what it answers to GetDeviceInformation. */
const onvifServer = (status, body = '') => http.createServer((req, res) => { req.resume(); res.writeHead(status).end(body); });

async function withServers(servers, fn) {
  const ports = await Promise.all(servers.map(listen));
  try { return await fn(...ports); } finally { for (const s of servers) s.close(); }
}

test('a Tapo that hides its model over ONVIF is recognised from the RTSP login request', () =>
  withServers([onvifServer(401), rtspServer('TP-Link IP-Camera')], async (onvif, rtsp) => {
    const found = await identify(HOST, [onvif, rtsp], { xaddr: xaddr(onvif), name: 'C210', hardware: 'C210' }, null, new Map(), [rtsp]);
    assert.equal(found.brand, 'tapo');
    assert.equal(found.name, 'C210');
    assert.equal(found.detail, 'TP-Link C210');
    assert.equal(found.port, rtsp, 'an RTSP port other than 554 is reported');
  }));

test('a Tapo that does not answer the search message is recognised too', () =>
  withServers([rtspServer('TP-Link IP-Camera')], async (rtsp) => {
    const found = await identify(HOST, [rtsp], undefined, null, new Map(), [rtsp]);
    assert.equal(found.brand, 'tapo');
    assert.equal(found.name, 'Tapo');
  }));

test('a generic ONVIF camera keeps the port that answered, not 80', () =>
  withServers([onvifServer(401), rtspServer('IP Camera')], async (onvif, rtsp) => {
    const found = await identify(HOST, [onvif, rtsp], { xaddr: xaddr(onvif), name: 'Cam', hardware: null }, null, new Map(), [rtsp]);
    assert.equal(found.brand, 'onvif');
    assert.equal(found.port, onvif);
  }));

test('a generic ONVIF camera that gives its model keeps the port as well', () =>
  withServers([onvifServer(200, '<Manufacturer>Acme</Manufacturer><Model>X1</Model>')], async (onvif) => {
    const found = await identify(HOST, [onvif], { xaddr: xaddr(onvif), name: null, hardware: null }, null, new Map(), []);
    assert.equal(found.brand, 'onvif');
    assert.equal(found.name, 'X1');
    assert.equal(found.port, onvif);
  }));

test('the announced ONVIF port is used when the service does not answer', async () => {
  const closed = await withServers([net.createServer()], async (port) => port); // free, and closed again by now
  const found = await identify(HOST, [], { xaddr: xaddr(closed), name: 'Cam', hardware: null }, null, new Map(), []);
  assert.equal(found.brand, 'onvif');
  assert.equal(found.port, closed);
});

test('an RTSP device with an unknown realm stays a custom address', () =>
  withServers([net.createServer((s) => { s.on('error', () => {}); s.once('data', () => s.end('RTSP/1.0 200 OK\r\nCSeq: 1\r\nServer: Fake\r\n\r\n')); })], async (rtsp) => {
    const found = await identify(HOST, [rtsp], undefined, null, new Map(), [rtsp]);
    assert.equal(found.brand, 'custom');
    assert.equal(found.rtspPort, rtsp);
  }));

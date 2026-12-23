// Rotte dei dischi USB (server vero, cartelle temporanee): l'app elenca i dischi, non sceglie mai percorsi né comandi,
// scrive una sola richiesta alla volta con il solo nome della partizione e mostra l'ultimo esito (tradotto).
import './support/no-go2rtc.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 9900 + Math.floor(Math.random() * 300) * 2;
const B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LSBLK = {
  blockdevices: [
    { name: 'sda', path: '/dev/sda', type: 'disk', size: 500107862016, tran: 'sata', rm: false, hotplug: false, children: [
      { name: 'sda1', path: '/dev/sda1', type: 'part', size: 499000000000, fstype: 'ext4', mountpoints: ['/'] }] },
    { name: 'sdb', path: '/dev/sdb', type: 'disk', size: 1000204886016, model: 'Elements 25A2 ', tran: 'usb', rm: false, hotplug: true, children: [
      { name: 'sdb1', path: '/dev/sdb1', type: 'part', size: 1000203091968, fstype: 'ntfs', label: 'Archivio', uuid: 'SEGRETO-1234', mountpoints: [null] }] },
    { name: 'sdc', path: '/dev/sdc', type: 'disk', size: 15376000000, model: 'Flash', tran: 'usb', rm: true, hotplug: true, children: [
      { name: 'sdc1', path: '/dev/sdc1', type: 'part', size: 15370000000, fstype: 'ext4', label: 'chiave', mountpoints: ['/mnt/usb-chiave'] }] },
    { name: 'sdd', path: '/dev/sdd', type: 'disk', size: 64000000000, model: 'Cruzer', tran: 'usb', rm: true, hotplug: true, children: [
      { name: 'sdd1', path: '/dev/sdd1', type: 'part', size: 63000000000, fstype: 'exfat', label: 'FOTO', mountpoints: ['/media/utente/FOTO'] }] },
  ],
};

async function start(extraEnv) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-usbapi-'));
  const status = path.join(data, 'usb-status');
  fs.mkdirSync(status);
  const lsblk = path.join(data, 'lsblk.json');
  fs.writeFileSync(lsblk, JSON.stringify(LSBLK));
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...process.env, DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'Test-pass-1234', USB_STATUS_DIR: status, ARGO_LSBLK_JSON: lsblk, ...extraEnv },
  });
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${B}/healthz`)).ok) break; } catch { /* non ancora in ascolto */ }
    assert.ok(i < 100, 'il server non è partito');
    await sleep(200);
  }
  const call = async (method, url, cookie, body, lang) => {
    const r = await fetch(B + url, {
      method, redirect: 'manual', body: body === undefined ? undefined : JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Origin: B, ...(cookie && { Cookie: cookie }), ...(lang && { 'X-Lang': lang }) },
    });
    let json = null; try { json = await r.json(); } catch { /* vuoto */ }
    return { status: r.status, json };
  };
  const login = await fetch(`${B}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B }, body: JSON.stringify({ username: 'admin', password: 'Test-pass-1234' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const setStatus = (obj) => fs.writeFileSync(path.join(status, 'usb-status.json'), JSON.stringify(obj));
  return { srv, call, cookie, setStatus, req: path.join(data, 'usb-request') };
}

test('senza argo-usb (container, aggiornamento mancante) la sezione è "non disponibile" e nulla viene scritto', async (t) => {
  const s = await start({});
  t.after(() => s.srv.kill('SIGKILL'));
  const g = await s.call('GET', '/api/admin/usb', s.cookie);
  assert.equal(g.status, 200); assert.equal(g.json.available, false); assert.deepEqual(g.json.disks, []);
  const p = await s.call('POST', '/api/admin/usb/mount', s.cookie, { device: 'sdb1' });
  assert.equal(p.status, 400);
  assert.ok(!fs.existsSync(s.req));
});

test('elenco: solo dischi USB, senza dati inutili; richiesta con il solo nome del disco, una alla volta', async (t) => {
  const s = await start({ USB_HELPER: '1' });
  t.after(() => s.srv.kill('SIGKILL'));
  const g = (await s.call('GET', '/api/admin/usb', s.cookie)).json;
  assert.equal(g.available, true); assert.equal(g.requestPending, false); assert.equal(g.last, null);
  assert.deepEqual(g.disks.map((d) => d.name), ['sdb1', 'sdc1', 'sdd1']);
  assert.equal(g.disks[0].mountpoint, null); assert.equal(g.disks[0].ours, false);
  assert.equal(g.disks[1].ours, true);
  assert.equal(g.disks[2].ours, false);
  assert.ok(!JSON.stringify(g).includes('SEGRETO-1234'));      // l'UUID non esce
  assert.ok(!JSON.stringify(g).includes('/dev/'));             // né i percorsi dei dispositivi

  // richieste che non devono lasciare nulla
  for (const [url, body] of [
    ['/api/admin/usb/mount', { device: 'sda1' }],                 // disco di sistema
    ['/api/admin/usb/mount', { device: 'sdc1' }],                 // già montato
    ['/api/admin/usb/mount', { device: '/dev/sdb1' }],
    ['/api/admin/usb/mount', { device: '../etc' }],
    ['/api/admin/usb/mount', {}],
    ['/api/admin/usb/umount', { device: 'sdb1' }],                // non montato
    ['/api/admin/usb/umount', { device: 'sdd1' }],                // montato da altri: non si tocca
  ]) {
    const r = await s.call('POST', url, s.cookie, body);
    assert.equal(r.status, 400, `${url} ${JSON.stringify(body)}`);
    assert.ok(!fs.existsSync(s.req));
  }
  const en = await s.call('POST', '/api/admin/usb/mount', s.cookie, { device: 'sdd1' }, 'en');
  assert.match(en.json.error, /already mounted|not found/);
  const en2 = await s.call('POST', '/api/admin/usb/mount', s.cookie, { device: 'sda1' }, 'en');
  assert.match(en2.json.error, /USB drive not found/);

  // il disco lo sceglie solo il nome; tutto il resto lo ignora
  const ok = await s.call('POST', '/api/admin/usb/mount', s.cookie, { device: 'sdb1', dest: '/etc', options: 'suid', mountpoint: '/', type: 'ext4' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.deepEqual(JSON.parse(fs.readFileSync(s.req, 'utf8')), { action: 'mount', device: 'sdb1' });
  if (process.platform !== 'win32') assert.equal(fs.statSync(s.req).mode & 0o777, 0o600);
  assert.equal(ok.json.requestPending, true);

  // finché la richiesta non è stata raccolta, un'altra viene rifiutata
  assert.equal((await s.call('POST', '/api/admin/usb/umount', s.cookie, { device: 'sdc1' })).status, 409);
  assert.equal((await s.call('POST', '/api/admin/usb/mount', s.cookie, { device: 'sdb1' })).status, 409);
  assert.equal(JSON.parse(fs.readFileSync(s.req, 'utf8')).action, 'mount');
  const again = await s.call('POST', '/api/admin/usb/umount', s.cookie, { device: 'sdc1' }, 'en');
  assert.match(again.json.error, /already in progress/);
});

test('smontaggio: richiesta per i soli dischi montati da Argo', async (t) => {
  const s = await start({ USB_HELPER: '1' });
  t.after(() => s.srv.kill('SIGKILL'));
  const ok = await s.call('POST', '/api/admin/usb/umount', s.cookie, { device: 'sdc1' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.deepEqual(JSON.parse(fs.readFileSync(s.req, 'utf8')), { action: 'umount', device: 'sdc1' });
});

test('ultimo esito: si mostra se recente, tradotto; se vecchio no', async (t) => {
  const s = await start({ USB_HELPER: '1' });
  t.after(() => s.srv.kill('SIGKILL'));
  const now = new Date().toISOString();
  s.setStatus({ last: { action: 'umount', device: 'sdc1', ok: false, at: now, mountpoint: '/mnt/usb-chiave', error: 'Il disco è in uso: ferma ciò che lo usa (archivio, copia di sicurezza) e riprova' } });
  let g = (await s.call('GET', '/api/admin/usb', s.cookie, undefined, 'en')).json;
  assert.equal(g.last.ok, false); assert.equal(g.last.action, 'umount'); assert.match(g.last.error, /The drive is in use/);
  g = (await s.call('GET', '/api/admin/usb', s.cookie)).json;
  assert.match(g.last.error, /Il disco è in uso/);
  s.setStatus({ last: { action: 'mount', device: 'sdb1', ok: true, at: new Date(Date.now() - 3600_000).toISOString(), mountpoint: '/mnt/usb-Archivio', error: null } });
  g = (await s.call('GET', '/api/admin/usb', s.cookie)).json;
  assert.equal(g.last, null);
});

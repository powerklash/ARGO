// Una sessione Eufy che smette di mandare video senza chiudersi va buttata, altrimenti i lettori restano agganciati.
import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'argo-eufy-stall-'));
process.env.DATA_DIR = dir;
process.env.CAMAPP_SECRETS = 'off';
after(() => fs.rmSync(dir, { recursive: true, force: true }));
fs.writeFileSync(path.join(dir, 'eufy-account.json'), JSON.stringify({ accountId: 'test', cameras: {} }));

const { EufySession } = await import('../lib/eufy-p2p.js');
const eufy = await import('../lib/eufy.js');

const sessions = [];
const P = EufySession.prototype;
P.connect = async function () { sessions.push(this); };
for (const name of ['gatewayInfo', 'startLivestream', 'stopLivestream', 'heartbeat', 'close']) P[name] = () => {};

const reader = () => Object.assign(new EventEmitter(), { ended: false, write() {}, end() { this.ended = true; } });
const cam = { id: 'cam_test', name: 'Test', brand: 'eufyp2p', battery: false, params: { serial: 'T8000TEST0000000', host: '192.0.2.10' } };
const flush = () => new Promise((r) => setImmediate(r));
async function run(seconds, each = () => {}) {
  for (let i = 0; i < seconds; i++) { mock.timers.tick(1000); await flush(); each(); }
}
const frame = (s) => { s.lastVideoAt = Date.now(); s.videoFrames++; s.emit('video', Buffer.alloc(1), { key: true }); };

test('video fermo: la sessione si chiude e il lettore successivo ne apre una nuova', async (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  t.after(() => { eufy.closeAll(); mock.timers.reset(); });
  const first = reader();
  eufy.streamTo(cam, first);
  await flush();
  await run(60, () => frame(sessions[0])); // con il video che arriva resta aperta
  assert.equal(first.ended, false);
  await run(45); // poi la telecamera tace senza chiudere
  assert.equal(first.ended, true);
  assert.equal(eufy.isActive(cam.id), false);
  eufy.streamTo(cam, reader());
  await flush();
  assert.equal(sessions.length, 2);
});

test('nessun video fin dall\'inizio: la sessione non resta aperta', async (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 2_000_000 });
  t.after(() => { eufy.closeAll(); mock.timers.reset(); });
  const r = reader();
  const before = sessions.length;
  eufy.streamTo(cam, r);
  await flush();
  assert.equal(sessions.length, before + 1);
  assert.equal(r.ended, false);
  await run(45);
  assert.equal(r.ended, true);
  assert.equal(eufy.isActive(cam.id), false);
});

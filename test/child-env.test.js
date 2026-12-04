// Il codice di terzi che Argo avvia (go2rtc, ffmpeg, ffprobe, smbclient) non riceve la chiave dei segreti.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { cleanEnv } from '../lib/child-env.js';

const ROOT = path.resolve(import.meta.dirname, '..');

test('cleanEnv toglie la chiave dei segreti e la password iniziale', () => {
  process.env.CAMAPP_SECRET_KEY = 'chiave-di-prova';
  process.env.CAMAPP_KEY_FILE = '/x';
  process.env.ADMIN_PASSWORD = 'pw';
  const env = cleanEnv({ PASSWD: 'smb' });
  assert.equal(env.CAMAPP_SECRET_KEY, undefined);
  assert.equal(env.CAMAPP_KEY_FILE, undefined);
  assert.equal(env.ADMIN_PASSWORD, undefined);
  assert.equal(env.PASSWD, 'smb');
  assert.ok(env.PATH);
  // il figlio lo vede davvero
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.env.CAMAPP_SECRET_KEY))'], { env });
  assert.equal(r.stdout.toString(), 'undefined');
});

test('ogni avvio di go2rtc, ffmpeg, ffprobe, nice e smbclient passa da cleanEnv', () => {
  const files = ['server.js', ...fs.readdirSync(path.join(ROOT, 'lib')).filter((f) => f.endsWith('.js')).map((f) => `lib/${f}`)];
  const bad = [];
  for (const f of files) {
    const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!/spawn\((?:'(?:ffmpeg|ffprobe|nice|smbclient)'|GO2RTC_BIN)/.test(line)) return;
      if (line.includes('process.execPath')) return; // codice di Argo stesso (riquadri dei filmati): la chiave gli serve
      // l'avvio può occupare più righe: si cerca cleanEnv nella riga e nelle due successive
      if (!/cleanEnv\(/.test(lines.slice(i, i + 3).join('\n'))) bad.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});

// Bug report: un testo con lo stato dell'installazione e gli ultimi log, già oscurato, da allegare a una segnalazione.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as logs from './log-buffer.js';
import { makeRedactor } from './redact.js';
import * as db from './db.js';
import * as secrets from './secrets.js';
import * as archive from './archive.js';
import * as recognition from './recognition.js';
import * as eufyPush from './eufy-push.js';
import * as hazard from './hazard.js';
import * as haLib from './homeassistant.js';
import { state as hubState } from './reolink-hub.js';
import { usage } from './usage.js';
import { getSettings } from './settings.js';
import { ROOT, DATA, GO2RTC_BIN } from './paths.js';

const firstLine = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 5000, windowsHide: true });
  return r.error ? 'not found' : String(r.stdout || r.stderr).split(/\r?\n/)[0];
};
const safe = async (fn) => { try { return await fn(); } catch (err) { return `unavailable: ${err.message}`; } };

/** Nomi e valori privati dell'installazione, con il segnaposto che li sostituisce. */
function privateValues(cameras) {
  const known = [];
  cameras.forEach((c, i) => {
    const label = `camera-${i + 1}`;
    known.push([c.name, label]);
    for (const [key, value] of Object.entries(c.params || {})) {
      if (['host', 'username', 'password', 'serial', 'mainUrl', 'subUrl', 'uid'].includes(key)) known.push([value, `<${key}>`]);
    }
  });
  for (const p of db.listPersons()) if (p.name) known.push([p.name, `subject-${p.id}`]);
  for (const u of db.listUsers()) {
    // "admin" non è un dato personale e serve a capire i messaggi
    for (const name of [u.username, u.displayName]) if (name && !/^(admin|amministratore)$/i.test(name)) known.push([name, `user-${u.id}`]);
  }
  if (os.hostname() !== 'cam-app') known.push([os.hostname(), '<hostname>']); // il nome predefinito del CT serve a leggere il journal
  return known;
}

/** `cameras`: elenco del server; `streams`: risposta di go2rtc /api/streams; `client`: dati inviati dal browser. */
export async function build({ cameras, streams, client }) {
  const s = getSettings();
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const json = (v) => JSON.stringify(v);
  const out = ['# Argo bug report', `Created: ${new Date().toISOString()}`, ''];
  const section = (title, ...rows) => out.push(`## ${title}`, ...rows.flat(), '');

  section('System',
    `Argo ${pkg.version} · Node ${process.version} · ${os.platform()} ${os.release()} ${os.arch()}`,
    `Uptime: server ${Math.round(process.uptime() / 60)} min, system ${Math.round(os.uptime() / 60)} min`,
    `Usage: ${json(await safe(() => usage()))}`,
    `Disk (data): ${await safe(() => { const d = fs.statfsSync(DATA); return `${(d.bavail * d.bsize / 1e9).toFixed(1)} GB free of ${(d.blocks * d.bsize / 1e9).toFixed(1)} GB`; })}`,
    `ffmpeg: ${firstLine('ffmpeg', ['-version'])}`,
    `go2rtc: ${firstLine(GO2RTC_BIN, ['-version'])}`,
    `Secrets encryption: ${secrets.enabled() ? 'on' : 'off'} · HTTPS: ${process.env.TLS_CERT ? 'on' : 'off'} · proxy: ${process.env.TRUST_PROXY === '1' ? 'trusted (any sender)' : process.env.TRUST_PROXY && process.env.TRUST_PROXY !== '0' ? 'trusted (listed addresses)' : 'no'}`);

  section('Cameras', cameras.map((c, i) => {
    const p = c.params || {};
    const info = [c.brand, p.protocol, p.channel !== undefined && p.channel !== '' ? `channel ${p.channel}` : '', p.stream ? `stream ${p.stream}` : '', c.skipKinds?.length ? `skips ${c.skipKinds.join('/')}` : ''].filter(Boolean).join(', ');
    const live = Object.entries(streams || {}).filter(([name]) => name.startsWith(`${c.id}_`)).map(([name, st]) => {
      const media = [...new Set((st?.producers || []).flatMap((pr) => pr.medias || []))];
      return `    ${name.slice(c.id.length + 1)}: producers ${st?.producers?.length || 0}, viewers ${st?.consumers?.length || 0}${media.length ? ` [${media.join(' | ')}]` : ''}`;
    });
    return [`- camera-${i + 1} (${c.id}): ${info}`, ...live];
  }));

  section('Features',
    `Events: ${json(s.events)}`,
    `Recognition: ${json(s.recognition)}`,
    `Recognition models: ${json(await safe(() => recognition.status()))}`,
    `Hazard monitors: ${json(await safe(() => hazard.status()))}`,
    `Archive: ${json(await safe(() => archive.status()))}`,
    `Reolink hub import: ${json(hubState)}`,
    `Eufy push: ${json(await safe(() => eufyPush.status()))}`,
    `Home Assistant: ${json(await safe(() => haLib.status()))}`,
    `Database: ${json(await safe(() => db.counts()))}`);

  section('Browser', client ? JSON.stringify(client, null, 1).slice(0, 20_000) : 'not sent');
  section('Server log (since the last start)', logs.dump());

  return makeRedactor(privateValues(cameras))(out.join('\n'));
}

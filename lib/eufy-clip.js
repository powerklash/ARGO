// Scarica da una telecamera Eufy a batteria il filmato di un evento, dalla sua scheda interna (microSD/memoria).
// Il lavoro lo fa un processo a parte (tools/eufy-login/download.mjs, con la libreria Eufy e la sessione già salvata):
// la telecamera si sveglia, risponde alla richiesta di download e manda il video grezzo, che qui diventa un mp4.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DATA, ROOT } from './paths.js';
import { cleanEnv } from './child-env.js';

const TOOL_DIR = path.join(ROOT, 'tools', 'eufy-login');
const SCRIPT = path.join(TOOL_DIR, 'download.mjs');
const SESSION = path.join(DATA, 'eufy-session.json');

export const available = () => fs.existsSync(SCRIPT) && fs.existsSync(path.join(TOOL_DIR, 'node_modules')) && fs.existsSync(SESSION);

/** Una sola richiesta alla volta: la telecamera e il suo collegamento P2P non reggono due scaricamenti insieme. */
let chain = Promise.resolve();
export const download = (clip, rawAbs, timeoutMs = 150_000) => {
  const run = chain.then(() => once(clip, rawAbs, timeoutMs));
  chain = run.catch(() => {});
  return run;
};

function once(clip, rawAbs, timeoutMs) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [SCRIPT, rawAbs], {
      cwd: TOOL_DIR, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      env: { ...process.env, DATA_DIR: DATA, EUFY_DL_TIMEOUT_MS: String(timeoutMs) }, // come push.mjs: serve la chiave dei segreti per leggere la sessione Eufy
    });
    let buf = '';
    let codec = '';
    let last = '';
    p.stdin.on('error', () => {});
    p.stdin.end(JSON.stringify({ stationSn: clip.stationSn, deviceSn: clip.deviceSn, path: clip.path, cipher: clip.cipher }));
    p.stdout.on('data', (b) => {
      buf += b;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('@@DL ')) continue;
        try {
          const ev = JSON.parse(line.slice(5));
          if (ev.codec) codec = ev.codec;
          if (ev.t === 'step') console.log(`[eufy-clip] ${ev.step}${ev.codec ? ` (codec ${ev.codec})` : ''}`);
          if (ev.t === 'exit') last = ev.msg || '';
        } catch { /* riga non valida */ }
      }
    });
    const kill = setTimeout(() => p.kill(), timeoutMs + 10_000);
    p.on('error', (e) => { clearTimeout(kill); reject(e); });
    p.on('close', (code) => {
      clearTimeout(kill);
      if (code === 0 && fs.existsSync(rawAbs) && fs.statSync(rawAbs).size > 1000) resolve({ codec });
      else { fs.rmSync(rawAbs, { force: true }); reject(new Error(last || `codice di uscita ${code}`)); }
    });
  });
}

/** Video grezzo (H.264/H.265 senza contenitore) -> mp4, senza ricodificare. `codec` è quello dichiarato dalla telecamera. */
export function toMp4(rawAbs, mp4Abs, codec = '') {
  const fmt = /265|hevc/i.test(codec) || codec === '1' ? 'hevc' : 'h264';
  return new Promise((resolve) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-fflags', '+genpts', '-f', fmt, '-r', '15', '-i', rawAbs, '-c:v', 'copy', '-movflags', '+faststart', mp4Abs], { env: cleanEnv(), windowsHide: true });
    const kill = setTimeout(() => p.kill(), 60_000);
    p.on('close', () => { clearTimeout(kill); resolve(fs.existsSync(mp4Abs) && fs.statSync(mp4Abs).size > 1000); });
    p.on('error', () => { clearTimeout(kill); resolve(false); });
  });
}

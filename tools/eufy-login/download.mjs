// Scarica un filmato dalla scheda interna di una telecamera Eufy (come fa l'app Eufy dal "Riproduci" di un evento).
//   echo '{"stationSn":"…","deviceSn":"…","path":"/…","cipher":221}' | node download.mjs <file-di-uscita>
// Scrive il video grezzo (H.264 o H.265) nel file di uscita; a Argo, su stdout, righe "@@DL {json}" con lo stato.
// Usa la sessione Eufy già salvata (come push.mjs) e il protocollo P2P della libreria eufy-security-client.
// Uscita: 0 = filmato scritto, 2 = serve rifare l'accesso Eufy, 1 = altro errore. Non stampa segreti né percorsi.
import { HTTPApi, Station, Device, Camera, SoloCamera } from 'eufy-security-client';
import { readClipKey } from './cipher-key.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as secrets from '../../lib/secrets.js';

const DATA = path.resolve(process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data'));
const out = (obj) => process.stdout.write(`@@DL ${JSON.stringify(obj)}\n`);
const finish = (code, msg) => { out({ t: 'exit', code, msg }); setTimeout(() => process.exit(code), 100); };
const TIMEOUT_MS = Number(process.env.EUFY_DL_TIMEOUT_MS) || 150_000;

const target = process.argv[2];
let req = '';
for await (const c of process.stdin) req += c;
let job;
try { job = JSON.parse(req); } catch { job = null; }
if (!target || !job?.stationSn || !job?.deviceSn || !job?.path) finish(1, 'richiesta incompleta');
else run().catch((e) => finish(1, e.message || String(e)));

async function run() {
  setTimeout(() => finish(1, 'tempo scaduto'), TIMEOUT_MS).unref();
  let session;
  try { session = secrets.readSecretFile(path.join(DATA, 'eufy-session.json'))?.data; } catch (e) { return finish(1, e.message); }
  if (!session?.token) return finish(2, 'Sessione Eufy mancante');
  if (session.tokenExpiration && Date.now() >= session.tokenExpiration) return finish(2, 'Sessione Eufy scaduta');
  const api = await HTTPApi.initialize(session.country || 'IT', 'sessione', 'non-usata', session.persistentData);
  api.setToken(session.token);
  if (session.tokenExpiration) api.setTokenExpiration(new Date(session.tokenExpiration));
  api.on('captcha request', () => finish(2, 'Eufy chiede un captcha'));
  api.on('tfa request', () => finish(2, 'Eufy chiede un codice di verifica'));
  api.connected = true; // con una sessione già salvata la libreria non sa di essere collegata e restituirebbe elenchi vuoti senza errori
  let closed = false;
  api.on('close', () => { closed = true; }); // la libreria lo emette quando non riesce a decifrare le risposte o il token non vale più
  await api.refreshAllData();
  const rawStation = api.getHubs()[job.stationSn];
  const rawDevice = api.getDevices()[job.deviceSn];
  if (!rawStation || !rawDevice) {
    // Diagnostica senza segreti: quanti elementi ha restituito l'account e gli ultimi 4 caratteri dei seriali.
    const tail = (o) => Object.keys(o || {}).map((k) => k.slice(-4)).join(',');
    return finish(1, `telecamera non trovata nell’account Eufy (stazioni ${Object.keys(api.getHubs() || {}).length} [${tail(api.getHubs())}], dispositivi ${Object.keys(api.getDevices() || {}).length} [${tail(api.getDevices())}], cercati …${job.stationSn.slice(-4)} e …${job.deviceSn.slice(-4)}${closed ? ', la libreria ha chiuso la sessione (risposte non decifrabili o token non valido)' : ''})`);
  }
  out({ t: 'step', step: 'account' });

  const station = await Station.getInstance(api, rawStation, undefined, undefined, true);
  station.initialize();
  const device = await (Device.isSoloCameras(rawDevice.device_type) ? SoloCamera : Camera).getInstance(api, rawDevice, {});
  if (!device.hasCommand('deviceStartDownload')) return finish(1, `la libreria Eufy non prevede il download per questo modello (tipo ${rawDevice.device_type})`);
  // Chiave con cui la telecamera cifra il filmato: la scarichiamo noi (formato vecchio RSA o busta ECIES con chiave ellittica).
  // Nel log finisce solo la forma e quale variante ha funzionato, mai il valore.
  let rsaKey = null;
  try {
    const cipher = await api.getCipher(job.cipher, rawStation.member?.admin_user_id);
    const r = readClipKey(cipher);
    rsaKey = r.key;
    out({ t: 'step', step: `cifrario (campi ${Object.keys(cipher || {}).sort().join('/')}, ${String(cipher?.private_key ?? '').length} caratteri, lettura: ${r.how})` });
  } catch (e) {
    out({ t: 'step', step: `cifrario non letto: ${e.message}` });
  }
  // Senza la chiave dell'account si prova come per la HomeBase 3: una chiave RSA nuova, generata qui, la cui parte pubblica
  // viene mandata alla telecamera nel comando (la libreria lo prevede solo per HB3; sulle altre non è provato).
  const localKey = !rsaKey;
  if (rsaKey) station.p2pSession.currentMessageState[3 /* P2PDataType.BINARY */].rsaKey = rsaKey;
  else out({ t: 'step', step: 'chiave dell’account non leggibile: provo con una chiave locale' });
  let bytes = 0;
  const file = fs.createWriteStream(target);
  let codec = '';
  station.on('download start', (_st, _ch, metadata, video, audio) => {
    codec = String(metadata?.videoCodec ?? '');
    out({ t: 'step', step: 'download', codec });
    video.on('data', (b) => { bytes += b.length; file.write(b); });
    audio.on('data', () => {}); // l'audio non serve
  });
  station.on('download finish', () => {
    out({ t: 'done', bytes, codec });
    file.end(() => finish(bytes > 0 ? 0 : 1, bytes > 0 ? '' : 'nessun dato ricevuto'));
  });
  station.on('command result', (_st, result) => {
    if (result?.command_type === 1024 /* CMD_DOWNLOAD_VIDEO */ && result.return_code !== 0) finish(1, `la telecamera ha rifiutato il download (codice ${result.return_code})`);
  });
  station.on('connect', async () => {
    out({ t: 'step', step: 'connesso' });
    try {
      if (!localKey) await station.startDownload(device, job.path, undefined) /* la chiave è già impostata qui sopra */;
      else {
        const key = station.p2pSession.getDownloadRSAPrivateKey();
        station.p2pSession.sendCommandWithStringPayload({
          commandType: 1350 /* CMD_SET_PAYLOAD */,
          value: JSON.stringify({
            account_id: rawStation.member?.admin_user_id,
            cmd: 1024 /* CMD_DOWNLOAD_VIDEO */,
            mChannel: device.getChannel(),
            mValue3: 1024,
            payload: { filepath: job.path, key: key.exportKey('components-public').n.subarray(1).toString('hex').toUpperCase() },
          }),
          channel: device.getChannel(),
        }, { command: { name: 'deviceStartDownload', value: { path: job.path } } });
      }
    } catch (e) { finish(1, e.message); }
  });
  station.on('connection error', (_st, e) => finish(1, 'collegamento P2P non riuscito: ' + (e?.message || e)));
  await station.connect();
}

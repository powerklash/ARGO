// Scarica la chiave ellittica (ecc_private_key) di uno o più cifrari dell'account Eufy e la salva cifrata in
// <DATA_DIR>/eufy-ciphers.json ({ "STAZIONE:ID": "<64 caratteri esadecimali>" }). La usa il P2P di livello 2 (lib/eufy-level2.js):
// la telecamera indica quale cifrario ha usato e la sua busta si apre con questa chiave. Lo avvia l'app quando serve.
//   node ecc.mjs STAZIONE ID [ID ...]
// Uscita: 0 = salvata, 2 = serve rifare l'accesso Eufy, 1 = altro errore. Non stampa mai la chiave.
import { HTTPApi } from 'eufy-security-client';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as secrets from '../../lib/secrets.js';

const DATA = path.resolve(process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data'));
const SESSION = path.join(DATA, 'eufy-session.json');
const STORE = path.join(DATA, 'eufy-ciphers.json');
const fail = (code, msg) => { console.log(msg); process.exit(code); };

const check = process.argv[2] === '--check'; // solo il confronto con l'amministratore, senza scaricare chiavi
const [station, ...rest] = process.argv.slice(check ? 3 : 2);
const ids = rest.map(Number).filter((n) => Number.isInteger(n) && n > 0);
if (!station || (!check && !ids.length)) fail(1, 'uso: node ecc.mjs [--check] STAZIONE [ID ...]');

let session;
try { session = secrets.readSecretFile(SESSION)?.data; } catch (e) { fail(1, e.message); }
if (!session?.token) fail(2, 'Sessione Eufy mancante: esegui l’accesso Eufy');
if (session.tokenExpiration && Date.now() >= session.tokenExpiration) fail(2, 'Sessione Eufy scaduta');

const api = await HTTPApi.initialize(session.country || 'IT', 'sessione', 'non-usata', session.persistentData);
api.setToken(session.token);
if (session.tokenExpiration) api.setTokenExpiration(new Date(session.tokenExpiration));
api.on('captcha request', () => fail(2, 'Eufy chiede un captcha'));
api.on('tfa request', () => fail(2, 'Eufy chiede un codice di verifica'));
api.connected = true;
await api.refreshAllData();
const userId = api.getHubs()?.[station]?.member?.admin_user_id;
if (!userId) fail(1, 'stazione non trovata nell’account Eufy');

// L'id con cui Argo parla alla telecamera è quello di chi ha fatto l'accesso; la telecamera si aspetta quello dell'amministratore.
// Si dice solo se coincidono (mai i valori).
const own = session.persistentData?.user_id;
console.log(`amministratore della stazione: ${own ? (own === userId ? 'uguale all\u2019account di Argo' : 'DIVERSO dall\u2019account di Argo') : 'account di Argo sconosciuto'}`);

let store = {};
try { store = secrets.readSecretFile(STORE)?.data || {}; } catch { store = {}; }
// L'id dell'amministratore è quello che la telecamera si aspetta come account nei comandi (come fa eufy-mega-security): si conserva.
if (store[`admin:${station}`] !== userId) { store[`admin:${station}`] = userId; secrets.writeSecretFile(STORE, store, { pretty: true }); }
if (check) process.exit(0);
let got = 0;
for (const id of ids) {
  try {
    const cipher = await api.getCipher(id, userId);
    if (/^[0-9a-f]{64}$/i.test(cipher?.ecc_private_key || '')) { store[`${station}:${id}`] = cipher.ecc_private_key; got++; }
    else console.log(`cifrario ${id}: chiave ellittica assente o non valida`);
  } catch (e) {
    console.log(`cifrario ${id}: ${e.message}`);
  }
}
if (!got) fail(1, 'nessuna chiave salvata');
secrets.writeSecretFile(STORE, store, { pretty: true });
console.log(`salvate ${got} chiavi`);
process.exit(0);

// Dice se l'amministratore di una stazione Eufy è l'account con cui Argo ha fatto l'accesso (sessione salvata).
// Le telecamere rifiutano i comandi di avvio video ("account non valido", codice -104) se l'accesso non è dell'amministratore
// (per esempio un account a cui la telecamera è solo condivisa). Stampa una riga, mai gli id.
//   node admin-check.mjs STAZIONE
// Uscita: 0 = fatto, 2 = serve rifare l'accesso Eufy, 1 = altro errore.
import { HTTPApi } from 'eufy-security-client';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as secrets from '../../lib/secrets.js';

const DATA = path.resolve(process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data'));
const fail = (code, msg) => { console.log(msg); process.exit(code); };
const station = process.argv[2];
if (!station) fail(1, 'uso: node admin-check.mjs STAZIONE');

let session;
try { session = secrets.readSecretFile(path.join(DATA, 'eufy-session.json'))?.data; } catch (e) { fail(1, e.message); }
if (!session?.token) fail(2, 'Sessione Eufy mancante: esegui l’accesso Eufy');
if (session.tokenExpiration && Date.now() >= session.tokenExpiration) fail(2, 'Sessione Eufy scaduta');

const api = await HTTPApi.initialize(session.country || 'IT', 'sessione', 'non-usata', session.persistentData);
api.setToken(session.token);
if (session.tokenExpiration) api.setTokenExpiration(new Date(session.tokenExpiration));
api.on('captcha request', () => fail(2, 'Eufy chiede un captcha'));
api.on('tfa request', () => fail(2, 'Eufy chiede un codice di verifica'));
api.connected = true;
await api.refreshStationData(); // basta l'elenco delle stazioni
const admin = api.getHubs()?.[station]?.member?.admin_user_id;
if (!admin) fail(1, 'stazione non trovata nell’account Eufy');
const own = session.persistentData?.user_id;
if (!own) fail(1, 'account di Argo sconosciuto');
console.log(own === admin
  ? 'amministratore della stazione: uguale all’account di Argo'
  : 'ATTENZIONE: l’accesso Eufy di Argo non è quello dell’amministratore di questa telecamera: le telecamere rifiutano l’avvio del video (account non valido); rifai l’accesso Eufy con l’account amministratore');
process.exit(0);

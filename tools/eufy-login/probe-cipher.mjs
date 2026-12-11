// Prova diagnostica (non usata da Argo): con la sessione Eufy di DATA_DIR elenca le stazioni/telecamere visibili e, per ogni
// stazione, scarica i cifrari indicati e dice SOLO se la chiave si legge e com'è fatta (mai i valori).
//   DATA_DIR=/root/eufy-test node probe-cipher.mjs 221 138 90
import { HTTPApi } from 'eufy-security-client';
import { readClipKey, describeShape } from './cipher-key.mjs';
import path from 'node:path';
import * as secrets from '../../lib/secrets.js';

const DATA = path.resolve(process.env.DATA_DIR || '.');
const ids = process.argv.slice(2).map(Number).filter(Boolean);
const session = secrets.readSecretFile(path.join(DATA, 'eufy-session.json'))?.data;
if (!session?.token) { console.log('Sessione Eufy mancante in', DATA); process.exit(2); }
const api = await HTTPApi.initialize(session.country || 'IT', 'sessione', 'non-usata', session.persistentData);
api.setToken(session.token);
if (session.tokenExpiration) api.setTokenExpiration(new Date(session.tokenExpiration));
api.connected = true;
await api.refreshAllData();
const hubs = api.getHubs() || {};
const devs = api.getDevices() || {};
console.log(`stazioni ${Object.keys(hubs).length}, dispositivi ${Object.keys(devs).length}`);
for (const [sn, h] of Object.entries(hubs)) {
  const uid = h.member?.admin_user_id;
  console.log(`- stazione …${sn.slice(-4)} tipo ${h.device_type} ruolo membro ${h.member?.member_type ?? '?'} (admin id ${uid ? 'presente' : 'assente'})`);
  for (const id of ids) {
    try {
      const c = await api.getCipher(id, uid);
      if (!c) { console.log(`    cifrario ${id}: non restituito`); continue; }
      const r = readClipKey(c);
      console.log(`    cifrario ${id}: ${r.key ? 'LEGGIBILE ' : 'non leggibile '}(${r.how.slice(0, 200)}) forma: ${describeShape(c.private_key)}`);
    } catch (e) { console.log(`    cifrario ${id}: errore ${e.message}`); }
  }
}
process.exit(0);

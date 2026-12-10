// P2P Eufy "livello 2": le telecamere recenti vogliono i comandi cifrati con una chiave di sessione, non solo con la
// chiave di livello 1 (seriale + DID). Schema ricavato dal progetto MIT mscodemonkey/eufy-mega-security
// (src/stream/first-party-ppcs.ts), riscritto qui:
//  1. dopo l'apertura della sessione si invia il comando 1100 ("gateway info") vuoto;
//  2. la telecamera risponde con un blocco cifrato a livello 1: id del cifrario (2 byte) + 2 byte + busta ECC (129 byte);
//  3. la busta si apre con `ecc_private_key` di quel cifrario (stessa chiave delle anteprime v8): i primi 32 byte sono la
//     chiave di sessione AES-256-GCM;
//  4. i comandi si mandano cifrati con quella chiave (dati aggiuntivi "eufy security"), con intestazione di firma 8.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { eciesDerive, unwrapMediaKey } from './eufy-v8-image.js';

const AAD = Buffer.from('eufy security', 'utf8');

/** Dal blocco 1100 già decifrato a livello 1: id del cifrario e busta ECC. null se troppo corto. */
export function parseGateway(plain) {
  if (!Buffer.isBuffer(plain) || plain.length < 133) return null;
  return { cipherId: plain.readUInt16LE(0), envelope: Buffer.from(plain.subarray(4, 133)) };
}

/**
 * Forma della risposta del gateway, per il log: quattro byte di intestazione (id cifrario e due riservati), poi 129 byte.
 * Una busta ECC comincia con 02 o 03 (chiave compressa); un blocco RSA da 128 byte è seguito da uno 00. Non rivela segreti.
 */
export function describeGateway(plain) {
  if (!Buffer.isBuffer(plain) || plain.length < 133) return `corto (${plain?.length ?? 0}B)`;
  const hex = (b) => b.toString(16).padStart(2, '0');
  const point = plain[4] === 2 || plain[4] === 3;
  return `byte2-3=${hex(plain[2])}${hex(plain[3])} primo=${hex(plain[4])} ultimo=${hex(plain[132])} ${point ? 'sembra ECC' : plain[132] === 0 ? 'sembra RSA' : 'forma non riconosciuta'}`;
}

/**
 * Apre la busta del gateway con `ecc_private_key` (esadecimale) e restituisce { key, verified, offset } con la chiave di sessione
 * da 32 byte, oppure { error } col motivo. `plain` è il blocco 1100 già decifrato a livello 1: la busta di 129 byte sta di norma
 * al byte 4; se lì non si apre, si cercano altri punti di partenza (il MAC la autentica, quindi un falso positivo è impossibile).
 * Con il MAC non verificabile (busta senza MAC valido) al byte 4 si prova anche senza controllo: una chiave sbagliata la
 * scoprirà la prima risposta che non si autentica.
 */
export function unwrapGatewayKey(plain, eccPrivateKeyHex) {
  const priv = Buffer.from(String(eccPrivateKeyHex || ''), 'hex');
  if (!plain || plain.length < 133) return { error: 'blocco troppo corto' };
  if (priv.length !== 32) return { error: 'chiave ellittica non valida' };
  const offsets = [4];
  for (let off = 0; off + 129 <= plain.length; off++) if (off !== 4) offsets.push(off);
  for (const off of offsets) {
    const strict = unwrapMediaKey(plain.subarray(off, off + 129), priv);
    if (strict) return { key: strict, verified: true, offset: off };
  }
  const env = plain.subarray(4, 133);
  if (env[0] !== 2 && env[0] !== 3) return { error: 'la busta non comincia con una chiave compressa (02/03)' };
  try {
    const derived = eciesDerive(env.subarray(0, 33), priv);
    const d = createDecipheriv('aes-128-cbc', derived.subarray(0, 16), env.subarray(33, 49));
    d.setAutoPadding(false);
    const out = Buffer.concat([d.update(env.subarray(49, 97)), d.final()]);
    return out.length >= 32 ? { key: out.subarray(0, 32), verified: false, offset: 4 } : { error: 'busta troppo corta' };
  } catch (err) {
    return { error: `busta non valida (${err.message.slice(0, 60)})` };
  }
}

/** Comando di livello 2: etichetta (16) | nonce (12) | [sequenza, 3, 2, 1] | cifrato. */
export function encryptLevel2(plain, key, sequence) {
  const nonce = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, nonce);
  c.setAAD(AAD);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([c.getAuthTag(), nonce, Buffer.from([sequence & 0xff, 3, 2, 1]), body]);
}

/** Risposta di livello 2 (firma 8: il cifrato inizia a 32; altrimenti a 28). undefined se non si autentica. */
export function decryptLevel2(payload, key, sign = 8) {
  const at = sign === 8 ? 32 : 28;
  if (payload.length < at) return undefined;
  try {
    const d = createDecipheriv('aes-256-gcm', key, payload.subarray(16, 28));
    d.setAAD(AAD);
    d.setAuthTag(payload.subarray(0, 16));
    return Buffer.concat([d.update(payload.subarray(at)), d.final()]);
  } catch {
    return undefined;
  }
}

/** Busta di 10 byte che precede i dati di un comando: lunghezza, famiglia, canale, firma, canale di flusso. */
export function rawPayload(data, channel, sign, magic, streamId) {
  const out = Buffer.alloc(10 + data.length);
  out.writeUInt16LE(data.length, 0);
  out[4] = magic[0];
  out[5] = magic[1];
  out[6] = channel & 0xff;
  out[7] = sign & 0xff;
  out[8] = streamId & 0xff;
  data.copy(out, 10);
  return out;
}

/** JSON di avvio del video delle telecamere "da sole" (senza HomeBase), come lo manda l'app attuale. */
export function liveStartValue({ model, channel = 0, accountId, publicKey, timestamp = Date.now() }) {
  return JSON.stringify({
    commandType: 1000,
    data: {
      cmd: 1000, account_id: accountId, accountId,
      mValueStrSub: accountId, mChannel: channel, mValue3: 0, mValue5: 0,
      msg_id: 1, camera_type: 0, entrytype: 0, extValue: model === 'T8422' || model === 'T8423' ? undefined : 1000,
      ivalue: 1, restore: 0, streamtype: 2, video_type: 12,
      timestamp, transaction: `${timestamp}`, encryptkey: publicKey,
    },
  });
}

/** Avvio a livello 1 (AES-128-ECB con la chiave seriale+DID), flusso 11: la forma che la telecamera accetta prima di aver negoziato il livello 2. */
export function level1Start(value, channel, key16) {
  const bytes = Buffer.from(value);
  const plain = Buffer.alloc(Math.ceil(Math.max(bytes.length, 16) / 16) * 16);
  bytes.copy(plain);
  const c = createCipheriv('aes-128-ecb', key16, null);
  c.setAutoPadding(false);
  return rawPayload(Buffer.concat([c.update(plain), c.final()]), channel, 1, [1, 0], 11);
}

/** Avvio a livello 2, flusso 10: da rimandare appena la chiave di sessione è nota. */
export function level2Start(value, channel, key, sequence) {
  return rawPayload(encryptLevel2(Buffer.from(value), key, sequence), channel, 8, [8, 0], 10);
}

// Anteprime degli eventi Eufy nel formato nuovo "v8_eufysecurity:" (telecamere recenti, es. SoloCam T8170).
// Struttura (come descritta e verificata dal progetto MIT mscodemonkey/eufy-mega-security, src/mega/v8-image.ts e
// src/crypto/media-key.ts, riscritta qui):
//   "v8_eufysecurity:" (16) | seriale della stazione (16) | ":" | id del cifrario (1 byte) | busta ECC (129) | nonce (12) | tag (16) | cifrato
// La busta ECC contiene una chiave P-256 effimera compressa (33), IV (16), 48 byte cifrati in AES-128-CBC e un HMAC-SHA256 (32):
// con ECDH tra `ecc_private_key` del cifrario dell'account e la chiave effimera, e la KDF "ECIES" di Eufy, si ottiene
// una chiave da 32 byte con cui l'immagine (JPEG) è cifrata in AES-256-GCM (dati aggiuntivi "eufy security").
import { createDecipheriv, createECDH, createHmac, timingSafeEqual } from 'node:crypto';

export const isV8 = (data) => data?.length > 16 && data.subarray(0, 16).toString('ascii') === 'v8_eufysecurity:';

/** Legge l'intestazione. null se non è il formato v8; errore se è v8 ma non valido. Non svela altro che l'id del cifrario. */
export function parseV8(data) {
  if (!isV8(data)) return null;
  if (data.length <= 191 || data.length > 2 * 1024 * 1024 || data[32] !== 0x3a) throw Error('anteprima v8 non valida (intestazione)');
  const stationSerial = data.subarray(16, 32).toString('latin1');
  if (!/^[A-Za-z0-9]{16}$/.test(stationSerial)) throw Error('anteprima v8 non valida (seriale)');
  const keyId = data[33];
  if (keyId === 1) throw Error('anteprima v8: schema di chiave non supportato');
  if (keyId === 0 || (data[34] !== 2 && data[34] !== 3)) throw Error('anteprima v8 non valida (chiave)');
  return { stationSerial, keyId, wrappedKey: data.subarray(34, 163), nonce: data.subarray(163, 175), tag: data.subarray(175, 191), ciphertext: data.subarray(191) };
}

const hmac = (key, value) => createHmac('sha256', key).update(value).digest();

/** KDF "ECIES" di Eufy: 48 byte dal segreto ECDH tra la chiave dell'account e la chiave effimera della busta. */
export function eciesDerive(ephemeralPublic, eccPrivateKey) {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(eccPrivateKey);
  const shared = ecdh.computeSecret(ephemeralPublic);
  const label = Buffer.from('ECIES', 'utf8');
  let previous = label;
  let derived = Buffer.alloc(0);
  while (derived.length < 48) {
    previous = hmac(shared, previous);
    derived = Buffer.concat([derived, hmac(shared, Buffer.concat([previous, label]))]);
  }
  return derived;
}

/** Apre la busta ECC e restituisce la chiave da 32 byte, o undefined se non si autentica. */
export function unwrapMediaKey(envelope, eccPrivateKey) {
  if (envelope.length !== 129) return undefined;
  try {
    const derived = eciesDerive(envelope.subarray(0, 33), eccPrivateKey);
    if (!timingSafeEqual(hmac(derived.subarray(16, 48), envelope.subarray(33, 97)), envelope.subarray(97, 129))) return undefined;
    const decipher = createDecipheriv('aes-128-cbc', derived.subarray(0, 16), envelope.subarray(33, 49));
    const plain = Buffer.concat([decipher.update(envelope.subarray(49, 97)), decipher.final()]);
    return plain.length === 32 ? plain : undefined;
  } catch {
    return undefined;
  }
}

/** Decifra l'immagine con `ecc_private_key` (esadecimale, 64 caratteri). Restituisce il JPEG. */
export function decodeV8(data, eccPrivateKeyHex) {
  const img = parseV8(data);
  if (!img) throw Error('non è un\'anteprima v8');
  const key = unwrapMediaKey(img.wrappedKey, Buffer.from(String(eccPrivateKeyHex), 'hex'));
  if (!key) throw Error('anteprima v8: la chiave dell\'account non apre la busta');
  try {
    const d = createDecipheriv('aes-256-gcm', key, img.nonce);
    d.setAAD(Buffer.from('eufy security', 'utf8'));
    d.setAuthTag(img.tag);
    const out = Buffer.concat([d.update(img.ciphertext), d.final()]);
    if (!(out.length > 500 && out[0] === 0xff && out[1] === 0xd8)) throw Error('non è un JPEG');
    return out;
  } catch (e) {
    throw Error('anteprima v8: decifratura non riuscita (' + e.message + ')');
  } finally {
    key.fill(0);
  }
}

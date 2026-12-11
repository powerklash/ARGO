// Avvio del video locale delle telecamere Eufy recenti "da sole" (senza HomeBase), nella forma che usa l'app attuale.
// Schema ricavato dal progetto MIT mscodemonkey/eufy-mega-security (src/stream/first-party-ppcs.ts), riscritto qui:
// comando 1700 con JSON cifrato a livello 1 (AES-128-ECB, chiave seriale+DID), firma 1 e flusso 11.
import { createCipheriv } from 'node:crypto';

/** Busta di 10 byte che precede i dati di un comando: lunghezza, famiglia, canale, firma, flusso. */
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

/** JSON di avvio del video: `publicKey` è il modulo RSA con cui la telecamera cifra la chiave AES dei fotogrammi. */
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

/** Avvio a livello 1: AES-128-ECB con la chiave seriale+DID, firma 1, flusso 11. */
export function level1Start(value, channel, key16) {
  const bytes = Buffer.from(value);
  const plain = Buffer.alloc(Math.ceil(Math.max(bytes.length, 16) / 16) * 16);
  bytes.copy(plain);
  const c = createCipheriv('aes-128-ecb', key16, null);
  c.setAutoPadding(false);
  return rawPayload(Buffer.concat([c.update(plain), c.final()]), channel, 1, [1, 0], 11);
}

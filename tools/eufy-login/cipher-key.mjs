// Legge la chiave RSA con cui la telecamera cifra il filmato, dal "cifrario" che l'API Eufy consegna.
// Il formato vecchio è una chiave RSA PKCS#8 in base64. Quello nuovo (telecamere con chiave ellittica, campo ecc_private_key)
// sembra una busta ECIES (stesso schema delle chiavi delle serrature: chiave pubblica effimera P-256 + IV + AES-128-CBC + HMAC-SHA256)
// che contiene la chiave RSA, cifrata per la chiave ellittica dell'account. Si prova con più varianti e si controlla l'HMAC;
// il risultato dice solo quale variante ha funzionato, mai il contenuto.
import crypto from 'node:crypto';
import NodeRSA from 'node-rsa';

const eufyKDF = (secret) => { // identico a eufyKDF di eufy-security-client
  const out = Buffer.alloc(64);
  let tmp = Buffer.from('ECIES');
  for (let step = 0; step < 2; step++) {
    tmp = crypto.createHmac('sha256', secret).update(tmp).digest();
    crypto.createHmac('sha256', secret).update(Buffer.concat([tmp, Buffer.from('ECIES')])).digest().copy(out, 32 * step);
  }
  return out.subarray(0, 48);
};

const toBuf = (s) => (/^[0-9a-f]{64}$/i.test(s) ? Buffer.from(s, 'hex') : Buffer.from(s, 'base64'));

/** Prova a ottenere una chiave NodeRSA da una chiave DER (PKCS#8 o PKCS#1) o da una busta ECIES. Restituisce { key, how } o { key: null, how }. */
/** Descrive la forma di un testo senza rivelarne il contenuto: etichetta PEM, righe, tipi di caratteri e primi 4 caratteri base64 (solo il prefisso del formato). */
export function describeShape(text) {
  const t = String(text ?? '');
  const label = /^-----BEGIN ([A-Z0-9 ]+)-----/.exec(t.trim())?.[1] ?? null;
  const body = t.replace(/-----[^-]+-----|\s/g, '');
  const cls = [/[A-Z]/.test(body) && 'A-Z', /[a-z]/.test(body) && 'a-z', /[0-9]/.test(body) && '0-9', /[+/]/.test(body) && '+/', /[-_]/.test(body) && '-_', /=/.test(body) && '=', /[^A-Za-z0-9+/=_-]/.test(body) && 'altri'].filter(Boolean).join('');
  const lines = t.split('\n').map((l) => l.length);
  const ws = (t.match(/\s/g) || []).length;
  const distinct = new Set(body).size;
  const hist = {};
  for (const c of body) hist[c] = (hist[c] || 0) + 1;
  const entropy = Object.values(hist).reduce((a, n) => a - (n / body.length) * Math.log2(n / body.length), 0).toFixed(2);
  const dec = Buffer.from(body, 'base64');
  const printable = dec.length ? (dec.filter((b) => b >= 32 && b < 127).length / dec.length).toFixed(2) : '0';
  return `etichetta ${label ?? 'nessuna'}, ${t.length} car. (${ws} spazi/accapo, righe di ${[...new Set(lines)].slice(0, 6).join('/')}, ${distinct} simboli distinti, entropia ${entropy} bit/car., decodificato stampabile ${printable}), ${t.split('\n').length} righe, corpo ${body.length} car. [${cls}], inizio ${label ? body.slice(0, 4) : 'n/d'}`;
}

export function readClipKey(cipher) {
  const pem = String(cipher?.private_key ?? '');
  const der = Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64');
  const rsaFrom = (buf) => {
    for (const fmt of ['pkcs8-private-der', 'pkcs1-private-der']) {
      try {
        const k = new NodeRSA();
        k.importKey(buf, fmt);
        k.setOptions({ encryptionScheme: 'pkcs1', environment: 'browser' });
        return { k, fmt };
      } catch { /* formato successivo */ }
    }
    return null;
  };
  const direct = rsaFrom(der) ?? rsaFrom(Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64url'));
  if (direct) return { key: direct.k, how: `RSA diretta (${direct.fmt})` };

  const eccHex = String(cipher?.ecc_private_key ?? '');
  const shape = `forma: ${describeShape(pem)}; ecc: ${describeShape(eccHex).replace(/etichetta [^,]+, /, '')}`;
  if (!eccHex) return { key: null, how: `non RSA e senza chiave ellittica (primi byte ${der.subarray(0, 2).toString('hex')}, ${der.length} byte)` };
  const notes = [];
  for (const off of [0, 1]) {
    for (const pubLen of [33, 65]) {
      try {
        const ecdh = crypto.createECDH('prime256v1');
        ecdh.setPrivateKey(toBuf(eccHex));
        const pub = der.subarray(off, off + pubLen);
        const kdf = eufyKDF(ecdh.computeSecret(pub));
        const iv = der.subarray(off + pubLen, off + pubLen + 16);
        const tag = der.subarray(der.length - 32);
        const ct = der.subarray(off + pubLen + 16, der.length - 32);
        const macOk = crypto.timingSafeEqual(crypto.createHmac('sha256', kdf.subarray(16)).update(iv).update(ct).digest(), tag);
        notes.push(`off${off}/pub${pubLen}:hmac${macOk ? 'ok' : 'no'}`);
        if (!macOk) continue;
        const d = crypto.createDecipheriv('aes-128-cbc', kdf.subarray(0, 16), iv);
        const plain = Buffer.concat([d.update(ct), d.final()]);
        const r = rsaFrom(plain);
        if (r) return { key: r.k, how: `busta ECIES (off${off}, pub${pubLen}) con ${r.fmt}` };
        notes.push(`off${off}/pub${pubLen}:contenuto non RSA (primi byte ${plain.subarray(0, 2).toString('hex')}, ${plain.length} byte)`);
      } catch (e) {
        notes.push(`off${off}/pub${pubLen}:${String(e.message).slice(0, 30)}`);
      }
    }
  }
  return { key: null, how: `non leggibile (${der.length} byte, primi byte ${der.subarray(0, 2).toString('hex')}; prove: ${notes.join(' ')}; ${shape})` };
}

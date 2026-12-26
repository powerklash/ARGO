// Scarica i modelli per il riconoscimento di volti e mezzi in data/models, verificandone l'impronta SHA-256.
// Fonte: OpenCV Zoo (github.com/opencv/opencv_zoo), file su Git LFS.
//   node tools/get-models.mjs
//
// Modelli (licenze: YuNet MIT, SFace Apache-2.0, YOLOX Apache-2.0):
//   face_detection_yunet_2023mar.onnx        232.589 byte
//   face_recognition_sface_2021dec.onnx   38.696.353 byte
//   object_detection_yolox_2022nov.onnx   35.858.002 byte
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA } from '../lib/paths.js';

const DIR = path.join(DATA, 'models');
const BASE = 'https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models';
const MODELS = [
  { file: 'face_detection_yunet_2023mar.onnx', dir: 'face_detection_yunet', size: 232589, sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4' },
  { file: 'face_recognition_sface_2021dec.onnx', dir: 'face_recognition_sface', size: 38696353, sha256: '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79' },
  { file: 'object_detection_yolox_2022nov.onnx', dir: 'object_detection_yolox', size: 35858002, sha256: 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063' },
  // Riconoscimento dei singoli animali (impronta visiva dell'animale ritagliato). Facoltativo; licenza Apache-2.0.
  { file: 'image_classification_mobilenetv2_2022apr.onnx', dir: 'image_classification_mobilenet', size: 13964571, sha256: 'c0c3f76d93fa3fd6580652a45618618a220fced18babf65774ed169de0432ad5' },
];

// Trascrizione dell'audio degli eventi (Whisper in formato ONNX, quantizzato a 8 bit; licenza MIT):
//   node tools/get-models.mjs --transcribe          modello "base" (~77 MB)
//   node tools/get-models.mjs --transcribe=small    modello "small" (~250 MB, più preciso e più lento)
// Fonte: huggingface.co/onnx-community (conversione ONNX dei modelli di OpenAI).
const HF = 'https://huggingface.co/onnx-community';
const WHISPER = {
  base: [
    { file: 'encoder_model_int8.onnx', path: 'onnx/encoder_model_int8.onnx', size: 23201297, sha256: 'ca6177401f86a2c6b4dc5f7fc02fbca680678906bd0c22f6d89f0b80f124253f' },
    { file: 'decoder_model_merged_int8.onnx', path: 'onnx/decoder_model_merged_int8.onnx', size: 53693315, sha256: 'fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b' },
    { file: 'vocab.json', path: 'vocab.json', size: 1036584, sha256: '50d6a919f0a0601d56a04eb583c780d18553aa388254ba3158eb6a00f13e2c1a' },
  ],
  small: [
    { file: 'encoder_model_int8.onnx', path: 'onnx/encoder_model_int8.onnx', size: 92326127, sha256: '2601c9eb2d345c5916d4576d36f663a7c96589740fb2273828c48c3fc2c7db75' },
    { file: 'decoder_model_merged_int8.onnx', path: 'onnx/decoder_model_merged_int8.onnx', size: 156750845, sha256: 'ec07c3cbb64172c39791e26ee870a65ac22b458c36722bfe2776b3dbf741e0c9' },
    { file: 'vocab.json', path: 'vocab.json', size: 1036584, sha256: '50d6a919f0a0601d56a04eb583c780d18553aa388254ba3158eb6a00f13e2c1a' },
  ],
};
// Ricerca delle persone in costume o svestite (encoder di immagini di CLIP ViT-B/32, licenza MIT, ~89 MB):
//   node tools/get-models.mjs --attire        anche questo modello
//   node tools/get-models.mjs --only-attire   solo questo (lo usa install.sh)
const ATTIRE = { file: 'clip_vit_b32_vision_q8.onnx', url: 'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/onnx/vision_model_quantized.onnx', size: 89117001, sha256: '583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299' };
const asked = process.argv.slice(2).find((a) => a === '--transcribe' || a.startsWith('--transcribe='));
const whisperName = asked ? (asked.split('=')[1] || 'base') : null;
if (whisperName && !WHISPER[whisperName]) { console.error(`modello sconosciuto: ${whisperName} (base o small)`); process.exit(2); }

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
fs.mkdirSync(DIR, { recursive: true });

// Solo i modelli di trascrizione se richiesti con --transcribe (senza altri argomenti scarica anche quelli di riconoscimento).
const jobs = whisperName
  ? WHISPER[whisperName].map((m) => ({ ...m, dir: path.join(DIR, `whisper-${whisperName}`), url: `${HF}/whisper-${whisperName}/resolve/main/${m.path}` }))
  : [];
const onlyAttire = process.argv.slice(2).includes('--only-attire');
if (onlyAttire || process.argv.slice(2).includes('--attire')) jobs.push({ ...ATTIRE, dir: DIR });
if (!onlyAttire && !process.argv.slice(2).includes('--only-transcribe')) jobs.unshift(...MODELS.map((m) => ({ ...m, dir: DIR, url: `${BASE}/${m.dir}/${m.file}` })));

let failed = false;
for (const m of jobs) {
  fs.mkdirSync(m.dir, { recursive: true });
  const target = path.join(m.dir, m.file);
  if (fs.existsSync(target) && sha(fs.readFileSync(target)) === m.sha256) {
    console.log(`già presente e verificato: ${m.file}`);
    continue;
  }
  const url = m.url;
  console.log(`scarico ${m.file} (${(m.size / 1e6).toFixed(1)} MB)…`);
  let res;
  try { res = await fetch(url); } catch (err) { console.error(`  download non riuscito da ${url}: ${err.cause?.code || err.message}`); failed = true; continue; }
  if (!res.ok) { console.error(`  errore HTTP ${res.status} da ${url}`); failed = true; continue; }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length !== m.size || sha(buf) !== m.sha256) {
    console.error(`  verifica fallita: ${buf.length} byte, sha256 ${sha(buf)} (atteso ${m.size} byte, ${m.sha256})`);
    failed = true;
    continue;
  }
  try {
    fs.writeFileSync(`${target}.part`, buf);   // poi si rinomina: un file a metà non passa per un modello installato
    fs.renameSync(`${target}.part`, target);
  } catch (err) {
    fs.rmSync(`${target}.part`, { force: true });   // un file parziale non deve tenere occupato il disco dei dati
    console.error(`  scrittura non riuscita: ${err.code || err.message}`);
    failed = true;
    continue;
  }
  console.log('  ok, impronta verificata');
}
process.exit(failed ? 1 : 0);

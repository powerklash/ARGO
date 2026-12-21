// Rotte dell'importazione di video da un disco esterno (solo amministratore). Vedi lib/video-import.js.
import * as vi from './video-import.js';
import * as events from './events.js';
import * as dayExport from './day-export.js';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';

export function register(api, { json, readBody, HttpError, byId }) {
  vi.cleanUploads();
  dayExport.cleanLeftovers();
  const wrap = (fn) => { try { return fn(); } catch (err) { throw new HttpError(400, err.message); } };

  api.get('/api/admin/import/places', 'admin', ({ res }) => json(res, 200, { places: vi.places() }));
  api.get('/api/admin/import/browse', 'admin', ({ res, url }) => json(res, 200, wrap(() => vi.browse(url.searchParams.get('path')))));
  api.post('/api/admin/import/preview', 'admin', async ({ req, res }) => {
    const b = await readBody(req);
    return json(res, 200, wrap(() => vi.preview(b.dir, b.recursive !== false)));
  });
  api.post('/api/admin/import/check-files', 'admin', async ({ req, res }) => {
    const b = await readBody(req);
    return json(res, 200, vi.checkFiles(b.files));
  });
  api.post('/api/admin/import/start', 'admin', async ({ req, res }) => {
    const b = await readBody(req);
    let cam;
    if (b.camId) {
      cam = byId(String(b.camId));
      if (!cam) throw new HttpError(404, 'Telecamera non trovata');
    } else {
      const name = typeof b.label === 'string' ? b.label.trim().slice(0, 40) : '';
      cam = { id: vi.IMPORT_CAM_ID, name: name || vi.IMPORT_CAM_NAME };
    }
    wrap(() => vi.start({ dir: b.dir, recursive: b.recursive !== false, cam, importClip: events.importClip, tz: vi.validZone(b.tz) }));
    console.log(`[importazione] avviata da "${b.dir}" per «${cam.name}»`);
    return json(res, 200, vi.status());
  });
  // Un video alla volta dal browser: il corpo è il file grezzo; nome e data del file stanno nelle intestazioni.
  api.post('/api/admin/import/upload', 'admin', async ({ req, res, url }) => {
    let name = '';
    try { name = decodeURIComponent(String(req.headers['x-file-name'] || '')); } catch { /* nome non valido */ }
    if (!vi.uploadName(name)) throw new HttpError(400, 'Nome o tipo di file non valido');
    const size = Number(req.headers['content-length']) || 0;
    if (!size || size > vi.MAX_UPLOAD) throw new HttpError(400, 'Video vuoto o troppo grande');
    const camId = url.searchParams.get('cam');
    let cam;
    if (camId) { cam = byId(camId); if (!cam) throw new HttpError(404, 'Telecamera non trovata'); } else cam = { id: vi.IMPORT_CAM_ID, name: vi.IMPORT_CAM_NAME };
    const modified = Number(req.headers['x-file-modified']) || 0;
    try { return json(res, 200, await vi.importUpload({ stream: req, name, size, modified, cam, importClip: events.importClip, tz: vi.validZone(String(req.headers['x-time-zone'] || '')) })); } catch (err) { throw new HttpError(/già in corso/.test(err.message) ? 409 : 400, err.message); }
  });
  api.get('/api/admin/import/status', 'admin', ({ res }) => json(res, 200, vi.status()));
  api.post('/api/admin/import/cancel', 'admin', ({ res }) => { vi.cancel(); return json(res, 200, vi.status()); });

  // Estrai video 24 ore: un solo MP4 con tutti i filmati del giorno scelto (vedi lib/day-export.js).
  api.post('/api/admin/day-export/start', 'admin', async ({ req, res }) => {
    const b = (await readBody(req)) || {};
    let camIds = null;
    if (b.camId) {
      if (b.camId !== vi.IMPORT_CAM_ID && !byId(String(b.camId))) throw new HttpError(404, 'Telecamera non trovata');
      camIds = [String(b.camId)];
    }
    try { return json(res, 200, dayExport.start({ from: Number(b.from), to: Number(b.to), camIds })); } catch (err) { throw new HttpError(/già in corso/.test(err.message) ? 409 : 400, err.message); }
  });
  api.get('/api/admin/day-export/status', 'admin', ({ res }) => json(res, 200, dayExport.status()));
  api.post('/api/admin/day-export/cancel', 'admin', ({ res }) => { dayExport.cancel(); return json(res, 200, dayExport.status()); });
  api.get('/api/admin/day-export/download', 'admin', ({ res }) => {
    const file = dayExport.outputFile();
    if (!file) throw new HttpError(404, 'Nessun video da scaricare');
    let size;
    try { size = fs.statSync(file).size; } catch { throw new HttpError(404, 'Nessun video da scaricare'); }
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': size, 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${path.basename(file)}"` });
    pipeline(fs.createReadStream(file), res, () => { /* client closed or file gone: pipeline destroys both */ });
  });
}

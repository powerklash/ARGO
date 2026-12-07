// Rotte dell'importazione di video da un disco esterno (solo amministratore). Vedi lib/video-import.js.
import * as vi from './video-import.js';
import * as events from './events.js';

export function register(api, { json, readBody, HttpError, byId }) {
  const wrap = (fn) => { try { return fn(); } catch (err) { throw new HttpError(400, err.message); } };

  api.get('/api/admin/import/places', 'admin', ({ res }) => json(res, 200, { places: vi.places() }));
  api.get('/api/admin/import/browse', 'admin', ({ res, url }) => json(res, 200, wrap(() => vi.browse(url.searchParams.get('path')))));
  api.post('/api/admin/import/preview', 'admin', async ({ req, res }) => {
    const b = await readBody(req);
    return json(res, 200, wrap(() => vi.preview(b.dir, b.recursive !== false)));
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
    wrap(() => vi.start({ dir: b.dir, recursive: b.recursive !== false, cam, importClip: events.importClip }));
    console.log(`[importazione] avviata da "${b.dir}" per «${cam.name}»`);
    return json(res, 200, vi.status());
  });
  api.get('/api/admin/import/status', 'admin', ({ res }) => json(res, 200, vi.status()));
  api.post('/api/admin/import/cancel', 'admin', ({ res }) => { vi.cancel(); return json(res, 200, vi.status()); });
}

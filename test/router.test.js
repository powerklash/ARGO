// Tabella delle rotte: corrispondenza dei percorsi e permessi obbligatori.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../lib/router.js';

test('ogni rotta deve dichiarare un permesso valido; quelli di telecamera vogliono :id', () => {
  const api = createRouter();
  assert.throws(() => api.get('/api/x', 'chiunque', () => {}), TypeError);
  assert.throws(() => api.get('/api/x', undefined, () => {}), TypeError);
  assert.throws(() => api.post('/api/cameras/:cam/wake', 'view', () => {}), TypeError);
  api.post('/api/cameras/:id/wake', 'view', () => {});
});

test('corrispondenza: metodo, ordine di registrazione, parametri, barre in più', () => {
  const api = createRouter();
  const h = (name) => () => name;
  api.put('/api/cameras/order', 'admin', h('order'));
  api.put('/api/cameras/:id', 'camAdmin', h('update'));
  api.get('/api/cameras/:id/ha/:i/power', 'control', h('power'));
  assert.equal(api.match('PUT', '/api/cameras/order').route.handler(), 'order');
  const hit = api.match('PUT', '/api/cameras/cam_1234abcd/');
  assert.equal(hit.route.handler(), 'update');
  assert.deepEqual(hit.params, { id: 'cam_1234abcd' });
  assert.deepEqual(api.match('GET', '/api//cameras/c/ha/2/power').params, { id: 'c', i: '2' });
  assert.equal(api.match('DELETE', '/api/cameras/order'), null); // metodo non previsto
  assert.equal(api.match('PUT', '/api/cameras/c/qualcosa'), null); // niente "ricaduta" sulla rotta più corta
  assert.equal(api.match('GET', '/api/cameras/c/ha/2/power/x'), null);
});

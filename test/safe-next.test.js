// Ritorno dopo l'accesso: mai verso un altro sito.
import test from 'node:test';
import assert from 'node:assert/strict';
import { safeNext } from '../public/safe-next.js';

const O = 'https://192.168.1.50:8780';

test('pagine del sito: si torna lì', () => {
  assert.equal(safeNext('/', O), '/');
  assert.equal(safeNext('/admin.html?x=1#y', O), '/admin.html?x=1#y');
  assert.equal(safeNext(`${O}/admin.html`, O), '/admin.html');
  assert.equal(safeNext(null, O), '/');
});

test('altri siti e trucchi: si torna alla pagina principale', () => {
  for (const bad of ['//esempio.com', '/\t/esempio.com', '/\n/esempio.com', '\\\\esempio.com', '/\\esempio.com', 'https://esempio.com/',
    'javascript:alert(1)', 'data:text/html,x', '/login.html', '/LOGIN.html?next=/', 'http://192.168.1.50:8780/']) {
    assert.equal(safeNext(bad, O), '/', JSON.stringify(bad));
  }
});

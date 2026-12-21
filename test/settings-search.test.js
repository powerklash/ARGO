import test from 'node:test';
import assert from 'node:assert/strict';
import { fold, words, matchesAll } from '../public/settings-search.js';

test('la ricerca ignora maiuscole e accenti', () => {
  assert.equal(fold('Réglages Ünder'), 'reglages under');
  assert.equal(matchesAll(words('RÉGLAGE'), fold('Réglages')), true);
});

test('servono tutte le parole, in qualunque ordine, senza doppioni', () => {
  assert.deepEqual(words('  Audio  audio  Microfono '), ['audio', 'microfono']);
  assert.equal(matchesAll(words('microfono audio'), fold('Audio: microfono')), true);
  assert.equal(matchesAll(words('audio rete'), fold('Audio: microfono')), false);
});

test('senza parole tutto corrisponde', () => {
  assert.equal(matchesAll(words('   '), 'qualsiasi cosa'), true);
});

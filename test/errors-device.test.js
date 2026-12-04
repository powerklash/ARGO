// Testi d'errore che arrivano dalle telecamere o dalla rete: tradotti nei casi frequenti, originale conservato.
import test from 'node:test';
import assert from 'node:assert/strict';
import { localize, ROWS } from '../lib/errors-i18n.js';

test('errori di rete e di accesso delle telecamere nelle 5 lingue', () => {
  const cases = [
    ['API Reolink non raggiungibile su 192.168.1.5: connect ECONNREFUSED 192.168.1.5:443', 'en', /connection refused/],
    ['API Reolink non raggiungibile su 192.168.1.5: connect ETIMEDOUT 192.168.1.5:443', 'de', /Timeout/],
    ['Accesso rifiutato dalla telecamera (login failed).', 'fr', /mot de passe refusé/],
    ['Accesso rifiutato dalla telecamera (login failed).', 'it', /utente o password non accettati/],
    ['Comando rifiutato (not found)', 'es', /no encontrados/],
    ['Il dispositivo o il servizio non risponde (getaddrinfo ENOTFOUND cam.lan)', 'en', /unknown name or address/],
  ];
  for (const [msg, lang, re] of cases) assert.match(localize(msg, lang), re, `${lang}: ${msg}`);
});

test('il testo originale della telecamera resta visibile', () => {
  assert.match(localize('Accesso rifiutato dalla telecamera (login failed).', 'en'), /«login failed»/);
});

test('un testo sconosciuto resta com\'è', () => {
  assert.equal(localize('Qualcosa di mai visto: boh', 'en'), 'Qualcosa di mai visto: boh');
});

test('i messaggi italiani di Argo non cambiano in italiano', () => {
  for (const row of ROWS) {
    const msg = row[0].replace(/\{\d\}/g, 'x');
    assert.equal(localize(msg, 'it'), msg, row[0]);
  }
});

test('ogni messaggio noto ha tutte e 5 le lingue', () => {
  for (const row of ROWS) assert.equal(row.length, 5, row[0]);
});

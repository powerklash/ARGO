import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const dict = read('i18n.js');

test('every text of the interface shell exists in all five languages', () => {
  const keys = new Set([...read('index.html').matchAll(/data-i18n(?:-title)?="([^"]+)"/g)].map((m) => m[1]));
  for (const m of read('shell.js').matchAll(/\bt\('([a-z]+\.[A-Za-z]+)'/g)) keys.add(m[1]);
  for (const m of read('shell.js').matchAll(/'((?:state|status|nav)\.[A-Za-z]+)'/g)) keys.add(m[1]);
  const own = [...keys].filter((k) => /^(nav|state|status)\./.test(k)); // texts added with the shell; the rest is covered by their own modules
  assert.ok(own.length > 15);
  for (const key of own) {
    const m = dict.match(new RegExp(`^\\s*'?${key.replace(/[.+]/g, '\\$&')}'?: (\\[.*\\]),$`, 'm'));
    assert.ok(m, `missing key ${key}`);
    const entry = JSON.parse(m[1].replace(/'((?:[^'\\]|\\.)*)'/g, (_, x) => JSON.stringify(x.replace(/\\'/g, "'"))));
    assert.equal(entry.length, 5, `${key} must have it, en, fr, de, es`);
    assert.ok(entry.every((x) => x.length), `${key} has an empty translation`);
  }
});

test('the shell keeps the ids the other modules rely on', () => {
  const html = read('index.html');
  for (const id of ['grid', 'layout', 'btn-events', 'btn-timeline', 'btn-settings', 'btn-full', 'btn-add', 'btn-stopall', 'btn-user', 'statusbar', 'nav-live', 'usage', 'update-spot', 'donate-spot', 'count']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
});

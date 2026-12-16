import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../public/donate.js', import.meta.url), 'utf8');

test('donate popup shows static QR images and no clickable links', () => {
  assert.doesNotMatch(src, /href:/);
  const imgs = [...src.matchAll(/'(qr\/[a-z]+\.svg)'/g)].map((m) => m[1]);
  assert.equal(imgs.length, 3);
  for (const img of imgs) {
    const svg = fs.readFileSync(new URL(`../public/${img}`, import.meta.url), 'utf8');
    assert.match(svg, /^<svg[\s>]/);
  }
});

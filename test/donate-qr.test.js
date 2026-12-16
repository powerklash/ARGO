import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../public/donate.js', import.meta.url), 'utf8');

test('donate popup shows static QR images and the link, which is plain text on the host screen', () => {
  assert.match(src, /href: `https:\/\/\$\{url\}`/);
  assert.match(src, /host-info/);
  const imgs = [...src.matchAll(/'(qr\/[a-z]+\.svg)'/g)].map((m) => m[1]);
  assert.equal(imgs.length, 3);
  for (const img of imgs) {
    const svg = fs.readFileSync(new URL(`../public/${img}`, import.meta.url), 'utf8');
    assert.match(svg, /^<svg[\s>]/);
  }
});

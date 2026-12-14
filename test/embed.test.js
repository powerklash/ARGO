import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toOrigin, parseOrigins, frameAncestors } from '../lib/embed.js';
import { sessionCookie, clearCookie, deviceCookie } from '../lib/auth.js';

describe('embedding addresses', () => {
  it('normalises addresses to origins', () => {
    assert.equal(toOrigin('http://homeassistant.local:8123/lovelace/0'), 'http://homeassistant.local:8123');
    assert.equal(toOrigin('HTTPS://Ha.example.test'), 'https://ha.example.test');
    assert.equal(toOrigin('192.0.2.10:8123'), 'http://192.0.2.10:8123');
  });
  it('rejects anything that is not a plain http(s) address', () => {
    for (const bad of ['', 'javascript:alert(1)', 'ftp://x.test', 'http://*.example.test', 'http://a.test; script-src *', "http://a.test 'unsafe-inline'", 'http://user:pw@a.test', '*', 'http://']) {
      assert.equal(toOrigin(bad), null, bad);
    }
  });
  it('parses lists, drops duplicates, reports invalid entries', () => {
    const r = parseOrigins('http://ha.test:8123\nhttp://ha.test:8123/x, https://b.test\n*');
    assert.deepEqual(r.origins, ['http://ha.test:8123', 'https://b.test']);
    // without a scheme both http and https are allowed
    assert.deepEqual(parseOrigins('ha.test:8123').origins, ['http://ha.test:8123', 'https://ha.test:8123']);
    assert.deepEqual(r.bad, ['*']);
  });
  it('builds frame-ancestors', () => {
    assert.equal(frameAncestors([]), "'none'");
    assert.equal(frameAncestors(['http://ha.test:8123']), "'self' http://ha.test:8123");
  });
});

describe('session cookie in a frame', () => {
  it('stays Strict unless embedding is enabled over HTTPS', () => {
    assert.match(sessionCookie('t', true), /SameSite=Strict/);
    assert.match(sessionCookie('t', false, true), /SameSite=Strict/); // SameSite=None requires Secure
    assert.match(sessionCookie('t', true, true), /SameSite=None.*Secure/);
    assert.match(deviceCookie('t', true, true), /SameSite=None.*Secure/);
    assert.match(clearCookie(true, true), /SameSite=None/);
  });
});

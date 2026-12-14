// The control centre's signed calls (sign.mjs): a token for a ready
// server's first set-up (bw-boot.v1.) or for HQ's sign-up desk
// (bw-ops.v1.) is exactly the one server/test/platform-token-vector.json
// holds, byte for byte. The vector is read as a file: nothing of the
// server's code is imported here. The token names only an https audience,
// and each one is new.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { baseEnv, SIGNING } from './helpers.mjs';
import { verifyPlatform, keysOf } from './verify-platform.mjs';

baseEnv();
const V = JSON.parse(readFileSync(new URL('../../../server/test/platform-token-vector.json', import.meta.url), 'utf8'));
const { signPlatformToken, PREFIXES, LIFE_S, bodyHash } = await import('../sign.mjs');

const nonceOf = (c) => Buffer.from(c.nonceHex, 'hex').toString('base64url');
const fromCase = (c, more = {}) => ({
  prefix: c.prefix, aud: c.aud, method: c.method, path: c.path, query: c.query, body: c.body, nowMs: c.nowMs, signingKey: V.signingKey, nonce: nonceOf(c), ...more,
});

test('the vector, byte for byte: a ready server’s set-up, HQ’s desk, and a GET with a query', () => {
  assert.deepEqual(PREFIXES, ['bw-boot.v1.', 'bw-ops.v1.']);
  assert.deepEqual([...new Set(V.cases.map((c) => c.prefix))].sort(), [...PREFIXES].sort(), 'the vector has both prefixes');
  assert.ok(V.cases.some((c) => c.method === 'GET' && c.query && c.body === ''), 'and a GET with a query');
  for (const c of V.cases) {
    const token = signPlatformToken(fromCase(c));
    assert.equal(token, c.token, c.name);
    const P = token.slice(c.prefix.length, token.lastIndexOf('.'));
    assert.equal(Buffer.from(P, 'base64url').toString('utf8'), c.payloadJson, `${c.name}: the payload, compact, its keys in their one order`);
    assert.equal(JSON.parse(c.payloadJson).b, bodyHash(c.body), `${c.name}: b is the body's hash`);
  }
  // The tests' signing key is the vector's: the same key signs the same bytes.
  assert.equal(SIGNING, V.signingKey);
  const c = V.cases[0];
  assert.equal(signPlatformToken({ ...fromCase(c), signingKey: undefined }), c.token, 'PLATFORM_SIGNING_KEY by default');
});

test('each token checks out against base.win’s public key, lasts 60 seconds and has a nonce of its own', () => {
  const keys = keysOf(V.publicKey);
  const c = V.cases[1];
  const nowMs = Date.now();
  const seen = new Set();
  for (let i = 0; i < 5; i++) {
    const token = signPlatformToken({ prefix: c.prefix, aud: c.aud, method: c.method, path: c.path, body: c.body, nowMs });
    const r = verifyPlatform(token, { prefix: c.prefix, keys, aud: c.aud, method: 'POST', path: c.path, query: '', body: c.body, nowMs });
    assert.equal(r.ok, true, r.why);
    assert.equal(r.payload.exp - r.payload.iat, LIFE_S);
    assert.equal(LIFE_S, 60);
    assert.equal(r.payload.kid, V.kid);
    assert.match(r.payload.nonce, /^[A-Za-z0-9_-]{22}$/);
    seen.add(r.payload.nonce);
  }
  assert.equal(seen.size, 5, 'a new nonce every time');
  // Bound to the request: another body, path or audience doesn't check out.
  const token = signPlatformToken({ prefix: c.prefix, aud: c.aud, method: 'POST', path: c.path, body: c.body, nowMs });
  const base = { prefix: c.prefix, keys, aud: c.aud, method: 'POST', path: c.path, query: '', body: c.body, nowMs };
  assert.equal(verifyPlatform(token, { ...base, body: `${c.body} ` }).why, 'body');
  assert.equal(verifyPlatform(token, { ...base, path: '/start/api/ops/paid' }).why, 'path');
  assert.equal(verifyPlatform(token, { ...base, aud: 'https://base-win-example.onrender.com' }).why, 'aud');
  assert.equal(verifyPlatform(token, { ...base, prefix: 'bw-boot.v1.' }).why, 'shape');
  assert.equal(verifyPlatform(token, { ...base, nowMs: nowMs + 200_000 }).why, 'time');
});

test('it names only an https origin as the audience (http://127.0.0.1 only in tests), and needs a key', () => {
  const c = V.cases[0];
  for (const aud of ['http://base-win-example.onrender.com', 'https://base-win-example.onrender.com/', 'https://base-win-example.onrender.com/api',
    'http://127.0.0.1:5601', 'http://localhost:5601', 'javascript:alert(1)', 'ftp://base-win-example.onrender.com', '', null, undefined]) {
    assert.throws(() => signPlatformToken(fromCase(c, { aud })), /audience/, String(aud));
  }
  process.env.OPS_ALLOW_LOCAL = '1';
  try {
    assert.ok(signPlatformToken(fromCase(c, { aud: 'http://127.0.0.1:5601' })).startsWith('bw-boot.v1.'));
    assert.throws(() => signPlatformToken(fromCase(c, { aud: 'http://localhost:5601' })), /audience/);
  } finally {
    delete process.env.OPS_ALLOW_LOCAL;
  }
  // Only the two prefixes, and only a request this side makes.
  for (const prefix of ['bw-entry.v1.', 'bw-boot.v2.', '', 'bw-ops.v1']) assert.throws(() => signPlatformToken(fromCase(c, { prefix })), /prefix/, prefix);
  for (const method of ['post', 'PUT', 'DELETE', '']) assert.throws(() => signPlatformToken(fromCase(c, { method })), /method/, method);
  for (const path of ['', 'api/ops/bootstrap', '/api/ops/bootstrap?x=1', '/a#b', '//other.example.org/x']) assert.throws(() => signPlatformToken(fromCase(c, { path })), /path/, path);
  assert.throws(() => signPlatformToken(fromCase(c, { query: '?limit=5' })), /query/);
  for (const nonce of ['short', 'A'.repeat(23), 'AAECAwQFBgcICQoLDA0OD+']) assert.throws(() => signPlatformToken(fromCase(c, { nonce })), /nonce/, nonce);
  for (const signingKey of ['', 'too-short', ',test-only-platform-signing-key-0123456789abcdef']) {
    assert.throws(() => signPlatformToken(fromCase(c, { signingKey })), /PLATFORM_SIGNING_KEY/, signingKey);
  }
  // While keys change ("old,new"), the first one signs.
  assert.equal(signPlatformToken(fromCase(c, { signingKey: `${V.signingKey},another-signing-key-0123456789abcdefghij` })), c.token);
});

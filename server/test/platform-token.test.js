// Signed calls from base.win's control centre (lib/platformtoken.js): the
// vector the control centre's signer must make byte for byte, each single
// change refused with its own why, a token used once (platform_nonces), and
// the test signer kept to the tests.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, sign, verify } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { freshDb } from './helpers.js';
import { parseKeys } from '../lib/entry.js';
import {
  BOOT_PREFIX, OPS_PREFIX, PREFIXES, TOKEN_HEADER, LIFE_S, bodyHash, verifyPlatformToken, useNonce, _sweepNoncesNextForTest,
} from '../lib/platformtoken.js';
import { vectorFrom, signPayload, signRequest, payloadFor, publicKeyOf, kidOfKey, bodyHashOf } from './platform-token-sign.js';
import { privateKeyOf, publicKeyOf as controlCentreKeyOf } from '../../apps/platform/keys.mjs';

const VECTOR = new URL('./platform-token-vector.json', import.meta.url);
const V = JSON.parse(readFileSync(VECTOR, 'utf8'));
const E = JSON.parse(readFileSync(new URL('./entry-vector.json', import.meta.url), 'utf8'));
const KEY = V.signingKey;
const OTHER = 'test-only-OTHER-signing-key-fedcba9876543210';
const keys = parseKeys(V.publicKey);
const caseOf = (name) => V.cases.find((c) => c.name === name);
const BOOT = caseOf('boot');
const OPS = caseOf('ops');
const OPS_GET = caseOf('ops-get');
// The request a case was signed for, as verifyPlatformToken takes it.
const requestOf = (c, over = {}) => ({ prefix: c.prefix, keys, aud: c.aud, method: c.method, path: c.path, query: c.query, body: c.body, nowMs: c.nowMs, ...over });
const payloadOf = (c) => JSON.parse(c.payloadJson);
const partsOf = (token) => {
  const at = token.lastIndexOf('.');
  const prefix = PREFIXES.find((p) => token.startsWith(p));
  return { prefix, P: token.slice(prefix.length, at), S: token.slice(at + 1) };
};
const why = (token, c, over) => verifyPlatformToken(token, requestOf(c, over)).why;

const ENV = ['BASE_PLATFORM_PUBKEY', 'BASE_OWN_URL', 'RENDER_EXTERNAL_URL'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let db;

before(async () => {
  db = await freshDb();
  // Nonces a run before this one kept over the same database (test:pg --twice).
  await db.query('delete from platform_nonces');
  for (const k of ENV) delete process.env[k];
});
after(() => {
  for (const k of ENV) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
});

test('the vector: made again from its inputs alone, byte for byte the same file', () => {
  const inputs = V.cases.map(({ name, prefix, aud, method, path, query, body, nowMs, nonceHex }) => ({ name, prefix, aud, method, path, query, body, nowMs, nonceHex }));
  assert.equal(`${JSON.stringify(vectorFrom({ signingKey: KEY, cases: inputs }), null, 2)}\n`, readFileSync(VECTOR, 'utf8'));
  // Both prefixes, a POST with a body and a GET with a query.
  assert.deepEqual(V.cases.map((c) => [c.prefix, c.method]), [[BOOT_PREFIX, 'POST'], [OPS_PREFIX, 'POST'], [OPS_PREFIX, 'GET']]);
});

test('the vector says the format, whoever signs: each field from its inputs, and the control centre\'s own key signs the same bytes', () => {
  // The same signing key as base.win support's entry (entry-vector.json): one key, one kid.
  assert.deepEqual([V.seedHex, V.publicKey, V.kid], [E.seedHex, E.publicKey, E.kid]);
  assert.deepEqual(controlCentreKeyOf(KEY), { publicKey: V.publicKey, kid: V.kid });
  assert.equal(V.kid, createHash('sha256').update(Buffer.from(V.publicKey, 'base64url')).digest('hex').slice(0, 8));
  for (const c of V.cases) {
    const p = payloadOf(c);
    assert.deepEqual(Object.keys(p), ['v', 'kid', 'aud', 'iat', 'exp', 'nonce', 'm', 'p', 'q', 'b'], c.name);
    assert.equal(p.v, 1);
    assert.equal(p.kid, V.kid);
    assert.equal(p.aud, c.aud);
    assert.equal(p.iat, Math.floor(c.nowMs / 1000));
    assert.equal(p.exp, p.iat + LIFE_S);
    assert.equal(p.nonce, Buffer.from(c.nonceHex, 'hex').toString('base64url'));
    assert.match(p.nonce, /^[A-Za-z0-9_-]{22}$/);
    assert.deepEqual([p.m, p.p, p.q], [c.method, c.path, c.query]);
    assert.equal(p.b, createHash('sha256').update(Buffer.from(c.body, 'utf8')).digest('base64url'), `${c.name}: SHA-256 of the body's UTF-8 bytes`);
    // token = prefix + base64url(compact JSON) + "." + Ed25519 over prefix + P.
    const { prefix, P, S } = partsOf(c.token);
    assert.equal(prefix, c.prefix);
    assert.equal(Buffer.from(P, 'base64url').toString('utf8'), c.payloadJson);
    assert.equal(P, Buffer.from(c.payloadJson, 'utf8').toString('base64url'));
    assert.equal(sign(null, Buffer.from(prefix + P, 'ascii'), privateKeyOf(KEY)).toString('base64url'), S, `${c.name}: apps/platform/keys.mjs signs the same`);
    assert.ok(verify(null, Buffer.from(prefix + P, 'ascii'), createPublicKey(privateKeyOf(KEY)), Buffer.from(S, 'base64url')));
  }
  // A GET's b is the empty body's.
  assert.equal(payloadOf(OPS_GET).b, '47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU');
  assert.equal(bodyHash(''), payloadOf(OPS_GET).b);
  assert.equal(TOKEN_HEADER, 'X-Base-Token');
});

test('every vector token verifies, for the request it was signed for', () => {
  for (const c of V.cases) {
    const r = verifyPlatformToken(c.token, requestOf(c));
    assert.equal(r.ok, true, `${c.name}: ${r.why}`);
    assert.deepEqual(r.payload, payloadOf(c));
  }
  // The body as bytes, however they come.
  const bytes = Buffer.from(BOOT.body, 'utf8');
  for (const body of [bytes, new Uint8Array(bytes), bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)]) {
    assert.equal(verifyPlatformToken(BOOT.token, requestOf(BOOT, { body })).ok, true);
  }
  // A GET with no body at all.
  for (const body of [undefined, null, '']) assert.equal(verifyPlatformToken(OPS_GET.token, requestOf(OPS_GET, { body })).ok, true, String(body));
  // The method in any letter case.
  assert.equal(verifyPlatformToken(BOOT.token, requestOf(BOOT, { method: 'post' })).ok, true);
  // Signed now by the test signer: the server's check agrees with it.
  const now = Date.now();
  const { token } = signRequest({ signingKey: KEY, prefix: BOOT_PREFIX, aud: BOOT.aud, path: BOOT.path, body: BOOT.body, nowMs: now });
  assert.equal(verifyPlatformToken(token, requestOf(BOOT, { nowMs: now })).ok, true);
});

test('each value in the payload changed after signing: refused (the signature, or before it the shape or the kid)', () => {
  const p = payloadOf(BOOT);
  const { S } = partsOf(BOOT.token);
  const changed = {
    v: 2, kid: 'ffffffff', aud: 'https://base-win-other.onrender.com', iat: p.iat + 1, exp: p.exp - 1,
    nonce: 'ZZECAwQFBgcICQoLDA0ODw', m: 'PUT', p: '/api/ops/bootstrap/x', q: 'a=1', b: bodyHashOf('{}'),
  };
  assert.deepEqual(Object.keys(changed), Object.keys(p));
  for (const [k, value] of Object.entries(changed)) {
    const P = Buffer.from(JSON.stringify({ ...p, [k]: value }), 'utf8').toString('base64url');
    const expected = k === 'v' ? 'payload' : k === 'kid' ? 'kid' : 'sig';
    assert.equal(why(`${BOOT_PREFIX}${P}.${S}`, BOOT), expected, k);
  }
  // One character of the signature.
  const t = BOOT.token;
  const flip = (ch) => (ch === 'A' ? 'B' : 'A');
  assert.equal(why(`${t.slice(0, -2)}${flip(t.at(-2))}${t.at(-1)}`, BOOT), 'sig');
});

test('each single change, signed again: refused with its own why', () => {
  const p = payloadOf(BOOT);
  const resigned = (payload, prefix = BOOT_PREFIX, key = KEY) => signPayload(key, prefix, payload);
  const reorder = (o, order) => Object.fromEntries(order.map((k) => [k, o[k]]));
  const cases = [
    // The shape of the payload.
    ['v is not 1', resigned({ ...p, v: 2 }), 'payload'],
    ['v as text', resigned({ ...p, v: '1' }), 'payload'],
    ['two keys swapped', resigned(reorder(p, ['kid', 'v', 'aud', 'iat', 'exp', 'nonce', 'm', 'p', 'q', 'b'])), 'payload'],
    ['q and b swapped', resigned(reorder(p, ['v', 'kid', 'aud', 'iat', 'exp', 'nonce', 'm', 'p', 'b', 'q'])), 'payload'],
    ['an extra key', resigned({ ...p, x: 1 }), 'payload'],
    ['a key left out', resigned(Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'q'))), 'payload'],
    ['an array', resigned([p]), 'payload'],
    // Who signed it.
    ['a kid this server does not hold', resigned({ ...p, kid: kidOfKey(OTHER) }, BOOT_PREFIX, OTHER), 'kid'],
    ['another key, under this kid', resigned(p, BOOT_PREFIX, OTHER), 'sig'],
    // What it is for.
    ['another server', resigned({ ...p, aud: 'https://base-win-other.onrender.com' }), 'aud'],
    ['another method', resigned({ ...p, m: 'PUT' }), 'method'],
    ['the method in small letters', resigned({ ...p, m: 'post' }), 'method'],
    ['another path', resigned({ ...p, p: '/api/ops/bootstrap/' }), 'path'],
    ['a query', resigned({ ...p, q: 'v=2' }), 'query'],
    ['another body', resigned({ ...p, b: bodyHashOf(`${BOOT.body} `) }), 'body'],
    // When.
    ['a life of 121 seconds', resigned({ ...p, exp: p.iat + 121 }), 'time'],
    ['no life at all', resigned({ ...p, exp: p.iat }), 'time'],
    ['ends before it starts', resigned({ ...p, exp: p.iat - 60 }), 'time'],
    ['a time that is not whole seconds', resigned({ ...p, iat: p.iat + 0.5 }), 'time'],
    ['a time as text', resigned({ ...p, iat: String(p.iat) }), 'time'],
    // The nonce.
    ['a nonce one short', resigned({ ...p, nonce: p.nonce.slice(1) }), 'nonce'],
    ['a nonce one long', resigned({ ...p, nonce: `${p.nonce}A` }), 'nonce'],
    ['a nonce with a + in it', resigned({ ...p, nonce: `+${p.nonce.slice(1)}` }), 'nonce'],
    ['a nonce as a number', resigned({ ...p, nonce: 1234567890 }), 'nonce'],
  ];
  for (const [what, token, expected] of cases) assert.equal(why(token, BOOT), expected, what);
  // The payload's text itself, signed as it is: compact JSON with each key
  // once, or refused (a key said twice keeps its first place but its last value).
  const signedText = (text) => {
    const P = Buffer.from(text, 'utf8').toString('base64url');
    return `${BOOT_PREFIX}${P}.${sign(null, Buffer.from(BOOT_PREFIX + P, 'ascii'), privateKeyOf(KEY)).toString('base64url')}`;
  };
  assert.equal(verifyPlatformToken(signedText(BOOT.payloadJson), requestOf(BOOT)).ok, true, 'the vector\'s own text');
  for (const [what, text] of [
    ['a key said twice, the second time last', BOOT.payloadJson.replace(/}$/, ',"q":""}')],
    ['the audience said twice', BOOT.payloadJson.replace(/}$/, `,"aud":${JSON.stringify(BOOT.aud)}}`)],
    ['laid out with spaces', JSON.stringify(p, null, 1)],
    ['a space after a colon', BOOT.payloadJson.replace('"v":1', '"v": 1')],
    ['a slash written as \\/', BOOT.payloadJson.replace('"/api/ops/bootstrap"', '"\\/api\\/ops\\/bootstrap"')],
  ]) assert.equal(why(signedText(text), BOOT), 'payload', what);
  // A life of 120 seconds is the most taken.
  assert.equal(verifyPlatformToken(resigned({ ...p, exp: p.iat + 120 }), requestOf(BOOT)).ok, true);
});

test('the request is not the one signed: refused with its own why', () => {
  assert.equal(why(BOOT.token, BOOT, { aud: 'https://base-win-other.onrender.com' }), 'aud');
  assert.equal(why(BOOT.token, BOOT, { aud: 'https://base-win-example.onrender.com/' }), 'aud', 'an origin has no path');
  for (const aud of [null, '']) assert.equal(why(BOOT.token, BOOT, { aud }), 'aud', `no own address (${aud})`);
  assert.equal(why(BOOT.token, BOOT, { method: 'GET' }), 'method');
  assert.equal(why(BOOT.token, BOOT, { method: undefined }), 'method');
  assert.equal(why(BOOT.token, BOOT, { path: '/api/ops/bootstrap/' }), 'path');
  assert.equal(why(BOOT.token, BOOT, { path: '/API/ops/bootstrap' }), 'path');
  assert.equal(why(BOOT.token, BOOT, { path: '/api/ops/bootstrap?x=1' }), 'path', 'the path never carries the query');
  assert.equal(why(BOOT.token, BOOT, { query: 'x=1' }), 'query');
  // The query exactly as it came: not decoded, not put in order.
  assert.equal(why(OPS_GET.token, OPS_GET, { query: 'limit=5&from=café' }), 'query');
  assert.equal(why(OPS_GET.token, OPS_GET, { query: 'from=caf%C3%A9&limit=5' }), 'query');
  assert.equal(why(OPS_GET.token, OPS_GET, { query: '' }), 'query');
  assert.equal(why(OPS_GET.token, OPS_GET, { query: `?${OPS_GET.query}` }), 'query');
  // One byte of the body, anywhere in it.
  const bytes = Buffer.from(BOOT.body, 'utf8');
  for (const at of [0, bytes.indexOf(0xe2), bytes.length - 1]) {
    const one = Buffer.from(bytes);
    one[at] ^= 0x01;
    assert.equal(why(BOOT.token, BOOT, { body: one }), 'body', `byte ${at}`);
  }
  assert.equal(why(BOOT.token, BOOT, { body: `${BOOT.body}\n` }), 'body');
  assert.equal(why(BOOT.token, BOOT, { body: JSON.stringify(JSON.parse(BOOT.body), null, 1) }), 'body', 'the same JSON, laid out again');
  assert.equal(why(OPS_GET.token, OPS_GET, { body: '{}' }), 'body');
  // The time: 30 seconds either way for clocks that differ, never more.
  const p = payloadOf(BOOT);
  assert.equal(verifyPlatformToken(BOOT.token, requestOf(BOOT, { nowMs: (p.exp + 30) * 1000 })).ok, true);
  assert.equal(why(BOOT.token, BOOT, { nowMs: (p.exp + 31) * 1000 }), 'time', 'run out');
  assert.equal(verifyPlatformToken(BOOT.token, requestOf(BOOT, { nowMs: (p.iat - 30) * 1000 })).ok, true);
  assert.equal(why(BOOT.token, BOOT, { nowMs: (p.iat - 31) * 1000 }), 'time', 'not yet');
  assert.equal(why(BOOT.token, BOOT, { nowMs: Date.now() }), 'time', 'the vector is long past');
  // The keys this server holds.
  assert.equal(why(BOOT.token, BOOT, { keys: [] }), 'kid');
  assert.equal(why(BOOT.token, BOOT, { keys: parseKeys(publicKeyOf(OTHER)) }), 'kid');
  assert.equal(verifyPlatformToken(BOOT.token, requestOf(BOOT, { keys: parseKeys(`${publicKeyOf(OTHER)},${V.publicKey}`) })).ok, true, 'two keys while the control centre changes its key');
  assert.equal(why(BOOT.token, BOOT, { keys: [{ kid: V.kid, key: parseKeys(publicKeyOf(OTHER))[0].key }] }), 'sig');
});

test('the prefix: each token is for one use, and the prefix is under the signature', () => {
  // Checked as the other kind.
  assert.equal(why(BOOT.token, BOOT, { prefix: OPS_PREFIX }), 'prefix');
  assert.equal(why(OPS.token, OPS, { prefix: BOOT_PREFIX }), 'prefix');
  // The prefix swapped on the same payload and signature.
  const swapped = OPS_PREFIX + BOOT.token.slice(BOOT_PREFIX.length);
  assert.equal(why(swapped, BOOT, { prefix: OPS_PREFIX }), 'sig');
  const back = BOOT_PREFIX + OPS.token.slice(OPS_PREFIX.length);
  assert.equal(why(back, OPS, { prefix: BOOT_PREFIX }), 'sig');
  // base.win support's entry token is not one of these.
  assert.equal(why(E.cases[0].token, BOOT), 'prefix');
  assert.equal(why(E.cases[0].token, BOOT, { prefix: 'bw-entry.v1.' }), 'prefix');
  // No prefix asked for.
  assert.equal(why(BOOT.token, BOOT, { prefix: undefined }), 'prefix');
});

test('anything else is refused without a throw', () => {
  const junk = [
    undefined, null, 42, {}, [], '', 'bw-boot.v1.', 'bw-boot.v1..', `bw-boot.v1.${'A'.repeat(10)}`,
    `bw-boot.v1.!!!.${'A'.repeat(86)}`, `bw-boot.v1.AAAA.${'A'.repeat(85)}`, `bw-boot.v1.AAAA.${'A'.repeat(87)}`,
    `${BOOT.token}.x`, ` ${BOOT.token}`, `${BOOT.token} `, BOOT.token.replace('.', '..'), `bw-boot.v1.${'A'.repeat(5000)}.${'A'.repeat(86)}`,
  ];
  for (const token of junk) {
    const r = verifyPlatformToken(token, requestOf(BOOT));
    assert.equal(r.ok, false, String(token).slice(0, 40));
    assert.ok(['shape', 'prefix'].includes(r.why), `${String(token).slice(0, 40)}: ${r.why}`);
  }
  // P that is not JSON, or JSON that is not an object of the payload's keys.
  for (const text of ['nope', 'null', '1', '"text"', '{"v":1}']) {
    const token = `${BOOT_PREFIX}${Buffer.from(text).toString('base64url')}.${'A'.repeat(86)}`;
    assert.equal(why(token, BOOT), 'payload', text);
  }
  assert.equal(verifyPlatformToken(BOOT.token).ok, false, 'no request at all');
});

test('the keys and the audience default to this server\'s own: BASE_PLATFORM_PUBKEY and its own address', () => {
  const { prefix, method, path, query, body, nowMs } = BOOT;
  const bare = { prefix, method, path, query, body, nowMs };
  assert.equal(verifyPlatformToken(BOOT.token, bare).why, 'kid', 'no key held');
  process.env.BASE_PLATFORM_PUBKEY = V.publicKey;
  assert.equal(verifyPlatformToken(BOOT.token, bare).why, 'aud', 'no own address');
  process.env.RENDER_EXTERNAL_URL = 'https://base-win-example.onrender.com';
  assert.equal(verifyPlatformToken(BOOT.token, bare).ok, true);
  process.env.BASE_OWN_URL = 'https://base-win-other.onrender.com';
  assert.equal(verifyPlatformToken(BOOT.token, bare).why, 'aud', 'BASE_OWN_URL first');
});

test('a token works once: its nonce is kept, and the same one again is refused', async () => {
  const p = payloadOf(BOOT);
  assert.equal(await useNonce(db, p, 'boot'), true);
  assert.equal(await useNonce(db, p, 'boot'), false);
  assert.equal(await useNonce(db, { ...p }, 'ops'), false, 'once, whatever it was for');
  const ops = payloadOf(OPS);
  assert.equal(await useNonce(db, ops, 'ops'), true);
  assert.equal(await useNonce(db, ops, 'ops'), false);
  const rows = (await db.query('select nonce, kind, extract(epoch from exp)::bigint as exp from platform_nonces order by kind')).rows;
  assert.deepEqual(rows.map((r) => [r.nonce, r.kind, Number(r.exp)]), [[p.nonce, 'boot', p.exp], [ops.nonce, 'ops', ops.exp]]);
  // Two at once: one of them.
  const fresh = payloadFor({ signingKey: KEY, aud: BOOT.aud, path: BOOT.path, body: BOOT.body });
  const both = await Promise.all([useNonce(db, fresh, 'boot'), useNonce(db, fresh, 'boot')]);
  assert.deepEqual(both.sort(), [false, true]);
});

test('nonces a day past their end are cleared, at most once an hour', async () => {
  const at = (sql) => db.query(`insert into platform_nonces (nonce, kind, exp) values ($1, 'boot', ${sql})`, [`old-${Math.random().toString(36).slice(2, 12)}`]);
  const count = async () => (await db.query("select count(*)::int as n from platform_nonces where nonce like 'old-%'")).rows[0].n;
  const next = () => payloadFor({ signingKey: KEY, aud: BOOT.aud, path: BOOT.path, body: BOOT.body });
  await at("now() - interval '2 days'");
  await at("now() - interval '23 hours'");
  _sweepNoncesNextForTest();
  assert.equal(await useNonce(db, next(), 'boot'), true);
  assert.equal(await count(), 1, 'the one a day past its end is gone; the one less than a day past is kept');
  await at("now() - interval '3 days'");
  assert.equal(await useNonce(db, next(), 'boot'), true);
  assert.equal(await count(), 2, 'not again within the hour');
  _sweepNoncesNextForTest();
  assert.equal(await useNonce(db, next(), 'boot'), true);
  assert.equal(await count(), 1);
});

test('structural: the test signer only in tests; the token module and the route never log', () => {
  const root = new URL('../..', import.meta.url).pathname;
  const files = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      if (['node_modules', 'dist', '.git', '.claude'].includes(f)) continue;
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(m?js|jsx)$/.test(f)) files.push(p);
    }
  };
  for (const d of ['server', 'shared', 'apps', join('web', 'src')]) walk(join(root, d));
  for (const f of readdirSync(root)) if (/\.mjs$/.test(f)) files.push(join(root, f));
  const users = files.filter((f) => /platform-token-sign/.test(readFileSync(f, 'utf8')) && !f.endsWith('platform-token-sign.js'));
  assert.ok(users.length > 0);
  for (const f of users) assert.ok(f.slice(root.length).startsWith('server/test/'), `platform-token-sign.js imported by ${f.slice(root.length)}`);
  for (const f of ['server/lib/platformtoken.js', 'server/routes/bootstrap.js', 'server/lib/adopted.js']) {
    assert.doesNotMatch(readFileSync(join(root, f), 'utf8'), /console\.(log|error|warn|info)/, f);
  }
});

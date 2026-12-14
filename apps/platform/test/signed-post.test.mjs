// The sign-up runner's calls out (signed-post.mjs), against a listener on
// 127.0.0.1 (OPS_ALLOW_LOCAL=1, tests only): each carries its own token in
// X-Base-Token, bound to that request, and no other credential; it goes
// only to https or (in tests) 127.0.0.1, never to a private address; a
// redirect, an answer over 64 KB, an answer that isn't JSON or one that
// takes too long is a failure said in a word; and the token is in no answer.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { baseEnv } from './helpers.mjs';
import { verifyPlatform, keysOf } from './verify-platform.mjs';

baseEnv();
process.env.OPS_ALLOW_LOCAL = '1';
const V = JSON.parse(readFileSync(new URL('../../../server/test/platform-token-vector.json', import.meta.url), 'utf8'));
const { signedCall, MAX_ANSWER, TIMEOUT_MS } = await import('../signed-post.mjs');

const seen = [];
const answers = new Map();
const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (d) => chunks.push(d));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    const a = answers.get(req.url.split('?')[0]);
    if (!a) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"error":"nothing here"}'); }
    return a(req, res, body);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
after(() => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }));
const json = (status, body, more = {}) => (req, res) => { res.writeHead(status, { 'content-type': 'application/json', ...more }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
const keys = keysOf(V.publicKey);

test('a signed POST: its own token for this request in X-Base-Token, JSON, the control centre’s name, and nothing else', async () => {
  seen.length = 0;
  answers.set('/start/api/ops/state', json(200, { ok: true, desk: { stripe: 'test' } }));
  const body = { mode: 'off', capacity: 0, breaker: false, preview_hash: null, taken: ['riverton'], approve: [], refuse: [] };
  const r = await signedCall(`${ORIGIN}/start/api/ops/state`, { prefix: 'bw-ops.v1.', body });
  assert.deepEqual(r, { ok: true, status: 200, json: { ok: true, desk: { stripe: 'test' } }, problem: null });
  assert.equal(seen.length, 1);
  const got = seen[0];
  assert.deepEqual([got.method, got.url, got.body], ['POST', '/start/api/ops/state', JSON.stringify(body)]);
  assert.equal(got.headers['content-type'], 'application/json');
  assert.equal(got.headers['user-agent'], 'base.win-control-centre');
  assert.equal(got.headers.authorization, undefined, 'no other credential');
  assert.equal(got.headers.cookie, undefined);
  const check = verifyPlatform(got.headers['x-base-token'], { prefix: 'bw-ops.v1.', keys, aud: ORIGIN, method: 'POST', path: '/start/api/ops/state', query: '', body: got.body });
  assert.equal(check.ok, true, check.why);
  assert.ok(!JSON.stringify(r).includes(got.headers['x-base-token'].slice(-20)), 'the token is in no answer');
  // A ready server's set-up is signed with its own prefix, for its own address.
  answers.set('/api/ops/bootstrap', json(200, { ok: true }));
  await signedCall(`${ORIGIN}/api/ops/bootstrap`, { prefix: 'bw-boot.v1.', body: { v: 2 } });
  const boot = seen.at(-1);
  assert.equal(verifyPlatform(boot.headers['x-base-token'], { prefix: 'bw-boot.v1.', keys, aud: ORIGIN, method: 'POST', path: '/api/ops/bootstrap', body: '{"v":2}' }).ok, true);
  assert.equal(verifyPlatform(boot.headers['x-base-token'], { prefix: 'bw-ops.v1.', keys, aud: ORIGIN, method: 'POST', path: '/api/ops/bootstrap', body: '{"v":2}' }).ok, false, 'never good for the other kind of call');
  assert.notEqual(boot.headers['x-base-token'], got.headers['x-base-token']);
});

test('an answer that isn’t 2xx is kept, with its JSON: a 409 says why', async () => {
  answers.set('/api/ops/bootstrap', json(409, { error: 'this server already has its campaign' }));
  assert.deepEqual(await signedCall(`${ORIGIN}/api/ops/bootstrap`, { prefix: 'bw-boot.v1.', body: { v: 2 } }),
    { ok: false, status: 409, json: { error: 'this server already has its campaign' }, problem: 'http-409' });
  answers.set('/api/ops/bootstrap', json(401, { error: 'not signed by base.win' }));
  assert.equal((await signedCall(`${ORIGIN}/api/ops/bootstrap`, { prefix: 'bw-boot.v1.', body: { v: 2 } })).status, 401);
});

test('a redirect isn’t followed, a big answer or one that isn’t JSON fails, and so does a slow one', async () => {
  seen.length = 0;
  answers.set('/moved', json(302, {}, { location: `${ORIGIN}/elsewhere` }));
  answers.set('/elsewhere', json(200, { ok: true }));
  assert.deepEqual(await signedCall(`${ORIGIN}/moved`, { prefix: 'bw-ops.v1.', body: {} }), { ok: false, status: 302, json: null, problem: 'redirect' });
  assert.deepEqual(seen.map((s) => s.url), ['/moved'], 'nothing went to where it pointed');
  answers.set('/big', json(200, `{"pad":"${'x'.repeat(MAX_ANSWER)}"}`));
  assert.equal((await signedCall(`${ORIGIN}/big`, { prefix: 'bw-ops.v1.', body: {} })).problem, 'too-big');
  answers.set('/just-fits', json(200, `{"pad":"${'x'.repeat(MAX_ANSWER - 20)}"}`));
  assert.equal((await signedCall(`${ORIGIN}/just-fits`, { prefix: 'bw-ops.v1.', body: {} })).ok, true);
  answers.set('/words', (req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<p>Hello</p>'); });
  assert.deepEqual(await signedCall(`${ORIGIN}/words`, { prefix: 'bw-ops.v1.', body: {} }), { ok: false, status: 200, json: null, problem: 'not-json' });
  answers.set('/list', json(200, [1, 2]));
  assert.equal((await signedCall(`${ORIGIN}/list`, { prefix: 'bw-ops.v1.', body: {} })).problem, 'not-json');
  answers.set('/slow', () => {});
  const started = Date.now();
  assert.deepEqual(await signedCall(`${ORIGIN}/slow`, { prefix: 'bw-ops.v1.', body: {}, timeoutMs: 300 }), { ok: false, status: null, json: null, problem: 'timeout' });
  assert.ok(Date.now() - started < 5000);
  assert.equal(TIMEOUT_MS, 20_000);
  assert.equal(MAX_ANSWER, 64 * 1024);
});

test('only https, or 127.0.0.1 in tests; never a private address; never without a key', async () => {
  seen.length = 0;
  for (const url of ['http://base-win-example.onrender.com/api/ops/bootstrap', 'ftp://127.0.0.1/x', 'not a url', `${ORIGIN.replace('http:', 'https:')}#x`]) {
    const r = await signedCall(url, { prefix: 'bw-boot.v1.', body: {} });
    assert.equal(r.ok, false, url);
    assert.ok(['not-https', 'bad-url'].includes(r.problem), `${url}: ${r.problem}`);
  }
  for (const url of ['https://10.0.0.7/api/ops/bootstrap', 'https://169.254.169.254/x', 'https://[::1]/x', 'https://192.168.1.4/x']) {
    assert.equal((await signedCall(url, { prefix: 'bw-boot.v1.', body: {} })).problem, 'blocked-address', url);
  }
  // A name is checked when it is looked up: one that points inside is refused.
  const inside = (hostname, options, cb) => cb(null, [{ address: '10.1.2.3', family: 4 }]);
  assert.equal((await signedCall('https://base-win-example.onrender.com/api/ops/bootstrap', { prefix: 'bw-boot.v1.', body: {}, lookup: inside })).problem, 'blocked-address');
  // 127.0.0.1 only while tests allow it.
  delete process.env.OPS_ALLOW_LOCAL;
  try {
    answers.set('/start/api/ops/state', json(200, { ok: true }));
    assert.equal((await signedCall(`${ORIGIN}/start/api/ops/state`, { prefix: 'bw-ops.v1.', body: {} })).problem, 'not-https');
  } finally {
    process.env.OPS_ALLOW_LOCAL = '1';
  }
  // No key, no call; nor a prefix that isn't one of the two.
  const was = process.env.PLATFORM_SIGNING_KEY;
  process.env.PLATFORM_SIGNING_KEY = 'short';
  try {
    assert.equal((await signedCall(`${ORIGIN}/start/api/ops/state`, { prefix: 'bw-ops.v1.', body: {} })).problem, 'not-signed');
  } finally {
    process.env.PLATFORM_SIGNING_KEY = was;
  }
  assert.equal((await signedCall(`${ORIGIN}/start/api/ops/state`, { prefix: 'bw-entry.v1.', body: {} })).problem, 'not-signed');
  assert.deepEqual(seen, [], 'nothing was sent');
});

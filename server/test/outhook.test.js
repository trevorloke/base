// Sending to a web address somebody typed (server/lib/outhook.js): the
// address checks and the sender a ladder's "Send to a web address" step has
// always used, now where any feature can ask for them. What is held here is
// the sender on its own, whoever calls it:
//
//   · an address must be https, with no name and password in it, a name
//     with a dot in it, and never inside a private network: this machine,
//     a private range, carrier NAT, link-local (where a cloud keeps its
//     metadata), or any IPv6 address outside the global range. Written out
//     or behind a name, alone or among public answers, it is refused before
//     anything is opened;
//   · the call goes to the address that was checked, a redirect is the
//     final answer and is never followed, and only the answer's number is
//     read;
//   · the headers and the test stand-in are the caller's: the sender adds
//     nothing of a ladder's and reads no setting;
//   · a call from inside a write throws; on the demo nothing is opened and
//     no name is looked up;
//   · a send a write queued is no part of that write, even when the write
//     is what woke the job runner: it goes.
//
// ladders-webhook.test.js holds the same sender as a ladder uses it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import { EventEmitter } from 'node:events';
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import { bothNames } from '../../shared/old-names.js';
import { freshDb, fromNothing, Client, own } from './helpers.js';
import { runAction, inWrite } from '../lib/events.js';
import { enqueueJob, registerJob, runJobsSoon, startJobRunner, stopJobRunner } from '../lib/jobs.js';
import { OUTSIDE_IN_WRITE } from '../lib/outside.js';
import { DEMO_KEYS, DEMO_MAP_KEYS, demoOn, lockDemo, egressRefused, _unlockDemoForTest } from '../lib/demoguard.js';
import { startFakeReceiver } from './fake-receiver.js';
import {
  HOOK_TIMEOUT_MS, addressProblem, cleanAddress, isPublicAddress, lookupProblem, sendOnce, send,
  silentUntil, notAnswering, _setResolverForTest, _silentForTest,
} from '../lib/outhook.js';
import * as lib from '../lib/outhook.js';
import * as ladder from '../ext/ladders/webhook.js';

const PRIVATE = 'That address points inside a private network — it can’t be used';
const HTTPS_ONLY = 'The address must start with https://';
const NOT_AN_ADDRESS = 'That isn’t a web address';
const NO_PASSWORD = 'Leave the name and password out of the address';

let db; let hooks;

// No name is ever looked up for real: what each resolves to is said here,
// and every question is written down.
const names = new Map();
let asked = [];
const PUBLIC = [{ address: '93.184.215.14', family: 4 }];
const resolver = async (host) => {
  asked.push(host);
  const a = names.get(host);
  if (!a) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' });
  if (a instanceof Error) throw a;
  return a;
};

// Every way out through node:http, node:https and the name lookup, counted.
// With `answer`, https opens nothing: each call is written down and
// answered with that status (and those headers), as an address would.
const watchSockets = ({ answer = null, headers = {} } = {}) => {
  const was = { http: http.request, https: https.request, lookup: dns.lookup };
  const seen = { requests: 0, lookups: 0 };
  const calls = [];
  http.request = (...a) => { seen.requests += 1; return was.http(...a); };
  https.request = (to, options, onAnswer) => {
    seen.requests += 1;
    if (answer === null) return was.https(to, options, onAnswer);
    const req = new EventEmitter();
    req.end = (body) => {
      calls.push({ to, options, body });
      setImmediate(() => {
        const res = Object.assign(new EventEmitter(), { statusCode: answer, headers, destroy() {} });
        onAnswer(res);
      });
    };
    return req;
  };
  dns.lookup = (...a) => { seen.lookups += 1; return was.lookup(...a); };
  return { seen, calls, stop: () => { http.request = was.http; https.request = was.https; dns.lookup = was.lookup; } };
};

const MSG = { url: 'https://hooks.example.org/catch/one?source=base', body: '{"event":"made-up"}', headers: { 'Content-Type': 'application/json' } };
// To the stand-in receiver, as a caller's tests send.
const toStandIn = (over = {}) => ({ ...MSG, standIn: hooks.url, ...over });

before(async () => {
  db = await freshDb();
  hooks = await startFakeReceiver();
  _setResolverForTest(resolver);
});
after(async () => {
  _setResolverForTest(null);
  _silentForTest.clear();
  await hooks.close();
});

test('the sender is a leaf: it imports nothing from a feature, and the ladder hands on its names, not copies of them', () => {
  const source = readFileSync(new URL('../lib/outhook.js', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/\bfrom\s+'([^']+)'/g)].map((m) => m[1]);
  assert.ok(imports.length >= 5, 'the imports were found');
  for (const from of imports) assert.match(from, /^(node:[a-z/]+|\.\/[a-z]+\.js)$/, `${from}: node’s own or a file beside it`);
  assert.doesNotMatch(source, /\bimport\s*\(/, 'none asked for later either');
  assert.doesNotMatch(source, /LADDER_|process\.env/, 'it reads no setting: the stand-in is the caller’s');
  for (const name of ['HOOK_TIMEOUT_MS', 'addressProblem', 'cleanAddress', 'isPublicAddress', 'notAnswering', 'silentUntil',
    '_setResolverForTest', '_setTimeoutForTest', '_silentForTest']) {
    assert.ok(lib[name] !== undefined, `${name} is the sender’s`);
    assert.equal(ladder[name], lib[name], `${name}: the ladder hands on the sender’s own, so there is one copy of each check and one count`);
  }
  assert.equal(HOOK_TIMEOUT_MS, 5000);
});

test('an address is refused on its words: plain http, a name and password, a name with no dot, anything inside a private network', async () => {
  const refused = new Map([
    ['http://hooks.example.org/catch/1', HTTPS_ONLY],
    ['hooks.example.org/catch/1', HTTPS_ONLY],
    ['ftp://hooks.example.org/catch/1', HTTPS_ONLY],
    ['', HTTPS_ONLY],
    ['https://', NOT_AN_ADDRESS],
    ['https://exa mple.org/x', NOT_AN_ADDRESS],
    // A name with no dot is a machine on this network, never a public tool.
    ['https://intranet/hook', NOT_AN_ADDRESS],
    ['https://intranet./hook', NOT_AN_ADDRESS],
    ['https://sam:pw@hooks.example.org/x', NO_PASSWORD],
    ['https://sam@hooks.example.org/x', NO_PASSWORD],
    ['https://:pw@hooks.example.org/x', NO_PASSWORD],
    // This machine.
    ['https://localhost/x', PRIVATE], ['https://app.localhost/x', PRIVATE], ['https://127.0.0.1/x', PRIVATE],
    ['https://127.1/x', PRIVATE], ['https://0x7f000001/x', PRIVATE], ['https://2130706433/x', PRIVATE], ['https://[::1]/x', PRIVATE],
    ['https://0.0.0.0/x', PRIVATE], ['https://[::]/x', PRIVATE],
    // Private ranges.
    ['https://10.1.2.3/x', PRIVATE], ['https://172.16.0.9/x', PRIVATE], ['https://172.31.255.255/x', PRIVATE], ['https://192.168.1.10/x', PRIVATE],
    // Link-local: where a cloud keeps its metadata.
    ['https://169.254.169.254/latest/meta-data/', PRIVATE], ['https://[fe80::1]/x', PRIVATE],
    // Carrier NAT.
    ['https://100.64.0.1/x', PRIVATE], ['https://100.127.255.254/x', PRIVATE],
    // IPv6 outside the global range, an IPv4 address written as IPv6, and the parts of the global range that tunnel or document.
    ['https://[fc00::1]/x', PRIVATE], ['https://[fd12:3456::1]/x', PRIVATE], ['https://[fec0::1]/x', PRIVATE], ['https://[ff02::1]/x', PRIVATE],
    ['https://[::ffff:10.0.0.1]/x', PRIVATE], ['https://[::ffff:8.8.8.8]/x', PRIVATE], ['https://[64:ff9b::a00:1]/x', PRIVATE],
    ['https://[2001:db8::1]/x', PRIVATE], ['https://[2002:a00:1::1]/x', PRIVATE], ['https://[2001::1]/x', PRIVATE],
    // Documentation, test and multicast ranges.
    ['https://192.0.2.1/x', PRIVATE], ['https://198.18.0.1/x', PRIVATE], ['https://224.0.0.1/x', PRIVATE], ['https://255.255.255.255/x', PRIVATE],
  ]);
  asked = [];
  const w = watchSockets();
  try {
    for (const [url, words] of refused) {
      assert.equal(addressProblem(url), words, url);
      assert.equal(await lookupProblem(url), words, `${url}, when it is saved`);
      // The sender itself: the same wall, final, with the stand-in or without.
      assert.deepEqual(await sendOnce({ ...MSG, url }), { ok: false, final: true, why: 'bad_address' }, url);
      assert.deepEqual(await send({ ...MSG, url, standIn: hooks.url }), { ok: false, final: true, why: 'bad_address' }, `${url}, to the stand-in`);
    }
    assert.deepEqual(w.seen, { requests: 0, lookups: 0 }, 'nothing was opened');
    assert.deepEqual(asked, [], 'no name was looked up');
    assert.equal(hooks.received.length, 0);
  } finally { w.stop(); }

  for (const url of ['https://hooks.example.org/x', 'HTTPS://Hooks.Example.org:443/x', 'https://93.184.215.14/x', 'https://172.32.0.1/x',
    'https://100.128.0.1/x', 'https://[2606:4700:4700::1111]/x']) assert.equal(addressProblem(url), null, url);
  assert.equal(cleanAddress(' HTTPS://Hooks.Example.org:443/catch/1?a=1#top '), 'https://hooks.example.org/catch/1?a=1', 'kept tidy');
  for (const a of ['8.8.8.8', '2606:4700:4700::1111']) assert.equal(isPublicAddress(a), true, a);
  for (const a of ['10.0.0.1', '100.64.0.1', '127.0.0.1', '169.254.169.254', '::1', 'fe80::1', 'fd00::1', '::ffff:8.8.8.8', 'hooks.example.org', '']) assert.equal(isPublicAddress(a), false, a);
});

test('a name is looked up before each send, and every address it answers with must be public: one inside answer and nothing is opened', async () => {
  const inside = {
    'ten.example.org': [{ address: '10.1.2.3', family: 4 }],
    'loop.example.org': [{ address: '127.0.0.1', family: 4 }],
    'loop6.example.org': [{ address: '::1', family: 6 }],
    'meta.example.org': [{ address: '169.254.169.254', family: 4 }],
    'link6.example.org': [{ address: 'fe80::1', family: 6 }],
    'nat.example.org': [{ address: '100.64.0.1', family: 4 }],
    'local6.example.org': [{ address: 'fd12:3456::1', family: 6 }],
    'mapped.example.org': [{ address: '::ffff:10.0.0.1', family: 6 }],
    // One inside answer among public ones is still a way in.
    'mixed.example.org': [...PUBLIC, { address: '192.168.0.4', family: 4 }],
    'mixed6.example.org': [{ address: '2606:4700:4700::1111', family: 6 }, { address: 'fc00::1', family: 6 }],
    'odd.example.org': [{ address: 'not an address', family: 4 }],
  };
  for (const [host, found] of Object.entries(inside)) names.set(host, found);
  names.set('busy.example.org', Object.assign(new Error('getaddrinfo EAI_AGAIN'), { code: 'EAI_AGAIN' }));
  names.set('empty.example.org', []);
  const w = watchSockets({ answer: 200 });
  try {
    for (const host of Object.keys(inside)) {
      const url = `https://${host}/hook`;
      assert.equal(addressProblem(url), null, `${host}: nothing wrong with its words`);
      assert.equal(await lookupProblem(url), PRIVATE, `${host}, when it is saved`);
      assert.deepEqual(await sendOnce({ ...MSG, url }), { ok: false, final: true, why: 'private' }, host);
    }
    // No such name: said when it is saved; a send may find it later.
    assert.equal(await lookupProblem('https://nowhere.example.org/hook'), 'We couldn’t find nowhere.example.org — check the address');
    assert.deepEqual(await sendOnce({ ...MSG, url: 'https://nowhere.example.org/hook' }), { ok: false, why: 'not_found' });
    assert.deepEqual(await sendOnce({ ...MSG, url: 'https://empty.example.org/hook' }), { ok: false, why: 'not_found' });
    // A lookup that can't be made just now isn't a no when saving; the send says it couldn't get there.
    assert.equal(await lookupProblem('https://busy.example.org/hook'), null);
    assert.deepEqual(await sendOnce({ ...MSG, url: 'https://busy.example.org/hook' }), { ok: false, why: 'unreachable' });
    assert.deepEqual(w.seen, { requests: 0, lookups: 0 }, 'nothing was opened for any of them');
  } finally { w.stop(); }
});

test('the call goes to the very address that was checked: the name is asked once, and the connection is given that answer and no other', async () => {
  const found = [...PUBLIC, { address: '2606:4700:4700::1111', family: 6 }];
  // Public to the check; inside to anyone who asks again.
  let times = 0;
  _setResolverForTest(async (host) => { times += 1; return times === 1 ? found : [{ address: '127.0.0.1', family: 4 }]; });
  const w = watchSockets({ answer: 204 });
  try {
    assert.deepEqual(await sendOnce({ ...MSG, url: 'https://turncoat.example.org/catch/one?source=base' }), { ok: true, status: 204 });
    assert.equal(times, 1, 'looked up once');
    assert.equal(w.calls.length, 1);
    const { to, options, body } = w.calls[0];
    assert.equal(to.href, 'https://turncoat.example.org/catch/one?source=base', 'the address as typed: its certificate is checked against the name');
    assert.equal(options.method, 'POST');
    assert.equal(options.agent, false, 'a connection of its own');
    assert.equal(body, MSG.body);
    // What the connection is told when it asks where the name is.
    const one = await new Promise((ok, no) => { options.lookup('turncoat.example.org', {}, (e, address, family) => (e ? no(e) : ok({ address, family }))); });
    assert.deepEqual(one, PUBLIC[0]);
    const all = await new Promise((ok, no) => { options.lookup('turncoat.example.org', { all: true }, (e, list) => (e ? no(e) : ok(list))); });
    assert.deepEqual(all, found);
    assert.equal(times, 1, 'and the name is never asked again');
    assert.equal(w.seen.lookups, 0);

    // A written-out address is itself: nothing to look up.
    assert.deepEqual(await sendOnce({ ...MSG, url: 'https://93.184.215.14/x' }), { ok: true, status: 204 });
    assert.equal(times, 1);
    const pinnedTo = await new Promise((ok) => { w.calls[1].options.lookup('93.184.215.14', {}, (e, address, family) => ok({ address, family })); });
    assert.deepEqual(pinnedTo, { address: '93.184.215.14', family: 4 });
  } finally { w.stop(); _setResolverForTest(resolver); }
});

test('a redirect is the final answer and is never followed; any other answer is its number and nothing more', async () => {
  hooks.reset();
  // A redirect could lead anywhere, inside the network too.
  for (const status of [301, 302, 303, 307, 308]) {
    hooks.answer(status, 1, { location: `${hooks.url}/catch/elsewhere` });
    assert.deepEqual(await sendOnce(toStandIn()), { ok: false, final: true, status }, String(status));
  }
  hooks.answer(302, 1, { location: 'https://169.254.169.254/latest/meta-data/' });
  assert.deepEqual(await send(toStandIn()), { ok: false, final: true, status: 302 });
  assert.equal(hooks.received.length, 6, 'each was handed the message once');
  assert.ok(hooks.received.every((r) => r.method === 'POST' && r.path === '/catch/one?source=base'), 'and nothing went where the redirect pointed');

  // As on a real server (no stand-in): one request, and no second one to the place named.
  names.set('moved.example.org', PUBLIC);
  asked = [];
  const w = watchSockets({ answer: 307, headers: { location: 'https://10.0.0.5/inside' } });
  try {
    assert.deepEqual(await sendOnce({ ...MSG, url: 'https://moved.example.org/hook' }), { ok: false, final: true, status: 307 });
    assert.equal(w.calls.length, 1);
    assert.deepEqual(w.seen, { requests: 1, lookups: 0 });
    assert.deepEqual(asked, ['moved.example.org'], 'only the typed name was looked up');
  } finally { w.stop(); }

  assert.deepEqual(await sendOnce(toStandIn()), { ok: true, status: 200 });
  hooks.answer(204);
  assert.deepEqual(await sendOnce(toStandIn()), { ok: true, status: 204 });
  hooks.answer(410);
  assert.deepEqual(await sendOnce(toStandIn()), { ok: false, status: 410 });
  hooks.answer(500);
  assert.deepEqual(await sendOnce(toStandIn()), { ok: false, status: 500 });
  // No answer: given up on (100 ms here; five seconds unless the caller says).
  hooks.hang(1);
  const t0 = Date.now();
  assert.deepEqual(await sendOnce(toStandIn({ timeoutMs: 100 })), { ok: false, why: 'timeout' });
  assert.ok(Date.now() - t0 < 2000);
  // Nothing listening there at all.
  assert.deepEqual(await sendOnce(toStandIn({ standIn: 'http://127.0.0.1:9' })), { ok: false, why: 'unreachable' });
});

test('the headers are the caller’s: the sender adds nothing of a ladder’s, and never lets a header say which host or how long', async () => {
  hooks.reset();
  assert.deepEqual(await sendOnce(toStandIn({ headers: { 'Content-Type': 'application/json', 'User-Agent': 'made-up', 'Webhook-Id': 'msg_1' } })), { ok: true, status: 200 });
  const m = hooks.received[0];
  assert.equal(m.method, 'POST');
  assert.equal(m.path, '/catch/one?source=base', 'the typed address’s path and query, kept');
  assert.equal(m.raw, MSG.body, 'the exact bytes');
  assert.equal(m.headers['content-type'], 'application/json');
  assert.equal(m.headers['user-agent'], 'made-up');
  assert.equal(m.headers['webhook-id'], 'msg_1');
  assert.equal(m.headers['content-length'], String(Buffer.byteLength(MSG.body)));
  for (const not of ['base-signature', 'idempotency-key']) assert.equal(m.headers[not], undefined, `${not} is the ladder’s to send`);

  // With none at all, only what the connection itself needs.
  assert.deepEqual(await sendOnce(toStandIn({ headers: undefined })), { ok: true, status: 200 });
  assert.deepEqual(Object.keys(hooks.received[1].headers).sort(), ['connection', 'content-length', 'host']);

  // The connection's own are never the caller's.
  const body = '{"name":"Zoë"}';
  assert.deepEqual(await sendOnce(toStandIn({
    body, headers: { Host: 'inside.example', 'content-length': '1', 'Transfer-Encoding': 'chunked', Connection: 'keep-alive', 'X-Kept': 'yes' },
  })), { ok: true, status: 200 });
  const own3 = hooks.received[2];
  assert.equal(own3.headers.host, `127.0.0.1:${hooks.port}`);
  assert.equal(own3.headers['content-length'], String(Buffer.byteLength(body)), 'counted in bytes, by the sender');
  assert.equal(own3.headers['transfer-encoding'], undefined);
  assert.equal(own3.headers.connection, 'close');
  assert.equal(own3.headers['x-kept'], 'yes');
  assert.equal(own3.raw, body);

  // Headers that are made as the call is made (a signature carries its
  // time): asked once, and only for an address that passed its checks.
  let made = 0;
  const headers = () => { made += 1; return { 'X-Made': String(made) }; };
  assert.deepEqual(await sendOnce(toStandIn({ headers })), { ok: true, status: 200 });
  assert.equal(made, 1);
  assert.equal(hooks.received[3].headers['x-made'], '1');
  assert.deepEqual(await sendOnce(toStandIn({ headers, url: 'https://10.0.0.5/x' })), { ok: false, final: true, why: 'bad_address' });
  assert.deepEqual(await sendOnce({ ...MSG, headers, url: 'https://nowhere.example.org/x' }), { ok: false, why: 'not_found' });
  assert.equal(made, 1, 'nothing is signed for an address that is never called');
  // A caller that must read its secret first answers with a promise: waited
  // for, so the message never goes without its signature.
  const later = async () => { await new Promise((r) => setTimeout(r, 5)); return { 'X-Made': 'later', 'Webhook-Signature': 'v1,made-up' }; };
  assert.deepEqual(await sendOnce(toStandIn({ headers: later })), { ok: true, status: 200 });
  assert.equal(hooks.received[4].headers['x-made'], 'later');
  assert.equal(hooks.received[4].headers['webhook-signature'], 'v1,made-up');
  // And when the headers can't be made, nothing is sent at all.
  const broken = async () => { throw new Error('no secret'); };
  assert.deepEqual(await sendOnce(toStandIn({ headers: broken })), { ok: false, why: 'unreachable' });
  assert.equal(hooks.received.length, 5);
});

test('the stand-in is the caller’s too: the ladder’s setting means nothing to the sender', async () => {
  hooks.reset();
  asked = [];
  const was = process.env.LADDER_WEBHOOK_API_BASE;
  process.env.LADDER_WEBHOOK_API_BASE = hooks.url;
  try {
    // Not handed a stand-in, it looks the name up as on a real server.
    assert.deepEqual(await sendOnce({ ...MSG, url: 'https://unknown.example.org/x' }), { ok: false, why: 'not_found' });
    assert.equal(await lookupProblem('https://unknown.example.org/x'), 'We couldn’t find unknown.example.org — check the address');
    assert.deepEqual(asked, ['unknown.example.org', 'unknown.example.org']);
    assert.equal(hooks.received.length, 0);
    // Handed one: no name is looked up, saving or sending. A closing slash is the same stand-in.
    assert.equal(await lookupProblem('https://unknown.example.org/x', { standIn: hooks.url }), null);
    assert.deepEqual(await sendOnce({ ...MSG, url: 'https://unknown.example.org/x', standIn: `${hooks.url}/` }), { ok: true, status: 200 });
    assert.equal(asked.length, 2);
    assert.equal(hooks.received[0].path, '/x');
    // The ladder passes its own setting, as it always has.
    assert.equal(await ladder.lookupProblem('https://unknown.example.org/x'), null);
    assert.deepEqual(await ladder.postHook({ url: 'https://unknown.example.org/y', body: '{}', secret: 'sbw_test', key: 'k-1' }), { ok: true, status: 200 });
    assert.equal(hooks.received[1].path, '/y');
    assert.match(hooks.received[1].headers['base-signature'], /^t=\d+,v1=[0-9a-f]{64}$/);
    assert.equal(hooks.received[1].headers['idempotency-key'], 'k-1');
    assert.equal(hooks.received[1].headers['user-agent'], 'base.win');
    assert.equal(asked.length, 2);
  } finally {
    if (was === undefined) delete process.env.LADDER_WEBHOOK_API_BASE; else process.env.LADDER_WEBHOOK_API_BASE = was;
  }
});

test('three calls in a row with no answer and the address is left alone for five minutes; any answer at all clears it', async () => {
  hooks.reset();
  _silentForTest.clear();
  const quiet = toStandIn({ url: 'https://hooks.example.org/catch/quiet', timeoutMs: 60 });
  const other = toStandIn({ url: 'https://hooks.example.org/catch/other', timeoutMs: 60 });
  hooks.hang(2);
  assert.deepEqual(await send(quiet), { ok: false, why: 'timeout' });
  assert.deepEqual(await send(quiet), { ok: false, why: 'timeout' });
  assert.equal(notAnswering(quiet.url), false, 'two misses are not yet three');
  // The call on its own keeps no count.
  hooks.hang(1);
  assert.deepEqual(await sendOnce(quiet), { ok: false, why: 'timeout' });
  assert.equal(notAnswering(quiet.url), false);
  hooks.hang(1);
  const t0 = Date.now();
  assert.deepEqual(await send(quiet), { ok: false, why: 'timeout' });
  assert.equal(notAnswering(quiet.url), true);
  const until = silentUntil(quiet.url);
  assert.ok(until >= t0 + 5 * 60_000 && until <= Date.now() + 5 * 60_000, 'for five minutes');
  assert.equal(notAnswering(other.url), false, 'each address has its own count');
  assert.equal(silentUntil(other.url), 0);
  // The caller asks first and holds off; the sender itself still calls when told to, and a 500 is an answer.
  hooks.answer(500);
  assert.deepEqual(await send(quiet), { ok: false, status: 500 });
  assert.equal(notAnswering(quiet.url), false);
  assert.equal(_silentForTest.size, 0);
  // Misses in a row: an answer between them starts the count again.
  hooks.hang(2);
  await send(quiet); await send(quiet);
  assert.deepEqual(await send(quiet), { ok: true, status: 200 });
  hooks.hang(2);
  await send(quiet); await send(quiet);
  assert.equal(notAnswering(quiet.url), false);
  _silentForTest.clear();
  hooks.asUsual();
});

test('a call from inside a write throws before anything is opened or looked up; once the write is over the same call goes', async () => {
  hooks.reset();
  asked = [];
  _silentForTest.clear();
  const c = new Client();
  const made = await c.signup({ name: 'Lou Example', workspaceName: `Outhook ${Math.random().toString(36).slice(2, 8)}`, email: own('lou.outhook@example.org'), jurisdiction: 'bc-municipal' });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  const ws = made.json.workspace.id;
  names.set('fine.example.org', PUBLIC);
  const inAWrite = (fn) => runAction(db, { workspaceId: ws, actorId: null, action: 'test.outhook' }, async (tx) => {
    await tx.query('select 1');
    return fn();
  });
  const seqNow = async () => Number((await db.query('select event_seq from workspaces where id = $1', [ws])).rows[0].event_seq);
  const seq = await seqNow();
  const w = watchSockets({ answer: 200 });
  try {
    // To the stand-in, to a real name, the call with its count and the call alone: the same refusal.
    await assert.rejects(inAWrite(() => sendOnce(toStandIn())), { message: OUTSIDE_IN_WRITE });
    await assert.rejects(inAWrite(() => send(toStandIn())), { message: OUTSIDE_IN_WRITE });
    await assert.rejects(inAWrite(() => sendOnce({ ...MSG, url: 'https://fine.example.org/x' })), { message: OUTSIDE_IN_WRITE });
    // An address that would be refused anyway is still a call made in the wrong place.
    await assert.rejects(inAWrite(() => sendOnce({ ...MSG, url: 'http://10.0.0.5/x' })), { message: OUTSIDE_IN_WRITE });
    // The ladder's own call is the same one.
    await assert.rejects(inAWrite(() => ladder.postHook({ url: MSG.url, body: '{}', secret: 'sbw_test', key: 'k' })), { message: OUTSIDE_IN_WRITE });
    assert.deepEqual(w.seen, { requests: 0, lookups: 0 }, 'nothing was opened');
    assert.deepEqual(asked, [], 'no name was looked up');
    assert.equal(hooks.received.length, 0);
    assert.equal(_silentForTest.size, 0, 'and it is no mark against the address');
    assert.equal(await seqNow(), seq, 'the write that tried it was undone');
    // A write that makes no call is not disturbed, and the write being over, the call goes.
    assert.equal((await inAWrite(() => 'done')).result, 'done');
    assert.deepEqual(await sendOnce({ ...MSG, url: 'https://fine.example.org/x' }), { ok: true, status: 200 });
    assert.equal(w.calls.length, 1);
  } finally { w.stop(); }
  assert.deepEqual(await send(toStandIn()), { ok: true, status: 200 });
  assert.equal(hooks.received.length, 1);
});

// An import's own write wakes the job runner a moment on, from a hook inside
// the write (ext/geocoding): the timer is set in the write and goes off once
// it has committed. A job that pass picks up is no part of the write, so a
// send it makes must go, not be refused as a call from inside one.
test('a queued send goes when the write that queued it is what woke the job runner: a job is never part of a write', async () => {
  hooks.reset();
  _silentForTest.clear();
  const c = new Client();
  const made = await c.signup({ name: 'Kit Example', workspaceName: `Outhook jobs ${Math.random().toString(36).slice(2, 8)}`, email: own('kit.outhook@example.org'), jurisdiction: 'bc-municipal' });
  assert.equal(made.status, 201, JSON.stringify(made.json));
  const ws = made.json.workspace.id;
  const ran = [];
  // The second job is woken by the first, as a long piece of work wakes its next part.
  registerJob('test.outhook.send', async (jobsDb, job) => {
    const n = Number(job.payload.n);
    let answer;
    try { answer = await send(toStandIn({ url: `https://hooks.example.org/catch/job-${n}` })); } catch (e) { answer = { threw: e.message }; }
    ran.push({ n, inWrite: inWrite(), answer });
    if (n === 1) { await enqueueJob(jobsDb, { workspaceId: ws, kind: 'test.outhook.send', payload: { n: 2 } }); runJobsSoon(); }
  });
  startJobRunner(db, { everyMs: 3_600_000 });
  try {
    let wake;
    await runAction(db, { workspaceId: ws, actorId: null, action: 'test.outhook' }, async (tx) => {
      assert.equal(inWrite(), true);
      await enqueueJob(tx, { workspaceId: ws, kind: 'test.outhook.send', payload: { n: 1 } });
      // What a timer set here carries with it when it goes off.
      wake = AsyncLocalStorage.bind(() => { assert.equal(inWrite(), true, 'the wake-up itself still carries the write’s mark'); runJobsSoon(); });
    });
    wake();
    const until = Date.now() + 10_000;
    while (ran.length < 2 && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(ran, [
      { n: 1, inWrite: false, answer: { ok: true, status: 200 } },
      { n: 2, inWrite: false, answer: { ok: true, status: 200 } },
    ]);
    assert.deepEqual(hooks.received.map((r) => r.path), ['/catch/job-1', '/catch/job-2'], 'both messages arrived');
    const left = (await db.query("select status, last_error from jobs where workspace_id = $1 and kind = 'test.outhook.send'", [ws])).rows;
    assert.deepEqual(left.map((j) => [j.status, j.last_error]), [['done', null], ['done', null]]);
  } finally { stopJobRunner(); }
  // A call that really is inside a write is refused as before.
  await assert.rejects(runAction(db, { workspaceId: ws, actorId: null, action: 'test.outhook' }, () => send(toStandIn())), { message: OUTSIDE_IN_WRITE });
});

// Last: the demo's lock wants a database that holds no campaign at all.
test('on the demo nothing is sent and no name is looked up, whatever stand-in the caller names; an address’s words are still checked', async () => {
  const SETTINGS = ['BASE_ENV', 'DEMO_SANDBOXES', 'BASE_DEMO_EMAIL', ...DEMO_KEYS.flatMap(bothNames), ...DEMO_MAP_KEYS];
  const kept = Object.fromEntries(SETTINGS.map((k) => [k, process.env[k]]));
  const realFetch = globalThis.fetch;
  for (const k of SETTINGS) delete process.env[k];
  await fromNothing(db);
  await db.query('drop schema if exists demo_meta cascade');
  hooks.reset();
  asked = [];
  names.set('fine.example.org', PUBLIC);
  const w = watchSockets();
  try {
    Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: 'on' });
    assert.equal(await lockDemo(db), null);
    assert.equal(demoOn(), true);
    let signed = 0;
    const headers = () => { signed += 1; return {}; };
    for (const msg of [{ ...MSG, url: 'https://fine.example.org/x', headers }, toStandIn({ headers }), toStandIn({ headers, standIn: 'http://127.0.0.1:9' })]) {
      assert.deepEqual(await sendOnce(msg), { ok: false, final: true, why: 'demo' });
      assert.deepEqual(await send(msg), { ok: false, final: true, why: 'demo' });
    }
    assert.equal(signed, 0, 'nothing is signed either');
    assert.deepEqual(w.seen, { requests: 0, lookups: 0 }, 'nothing was opened');
    assert.deepEqual(asked, [], 'no name was looked up');
    assert.equal(hooks.received.length, 0, 'the stand-in is not a way round it');
    assert.equal(_silentForTest.size, 0);
    // What a visitor typed as the address is never kept: the count is by kind.
    assert.deepEqual(egressRefused(), { 'web-address': 6 });
    // Saving an address there: its words, and nothing more.
    assert.equal(await lookupProblem('https://fine.example.org/x'), null);
    assert.equal(await lookupProblem('https://nowhere.example.org/x'), null, 'a name that isn’t there is not found out');
    assert.equal(await lookupProblem('http://fine.example.org/x'), HTTPS_ONLY);
    assert.equal(await lookupProblem('https://10.0.0.5/x'), PRIVATE);
    assert.deepEqual(asked, []);
    assert.deepEqual(w.seen, { requests: 0, lookups: 0 });
    assert.deepEqual(egressRefused(), { 'web-address': 8 });

    // Another server is another process: off the demo the same calls go as before.
    _unlockDemoForTest();
    process.env.BASE_ENV = 'production';
    delete process.env.DEMO_SANDBOXES;
    assert.equal(await lockDemo(db), null);
    assert.equal(demoOn(), false);
    assert.deepEqual(await sendOnce(toStandIn()), { ok: true, status: 200 });
    assert.equal(await lookupProblem('https://nowhere.example.org/x'), 'We couldn’t find nowhere.example.org — check the address');
    assert.deepEqual(asked, ['nowhere.example.org']);
  } finally {
    w.stop();
    _unlockDemoForTest();
    globalThis.fetch = realFetch;
    for (const k of SETTINGS) { if (kept[k] === undefined) delete process.env[k]; else process.env[k] = kept[k]; }
  }
});

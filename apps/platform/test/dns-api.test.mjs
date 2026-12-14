// base.win's DNS in Cloudflare (dns-api.mjs), against the stand-in on a
// real listener: off without a token and a zone; the names it may make a
// record for and the hosts it may point one at; the one change it makes
// (a CNAME, DNS only, only where nothing is), and what it does when
// something is there, when a look fails and when Cloudflare says "already
// there"; reading the zone a page at a time; and the token, which goes in
// one header and nowhere else.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { baseEnv } from './helpers.mjs';
import { startFakeCloudflare, dnsEnv, noDnsEnv, TOKEN, ZONE, CF_WORDS } from './fake-cloudflare.mjs';

baseEnv();
const { DNS_CALLS, ROOT, labelOk, targetOk, makeDns, sharedDns } = await import('../dns-api.mjs');
const { cfg } = await import('../config.mjs');

const cf = await startFakeCloudflare();
after(() => cf.close());
// Each test starts from a fresh zone behind the same listener.
const w = cf.world;
beforeEach(() => {
  baseEnv();
  noDnsEnv();
  delete process.env.RENDER;
  w.reset();
});
const on = () => { dnsEnv(cf.base); return makeDns(); };
const TARGET = 'base-win-riverton.onrender.com';
// Every answer a test sees, kept to look for the token and Cloudflare's words in.
const answers = [];
const keep = (x) => { answers.push(JSON.stringify(x)); return x; };

test('off without a token or a zone: nothing is asked of Cloudflare', async () => {
  const calls = [];
  const fetchImpl = async (...args) => { calls.push(args); throw new Error('no call expected'); };
  const settings = [
    {}, { CLOUDFLARE_DNS_TOKEN: TOKEN }, { CLOUDFLARE_ZONE_ID: ZONE },
    { CLOUDFLARE_DNS_TOKEN: 'short', CLOUDFLARE_ZONE_ID: ZONE },
    { CLOUDFLARE_DNS_TOKEN: `${TOKEN} x`, CLOUDFLARE_ZONE_ID: ZONE },
    { CLOUDFLARE_DNS_TOKEN: 'x'.repeat(201), CLOUDFLARE_ZONE_ID: ZONE },
    { CLOUDFLARE_DNS_TOKEN: TOKEN, CLOUDFLARE_ZONE_ID: ZONE.toUpperCase() },
    { CLOUDFLARE_DNS_TOKEN: TOKEN, CLOUDFLARE_ZONE_ID: ZONE.slice(1) },
    { CLOUDFLARE_DNS_TOKEN: TOKEN, CLOUDFLARE_ZONE_ID: `${ZONE}0` },
    { CLOUDFLARE_DNS_TOKEN: TOKEN, CLOUDFLARE_ZONE_ID: 'g'.repeat(32) },
  ];
  for (const set of settings) {
    noDnsEnv();
    Object.assign(process.env, set);
    assert.equal(cfg().dns, false, JSON.stringify(Object.keys(set)));
    assert.equal(sharedDns(), null);
    const d = makeDns({ fetchImpl });
    assert.equal(d.configured, false);
    for (const answer of [await d.check(), await d.labels(), await d.lookup('riverton'), await d.ensureCname('riverton', TARGET)]) {
      assert.deepEqual(answer, { ok: false, problem: 'no-token' });
    }
  }
  assert.equal(calls.length, 0, 'nothing was asked');
  // With both: on, and cfg() says only that.
  Object.assign(process.env, { CLOUDFLARE_DNS_TOKEN: TOKEN, CLOUDFLARE_ZONE_ID: ZONE });
  assert.equal(cfg().dns, true);
  assert.equal(cfg().dnsZone, ZONE);
  assert.ok(!JSON.stringify(cfg()).includes(TOKEN), 'cfg() never holds the token');
  assert.equal(makeDns({ fetchImpl }).configured, true);
  assert.ok(sharedDns());
  assert.equal(sharedDns(), sharedDns(), 'one client per process');
  // The stand-in address: http://127.0.0.1 only, with OPS_ALLOW_LOCAL=1, and never on Render.
  process.env.OPS_DNS_API = cf.base;
  assert.equal(cfg().dnsApi, '', 'not without OPS_ALLOW_LOCAL');
  process.env.OPS_ALLOW_LOCAL = '1';
  assert.equal(cfg().dnsApi, cf.base);
  for (const bad of ['https://127.0.0.1/x', 'http://localhost:1/x', 'http://10.0.0.1/x', 'http://u:p@127.0.0.1/x', 'http://127.0.0.1/x?y=1', 'not a url']) {
    process.env.OPS_DNS_API = bad;
    assert.equal(cfg().dnsApi, '', bad);
  }
  process.env.OPS_DNS_API = cf.base;
  process.env.RENDER = 'true';
  assert.equal(cfg().dnsApi, '', 'ignored on Render');
  delete process.env.RENDER;
});

test('the names a record may be made for, and the hosts it may point at', () => {
  for (const good of ['riverton', 'abc', 'a1b', 'river-ton', 'a-b-c', '123', 'x'.repeat(40), 'campaign2026']) assert.equal(labelOk(good), true, good);
  const bad = ['', 'ab', 'x'.repeat(41), '-river', 'river-', 'riv--er', 'xn--river', 'xn--abc', 'pool-abcdef', 'pool-x', 'River', 'RIVERTON', 'river.ton',
    'river/ton', 'river%2fton', 'river ton', 'river_ton', 'riverton.base.win', 'riverton.base.win.base.win', 'http://riverton', 'riverton:443',
    '*', '*.x', '_dmarc', null, undefined, 42, ['riverton'], { toString: () => 'riverton' },
    'www', 'mail', 'smtp', 'imap', 'pop', 'pop3', 'mx', 'ns', 'ns1', 'ns2', 'send', 'bounce', 'bounces', 'email', 'ftp', 'autodiscover', 'autoconfig',
    'webmail', 'hq', 'ops', 'demo', 'staging', 'api', 'app', 'admin', 'status', 'help', 'support', 'docs', 'blog', 'shop', 'store', 'start', 'try',
    'door', 'base', 'root', 'dev', 'test', 'signup', 'sample', 'platform'];
  for (const name of bad) assert.equal(labelOk(name), false, String(name));
  for (const good of [TARGET, 'base-win.onrender.com', 'a.onrender.com', `${'a'.repeat(63)}.onrender.com`, 'srv-1.onrender.com']) assert.equal(targetOk(good), true, good);
  for (const host of ['', 'https://base-win-riverton.onrender.com', 'base-win-riverton.onrender.com/', 'base-win-riverton.onrender.com/x',
    'base-win-riverton.onrender.com:443', 'Base-Win.onrender.com', 'a.b.onrender.com', '.onrender.com', '-a.onrender.com', 'a-.onrender.com',
    `${'a'.repeat(64)}.onrender.com`, 'base-win.onrender.com.', 'base-win.onrender.com.evil.example', 'evil.example', 'riverton.base.win',
    'base-win%2eonrender.com', 'base win.onrender.com', null, undefined, 7]) {
    assert.equal(targetOk(host), false, String(host));
  }
  assert.equal(ROOT, 'base.win');
});

test('a new name: one lookup, exactly one CNAME, DNS only, then a read-back', async () => {
  const d = on();
  const got = keep(await d.ensureCname('riverton', TARGET));
  assert.deepEqual(got, { ok: true, made: true });
  assert.deepEqual(w.received.map((r) => `${r.method} ${r.path}`), [
    `GET /zones/${ZONE}/dns_records?name=riverton.base.win&per_page=20`,
    `POST /zones/${ZONE}/dns_records`,
    `GET /zones/${ZONE}/dns_records?name=riverton.base.win&per_page=20`,
  ]);
  assert.deepEqual(w.posts()[0].body, { type: 'CNAME', name: 'riverton.base.win', content: TARGET, proxied: false, ttl: 1, comment: 'base.win control centre' });
  assert.deepEqual(w.at('riverton.base.win').map((r) => [r.type, r.content, r.proxied]), [['CNAME', TARGET, false]]);
  // Again: it is there, so nothing more is made.
  w.received.length = 0;
  assert.deepEqual(keep(await d.ensureCname('riverton', TARGET)), { ok: true, made: false });
  assert.equal(w.posts().length, 0);
  assert.deepEqual(w.forbidden, []);
});

test('our record already there: no new record, whatever its case or trailing dot', async () => {
  w.add('CNAME', 'riverton.base.win', 'Base-Win-Riverton.onrender.com.');
  const d = on();
  assert.deepEqual(keep(await d.ensureCname('riverton', TARGET)), { ok: true, made: false });
  assert.equal(w.posts().length, 0);
  assert.equal(w.received.length, 1, 'one lookup, nothing else');
});

test('anything else at the name: taken, and nothing is made', async () => {
  const d = on();
  const others = [
    ['A', '192.0.2.44'], ['AAAA', '2001:db8::1'], ['CNAME', 'base-win-other.onrender.com'], ['CNAME', 'elsewhere.example.org'], ['TXT', 'v=spf1 -all'], ['MX', 'mail.example.org'],
  ];
  for (const [type, content] of others) {
    w.records = w.records.filter((r) => r.name !== 'riverton.base.win');
    w.add(type, 'riverton.base.win', content);
    w.received.length = 0;
    assert.deepEqual(keep(await d.ensureCname('riverton', TARGET)), { ok: false, problem: 'taken' }, type);
    assert.equal(w.posts().length, 0, `${type}: no POST`);
  }
  // Our CNAME beside something else is still taken.
  w.records = w.records.filter((r) => r.name !== 'riverton.base.win');
  w.add('CNAME', 'riverton.base.win', TARGET);
  w.add('TXT', 'riverton.base.win', 'x');
  assert.deepEqual(keep(await d.ensureCname('riverton', TARGET)), { ok: false, problem: 'taken' });
  assert.equal(w.posts().length, 0);
});

test('a lookup that fails: unknown, never free, and nothing is made', async () => {
  const d = on();
  for (const [kind, cause] of [['fail', 'unreachable'], ['refuse', 'refused'], ['html', 'bad-answer'], ['big', 'bad-answer'], ['redirect', 'unreachable']]) {
    w.received.length = 0;
    w.clear().fault(kind, { on: /^GET .*name=/ });
    const looked = keep(await d.lookup('riverton'));
    assert.deepEqual(looked, { ok: false, problem: 'unknown', cause }, kind);
    w.clear().fault(kind, { on: /^GET .*name=/ });
    const got = keep(await d.ensureCname('riverton', TARGET));
    assert.deepEqual(got, { ok: false, problem: 'unknown', cause }, kind);
    assert.equal(w.posts().length, 0, `${kind}: no POST`);
  }
  w.clear();
  // A name or a host that isn't allowed never reaches the wire.
  w.received.length = 0;
  for (const label of ['hq', 'River', 'a/b', 'pool-abcdef', 'xn--abc']) {
    assert.deepEqual(await d.ensureCname(label, TARGET), { ok: false, problem: 'bad-name' }, label);
    assert.deepEqual(await d.lookup(label), { ok: false, problem: 'bad-name' }, label);
  }
  for (const host of ['https://x.onrender.com', 'x.example.org', 'x.onrender.com/a']) assert.deepEqual(await d.ensureCname('riverton', host), { ok: false, problem: 'bad-target' }, host);
  assert.equal(w.received.length, 0);
  // A wrong zone id: Cloudflare answers, but not with a list; still unknown.
  process.env.CLOUDFLARE_ZONE_ID = 'f'.repeat(32);
  assert.deepEqual(keep(await makeDns().ensureCname('riverton', TARGET)), { ok: false, problem: 'unknown', cause: 'bad-answer' });
  // A token Cloudflare refuses.
  dnsEnv(cf.base, { CLOUDFLARE_DNS_TOKEN: 'another-token-0123456789' });
  assert.deepEqual(keep(await makeDns().ensureCname('riverton', TARGET)), { ok: false, problem: 'unknown', cause: 'refused' });
  assert.equal(w.posts().length, 0);
});

test('a lookup that answers more than the one name’s page: unknown, and nothing is made', async () => {
  dnsEnv(cf.base);
  const json = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  const many = Array.from({ length: 20 }, (_, k) => ({ type: 'A', name: `n${k}.base.win`, content: '192.0.2.1', proxied: false }));
  // As if the name were not looked up alone: more pages after this one, more than a page, a page count that isn't one.
  for (const [result, info] of [[many, { total_pages: 3 }], [[...many, ...many], { total_pages: 1 }], [[], { total_pages: 'x' }]]) {
    const sent = [];
    const d = makeDns({ fetchImpl: async (url, init) => {
      sent.push(init.method);
      if (init.method !== 'GET') throw new Error('no write expected');
      return json({ success: true, errors: [], result, result_info: info });
    } });
    assert.deepEqual(keep(await d.ensureCname('riverton', TARGET)), { ok: false, problem: 'unknown', cause: 'bad-answer' }, JSON.stringify(info));
    assert.deepEqual(sent, ['GET'], 'one look, no POST');
  }
  // The name's own page, empty, with no page count at all: nothing there.
  const d = makeDns({ fetchImpl: async () => json({ success: true, errors: [], result: [] }) });
  assert.deepEqual(keep(await d.lookup('riverton')), { ok: true, records: [] });
});

test('“already exists” from Cloudflare: the read-back decides', async () => {
  const d = on();
  // Someone made our very record a moment before: ours, so it is fine.
  w.faults.push({ kind: 'exists', on: /^POST /, times: 1, record: ['CNAME', 'riverton.base.win', TARGET] });
  assert.deepEqual(keep(await d.ensureCname('riverton', TARGET)), { ok: true, made: false });
  assert.equal(w.posts().length, 1);
  // Someone made another: taken.
  w.faults.push({ kind: 'exists', on: /^POST /, times: 1, record: ['A', 'other.base.win', '192.0.2.5'] });
  assert.deepEqual(keep(await d.ensureCname('other', TARGET)), { ok: false, problem: 'taken' });
  // The POST fails and nothing is there after it: the POST's problem.
  w.clear().fault('fail', { on: /^POST / });
  assert.deepEqual(keep(await d.ensureCname('third', TARGET)), { ok: false, problem: 'unreachable', codes: [10001], unsure: true });
  // The POST is refused: said so, and no read-back.
  w.received.length = 0;
  w.clear().fault('refuse', { on: /^POST / });
  assert.deepEqual(keep(await d.ensureCname('fourth', TARGET)), { ok: false, problem: 'refused' });
  assert.deepEqual(w.received.map((r) => r.method), ['GET', 'POST']);
  // The POST is made but the read-back fails: unknown, and unsure.
  w.clear();
  let n = 0;
  w.onCall = (line) => { if (/^GET .*name=fifth/.test(line) && ++n === 2) w.faults.push({ kind: 'fail', on: /^GET .*name=fifth/, times: 1 }); };
  assert.deepEqual(keep(await d.ensureCname('fifth', TARGET)), { ok: false, problem: 'unknown', cause: 'unreachable', unsure: true });
});

test('check(): the zone a page at a time, its wildcard, proxied records and foreign names', async () => {
  w.pageSize = 2;
  let d = on();
  let got = keep(await d.check());
  assert.deepEqual(got, { ok: true, count: 6, apex: true, wildcard: false, proxiedRender: 0, foreign: 0 });
  assert.deepEqual(w.received.map((r) => r.path), [1, 2, 3].map((p) => `/zones/${ZONE}/dns_records?per_page=100&page=${p}`), 'three pages of two');
  // A wildcard, and two records that point at Render through the proxy.
  w.add('CNAME', '*.base.win', 'base.win');
  w.add('CNAME', 'riverton.base.win', TARGET, true);
  w.add('CNAME', 'a.b.base.win', 'base-win-b.onrender.com.', true);
  w.add('CNAME', 'quiet.base.win', 'base-win-q.onrender.com', false);
  got = keep(await d.check());
  assert.deepEqual(got, { ok: true, count: 10, apex: true, wildcard: true, proxiedRender: 2, foreign: 0 });
  // Names outside base.win: not base.win's zone.
  w.add('A', 'example.org', '192.0.2.9');
  assert.deepEqual(keep(await d.check()), { ok: false, problem: 'not-base-win', count: 11, foreign: 1 });
  // No record named base.win: not base.win's zone either.
  w.records = w.records.filter((r) => r.name !== 'base.win' && r.name !== 'example.org');
  assert.equal((await d.check()).problem, 'not-base-win');
  // More than ten pages: not read.
  w.records = w.reset().records;
  w.pageSize = 2;
  for (let i = 0; i < 20; i += 1) w.add('CNAME', `n${i}x.base.win`, 'base.win');
  assert.deepEqual(await d.check(), { ok: false, problem: 'too-many' });
  assert.equal(w.received.filter((r) => /page=11/.test(r.path)).length, 0, 'never an eleventh page');
  // A page that fails.
  w.pageSize = null;
  w.clear().fault('fail', { on: /page=1$/ });
  assert.deepEqual(keep(await d.check()), { ok: false, problem: 'unreachable', status: 500, codes: [10001] });
  w.clear().fault('refuse');
  assert.deepEqual(keep(await d.check()), { ok: false, problem: 'refused' });
  w.clear();
  d = on();
  assert.equal((await d.check()).ok, true);
});

test('labels(): the first labels under base.win, kept ten minutes; the last good set when a read fails', async () => {
  w.add('CNAME', '*.base.win', 'base.win');
  w.add('CNAME', 'a.b.base.win', 'base.win');
  w.add('TXT', '_acme-challenge.riverton.base.win', 'x');
  w.add('CNAME', 'riverton.base.win', TARGET);
  w.add('TXT', '_x.base.win', 'y');
  const realNow = Date.now;
  try {
    const d = on();
    // Never read: a failure is a failure.
    w.fault('fail');
    assert.deepEqual(keep(await d.labels()), { ok: false, problem: 'unreachable' });
    const got = keep(await d.labels());
    assert.equal(got.ok, true);
    assert.equal(got.stale, undefined);
    assert.deepEqual([...got.labels].sort(), ['b', 'ops', 'riverton', 'staging', 'www']);
    // Kept: no second read inside ten minutes.
    w.received.length = 0;
    w.add('CNAME', 'newer.base.win', TARGET);
    assert.ok(!(await d.labels()).labels.has('newer'));
    assert.equal(w.received.length, 0);
    // After ten minutes it reads again.
    Date.now = () => realNow() + 11 * 60_000;
    assert.ok((await d.labels()).labels.has('newer'));
    // A read that fails: the last good set, marked stale.
    Date.now = () => realNow() + 22 * 60_000;
    w.fault('fail');
    const stale = keep(await d.labels());
    assert.equal(stale.ok, true);
    assert.equal(stale.stale, true);
    assert.ok(stale.labels.has('newer') && stale.labels.has('riverton'));
    // Changing the answer doesn't change what is kept.
    stale.labels.add('mine');
    Date.now = () => realNow() + 23 * 60_000;
    w.fault('fail');
    assert.ok(!(await d.labels()).labels.has('mine'));
  } finally { Date.now = realNow; }
});

test('the token goes in one header, and nowhere else: not a path, a body, an answer or a problem', async () => {
  const d = on();
  await d.ensureCname('riverton', TARGET);
  await d.check();
  await d.labels();
  w.fault('refuse', { times: 3 });
  keep(await d.check());
  keep(await d.lookup('riverton'));
  keep(await d.ensureCname('other', TARGET));
  w.clear();
  assert.ok(w.received.length >= 6);
  for (const r of w.received) {
    assert.equal(r.auth, `Bearer ${TOKEN}`, 'the one header');
    const rest = { ...r.headers };
    delete rest.authorization;
    assert.ok(!JSON.stringify([r.path, r.body, rest]).includes(TOKEN), 'and only there');
    assert.equal(r.headers['user-agent'], 'base.win-control-centre');
  }
  const all = answers.join('\n');
  assert.ok(answers.length > 20);
  assert.ok(!all.includes(TOKEN), 'no answer holds the token');
  assert.ok(!all.includes(CF_WORDS), 'no answer holds Cloudflare’s own words');
  assert.ok(!all.includes('Authentication error') && !all.includes('already exists'));
  assert.deepEqual(w.forbidden, []);
  // The calls are exactly these.
  assert.deepEqual(DNS_CALLS, {
    records: ['GET', '/zones/{zone}/dns_records?name={name}&per_page=20'],
    page: ['GET', '/zones/{zone}/dns_records?per_page=100&page={page}'],
    addCname: ['POST', '/zones/{zone}/dns_records'],
  });
  // A client with a fetch that throws: no error escapes, and no word of it.
  const thrower = makeDns({ fetchImpl: async () => { throw new Error(`boom ${TOKEN}`); } });
  const got = await thrower.ensureCname('riverton', TARGET);
  assert.deepEqual(got, { ok: false, problem: 'unknown', cause: 'unreachable' });
  assert.ok(!JSON.stringify(await thrower.check()).includes(TOKEN));
});

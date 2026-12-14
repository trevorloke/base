// Add its address with base.win's DNS in Cloudflare, over the stand-ins for
// Render and Cloudflare: off, nothing is asked of Cloudflare; on, Render's
// add first and, only once Render's own list for that service shows the
// address, one CNAME, in that order; an add Render refuses leaves
// Cloudflare unasked and no record made; a name that points somewhere else
// gets no record, and the one there is left as it was; our own record
// already there makes no second one. The log says which, and holds no
// token. Check Render’s answers reads the zone too.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rig, ADDR } from './render-rig.mjs';
import { fakeWorld, IDS } from './fake-render.mjs';
import { startFakeCloudflare, dnsEnv, noDnsEnv, TOKEN, ZONE, CF_WORDS } from './fake-cloudflare.mjs';
import { wordsFor } from '../words.mjs';

const cf = await startFakeCloudflare();
after(() => { noDnsEnv(); delete process.env.OPS_ALLOW_LOCAL; return cf.close(); });
const ZONE_PATH = `/zones/${ZONE}/dns_records`;

// Every call to either stand-in, in the order made.
const watch = (r) => {
  const order = [];
  const send = r.world.send;
  r.world.send = (method, path, ...rest) => { order.push(`render ${method} ${path}`); return send(method, path, ...rest); };
  cf.world.onCall = (line) => order.push(`cloudflare ${line}`);
  return order;
};
// Two clients made with New campaign, at their own Render services, each
// connected: riverton and lakeside (names Add its address may make a
// record for), and the rig's a (too short a name for one).
let A_SVC;
let B_SVC;
const twoClients = async () => {
  const world = fakeWorld();
  A_SVC = `/services/${world.addClient('riverton').id}`;
  B_SVC = `/services/${world.addClient('lakeside').id}`;
  const r = await rig({ world, campaigns: ['sample', 'a'], fresh: ['riverton', 'lakeside'] });
  for (const name of ['riverton', 'lakeside']) {
    r.health[name] = r.answer(name);
    const res = await r.b.post(`/c/${name}/setup`, { server_url: ADDR[name] });
    assert.equal(res.status, 303);
  }
  await r.connect('riverton', 'lakeside', 'a');
  return r;
};
const lastPayload = async (r, action) => (await r.log(action)).at(-1).payload;

test('off: Add its address asks Cloudflare nothing, and says to add the record at the registrar', async () => {
  noDnsEnv();
  const r = await twoClients();
  cf.world.reset();
  const asked = await r.ask('riverton', 'domain');
  assert.ok(asked.body.replace(/\s+/g, ' ').includes('Adds riverton.base.win to base-win-riverton. Then, where base.win’s domain is registered, add a CNAME named riverton pointing at base-win-riverton.onrender.com.'));
  assert.doesNotMatch(asked.body, /Cloudflare/);
  r.mark();
  const res = await r.b.post('/c/riverton/render/domain', { job: asked.job, code: await r.code() });
  assert.equal(res.status, 303);
  assert.deepEqual(r.writes().map((c) => [c.method, c.path, c.body]), [['POST', `${A_SVC}/custom-domains`, { name: 'riverton.base.win' }]]);
  assert.deepEqual(cf.world.received, [], 'nothing asked of Cloudflare');
  const start = await lastPayload(r, 'render.start');
  assert.equal(start.dns, 'off');
  assert.equal(wordsFor('render.start', start), 'Asked Render to add riverton.base.win');
  const result = await lastPayload(r, 'render.result');
  assert.equal(result.dns, 'off');
  assert.equal(wordsFor('render.result', result), 'Render did it');
  // Check Render’s answers: one grey line.
  const check = (await r.b.post('/render/check', {}));
  const body = (await check.text()).replace(/\s+/g, ' ');
  assert.match(body, /<p class="oc-help">Cloudflare: not set up\. Addresses are added at the registrar by hand\.<\/p>/);
  assert.deepEqual(cf.world.received, []);
  // A token with no zone is still off.
  process.env.CLOUDFLARE_DNS_TOKEN = TOKEN;
  assert.match((await (await r.b.post('/render/check', {})).text()), /Cloudflare: not set up/);
  assert.deepEqual(cf.world.received, []);
  noDnsEnv();
});

test('on: Render’s add first, then one CNAME once Render lists the address; an add Render refuses leaves Cloudflare unasked; a taken name gets no record; our record already there makes no second one', async () => {
  const r = await twoClients();
  cf.world.reset();
  dnsEnv(cf.base);
  const order = watch(r);
  const B_ID = B_SVC.split('/')[2];

  // The page says the record is made too, and in which order.
  let asked = await r.ask('riverton', 'domain');
  let words = asked.body.replace(/\s+/g, ' ');
  assert.ok(words.includes('base.win’s DNS is in Cloudflare, so Add its address makes the DNS record too.'));
  assert.ok(words.includes('First riverton.base.win is added to base-win-riverton in Render. If Render refuses it, no DNS record is made.'));
  assert.ok(words.includes('Then a CNAME named riverton pointing at base-win-riverton.onrender.com, DNS only, unless it is there already. A record is never changed or removed: if the name points somewhere else, none is made.'));
  assert.ok(words.indexOf('First riverton.base.win is added') < words.indexOf('Then a CNAME named riverton'));
  assert.doesNotMatch(words, /where base\.win’s domain is registered/);
  assert.deepEqual(cf.world.received, [], 'asking makes no call to Cloudflare');
  // A wrong code: nothing is asked of either.
  r.mark();
  let res = await r.b.post('/c/riverton/render/domain', { job: asked.job, code: '000000' });
  assert.equal(res.status, 401);
  assert.match(await res.text(), /base\.win’s DNS is in Cloudflare/);
  assert.deepEqual(r.writes(), []);
  assert.deepEqual(cf.world.received, []);
  order.length = 0;
  res = await r.b.post('/c/riverton/render/domain', { job: asked.job, code: await r.code() });
  assert.equal(res.status, 303);
  assert.deepEqual(cf.world.posts().map((x) => x.body), [{ type: 'CNAME', name: 'riverton.base.win', content: 'base-win-riverton.onrender.com', proxied: false, ttl: 1, comment: 'base.win control centre' }]);
  const cfFirst = order.findIndex((x) => x.startsWith('cloudflare '));
  const cfPost = order.indexOf(`cloudflare POST ${ZONE_PATH}`);
  const renderAdd = order.indexOf(`render POST ${A_SVC}/custom-domains`);
  assert.ok(renderAdd >= 0 && cfPost > renderAdd, `Render first, then the record: ${order.join(' | ')}`);
  // Render's own list for this service is read again after the add, and Cloudflare hears nothing of the name until it has been.
  const listRead = order.findIndex((x, i) => i > renderAdd && x.startsWith(`render GET ${A_SVC}/custom-domains`));
  assert.ok(listRead > renderAdd && listRead < cfFirst, `Render’s list is read after the add and before anything is asked of Cloudflare: ${order.join(' | ')}`);
  assert.deepEqual(order.filter((x) => x.startsWith('cloudflare')), [
    `cloudflare GET ${ZONE_PATH}?name=riverton.base.win&per_page=20`, `cloudflare POST ${ZONE_PATH}`, `cloudflare GET ${ZONE_PATH}?name=riverton.base.win&per_page=20`,
  ]);
  assert.deepEqual(r.writes().map((c) => [c.method, c.path, c.body]), [['POST', `${A_SVC}/custom-domains`, { name: 'riverton.base.win' }]]);
  let start = await lastPayload(r, 'render.start');
  assert.equal(start.dns, 'after');
  assert.equal(wordsFor('render.start', start), 'Asked Render to add riverton.base.win, then make its DNS record in Cloudflare');
  // (A line from a release that made the record first keeps its own words.)
  assert.equal(wordsFor('render.start', { ...start, dns: 'ask' }), 'Asked Render to add riverton.base.win, after its DNS record in Cloudflare');
  let result = await lastPayload(r, 'render.result');
  assert.deepEqual([result.ok, result.dns], [true, 'made']);
  assert.equal(wordsFor('render.result', result), 'Render did it (DNS record made in Cloudflare)');
  assert.match((await r.page('/c/riverton/render')).body, /Render did it, and the DNS record is in Cloudflare\. The address works once Render has checked it\./);

  // Render refuses the add (the name is on some other service there): Cloudflare is asked nothing, and no record is made.
  r.world.domains['srv-somewhere-else-000000'] = [{ name: 'lakeside.base.win', verificationStatus: 'unverified' }];
  asked = await r.ask('lakeside', 'domain');
  r.mark();
  let seen = cf.world.received.length;
  res = await r.b.post('/c/lakeside/render/domain', { job: asked.job, code: await r.code() });
  assert.equal(res.status, 303);
  assert.deepEqual(r.writes().map((c) => [c.method, c.path]), [['POST', `${B_SVC}/custom-domains`]]);
  assert.deepEqual(cf.world.received.slice(seen).map((x) => `${x.method} ${x.path}`), [], 'Cloudflare was asked nothing: no POST, and no look at the name');
  assert.deepEqual(cf.world.at('lakeside.base.win'), [], 'no record');
  assert.deepEqual(r.world.domains[B_ID], [], 'not on its own service');
  result = await lastPayload(r, 'render.result');
  assert.deepEqual([result.ok, result.dns, result.step, result.status], [false, 'none', 'add', 409]);
  assert.equal(wordsFor('render.result', result), 'Render didn’t do it (answer 409). No DNS record was made');
  let page = await r.page('/c/lakeside/render');
  assert.match(page.body, /Render didn’t do it \(answer 409\)\. No DNS record was made\./);
  let job = (await r.jobs('lakeside')).at(-1);
  assert.deepEqual([job.state, job.problem], ['failed', '409']);
  r.again();
  // No answer from Render to the add: no record on a guess either.
  delete r.world.domains['srv-somewhere-else-000000'];
  r.world.refuse(503, { on: /POST .*\/custom-domains$/ });
  asked = await r.ask('lakeside', 'domain');
  r.mark();
  seen = cf.world.received.length;
  res = await r.b.post('/c/lakeside/render/domain', { job: asked.job, code: await r.code() });
  assert.equal(res.status, 303);
  assert.equal(cf.world.received.length, seen, 'Cloudflare was asked nothing');
  result = await lastPayload(r, 'render.result');
  assert.deepEqual([result.ok, result.dns, result.step, result.unsure], [false, 'none', 'add', true]);
  assert.equal(wordsFor('render.result', result), 'No answer from Render. No DNS record was made');
  r.world.up();
  // Render says it added it, but its list for the service doesn't show it: no record.
  const send = r.world.send;
  r.world.send = async (method, path, ...rest) => {
    const out = await send(method, path, ...rest);
    if (method === 'POST' && path === `${B_SVC}/custom-domains`) r.world.domains[B_ID].length = 0;
    return out;
  };
  asked = await r.ask('lakeside', 'domain');
  r.mark();
  seen = cf.world.received.length;
  res = await r.b.post('/c/lakeside/render/domain', { job: asked.job, code: await r.code() });
  r.world.send = send;
  assert.equal(res.status, 303);
  assert.equal(cf.world.received.length, seen, 'Cloudflare was asked nothing');
  result = await lastPayload(r, 'render.result');
  assert.deepEqual([result.ok, result.dns, result.step, result.problem], [false, 'none', 'read-back', 'not-read-back']);
  assert.equal(cf.world.posts().length, 1, 'still the one record, riverton’s');

  r.again();
  // Taken: lakeside.base.win points somewhere else. Render has the address by then; no record is made, and the one there is left as it was.
  cf.world.add('A', 'lakeside.base.win', '192.0.2.77');
  asked = await r.ask('lakeside', 'domain');
  r.mark();
  const posts = cf.world.posts().length;
  res = await r.b.post('/c/lakeside/render/domain', { job: asked.job, code: await r.code() });
  assert.equal(res.status, 303);
  assert.deepEqual(r.writes().map((c) => [c.method, c.path]), [['POST', `${B_SVC}/custom-domains`]]);
  assert.equal(cf.world.posts().length, posts, 'no record made');
  assert.deepEqual(cf.world.at('lakeside.base.win').map((x) => [x.type, x.content]), [['A', '192.0.2.77']], 'the record there is left as it was');
  page = await r.page('/c/lakeside/render');
  assert.match(page.body, /lakeside\.base\.win already has a DNS record that points somewhere else\. Render has the address; no DNS record was made\. Press Check the address again to try the record again\./);
  result = await lastPayload(r, 'render.result');
  assert.deepEqual([result.ok, result.dns, result.step, result.problem], [false, 'not-made', 'dns', 'dns-taken']);
  assert.equal(wordsFor('render.result', result), 'Render has the address. Its DNS record wasn’t made: the name already has a DNS record that points somewhere else');
  // (A line from a release that made the record first keeps its own words.)
  assert.equal(wordsFor('render.result', { ...result, dns: 'failed' }), 'Didn’t make the DNS record: the name already has a DNS record that points somewhere else. Render was asked nothing');
  job = (await r.jobs('lakeside')).at(-1);
  assert.deepEqual([job.state, job.problem], ['failed', 'dns-taken']);

  r.again();
  // Our record already there (and the address not in Render yet): no second one, and Render's add goes ahead.
  cf.world.records = cf.world.records.filter((x) => x.name !== 'lakeside.base.win');
  cf.world.add('CNAME', 'lakeside.base.win', 'base-win-lakeside.onrender.com');
  r.world.domains[B_ID].length = 0;
  asked = await r.ask('lakeside', 'domain');
  r.mark();
  const before = cf.world.posts().length;
  res = await r.b.post('/c/lakeside/render/domain', { job: asked.job, code: await r.code() });
  assert.equal(res.status, 303);
  assert.equal(cf.world.posts().length, before, 'no POST');
  assert.deepEqual(r.writes().map((c) => [c.method, c.path, c.body]), [['POST', `${B_SVC}/custom-domains`, { name: 'lakeside.base.win' }]]);
  result = await lastPayload(r, 'render.result');
  assert.deepEqual([result.ok, result.dns], [true, 'there']);
  assert.equal(wordsFor('render.result', result), 'Render did it (its DNS record was already in Cloudflare)');

  r.again();
  // Check the address again: Render lists it, the record is looked at again, and nothing more is made.
  r.world.dnsReady = ['riverton.base.win'];
  asked = await r.ask('riverton', 'domain');
  assert.match(asked.body, /<h1>Check the address again<\/h1>/);
  words = asked.body.replace(/\s+/g, ' ');
  assert.ok(words.includes('riverton.base.win is on base-win-riverton in Render already.'));
  assert.ok(words.includes('Then Render is asked to check riverton.base.win again.'));
  r.mark();
  const n = cf.world.posts().length;
  res = await r.b.post('/c/riverton/render/domain', { job: asked.job, code: await r.code() });
  assert.deepEqual(r.writes().map((c) => [c.method, c.path]), [['POST', `${A_SVC}/custom-domains/riverton.base.win/verify`]]);
  assert.equal(cf.world.posts().length, n);
  assert.equal((await lastPayload(r, 'render.result')).dns, 'there');

  r.again();
  // Cloudflare refuses the token (Render lists lakeside's address already): no record, and Render is asked to check nothing.
  cf.world.fault('refuse', { times: Infinity });
  cf.world.records = cf.world.records.filter((x) => x.name !== 'lakeside.base.win');
  asked = await r.ask('lakeside', 'domain');
  r.mark();
  res = await r.b.post('/c/lakeside/render/domain', { job: asked.job, code: await r.code() });
  assert.deepEqual(r.writes(), []);
  page = await r.page('/c/lakeside/render');
  assert.match(page.body, /Cloudflare refused base\.win’s DNS token: make a new one \(README, “base\.win’s DNS”\)\. Render has the address; no DNS record was made\./);
  assert.equal((await lastPayload(r, 'render.result')).dns, 'not-made');
  cf.world.clear();

  // A name the control centre makes no record for (a: too short): by hand, as before.
  asked = await r.ask('a', 'domain');
  assert.ok(asked.body.replace(/\s+/g, ' ').includes('Then, where base.win’s domain is registered, add a CNAME named a pointing at base-win-a.onrender.com.'));
  seen = cf.world.received.length;
  r.mark();
  res = await r.b.post('/c/a/render/domain', { job: asked.job, code: await r.code() });
  assert.equal(res.status, 303);
  assert.equal(cf.world.received.length, seen, 'nothing asked of Cloudflare');
  assert.deepEqual(r.writes().map((c) => [c.method, c.path, c.body]), [['POST', `/services/${IDS.a}/custom-domains`, { name: 'a.base.win' }]]);
  assert.deepEqual([(await lastPayload(r, 'render.start')).dns, (await lastPayload(r, 'render.result')).dns], ['off', 'off']);

  // The token is in Cloudflare's header and nowhere here.
  assert.ok(cf.world.received.every((x) => x.auth === `Bearer ${TOKEN}`));
  const rows = JSON.stringify([(await r.db.query('select * from ops_log')).rows, (await r.db.query('select * from render_jobs')).rows]);
  assert.ok(!rows.includes(TOKEN) && !rows.includes(CF_WORDS));
  assert.ok(!rows.includes('192.0.2.77'), 'nor a record found there');
  assert.deepEqual(cf.world.forbidden, []);
  cf.world.onCall = null;
  noDnsEnv();
});

test('the page said whether a record would be made: if that changed before the press, nothing is asked of anyone', async () => {
  const r = await twoClients();
  cf.world.reset();
  // Asked with Cloudflare off, pressed once it is on: an old page.
  noDnsEnv();
  process.env.OPS_ALLOW_LOCAL = '1';
  let asked = await r.ask('riverton', 'domain');
  assert.doesNotMatch(asked.body, /Cloudflare/);
  dnsEnv(cf.base);
  r.mark();
  let res = await r.b.post('/c/riverton/render/domain', { job: asked.job, code: await r.code() });
  assert.equal(res.status, 409);
  assert.match(await res.text(), /That page is old\. Start again\./);
  assert.deepEqual(r.writes(), [], 'nothing asked of Render');
  assert.deepEqual(cf.world.received, [], 'nothing asked of Cloudflare');
  assert.equal((await r.log('render.denied')).at(-1).payload.problem, 'old');
  assert.equal((await r.jobs('riverton')).at(-1).state, 'failed', 'that page can’t be pressed again');
  // Pressed again: still old.
  res = await r.b.post('/c/riverton/render/domain', { job: asked.job, code: await r.code() });
  assert.equal(res.status, 409);
  assert.deepEqual(r.writes(), []);
  assert.deepEqual(cf.world.received, []);
  // Asked with it on, pressed once it is off: old too, and Render isn't asked to add an address with no record.
  asked = await r.ask('riverton', 'domain');
  assert.match(asked.body, /base\.win’s DNS is in Cloudflare/);
  noDnsEnv();
  r.mark();
  res = await r.b.post('/c/riverton/render/domain', { job: asked.job, code: await r.code() });
  assert.equal(res.status, 409);
  assert.deepEqual(r.writes(), []);
  assert.deepEqual(cf.world.received, []);
  // The same on both sides: it goes ahead as usual.
  dnsEnv(cf.base);
  asked = await r.ask('riverton', 'domain');
  r.mark();
  res = await r.b.post('/c/riverton/render/domain', { job: asked.job, code: await r.code() });
  assert.equal(res.status, 303);
  assert.equal(cf.world.posts().length, 1);
  assert.equal(r.writes().length, 1);
  // No answer at all after render.start: the log says no answer from Render, not that Render was asked nothing.
  assert.equal(wordsFor('render.result', { what: 'domain', host: 'riverton.base.win', dns: 'ask', ok: false, unsure: true, step: 'none', problem: 'error' }), 'No answer from Render');
  noDnsEnv();
});

test('Check Render’s answers reads base.win’s DNS: the count, records through the proxy, a wildcard, a problem', async () => {
  const r = await rig({ campaigns: ['sample'] });
  cf.world.reset();
  dnsEnv(cf.base);
  const check = async () => (await (await r.b.post('/render/check', {})).text()).replace(/\s+/g, ' ');
  let body = await check();
  assert.match(body, /<h2>base\.win’s DNS<\/h2>/);
  assert.match(body, /oc-ok"[^>]*>Cloudflare: reads base\.win’s DNS \(6 records\)</);
  assert.match(body, /oc-ok"[^>]*>Every record that points at Render is DNS only</);
  assert.doesNotMatch(body, /wildcard/);
  assert.ok(cf.world.received.every((x) => x.method === 'GET'), 'it only reads');
  cf.world.add('CNAME', 'x.base.win', 'base-win-x.onrender.com', true);
  cf.world.add('CNAME', 'y.base.win', 'base-win-y.onrender.com', true);
  cf.world.add('CNAME', '*.base.win', 'base.win');
  body = await check();
  assert.match(body, /oc-ok"[^>]*>Cloudflare: reads base\.win’s DNS \(9 records\)</);
  assert.match(body, /oc-danger"[^>]*>2 records that point at Render go through Cloudflare’s proxy\. Set them to DNS only\.</);
  assert.match(body, /oc-warn"[^>]*>base\.win has a wildcard record \(\*\.base\.win\)\. Names are checked one by one\.</);
  cf.world.add('A', 'example.org', '192.0.2.1');
  assert.match(await check(), /oc-danger"[^>]*>This Cloudflare zone isn’t base\.win’s alone: check CLOUDFLARE_ZONE_ID\.</);
  cf.world.fault('refuse');
  assert.match(await check(), /oc-danger"[^>]*>Cloudflare refused base\.win’s DNS token: make a new one \(README, “base\.win’s DNS”\)\.</);
  assert.ok(cf.world.received.every((x) => x.method === 'GET'));
  // The check's log line is as before: Cloudflare doesn't open or close Make it in Render.
  assert.deepEqual(Object.keys((await r.log('render.check')).at(-1).payload).sort(), ['make', 'ok', 'owner', 'pool', 'shapes', 'small']);
  noDnsEnv();
});

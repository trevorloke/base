// A new sign-up's own address, added by itself (signup-address.mjs, and
// step 7 of signup-runner.mjs), over the stand-ins for Render and
// Cloudflare, with HQ's desk a stand-in on 127.0.0.1 and ready servers
// made by the real press and given out by the real claim:
//   No Cloudflare settings, or the setting off: nothing is asked of
//     Cloudflare or Render, and the Sign-ups page says the step by hand
//     (with Cloudflare set up, the press alone: it makes the record too).
//   As it ships, the setting is off: only an operator's press, with a
//     code, turns it on, and a start never does.
//   On: Render's add first; only once Render's own list for the sign-up's
//     service shows the address, one CNAME for <name>.base.win at its own
//     Render host, DNS only; then Render's check until it confirms.
//   Render refuses the address (held somewhere else, say): no record is
//     made, Cloudflare is asked nothing, and it needs you.
//   Refused: any campaign but a self-serve one whose link went out in the
//     last day, not connected, at a name a record may be made for.
//   Limits: six sign-ups a round, six sign-ups' adds an hour, one step
//     at a time.
//   A record that points somewhere else: needs you, no record made or
//     changed.
//   Cloudflare down: tried again, ten times, then needs you; sales aren't
//     paused and HQ isn't told of a problem.
//   Render lists it already: checked, not added again. A step that stopped
//     half-way, two rounds at once, a restart: no record or address twice.
//   Render confirmed it, but it hasn't answered a day on: needs you, from
//     rows alone; sales aren't paused and HQ isn't told of a problem.
//   Try the address again: once, with a code, on the log.
//   The names HQ is told are taken include the zone's own.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { rig } from './render-rig.mjs';
import { startFakeCloudflare, dnsEnv, noDnsEnv, TOKEN, ZONE, CF_WORDS } from './fake-cloudflare.mjs';
import { fakeHq, closeAll } from './fake-signup.mjs';

process.env.OPS_ALLOW_LOCAL = '1';
const cf = await startFakeCloudflare();
after(async () => { noDnsEnv(); delete process.env.OPS_ALLOW_LOCAL; await closeAll(); await cf.close(); });
const { makeRunner, forgetAll, ADDRESS_TRIES, ADDRESS_WAITS_S } = await import('../signup-runner.mjs');
const { claim } = await import('../signup-claim.mjs');
const { ADDRESS_LIMITS } = await import('../signup-address.mjs');
const { createCampaign } = await import('../campaigns.mjs');
const { sharedDns, labelOk } = await import('../dns-api.mjs');
const { appendLog, verifyLog } = await import('../log.mjs');
const { wordsFor, addressProblem } = await import('../words.mjs');
const { openDb } = await import('../db.mjs');
// What runs at every start.
const SCHEMA = readFileSync(new URL('../db.sql', import.meta.url), 'utf8');

const flat = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const id = () => randomBytes(16).toString('base64url');
// Over the wire (npm run test:platform:pg) each file shares one database,
// and the next test's fresh start removes every campaign: the sign-up
// rows, which name campaigns, go first, and the settings go back.
const tidy = (t, db) => t.after(async () => {
  if (process.env.DATABASE_URL) await db.exec("delete from selfserve; delete from signup_actions; update signup_settings set mode = 'off', per_day = 0, total = 0, auto_address = false, breaker_at = null, resumed_at = null, lease_by = null, lease_until = null where id = 1");
});
// The runner's health checks (a sign-up's own address, for the watch): by origin.
const health = new Map();
const fetcher = async (url) => {
  const h = health.get(new URL(url).origin);
  if (!h) { const e = new Error('ECONNREFUSED'); e.name = 'ECONNREFUSED'; throw e; }
  return { status: 200, ms: 3, body: JSON.stringify(h) };
};
// n ready servers made by the press, each answering as a ready server
// that waits for base.win's signed set-up, pinned as the poller pins.
const readyServers = async (r, n) => {
  if (!(await r.env('sample'))?.render_service) await r.connect('sample');
  assert.equal((await r.b.post('/render/check', {})).status, 200);
  const names = [];
  for (let i = 0; i < n; i += 1) {
    r.again();
    assert.equal((await r.b.post('/c/_pool/render/pool', { plan: 'small', code: await r.code() })).status, 303);
    const name = (await r.db.query("select name from campaigns where kind = 'pool' and not (name = any($1::text[])) order by created_at desc limit 1", [names])).rows[0].name;
    const origin = (await r.env(name)).server_url;
    r.serve(origin, { ...r.readyAnswer(origin), bootstrap: 'signed' });
    assert.equal((await r.b.post(`/c/${name}/check-now`, {})).status, 303);
    assert.ok((await r.env(name)).instance, `${name} is pinned`);
    names.push(name);
  }
  return names;
};

// A sign-up given its server under a name the claim now turns away (one
// base.win keeps in its DNS): the rows the claim made for it then, the
// ready server's four values moved to the new campaign.
const claimedBefore = async (db, { signupId, slug, orgName, kind, paidAt, readyNames }) => {
  assert.deepEqual(await claim(db, { signupId, slug, orgName, kind, paidAt, readyNames }), { ok: false, why: 'taken' }, `the claim turns ${slug} away`);
  return db.transaction(async (tx) => {
    const pool = readyNames[0];
    const env = (await tx.query("select server_url, instance, instance_at, render_service, render_db from environments where campaign = $1 and env = 'production'", [pool])).rows[0];
    await tx.query("update environments set server_url = null, instance = null, instance_at = null, render_service = null, render_db = null where campaign = $1 and env = 'production'", [pool]);
    await tx.query('update campaigns set archived_at = now() where name = $1', [pool]);
    await createCampaign(tx, { name: slug, display: orgName, kind: 'client', values: {}, serverUrl: env.server_url, operatorId: null, action: 'signup.claim', payload: { slug, pool, signup_id: signupId } });
    await tx.query("update environments set instance = $2, instance_at = $3, render_service = $4, render_db = $5 where campaign = $1 and env = 'production'", [slug, env.instance, env.instance_at, env.render_service, env.render_db]);
    await tx.query('update campaigns set selfserve = true where name = $1', [slug]);
    await tx.query("insert into selfserve (signup_id, campaign, pool, kind, state, paid_at) values ($1, $2, $3, $4, 'claimed', $5)", [signupId, slug, pool, kind, paidAt]);
    return { ok: true, campaign: slug };
  });
};

// A control centre with its operator, HQ's desk at a stand-in, and one
// sign-up for each name: given a ready server by the real claim, its link
// sent (in rows: the set-up itself is the runner's own tests'), its own
// address not connected. dns: whether a Cloudflare token and zone are set.
const start = async (t, { slugs = ['riverton'], dns = true, campaigns = ['sample'] } = {}) => {
  forgetAll();
  health.clear();
  // A new Cloudflare client and a fresh zone: nothing kept from the test before.
  noDnsEnv();
  sharedDns();
  cf.world.reset();
  const r = await rig({ campaigns });
  tidy(t, r.db);
  // "Add addresses by themselves" ships off: on here as if an operator had turned it on (two tests below do, by the press).
  await r.db.query("update signup_settings set mode = 'off', per_day = 0, total = 0, auto_address = true, breaker_at = null, resumed_at = null, lease_by = null, lease_until = null where id = 1");
  const pools = slugs.length ? await readyServers(r, slugs.length) : [];
  process.env.OPS_ALLOW_LOCAL = '1';
  const hq = await fakeHq();
  await r.db.query("update environments set server_url = $1 where campaign = 'hq'", [hq.origin]);
  const ups = {};
  for (const [i, slug] of slugs.entries()) {
    const signup = id();
    const given = { signupId: signup, slug, orgName: `${slug[0].toUpperCase()}${slug.slice(1)} Example Society`, kind: 'organization', paidAt: new Date(), readyNames: [pools[i]] };
    // A name no DNS record may be made for is given no server by the claim: its rows are made as an earlier release's claim made them.
    const got = labelOk(slug) ? await claim(r.db, given) : await claimedBefore(r.db, given);
    assert.deepEqual([got.ok, got.campaign], [true, slug]);
    await r.db.query("update selfserve set state = 'reported', bootstrapped_at = now(), reported_at = now() + make_interval(secs => $2) where signup_id = $1", [signup, i]);
    const env = await r.env(slug);
    ups[slug] = { slug, signup, origin: env.server_url, host: new URL(env.server_url).hostname, svc: env.render_service, instance: env.instance };
  }
  if (dns) dnsEnv(cf.base);
  r.mark();
  const w = {
    r, db: r.db, hq, ups, one: ups[slugs[0]],
    runner: makeRunner({ db: r.db, me: 'runner-one', fetcher, address: r.app.address }),
    row: async (slug = slugs[0]) => (await r.db.query('select * from selfserve where campaign = $1', [slug])).rows[0],
    // Every sign-up's next step is due now (as if its 30 seconds had gone by).
    due: () => r.db.query("update selfserve set address_next_at = now() - interval '1 second' where address_next_at is not null"),
    set: (s) => r.db.query(`update signup_settings set ${Object.keys(s).map((k, i) => `${k} = $${i + 1}`).join(', ')} where id = 1`, Object.values(s)),
    // The log's lines about addresses, in order.
    lines: async () => (await r.db.query("select action, campaign, operator_id, payload from ops_log where action in ('signup.address', 'signup.address-again', 'signup.auto-address') order by seq")).rows,
    steps: async (slug = slugs[0]) => (await r.db.query("select payload from ops_log where action = 'signup.address' and campaign = $1 order by seq", [slug])).rows.map((l) => `${l.payload.step} ${l.payload.result}`),
    page: async () => { const p = await r.page('/signups'); assert.equal(p.status, 200); return flat(p.body); },
    // Is Try the address again offered?
    againOffered: async () => (await r.page('/signups')).body.includes('action="/signups/address-again"'),
    // What Render was asked to change since mark(), and what Cloudflare was asked to make.
    renderWrites: () => r.writes().map((c) => `${c.method} ${c.path}`),
    posts: () => cf.world.posts().map((x) => x.body),
    // Run fn; neither Render nor Cloudflare may be asked anything by it.
    quiet: async (fn, why) => {
      const from = r.world.calls.length;
      const n = cf.world.received.length;
      const out = await fn();
      assert.deepEqual(r.world.calls.slice(from).map((c) => `${c.method} ${c.path}`), [], `${why}: nothing asked of Render`);
      assert.deepEqual(cf.world.received.slice(n).map((c) => `${c.method} ${c.path}`), [], `${why}: nothing asked of Cloudflare`);
      return out;
    },
  };
  return w;
};
const addOf = (u) => `POST /services/${u.svc}/custom-domains`;
const checkOf = (u) => `POST /services/${u.svc}/custom-domains/${u.slug}.base.win/verify`;
const recordFor = (u) => ({ type: 'CNAME', name: `${u.slug}.base.win`, content: u.host, proxied: false, ttl: 1, comment: 'base.win control centre' });
const ROUND_KEYS = ['ran', 'ready', 'capacity', 'pushed', 'claimed', 'setUp', 'watched'];
// The step by hand on a sign-up's card: without Cloudflare set up here, the
// press and then a DNS record added by hand; with it, the press alone
// (it makes the record too), and no host on the page.
const byHand = (u) => `Its address: press Add its address on ${u.slug}’s page, then add a DNS record: ${u.slug} CNAME ${u.host}`;
const byPress = (u) => `Its address: press Add its address on ${u.slug}’s page. That press makes its DNS record in Cloudflare too, so there is nothing to add by hand unless that page says so.`;
// Cloudflare set up here: the press alone, and never a record to add by hand or its host.
const pressAlone = (page, u, why) => {
  assert.ok(page.includes(byPress(u)), why);
  assert.ok(!page.includes('then add a DNS record') && !page.includes('CNAME') && !page.includes(u.host) && !page.includes('onrender.com'), `${why}: no record to add by hand, and no host`);
};
const secondsTo = (when) => Math.round((new Date(when) - Date.now()) / 1000);
// Nothing of Cloudflare's or Render's, and no host, in any line of the log.
const noSecrets = async (w) => {
  const all = JSON.stringify((await w.db.query("select * from ops_log where action like 'signup.%'")).rows);
  for (const never of [TOKEN, ZONE, CF_WORDS, 'SENTINEL', 'onrender.com', 'Bearer', ...Object.values(w.ups).flatMap((u) => [u.host, u.svc])]) assert.ok(!all.includes(never), `the log holds ${never}`);
};

test('no Cloudflare settings: nothing is asked of Cloudflare or Render, a round is as it was, and the Sign-ups page says the step by hand', async (t) => {
  const w = await start(t, { dns: false });
  const u = w.one;
  const out = await w.quiet(() => w.runner.round(), 'a round');
  assert.deepEqual(Object.keys(out), ROUND_KEYS, 'no address step in the round');
  assert.deepEqual(out.watched, [['riverton', 'not-yet']]);
  // Asked directly, the one thing the runner is handed says no, and asks nothing.
  const address = w.r.app.address;
  assert.deepEqual(Object.keys(address).sort(), ['add', 'check', 'labels']);
  assert.ok(Object.isFrozen(address));
  assert.deepEqual(await w.quiet(() => address.add('riverton'), 'add'), { ok: false, why: 'off' });
  assert.deepEqual(await w.quiet(() => address.check('riverton'), 'check'), { ok: false, why: 'off' });
  assert.equal(await w.quiet(() => address.labels(), 'labels'), null);
  // HQ is told the campaigns' names, as before.
  assert.deepEqual(w.hq.states.map((s) => s.taken), [(await w.db.query('select name from campaigns order by name')).rows.map((x) => x.name)]);
  // Nothing on the log, nothing on its row.
  assert.deepEqual(await w.lines(), []);
  const row = await w.row();
  assert.deepEqual([row.state, row.address_step, row.address_tries, row.address_at, row.address_next_at, row.address_problem, row.address_again_at], ['reported', null, 0, null, null, null, null]);
  // The page: the step by hand, as it was, and one line saying why.
  const page = await w.page();
  assert.ok(page.includes(byHand(u)), 'the step by hand');
  assert.ok(!page.includes('That press makes its DNS record'), 'without Cloudflare, the record is added by hand');
  assert.ok(page.includes('riverton Riverton Example Society · Organization Link sent: waiting for its own address Paid'), 'its card has no address line');
  assert.ok(page.includes('Add addresses by themselves: Cloudflare isn’t set up here, so each new address is added by hand.'));
  assert.doesNotMatch(page, /Address: |Turn it on|Turn it off|Try the address again/);
  // Turning it on or off here is refused, and changes nothing.
  w.r.again();
  const res = await w.quiet(async () => w.r.b.post('/signups/auto-address', { auto_address: 'off', code: await w.r.code() }), 'the change');
  assert.equal(res.status, 409);
  assert.match(flat(await res.text()), /Cloudflare isn’t set up here, so addresses are added by hand\. Nothing was changed\./);
  assert.equal((await w.db.query('select auto_address from signup_settings')).rows[0].auto_address, true);
  assert.deepEqual(await w.lines(), []);
  // A token with no zone is still no settings.
  process.env.CLOUDFLARE_DNS_TOKEN = TOKEN;
  forgetAll();
  assert.deepEqual(Object.keys(await w.quiet(() => w.runner.round(), 'a token alone')), ROUND_KEYS);
  noDnsEnv();
});

test('as it ships, off: with Cloudflare set up and nothing pressed, nothing is asked; a start never turns it on, and never undoes an operator’s choice', async (t) => {
  // A new database: off.
  const fresh = await openDb('');
  assert.equal((await fresh.query('select auto_address from signup_settings')).rows[0].auto_address, false);
  await fresh.close();
  // A database from before there was anything to turn on: its row holds "on", and nobody chose that.
  const w = await start(t);
  const u = w.one;
  const setting = async () => (await w.db.query('select auto_address from signup_settings')).rows[0].auto_address;
  assert.equal(await setting(), true);
  assert.deepEqual(await w.lines(), []);
  // The next start (db.sql runs at every start): off, though Cloudflare and Render are both set up.
  await w.db.exec(SCHEMA);
  assert.equal(await setting(), false);
  for (let i = 0; i < 2; i += 1) assert.deepEqual(Object.keys(await w.quiet(() => w.runner.round(), 'a round, nothing pressed')), ROUND_KEYS);
  assert.deepEqual(await w.quiet(() => w.r.app.address.add('riverton'), 'add'), { ok: false, why: 'off' });
  assert.deepEqual(await w.quiet(() => w.r.app.address.check('riverton'), 'check'), { ok: false, why: 'off' });
  assert.equal(await w.quiet(() => w.r.app.address.labels(), 'labels'), null);
  assert.deepEqual(w.posts(), []);
  assert.deepEqual(await w.lines(), []);
  const row = await w.row();
  assert.deepEqual([row.state, row.address_step, row.address_tries, row.address_next_at], ['reported', null, 0, null]);
  let page = await w.page();
  assert.ok(page.includes('Add addresses by themselves: off, so each new address is added by hand. Turned on, once a sign-up’s link is sent'));
  assert.match(page, /Turn it on/);
  pressAlone(page, u, 'the step by hand: the press makes the record too');
  // An operator turns it on, with a code: it stays on across a start.
  w.r.again();
  assert.equal((await w.r.b.post('/signups/auto-address', { auto_address: 'on', code: await w.r.code() })).status, 303);
  await w.db.exec(SCHEMA);
  assert.equal(await setting(), true);
  w.r.mark();
  assert.deepEqual((await w.runner.round()).address, [['riverton', 'checking']]);
  assert.deepEqual(w.posts(), [recordFor(u)]);
  // And off, by the same press: it stays off across a start.
  w.r.again();
  assert.equal((await w.r.b.post('/signups/auto-address', { auto_address: 'off', code: await w.r.code() })).status, 303);
  await w.db.exec(SCHEMA);
  assert.equal(await setting(), false);
  await w.due();
  assert.deepEqual(Object.keys(await w.quiet(() => w.runner.round(), 'off again')), ROUND_KEYS);
  // On again: a start leaves it on.
  w.r.again();
  assert.equal((await w.r.b.post('/signups/auto-address', { auto_address: 'on', code: await w.r.code() })).status, 303);
  await w.db.exec(SCHEMA);
  assert.equal(await setting(), true);
  assert.deepEqual((await w.lines()).filter((l) => l.action === 'signup.auto-address').map((l) => l.payload.on), [true, false, true]);
  assert.equal((await verifyLog(w.db)).ok, true);
});

test('the setting off: nothing is asked; on or off takes a code and is on the log; turned off part-way, nothing more is asked', async (t) => {
  const w = await start(t);
  const u = w.one;
  await w.set({ auto_address: false });
  const out = await w.quiet(() => w.runner.round(), 'a round');
  assert.deepEqual(Object.keys(out), ROUND_KEYS);
  assert.deepEqual(await w.quiet(() => w.r.app.address.add('riverton'), 'add'), { ok: false, why: 'off' });
  assert.equal(await w.quiet(() => w.r.app.address.labels(), 'labels'), null);
  assert.deepEqual(await w.lines(), []);
  let page = await w.quiet(() => w.page(), 'the page');
  pressAlone(page, u, 'the step by hand: with Cloudflare set up, the press makes the record too');
  assert.ok(page.includes('Add addresses by themselves: off, so each new address is added by hand. Turned on, once a sign-up’s link is sent its address is added in Render and then its DNS record is made in Cloudflare with no press: 6 an hour at most, each step on the log.'));
  assert.match(page, /Turn it on/);
  assert.doesNotMatch(page, /Address: |Try the address again/);

  // Turn it on: a code typed for it, every time.
  const operatorId = (await w.db.query('select id from operators')).rows[0].id;
  let res = await w.r.b.post('/signups/auto-address', { auto_address: 'on' });
  assert.equal(res.status, 401);
  res = await w.r.b.post('/signups/auto-address', { auto_address: 'on', code: '000000' });
  assert.equal(res.status, 401);
  assert.equal((await w.db.query('select auto_address from signup_settings')).rows[0].auto_address, false);
  w.r.again();
  res = await w.r.b.post('/signups/auto-address', { auto_address: 'sometimes', code: await w.r.code() });
  assert.equal(res.status, 400);
  w.r.again();
  res = await w.quiet(async () => w.r.b.post('/signups/auto-address', { auto_address: 'on', code: await w.r.code() }), 'turning it on');
  assert.equal(res.status, 303);
  assert.equal((await w.db.query('select auto_address from signup_settings')).rows[0].auto_address, true);
  assert.deepEqual(await w.lines(), [{ action: 'signup.auto-address', campaign: null, operator_id: operatorId, payload: { on: true } }]);
  assert.equal(wordsFor('signup.auto-address', { on: true }), 'Turned adding addresses by themselves on');
  assert.equal(wordsFor('signup.auto-address', { on: false }), 'Turned adding addresses by themselves off');
  w.r.again();
  res = await w.r.b.post('/signups/auto-address', { auto_address: 'on', code: await w.r.code() });
  assert.equal(res.status, 409, 'on already');
  page = await w.page();
  assert.ok(page.includes('Add addresses by themselves: on. Once a sign-up’s link is sent, its address is added in Render and then its DNS record is made in Cloudflare with no press: 6 an hour at most, each step on the log.'));
  assert.match(page, /Turn it off/);
  assert.ok(page.includes('Address: Connecting: adding its address in Render, then making its DNS record'));
  assert.ok(!page.includes('Its address: press'), 'the step by hand gives way to where its address has got to');
  // The other settings' own form and line are as they were.
  assert.equal((await w.db.query("select count(*)::int as n from ops_log where action = 'signup.settings'")).rows[0].n, 0);

  // Turned off while Render is being asked which service is its: nothing is asked for, of either.
  const send = w.r.world.send;
  // Turn it off the first time Render is asked something that matches.
  const offDuring = (match) => {
    let armed = true;
    w.r.world.send = async (method, path, ...rest) => {
      if (armed && match(method, path)) { armed = false; await w.set({ auto_address: false }); }
      return send(method, path, ...rest);
    };
  };
  let n = cf.world.received.length;
  w.r.mark();
  offDuring(() => true);
  assert.deepEqual(await w.r.app.address.add('riverton'), { ok: false, why: 'off' });
  assert.equal(cf.world.received.length, n, 'Cloudflare was asked nothing');
  assert.deepEqual(w.renderWrites(), []);
  assert.deepEqual(await w.steps(), [], 'nothing was about to be asked for, so no line');
  // Turned off while Render says which addresses its service has: the add was on the log as about to be asked, and isn't.
  await w.set({ auto_address: true });
  await w.due();
  offDuring((method, path) => method === 'GET' && path.includes('/custom-domains'));
  assert.deepEqual(await w.r.app.address.add('riverton'), { ok: false, why: 'off' });
  assert.equal(cf.world.received.length, n, 'Cloudflare was asked nothing');
  assert.deepEqual(w.renderWrites(), [], 'Render was asked to add nothing');
  assert.deepEqual(await w.steps(), ['render-add asked', 'render-add off']);
  assert.equal(wordsFor('signup.address', { slug: 'riverton', step: 'render-add', result: 'off' }), 'Adding addresses by themselves was turned off. Render was asked nothing');
  // Turned off while Render adds the address: Cloudflare is asked nothing after, and no record is made.
  await w.set({ auto_address: true });
  await w.due();
  offDuring((method, path) => method === 'POST' && path.endsWith('/custom-domains'));
  assert.deepEqual(await w.r.app.address.add('riverton'), { ok: false, why: 'off' });
  w.r.world.send = send;
  assert.deepEqual(w.renderWrites(), [addOf(u)]);
  assert.equal(cf.world.received.length, n, 'Cloudflare was asked nothing');
  assert.deepEqual(w.posts(), [], 'no record');
  assert.deepEqual((await w.steps()).slice(2), ['render-add asked', 'render-add added']);
  // Off: the runner leaves it alone, whatever its row says.
  await w.due();
  assert.deepEqual(Object.keys(await w.quiet(() => w.runner.round(), 'off')), ROUND_KEYS);
  // Turned off while Cloudflare makes the record (Render lists the address by now): Render is asked nothing after.
  await w.set({ auto_address: true });
  await w.due();
  cf.world.onCall = (line) => { if (line.startsWith('POST ')) cf.world.onCall = null; return line.startsWith('POST ') ? w.set({ auto_address: false }) : null; };
  // (The stand-in answers the POST before the setting's write lands or after: either way no call follows it.)
  w.r.mark();
  const got = await w.r.app.address.add('riverton');
  assert.deepEqual(got, { ok: false, why: 'off' });
  assert.deepEqual(w.posts(), [recordFor(u)]);
  assert.deepEqual(w.renderWrites(), [], 'Render was asked to add or check nothing');
  assert.deepEqual((await w.steps()).slice(4).filter((x) => x.startsWith('render-')), []);
  // Off: the runner leaves it alone.
  await w.due();
  assert.deepEqual(Object.keys(await w.quiet(() => w.runner.round(), 'off again')), ROUND_KEYS);
  // On again: Render lists it and the record is there, so neither is made again; Render's check follows.
  await w.set({ auto_address: true });
  w.r.mark();
  assert.deepEqual((await w.runner.round()).address, [['riverton', 'checking']]);
  assert.deepEqual(w.posts(), [recordFor(u)], 'one record, ever');
  assert.deepEqual(w.renderWrites(), [checkOf(u)], 'one add, ever');
  assert.deepEqual(w.r.world.domains[u.svc].map((d) => d.name), ['riverton.base.win']);
  assert.deepEqual((await w.steps()).slice(-3), ['dns asked', 'dns there', 'render-check waiting']);
  await noSecrets(w);
});

test('on: Render’s add first; once Render lists the address on its own service, one CNAME for its own name at its own Render host, DNS only; then Render’s check until it confirms; then the watch says connected', async (t) => {
  const w = await start(t);
  const u = w.one;
  assert.match(u.host, /^base-win-pool-[a-z0-9]{6}\.onrender\.com$/, 'its ready server’s own host');
  // Every call to either stand-in, in the order made.
  const order = [];
  const send = w.r.world.send;
  w.r.world.send = (method, path, ...rest) => { order.push(`render ${method} ${path}`); return send(method, path, ...rest); };
  cf.world.onCall = (line) => order.push(`cloudflare ${line.split('?')[0]}`);
  assert.ok((await w.page()).includes('Address: Connecting: adding its address in Render, then making its DNS record'));

  // Round 1: Render's add, Render's list read again, and only then the record.
  let out = await w.runner.round();
  assert.deepEqual(Object.keys(out), [...ROUND_KEYS, 'address']);
  assert.deepEqual(out.address, [['riverton', 'checking']]);
  assert.deepEqual(w.posts(), [recordFor(u)], 'exactly one record: a CNAME for riverton.base.win, DNS only');
  assert.deepEqual(cf.world.at('riverton.base.win').map((x) => [x.type, x.content, x.proxied]), [['CNAME', u.host, false]]);
  assert.deepEqual(w.r.writes().map((c) => [c.method, c.path, c.body]), [['POST', `/services/${u.svc}/custom-domains`, { name: 'riverton.base.win' }]]);
  assert.deepEqual(cf.world.forbidden, []);
  assert.deepEqual(w.r.world.forbidden, []);
  const changes = order.filter((x) => !x.includes(' GET '));
  assert.deepEqual(changes, [`render ${addOf(u)}`, `cloudflare POST /zones/${ZONE}/dns_records`], 'Render’s add first, then the record');
  assert.ok(order.indexOf(`render GET /services/${u.svc}`) >= 0 && order.indexOf(`render GET /services/${u.svc}`) < order.indexOf(changes[0]), 'its service is read from Render first');
  // Render's own list for this service is read before the add (is it there already?) and again after it, and
  // Cloudflare is asked nothing at all, not even what is at the name, until that second read has shown the address.
  const listReads = order.map((x, i) => (x.startsWith(`render GET /services/${u.svc}/custom-domains`) ? i : -1)).filter((i) => i >= 0);
  const [addAt, firstCloudflare] = [order.indexOf(changes[0]), order.findIndex((x) => x.startsWith('cloudflare '))];
  assert.ok(listReads.some((i) => i < addAt), 'the list is read before the add');
  assert.ok(listReads.some((i) => i > addAt && i < firstCloudflare), 'and again after it, before Cloudflare hears of the name');
  assert.ok(firstCloudflare > addAt, 'nothing is asked of Cloudflare before Render has the address');
  assert.ok(cf.world.received.every((x) => x.method === 'GET' || x.method === 'POST'), 'Cloudflare is never asked to change or remove');
  assert.ok(w.r.world.calls.slice(w.r.from).every((c) => ['GET', 'POST'].includes(c.method)), 'nor Render');
  assert.deepEqual(w.r.world.domains[u.svc].map((d) => d.name), ['riverton.base.win']);
  let row = await w.row();
  assert.deepEqual([row.state, row.address_step, row.address_tries, row.address_problem], ['reported', 'check', 0, null]);
  assert.ok(row.address_at);
  assert.ok(secondsTo(row.address_next_at) >= ADDRESS_LIMITS.everySeconds - 3 && secondsTo(row.address_next_at) <= ADDRESS_LIMITS.everySeconds, 'its next step is 30 seconds on');
  assert.ok((await w.page()).includes('Address: Connecting: DNS record made, Render checking'));
  assert.deepEqual(await w.steps(), ['render-add asked', 'render-add added', 'dns asked', 'dns made']);

  // Within its 30 seconds: nothing is asked, by a round or by anyone holding the same thing.
  out = await w.quiet(() => w.runner.round(), 'a round within 30 seconds');
  assert.deepEqual(out.address, []);
  assert.deepEqual(await w.quiet(() => w.r.app.address.check('riverton'), 'a check within 30 seconds'), { ok: false, why: 'not-due' });
  assert.deepEqual(await w.quiet(() => w.r.app.address.add('riverton'), 'an add within 30 seconds'), { ok: false, why: 'not-due' });

  // 30 seconds on: Render is asked to check; not confirmed yet.
  await w.due();
  w.r.mark();
  let n = cf.world.received.length;
  assert.deepEqual((await w.runner.round()).address, [['riverton', 'checking']]);
  assert.deepEqual(w.renderWrites(), [checkOf(u)]);
  assert.equal(cf.world.received.length, n, 'a check asks Cloudflare nothing');
  row = await w.row();
  assert.deepEqual([row.address_step, row.address_tries], ['check', 0]);
  // Render confirms it.
  w.r.world.dnsReady = ['riverton.base.win'];
  await w.due();
  w.r.mark();
  assert.deepEqual((await w.runner.round()).address, [['riverton', 'confirmed']]);
  assert.deepEqual(w.renderWrites(), [checkOf(u)]);
  row = await w.row();
  assert.deepEqual([row.state, row.address_step, row.address_next_at, row.address_problem], ['reported', 'done', null, null]);
  assert.ok((await w.page()).includes('Address: Connecting: Render has confirmed it, waiting for it to answer'));
  // Confirmed: nothing more is ever asked for it.
  for (let i = 0; i < 3; i += 1) assert.deepEqual((await w.quiet(() => w.runner.round(), 'a round once confirmed')).address, []);
  assert.deepEqual(await w.quiet(() => w.r.app.address.add('riverton'), 'an add once confirmed'), { ok: false, why: 'refused', problem: 'row' });
  assert.deepEqual(await w.quiet(() => w.r.app.address.check('riverton'), 'a check once confirmed'), { ok: false, why: 'refused', problem: 'row' });

  // The log: each step, by no operator, with words; no token, record or host.
  const lines = await w.lines();
  assert.deepEqual(lines.map((l) => [l.action, l.campaign, l.operator_id, l.payload]), [
    ['render-add', 'asked'], ['render-add', 'added'], ['dns', 'asked'], ['dns', 'made'], ['render-check', 'waiting'], ['render-check', 'verified'],
  ].map(([step, result]) => ['signup.address', 'riverton', null, { slug: 'riverton', step, result }]));
  assert.deepEqual(lines.map((l) => wordsFor(l.action, l.payload)), [
    'Asked Render to add the sign-up’s address', 'Render added the sign-up’s address', 'Asked Cloudflare for a sign-up’s DNS record',
    'Cloudflare made the sign-up’s DNS record', 'Asked Render to check the sign-up’s address: not confirmed yet', 'Render has confirmed the sign-up’s address',
  ]);
  await noSecrets(w);
  assert.equal((await verifyLog(w.db)).ok, true);
  const logPage = flat((await w.r.page('/log')).body);
  assert.ok(logPage.includes('Cloudflare made the sign-up’s DNS record'));
  assert.ok(!logPage.includes(u.host) && !logPage.includes(TOKEN));

  // Its own address answers from its server: the watch says connected, as before.
  health.set('https://riverton.base.win', { ok: true, database: 'ok', env: 'production', instance: u.instance, ownOrigin: u.origin });
  forgetAll();
  out = await w.runner.round();
  assert.deepEqual(out.watched, [['riverton', 'live']]);
  assert.deepEqual(out.address, []);
  assert.deepEqual(w.hq.reports.map((x) => x.state), ['live']);
  row = await w.row();
  assert.deepEqual([row.state, Boolean(row.live_at)], ['live', true]);
  const page = await w.page();
  assert.ok(page.includes('Address: Connected'));
  assert.ok(!page.includes('Its address: press'));
  assert.deepEqual(await w.quiet(() => w.r.app.address.add('riverton'), 'an add once connected'), { ok: false, why: 'refused', problem: 'row' });
});

test('refused, and nothing asked: any campaign but a self-serve one whose link went out in the last day, not connected, at a name a record may be made for', async (t) => {
  const w = await start(t, { slugs: ['riverton', 'blog'], campaigns: ['sample', 'a'] });
  const address = w.r.app.address;
  const no = (problem) => ({ ok: false, why: 'refused', problem });
  const pool = (await w.db.query("select name from campaigns where kind = 'pool' limit 1")).rows[0].name;
  // Not a self-serve campaign at all: the sample, a client made by hand, HQ, a ready server's row, no campaign, not a name.
  for (const name of ['sample', 'a', 'hq', pool, 'lakeside', '', 'riverton.base.win', '../riverton', null, undefined, 7, { name: 'riverton' }, ['riverton']]) {
    assert.deepEqual(await w.quiet(() => address.add(name), `add ${String(name)}`), no('row'));
    assert.deepEqual(await w.quiet(() => address.check(name), `check ${String(name)}`), no('row'));
  }
  // A client made by hand isn't taken for one even with a sign-up's row beside it.
  await w.db.query("insert into selfserve (signup_id, campaign, pool, kind, state, reported_at) values ($1, 'a', 'pool-zzzzzz', 'organization', 'reported', now())", [id()]);
  assert.deepEqual(await w.quiet(() => address.add('a'), 'a client made by hand'), no('row'));
  await w.db.query("delete from selfserve where campaign = 'a'");
  // A name base.win keeps: its sign-up needs a person, and no record is made.
  assert.deepEqual(await w.quiet(() => address.add('blog'), 'a kept name'), no('name'));
  // Its link not sent yet; its address connected already; its campaign archived.
  for (const [sql, undo] of [
    ["update selfserve set state = 'claimed' where campaign = 'riverton'", "update selfserve set state = 'reported' where campaign = 'riverton'"],
    ["update selfserve set state = 'bootstrapped' where campaign = 'riverton'", "update selfserve set state = 'reported' where campaign = 'riverton'"],
    ["update selfserve set state = 'needs_person', problem = 'its set-up stopped' where campaign = 'riverton'", "update selfserve set state = 'reported', problem = null where campaign = 'riverton'"],
    ["update selfserve set live_at = now() where campaign = 'riverton'", "update selfserve set live_at = null where campaign = 'riverton'"],
    ["update selfserve set state = 'live', live_at = now() where campaign = 'riverton'", "update selfserve set state = 'reported', live_at = null where campaign = 'riverton'"],
    ["update campaigns set archived_at = now() where name = 'riverton'", "update campaigns set archived_at = null where name = 'riverton'"],
    ["update campaigns set selfserve = false where name = 'riverton'", "update campaigns set selfserve = true where name = 'riverton'"],
    ["update environments set render_service = null where campaign = 'riverton'", null],
  ]) {
    const service = (await w.r.env('riverton')).render_service;
    await w.db.query(sql);
    assert.deepEqual(await w.quiet(() => address.add('riverton'), sql), no('row'));
    assert.deepEqual(await w.quiet(() => address.check('riverton'), sql), no('row'));
    if (undo) await w.db.query(undo); else await w.db.query("update environments set render_service = $1 where campaign = 'riverton'", [service]);
  }
  // Given its server more than 24 hours ago: nothing, by the runner or asked directly; the step by hand stays on the page.
  await w.db.query("update selfserve set claimed_at = now() - interval '24 hours 1 minute' where campaign = 'riverton'");
  assert.deepEqual(await w.quiet(() => address.add('riverton'), 'a day on'), no('late'));
  assert.deepEqual(await w.quiet(() => address.check('riverton'), 'a day on'), no('late'));
  let out = await w.quiet(() => w.runner.round(), 'a round');
  assert.deepEqual(out.address, [['blog', 'needs-person']], 'the kept name needs a person; the day-old one is left as it is');
  assert.deepEqual([(await w.row('riverton')).state, (await w.row('riverton')).address_next_at], ['reported', null]);
  let page = await w.page();
  pressAlone(page, w.ups.riverton, 'the step by hand, for the one a day old');
  assert.ok(page.includes('Address: Needs you: base.win keeps this name for itself, so no DNS record is made for it here'));
  assert.deepEqual([(await w.row('blog')).state, (await w.row('blog')).address_problem, (await w.row('blog')).failed_at], ['needs_person', 'name', null]);
  assert.deepEqual(await w.steps('blog'), ['dns needs-person']);
  assert.deepEqual(await w.steps('riverton'), []);
  // 23 hours 59 minutes: still its day.
  await w.db.query("update selfserve set claimed_at = now() - interval '23 hours 59 minutes' where campaign = 'riverton'");
  out = await w.runner.round();
  assert.deepEqual(out.address, [['riverton', 'checking']]);
  assert.deepEqual(w.posts(), [recordFor(w.ups.riverton)], 'the one record is riverton’s: none for the kept name, the sample, or anyone else');
  assert.deepEqual(w.renderWrites(), [addOf(w.ups.riverton)]);
  // A campaign archived part-way is looked at again in 5 minutes, and nothing is asked meanwhile.
  await w.db.query("update campaigns set archived_at = now() where name = 'riverton'");
  await w.due();
  out = await w.quiet(() => w.runner.round(), 'archived');
  assert.deepEqual(out.address, [['riverton', 'skipped']]);
  assert.ok(secondsTo((await w.row('riverton')).address_next_at) > 280);
  page = await w.page();
  assert.doesNotMatch(page, /SENTINEL/);
  await noSecrets(w);
});

test('limits: six sign-ups a round; six sign-ups’ adds an hour, counted from the log, checks not counted; two at the limit at once, one goes', async (t) => {
  const w = await start(t, { slugs: ['riverton', 'lakeside'] });
  // Seven more sign-ups whose campaigns have no service in Render: each is refused in rows, asking nothing.
  const extra = ['northfield', 'southfield', 'eastfield', 'westfield', 'midfield', 'highfield', 'lowfield'];
  for (const [i, name] of extra.entries()) {
    await w.db.transaction((tx) => createCampaign(tx, { name, display: `${name} Example`, kind: 'client' }));
    await w.db.query('update campaigns set selfserve = true where name = $1', [name]);
    await w.db.query("insert into selfserve (signup_id, campaign, pool, kind, state, reported_at) values ($1, $2, 'pool-zzzzzz', 'organization', 'reported', now() - make_interval(mins => $3))", [id(), name, 60 - i]);
  }
  await w.db.query("update selfserve set address_next_at = now() + interval '1 hour' where campaign in ('riverton', 'lakeside')");
  let out = await w.quiet(() => w.runner.round(), 'seven with no service');
  assert.deepEqual(out.address, extra.slice(0, 6).map((name) => [name, 'skipped']), 'six a round, the longest waiting first');
  assert.equal((await w.row('lowfield')).address_next_at, null, 'the seventh waits for the next round');
  await w.db.query('delete from selfserve where campaign = any($1::text[])', [extra]);

  // Five other sign-ups' adds already this hour, as the log has them (one of them tried three times).
  // (Either change's line counts: the address in Render, as a sign-up's first line is now, or the record, as it was in an earlier release.)
  for (const n of [1, 2, 3, 4, 5, 5, 5]) await w.db.transaction((tx) => appendLog(tx, { action: 'signup.address', payload: { slug: `seeded-${n}`, step: n % 2 ? 'render-add' : 'dns', result: 'asked' } }));
  await w.due();
  const address = w.r.app.address;
  // Two at once: the sixth goes, the seventh is told the hour is full, and nothing is asked of Cloudflare for it.
  const both = await Promise.all([address.add('riverton'), address.add('lakeside')]);
  assert.deepEqual(both.map((x) => (x.ok ? x.now : x.why)).sort(), ['check', 'full']);
  const went = both[0].ok ? 'riverton' : 'lakeside';
  const waits = both[0].ok ? 'lakeside' : 'riverton';
  assert.deepEqual(w.posts(), [recordFor(w.ups[went])]);
  assert.deepEqual(w.renderWrites(), [addOf(w.ups[went])]);
  assert.ok(!cf.world.received.some((x) => x.path.includes(waits)), 'Cloudflare wasn’t asked about the one that waits');
  assert.deepEqual(await w.steps(waits), [], 'no line for one that asked nothing');
  assert.deepEqual([(await w.row(waits)).address_tries, (await w.row(waits)).state], [0, 'reported'], 'a full hour isn’t a failed try');
  assert.ok(secondsTo((await w.row(waits)).address_next_at) > 45, 'looked at again a minute on');
  // A full hour: an add asks nothing at all; a check still goes. (Asked directly, the row
  // wasn't moved on as the runner moves it: Render lists it, so it is being checked.)
  await w.db.query("update selfserve set address_step = 'check', address_at = now() where campaign = $1", [went]);
  await w.due();
  w.r.mark();
  const n = cf.world.received.length;
  out = await w.runner.round();
  assert.deepEqual(out.address.sort(), [[went, 'checking'], [waits, 'full']].sort());
  assert.deepEqual(w.renderWrites(), [checkOf(w.ups[went])], 'the check went; the add didn’t');
  assert.deepEqual(cf.world.received.slice(n).map((x) => `${x.method} ${x.path}`), [], 'Cloudflare was asked nothing');
  assert.equal((await w.db.query("select count(distinct payload->>'slug')::int as n from ops_log where action = 'signup.address' and payload->>'step' in ('render-add', 'dns') and payload->>'result' = 'asked'")).rows[0].n, 6);
  assert.deepEqual(await w.steps(went), ['render-add asked', 'render-add added', 'dns asked', 'dns made', 'render-check waiting'], 'each of its two changes wrote its line first');
  // The count is the log's, so a restart doesn't start it again.
  w.r.again();
  forgetAll();
  const restarted = makeRunner({ db: w.db, me: 'runner-one', fetcher, address: w.r.app.address });
  await w.due();
  await w.db.query('update selfserve set address_next_at = null where campaign = $1', [went]);
  await w.db.query("update selfserve set address_next_at = now() + interval '1 hour' where campaign = $1", [went]);
  assert.deepEqual((await w.quiet(() => restarted.round(), 'after a restart')).address, [[waits, 'full']]);
  // An hour on from the five: the seventh goes.
  await w.db.query("update ops_log set at = at - interval '61 minutes' where action = 'signup.address' and payload->>'slug' like 'seeded-%'");
  await w.due();
  await w.db.query("update selfserve set address_next_at = now() + interval '1 hour' where campaign = $1", [went]);
  w.r.mark();
  assert.deepEqual((await restarted.round()).address, [[waits, 'checking']]);
  assert.deepEqual(w.posts().map((b) => b.name).sort(), ['lakeside.base.win', 'riverton.base.win']);
  assert.deepEqual(w.renderWrites(), [addOf(w.ups[waits])]);
  assert.equal(ADDRESS_LIMITS.addsAnHour, 6);
});

test('a record that points somewhere else: needs you, in the plan’s words, and no record is made or changed; Try the address again, once, with a code', async (t) => {
  const w = await start(t);
  const u = w.one;
  const operatorId = (await w.db.query('select id from operators')).rows[0].id;
  cf.world.add('CNAME', 'riverton.base.win', 'somewhere-else.example.org');
  const before = JSON.stringify(cf.world.records);
  let out = await w.runner.round();
  assert.deepEqual(out.address, [['riverton', 'needs-person']]);
  assert.deepEqual(w.posts(), [], 'no record made');
  assert.equal(JSON.stringify(cf.world.records), before, 'the zone is as it was');
  // Its address went to Render first, on its own service: that is how the name is looked at in Cloudflare at all.
  assert.deepEqual(w.renderWrites(), [addOf(u)]);
  assert.deepEqual(w.r.world.domains[u.svc].map((d) => d.name), ['riverton.base.win']);
  let row = await w.row();
  assert.deepEqual([row.state, row.address_problem, row.address_step, row.address_next_at, row.failed_at, row.problem], ['needs_person', 'taken', null, null, null, null]);
  assert.deepEqual(await w.steps(), ['render-add asked', 'render-add added', 'dns asked', 'dns taken', 'dns needs-person']);
  assert.equal(wordsFor('signup.address', { slug: 'riverton', step: 'dns', result: 'taken' }), 'The sign-up’s name has a DNS record that points somewhere else. No record was made or changed');
  assert.equal(wordsFor('signup.address', { slug: 'riverton', step: 'dns', result: 'needs-person' }), 'A sign-up’s address needs a person');
  // Every result a DNS step can write has words that say who was asked what.
  assert.equal(wordsFor('signup.address', { slug: 'riverton', step: 'dns', result: 'bad-target' }), 'The sign-up’s Render address isn’t one a DNS record may point at. Cloudflare was asked nothing');
  for (const result of ['refused', 'unreachable', 'bad-answer', 'unknown']) assert.match(wordsFor('signup.address', { slug: 'riverton', step: 'dns', result }), /^Cloudflare didn’t make the sign-up’s DNS record: Cloudflare(?: |’s )/, result);
  // Sales aren't paused for it, and HQ isn't told of a problem: its set-up is done and its link sent.
  assert.equal((await w.db.query('select breaker_at from signup_settings')).rows[0].breaker_at, null);
  assert.deepEqual(w.hq.reports, []);
  // Needing a person, it is left alone: round after round asks nothing.
  for (let i = 0; i < 3; i += 1) assert.deepEqual((await w.quiet(() => w.runner.round(), 'a round')).address, []);
  assert.deepEqual(await w.quiet(() => w.r.app.address.add('riverton'), 'an add'), { ok: false, why: 'refused', problem: 'row' });
  let page = await w.page();
  assert.ok(page.includes('riverton Riverton Example Society · Organization Link sent: its own address isn’t connected Address: Needs you: The name has a DNS record that points somewhere else Paid'));
  assert.ok(page.includes('Try the address again can be pressed once. To add it by hand: press Add its address on riverton’s page.'));
  assert.equal(await w.againOffered(), true);
  assert.equal(addressProblem('taken'), 'The name has a DNS record that points somewhere else');
  // The set-up's own Try again isn't for it.
  w.r.again();
  let res = await w.r.b.post('/signups/retry', { id: u.signup, code: await w.r.code() });
  assert.equal(res.status, 409);
  assert.equal((await w.row()).state, 'needs_person');

  // Try the address again: a code typed for it; a wrong one changes nothing.
  res = await w.r.b.post('/signups/address-again', { id: u.signup, code: '000000' });
  assert.equal(res.status, 401);
  res = await w.r.b.post('/signups/address-again', { id: u.signup });
  assert.equal(res.status, 401);
  assert.equal((await w.row()).state, 'needs_person');
  // The record that pointed elsewhere is gone (someone removed it by hand), and its day has run out.
  cf.world.records = cf.world.records.filter((x) => x.name !== 'riverton.base.win');
  await w.db.query("update selfserve set claimed_at = now() - interval '30 hours' where campaign = 'riverton'");
  w.r.again();
  res = await w.quiet(async () => w.r.b.post('/signups/address-again', { id: u.signup, code: await w.r.code() }), 'the press');
  assert.equal(res.status, 303);
  row = await w.row();
  assert.deepEqual([row.state, row.address_problem, row.address_tries, row.address_step, row.address_at, row.address_next_at, Boolean(row.address_again_at)], ['reported', null, 0, null, null, null, true]);
  assert.deepEqual((await w.lines()).at(-1), { action: 'signup.address-again', campaign: 'riverton', operator_id: operatorId, payload: { slug: 'riverton', signup_id: u.signup } });
  assert.equal(wordsFor('signup.address-again', { slug: 'riverton', signup_id: u.signup }), 'Tried a sign-up’s address again');
  // A new day to be added in, from its first try. Render lists its address already: the record, then Render's check.
  w.r.mark();
  out = await w.runner.round();
  assert.deepEqual(out.address, [['riverton', 'checking']]);
  assert.deepEqual(w.posts(), [recordFor(u)]);
  assert.deepEqual(w.renderWrites(), [checkOf(u)], 'not added a second time');

  // Once: when it needs you again, the press isn't offered, and a post of it is refused.
  await w.db.query("update selfserve set address_again_at = now() - interval '25 hours' where campaign = 'riverton'");
  await w.due();
  out = await w.quiet(() => w.runner.round(), 'its second day run out');
  assert.deepEqual(out.address, [['riverton', 'needs-person']]);
  assert.equal((await w.row()).address_problem, 'unconfirmed');
  page = await w.page();
  assert.ok(page.includes('Address: Needs you: Render has not confirmed the address'));
  assert.ok(page.includes('Its address was tried again once already. To add it by hand: press Add its address on riverton’s page.'));
  assert.equal(await w.againOffered(), false);
  w.r.again();
  res = await w.quiet(async () => w.r.b.post('/signups/address-again', { id: u.signup, code: await w.r.code() }), 'a second press');
  assert.equal(res.status, 409);
  assert.equal((await w.row()).state, 'needs_person');
  assert.deepEqual((await w.db.query("select payload from ops_log where action = 'signup.denied' order by seq desc limit 1")).rows[0].payload, { what: 'address-again', problem: 'state' });
  // With the setting off the press is refused too, and says so.
  await w.db.query("update selfserve set address_again_at = null where campaign = 'riverton'");
  await w.set({ auto_address: false });
  page = await w.page();
  assert.ok(page.includes('Addresses aren’t added by themselves now. To add it by hand: press Add its address on riverton’s page.'));
  w.r.again();
  res = await w.r.b.post('/signups/address-again', { id: u.signup, code: await w.r.code() });
  assert.equal(res.status, 409);
  assert.equal((await w.row()).state, 'needs_person');
  // Added by hand, its address answers: the watch connects it, as any other.
  health.set('https://riverton.base.win', { ok: true, database: 'ok', env: 'production', instance: u.instance, ownOrigin: u.origin });
  forgetAll();
  out = await w.runner.round();
  assert.deepEqual(out.watched, [['riverton', 'live']]);
  row = await w.row();
  assert.deepEqual([row.state, row.address_problem], ['live', null]);
  assert.deepEqual(w.hq.reports.map((x) => x.state), ['live']);
  await noSecrets(w);
  assert.equal((await verifyLog(w.db)).ok, true);
});

test('Cloudflare down: tried again no sooner than 30 seconds on, each wait longer than the last, ten times, then needs you; the rest of the round goes on, sales aren’t paused, HQ isn’t told of a problem', async (t) => {
  const w = await start(t);
  cf.world.fault('fail', { times: Infinity });
  for (let i = 1; i < ADDRESS_TRIES; i += 1) {
    const out = await w.runner.round();
    assert.deepEqual(out.address, [['riverton', 'retry']], `try ${i}`);
    assert.equal(out.ran, true);
    assert.deepEqual(out.setUp, []);
    const row = await w.row();
    assert.deepEqual([row.state, row.address_tries, row.address_step], ['reported', i, null]);
    assert.match(row.address_problem, /^dns-(unknown|bad-answer|unreachable)$/);
    assert.ok(secondsTo(row.address_next_at) >= ADDRESS_LIMITS.everySeconds - 3, 'not again for 30 seconds');
    // Each wait is the one written down for that try: 30 seconds at first, 15 minutes by the last.
    assert.ok(secondsTo(row.address_next_at) >= ADDRESS_WAITS_S[i - 1] - 3 && secondsTo(row.address_next_at) <= ADDRESS_WAITS_S[i - 1], `the wait after try ${i}`);
    // Rounds meanwhile (the runner's is every 15 seconds) ask nothing.
    assert.deepEqual((await w.quiet(() => w.runner.round(), 'a round within 30 seconds')).address, []);
    if (i === 1) assert.match(await w.page(), /Address: Connecting: adding its address in Render, then making its DNS record \(the last try: Cloudflare [^)]+\)/);
    await w.due();
  }
  const out = await w.runner.round();
  assert.deepEqual(out.address, [['riverton', 'needs-person']]);
  const row = await w.row();
  assert.deepEqual([row.state, row.address_next_at, row.failed_at, row.problem], ['needs_person', null, null, null]);
  assert.match(row.address_problem, /^dns-/);
  assert.equal(ADDRESS_TRIES, 10);
  // A wait for every try but the last, none shorter than the one before, about an hour in all.
  assert.equal(ADDRESS_WAITS_S.length, ADDRESS_TRIES - 1);
  assert.ok(ADDRESS_WAITS_S.every((s, i) => s >= ADDRESS_LIMITS.everySeconds && (i === 0 || s >= ADDRESS_WAITS_S[i - 1])));
  assert.ok(ADDRESS_WAITS_S.reduce((a, s) => a + s, 0) >= 45 * 60);
  assert.deepEqual(w.posts(), [], 'no record was made');
  assert.deepEqual(w.renderWrites(), [addOf(w.one)], 'Render was asked to add it once: every later try found it listed');
  assert.equal((await w.steps()).filter((s) => s === 'render-add asked').length, 1);
  assert.equal((await w.steps()).filter((s) => s === 'dns asked').length, 10);
  assert.equal((await w.steps()).at(-1), 'dns needs-person');
  assert.ok((await w.page()).includes(`Address: Needs you: ${addressProblem(row.address_problem)}`));
  assert.match(addressProblem(row.address_problem), /^Cloudflare /);
  for (const l of await w.lines()) assert.ok(!['signup.address', 'A step of a sign-up’s address'].includes(wordsFor(l.action, l.payload)), JSON.stringify(l.payload));
  assert.equal((await w.db.query('select breaker_at from signup_settings')).rows[0].breaker_at, null);
  assert.deepEqual(w.hq.reports, []);
  assert.deepEqual(w.hq.bad, []);
  for (let i = 0; i < 3; i += 1) assert.deepEqual((await w.quiet(() => w.runner.round(), 'needing a person')).address, []);
  await noSecrets(w);

  // Render down instead (another sign-up's turn): the same ten tries, and Cloudflare is asked nothing once its service can't be read.
  cf.world.clear();
  w.r.world.domains[w.one.svc].length = 0;
  await w.db.query("update selfserve set state = 'reported', address_problem = null, address_tries = 0 where campaign = 'riverton'");
  w.r.world.down();
  let n = cf.world.received.length;
  assert.deepEqual((await w.runner.round()).address, [['riverton', 'retry']]);
  assert.equal(cf.world.received.length, n, 'no service read from Render: Cloudflare asked nothing');
  assert.deepEqual([(await w.row()).address_tries, (await w.row()).address_problem], [1, 'render-quiet']);
  assert.deepEqual((await w.steps()).slice(-1), ['render-add no-service']);
  assert.equal(wordsFor('signup.address', { slug: 'riverton', step: 'render-add', result: 'no-service' }), 'Render couldn’t confirm the sign-up’s service. Nothing was added');
  // Two sign-ups due while Render is down: the first that gets no answer ends the round's
  // address step, so a round never queues up behind a service that isn't answering.
  const other = id();
  await w.db.transaction((tx) => createCampaign(tx, { name: 'lakeside', display: 'Lakeside Example', kind: 'client' }));
  await w.db.query("update campaigns set selfserve = true where name = 'lakeside'");
  await w.db.query("update environments set server_url = 'https://base-win-lakeside.onrender.com', render_service = 'srv-lakeside0000000000' where campaign = 'lakeside'");
  await w.db.query("insert into selfserve (signup_id, campaign, pool, kind, state, reported_at, address_next_at) values ($1, 'lakeside', 'pool-zzzzzz', 'organization', 'reported', now(), now() - interval '1 minute')", [other]);
  await w.due();
  const downRound = await w.runner.round();
  assert.equal(downRound.address.length, 1, 'one sign-up tried, the other left for the next round');
  assert.equal(downRound.address[0][1], 'retry');
  await w.db.query("delete from selfserve where campaign = 'lakeside'");
  await w.db.query("update selfserve set address_tries = 1 where campaign = 'riverton'");
  // Render back, but its add gets no answer and nothing is listed after (answer 503), and then it is too busy (429):
  // each is tried again later, and Cloudflare is asked nothing, not even what is at the name.
  w.r.world.up();
  for (const [status, said, tries, problem] of [[503, ['render-add asked', 'render-add no-answer', 'render-add not-listed'], 2, 'render-unlisted'], [429, ['render-add asked', 'render-add refused'], 3, 'render-refused']]) {
    // (The client asks once more after a 429: both get it.)
    w.r.world.refuse(status, { on: /POST .*\/custom-domains$/, times: status === 429 ? 2 : 1 });
    await w.due();
    w.r.mark();
    n = cf.world.received.length;
    assert.deepEqual((await w.runner.round()).address, [['riverton', 'retry']], `answer ${status}`);
    assert.deepEqual([...new Set(w.renderWrites())], [addOf(w.one)]);
    assert.equal(cf.world.received.length, n, `answer ${status}: Cloudflare was asked nothing`);
    assert.deepEqual((await w.steps()).slice(-said.length), said);
    assert.deepEqual([(await w.row()).address_tries, (await w.row()).address_problem, (await w.row()).state], [tries, problem, 'reported']);
  }
  assert.equal(wordsFor('signup.address', { slug: 'riverton', step: 'render-add', result: 'not-listed' }), 'Render doesn’t list the sign-up’s address yet. No DNS record was made');
  assert.deepEqual(w.posts(), [], 'no record yet');
  // Render adds it: listed on its own service, so now its record.
  await w.due();
  w.r.mark();
  assert.deepEqual((await w.runner.round()).address, [['riverton', 'checking']]);
  assert.deepEqual(w.posts(), [recordFor(w.one)]);
  assert.deepEqual(w.renderWrites(), [addOf(w.one)]);
  assert.deepEqual((await w.steps()).slice(-4), ['render-add asked', 'render-add added', 'dns asked', 'dns made']);
  assert.equal((await w.row()).address_tries, 3, 'a try that went through doesn’t set the count back: ten in all');
});

// The order is the point: a DNS record is made only for a name Render
// lists on this campaign's own service. A name Render won't add there (it
// is held on some other service, say) gets no record: Cloudflare is asked
// nothing about it, and it needs a person at once.
test('Render refuses the address: Cloudflare is asked nothing, no record is made, and it needs you; Render’s list not showing it, or not read, makes no record either', async (t) => {
  const w = await start(t, { slugs: ['riverton', 'lakeside'] });
  const [u, v] = [w.ups.riverton, w.ups.lakeside];
  await w.db.query("update selfserve set address_next_at = now() + interval '1 hour' where campaign = 'lakeside'");
  // The name is on another service in Render already (not this campaign's): Render answers 409 to the add.
  w.r.world.domains['srv-somewhere-else-000000'] = [{ name: 'riverton.base.win', verificationStatus: 'unverified' }];
  const received = cf.world.received.length;
  let out = await w.runner.round();
  assert.deepEqual(out.address, [['riverton', 'needs-person']]);
  assert.deepEqual(w.renderWrites(), [addOf(u)]);
  assert.deepEqual(cf.world.received.slice(received).map((x) => `${x.method} ${x.path}`), [], 'Cloudflare was asked nothing: no POST, and no look at the name');
  assert.deepEqual(w.posts(), [], 'no record');
  assert.deepEqual(cf.world.at('riverton.base.win'), []);
  assert.deepEqual(w.r.world.domains[u.svc], [], 'not on its own service');
  assert.deepEqual(await w.steps(), ['render-add asked', 'render-add refused', 'render-add needs-person']);
  let row = await w.row();
  assert.deepEqual([row.state, row.address_problem, row.address_step, row.address_tries, row.address_next_at, row.failed_at, row.problem], ['needs_person', 'render-no', null, 0, null, null, null]);
  assert.equal(addressProblem('render-no'), 'Render refused the address, so no DNS record was made for it');
  assert.equal(wordsFor('signup.address', { slug: 'riverton', step: 'render-add', result: 'refused' }), 'Render didn’t add the sign-up’s address');
  let page = await w.page();
  assert.ok(page.includes('riverton Riverton Example Society · Organization Link sent: its own address isn’t connected Address: Needs you: Render refused the address, so no DNS record was made for it Paid'));
  assert.equal(await w.againOffered(), true);
  // Sales aren't paused for it, and HQ isn't told of a problem.
  assert.equal((await w.db.query('select breaker_at from signup_settings')).rows[0].breaker_at, null);
  assert.deepEqual(w.hq.reports, []);
  // Needing a person, it is left alone: round after round asks nothing of anyone.
  for (let i = 0; i < 3; i += 1) assert.deepEqual((await w.quiet(() => w.runner.round(), 'a round')).address, []);
  // Any other plain no from Render (the name isn't one it takes, its key is refused): the same, asked directly.
  for (const status of [400, 422, 401, 403, 402, 404]) {
    await w.db.query("update selfserve set state = 'reported', address_problem = null, address_next_at = null where campaign = 'riverton'");
    delete w.r.world.domains['srv-somewhere-else-000000'];
    w.r.world.refuse(status, { on: /POST .*\/custom-domains$/ });
    const n = cf.world.received.length;
    assert.deepEqual(await w.r.app.address.add('riverton'), { ok: false, why: 'refused', problem: 'render' }, `answer ${status}`);
    assert.equal(cf.world.received.length, n, `answer ${status}: Cloudflare was asked nothing`);
    w.r.world.up();
  }
  assert.deepEqual(w.posts(), []);
  // (Through the runner once more, so its row is as the runner leaves it.)
  await w.db.query("update selfserve set address_next_at = null where campaign = 'riverton'");
  w.r.world.refuse(409, { on: /POST .*\/custom-domains$/ });
  assert.deepEqual((await w.runner.round()).address, [['riverton', 'needs-person']]);
  w.r.world.up();
  assert.equal((await w.row()).address_problem, 'render-no');

  // Lakeside. Render says it added the address, but its list for the service doesn't show it: no record.
  await w.db.query("update selfserve set address_next_at = null where campaign = 'lakeside'");
  await w.db.query("update selfserve set address_next_at = now() + interval '1 hour' where campaign = 'riverton'");
  const send = w.r.world.send;
  w.r.world.send = async (method, path, ...rest) => {
    const res = await send(method, path, ...rest);
    // The add is answered as done; nothing is kept.
    if (method === 'POST' && path === `/services/${v.svc}/custom-domains`) w.r.world.domains[v.svc].length = 0;
    return res;
  };
  let n = cf.world.received.length;
  w.r.mark();
  out = await w.runner.round();
  assert.deepEqual(out.address, [['lakeside', 'retry']]);
  assert.deepEqual(w.renderWrites(), [addOf(v)]);
  assert.equal(cf.world.received.length, n, 'not listed: Cloudflare was asked nothing');
  assert.deepEqual(await w.steps('lakeside'), ['render-add asked', 'render-add added', 'render-add not-listed']);
  assert.deepEqual([(await w.row('lakeside')).address_tries, (await w.row('lakeside')).address_problem], [1, 'render-unlisted']);
  assert.equal(addressProblem('render-unlisted'), 'Render doesn’t list the address yet', 'Render answered: the card doesn’t say it didn’t');
  assert.ok((await w.page()).includes('(the last try: Render doesn’t list the address yet)'));
  // Render adds it, and then can't be asked which addresses the service has: no record on a guess.
  w.r.world.send = async (method, path, ...rest) => {
    const res = await send(method, path, ...rest);
    if (method === 'POST' && path === `/services/${v.svc}/custom-domains`) w.r.world.refuse(503, { on: /GET .*\/custom-domains/ });
    return res;
  };
  await w.db.query("update selfserve set address_next_at = now() - interval '1 second' where campaign = 'lakeside'");
  n = cf.world.received.length;
  w.r.mark();
  out = await w.runner.round();
  assert.deepEqual(out.address, [['lakeside', 'retry']]);
  assert.equal(cf.world.received.length, n, 'not read: Cloudflare was asked nothing');
  assert.deepEqual((await w.steps('lakeside')).slice(-3), ['render-add asked', 'render-add added', 'render-add not-read']);
  assert.equal(wordsFor('signup.address', { slug: 'riverton', step: 'render-add', result: 'not-read' }), 'Render didn’t say which addresses the sign-up’s service has. No DNS record was made');
  w.r.world.send = send;
  w.r.world.up();
  // Render answers again and lists it: now its record, and Render's check.
  await w.db.query("update selfserve set address_next_at = now() - interval '1 second' where campaign = 'lakeside'");
  w.r.mark();
  out = await w.runner.round();
  assert.deepEqual(out.address, [['lakeside', 'checking']]);
  assert.deepEqual(w.posts(), [recordFor(v)], 'the one record made in all of this is for the address Render lists on its own service');
  assert.deepEqual(w.renderWrites(), [checkOf(v)]);
  await noSecrets(w);
  assert.equal((await verifyLog(w.db)).ok, true);

  // Riverton, by Try the address again once the name is free in Render: added, listed, and its record made.
  w.r.again();
  let res = await w.r.b.post('/signups/address-again', { id: u.signup, code: await w.r.code() });
  assert.equal(res.status, 303);
  await w.db.query("update selfserve set address_next_at = now() + interval '1 hour' where campaign = 'lakeside'");
  w.r.mark();
  out = await w.runner.round();
  assert.deepEqual(out.address, [['riverton', 'checking']]);
  assert.deepEqual(w.renderWrites(), [addOf(u)]);
  assert.deepEqual(w.posts(), [recordFor(v), recordFor(u)]);
  page = await w.page();
  assert.ok(page.includes('Address: Connecting: DNS record made, Render checking'));
});

test('Render lists the address already: checked, never added again; an add with no answer, two at once and a restart make no record or address twice', async (t) => {
  const w = await start(t, { slugs: ['riverton', 'lakeside'] });
  const [u, v] = [w.ups.riverton, w.ups.lakeside];
  await w.db.query("update selfserve set address_next_at = now() + interval '1 hour' where campaign = 'lakeside'");
  // Riverton: someone pressed Add its address in Render already.
  w.r.world.domains[u.svc].push({ name: 'riverton.base.win', verificationStatus: 'unverified' });
  let out = await w.runner.round();
  assert.deepEqual(out.address, [['riverton', 'checking']]);
  assert.deepEqual(w.posts(), [recordFor(u)]);
  assert.deepEqual(w.renderWrites(), [checkOf(u)], 'checked, not added');
  assert.deepEqual(await w.steps('riverton'), ['dns asked', 'dns made', 'render-check waiting']);
  assert.equal((await w.row('riverton')).address_step, 'check');
  await w.db.query("update selfserve set address_next_at = now() + interval '1 hour' where campaign = 'riverton'");

  // Lakeside: Render adds it but its answer never comes. Render's list decides, never the answer: it shows the address, so its record is made.
  await w.db.query("update selfserve set address_next_at = null where campaign = 'lakeside'");
  w.r.world.madeButTimedOut({ on: /POST .*\/custom-domains$/ });
  w.r.mark();
  out = await w.runner.round();
  assert.deepEqual(out.address, [['lakeside', 'checking']]);
  assert.deepEqual(await w.steps('lakeside'), ['render-add asked', 'render-add no-answer', 'dns asked', 'dns made']);
  assert.deepEqual(w.r.world.domains[v.svc].map((d) => d.name), ['lakeside.base.win'], 'it was added, though no answer came');
  assert.deepEqual(w.renderWrites(), [addOf(v)]);
  // The next step is Render's check: neither is made again.
  await w.db.query("update selfserve set address_next_at = now() - interval '1 second' where campaign = 'lakeside'");
  w.r.mark();
  let posts = cf.world.posts().length;
  out = await w.runner.round();
  assert.deepEqual(out.address, [['lakeside', 'checking']]);
  assert.equal(cf.world.posts().length, posts, 'no second record');
  assert.deepEqual(w.renderWrites(), [checkOf(v)], 'no second add');
  assert.deepEqual((await w.steps('lakeside')).slice(-1), ['render-check waiting']);
  assert.deepEqual(w.r.world.domains[v.svc].length, 1);
  // And a try from the start with both there already looks before it makes either: nothing is made again.
  await w.db.query("update selfserve set address_step = null, address_next_at = null where campaign = 'lakeside'");
  w.r.mark();
  out = await w.runner.round();
  assert.deepEqual(out.address, [['lakeside', 'checking']]);
  assert.equal(cf.world.posts().length, posts, 'no second record');
  assert.deepEqual(w.renderWrites(), [checkOf(v)], 'no second add');
  assert.deepEqual((await w.steps('lakeside')).slice(-3), ['dns asked', 'dns there', 'render-check waiting']);

  // Two asks at once for one sign-up, from the start: one step runs, the other is told it isn't due.
  cf.world.records = cf.world.records.filter((x) => x.name !== 'lakeside.base.win');
  w.r.world.domains[v.svc].length = 0;
  await w.db.query("update selfserve set address_step = null, address_at = null, address_next_at = null where campaign = 'lakeside'");
  w.r.mark();
  posts = cf.world.posts().length;
  const address = w.r.app.address;
  const both = await Promise.all([address.add('lakeside'), address.add('lakeside'), address.add('lakeside')]);
  assert.deepEqual(both.map((x) => (x.ok ? x.now : x.why)).sort(), ['check', 'not-due', 'not-due']);
  assert.equal(cf.world.posts().length, posts + 1, 'one record');
  assert.deepEqual(w.renderWrites(), [addOf(v)], 'one add');
  // Two runners on one database, both with it: one works the round, and one step is taken.
  await w.db.query("update selfserve set address_step = 'check', address_at = now(), address_next_at = now() - interval '1 second' where campaign = 'lakeside'");
  const second = makeRunner({ db: w.db, me: 'runner-two', fetcher, address: w.r.app.address });
  w.r.mark();
  const rounds = await Promise.all([w.runner.round(), second.round()]);
  assert.deepEqual(rounds.map((x) => x.ran).sort(), [false, true]);
  assert.deepEqual(w.renderWrites(), [checkOf(v)], 'one check');

  // A control centre that stopped part-way through a step (its row still held ahead): the one that
  // starts after asks nothing until the hold has run out, then carries on from what is there.
  cf.world.records = cf.world.records.filter((x) => x.name !== 'lakeside.base.win');
  w.r.world.domains[v.svc].length = 0;
  await w.db.query("update selfserve set address_step = null, address_at = null, address_next_at = null where campaign = 'lakeside'");
  await w.db.query('update signup_settings set lease_by = null, lease_until = null');
  // It stops after Render added the address, before its record: the row is as the step's start left it.
  const send = w.r.world.send;
  let held = null;
  let added = false;
  w.r.world.send = async (method, path, ...rest) => {
    if (method === 'GET' && path.includes('/custom-domains') && added && !held) { held = (await w.row('lakeside')).address_next_at; throw new Error('the process stopped here'); }
    const res = await send(method, path, ...rest);
    if (method === 'POST' && path.endsWith('/custom-domains')) added = true;
    return res;
  };
  await address.add('lakeside');
  w.r.world.send = send;
  assert.ok(secondsTo(held) > ADDRESS_LIMITS.heldSeconds - 10, 'a step in hand holds its row minutes ahead');
  await w.db.query('update selfserve set address_next_at = $1 where campaign = $2', [held, 'lakeside']);
  assert.deepEqual(w.r.world.domains[v.svc].map((d) => d.name), ['lakeside.base.win'], 'Render has its address');
  assert.equal(cf.world.at('lakeside.base.win').length, 0, 'and no record was made yet');
  w.r.again();
  forgetAll();
  const restarted = makeRunner({ db: w.db, me: 'runner-three', fetcher, address: w.r.app.address });
  assert.deepEqual((await w.quiet(() => restarted.round(), 'a restart, its row still held')).address, []);
  assert.deepEqual(await w.quiet(() => w.r.app.address.add('lakeside'), 'asked directly'), { ok: false, why: 'not-due' });
  await w.db.query("update selfserve set address_next_at = now() - interval '1 second' where campaign = 'lakeside'");
  w.r.mark();
  posts = cf.world.posts().length;
  assert.deepEqual((await restarted.round()).address, [['lakeside', 'checking']]);
  assert.equal(cf.world.posts().length, posts + 1, 'its record, now Render’s list shows the address');
  assert.equal(cf.world.at('lakeside.base.win').length, 1);
  assert.deepEqual(w.renderWrites(), [checkOf(v)], 'the address was there: checked, not added again');
  assert.deepEqual(w.r.world.domains[v.svc].map((d) => d.name), ['lakeside.base.win']);
  // In all: one record each, and never one for anything else.
  assert.deepEqual([...new Set(cf.world.posts().map((x) => x.body.name))].sort(), ['lakeside.base.win', 'riverton.base.win']);
  assert.ok(cf.world.posts().every((x) => x.body.type === 'CNAME' && x.body.proxied === false && [u.host, v.host].includes(x.body.content)));
  assert.deepEqual(cf.world.forbidden, []);
  await noSecrets(w);
});

test('Render’s check: 30 seconds apart for 30 minutes, then 5 minutes apart; a day after its server was given, it needs you: Render has not confirmed the address', async (t) => {
  const w = await start(t);
  const u = w.one;
  assert.deepEqual((await w.runner.round()).address, [['riverton', 'checking']]);
  // In its first 30 minutes: 30 seconds apart.
  for (let i = 0; i < 3; i += 1) {
    await w.due();
    w.r.mark();
    assert.deepEqual((await w.runner.round()).address, [['riverton', 'checking']]);
    assert.deepEqual(w.renderWrites(), [checkOf(u)]);
    const s = secondsTo((await w.row()).address_next_at);
    assert.ok(s >= 27 && s <= 30, `30 seconds on: ${s}`);
  }
  // A check Render didn't answer is neither a failed try nor a reason to add again.
  w.r.world.refuse(503, { on: /\/verify$/ });
  await w.due();
  w.r.mark();
  assert.deepEqual((await w.runner.round()).address, [['riverton', 'checking']]);
  let row = await w.row();
  assert.deepEqual([row.address_step, row.address_tries, row.state], ['check', 0, 'reported']);
  assert.ok(!w.renderWrites().includes(addOf(u)));
  // Render stopped listing it (someone removed it there): added again, as a try.
  w.r.world.domains[u.svc].length = 0;
  await w.due();
  assert.deepEqual((await w.runner.round()).address, [['riverton', 'retry']]);
  assert.deepEqual((await w.steps()).at(-1), 'render-check missing');
  row = await w.row();
  assert.deepEqual([row.address_step, row.address_tries, row.address_problem], [null, 1, 'render-missing']);
  await w.due();
  w.r.mark();
  assert.deepEqual((await w.runner.round()).address, [['riverton', 'checking']]);
  assert.deepEqual(w.renderWrites(), [addOf(u)]);
  assert.deepEqual(w.posts(), [recordFor(u)], 'still its one record');
  assert.equal((await w.row()).address_tries, 1, 'the try that failed stays counted');
  // 31 minutes after Render first listed it: 5 minutes apart.
  await w.db.query("update selfserve set address_at = now() - interval '31 minutes' where campaign = 'riverton'");
  for (let i = 0; i < 2; i += 1) {
    await w.due();
    w.r.mark();
    assert.deepEqual((await w.runner.round()).address, [['riverton', 'checking']]);
    assert.deepEqual(w.renderWrites(), [checkOf(u)]);
    const s = secondsTo((await w.row()).address_next_at);
    assert.ok(s >= 295 && s <= 300, `5 minutes on: ${s}`);
    assert.deepEqual((await w.quiet(() => w.runner.round(), 'within its 5 minutes')).address, []);
  }
  // 24 hours after its server was given: no more is asked, and it needs you.
  await w.db.query("update selfserve set claimed_at = now() - interval '24 hours 1 minute' where campaign = 'riverton'");
  await w.due();
  const out = await w.quiet(() => w.runner.round(), 'a day on');
  assert.deepEqual(out.address, [['riverton', 'needs-person']]);
  row = await w.row();
  assert.deepEqual([row.state, row.address_problem, row.address_next_at, row.failed_at], ['needs_person', 'unconfirmed', null, null]);
  assert.deepEqual((await w.steps()).at(-1), 'render-check needs-person');
  const page = await w.page();
  assert.ok(page.includes('Address: Needs you: Render has not confirmed the address'));
  assert.equal(await w.againOffered(), true);
  assert.deepEqual(w.hq.reports, []);
  for (let i = 0; i < 2; i += 1) assert.deepEqual((await w.quiet(() => w.runner.round(), 'needing a person')).address, []);
});

// Render confirmed the address (its step is 'done', and nothing more is
// asked of anyone for it), but it never answers from its server: the watch
// never connects it. A day after its server was given it needs you, as
// any other address that couldn't be finished does.
test('Render confirmed the address, but it never answers: a day after its server was given it needs you, from rows alone; sales aren’t paused and HQ isn’t told of a problem', async (t) => {
  const w = await start(t);
  const u = w.one;
  const SILENT = 'Render confirmed the address, but a day on it still hasn’t answered from its server';
  // Render has it and has confirmed it: its page has no Add its address to press, so the card never sends anyone to one.
  const NOTHING_TO_ADD = 'Render has its address and has confirmed it, so nothing is left to add by hand. Look at what answers at riverton.base.win, and at how its server is on riverton’s page. It shows as Connected here by itself once its address answers from its server.';
  assert.equal(addressProblem('silent'), SILENT);
  // Added, then confirmed by Render.
  assert.deepEqual((await w.runner.round()).address, [['riverton', 'checking']]);
  w.r.world.dnsReady = ['riverton.base.win'];
  await w.due();
  assert.deepEqual((await w.runner.round()).address, [['riverton', 'confirmed']]);
  let row = await w.row();
  assert.deepEqual([row.state, row.address_step, row.address_next_at, row.live_at], ['reported', 'done', null, null]);
  const stepsThen = await w.steps();
  // Within its day, to the last minute: left as it is, and nothing asked.
  await w.db.query("update selfserve set claimed_at = now() - interval '23 hours 59 minutes' where campaign = 'riverton'");
  for (let i = 0; i < 2; i += 1) assert.deepEqual((await w.quiet(() => w.runner.round(), 'within its day')).address, []);
  assert.deepEqual([(await w.row()).state, (await w.row()).address_problem], ['reported', null]);
  assert.ok((await w.page()).includes('Address: Connecting: Render has confirmed it, waiting for it to answer'));
  // A day on: it needs you. Neither Cloudflare nor Render is asked anything for it.
  await w.db.query("update selfserve set claimed_at = now() - interval '24 hours 1 minute' where campaign = 'riverton'");
  let out = await w.quiet(() => w.runner.round(), 'a day on');
  assert.deepEqual(out.address, [['riverton', 'needs-person']]);
  row = await w.row();
  assert.deepEqual([row.state, row.address_problem, row.address_step, row.address_next_at, row.failed_at, row.problem], ['needs_person', 'silent', 'done', null, null, null]);
  assert.deepEqual((await w.steps()).slice(stepsThen.length), ['answer needs-person'], 'one line on the log');
  assert.deepEqual((await w.lines()).at(-1), { action: 'signup.address', campaign: 'riverton', operator_id: null, payload: { slug: 'riverton', step: 'answer', result: 'needs-person' } });
  assert.equal(wordsFor('signup.address', { slug: 'riverton', step: 'answer', result: 'needs-person' }), 'A sign-up’s address needs a person');
  // Sales aren't paused for it, and HQ isn't told of a problem: it has its link and its server.
  assert.equal((await w.db.query('select breaker_at from signup_settings')).rows[0].breaker_at, null);
  assert.deepEqual(w.hq.reports, []);
  assert.ok(w.hq.states.length && w.hq.states.every((s) => s.breaker === false));
  let page = await w.page();
  assert.ok(page.includes(`riverton Riverton Example Society · Organization Link sent: its own address isn’t connected Address: Needs you: ${SILENT} Paid`));
  assert.ok(page.includes(`Try the address again can be pressed once. ${NOTHING_TO_ADD}`));
  assert.ok(!page.includes('press Add its address'), 'no press that isn’t there');
  assert.equal(await w.againOffered(), true);
  // Adding addresses by themselves turned off: the same words, and no press offered.
  await w.set({ auto_address: false });
  page = await w.quiet(() => w.page(), 'the page, off');
  assert.ok(page.includes(`Addresses aren’t added by themselves now. ${NOTHING_TO_ADD}`));
  assert.ok(!page.includes('press Add its address'));
  assert.equal(await w.againOffered(), false);
  await w.set({ auto_address: true });
  page = await w.page();
  assert.doesNotMatch(page, /Sales are paused/);
  // Needing a person, it is left alone.
  for (let i = 0; i < 2; i += 1) assert.deepEqual((await w.quiet(() => w.runner.round(), 'needing a person')).address, []);
  assert.equal((await w.steps()).length, stepsThen.length + 1);

  // Try the address again: a new day. Render lists it and confirms it again; no second record, no second add.
  w.r.again();
  const res = await w.r.b.post('/signups/address-again', { id: u.signup, code: await w.r.code() });
  assert.equal(res.status, 303);
  w.r.mark();
  out = await w.runner.round();
  assert.deepEqual(out.address, [['riverton', 'confirmed']]);
  assert.deepEqual(w.posts(), [recordFor(u)], 'one record, ever');
  assert.ok(!w.renderWrites().includes(addOf(u)), 'not added again');
  row = await w.row();
  assert.deepEqual([row.state, row.address_step, row.address_problem], ['reported', 'done', null]);
  // Its new day is counted from the press, not from when its server was given.
  assert.deepEqual((await w.quiet(() => w.runner.round(), 'within its new day')).address, []);
  assert.equal((await w.row()).state, 'reported');
  // That day gone too: it needs you again, and from here it is by hand.
  await w.db.query("update selfserve set address_again_at = now() - interval '24 hours 1 minute' where campaign = 'riverton'");
  out = await w.quiet(() => w.runner.round(), 'its second day run out');
  assert.deepEqual(out.address, [['riverton', 'needs-person']]);
  assert.equal((await w.row()).address_problem, 'silent');
  page = await w.page();
  assert.ok(page.includes(`Address: Needs you: ${SILENT}`));
  assert.ok(page.includes(`Its address was tried again once already. ${NOTHING_TO_ADD}`));
  assert.ok(!page.includes('press Add its address'));
  assert.equal(await w.againOffered(), false);
  // It answers from its server after all: the watch connects it, as any other.
  health.set('https://riverton.base.win', { ok: true, database: 'ok', env: 'production', instance: u.instance, ownOrigin: u.origin });
  forgetAll();
  out = await w.runner.round();
  assert.deepEqual(out.watched, [['riverton', 'live']]);
  assert.deepEqual(out.address, []);
  row = await w.row();
  assert.deepEqual([row.state, row.address_problem, Boolean(row.live_at)], ['live', null, true]);
  assert.deepEqual(w.hq.reports.map((x) => x.state), ['live'], 'HQ was told it is connected, and never of a problem');
  assert.equal((await w.db.query('select breaker_at from signup_settings')).rows[0].breaker_at, null);
  await noSecrets(w);
  assert.equal((await verifyLog(w.db)).ok, true);
});

test('confirmed but never answering: six a round at most, only ones a day on, never one that is connected, and not while adding addresses by themselves is off', async (t) => {
  const w = await start(t, { slugs: [] });
  // Rows alone: eight confirmed more than a day ago, one confirmed today, one connected, one that already needs you.
  const make = async (name, sql) => {
    await w.db.transaction((tx) => createCampaign(tx, { name, display: `${name} Example`, kind: 'client' }));
    await w.db.query(`insert into selfserve (signup_id, campaign, pool, kind, state, claimed_at, reported_at, address_step, live_at, address_problem)
      values ($1, $2, 'pool-zzzzzz', 'organization', ${sql})`, [id(), name]);
  };
  const old = ['northside', 'eastside', 'westside', 'southside', 'hillside', 'lakeside', 'bayside', 'dockside'];
  for (const [i, name] of old.entries()) await make(name, `'reported', now() - interval '25 hours', now() - interval '25 hours' + make_interval(secs => ${i}), 'done', null, null`);
  await make('today', "'reported', now() - interval '2 hours', now() - interval '2 hours', 'done', null, null");
  await make('connected', "'live', now() - interval '25 hours', now() - interval '25 hours', 'done', now() - interval '20 hours', null");
  await make('stopped', "'needs_person', now() - interval '25 hours', now() - interval '25 hours', 'done', null, 'silent'");
  // One the watch has seen answer, though HQ hasn't taken that it is connected yet (it doesn't here): still 'reported', and never moved.
  await make('answered', "'reported', now() - interval '26 hours', now() - interval '26 hours', 'done', now() - interval '1 hour', null");
  w.hq.reportStatus = [503];
  const states = async () => Object.fromEntries((await w.db.query('select campaign, state, address_problem from selfserve')).rows.map((x) => [x.campaign, x.address_problem ? `${x.state} ${x.address_problem}` : x.state]));
  // Off: nothing moves.
  await w.set({ auto_address: false });
  assert.deepEqual(Object.keys(await w.quiet(() => w.runner.round(), 'off')), ROUND_KEYS);
  const before = await states();
  for (const name of [...old, 'today']) assert.equal(before[name], 'reported', name);
  assert.deepEqual(await w.lines(), []);
  // On: the six longest waiting this round, the other two the next; nothing asked of Cloudflare or Render.
  await w.set({ auto_address: true });
  let out = await w.quiet(() => w.runner.round(), 'the first round');
  assert.deepEqual(out.address, old.slice(0, 6).map((name) => [name, 'needs-person']));
  out = await w.quiet(() => w.runner.round(), 'the second round');
  assert.deepEqual(out.address, old.slice(6).map((name) => [name, 'needs-person']));
  assert.deepEqual((await w.quiet(() => w.runner.round(), 'the third round')).address, []);
  const now = await states();
  for (const name of old) assert.equal(now[name], 'needs_person silent', name);
  assert.deepEqual([now.today, now.connected, now.stopped, now.answered], ['reported', 'live', 'needs_person silent', 'reported']);
  assert.deepEqual((await w.lines()).map((l) => [l.campaign, l.payload.step, l.payload.result]), old.map((name) => [name, 'answer', 'needs-person']), 'one line each, and none for the others');
  // Sales aren't paused, whatever the number, and HQ isn't told of a problem.
  const s = (await w.db.query('select breaker_at from signup_settings')).rows[0];
  assert.equal(s.breaker_at, null);
  assert.equal((await w.db.query('select count(*)::int as n from selfserve where failed_at is not null')).rows[0].n, 0);
  assert.deepEqual(w.hq.reports.map((x) => x.state), ['live'], 'only the one that answered, as connected');
  assert.deepEqual(w.posts(), []);
  assert.equal((await verifyLog(w.db)).ok, true);
});

test('the names HQ is told are taken: the campaigns’, and with addresses added by themselves the zone’s first labels too, read at most every 10 minutes', async (t) => {
  const w = await start(t, { slugs: [] });
  await w.set({ mode: 'preview', per_day: 1, total: 1 });
  cf.world.add('CNAME', 'oldsite.base.win', 'elsewhere.example.org');
  cf.world.add('A', 'deep.under.base.win', '192.0.2.44');
  cf.world.add('CNAME', '*.wild.base.win', 'elsewhere.example.org');
  // Records no campaign's name could be: HQ is never told these (it takes the list whole or not at all).
  for (const odd of ['has space', 'under_score', 'bell\u0007here', 'ünï', '-dash', 'dash-', 'a'.repeat(64), 'dot.']) cf.world.add('TXT', `${odd}.base.win`, 'v=example');
  const names = (await w.db.query('select name from campaigns order by name')).rows.map((x) => x.name);
  // The first round tells HQ before the zone is read: telling HQ never waits on Cloudflare.
  const order = [];
  cf.world.onCall = () => order.push('cloudflare');
  const told = w.hq.states;
  let out = await w.runner.round();
  assert.equal(out.pushed, 'ok');
  assert.deepEqual(out.address, []);
  assert.deepEqual(told[0].taken, names);
  assert.ok(order.length > 0, 'the zone was read at the end of the round');
  assert.ok(cf.world.received.every((x) => x.method === 'GET'), 'a read only');
  // From the next: the zone's first labels too, never a _ name, a wildcard or base.win itself.
  out = await w.runner.round();
  const zone = ['oldsite', 'ops', 'staging', 'under', 'wild', 'www'];
  assert.deepEqual(told[1].taken, [...new Set([...names, ...zone])]);
  assert.ok(told[1].taken.every((x) => typeof x === 'string' && x.length <= 100) && told[1].taken.length <= 1000);
  assert.ok(!told[1].taken.some((x) => x.startsWith('_') || x.includes('*') || x.includes('.')));
  assert.ok(told[1].taken.every((x) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x)), 'each a name a campaign could have: letters, numbers and dashes');
  // Read again no sooner than 10 minutes on.
  const reads = cf.world.received.length;
  for (let i = 0; i < 3; i += 1) await w.runner.round();
  assert.equal(cf.world.received.length, reads);
  // Cloudflare down: the names read before are still sent.
  cf.world.fault('fail', { times: Infinity });
  await w.runner.round();
  assert.deepEqual(told.at(-1).taken, [...new Set([...names, ...zone])]);
  // The setting off: the campaigns' names alone, and Cloudflare isn't asked.
  await w.set({ auto_address: false });
  out = await w.quiet(() => w.runner.round(), 'off');
  assert.deepEqual(Object.keys(out), ROUND_KEYS);
  assert.deepEqual(told.at(-1).taken, names);
  // Never read (a restart while Cloudflare is down): the campaigns' names alone, and the round goes on.
  await w.set({ auto_address: true });
  forgetAll();
  noDnsEnv();
  sharedDns();
  dnsEnv(cf.base);
  out = await w.runner.round();
  out = await w.runner.round();
  assert.equal(out.pushed, 'ok');
  assert.deepEqual(told.at(-1).taken, names);
  // Sign-ups off: HQ sells nothing, so the zone isn't read for it.
  cf.world.clear();
  forgetAll();
  await w.set({ mode: 'off' });
  out = await w.quiet(() => w.runner.round(), 'sign-ups off');
  assert.deepEqual(told.at(-1).taken, names);
  assert.deepEqual(w.hq.bad, []);
  await noSecrets(w);
});

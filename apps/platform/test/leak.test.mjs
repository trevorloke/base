// The control centre's secrets never leave it: with OPS_SETUP_CODE,
// OPS_SECRET and PLATFORM_SIGNING_KEY set to sentinels, a full run (setup,
// sign-in, a new campaign, its address, the sample, Open, Invite, a stale
// code, the key, the log, sign out and a recovery code) shows none of them
// (nor the Ed25519 seed in hex or base64) in any body, header, stdout or
// stderr line, or table row; and no row holds the authenticator key or a
// recovery code as typed.
// The same for the Render key: RENDER_API_KEY is a sentinel too, and the
// run goes on through the Render pages against a stand-in for Render on a
// real listener (the board, Check Render’s answers, Connect, a campaign's
// page, each change, a wrong code, a change that fails, a refused key). The
// listener did receive the key; nothing else did. And nothing Render holds
// that must not be read (an email key, a database address, a commit's
// message, the owner's email, Render's own words) is anywhere either.
// Stage 2: the run makes a campaign in Render too, and the new database's
// address goes to Render once, in the creating call for its own service,
// and is nowhere here.
// base.win's DNS in Cloudflare: CLOUDFLARE_DNS_TOKEN is a sentinel too, with
// a stand-in for Cloudflare on a real listener, so the run's Add its
// address makes the campaign's DNS record there and Check Render’s answers
// reads the zone. The listener did receive the token, in one header;
// nothing else did, and nothing of Cloudflare's own words is anywhere.
// Self-serve sign-ups: a whole sign-up, from HQ's paid row to its address
// connected, with HQ's sign-up desk and a ready server as stand-ins. The
// person's name, email and phone, the one-time links and every token sent
// are nowhere here either.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { baseEnv, setUp, codeNow, browser } from './helpers.mjs';
import { fakeWorld, startFakeRender, IDS, SENTINELS as RENDER_HOLDS } from './fake-render.mjs';
import { fakeHq, fakeServer, readyAnswer, paid, APPLICANT, closeAll } from './fake-signup.mjs';
import { startFakeCloudflare, TOKEN as DNS_TOKEN, ZONE, CF_WORDS } from './fake-cloudflare.mjs';
import { keysOf } from './verify-platform.mjs';

baseEnv();
const SENTINELS = {
  OPS_SETUP_CODE: 'SENTINEL-SETUP-CODE-7f3a9c1e5b2d4f60',
  OPS_SECRET: 'SENTINEL-OPS-SECRET-1c9e4a7b3f5d2e80',
  PLATFORM_SIGNING_KEY: 'SENTINEL-SIGNING-KEY-5d2b8e4f1a7c3b90',
  RENDER_API_KEY: 'SENTINEL-RENDER-API-KEY-9e2b6d4a1c7f3e50',
  CLOUDFLARE_DNS_TOKEN: DNS_TOKEN,
};
Object.assign(process.env, SENTINELS);
// The stand-in for Render: a real listener (on a port of its own, so this
// file can run beside the others), taking only this key.
const world = fakeWorld();
world.key = SENTINELS.RENDER_API_KEY;
const leakIds = world.addClient('leak');
const fakeRender = await startFakeRender({ port: 0, world });
after(() => fakeRender.close());
after(closeAll);
// The stand-in for Cloudflare, taking only this token.
const fakeDns = await startFakeCloudflare();
after(() => fakeDns.close());
Object.assign(process.env, { RENDER_SERVICE_ID: IDS.platform, OPS_ALLOW_LOCAL: '1', OPS_RENDER_API: fakeRender.base, CLOUDFLARE_ZONE_ID: ZONE, OPS_DNS_API: fakeDns.base });
const { seedOf, publicKeyOf, currentKid } = await import('../keys.mjs');
const { openDb } = await import('../db.mjs');
const { makeApp } = await import('../server.mjs');

const seed = seedOf(SENTINELS.PLATFORM_SIGNING_KEY);
const FORBIDDEN = [...Object.values(SENTINELS), seed.toString('hex'), seed.toString('base64'), seed.toString('base64url'),
  ...Object.values(RENDER_HOLDS), 'SENTINEL-RENDER-BODY', 'SENTINEL-COMMIT-MESSAGE', 'SENTINEL-OWNER-EMAIL', CF_WORDS];

// Every byte that goes out: bodies and headers, and the process's own output.
const out = [];
const tap = (stream) => {
  const write = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => { out.push(String(chunk)); return write(chunk, ...rest); };
};
tap(process.stdout);
tap(process.stderr);

const A = 'https://base-win-leak.onrender.com';
const S = 'https://base-win-staging.onrender.com';
const INST = 'EBESExQVFhcYGRobHB0eHw';
const MADE = 'https://base-win-made.onrender.com';
const fetcher = async (url) => {
  const origin = url.startsWith(S) ? S : url.startsWith(MADE) ? MADE : A;
  return { status: 200, ms: 3, body: JSON.stringify({
    ok: true, database: 'ok', env: url.startsWith(S) ? 'staging' : 'production', commit: 'd9130ae', tzdataCurrent: true, ownOrigin: origin,
    instance: url.startsWith(S) ? 'SSSSSSSSSSSSSSSSSSSSSS' : url.startsWith(MADE) ? 'MMMMMMMMMMMMMMMMMMMMMM' : INST, address: 'https://leak.base.win', entry: 'ready', platformKids: [currentKid()], setupOpen: false, campaignMade: true, store: 'postgres',
  }) };
};

const db = await openDb(process.env.DATABASE_URL || '', { max: Number(process.env.PG_POOL_MAX) || 5 });
if (process.env.DATABASE_URL) {
  await db.query('delete from selfserve; delete from signup_actions');
  await db.query('delete from ops_sessions; delete from operator_setup; delete from setup_tries; delete from operators');
  await db.query('delete from render_jobs');
  await db.query("delete from checklist; delete from checks; delete from environments where campaign <> 'sample'; delete from campaigns where name <> 'sample'; update environments set server_url = null, instance = null, render_service = null, render_db = null");
}
const app = makeApp({ db, fetcher, waits: { readyEveryMs: 0, readyTries: 3, lookEveryMs: 0 } });
const seen = [];
const recorded = { request: async (...args) => {
  const res = await app.request(...args);
  const body = await res.clone().text();
  seen.push(body, JSON.stringify([...res.headers]));
  return res;
} };

let op = null;
test('a full run leaks no secret anywhere', async () => {
  console.log('leak test: starting a full run');
  op = await setUp(recorded, db);
  const b = op.b;
  const totpSecret = op.secret;
  const steps = [
    () => b.get('/'),
    () => b.post('/new', { name: 'leak', display: 'Leak Example', city: 'Exampleton', province: 'BC', rules: 'bc-municipal', tz: 'America/Vancouver', races: 'council', sw: '50.6, -120.5', ne: '50.8, -120.2' }),
    () => b.get('/c/leak/setup'),
    () => b.post('/c/leak/setup', { server_url: A }),
    () => b.get('/c/leak/setup'),
    () => b.post('/sample', { server_url: S }),
    () => b.post('/c/leak/check-now', {}),
    () => b.get('/c/leak'),
    () => b.post('/c/leak/open', { env: 'production' }),
    () => b.post('/c/leak/invite', { env: 'production', email: 'sam@example.org' }),
    () => b.post('/c/sample/open', { env: 'staging' }),
    () => b.get('/key'),
    () => b.get('/log'),
    () => b.get('/healthz'),
    async () => { await db.query("update ops_sessions set code_at = now() - interval '11 minutes'"); return b.post('/c/leak/open', { env: 'production' }); },
    async () => b.post('/c/leak/open', { env: 'production', code: await codeNow(db, totpSecret) }),
    () => b.post('/signout', {}),
  ];
  for (const step of steps) {
    const res = await step();
    assert.ok(res.status < 500, `${res.status}`);
  }
  assert.ok(out.length > 0);
  // Sign in again with a recovery code.
  const again = browser(recorded);
  const res = await again.post('/signin', { email: op.email, password: op.password, code: op.codes[0] });
  assert.equal(res.status, 303);

  // The Render pages, against the listener, with the key set.
  const code = () => codeNow(db, totpSecret);
  const change = async (name, what, { wrong = false, who = again } = {}) => {
    const asked = await who.post(`/c/${name}/render/${what}`, {});
    const job = /name="job" value="([0-9a-f]{32})"/.exec(await asked.text())?.[1];
    assert.ok(job, `${name} ${what}: the page that says what will happen (${asked.status})`);
    if (wrong) assert.equal((await who.post(`/c/${name}/render/${what}`, { job, code: '000000' })).status, 401);
    const done = await who.post(`/c/${name}/render/${what}`, { job, code: await code() });
    assert.equal(done.status, 303, `${name} ${what}`);
  };
  assert.equal((await again.get('/render')).status, 200);
  assert.equal((await again.post('/render/check', {})).status, 200);
  await change('sample', 'link');
  await change('leak', 'link');
  assert.equal((await again.post('/render/check', {})).status, 200);
  assert.equal((await again.get('/c/leak/render')).status, 200);
  await change('leak', 'key', { wrong: true });
  world.finishDeploys(leakIds.id);
  for (const what of ['restart', 'domain', 'close-db', 'deploy']) await change('leak', what);
  for (const path of ['/c/leak/render', '/c/sample/render', '/render', '/log', '/key', '/c/leak']) assert.equal((await again.get(path)).status, 200, path);
  // Stage 2: a whole make (Check Render’s answers above, with the sample connected, opened the gate),
  // from a second sign-in (each session may type ten codes in 15 minutes).
  const maker = browser(recorded, { ip: '203.0.113.10' });
  assert.equal((await maker.post('/signin', { email: op.email, password: op.password, code: await code() })).status, 303);
  assert.equal((await maker.post('/new', { name: 'made', display: 'Made Example', city: 'Exampleton', province: 'BC', rules: 'bc-municipal', tz: 'America/Vancouver', races: 'council', sw: '50.6, -120.5', ne: '50.8, -120.2' })).status, 303);
  assert.equal((await maker.get('/c/made/setup')).status, 200);
  world.never('available');
  await change('made', 'make', { who: maker });
  world.lift('available');
  await change('made', 'make', { who: maker });
  assert.equal((await maker.get('/c/made/setup')).status, 200);
  const madeSvc = world.service('base-win-made');
  assert.ok(madeSvc && world.database('base-win-made-db'), 'the run made a database and a service');
  const carried = world.received.filter((x) => JSON.stringify(x.body ?? null).includes(RENDER_HOLDS.newDb));
  assert.deepEqual(carried.map((x) => `${x.method} ${x.path} ${x.body.name}`), ['POST /services base-win-made'], 'the new database’s address went to Render once, in its own service’s creating call');
  // A change that fails; then (what was read is forgotten after any change) a key Render refuses.
  world.refuse(500, { on: /\/restart$/ });
  await change('sample', 'restart');
  world.refuse(401, { on: /./, times: Infinity });
  assert.match(await (await again.get('/render')).text(), /Render refused the key/);
  assert.equal((await again.post('/c/leak/render/restart', {})).status, 409);
  world.up();
  assert.deepEqual(world.forbidden, [], 'nothing forbidden was asked of Render');
  assert.ok(world.received.length > 40, `requests to Render: ${world.received.length}`);
  assert.ok(world.received.every((r) => r.auth === `Bearer ${SENTINELS.RENDER_API_KEY}`), 'Render’s listener did receive the key, on every request');
  for (const r of world.received) {
    const rest = { ...r.headers };
    delete rest.authorization;
    assert.ok(!JSON.stringify([r.path, r.body, rest]).includes(SENTINELS.RENDER_API_KEY), 'and only in that one header');
  }
  assert.ok(world.settingsOf(leakIds.id).BASE_PLATFORM_PUBKEY === publicKeyOf(SENTINELS.PLATFORM_SIGNING_KEY).publicKey, 'the run set base.win’s key there');
  // Cloudflare: the run made leak.base.win's record there, and read the zone.
  const dnsSeen = fakeDns.world.received;
  assert.deepEqual(fakeDns.world.posts().map((x) => x.body.name), ['leak.base.win'], 'the run made the campaign’s DNS record');
  assert.ok(dnsSeen.some((x) => /per_page=100&page=1$/.test(x.path)), 'and Check Render’s answers read the zone');
  assert.ok(dnsSeen.every((x) => x.auth === `Bearer ${DNS_TOKEN}`), 'Cloudflare’s listener did receive the token, on every request');
  for (const x of dnsSeen) {
    const rest = { ...x.headers };
    delete rest.authorization;
    assert.ok(!JSON.stringify([x.path, x.body, rest]).includes(DNS_TOKEN), 'and only in that one header');
  }
  assert.ok(!world.received.some((x) => JSON.stringify(x).includes(DNS_TOKEN)), 'Render never saw it');
  assert.deepEqual(fakeDns.world.forbidden, []);

  const opened = seen.join('\n');
  assert.match(opened, /Connected to Render: base\.win/, 'the run opened the Render pages');
  assert.match(opened, /Render did it/);
  assert.match(opened, /Cloudflare: reads base\.win’s DNS/, 'the run read base.win’s DNS');
  assert.match(opened, /bw-entry\.v1\./, 'the run opened desks');
  assert.match(opened, /id="env-block"/, 'the run made a campaign and showed its block');
  assert.ok(opened.includes(publicKeyOf(SENTINELS.PLATFORM_SIGNING_KEY).publicKey), 'the public key is shown');

  let rows = '';
  for (const t of ['operators', 'operator_setup', 'setup_tries', 'ops_sessions', 'campaigns', 'environments', 'checks', 'checklist', 'ops_log', 'ops_chain', 'render_jobs']) {
    rows += JSON.stringify((await db.query(`select * from ${t}`)).rows);
  }
  const everywhere = { bodiesAndHeaders: opened, output: out.join(''), rows };
  for (const [where, text] of Object.entries(everywhere)) {
    for (const secret of FORBIDDEN) assert.ok(!text.includes(secret), `${where} holds ${secret.slice(0, 12)}…`);
  }
  assert.ok(!rows.includes(totpSecret), 'the authenticator key is only sealed');
  for (const code of op.codes) assert.ok(!rows.includes(code), 'recovery codes are only hashed');
  assert.ok(!rows.includes('sam@example.org'), 'the invited email is only hashed');
  assert.ok(rows.includes(leakIds.id) && rows.includes('"render.result"'), 'the rows do hold Render’s ids and the changes made');
});

// ── Self-serve sign-ups ──
test('a sign-up leaks nothing: not the person, not its links, not a token sent, nor any secret above', async () => {
  const { makeRunner, forgetAll } = await import('../signup-runner.mjs');
  const { createCampaign } = await import('../campaigns.mjs');
  // HQ and the ready server take this run's key (base.win's, from the sentinel).
  const keys = keysOf(publicKeyOf(SENTINELS.PLATFORM_SIGNING_KEY).publicKey);
  const hq = await fakeHq({ keys });
  const s0 = await fakeServer({ keys });
  // Over the wire the fresh start above took HQ's card too: back as db.sql has it.
  await db.query("insert into campaigns (name, display, kind) values ('hq', 'base.win HQ', 'hq') on conflict (name) do nothing");
  await db.query("insert into environments (campaign, env) values ('hq', 'production') on conflict (campaign, env) do nothing");
  await db.query("update environments set server_url = $1 where campaign = 'hq'", [hq.origin]);
  await db.transaction((tx) => createCampaign(tx, { name: 'pool-leaksa', display: 'Ready server', kind: 'pool', serverUrl: s0.origin }));
  await db.query("update environments set instance = $1, instance_at = now(), render_service = 'srv-pool-leaksa-0000000000', render_db = 'dpg-pool-leaksa-0000000000' where campaign = 'pool-leaksa'", [s0.instance]);
  const answers = new Map([[s0.origin, readyAnswer(s0)]]);
  const signupFetcher = async (url) => {
    const h = answers.get(new URL(url).origin);
    if (!h) { const e = new Error('ECONNREFUSED'); e.name = 'ECONNREFUSED'; throw e; }
    return { status: 200, ms: 3, body: JSON.stringify(h) };
  };
  const runner = makeRunner({ db, me: 'leak-runner', fetcher: signupFetcher });
  const round = async () => { await db.query('update signup_settings set lease_by = null, lease_until = null'); return runner.round(); };
  const b = browser(recorded, { ip: '203.0.113.12' });
  assert.equal((await b.post('/signin', { email: op.email, password: op.password, code: await codeNow(db, op.secret) })).status, 303);
  // HQ's desk says its Stripe key is live; Open, with a code.
  hq.stripe = 'live';
  await round();
  assert.equal((await b.post('/signups/settings', { mode: 'open', per_day: '10', total: '25', temp_link: 'on', code: await codeNow(db, op.secret) })).status, 303);
  // A paid sign-up: claimed, set up, its link sent.
  const row = paid({ slug: 'leakfree' });
  hq.rows = [row];
  const out1 = await round();
  assert.deepEqual([out1.claimed, out1.setUp], ['leakfree', [['leakfree', 'reported']]]);
  for (const path of ['/signups', '/', '/c/leakfree', '/log', '/c/leakfree/render']) assert.ok((await b.get(path)).status < 500, path);
  // A new link, and its address connected.
  assert.equal((await b.post('/signups/link', { id: row.id, code: await codeNow(db, op.secret) })).status, 200);
  // A minute on (each address is asked at most once a minute), it answers from its server.
  answers.set('https://leakfree.base.win', readyAnswer(s0, { campaignMade: true }));
  forgetAll();
  const out2 = await round();
  assert.deepEqual(out2.watched, [['leakfree', 'live']]);
  for (const path of ['/signups', '/c/leakfree', '/log']) assert.equal((await b.get(path)).status, 200, path);
  // The run did what it says.
  assert.deepEqual(hq.bad, []);
  assert.equal(s0.calls.length, 2);
  assert.equal(s0.links.length, 2);
  assert.deepEqual(hq.reports.map((r) => r.state), ['claimed', 'claimed', 'live']);
  assert.equal(s0.calls[0].admin.email, APPLICANT.email, 'the person’s details went to their own server, in its set-up');

  let rows = '';
  for (const t of ['campaigns', 'environments', 'checks', 'ops_log', 'selfserve', 'signup_settings', 'signup_actions', 'render_jobs', 'ops_sessions']) {
    rows += JSON.stringify((await db.query(`select * from ${t}`)).rows);
  }
  const tokens = [...hq.seen, ...s0.seen].map((s) => s.headers['x-base-token']);
  assert.ok(tokens.length >= 8 && tokens.every((x) => /^bw-(ops|boot)\.v1\./.test(x)), 'every call carried its token');
  const never = [...FORBIDDEN, APPLICANT.name, APPLICANT.email, APPLICANT.phone, ...s0.links, ...tokens];
  const everywhere = { bodiesAndHeaders: seen.join('\n'), output: out.join(''), rows };
  for (const [where, text] of Object.entries(everywhere)) {
    for (const secret of never) assert.ok(!text.includes(secret), `${where} holds ${secret.slice(0, 12)}…`);
  }
  assert.ok(rows.includes('"signup.sent"') && rows.includes('"signup.live"'), 'the rows do hold the sign-up’s steps');
});

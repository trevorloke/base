// Ready servers (pool.mjs): a server and its own database, made in Render
// ahead of time by a press with a code, over the in-memory stand-in for
// Render (fake-render.mjs), with the real client and the real make steps.
//   What is made: base-win-pool-<six random> and its database, closed to
//     the internet. Small is on the smallest database plan, Standard on a
//     client's. Its settings are generic production ones and base.win's
//     key: nothing about anyone, and no address.
//   The gate: Check Render’s answers, passed with the sample connected, on
//     this version, in the same workspace. Small also needs base-platform-db
//     read as basic_256mb.
//   The limits: 5 waiting at once and 3 made a day, apart from the 2 client
//     campaigns a day.
//   A press that stopped carries on the way Make it in Render does: it looks
//     first and adopts only what its own make asked for.
//   The rows: never on the campaigns list; under Ready servers on the Render
//     page, each with its state.
// Every test ends with nothing forbidden asked of Render.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OWNER, REPO, SENTINELS } from './fake-render.mjs';
import { rig } from './render-rig.mjs';
import { baseEnv } from './helpers.mjs';
import { RESERVED, NAME_RE, POOL_NAME_RE, newPoolName, listCampaigns, createCampaign } from '../campaigns.mjs';
import { RESERVED as DOOR_RESERVED } from '../../door/door.mjs';
import { poolSettings, makeable, neededFor, domainFor, guard, madeHere, makeRefusal } from '../render-guard.mjs';
import { POOL_MAX, POOL_MAKES_A_DAY, startPoolMake } from '../pool.mjs';
import { brandKey, brandNote, PRESET_KEYS, presetFor } from '../../../server/lib/preset.js';
import { parseKeys } from '../../../server/lib/entry.js';
import { appendLog, verifyLog } from '../log.mjs';
import { wordsFor } from '../words.mjs';
import { pubkeyValue } from '../keys.mjs';

const flat = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
// Check Render’s answers, with the sample connected: the gate opens.
const openGate = async (r) => {
  if (!(await r.env('sample'))?.render_service) await r.connect('sample');
  const res = await r.b.post('/render/check', {});
  assert.equal(res.status, 200);
  return flat(await res.text());
};
// Make a ready server: the Render page's form, its size and a code typed for it.
const press = async (r, plan, more = {}) => r.b.post('/c/_pool/render/pool', { plan, code: await r.code(), ...more });
const pools = async (r) => (await r.db.query("select * from campaigns where kind = 'pool' order by created_at, name")).rows;
const newest = async (r) => (await pools(r)).at(-1);
const madeAny = (r) => r.world.calls.some((c) => c.method === 'POST' && /^\/(services|postgres)$/.test(c.path));
const clean = (world) => {
  assert.deepEqual(world.forbidden, []);
  for (const c of world.calls) assert.notEqual(c.method, 'DELETE');
};
// The Render page's Ready servers section, as words.
const section = async (r) => {
  const body = (await r.page('/render')).body;
  const at = body.indexOf('<h2 id="ready-servers">Ready servers</h2>');
  assert.ok(at > 0, 'the Render page has its Ready servers section');
  return { body, words: flat(body.slice(at, body.indexOf('</section>', at))), html: body.slice(at, body.indexOf('</section>', at)) };
};
const NEW = { city: 'Exampleton', province: 'BC', rules: 'bc-municipal', tz: 'America/Vancouver', races: 'council', sw: '50.6, -120.5', ne: '50.8, -120.2' };

test('a Small press: base-win-pool-…-db on Basic 256 MB, closed to the internet, then base-win-pool-… with generic settings only, and no address', async () => {
  const r = await rig({ campaigns: ['sample'] });
  await openGate(r);
  r.mark();
  // What is on the log when each thing is asked for.
  const send = r.world.send;
  const seen = [];
  r.world.send = async (method, path, body) => {
    if (method === 'POST' && /^\/(postgres|services)$/.test(path)) {
      const lines = (await r.db.query("select action, payload from ops_log where action in ('pool.make', 'render.start') and campaign like 'pool-%' order by seq")).rows;
      seen.push(lines.map((l) => (l.action === 'pool.make' ? 'pool.make' : l.payload.step || l.payload.what)));
    }
    return send(method, path, body);
  };
  const res = await press(r, 'small');
  r.world.send = send;
  assert.deepEqual([res.status, res.headers.get('location')], [303, '/render']);
  const camp = await newest(r);
  assert.match(camp.name, POOL_NAME_RE);
  assert.deepEqual([camp.kind, camp.display, camp.values, camp.pool_plan, camp.archived_at], ['pool', 'Ready server', {}, 'small', null]);
  const n = { service: `base-win-${camp.name}`, database: `base-win-${camp.name}-db` };
  assert.match(n.service, /^base-win-pool-[a-z2-7]{6}$/, 'nothing about anyone in its name');
  assert.deepEqual(r.writes().map((c) => `${c.method} ${c.path}`), ['POST /postgres', 'POST /services'], 'a database, then a service; no address');
  assert.deepEqual(r.writes()[0].body, { name: n.database, ownerId: OWNER, plan: 'basic_256mb', region: 'oregon', version: '16', ipAllowList: [] });
  const db = r.world.database(n.database);
  const svc = r.world.service(n.service);
  assert.ok(db && svc);
  assert.deepEqual([db.plan, db.version, db.region, db.ipAllowList], ['basic_256mb', '16', 'oregon', []]);
  const create = r.writes()[1].body;
  assert.deepEqual({ ...create, envVars: undefined }, {
    type: 'web_service', name: n.service, ownerId: OWNER, repo: REPO, branch: 'production', autoDeploy: 'yes', envVars: undefined,
    serviceDetails: { runtime: 'docker', plan: 'starter', region: 'oregon', healthCheckPath: '/api/health', envSpecificDetails: { dockerfilePath: './Dockerfile', dockerContext: '.' } },
  });
  // Its settings: exactly a ready server's, and its own new database's address.
  assert.deepEqual(create.envVars, [...poolSettings(camp), { key: 'DATABASE_URL', value: `postgres://u:${SENTINELS.newDb}-${db.id}@${db.id}-a/db` }]);
  assert.deepEqual(create.envVars, [
    { key: 'NODE_ENV', value: 'production' }, { key: 'BASE_ENV', value: 'production' }, { key: 'BASE_BRAND', value: 'base' }, { key: 'BASE_CANDIDATES', value: 'none' },
    { key: 'BASE_PLATFORM_PUBKEY', value: pubkeyValue() }, { key: 'BOOTSTRAP_FROM', value: 'platform' },
    { key: 'BASE_TWO_STEP_KEY', generateValue: true }, { key: 'GOOGLE_TOKEN_KEY', generateValue: true },
    { key: 'DATABASE_URL', value: `postgres://u:${SENTINELS.newDb}-${db.id}@${db.id}-a/db` },
  ]);
  assert.deepEqual(r.world.connectionReads, [db.id], 'its connection details read once, for its own new database');
  assert.deepEqual(r.world.domains[svc.id], [], 'no address of its own');
  const env = await r.env(camp.name);
  assert.deepEqual([env.render_db, env.render_service, env.server_url], [db.id, svc.id, `https://${n.service}.onrender.com`]);
  // The press is on the log first, then "Asked Render to…" before each thing.
  assert.deepEqual(seen, [['pool.make', 'pool', 'database'], ['pool.make', 'pool', 'database', 'service']]);
  const log = (await r.db.query('select action, campaign, operator_id, payload from ops_log where campaign = $1 order by seq', [camp.name])).rows;
  assert.deepEqual(log.map((l) => [l.action, l.payload.what || null, l.payload.step || null, l.payload.ok ?? null]), [
    ['pool.make', null, null, null],
    ['render.start', 'pool', null, null],
    ['render.start', 'make', 'database', null], ['render.result', 'make', 'database', true],
    ['render.start', 'make', 'service', null], ['render.result', 'make', 'service', true],
    ['campaign.edit', null, null, null],
    ['render.result', 'pool', null, true],
  ]);
  const who = [...new Set(log.map((l) => l.operator_id))];
  assert.equal(who.length, 1, 'each line is the same operator’s');
  assert.ok(who[0] != null, 'the one who pressed');
  const start = log.find((l) => l.action === 'render.start' && l.payload.what === 'pool');
  assert.deepEqual(Object.keys(start.payload).sort(), ['database', 'env', 'job', 'label', 'plan', 'what']);
  assert.deepEqual([start.payload.plan, start.payload.label, start.payload.database], ['small', n.service, n.database]);
  assert.equal(wordsFor('pool.make', log[0].payload), 'Started making a ready server');
  assert.equal(wordsFor('render.start', start.payload), `Asked Render to make a ready server (Small): ${n.service}`);
  assert.equal(wordsFor('render.result', log.at(-1).payload), 'Render made the ready server');
  for (const l of await r.log('%')) assert.ok(!JSON.stringify(l).includes(SENTINELS.newDb), 'the database’s address is on no line');
  const [job] = await r.jobs(camp.name);
  assert.deepEqual([job.what, job.state, job.env], ['make', 'done', 'production']);
  assert.equal((await verifyLog(r.db)).ok, true);
  clean(r.world);
});

test('a Standard press: its database on Basic 1 GB, as a client’s; a size that isn’t one of the two is Not found', async () => {
  const r = await rig({ campaigns: ['sample'] });
  await openGate(r);
  r.mark();
  for (const plan of ['', 'large', 'basic_256mb', 'Small']) assert.equal((await press(r, plan)).status, 404, `size ${plan}`);
  assert.deepEqual([await pools(r), r.writes()], [[], []]);
  r.again();
  assert.equal((await press(r, 'standard')).status, 303);
  const camp = await newest(r);
  assert.equal(camp.pool_plan, 'standard');
  assert.deepEqual(r.writes()[0].body, { name: `base-win-${camp.name}-db`, ownerId: OWNER, plan: 'basic_1gb', region: 'oregon', version: '16', ipAllowList: [] });
  assert.equal(r.world.database(`base-win-${camp.name}-db`).plan, 'basic_1gb');
  assert.ok(r.world.service(`base-win-${camp.name}`));
  // Only through the one route, with the one campaign part no name can be.
  assert.equal((await r.b.post(`/c/${camp.name}/render/pool`, { plan: 'small', code: await r.code() })).status, 404);
  assert.equal((await r.b.post('/c/sample/render/pool', { plan: 'small', code: await r.code() })).status, 404);
  assert.equal((await pools(r)).length, 1);
  clean(r.world);
});

test('the gate: nothing is made until Check Render’s answers has passed with the sample connected, on this version, in this workspace; Small also needs base-platform-db read as Basic 256 MB', async () => {
  const r = await rig({ campaigns: ['sample'] });
  const refused = async (plan, why, words) => {
    r.again();
    const res = await press(r, plan);
    assert.equal(res.status, 409, why);
    assert.match(flat(await res.text()), words, why);
    assert.deepEqual(await pools(r), [], `no ready server: ${why}`);
    assert.ok(!madeAny(r), `nothing made: ${why}`);
    assert.equal((await r.log('render.denied')).at(-1).payload.problem, 'gate', why);
  };
  const CLOSED = /Ready servers can be made once Check Render’s answers has passed with Sample \(staging\) connected\./;
  // The Render page says why, and has no form.
  let s = await section(r);
  assert.match(s.words, /A ready server is a server and its own database, made ahead of time, waiting for the next person who signs up\. It costs the same as any organization’s while it waits\./);
  assert.match(s.words, CLOSED);
  assert.doesNotMatch(s.html, /<form/);
  await refused('standard', 'no check yet', CLOSED);
  // Before the sample is connected, the check can't open it.
  assert.equal((await r.b.post('/render/check', {})).status, 200);
  assert.equal((await r.log('render.check')).at(-1).payload.make, false);
  await refused('standard', 'a check before the sample was connected', CLOSED);
  r.world.dropField('healthCheckPath');
  await openGate(r);
  r.world.up();
  await refused('standard', 'a check that failed', CLOSED);
  // A check from before ready servers (it said nothing of them): a fresh one is needed.
  await r.db.transaction((tx) => appendLog(tx, { action: 'render.check', payload: { ok: true, make: true, shapes: r.render.makeShapes, owner: OWNER } }));
  await refused('standard', 'a check from before ready servers', CLOSED);
  // A release that changes the words the creating calls send (an old MAKE_SHAPES).
  await r.db.transaction((tx) => appendLog(tx, { action: 'render.check', payload: { ok: true, make: true, shapes: '0'.repeat(16), owner: OWNER, pool: r.render.poolShapes, small: true } }));
  await refused('standard', 'an old MAKE_SHAPES', CLOSED);
  // Or the words for ready servers.
  await r.db.transaction((tx) => appendLog(tx, { action: 'render.check', payload: { ok: true, make: true, shapes: r.render.makeShapes, owner: OWNER, pool: '0'.repeat(16), small: true } }));
  await refused('small', 'old words for ready servers', CLOSED);
  // A key for another workspace than the one checked.
  await r.db.transaction((tx) => appendLog(tx, { action: 'render.check', payload: { ok: true, make: true, shapes: r.render.makeShapes, owner: 'tea-another000000000001', pool: r.render.poolShapes, small: true } }));
  r.again();
  let res = await press(r, 'standard');
  assert.equal(res.status, 409);
  assert.match(flat(await res.text()), /This key is for another Render workspace than the one Check Render’s answers saw\. Nothing was made\./);
  assert.deepEqual([await pools(r), madeAny(r)], [[], false]);
  // base-platform-db read with another plan: the new line fails, and only Small is refused.
  r.world.database('base-platform-db').plan = 'basic_1gb';
  let check = await openGate(r);
  assert.match(check, /The control centre’s database \(base-platform-db\), as a Small ready server’s is made Doesn’t match: plan/);
  assert.match(check, /Staging’s database, as a new one is made Matches/);
  assert.equal((await r.log('render.check')).at(-1).payload.small, false);
  s = await section(r);
  assert.match(s.html, /<input type="radio" name="plan" value="small" disabled>/);
  assert.match(s.html, /<input type="radio" name="plan" value="standard" checked>/);
  assert.match(s.words, /Small waits until Check Render’s answers reads base-platform-db’s plan as Basic 256 MB\./);
  await refused('small', 'the new line failed', /Small waits until Check Render’s answers reads base-platform-db’s plan as Basic 256 MB\./);
  r.again();
  assert.equal((await press(r, 'standard')).status, 303, 'Standard goes ahead');
  assert.equal((await pools(r)).length, 1);
  // base-platform-db missing from the list, or unreadable there: the same.
  const own = r.world.database('base-platform-db');
  own.plan = 'basic_256mb';
  own.name = 'base-platform-db-renamed';
  check = await openGate(r);
  assert.match(check, /as a Small ready server’s is made Doesn’t match: name/);
  own.name = 'base-platform-db';
  check = await openGate(r);
  assert.match(check, /The control centre’s database \(base-platform-db\), as a Small ready server’s is made Matches/);
  assert.match(check, /A ready server, Small or Standard, can be made on the Render page/);
  assert.equal((await r.log('render.check')).at(-1).payload.small, true);
  r.again();
  assert.equal((await press(r, 'small')).status, 303, 'Small now');
  assert.equal((await pools(r)).length, 2);
  // No code, a recovery code, a wrong code: nothing, and the page again with the form.
  r.again();
  r.mark();
  const left = (await r.db.query('select jsonb_array_length(recovery)::int as n from operators')).rows[0].n;
  for (const [code, words] of [['', /Render changes take a code every time\./], [r.op.codes[0], /A recovery code signs you in/], ['000000', /That code didn’t work/]]) {
    res = await r.b.post('/c/_pool/render/pool', { plan: 'small', code });
    assert.equal(res.status, 401, code);
    const body = await res.text();
    assert.match(flat(body), words);
    assert.match(body, /<form method="post" action="\/c\/_pool\/render\/pool"/);
  }
  assert.deepEqual([(await pools(r)).length, r.writes()], [2, []]);
  assert.equal((await r.db.query('select jsonb_array_length(recovery)::int as n from operators')).rows[0].n, left, 'the recovery code isn’t used up');
  assert.deepEqual((await r.log('render.denied')).slice(-3).map((l) => [l.campaign, l.payload.what, l.payload.plan, l.payload.problem]),
    [[null, 'pool', 'small', 'code'], [null, 'pool', 'small', 'code'], [null, 'pool', 'small', 'code']]);
  // No key at all: not found, whatever the log says.
  delete process.env.RENDER_API_KEY;
  assert.equal((await press(r, 'small')).status, 404);
  clean(r.world);
});

test('limits: 5 ready servers at once and 3 made a day; the 2 client campaigns a day count apart', async () => {
  const r = await rig({ campaigns: ['sample'], fresh: ['x', 'y', 'z'] });
  await openGate(r);
  // Two clients today: the third waits; ready servers don't wait for them.
  for (const name of ['x', 'y']) { r.again(); assert.equal((await r.change(name, 'make')).status, 303, name); }
  r.again();
  assert.equal((await r.ask('z', 'make')).res.status, 429, 'two clients a day');
  for (let i = 0; i < POOL_MAKES_A_DAY; i += 1) { r.again(); assert.equal((await press(r, i % 2 ? 'standard' : 'small')).status, 303, `ready server ${i + 1}`); }
  r.again();
  let res = await press(r, 'small');
  assert.equal(res.status, 429);
  assert.match(flat(await res.text()), /3 ready servers were made in the last 24 hours: the most a day\. Make the next one tomorrow\./);
  assert.equal((await r.log('render.denied')).at(-1).payload.problem, 'caps');
  assert.equal((await pools(r)).length, 3);
  let s = await section(r);
  assert.match(s.words, /3 ready servers were made in the last 24 hours/);
  assert.doesNotMatch(s.html, /action="\/c\/_pool\/render\/pool"/, 'no form while it would be refused');
  // A day on for the clients only: the third client goes ahead, three ready servers made today or not.
  await r.db.query("update render_jobs set began_at = began_at - interval '25 hours', asked_at = asked_at - interval '25 hours' where campaign in ('x', 'y')");
  r.again();
  assert.equal((await r.change('z', 'make')).status, 303, 'ready servers don’t count against clients');
  // A day on for everything: two more, then five is the most at once.
  await r.db.query("update render_jobs set began_at = began_at - interval '25 hours', asked_at = asked_at - interval '25 hours' where began_at > now() - interval '1 day'");
  for (let i = 0; i < 2; i += 1) { r.again(); assert.equal((await press(r, 'standard')).status, 303, `ready server ${4 + i}`); }
  assert.equal((await pools(r)).length, POOL_MAX);
  await r.db.query("update render_jobs set began_at = began_at - interval '25 hours', asked_at = asked_at - interval '25 hours'");
  r.again();
  r.mark();
  res = await press(r, 'standard');
  assert.equal(res.status, 429);
  assert.match(flat(await res.text()), /There are 5 ready servers already: the most at once\./);
  assert.deepEqual([(await pools(r)).length, r.writes()], [POOL_MAX, []]);
  s = await section(r);
  assert.match(s.words, /There are 5 ready servers already/);
  // One given away (archived): room for one more.
  await r.db.query('update campaigns set archived_at = now() where name = $1', [(await pools(r))[0].name]);
  r.again();
  assert.equal((await press(r, 'standard')).status, 303);
  assert.equal((await r.db.query("select count(*)::int as n from campaigns where kind = 'pool' and archived_at is null")).rows[0].n, POOL_MAX);
  clean(r.world);
});

test('a press that stopped: Carry on goes through the same gate, looks first, adopts what its own make asked for, and never makes two', async () => {
  const r = await rig({ campaigns: ['sample'] });
  await openGate(r);
  r.world.madeButTimedOut({ on: /^POST \/postgres$/ });
  assert.equal((await press(r, 'small')).status, 303);
  const camp = await newest(r);
  const n = { service: `base-win-${camp.name}`, database: `base-win-${camp.name}-db` };
  assert.equal(r.world.named(n.database).length, 1, 'Render made it');
  assert.equal((await r.env(camp.name)).render_db, null, 'its id isn’t known here');
  let s = await section(r);
  assert.match(s.words, new RegExp(`${camp.name} Small · Making: the database\\. Render didn’t say whether it made the database\\. Wait two minutes, then Carry on`));
  assert.match(s.html, new RegExp(`action="/c/${camp.name}/render/make"`), 'Carry on');
  assert.equal((await r.log('render.result')).at(-1).payload.what, 'pool');
  assert.equal(wordsFor('render.result', (await r.log('render.result')).at(-1).payload), 'No answer from Render');
  // Inside two minutes, Carry on is turned away before anything is asked.
  r.again();
  r.mark();
  const early = await r.ask(camp.name, 'make');
  assert.equal(early.res.status, 409);
  assert.match(flat(early.body), /Wait two minutes, then Carry on/);
  assert.deepEqual(r.calls(), []);
  await r.db.query("update render_jobs set asked_at = asked_at - interval '3 minutes', began_at = began_at - interval '3 minutes', ended_at = ended_at - interval '3 minutes' where campaign = $1", [camp.name]);
  // The gate closes: Carry on is Not found, as Make it in Render is.
  await r.db.transaction((tx) => appendLog(tx, { action: 'render.check', payload: { ok: true, make: true, shapes: r.render.makeShapes, owner: OWNER } }));
  assert.equal((await r.b.post(`/c/${camp.name}/render/make`, {})).status, 404, 'a check from before ready servers');
  // Small, with the new line failing: turned away with why.
  r.world.database('base-platform-db').plan = 'basic_1gb';
  await openGate(r);
  r.again();
  const small = await r.ask(camp.name, 'make');
  assert.equal(small.res.status, 409);
  assert.match(flat(small.body), /Small waits until/);
  r.world.database('base-platform-db').plan = 'basic_256mb';
  await openGate(r);
  // Then: the confirm page, and the press looks, finds its own database and goes on.
  r.again();
  r.mark();
  const carry = await r.ask(camp.name, 'make');
  assert.equal(carry.res.status, 200);
  assert.match(carry.body, /<h1>Carry on making it in Render<\/h1>/);
  assert.ok(flat(carry.body).includes(`It finishes ${n.database} and ${n.service}. Nothing else in Render is touched.`), flat(carry.body));
  assert.match(carry.body, /href="\/render">Cancel/);
  const res = await r.b.post(`/c/${camp.name}/render/make`, { job: carry.job, code: await r.code() });
  assert.deepEqual([res.status, res.headers.get('location')], [303, '/render']);
  assert.deepEqual(r.writes().map((c) => `${c.method} ${c.path}`), ['POST /services'], 'the database was found, not made again; no address');
  assert.equal(r.world.named(n.database).length, 1);
  assert.equal(r.world.named(n.service).length, 1);
  const found = (await r.log('render.result')).filter((l) => l.campaign === camp.name && l.payload.step === 'database' && l.payload.found);
  assert.equal(found.length, 1, 'adopted once, logged as found');
  const env = await r.env(camp.name);
  assert.deepEqual([env.render_db, env.render_service], [r.world.database(n.database).id, r.world.service(n.service).id]);
  s = await section(r);
  assert.match(s.words, new RegExp(`${camp.name} Small · Waiting for its first answer`));
  assert.doesNotMatch(s.html, new RegExp(`action="/c/${camp.name}/render/make"`), 'nothing to carry on');
  assert.equal((await r.ask(camp.name, 'make')).res.status, 409, 'made: nothing more to make');
  // The next press is a ready server of its own.
  r.again();
  assert.equal((await press(r, 'standard')).status, 303);
  const other = await newest(r);
  assert.notEqual(other.name, camp.name);
  assert.equal(r.world.named(n.database).length, 1);
  assert.equal((await verifyLog(r.db)).ok, true);
  clean(r.world);
});

test('ready servers are never on the campaigns list; on the Render page each has its row: size, state, made, ready and how long it took', async () => {
  const r = await rig({ campaigns: ['sample', 'a'] });
  await openGate(r);
  r.world.never('available');
  assert.equal((await press(r, 'small')).status, 303);
  const camp = await newest(r);
  // The campaigns list.
  const list = (await r.page('/')).body;
  assert.ok(!list.includes(camp.name), 'not on the campaigns list');
  assert.doesNotMatch(list, /Ready server/);
  assert.equal((await listCampaigns(r.db)).some((v) => v.campaign.kind === 'pool'), false);
  assert.deepEqual((await listCampaigns(r.db, { pools: true })).filter((v) => v.campaign.kind === 'pool').map((v) => v.campaign.name), [camp.name]);
  // The Render page: not among the campaigns' cards, a row of its own.
  let s = await section(r);
  const cards = s.body.slice(s.body.indexOf('<ul class="oc-cards">'), s.body.indexOf('</ul>', s.body.indexOf('<ul class="oc-cards">')));
  assert.match(cards, /Example A/);
  assert.ok(!cards.includes(camp.name), 'not a campaign card');
  assert.match(s.words, new RegExp(`${camp.name} Small · Making: the database\\. Render is getting the database ready\\. Press Carry on in a few minutes\\.`));
  assert.match(s.words, /Made [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [ap]m/);
  assert.equal([...s.body.matchAll(/btn-primary/g)].length, 0, 'nothing primary on the Render page');
  // Carry on finishes it: it waits for its first answer.
  r.world.lift('available');
  r.again();
  assert.equal((await r.change(camp.name, 'make')).status, 303);
  s = await section(r);
  assert.match(s.words, new RegExp(`${camp.name} Small · Waiting for its first answer`));
  // Its server answers as a ready server does: pinned, then Ready, with when and how long.
  const origin = (await r.env(camp.name)).server_url;
  r.serve(origin, r.readyAnswer(origin));
  await r.db.query("update campaigns set created_at = now() - interval '7 minutes' where name = $1", [camp.name]);
  assert.equal((await r.b.post(`/c/${camp.name}/check-now`, {})).status, 303);
  assert.ok((await r.env(camp.name)).instance, 'pinned, as the poller pins');
  s = await section(r);
  assert.match(s.words, new RegExp(`${camp.name} Small · Ready Made [A-Z][a-z]{2} \\d{1,2}, \\d{1,2}:\\d{2} [ap]m · ready [A-Z][a-z]{2} \\d{1,2}, \\d{1,2}:\\d{2} [ap]m · 7 minutes`));
  // Each thing a ready server must say, said otherwise: not ready, and why.
  const FAILS = [
    [{ campaignMade: true }, 'an organization is made there already'],
    [{ setupOpen: true }, 'anyone can sign up there'],
    [{ database: 'down' }, 'its database isn’t reachable'],
    [{ entry: 'no-key' }, 'base.win sign-in isn’t set up there'],
    [{ platformKids: ['another-kid'] }, 'its key for base.win is wrong'],
    [{ instance: 'Z'.repeat(22) }, 'its server changed since it first answered'],
    [{ ownOrigin: 'https://elsewhere.onrender.com' }, 'it says it is somewhere else'],
  ];
  for (const [change, words] of FAILS) {
    r.serve(origin, { ...r.readyAnswer(origin), ...change });
    await r.b.post(`/c/${camp.name}/check-now`, {});
    s = await section(r);
    assert.match(s.words, new RegExp(`${camp.name} Small · Failed: ${words}`), words);
  }
  r.serve(origin, null);
  await r.b.post(`/c/${camp.name}/check-now`, {});
  assert.match((await section(r)).words, new RegExp(`${camp.name} Small · Failed: not answering`));
  r.serve(origin, r.readyAnswer(origin));
  await r.b.post(`/c/${camp.name}/check-now`, {});
  assert.match((await section(r)).words, new RegExp(`${camp.name} Small · Ready`));
  // Its own page: no public address checked, and its desk is never opened from here.
  assert.ok(!r.asked.some((u) => u.includes(`${camp.name}.base.win`)), 'never asked at a public address');
  const page = (await r.page(`/c/${camp.name}`)).body;
  assert.match(flat(page), /A ready server waits for the next person who signs up\. It has no desk to open from here\./);
  assert.doesNotMatch(page, /action="\/c\/[^"]+\/open"/);
  const open = await r.b.post(`/c/${camp.name}/open`, { code: await r.code() });
  assert.equal(open.status, 409);
  assert.deepEqual(await r.log('desk.open'), []);
  // Its Render page: no address to add, nothing of a client's settings missing.
  r.again();
  const one = flat((await r.page(`/c/${camp.name}/render`)).body);
  assert.match(one, new RegExp(`Render · Ready server ${camp.name}`));
  assert.match(one, /Settings Nothing missing/);
  assert.doesNotMatch(one, /Add its address|isn’t added in Render/);
  clean(r.world);
});

test('names: a client’s short name never starts with pool-; signup, pool, start and ready are kept, the same as the door’s', async () => {
  assert.deepEqual(RESERVED, DOOR_RESERVED);
  for (const name of ['signup', 'pool', 'start', 'ready', 'sample', 'hq']) assert.ok(RESERVED.includes(name), name);
  for (const name of ['pool-x', 'pool-abcdef', 'pool-a1']) assert.equal(NAME_RE.test(name), false, name);
  for (const name of ['poolside', 'pools', 'carpool-x', 'riverton']) assert.equal(NAME_RE.test(name), true, name);
  // A ready server's name: pool- and six random letters and digits, never twice.
  const names = new Set();
  for (let i = 0; i < 500; i += 1) {
    const name = newPoolName();
    assert.match(name, POOL_NAME_RE);
    names.add(name);
  }
  assert.ok(names.size > 495, 'random');
  const r = await rig({ campaigns: [] });
  for (const name of ['pool-x', 'pool-abcdef']) {
    let res = await r.b.post('/new', { ...NEW, name, display: 'Example' });
    assert.equal(res.status, 400, `/new ${name}`);
    res = await r.b.post('/existing', { name, display: 'Example', server_url: 'https://base-win-x.onrender.com', code: await r.code() });
    assert.equal(res.status, 400, `/existing ${name}`);
    assert.equal((await r.db.query('select 1 from campaigns where name = $1', [name])).rows.length, 0, name);
  }
  for (const name of ['signup', 'pool', 'start', 'ready']) {
    const res = await r.b.post('/new', { ...NEW, name, display: 'Example' });
    assert.equal(res.status, 400, name);
    assert.match(await res.text(), /That name is kept for base\.win\./, name);
  }
  // A ready server's name goes with its kind, and only with it.
  await assert.rejects(r.db.transaction((tx) => createCampaign(tx, { name: 'pool-abcdef', display: 'X' })), /ready server/);
  await assert.rejects(r.db.transaction((tx) => createCampaign(tx, { name: 'riverton', display: 'X', kind: 'pool' })), /ready server/);
  await assert.rejects(r.db.transaction((tx) => createCampaign(tx, { name: 'pool-abcde', display: 'X', kind: 'pool' })), /ready server/);
  assert.deepEqual(await pools(r), []);
  // Render's names for it pass the client rules, and are kept for nobody else.
  assert.equal(makeRefusal('pool-abcdef'), null);
});

test('a ready server’s settings, and what it should have set: generic production ones and base.win’s key; never an address, a place, a time zone, a name or a bootstrap secret', () => {
  baseEnv();
  const pool = { name: 'pool-abcdef', kind: 'pool', display: 'Ready server', values: {}, pool_plan: 'small', archived_at: null };
  assert.deepEqual(poolSettings(pool), [
    { key: 'NODE_ENV', value: 'production' }, { key: 'BASE_ENV', value: 'production' }, { key: 'BASE_BRAND', value: 'base' }, { key: 'BASE_CANDIDATES', value: 'none' },
    { key: 'BASE_PLATFORM_PUBKEY', value: pubkeyValue() }, { key: 'BOOTSTRAP_FROM', value: 'platform' },
    { key: 'BASE_TWO_STEP_KEY', generateValue: true }, { key: 'GOOGLE_TOKEN_KEY', generateValue: true },
  ]);
  const keys = poolSettings(pool).map((e) => e.key);
  for (const never of ['BASE_PUBLIC_URL', 'BASE_ORG_NAME', 'BASE_CITY', 'BASE_PROVINCE', 'BASE_TZ', 'BASE_JURISDICTION', 'BASE_SLATES', 'BASE_GEO_BOUNDS', 'BOOTSTRAP_SECRET', 'DATABASE_URL']) {
    assert.ok(!keys.includes(never), never);
  }
  const made = { name: 'riverton', kind: 'client', values: { city: 'X', province: 'BC', rules: 'bc-municipal', tz: 'America/Vancouver', races: ['council'], bounds: '1,2|3,4' } };
  for (const c of [made, { ...made, values: {} }, { name: 'sample', kind: 'sample', values: {} }, { name: 'hq', kind: 'hq', values: {} }]) assert.equal(poolSettings(c), null, c.name);
  // makeable: a campaign made with New campaign, or a ready server; never the sample, HQ or one already running.
  assert.deepEqual([makeable(pool), makeable(made), makeable({ ...made, values: {} }), makeable({ name: 'sample', kind: 'sample', values: {} }), makeable({ name: 'hq', kind: 'hq', values: {} })],
    [true, true, false, false, false]);
  assert.equal(madeHere(pool), false, 'never a campaign made with New campaign');
  assert.deepEqual(neededFor(pool), ['NODE_ENV', 'BASE_ENV', 'BASE_BRAND', 'BASE_CANDIDATES', 'BASE_PLATFORM_PUBKEY', 'BOOTSTRAP_FROM']);
  assert.equal(domainFor(pool), null, 'no address of its own');
  // Render's names for it pass the guard as a client's do: named base-win-…, on the production branch.
  const OWNER_ID = 'tea-000000000000000000aa';
  const REPO_URL = 'https://github.com/example/base';
  const name = 'base-win-pool-abcdef';
  const svc = { id: 'srv-pool0000000000000001', name, ownerId: OWNER_ID, repo: REPO_URL, type: 'web_service', url: `https://${name}.onrender.com`, branch: 'production', suspended: false };
  const envRow = { server_url: svc.url, instance: 'R'.repeat(22), env: 'production' };
  const db = { id: 'dpg-pool0000000000000001', name: 'base-win-pool-abcdef-db', ownerId: OWNER_ID };
  assert.equal(guard({ campaign: pool, envRow, self: { ownerId: OWNER_ID, repo: REPO_URL }, svc, db, ownId: 'srv-base-platform', phase: 'use' }), null);
  assert.equal(guard({ campaign: pool, envRow, self: { ownerId: OWNER_ID, repo: REPO_URL }, svc: { ...svc, branch: 'main' }, ownId: 'srv-base-platform', phase: 'link' }), 'branch');
});

test('a ready server is made only for an operator who pressed: with no operator, or no session behind it, nothing is written and Render is asked nothing', async () => {
  const r = await rig({ campaigns: ['sample'] });
  await openGate(r);
  r.mark();
  const before = (await r.db.query('select count(*)::int as n from ops_log')).rows[0].n;
  for (const [label, more] of [
    ['no operator', { askedBy: 'a'.repeat(64) }],
    ['an empty operator', { operatorId: '', askedBy: 'a'.repeat(64) }],
    ['no session', { operatorId: (await r.db.query('select id from operators limit 1')).rows[0].id }],
    ['a refill, asked for by nobody', { why: 'refill', askedBy: 'a'.repeat(64) }],
  ]) {
    const got = await startPoolMake(r.db, r.render, { plan: 'small', ...more });
    assert.deepEqual(got, { ok: false, code: 'not-allowed' }, label);
  }
  assert.deepEqual([await pools(r), r.calls(), (await r.db.query('select count(*)::int as n from ops_log')).rows[0].n], [[], [], before]);
  assert.deepEqual((await r.db.query("select * from render_jobs where what = 'make'")).rows, []);
  // Nothing in the control centre makes one by itself: no word for it on the log either.
  assert.equal(wordsFor('pool.refill', {}), 'pool.refill');
  clean(r.world);
});

test('what a ready server is given is what the app needs to stay closed and take its signed set-up: base.win’s look whatever name it is given, and base.win’s key', () => {
  baseEnv();
  const pool = { name: 'pool-abcdef', kind: 'pool', display: 'Ready server', values: {}, pool_plan: 'standard', archived_at: null };
  const env = Object.fromEntries(poolSettings(pool).filter((e) => !e.generateValue).map((e) => [e.key, e.value]));
  // The look: base, even once its organization's name is saved as a preset's (BASE_ORG_NAME).
  assert.equal(env.BASE_BRAND, 'base');
  const names = PRESET_KEYS.flatMap((k) => presetFor(k).orgNames);
  assert.ok(names.length >= 1, 'a preset with a name to try');
  for (const name of names) {
    assert.equal(brandKey({ ...env, BASE_ORG_NAME: name }), 'base', name);
    assert.equal(brandNote({ ...env, BASE_ORG_NAME: name }), null, name);
  }
  // Without the setting, the same name would switch it: the reason it is given.
  assert.notEqual(brandKey({ NODE_ENV: 'production', BASE_ENV: 'production', BASE_ORG_NAME: names[0] }), 'base');
  // base.win's key, as the app reads it: so first-run sign-up stays closed
  // there, and only a set-up signed by base.win is taken.
  assert.ok(parseKeys(env.BASE_PLATFORM_PUBKEY).length >= 1);
  assert.equal(env.BOOTSTRAP_FROM, 'platform');
  assert.deepEqual([env.NODE_ENV, env.BASE_ENV], ['production', 'production']);
});

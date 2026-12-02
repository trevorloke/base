// What a visitor cannot do on the demo (DEMO.md 2.2, 3.6.5, 3.7), because
// each would let something real in, keep something past the sample's end,
// or let one visitor use the demo up for everyone:
//   · no file is taken: every upload door and every import is refused, and
//     a sample is held to how much it may be sent in all;
//   · nobody is invited and nobody joins: a sample has its two made-up
//     accounts and no others, and no account there signs in with a password;
//   · a sample's website has no address of its own, and no address a
//     visitor saves decides what the demo answers;
//   · the counts take a few fixed words, never text a visitor chose, and
//     only so many a minute;
//   · any sign-in to a sample ends when the sample does, whatever its own
//     end says.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';

const { emptyServer, restore, asDemo, visitor, Browser } = await import('./demo-helpers.js');
const { app, BIG_BODIES } = await import('../index.js');
const { ACTIONS } = await import('../actions/index.js');
const { sandboxOf } = await import('../demo/sandbox.js');
const { sweep } = await import('../demo/sweep.js');
const { OFF_WORDS, SCREENS } = await import('../demo/off.js');
const { createSession, SESSION_COOKIE } = await import('../lib/auth.js');
const { newId } = await import('../lib/events.js');

let db;
beforeEach(async () => { db = await emptyServer(); });
afterEach(() => { delete process.env.DEMO_MAX_BYTES; delete process.env.BASE_PUBLIC_URL; restore(); });
const HOUR = 3_600_000;
const quiet = () => {};
const moveClock = (ms) => { process.env.BASE_CLOCK_SHIFT_MS = String(ms); };
const n = async (sql, args = []) => Number((await db.query(sql, args)).rows[0].n);

test('no file is taken on the demo: every upload door and every import is refused in plain words, and nothing is kept', async () => {
  await asDemo(db, { DEMO_WRITES_PER_10S: '1000' });
  const { c, id } = await visitor(db);
  // Every address that takes a body bigger than a form's (server/index.js):
  // a new upload door is in that list the day it is added.
  const big = Object.keys(BIG_BODIES);
  assert.ok(big.includes('/api/data/import') && big.includes('/api/actions/learn.asset.upload') && big.includes('/api/actions/media.attach'), big.join(' '));
  for (const path of big) {
    const r = await c.reqWith('POST', path, {});
    if (path.startsWith('/hooks/')) { assert.equal(r.status, 404, path); continue; }
    assert.equal(r.status, 403, `${path} → ${r.status} ${r.text.slice(0, 120)}`);
    assert.equal(r.json.error, path === '/api/data/import' ? OFF_WORDS.files : OFF_WORDS.uploads, path);
  }
  // Every action that takes a file or a list, by its name.
  const takes = Object.keys(ACTIONS).filter((k) => /(^|\.)(import|upload|attach|picture)(\.|$)/.test(k));
  assert.ok(takes.length >= 9, takes.join(' '));
  for (const name of takes) {
    const r = await c.reqWith('POST', `/api/actions/${name}`, {});
    assert.equal(r.status, 403, `${name} → ${r.status} ${r.text.slice(0, 120)}`);
    assert.ok([OFF_WORDS.files, OFF_WORDS.uploads].includes(r.json.error), name);
  }
  // An address written another way reaches no door that the plain one does not.
  for (const path of ['/api/actions/learn%2Easset.upload', '/api/actions/member%2einvite', '/api/data/%69mport', '/api/actions/learn.asset.upload/', '/api/actions/LEARN.ASSET.UPLOAD']) {
    const r = await c.reqWith('POST', path, {});
    assert.ok([403, 404].includes(r.status), `${path} → ${r.status}`);
  }
  // A real picture, well under any size limit: refused all the same.
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(100 * 1024, 7)]);
  const up = await c.post('/api/actions/learn.asset.upload', { data: `data:image/png;base64,${png.toString('base64')}`, name: 'sample.png' });
  assert.equal(up.status, 403);
  assert.equal(up.json.error, 'The demo doesn’t take uploads. In your own account, you’d add your own pictures and files.');
  assert.equal(await n('select count(*) as n from learn_assets'), 0);
  // A list of people: refused, and nobody is added.
  const people = await n('select count(*) as n from persons where workspace_id = $1', [id]);
  const imp = await c.post('/api/data/import', { rows: [{ first_name: 'Sample', last_name: 'Import' }], mapping: {} });
  assert.equal(imp.status, 403);
  assert.equal(imp.json.error, 'The demo doesn’t take files. Your own lists go in your own account.');
  assert.equal(await n('select count(*) as n from persons where workspace_id = $1', [id]), people);
  // Reading is untouched.
  assert.equal((await c.get('/api/persons')).status, 200);
});

test('a sample is held to how much it may be sent in all: past it every change is refused, and reading still works', async () => {
  await asDemo(db, { DEMO_WRITES_PER_10S: '1000' });
  const { c, id } = await visitor(db); // the demo's own load is not counted
  process.env.DEMO_MAX_BYTES = '30000';
  const person = (await db.query('select id from persons where workspace_id = $1 limit 1', [id])).rows[0].id;
  const note = 'Sample note. '.repeat(700); // about 9,000 characters
  const got = [];
  let full = null;
  for (let i = 0; i < 5; i += 1) { full = await c.action('person.update', { id: person, notes: `${i} ${note}` }); got.push(full.status); }
  assert.deepEqual(got.slice(0, 3), [200, 200, 200], got.join());
  assert.deepEqual(got.slice(3), [403, 403], got.join());
  assert.equal(full.json.error, 'This sample is full. Start a new sample to keep going.');
  assert.equal((await c.get('/api/persons')).status, 200);
  // Another visitor's sample is not held by it, and starting over is never refused.
  const other = await visitor(db, { ip: '203.0.113.9' });
  const theirs = (await db.query('select id from persons where workspace_id = $1 limit 1', [other.id])).rows[0].id;
  assert.equal((await other.c.action('person.update', { id: theirs, notes: note })).status, 200);
  assert.deepEqual((await c.reqWith('POST', '/api/demo/end', {})).json, { ended: true });
});

test('nobody is invited and nobody joins: a sample has its two made-up accounts and no others', async () => {
  await asDemo(db);
  const { c, id } = await visitor(db);
  const inv = await c.action('member.invite', { email: 'sample.invitee@example.org', role: 'staff' });
  assert.equal(inv.status, 403, JSON.stringify(inv.json));
  assert.equal(inv.json.error, 'In your own account, you’d invite your team by email.');
  assert.equal('joinUrl' in inv.json, false);
  const cand = await c.action('candidate.invite', { id: newId() });
  assert.equal(cand.status, 403);
  assert.equal(cand.json.error, 'In your own account, you’d invite your team by email.');
  assert.equal(await n('select count(*) as n from invites'), 0);
  // Even with an invite in the database, the join doors are not there.
  const token = randomBytes(24).toString('hex');
  await db.query(
    `insert into invites (id, workspace_id, email, role, token_hash, created_by, expires_at)
     select $1, $2, 'sample.invitee@example.org', 'staff', $3, manager_id, now() + interval '7 days' from demo_sandboxes where workspace_id = $2`,
    [newId(), id, createHash('sha256').update(token).digest('hex')],
  );
  assert.equal((await app.request(`/api/auth/invite/${token}`)).status, 404);
  const join = await new Browser().reqWith('POST', '/api/auth/join', { token, name: 'Sample Invitee', password: 'a-sample-password' });
  assert.equal(join.status, 404, JSON.stringify(join.json));
  assert.equal(join.headers.get('set-cookie'), null);
  assert.equal(await n('select count(*) as n from users'), 2);
  assert.equal(await n('select count(*) as n from memberships where workspace_id = $1', [id]), 2);
  // No account on the demo signs in with a password: the doors that take one are not there.
  const email = (await db.query('select email from users limit 1')).rows[0].email;
  for (const [path, body] of [['/api/auth/login', { email, password: 'none' }], ['/api/auth/login/code', { code: '000000' }], ['/api/auth/reset', { token: 'x', password: 'a-sample-password' }],
    ['/api/auth/reset/check', { token: 'x' }], ['/api/auth/go', { token: 'x' }]]) {
    const r = await new Browser().reqWith('POST', path, body);
    assert.equal(r.status, 404, `${path} → ${r.status}`);
    assert.equal(r.headers.get('set-cookie'), null, path);
  }
  // What the app's page needs still answers.
  assert.equal((await app.request('/api/auth/setup')).status, 200);
  assert.equal((await c.get('/api/auth/me')).status, 200);
  assert.equal((await c.reqWith('POST', '/api/auth/logout', {})).status, 200);
});

test('any sign-in to a sample ends when the sample does, whatever its own end says', async () => {
  await asDemo(db);
  const { c, id } = await visitor(db);
  const row = await sandboxOf(db, id);
  // A sign-in that would last 30 days (none is made on the demo; if one ever were).
  const long = new Browser();
  const kept = `${SESSION_COOKIE}=${await createSession(db, row.manager_id, id)}`;
  long.cookie = kept;
  assert.equal((await long.get('/api/persons')).status, 200);
  moveClock(24 * HOUR + 60_000);
  assert.equal((await c.get('/api/persons')).status, 410);
  const late = await long.reqWith('GET', '/api/persons');
  assert.equal(late.status, 410, 'before any sweep');
  assert.equal(late.json.demoEnded, true);
  assert.match(late.headers.get('set-cookie') || '', new RegExp(`^${SESSION_COOKIE}=;`), 'and the sign-in’s cookie is taken away');
  // Even a browser that kept the cookie all the same:
  long.cookie = kept;
  assert.equal((await long.action('person.create', { first_name: 'Sample', last_name: 'Late' })).status, 410);
  long.cookie = kept;
  assert.equal((await long.reqWith('POST', '/api/demo/as', { who: 'volunteer' })).status, 401);
  await sweep(db, quiet);
  assert.equal(await n('select count(*) as n from sessions'), 0);
});

test('a sample’s website has no address of its own, and no saved address decides what the demo answers', async () => {
  process.env.BASE_PUBLIC_URL = 'https://demo.base.win';
  await asDemo(db);
  const { c, id } = await visitor(db);
  const at = (host, method, path, body, cookie) => app.request(`http://${host}${path}`, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  for (const host of ['base-win-demo.onrender.com', 'other.example']) {
    const r = await at('demo.base.win', 'POST', '/api/actions/site.settings.save', { domains: [host] }, c.cookie);
    assert.equal(r.status, 403, host);
    assert.equal((await r.json()).error, 'The demo’s website has no address of its own. In your own account, you’d connect your domain.');
  }
  const micro = await at('demo.base.win', 'POST', '/api/actions/site.microsite.domains', { id: newId(), domains: ['other.example'] }, c.cookie);
  assert.equal(micro.status, 403);
  // Other website settings still save.
  assert.equal((await c.get('/site/')).status, 200);
  const ok = await c.action('site.settings.save', { announcement: { on: false, text: '' }, domains: [] });
  assert.notEqual(ok.status, 403, JSON.stringify(ok.json));
  // And if an address were ever in the database, the demo answers there as everywhere.
  await db.query(`update site_settings set domains = '["other.example"]'::jsonb where workspace_id = $1`, [id]);
  assert.equal(await n(`select count(*) as n from site_settings where domains @> '["other.example"]'::jsonb`), 1);
  (await import('../ext/site/cache.js')).cacheClear();
  for (const path of ['/api/health', '/api/demo/choices']) {
    assert.equal((await at('other.example', 'GET', path)).status, 200, path);
  }
});

test('a sample’s own website page asks the browser for nothing from any other site', async () => {
  await asDemo(db);
  const { c } = await visitor(db);
  const page = await c.reqWith('GET', '/site/');
  assert.equal(page.status, 200);
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /frame-src 'self'/);
  assert.match(csp, /form-action 'self'(;|$)/);
  assert.doesNotMatch(csp, /https?:/, csp);
});

test('the counts take a few fixed words, never a visitor’s own text, and only so many a minute', async () => {
  await asDemo(db);
  const { c } = await visitor(db);
  for (const what of ['screen:visitor-typed-text', 'screen:real.person', 'screen:', 'made', 'ended', 'busy', 'anything', '', null, { a: 1 }]) {
    assert.deepEqual((await c.reqWith('POST', '/api/demo/count', { what })).json, { counted: false }, String(what));
  }
  for (const what of ['screen:people', 'screen:map', 'get_own', 'book_call', 'error']) {
    assert.deepEqual((await c.reqWith('POST', '/api/demo/count', { what })).json, { counted: true }, what);
  }
  const rows = async () => (await db.query("select what, n from demo_counts where what not in ('made', 'shown') order by what")).rows.map((r) => `${r.what}=${r.n}`);
  assert.deepEqual(await rows(), ['book_call=1', 'error=1', 'get_own=1', 'screen:map=1', 'screen:people=1']);
  // Every screen name is one of the app's own addresses.
  const routes = new Set([...readFileSync(new URL('../../web/src/App.jsx', import.meta.url), 'utf8').matchAll(/path="\/([a-z-]+)/g)].map((m) => m[1]));
  for (const s of SCREENS) assert.ok(s === 'home' || routes.has(s), `screen:${s} is not a screen of the app`);
  // As fast as a visitor can send: only so many are counted, and no new row is ever made.
  let counted = 0;
  for (let i = 0; i < 150; i += 1) counted += (await c.reqWith('POST', '/api/demo/count', { what: 'screen:shifts' })).json.counted ? 1 : 0;
  assert.ok(counted <= 60, `${counted} of 150 counted`);
  assert.equal(await n("select count(*) as n from demo_counts where what like 'screen:%'"), 3);
  // With no sample, nothing is counted.
  assert.deepEqual((await new Browser().reqWith('POST', '/api/demo/count', { what: 'get_own' })).json, { counted: false });
});

test('off the demo none of these refusals exists: the same addresses answer as they always did', async () => {
  const { offOnDemo, offLooked } = await import('../demo/off.js');
  for (const env of ['production', 'staging', 'demo']) {
    process.env.BASE_ENV = env;
    const looked = offLooked();
    for (const path of ['/api/auth/login', '/api/auth/join', '/api/data/import', '/api/actions/member.invite', '/api/actions/learn.asset.upload']) {
      const r = await new Browser().reqWith('POST', path, {});
      assert.ok([400, 401].includes(r.status), `${env} ${path} → ${r.status}`);
    }
    assert.equal(offLooked(), looked, `${env}: nothing was looked at`);
  }
  assert.equal(typeof offOnDemo, 'function');
});

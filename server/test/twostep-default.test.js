// Two-step sign-in required from the start (lib/setup.js twoStepByDefault):
// a campaign made on a client's server (production) begins with it required
// for its desk roles, so its first manager and every manager, treasurer and
// staffer after them set it up at their first sign-in — a set-up step with
// its recovery codes, never a lock-out. A campaign made anywhere else, or
// before this, keeps it off until a manager turns it on; a manager can turn
// it off. The control centre reads whether it is required from /api/health,
// asked at the server's own address only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, own } from './helpers.js';
import { app } from '../index.js';
import { base32Decode, totp } from '../lib/twostep.js';
import { newWorkspaceSettings, twoStepByDefault } from '../lib/setup.js';
import { getDb } from '../db/client.js';

let ipSeq = 0;
class Browser {
  constructor() { this.jar = new Map(); this.ip = `203.0.113.${(ipSeq += 1) % 250}`; }
  get cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  async req(method, path, body) {
    const res = await app.request(path, {
      method,
      headers: { 'content-type': 'application/json', 'x-forwarded-for': this.ip, ...(this.jar.size ? { cookie: this.cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const sc of res.headers.getSetCookie()) {
      const [pair] = sc.split(';');
      const i = pair.indexOf('=');
      const [k, v] = [pair.slice(0, i), pair.slice(i + 1)];
      if (!v || /max-age=0/i.test(sc)) this.jar.delete(k); else this.jar.set(k, v);
    }
    let json = null;
    try { json = await res.json(); } catch { /* not JSON */ }
    return { status: res.status, json };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b); }
  action(name, input = {}) { return this.post(`/api/actions/${name}`, input); }
}

const ok = (r) => { assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.json)); return r.json; };
const setUpFirst = (r, what) => {
  assert.equal(r.status, 401, `${what}: ${JSON.stringify(r.json)}`);
  assert.equal(r.json.two_step, 'set_up', what);
};
const turnOn = async (b) => {
  const s = ok(await b.action('twostep.start'));
  return ok(await b.action('twostep.confirm', { code: totp(base32Decode(s.setup.key), Date.now()) }));
};

const KEYS = ['BASE_ENV', 'NODE_ENV', 'RENDER', 'RENDER_EXTERNAL_URL', 'BASE_OWN_URL'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const restore = () => { for (const k of KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; };
// Sign up a campaign as a server named `env` would (unset: a developer's machine).
const signupOn = async (env, b, who) => {
  for (const k of ['BASE_ENV', 'NODE_ENV', 'RENDER']) delete process.env[k];
  if (env) process.env.BASE_ENV = env;
  try {
    return ok(await b.post('/api/auth/signup', {
      name: `${who} Example`, email: own(`${who.toLowerCase()}.default@example.org`), password: 'two-step-2026',
      workspaceName: `${who} Campaign`, jurisdiction: 'bc-municipal',
    }));
  } finally { restore(); }
};
const settingsOf = async (id) => {
  const s = (await (await getDb()).query('select settings from workspaces where id = $1', [id])).rows[0].settings;
  return typeof s === 'string' ? JSON.parse(s) : s;
};

before(async () => { await freshDb(); delete process.env.BASE_TWO_STEP_KEY; });
after(restore);

test('the default: required on production only — not staging, the demo or a developer’s machine', () => {
  assert.equal(twoStepByDefault({ BASE_ENV: 'production' }), true);
  assert.equal(twoStepByDefault({ NODE_ENV: 'production' }), true, 'a hosted server with BASE_ENV unset is production');
  assert.equal(twoStepByDefault({ RENDER: 'true' }), true);
  assert.equal(twoStepByDefault({ BASE_ENV: 'staging', NODE_ENV: 'production' }), false);
  assert.equal(twoStepByDefault({ BASE_ENV: 'demo', NODE_ENV: 'production' }), false);
  assert.equal(twoStepByDefault({}), false);
  assert.deepEqual(Object.keys(newWorkspaceSettings({ BASE_ENV: 'production' })).sort(), ['twoStepRequired', 'tz']);
  assert.equal(newWorkspaceSettings({ BASE_ENV: 'production' }).twoStepRequired, true);
  assert.equal('twoStepRequired' in newWorkspaceSettings({}), false);
});

test('a campaign made on production: the first manager sets it up before anything else, with recovery codes', async () => {
  const mgr = new Browser();
  const made = await signupOn('production', mgr, 'Noor');
  assert.equal((await settingsOf(made.workspace.id)).twoStepRequired, true);
  assert.deepEqual(ok(await mgr.get('/api/auth/me')).two_step, { on: false, required: true, must_set_up: true });
  setUpFirst(await mgr.get('/api/persons'), 'people');
  setUpFirst(await mgr.action('person.create', { name: 'Nobody Example' }), 'a write');
  // The set-up answers: an enrolment step, not a lock-out.
  const status = ok(await mgr.get('/api/two-step'));
  assert.deepEqual([status.required, status.must_set_up, status.on], [true, true, false]);
  const on = await turnOn(mgr);
  assert.equal(on.on, true);
  assert.equal(on.recovery_codes.length, 10);
  assert.equal((await mgr.get('/api/persons')).status, 200);

  // A staffer invited there: the same at their first sign-in.
  const inv = ok(await mgr.action('member.invite', { email: own('sam.default@example.org'), role: 'staff' }));
  const staff = new Browser();
  ok(await staff.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Sam Example', password: 'two-step-2026' }));
  setUpFirst(await staff.get('/api/persons'), 'a staffer');
  // A volunteer with no area: the password alone, as before.
  const vinv = ok(await mgr.action('member.invite', { email: own('vic.default@example.org'), role: 'volunteer' }));
  const vol = new Browser();
  ok(await vol.post('/api/auth/join', { token: vinv.joinUrl.split('/join/')[1], name: 'Vic Example', password: 'two-step-2026' }));
  assert.equal(ok(await vol.get('/api/auth/me')).two_step.must_set_up, false);

  // A manager can turn it off (Settings → Members): the staffer then signs in as before.
  assert.equal(ok(await mgr.get('/api/two-step/team')).required, true);
  ok(await mgr.action('twostep.require', { on: false }));
  assert.equal(ok(await mgr.get('/api/two-step/team')).required, false);
  assert.equal((await staff.get('/api/persons')).status, 200);
});

test('a campaign made anywhere else stays off until a manager turns it on', async () => {
  const mgr = new Browser();
  const made = await signupOn(null, mgr, 'Lee');
  assert.equal((await settingsOf(made.workspace.id)).twoStepRequired, undefined);
  assert.deepEqual(ok(await mgr.get('/api/auth/me')).two_step, { on: false, required: false, must_set_up: false });
  assert.equal((await mgr.get('/api/persons')).status, 200);
  const staging = await signupOn('staging', new Browser(), 'Kai');
  assert.equal((await settingsOf(staging.workspace.id)).twoStepRequired, undefined);
});

test('/api/health says whether it is required, only when asked at the server’s own address', async () => {
  process.env.RENDER_EXTERNAL_URL = 'https://base-win-default.onrender.com';
  try {
    const db = await getDb();
    const first = (await db.query('select id from workspaces order by created_at limit 1')).rows[0].id;
    const at = async (origin) => (await app.request(`${origin}/api/health`)).json();
    // The first campaign (Noor's): turned off above.
    assert.equal((await at('https://base-win-default.onrender.com')).twoStepRequired, false);
    await db.query(`update workspaces set settings = settings || '{"twoStepRequired": true}'::jsonb where id = $1`, [first]);
    assert.equal((await at('https://base-win-default.onrender.com')).twoStepRequired, true);
    const elsewhere = await at('https://campaign.example.org');
    assert.equal('twoStepRequired' in elsewhere, false, 'not said at any other address');
  } finally { restore(); }
});

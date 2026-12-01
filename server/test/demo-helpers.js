// For the demo's tests: a server started as the demo where every visitor
// has a private sample of their own, and a visitor who starts one.
import assert from 'node:assert/strict';
import { freshDb, fromNothing, Client } from './helpers.js';
import { app } from '../index.js';
import { lockDemo, _unlockDemoForTest } from '../lib/demoguard.js';
import { _resetCapsForTest } from '../lib/democaps.js';

export const DEMO_SETTINGS = ['BASE_ENV', 'DEMO_SANDBOXES', 'BASE_BRAND', 'BASE_OPEN_SIGNUP', 'BASE_DEMO_EMAIL', 'BASE_SAMPLE', 'BASE_CLOCK_SHIFT_MS', 'DEMO_HOURS', 'DEMO_MAX_LIVE',
  'DEMO_MAKES_PER_HOUR', 'DEMO_MAKES_PER_ADDRESS_HOUR', 'DEMO_MAKES_PER_ADDRESS_DAY', 'DEMO_MAX_PEOPLE', 'DEMO_MAX_WRITES', 'DEMO_WRITES_PER_10S',
  'DEMO_POOL', 'DEMO_SAMPLE_PEOPLE', 'DEMO_STATS_KEY', 'SITE_WORKSPACE'];
let kept = null;
// An empty database and no demo settings: what every test starts from.
export const emptyServer = async () => {
  if (!kept) kept = Object.fromEntries(DEMO_SETTINGS.map((k) => [k, process.env[k]]));
  for (const k of DEMO_SETTINGS) delete process.env[k];
  process.env.BASE_BRAND = 'base';
  _unlockDemoForTest();
  _resetCapsForTest();
  const db = await freshDb();
  await fromNothing(db);
  await db.query('drop schema if exists demo_meta cascade');
  return db;
};
export const restore = () => {
  _unlockDemoForTest();
  for (const k of DEMO_SETTINGS) { if (kept?.[k] === undefined) delete process.env[k]; else process.env[k] = kept[k]; }
};
// The demo, locked. Small samples and no pool unless a test asks.
export const asDemo = async (db, settings = {}) => {
  Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: 'on', DEMO_POOL: '0', DEMO_SAMPLE_PEOPLE: '12', ...settings });
  assert.equal(await lockDemo(db), null);
};
// A browser that can say which address it came from, and keeps the last
// cookie line it was sent.
export class Browser extends Client {
  async reqWith(method, path, body, headers = {}) {
    const res = await app.request(path, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(this.cookie ? { cookie: this.cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) { this.cookie = set.split(';')[0]; this.setCookie = set; }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text, headers: res.headers };
  }
}

// A visitor who pressed "Open my sample". → { c, res, id }: their browser,
// the answer, and their sample's campaign id.
export const visitor = async (db, { kind = 'political', place = 'vancouver', ip = null, c = new Browser() } = {}) => {
  const res = await c.reqWith('POST', '/api/demo/sandbox', { kind, place }, ip ? { 'x-forwarded-for': ip } : {});
  const id = res.status === 201 ? (await db.query('select workspace_id from demo_sandboxes order by started_at desc nulls last, made_at desc limit 1')).rows[0]?.workspace_id : null;
  return { c, res, id };
};

// A bare sample for a test that needs a campaign on the demo and not what a
// visitor's sample holds: an empty campaign with one manager, made the way
// first-run sign-up makes one (sign-up itself is closed on the demo), with
// its row among the demo's samples. → { status: 201 }, and c is signed in.
export const bareSample = async (c, db, { workspaceName = 'Sample Campaign', jurisdiction = 'bc-municipal', email = null, name = 'Sample Manager' } = {}) => {
  const { newId } = await import('../lib/events.js');
  const { createWorkspace, recordCreated } = await import('../lib/setup.js');
  const { createSession, SESSION_COOKIE } = await import('../lib/auth.js');
  const { demoSchema } = await import('../demo/schema.js');
  const { sampleEnds } = await import('../lib/democaps.js');
  const { now } = await import('../lib/clock.js');
  await demoSchema(db);
  const userId = newId();
  const mail = email || `manager-${Math.random().toString(36).slice(2, 10)}@demo.invalid`;
  const started = new Date(now());
  const workspaceId = await db.transaction(async (tx) => {
    await tx.query('insert into users (id, email, name, password_hash) values ($1, $2, $3, $4)', [userId, mail, name, 'none']);
    const id = await createWorkspace(tx, { userId, name: workspaceName, jurisdiction });
    await tx.query(
      `insert into demo_sandboxes (workspace_id, kind, place, manager_id, volunteer_id, made_at, started_at, expires_at, state)
       values ($1, 'political', 'test', $2, $2, $3, $3, $4, 'ready')`, [id, userId, started, sampleEnds(started)],
    );
    return id;
  });
  await recordCreated(db, { workspaceId, userId, email: mail, name: workspaceName, jurisdiction });
  c.cookie = `${SESSION_COOKIE}=${await createSession(db, userId, workspaceId)}`;
  return { status: 201, workspaceId, userId };
};

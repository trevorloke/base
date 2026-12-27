// Test helpers: a fresh in-memory PGlite per test file, plus tiny HTTP
// wrappers over app.request() that carry the session cookie.
import { _resetDbForTest, getDb } from '../db/client.js';
import { app } from '../index.js';

// Sign-up is one-time setup in the product; tests make many workspaces to
// check they stay apart, so keep it open here. setup.test.js turns it off
// to test the real thing.
process.env.BASE_OPEN_SIGNUP = '1';
// The suite's fixtures are Imagine Surrey's, so it runs as Imagine Surrey's
// production does (render.yaml sets this brand). A test of any other
// campaign sets BASE_BRAND=base after importing this file: every read of
// the brand is made when it is needed, never kept (lib/preset.js).
if (process.env.BASE_BRAND === undefined) process.env.BASE_BRAND = 'imagine-surrey';
// No address lookups on save (ext/addresses) unless a test asks: nothing
// here reaches a real geocoder.
if (process.env.GEOCODE_ON_SAVE === undefined) process.env.GEOCODE_ON_SAVE = 'off';

// A second run over the same database (npm run test:pg -- --twice) finds
// the first run's accounts there: an email a test signs up or invites with
// is its own only with this run's mark in it. own('mgr@example.org') →
// 'mgr+k3x9q2@example.org', the same all through one run of a file.
export const runTag = Math.random().toString(36).slice(2, 8);
export const own = (email) => String(email).replace('@', `+${runTag}@`);

// The server's own campaign is the first one made: the website with no
// SITE_WORKSPACE, the brand on signed-out pages, the operator's way in. On a
// fresh database that is the one a test signs up; on one a run before it
// used, the test makes its own the first, by its id. Nothing else moves.
export const makeFirst = async (db, workspaceId) => {
  await db.query(
    `update workspaces set created_at = (select min(created_at) from workspaces) - interval '1 second'
      where id = $1 and created_at > (select min(created_at) from workspaces where id <> $1)`,
    [workspaceId],
  );
};

// A test of the server before anything is set up (sign-up still open, no
// campaign made): on a database a run before it used it starts from nothing
// (the schema made again, as env-closed.test.js does). Only for such a
// test: every other test finds its own rows among the earlier run's.
export const fromNothing = async (db) => {
  await db.query('drop schema public cascade');
  await db.query('create schema public');
  const { bootstrap } = await import('../db/schema.js');
  await bootstrap(db);
};

export const freshDb = async () => {
  _resetDbForTest();
  return getDb();
};

export class Client {
  constructor() { this.cookie = ''; }

  async req(method, path, body) {
    const res = await app.request(path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(this.cookie ? { cookie: this.cookie } : {}),
        // The page's address, as a browser sends it (passkeys read it).
        ...(this.origin ? { origin: this.origin } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    let json = null;
    try { json = await res.json(); } catch { /* non-JSON */ }
    return { status: res.status, json };
  }

  get(path) { return this.req('GET', path); }
  post(path, body) { return this.req('POST', path, body); }

  async signup(overrides = {}) {
    return this.post('/api/auth/signup', {
      name: 'Avery Chen',
      email: `avery+${Math.random().toString(36).slice(2, 8)}@example.org`,
      password: 'northshore2026',
      workspaceName: 'North Shore 2026',
      jurisdiction: 'bc-provincial',
      ...overrides,
    });
  }

  async action(name, input) {
    return this.post(`/api/actions/${name}`, input);
  }

  async createPerson(name, extra = {}) {
    const r = await this.action('person.create', { name, ...extra });
    return r.json.person;
  }
}

// Passkeys (lib/passkeys.js, ext/passkeys, routes/auth.js; build plan
// WP-02): adding one needs the password again, and a code when two-step
// sign-in is on; signing in with one needs no password and no code; a
// passkey works only at the address it was made at, only once per
// challenge, and never for anyone but its owner; removing one, or a
// manager's two-step reset, ends it.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client } from './helpers.js';
import { Device } from './passkey-device.js';
import { base32Decode, hotp, totp, totpStep } from '../lib/twostep.js';
import { originOf } from '../lib/passkeys.js';

const ORIGIN = 'https://books.base.win';
const tag = Math.random().toString(36).slice(2, 8);
const PASSWORD = 'northshore2026';
let db, mgr, mgrEmail, ws, vol, volId, volEmail;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${JSON.stringify(r.json)}`); return r.json; };
const at = (c, origin = ORIGIN) => { c.origin = origin; return c; };

// Add a passkey for a signed-in Client → the device that holds it.
const addPasskey = async (c, { device = new Device(), password = PASSWORD, code, name, origin = ORIGIN } = {}) => {
  const b = ok(await c.action('passkey.begin', { password, ...(code ? { code } : {}) }), 'begin');
  const added = ok(await c.action('passkey.add', { ticket: b.ticket, response: device.create(b.options, { origin }), ...(name ? { name } : {}) }), 'add');
  return { device, added, options: b.options };
};
// Sign in from a fresh browser with a device → the answer.
const signInWith = async (device, { origin = ORIGIN, rpId } = {}) => {
  const c = at(new Client(), origin);
  const s = await c.post('/api/auth/passkey/start', {});
  if (s.status !== 200) return { c, r: s };
  const r = await c.post('/api/auth/passkey', { ticket: s.json.ticket, response: device.get(s.json.options, { origin, rpId: rpId || s.json.options.rpId }) });
  return { c, r, start: s.json };
};

before(async () => {
  db = await freshDb();
  mgrEmail = `pk-mgr+${tag}@example.org`;
  mgr = at(new Client());
  ws = (await mgr.signup({ workspaceName: `Passkeys ${tag}`, email: mgrEmail, password: PASSWORD, jurisdiction: 'bc-municipal' })).json.workspace.id;
  volEmail = `pk-vol+${tag}@example.org`;
  const inv = ok(await mgr.action('member.invite', { email: volEmail, role: 'volunteer' }));
  vol = at(new Client());
  volId = ok(await vol.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Vik Example', password: PASSWORD })).user.id;
});

test('an address a passkey can belong to', () => {
  assert.deepEqual(originOf('https://imaginesurrey.base.win'), { origin: 'https://imaginesurrey.base.win', rpID: 'imaginesurrey.base.win' });
  assert.deepEqual(originOf('http://localhost:5173'), { origin: 'http://localhost:5173', rpID: 'localhost' });
  for (const bad of [null, '', 'http://imaginesurrey.base.win', 'https://x.base.win/path', 'ftp://x', 'null', 'https://x.base.win:8443x']) {
    assert.equal(originOf(bad), null, String(bad));
  }
});

test('adding one asks for the password again', async () => {
  assert.equal((await mgr.action('passkey.begin', { password: 'not-it-at-all' })).status, 400);
  // No secure address: refused before anything is made.
  const plain = new Client(); plain.cookie = mgr.cookie; plain.origin = 'http://books.base.win';
  assert.match((await plain.action('passkey.begin', { password: PASSWORD })).json.error, /https/);
  const { added } = await addPasskey(mgr, { name: 'Avery’s phone' });
  assert.equal(added.name, 'Avery’s phone');
  const list = ok(await mgr.get('/api/passkeys')).passkeys;
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Avery’s phone');
  assert.equal(list[0].rp_id, 'books.base.win');
  // On the log: that it was added, and its name. No key.
  const ev = (await db.query("select payload from events where workspace_id = $1 and entity_type = 'passkey'", [ws])).rows;
  assert.equal(ev.length, 1);
  assert.deepEqual(Object.keys(typeof ev[0].payload === 'string' ? JSON.parse(ev[0].payload) : ev[0].payload).sort(), ['at', 'name']);
});

test('a ticket works once, and only for whoever asked for it', async () => {
  const device = new Device();
  const b = ok(await vol.action('passkey.begin', { password: PASSWORD }));
  const made = device.create(b.options, { origin: ORIGIN });
  // Someone else's signed-in screen can't spend it.
  assert.equal((await mgr.action('passkey.add', { ticket: b.ticket, response: made })).status, 400);
  ok(await vol.action('passkey.add', { ticket: b.ticket, response: made }));
  assert.equal((await vol.action('passkey.add', { ticket: b.ticket, response: made })).status, 400);
  // A device's answer for another address is refused.
  const b2 = ok(await vol.action('passkey.begin', { password: PASSWORD }));
  assert.equal((await vol.action('passkey.add', { ticket: b2.ticket, response: new Device().create(b2.options, { origin: 'https://evil.example' }) })).status, 400);
  // …and so is one made without the device's unlock.
  const b3 = ok(await vol.action('passkey.begin', { password: PASSWORD }));
  assert.equal((await vol.action('passkey.add', { ticket: b3.ticket, response: new Device().create(b3.options, { origin: ORIGIN, uv: false }) })).status, 400);
});

test('signing in with one needs no password and no code', async () => {
  const { device } = await addPasskey(mgr);
  const { c, r } = await signInWith(device);
  const me = ok(r, 'sign in');
  assert.equal(me.user.email, mgrEmail);
  assert.equal(ok(await c.get('/api/auth/me')).user.email, mgrEmail);
  const row = (await db.query('select counter, last_used_at from passkeys where user_id = $1 and last_used_at is not null', [me.user.id])).rows;
  assert.equal(row.length, 1);
  assert.equal(Number(row[0].counter), 1);
});

test('a challenge is spent once, and a stale or copied answer gets nobody in', async () => {
  const { device } = await addPasskey(mgr);
  const c = at(new Client());
  const s = ok(await c.post('/api/auth/passkey/start', {}));
  const answer = device.get(s.options, { origin: ORIGIN });
  ok(await c.post('/api/auth/passkey', { ticket: s.ticket, response: answer }));
  const again = at(new Client());
  assert.equal((await again.post('/api/auth/passkey', { ticket: s.ticket, response: answer })).status, 401);
  // A new challenge with the old answer: its challenge doesn't match.
  const s2 = ok(await again.post('/api/auth/passkey/start', {}));
  assert.equal((await again.post('/api/auth/passkey', { ticket: s2.ticket, response: answer })).status, 401);
  assert.equal((await again.get('/api/auth/me')).status, 401);
});

test('a passkey works only at the address it was made at', async () => {
  const { device } = await addPasskey(mgr);
  const { r } = await signInWith(device, { origin: 'https://other.base.win' });
  assert.equal(r.status, 401);
  assert.match(r.json.error, /isn’t one this campaign knows/);
  // An unknown device is no one.
  assert.equal((await signInWith(new Device())).r.status, 401);
  // A signature made without the device's unlock: refused.
  const c = at(new Client());
  const s = ok(await c.post('/api/auth/passkey/start', {}));
  assert.equal((await c.post('/api/auth/passkey', { ticket: s.ticket, response: device.get(s.options, { origin: ORIGIN, uv: false }) })).status, 401);
});

test('with two-step sign-in on, adding one needs a code from the app too', async () => {
  const s = ok(await vol.action('twostep.start'));
  const key = base32Decode(s.setup.key);
  ok(await vol.action('twostep.confirm', { code: totp(key, Date.now()) }));
  assert.match((await vol.action('passkey.begin', { password: PASSWORD })).json.error, /code/);
  assert.equal((await vol.action('passkey.begin', { password: PASSWORD, code: '000000' })).status, 400);
  const next = hotp(key, totpStep(Date.now()) + 1);
  const { device } = await addPasskey(vol, { code: next });
  // …and signs in with no code at all.
  const { r } = await signInWith(device);
  assert.equal(ok(r).user.id, volId);
});

test('removing one ends it; a manager’s two-step reset removes them all', async () => {
  const mine = ok(await mgr.get('/api/passkeys')).passkeys;
  const gone = mine[0];
  ok(await mgr.action('passkey.remove', { id: gone.id }));
  assert.equal(ok(await mgr.get('/api/passkeys')).passkeys.length, mine.length - 1);
  // Someone else's can't be removed by them.
  const theirs = ok(await vol.get('/api/passkeys')).passkeys;
  assert.ok(theirs.length >= 1);
  assert.equal((await mgr.action('passkey.remove', { id: theirs[0].id })).status, 404);
  // A lost phone: the manager resets their two-step sign-in, and their passkeys go with it.
  ok(await mgr.action('twostep.reset', { user_id: volId }));
  assert.equal((await db.query('select count(*)::int as n from passkeys where user_id = $1', [volId])).rows[0].n, 0);
});

test('passkeys never leave in the export', async () => {
  const r = ok(await mgr.get('/api/export'));
  assert.ok(!JSON.stringify(r).includes('public_key'));
  assert.ok(!Object.keys(r.tables || r).some((k) => /passkey/.test(k)));
});

// "Never contact this number again" (lib/blocks.js) holds for one text and
// one call from one person, as it already did for a text to a list and a
// phone bank (lib/reach.js). A block outlives the record it was said on, so
// the number can come back on a new record with no tag at all.
//   · a blocked number: text.send and call.start are refused, and nothing
//     is asked of Twilio
//   · a block on texts alone does not stop a call, and the other way round
//   · a number with no block texts and calls as before
// Twilio is the shared stand-in (fake-twilio.js).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client } from './helpers.js';
import { startFakeTwilio } from './fake-twilio.js';
import { blockSalt, writeBlock } from '../lib/blocks.js';
import { _setClockForTest } from '../ext/texting/rules.js';

const tag = Math.random().toString(36).slice(2, 8);
const ENV = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'BASE_PUBLIC_URL', 'TWILIO_API_BASE', 'TWILIO_VOICE'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let db, fake, desk, ws, campaign;
const P = {};
const block = async (channel, value) => {
  const salt = await blockSalt(db, ws, { make: true });
  assert.equal(await writeBlock(db, ws, salt, { channel, value, reason: 'asked' }), true);
};
const hello = (name) => `Hi ${name}, it's Desk with ${campaign}.`;

before(async () => {
  db = await freshDb();
  fake = await startFakeTwilio();
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, fake.env, { BASE_PUBLIC_URL: 'https://base-win.example' });
  // Noon in Surrey on a Thursday: inside every sending window.
  _setClockForTest(() => new Date('2026-10-22T19:00:00Z'));
  desk = new Client();
  const r = await desk.signup({ workspaceName: `Blocks ${tag}`, email: `desk+${tag}@blocks.example`, jurisdiction: 'bc-municipal' });
  ws = r.json.workspace.id;
  campaign = r.json.workspace.name;
  for (const [key, name, phone] of [['none', 'Nora Example', '604-555-0141'], ['text', 'Tess Example', '604-555-0142'], ['call', 'Cal Example', '604-555-0143'], ['free', 'Fran Example', '604-555-0144']]) {
    P[key] = await desk.createPerson(name, { phone });
  }
  await block('text', '(604) 555-0141'); await block('call', '+1 604 555 0141');
  await block('text', '604-555-0142');
  await block('call', '604-555-0143');
});
beforeEach(() => fake.reset());
after(async () => {
  _setClockForTest(null);
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  await fake.close();
});

test('a blocked number is not texted and not called, and Twilio is asked nothing', async () => {
  const t = await desk.action('text.send', { person_id: P.none.id, body: hello('Nora') });
  assert.equal(t.status, 409, JSON.stringify(t.json));
  assert.equal(t.json.error, 'This number asked not to be texted again');
  const c = await desk.action('call.start', { person_id: P.none.id, my_phone: '604-555-0170' });
  assert.equal(c.status, 409, JSON.stringify(c.json));
  assert.equal(c.json.error, 'This number asked not to be called again');
  assert.equal(fake.requests.length, 0);
  assert.equal((await db.query('select count(*)::int as n from texting_messages where workspace_id = $1', [ws])).rows[0].n, 0);
  assert.equal((await db.query('select count(*)::int as n from texting_calls where workspace_id = $1', [ws])).rows[0].n, 0);
});

test('a block on texts alone does not stop a call, and the other way round', async () => {
  assert.equal((await desk.action('text.send', { person_id: P.text.id, body: hello('Tess') })).status, 409);
  const c = await desk.action('call.start', { person_id: P.text.id, my_phone: '604-555-0170' });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].to, '+16045550170', 'the caller’s own phone rings first');

  fake.reset();
  await db.query(`update texting_calls set status = 'ended' where workspace_id = $1`, [ws]);
  assert.equal((await desk.action('call.start', { person_id: P.call.id, my_phone: '604-555-0170' })).status, 409);
  const t = await desk.action('text.send', { person_id: P.call.id, body: hello('Cal') });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  assert.equal(fake.texts.length, 1);
  assert.equal(fake.texts[0].to, '+16045550143');
  assert.equal(fake.calls.length, 0);
});

test('a number with no block texts and calls as before', async () => {
  await db.query(`update texting_calls set status = 'ended' where workspace_id = $1`, [ws]);
  const t = await desk.action('text.send', { person_id: P.free.id, body: hello('Fran') });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  assert.equal(fake.texts[0].to, '+16045550144');
  const c = await desk.action('call.start', { person_id: P.free.id, my_phone: '604-555-0170' });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  assert.equal(fake.calls.length, 1);
});

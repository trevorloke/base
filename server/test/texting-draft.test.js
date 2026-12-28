// One text to one person as a draft (ext/texting/draft.js, ext/drafts):
// Twilio hears nothing until a manager has said yes, and the text then goes
// by every rule of one text, as they stand when it is sent.
//   · unapproved: refused, and nothing is asked of Twilio
//   · approved: one text, to that person, with those words; the thread and
//     History hold it as any text
//   · a rule that says no at the moment of sending (a never-contact block
//     written after the yes) makes a failed draft that says why
//   · a draft with no person, with {{blanks}} or with more than its words
//     is not kept
// Twilio is the shared stand-in (fake-twilio.js).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own } from './helpers.js';
import { startFakeTwilio } from './fake-twilio.js';
import { blockSalt, writeBlock } from '../lib/blocks.js';
import { verifyChain } from '../lib/events.js';
import { _setClockForTest } from '../ext/texting/rules.js';

const tag = Math.random().toString(36).slice(2, 8);
const ENV = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'BASE_PUBLIC_URL', 'TWILIO_API_BASE', 'TWILIO_VOICE'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let db, fake, mgr, staff, ws, campaign;
const P = {};
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const draftFor = async (person, body) => ok(await staff.action('draft.create', {
  kind: 'text.one', title: `A text to ${person.name}`, person_id: person.id, content: { body },
})).draft;
const approve = async (d) => ok(await mgr.action('draft.decide', { id: d.id, decision: 'approve', hash: d.content_hash })).draft;

before(async () => {
  db = await freshDb();
  fake = await startFakeTwilio();
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, fake.env, { BASE_PUBLIC_URL: 'https://base-win.example' });
  _setClockForTest(() => new Date('2026-10-22T19:00:00Z')); // noon in Surrey, a Thursday
  mgr = new Client();
  const r = await mgr.signup({ workspaceName: `Text drafts ${tag}`, email: `mgr+${tag}@drafts.example`, jurisdiction: 'bc-municipal' });
  ws = r.json.workspace.id;
  campaign = r.json.workspace.name;
  const inv = ok(await mgr.action('member.invite', { email: own('text-draft-staff@example.org'), role: 'staff' }));
  staff = new Client();
  ok(await staff.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Sam Example', password: 'join-pass-123' }));
  P.ana = await mgr.createPerson('Ana Example', { phone: '604-555-0151' });
  P.ben = await mgr.createPerson('Ben Example', { phone: '604-555-0152' });
});
beforeEach(() => fake.reset());
after(async () => {
  _setClockForTest(null);
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  await fake.close();
});

test('unapproved, nothing is asked of Twilio; approved, one text goes with those words', async () => {
  const words = `Hi Ana, it's Sam with ${campaign}. Can we count on you?`;
  const d = await draftFor(P.ana, words);
  assert.deepEqual([d.kind, d.status, d.person_id], ['text.one', 'pending', P.ana.id]);
  assert.equal((await staff.action('draft.send', { id: d.id })).status, 409);
  assert.equal(fake.requests.length, 0);

  await approve(d);
  const done = ok(await staff.action('draft.send', { id: d.id })).draft;
  assert.deepEqual([done.status, done.result], ['sent', { ok: true, detail: 'Sent' }]);
  assert.equal(fake.texts.length, 1);
  assert.equal(fake.texts[0].to, '+16045550151');
  assert.ok(fake.texts[0].body.startsWith(words), fake.texts[0].body);
  // It is a text like any other: in the thread, by whoever pressed Send.
  const msg = (await db.query(`select body, status, direction, first from texting_messages where workspace_id = $1 and phone = '+16045550151'`, [ws])).rows;
  assert.equal(msg.length, 1);
  assert.deepEqual([msg[0].status, msg[0].direction, msg[0].first], ['sent', 'out', true]);
  // Not twice.
  assert.equal((await staff.action('draft.send', { id: d.id })).status, 409);
  assert.equal(fake.texts.length, 1);
});

test('a rule that says no when it is sent makes a failed draft that says why', async () => {
  const d = await approve(await draftFor(P.ben, `Hi Ben, it's Sam with ${campaign}.`));
  // After the yes, Ben's number asks never to be texted again.
  const salt = await blockSalt(db, ws, { make: true });
  await writeBlock(db, ws, salt, { channel: 'text', value: '604-555-0152', reason: 'asked' });
  const done = ok(await mgr.action('draft.send', { id: d.id })).draft;
  assert.deepEqual([done.status, done.result], ['failed', { ok: false, detail: 'This number asked not to be texted again' }]);
  assert.equal(fake.requests.length, 0);
  assert.equal((await db.query(`select count(*)::int as n from texting_messages where workspace_id = $1 and phone = '+16045550152'`, [ws])).rows[0].n, 0);
});

test('a text draft is its words for one person, and nothing else', async () => {
  const make = (body) => mgr.action('draft.create', { kind: 'text.one', title: 'x', ...body });
  assert.equal((await make({ content: { body: 'Hi' } })).json.error, 'Say who it is for');
  assert.equal((await make({ person_id: P.ana.id, content: { body: 'Hi {{first_name}}' } })).json.error, 'Fill in the {{…}} parts first');
  assert.equal((await make({ person_id: P.ana.id, content: { body: '   ' } })).json.error, 'Write a message first');
  assert.equal((await make({ person_id: P.ana.id, content: { body: 'Hi', to: '+16045550199' } })).status, 400);
  assert.equal((await make({ person_id: P.ana.id, content: { body: 'x'.repeat(1001) } })).status, 400);
  assert.ok(ok(await mgr.get('/api/drafts')).kinds.some((k) => k.kind === 'text.one' && k.label === 'A text to one person'));
  const v = await verifyChain(db, ws);
  assert.equal(v.ok, true, JSON.stringify(v));
});

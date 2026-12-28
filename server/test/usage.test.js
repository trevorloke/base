// The shared usage meter (server/lib/usage.js, server/ext/usage).
//
//   · a text is counted in segments, an email per recipient, a call by the
//     started minute; the campaign pays three times base.win's price
//   · essential email (sign-in, receipts) is counted and never billed
//   · nothing is counted when the provider didn't take it
//   · managers see what the campaign pays and never base.win's cost; staff
//     see nothing; another campaign's usage isn't theirs
//   · base.win's own prices come from BASE_USAGE_PRICES
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own, runTag } from './helpers.js';
import { meter, flushUsage, textSegments, priceOf, usageOf, rentNumber, USAGE_MARKUP, _forgetUsageForTest } from '../lib/usage.js';
import { sendEmail, sendText } from '../lib/notify.js';
import { sendSms } from '../ext/texting/twilio.js';
import { startFakeTwilio } from './fake-twilio.js';

const ENV = ['RESEND_API_KEY', 'SENDGRID_API_KEY', 'MAIL_PROVIDER', 'BASE_USAGE_PRICES', 'BASE_USAGE_BILLED', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'TWILIO_API_BASE'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let db, mgr, staff, other, ws;
const ok = (r) => { assert.equal(r.status, 200, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const row = (rows, service, kind) => rows.find((r) => r.service === service && r.kind === kind);

before(async () => {
  db = await freshDb();
  for (const k of ENV) delete process.env[k];
  mgr = new Client();
  ws = (await mgr.signup({ workspaceName: `Usage ${runTag}`, jurisdiction: 'bc-municipal' })).json.workspace.id;
  const inv = ok(await mgr.action('member.invite', { email: own('usage-sam@example.org'), role: 'staff' }));
  staff = new Client();
  ok(await staff.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Sam Example', password: 'join-pass-123' }));
  other = new Client();
  await other.signup({ workspaceName: `Other ${runTag}`, jurisdiction: 'bc-municipal' });
});
beforeEach(async () => { _forgetUsageForTest(); await db.query('delete from service_usage'); });
after(() => { for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

test('a text is billed by the segment', () => {
  assert.equal(textSegments('Hi Ana, can we count on you?'), 1);
  assert.equal(textSegments('a'.repeat(160)), 1);
  assert.equal(textSegments('a'.repeat(161)), 2);
  assert.equal(textSegments('a'.repeat(307)), 3);
  assert.equal(textSegments('Hi Ana 🙂'), 1);
  assert.equal(textSegments('é'.repeat(70) + '🙂'), 2);
});

test('the campaign pays three times base.win’s price, and sees only its own figure', async () => {
  meter('text', 3, { kind: 'campaign', workspaceId: ws });
  meter('text', 2, { kind: 'campaign', workspaceId: ws });
  meter('call', 4, { kind: 'person', workspaceId: ws });
  meter('translate', 12_000, { kind: 'website', workspaceId: ws });
  meter('nonsense', 5, { workspaceId: ws });
  meter('text', 0, { workspaceId: ws });
  // A campaign that was never told about usage charges sees counts, no amounts.
  const quiet = ok(await mgr.get('/api/usage'));
  assert.deepEqual([quiet.priced, quiet.rows.length, 'total_cents' in quiet], [false, 3, false]);
  assert.ok(!/cents|cost|charge/.test(JSON.stringify(quiet)), JSON.stringify(quiet));
  process.env.BASE_USAGE_BILLED = 'on';
  const u = ok(await mgr.get('/api/usage'));
  const text = row(u.rows, 'text', 'campaign');
  assert.deepEqual([text.units, text.unit], [5, 'segment']);
  assert.equal(text.charge_cents, Math.ceil(5 * priceOf('text') * USAGE_MARKUP / 10_000));
  assert.equal(row(u.rows, 'call', 'person').charge_cents, Math.ceil(4 * priceOf('call') * USAGE_MARKUP / 10_000));
  assert.equal(row(u.rows, 'translate', 'website').units, 12_000);
  assert.equal(u.rows.length, 3);
  assert.equal(u.total_cents, u.rows.reduce((n, r) => n + r.charge_cents, 0));
  assert.ok(!/cost/.test(JSON.stringify(u)), 'base.win’s cost never leaves');
  const kept = (await db.query(`select cost_micros, charge_micros from service_usage where service = 'text'`)).rows[0];
  assert.deepEqual([Number(kept.cost_micros), Number(kept.charge_micros)], [5 * priceOf('text'), 5 * priceOf('text') * 3]);
  // Not theirs to see.
  assert.equal((await staff.get('/api/usage')).status, 403);
  assert.deepEqual(ok(await other.get('/api/usage')).rows, []);
  delete process.env.BASE_USAGE_BILLED;
});

test('usage with no campaign named belongs to nobody’s screen on a server with several', async () => {
  meter('email', 7, { kind: 'campaign' });
  assert.deepEqual(ok(await mgr.get('/api/usage')).rows, []);
  assert.equal(Number((await db.query(`select units from service_usage where workspace_id is null`)).rows[0].units), 7);
});

test('an email is counted only when the sender took it, and essential email is never billed', async () => {
  const none = await sendEmail({ to: 'ana@usage.example', subject: 'Hi', text: 'Hi' });
  assert.equal(none.sent, false);
  await flushUsage(db);
  assert.equal((await db.query('select 1 from service_usage')).rows.length, 0);
  meter('email', 2, { kind: 'essential', billable: false, workspaceId: ws });
  meter('email', 10, { kind: 'campaign', workspaceId: ws });
  const rows = await usageOf(db, ws);
  assert.deepEqual([row(rows, 'email', 'essential').units, row(rows, 'email', 'essential').charge_cents], [2, 0]);
  assert.equal(row(rows, 'email', 'campaign').charge_cents, Math.ceil(10 * priceOf('email') * 3 / 10_000));
});

test('base.win sets its real prices in BASE_USAGE_PRICES', async () => {
  process.env.BASE_USAGE_PRICES = JSON.stringify({ text: 10_000 });
  assert.equal(priceOf('text'), 10_000);
  meter('text', 10, { kind: 'campaign', workspaceId: ws });
  assert.equal(row(await usageOf(db, ws), 'text', 'campaign').charge_cents, 30);
  process.env.BASE_USAGE_PRICES = 'not json';
  assert.ok(priceOf('text') > 0);
  delete process.env.BASE_USAGE_PRICES;
});

test('a text Twilio took is counted where it leaves the server; one it refused is not', async () => {
  const fake = await startFakeTwilio();
  Object.assign(process.env, fake.env);
  try {
    const long = 'Hi Ana, it is Sam with the campaign. '.repeat(6); // 222 characters: two segments
    assert.equal((await sendSms({ to: '+16045550181', body: long })).ok, true);
    assert.equal((await sendText({ to: '+16045550181', body: 'Your shift is at 9.' })).sent, true);
    process.env.TWILIO_AUTH_TOKEN = 'wrong';
    assert.equal((await sendSms({ to: '+16045550181', body: 'Hi' })).ok, false);
    await flushUsage(db);
    const rows = (await db.query(`select kind, units from service_usage where service = 'text' order by kind`)).rows;
    assert.deepEqual(rows.map((r) => [r.kind, Number(r.units)]), [['campaign', 2], ['notice', 1]]);
  } finally {
    for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'TWILIO_API_BASE']) delete process.env[k];
    await fake.close();
  }
});

test('the campaign number’s rent is counted once a month, only where there is a number', async () => {
  assert.equal(await rentNumber(db), false);
  Object.assign(process.env, { TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_FROM: '+16045550100' });
  try {
    assert.equal(await rentNumber(db), true);
    assert.equal(await rentNumber(db), false);
    const rows = (await db.query(`select units, cost_micros, charge_micros, to_char(day, 'DD') as dd from service_usage where service = 'number'`)).rows;
    assert.deepEqual(rows.map((r) => [Number(r.units), Number(r.cost_micros), Number(r.charge_micros), r.dd]), [[1, priceOf('number'), priceOf('number') * 3, '01']]);
  } finally { delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_FROM; }
});

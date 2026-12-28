// The campaign's own switches for services billed by use
// (server/lib/services.js, server/ext/usage).
//
//   · a new campaign on a client's server starts with each service off:
//     nothing is asked of Twilio or the email sender, and the answer says
//     why. Sign-in, security and receipt email is sent anyway.
//   · a manager turns one on having been sent what a unit costs, marked as
//     an estimate. Staff and base.win support cannot.
//   · on, it sends and is counted; off again, it holds again
//   · a campaign from before has no switches: everything it had stays on,
//     and its Usage shows no amounts
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own, runTag } from './helpers.js';
import { sendEmail, sendText } from '../lib/notify.js';
import { sendSms, ringCaller } from '../ext/texting/twilio.js';
import { googleTilesOn } from '../lib/gtiles.js';
import { placeDetails } from '../lib/places.js';
import { forgetSwitches, serviceOff, startsOff, OFF_WORDS } from '../lib/services.js';
import { flushUsage, rentNumber, priceOf, _forgetUsageForTest } from '../lib/usage.js';
import { verifyChain } from '../lib/events.js';
import { startFakeTwilio } from './fake-twilio.js';
import { startFakeMail } from './fake-mail.js';

const ENV = ['BASE_ENV', 'RESEND_API_KEY', 'RESEND_API_BASE', 'SENDGRID_API_KEY', 'MAIL_PROVIDER', 'MAIL_FROM', 'BASE_USAGE_BILLED', 'BASE_USAGE_PRICES',
  'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'TWILIO_API_BASE', 'GOOGLE_MAPS_SERVER_KEY', 'GOOGLE_MAPS_TILES', 'BASE_SANDBOX_TO'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let db, twilio, mail, mgr, staff, ws;
const ok = (r) => { assert.equal(r.status, 200, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const email = (more = {}) => sendEmail({ to: 'ana@services.example', subject: 'Hi', text: 'Hi', ...more });

before(async () => {
  twilio = await startFakeTwilio();
  mail = await startFakeMail();
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, twilio.env, { RESEND_API_KEY: 're_test', RESEND_API_BASE: mail.url, GOOGLE_MAPS_SERVER_KEY: 'k', GOOGLE_MAPS_TILES: 'on' });
});
after(async () => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  forgetSwitches();
  await twilio.close(); await mail.close();
});

test('a new campaign on a client’s server starts with each service off, and essential email still goes', async () => {
  // The server's one campaign throughout: the senders go by its switches
  // (lib/services.js). The same holds over Postgres, where a database is
  // not emptied between tests.
  db = await freshDb();
  forgetSwitches(); _forgetUsageForTest();
  process.env.BASE_ENV = 'production';
  assert.equal(startsOff(), true);
  mgr = new Client();
  ws = (await mgr.signup({ workspaceName: `New ${runTag}`, jurisdiction: 'bc-municipal' })).json.workspace.id;
  // Only where a campaign begins matters here. (A client's server also asks for two-step sign-in, which is not this test's.)
  delete process.env.BASE_ENV;
  await db.query('update workspaces set settings = $2 where id = $1', [ws, JSON.stringify({ tz: 'America/Vancouver' })]);
  const inv = ok(await mgr.action('member.invite', { email: own('services-sam@example.org'), role: 'staff' }));
  staff = new Client();
  ok(await staff.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Sam Example', password: 'join-pass-123' }));
  const rows = (await db.query('select service, is_on from service_switches where workspace_id = $1 order by service', [ws])).rows;
  assert.deepEqual(rows.map((r) => [r.service, r.is_on]), [['email', false], ['map', false], ['text', false], ['translate', false]]);

  const [texts, calls, mails] = [twilio.texts.length, twilio.calls.length, mail.sent.length];
  const held = await email();
  assert.deepEqual([held.sent, held.status, held.detail], [false, 'queued', OFF_WORDS.email]);
  assert.deepEqual(await sendSms({ to: '+16045550181', body: 'Hi' }), { ok: false, code: null, detail: OFF_WORDS.text });
  assert.equal((await ringCaller({ to: '+16045550181', url: 'https://x.example/v' })).ok, false);
  assert.equal((await sendText({ to: '+16045550181', body: 'Your shift is at 9.' })).detail, OFF_WORDS.text);
  assert.equal(googleTilesOn(), false, 'the free map');
  assert.equal((await placeDetails('ChIJtest1234567890', { session: '11111111-1111-4111-8111-111111111111' })).paused, true);
  assert.equal(serviceOff('translate', { workspaceId: ws }), OFF_WORDS.translate);
  assert.equal(await rentNumber(db), false, 'no number rent while texts are off');
  assert.deepEqual([twilio.texts.length, twilio.calls.length, mail.sent.length], [texts, calls, mails], 'nothing was asked of anyone');
  // The product's own email goes whatever the switch says, counted and never billed.
  assert.equal((await email({ essential: true })).sent, true);
  assert.equal(mail.sent.length, mails + 1);
  await flushUsage(db);
  const kept = (await db.query('select service, kind, units, charge_micros from service_usage')).rows;
  assert.deepEqual(kept.map((r) => [r.service, r.kind, Number(r.units), Number(r.charge_micros)]), [['email', 'essential', 2, 0]], 'the invitation to Sam, and this one');
});

test('a manager turns a service on having been sent what it costs; staff and support cannot', async () => {
  const u = ok(await mgr.get('/api/usage'));
  assert.deepEqual([u.priced, u.estimate], [true, true]);
  assert.deepEqual(u.switches.map((s) => [s.service, s.on]), [['text', false], ['email', false], ['translate', false], ['map', false]]);
  const text = u.switches[0].prices;
  assert.deepEqual(text.map((p) => p.service).sort(), ['call', 'number', 'text']);
  assert.equal(text.find((p) => p.service === 'text').charge_micros, priceOf('text') * 3);
  assert.ok(!/cost/.test(JSON.stringify(u)), 'base.win’s cost never leaves');
  assert.equal((await staff.action('service.switch', { service: 'text', on: true })).status, 403);
  assert.equal((await mgr.action('service.switch', { service: 'fax', on: true })).status, 400);

  ok(await mgr.action('service.switch', { service: 'text', on: true }));
  assert.equal((await sendSms({ to: '+16045550181', body: 'Hi' })).ok, true);
  assert.equal((await email()).sent, false, 'each switch is its own');
  assert.equal(await rentNumber(db), true);
  ok(await mgr.action('service.switch', { service: 'email', on: true }));
  assert.equal((await email()).sent, true);
  ok(await mgr.action('service.switch', { service: 'map', on: true }));
  assert.equal(googleTilesOn(), true);
  const after_ = ok(await mgr.get('/api/usage'));
  assert.deepEqual(after_.switches.map((s) => s.on), [true, true, false, true]);
  assert.ok(after_.total_cents > 0);
  // Off again holds again.
  ok(await mgr.action('service.switch', { service: 'text', on: false }));
  assert.equal((await sendSms({ to: '+16045550181', body: 'Hi' })).detail, OFF_WORDS.text);
  // Each change is on the campaign's record.
  const events = (await db.query(`select payload from events where workspace_id = $1 and entity_type = 'service_switch' order by seq`, [ws])).rows;
  assert.equal(events.length, 4);
  assert.equal((await verifyChain(db, ws)).ok, true);
});

test('a campaign from before has no switches: everything it had stays on, and it is shown no amounts', async () => {
  // What "from before" is: a campaign with no rows. This one's are taken away.
  await db.query('delete from service_switches where workspace_id = $1', [ws]);
  forgetSwitches();
  assert.equal((await email()).sent, true);
  assert.equal((await sendSms({ to: '+16045550181', body: 'Hi' })).ok, true);
  assert.equal(googleTilesOn(), true);
  const u = ok(await mgr.get('/api/usage'));
  assert.deepEqual([u.priced, 'switches' in u, 'total_cents' in u], [false, false, false]);
  assert.ok(u.rows.length > 0 && !/cents|charge|cost/.test(JSON.stringify(u.rows)), 'counts alone');
  // And a campaign made anywhere but a client's server in production gets none.
  assert.equal(startsOff(), false);
  const sample = new Client();
  const made = (await sample.signup({ workspaceName: `Sample ${runTag}`, jurisdiction: 'bc-municipal' })).json.workspace.id;
  assert.equal((await db.query('select 1 from service_switches where workspace_id = $1', [made])).rows.length, 0);
});

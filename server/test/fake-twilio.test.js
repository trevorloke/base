// The Twilio stand-in holds to what base.win asks of Twilio: the real send
// functions, pointed at it, get the answers the real service gives.
//   - a text and a call are taken, with the form and the account's auth;
//   - a refusal comes back with Twilio's code and words;
//   - another account's token is refused 401;
//   - the shift-alert text (lib/notify.js) goes through it too;
//   - a status report is signed so the app's own check accepts it.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeTwilio } from './fake-twilio.js';
import { sendSms, ringCaller, twilioSignature } from '../ext/texting/twilio.js';
import { sendText } from '../lib/notify.js';

const ENV = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'TWILIO_API_BASE', 'BASE_ENV', 'BASE_SANDBOX_TO', 'DEMO_MODE'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
let fake;
const posted = [];

before(async () => {
  fake = await startFakeTwilio({ deliver: async (url, form, headers) => { posted.push({ url, form, headers }); return { status: 204, body: '' }; } });
});
beforeEach(() => {
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, fake.env);
  fake.reset();
  posted.length = 0;
});
after(async () => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  await fake.close();
});

test('a text and a call are taken with their form and the account’s auth', async () => {
  const t = await sendSms({ to: '+16045550111', body: 'Doors open at 6', statusCallback: 'https://c.example/api/public/twilio/sms-status/7' });
  assert.equal(t.ok, true);
  assert.match(t.sid, /^SMfake/);
  assert.equal(fake.texts.length, 1);
  assert.deepEqual({ to: fake.texts[0].to, from: fake.texts[0].from, body: fake.texts[0].body }, { to: '+16045550111', from: fake.from, body: 'Doors open at 6' });
  assert.equal(fake.texts[0].auth, `Basic ${Buffer.from(`${fake.accountSid}:${fake.token}`).toString('base64')}`);

  const c = await ringCaller({ to: '+16045550122', url: 'https://c.example/api/public/twilio/voice/abc', statusCallback: 'https://c.example/api/public/twilio/voice-status/9' });
  assert.equal(c.ok, true);
  assert.match(c.sid, /^CAfake/);
  assert.equal(fake.calls[0].form.Url, 'https://c.example/api/public/twilio/voice/abc');
  assert.deepEqual(fake.requests.map((r) => r.kind), ['sms', 'call']);
});

test('a refusal carries Twilio’s code and words, and a wrong token is refused', async () => {
  fake.fail(400, { code: 21610, message: 'Attempt to send to unsubscribed recipient' });
  const r = await sendSms({ to: '+16045550111', body: 'Hello' });
  assert.equal(r.ok, false);
  assert.equal(r.code, 21610);
  assert.match(r.detail, /^Twilio 400: Attempt to send to unsubscribed recipient/);
  assert.equal(fake.texts.length, 0);

  fake.fail(false);
  process.env.TWILIO_AUTH_TOKEN = 'not-the-token';
  const bad = await sendSms({ to: '+16045550111', body: 'Hello' });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 20003);
  assert.match(bad.detail, /^Twilio 401/);
  assert.equal(fake.texts.length, 0);
});

test('the shift-alert text goes through it, and a refusal is a failed send', async () => {
  const r = await sendText({ to: '+16045550133', body: 'Your shift starts at 5' });
  assert.equal(r.sent, true, JSON.stringify(r));
  assert.equal(fake.texts[0].body, 'Your shift starts at 5');
  fake.fail(500, { message: 'Internal error' });
  const down = await sendText({ to: '+16045550133', body: 'Again' });
  assert.equal(down.sent, false);
  assert.equal(down.status, 'failed');
});

test('a status report goes to the callback it was given, signed as Twilio signs', async () => {
  const cb = 'https://c.example/api/public/twilio/sms-status/7';
  const t = await sendSms({ to: '+16045550111', body: 'Hello', statusCallback: cb });
  const r = await fake.status(t.sid, 'delivered');
  assert.equal(r.status, 204);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].url, cb);
  assert.equal(posted[0].form.MessageSid, t.sid);
  assert.equal(posted[0].form.MessageStatus, 'delivered');
  assert.equal(posted[0].headers['x-twilio-signature'], twilioSignature(fake.token, cb, new URLSearchParams(posted[0].form)));
  await assert.rejects(() => fake.status('SMnever', 'delivered'), /never took/);
});

test('on staging a held text never reaches it', async () => {
  process.env.BASE_ENV = 'staging';
  const held = await sendSms({ to: '+16045550111', body: 'Hello' });
  assert.equal(held.ok, false);
  assert.equal(held.detail, 'Staging: not sent');
  process.env.BASE_SANDBOX_TO = '+16045550111';
  const let_ = await sendSms({ to: '+16045550111', body: 'Hello' });
  assert.equal(let_.ok, true);
  assert.equal(fake.requests.length, 1);
});

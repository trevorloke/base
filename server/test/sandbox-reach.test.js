// Who staging and the demo may email, text or call (lib/sandbox.js):
// only who BASE_SANDBOX_TO names, whatever key is set.
//   · Unset, nobody. An address, everyone at a domain, or a phone number.
//   · Several recipients go out only when every one is named.
//   · A client's server and a developer's machine reach anyone, as before.
//   · The three ways out ask before anything is asked of a sender: an
//     email (lib/mail), a text (lib/notify.js), and the texting module's
//     texts and calls (ext/texting/twilio.js). No request is made.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { reachHeld, sandboxList } from '../lib/sandbox.js';
import { sendEmail } from '../lib/mail/index.js';
import { sendText } from '../lib/notify.js';
import { sendSms, ringCaller } from '../ext/texting/twilio.js';

const KEEP = ['BASE_ENV', 'NODE_ENV', 'RENDER', 'BASE_SANDBOX_TO', 'MAIL_PROVIDER', 'RESEND_API_KEY', 'RESEND_API_BASE', 'MAIL_FROM', 'SENDGRID_API_KEY',
  'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'TWILIO_API_BASE'];
const before = Object.fromEntries(KEEP.map((k) => [k, process.env[k]]));
const realFetch = globalThis.fetch;
afterEach(() => {
  for (const k of KEEP) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; }
  globalThis.fetch = realFetch;
});
const KEYS = { RESEND_API_KEY: 're_sentinel', MAIL_FROM: 'Base <hello@example.org>', TWILIO_ACCOUNT_SID: 'ACsentinel', TWILIO_AUTH_TOKEN: 'sentinel', TWILIO_FROM: '+16045550100' };
const on = (name, more = {}) => { for (const k of KEEP) delete process.env[k]; Object.assign(process.env, name ? { BASE_ENV: name } : {}, KEYS, more); };
// Every request a sender would be asked, answered as sent.
const watch = () => {
  const asked = [];
  globalThis.fetch = async (url, init) => { asked.push(String(url)); return new Response(JSON.stringify({ id: 'x', sid: 'SMx' }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  return asked;
};

test('unset, staging and the demo reach nobody; named, an address, a domain or a number', () => {
  for (const [name, words] of [['staging', 'Staging: not sent'], ['demo', 'Demo: not sent']]) {
    const none = { BASE_ENV: name };
    for (const to of ['a@example.org', '+16045550142', ['a@example.org']]) assert.equal(reachHeld(to, none), words);
    const env = { BASE_ENV: name, BASE_SANDBOX_TO: ' Owner@Example.org , @team.example.org, +1 (604) 555-0142 ' };
    assert.deepEqual(sandboxList(env), ['owner@example.org', '@team.example.org', '+1 (604) 555-0142']);
    for (const to of ['owner@example.org', 'OWNER@example.org', '"Olive" <owner@example.org>', 'anyone@team.example.org', '+16045550142', '604-555-0142', '6045550142']) {
      assert.equal(reachHeld(to, env), null, `${name}: ${to} is named`);
    }
    for (const to of ['other@example.org', 'owner@example.org.evil.test', 'x@notteam.example.org', 'x@sub.team.example.org', '+16045550143', '5550142', '', null, 'not an address']) {
      assert.equal(reachHeld(to, env), words, `${name}: ${to} is not named`);
    }
    assert.equal(reachHeld(['owner@example.org', 'anyone@team.example.org'], env), null, 'every one named');
    assert.equal(reachHeld(['owner@example.org', 'other@example.org'], env), words, 'one not named holds them all');
    assert.equal(reachHeld([], env), words, 'nobody to reach is not a yes');
    assert.equal(reachHeld('a@example.org', { BASE_ENV: name, BASE_SANDBOX_TO: '@' }), words, 'a bare @ names nobody');
  }
});

test('a client’s server and a developer’s machine reach anyone, whatever the list says', () => {
  for (const env of [{ BASE_ENV: 'production' }, { NODE_ENV: 'production' }, { RENDER: 'true' }, {}, { BASE_ENV: 'Staging' }]) {
    assert.equal(reachHeld('anyone@example.org', env), null);
    assert.equal(reachHeld('anyone@example.org', { ...env, BASE_SANDBOX_TO: 'owner@example.org' }), null);
    assert.equal(reachHeld('+16045550142', env), null);
  }
});

test('on staging an email, a text and a call to someone not named are never asked of a sender', async () => {
  on('staging', { BASE_SANDBOX_TO: 'owner@example.org, +16045550142' });
  const asked = watch();
  assert.deepEqual(await sendEmail({ to: 'voter@example.org', subject: 's', text: 't' }), { sent: false, status: 'queued', detail: 'Staging: not sent' });
  assert.deepEqual(await sendText({ to: '+16045550199', body: 'b' }), { sent: false, status: 'queued', detail: 'Staging: not sent' });
  assert.deepEqual(await sendSms({ to: '+16045550199', body: 'b' }), { ok: false, code: null, detail: 'Staging: not sent' });
  assert.deepEqual(await ringCaller({ to: '+16045550199', url: 'https://staging.base.win/x' }), { ok: false, code: null, detail: 'Staging: not sent' });
  assert.deepEqual(asked, [], 'nothing was asked of Resend or Twilio');
  // Someone named is reached, through the sender, as on any server.
  assert.equal((await sendEmail({ to: 'owner@example.org', subject: 's', text: 't' })).sent, true);
  assert.equal((await sendText({ to: '+16045550142', body: 'b' })).sent, true);
  assert.equal((await sendSms({ to: '+16045550142', body: 'b' })).ok, true);
  assert.equal((await ringCaller({ to: '+16045550142', url: 'https://staging.base.win/x' })).ok, true);
  assert.equal(asked.length, 4);
  assert.ok(asked.every((u) => /resend|twilio/.test(u)), asked.join(' '));
});

test('the demo says its own words; a client’s server sends to anyone', async () => {
  on('demo');
  let asked = watch();
  assert.equal((await sendEmail({ to: 'voter@example.org', subject: 's', text: 't' })).detail, 'Demo: not sent');
  assert.equal((await sendSms({ to: '+16045550199', body: 'b' })).detail, 'Demo: not sent');
  assert.deepEqual(asked, []);
  on('production');
  asked = watch();
  assert.equal((await sendEmail({ to: 'voter@example.org', subject: 's', text: 't' })).sent, true);
  assert.equal((await sendText({ to: '+16045550199', body: 'b' })).sent, true);
  assert.equal((await sendSms({ to: '+16045550199', body: 'b' })).ok, true);
  assert.equal(asked.length, 3);
});

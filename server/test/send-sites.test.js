// Every place the server sends an email, a text or a call is on this list,
// with how it settles whether the person may be reached. A new send site
// fails here until someone says which it is.
//
//   reach    it asks lib/reach.js (whyNot, mayReach) or the suppression
//            list it is built on: the file must name one of them
//   texting  one text or one call from one person: its own checks, which
//            must read the do-not tags, STOP and the never-contact blocks
//   exempt   it does not write to a person on the campaign's file about
//            the campaign, and the reason is said here
//
// What this proves is that no send site is unaccounted for. That each
// sender follows the rules it names is reach.test.js and the feature's own
// tests (texting-blocks.test.js for one text and one call).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('..', import.meta.url));
const SENDS = /\b(sendEmail|sendSms|sendText|ringCaller)\(/;
// Where the senders themselves are written: they send what they are handed.
const SENDERS = ['lib/mail/index.js', 'lib/notify.js', 'ext/texting/twilio.js'];

const SITES = {
  // ── They ask the rules ──
  'actions/field.js': { how: 'reach' },
  'ext/abtests/send.js': { how: 'reach' },
  'ext/abtests/winner.js': { how: 'reach' },
  'ext/calendar/index.js': { how: 'reach' },
  'ext/gatherings/email.js': { how: 'reach' },
  'ext/gatherings/hosts.js': { how: 'reach' },
  'ext/gatherings/waitlist.js': { how: 'reach' },
  'ext/ladders/engine.js': { how: 'reach' },
  'ext/letters/actions.js': { how: 'reach' },
  'ext/schedule/tell.js': { how: 'reach' },
  'ext/texting/blast.js': { how: 'reach' },
  // ── One text, one call ──
  'ext/texting/actions.js': { how: 'texting' },
  // ── Not a message to a person on file about the campaign ──
  'ext/candidates/actions.js': { how: 'exempt', why: 'an invitation to join the team, to the address a manager typed' },
  'ext/insights/jobs.js': { how: 'exempt', why: 'the weekly website numbers, to the campaign’s own managers' },
  'ext/operator/visits.js': { how: 'exempt', why: 'tells the campaign’s managers that support has signed in' },
  'ext/passwords/reset.js': { how: 'exempt', why: 'a sign-in link someone asked for, to their own account’s address' },
  'ext/payments/refunds.js': { how: 'exempt', why: 'a refund notice: a record of the donor’s own money, which they are owed whatever they said about mail' },
  'ext/receipts/core.js': { how: 'exempt', why: 'a receipt for a gift: a record the donor is owed' },
  'ext/receipts/engine.js': { how: 'exempt', why: 'a receipt for a gift: a record the donor is owed' },
  'ext/start/mail.js': { how: 'exempt', why: 'the sign-up desk, to the buyer about their own order and to base.win’s operator' },
  'ext/twostep/locked.js': { how: 'exempt', why: 'a team member’s own account notices' },
};
const PROOF = {
  reach: [/\b(whyNot|mayReach|whyNotSql|notSuppressed)\b/],
  texting: [/\bNO_CONTACT_TAG\b/, /\bisOptedOut\(/, /\bisBlocked\(/],
  exempt: [],
};

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const p = join(dir, name);
  if (name === 'node_modules' || name === 'test') return [];
  return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
});
const found = () => walk(SERVER)
  .map((p) => ({ file: relative(SERVER, p).split('\\').join('/'), text: readFileSync(p, 'utf8') }))
  .filter(({ file, text }) => !SENDERS.includes(file) && SENDS.test(text.replace(/^\s*\/\/.*$/gm, '')));

test('every file that sends is on the list, and nothing on the list has stopped sending', () => {
  const files = found().map((f) => f.file).sort();
  assert.deepEqual(files.filter((f) => !SITES[f]), [], 'a new send site: say in SITES how it settles who may be reached');
  assert.deepEqual(Object.keys(SITES).filter((f) => !files.includes(f)), [], 'on the list, but it no longer sends: take it off');
});

test('each one shows what it says: the rules it asks, or the reason it need not', () => {
  for (const { file, text } of found()) {
    const site = SITES[file];
    if (!site) continue;
    assert.ok(PROOF[site.how], `${file}: ${site.how} is not a way`);
    for (const re of PROOF[site.how]) assert.match(text, re, `${file} says ${site.how}, and does not read ${re}`);
    if (site.how === 'exempt') assert.ok(String(site.why || '').length > 20, `${file}: say why`);
  }
});

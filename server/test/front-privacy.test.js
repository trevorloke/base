// base.win's privacy policy (apps/front/privacy.html, https://base.win/privacy.html),
// linked from the sign-up card and the front page's footer.
//   · It is a page of base.win's own: no script, no outside file, nothing
//     that sets a cookie, and every link either on base.win, a mail link to
//     go@base.win, or one of Canada's two privacy commissioners.
//   · It names go@base.win as the one way to reach base.win about privacy,
//     and no mailing address (the owner's call, Dec 3, 2026).
//   · It says what the front page, the demo, the chat, the sign-up and the
//     product actually do, so a change to one of those that makes a line
//     here untrue fails here: cookies only after a yes, the demo's 24 hours,
//     the chat's questions sent to Gemini and not stored, the list kept at
//     hq.base.win and sent through Resend, the databases in Oregon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FRONT = fileURLToPath(new URL('../../apps/front/', import.meta.url));
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const page = readFileSync(`${FRONT}privacy.html`, 'utf8');
const front = readFileSync(`${FRONT}index.html`, 'utf8');
const words = page.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('a page of base.win’s own: no script, no outside file, and only links it means', () => {
  assert.match(page, /^<!DOCTYPE html>\n<html lang="en">/);
  assert.match(page, /<title>Privacy policy · base\.win<\/title>/);
  assert.match(page, /<h1>Privacy policy<\/h1>/);
  assert.doesNotMatch(page, /<script\b|<iframe\b|<img\b|<link\b(?![^>]*rel="canonical")|@import|url\(/i, 'nothing loaded from anywhere');
  const links = [...page.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  for (const href of links) {
    assert.ok(/^(\/|#|mailto:go@base\.win$|https:\/\/base\.win\/|https:\/\/www\.priv\.gc\.ca\/$|https:\/\/www\.oipc\.bc\.ca\/$)/.test(href), href);
  }
  for (const id of links.filter((h) => h.startsWith('#'))) assert.ok(page.includes(`id="${id.slice(1)}"`), `${id} is on the page`);
});

test('go@base.win is the way in, and no mailing address is asked for or given', () => {
  assert.ok((page.match(/mailto:go@base\.win/g) || []).length >= 3);
  assert.match(words, /answer within 30 days/);
  assert.match(words, /not meant for anyone under 12/, 'the owner’s age line (Dec 3, 2026)');
  assert.doesNotMatch(words, /mailing address|P\.?O\.? Box|trevor/i);
});

test('it says what base.win actually does, and each of those is still true of the front page and the product', () => {
  // Cookies only after a yes, and the way to change the answer.
  assert.match(words, /Until you say yes to cookies, it counts with no cookies at all/);
  assert.match(front, /id="cookie-choice">Change your cookie choice</);
  assert.match(words, /“Change your cookie choice”/);
  // The demo: deleted 24 hours after it starts (server/demo/sweep.js).
  assert.match(words, /deleted 24 hours after you start it/);
  assert.match(readFileSync(`${ROOT}server/demo/sweep.js`, 'utf8'), /it ended: 24 hours after its visitor started it/);
  // The chat: Gemini, not stored (the front page says the same).
  assert.match(words, /Google’s Gemini service .* base\.win does not store them/);
  assert.match(front, /sent to Google's Gemini service to answer them, and base\.win does not store them/);
  // The list: hq.base.win, Resend, an unsubscribe in every email.
  assert.match(words, /hq\.base\.win/);
  assert.match(front, /action="https:\/\/hq\.base\.win\/site\/api\/forms\/newsletter"/);
  assert.match(words, /Resend/);
  assert.match(words, /Every email has an unsubscribe link/);
  // Where the databases are (the front page's own answer).
  assert.match(words, /United States, in Oregon/);
  assert.match(front, /Your data is stored in the United States, in Oregon\./);
  // Support's way in, as the front page puts it.
  assert.match(words, /campaign’s managers can turn that access off/);
  // Never sold.
  assert.match(words, /We never sell, rent, or trade our list/);
  assert.match(words, /We don’t sell personal information to anyone/);
});

test('every section is in the page’s own list, in order', () => {
  const toc = [...page.matchAll(/<li><a href="#([\w-]+)">/g)].map((m) => m[1]);
  const sections = [...page.matchAll(/<section id="([\w-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(toc, sections);
});

test('the front page links it from the sign-up card and the footer', () => {
  assert.match(front, /<a id="su-pv" href="\/privacy\.html">/);
  assert.match(front, /<footer>[\s\S]*<a class="pv" href="\/privacy\.html">Privacy policy<\/a>[\s\S]*<\/footer>/);
});

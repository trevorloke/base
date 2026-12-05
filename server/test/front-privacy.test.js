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
//   · It says where Google Analytics runs (base.win and hq.base.win, not
//     campaigns' copies), that Google signals, Ads personalization, the
//     sign-up's and the setup fee's events, hq's account id and hashed email
//     (user-provided data, never a phone) come only after a yes, what hq
//     counts whatever the answer, that each site keeps its own answer (no
//     cookie another *.base.win site could write), that Google Analytics 4
//     stores no IP address, and how to change the answer, hq's account menu
//     included: each pinned to the scripts that do it.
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

test('Google Analytics and Google Ads: where, what only after a yes, and how to change it, each still true of the code', () => {
  const g = /<section id="google"[\s\S]*?<\/section>/.exec(page)?.[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') ?? '';
  assert.match(g, /We use Google Analytics on base\.win and in hq\.base\.win, base\.win’s own copy of base\.win/);
  assert.match(g, /It is not part of the copies of base\.win that campaigns use\./);
  // Each site's own answer, in its own browser storage; no shared cookie.
  assert.match(g, /base\.win and hq\.base\.win each ask for your cookie choice once and keep it in your browser for that site alone, so a yes or a no given on one does not answer for the other\./);
  assert.match(g, /Nothing set by another site under base\.win, such as a campaign’s website, can answer for you\./);
  const consent = readFileSync(`${FRONT}assets/consent.js`, 'utf8');
  const hqWeb = readFileSync(`${ROOT}web/src/ga.js`, 'utf8');
  const hqPage = readFileSync(`${ROOT}server/lib/ga.js`, 'utf8');
  for (const src of [consent, front, hqWeb, hqPage]) assert.doesNotMatch(src, /bw_consent|domain=base\.win;path=\/;max-age/);
  assert.match(hqPage, /w\.localStorage\.getItem\("bw-cookies"\)/);
  assert.match(hqWeb, /export const CHOICE_KEY = 'bw-cookies';/);
  // What hq counts whatever the answer: screens and actions by name, cleaned addresses.
  assert.match(g, /In hq\.base\.win, Google Analytics counts which screens our team opens and a few things done there, by name only: signing up, signing in, adding a contact, logging a contact, making a list, sending an email, and adding a gathering\./);
  assert.match(hqWeb, /'sign_up', 'login', 'contact_created', 'contact_logged', 'list_created', 'email_sent', 'gathering_created',/);
  assert.match(g, /Each screen’s address goes with every name, number, search, and code taken out, and never the screen’s title\./);
  assert.match(hqWeb, /const here = \{ page_location: o \+ p, page_title: p \};/);
  // Only after a yes: signals, personalization, the two events, the hashed copy.
  assert.match(g, /Everything in this list happens only after you choose Accept/);
  assert.match(g, /Google signals is on\./);
  assert.match(g, /Google Ads personalization is on\./);
  assert.match(consent, /ad_personalization: v/);
  assert.match(consent, /gtag\('consent', 'default', cookies\('denied'\)\)/);
  assert.match(g, /If you join our news list, Google Analytics counts that you joined, without your email address\./);
  assert.match(front, /if \(cookiesYes\(\)\) track\('event', 'generate_lead', \{ method: 'newsletter' \}\);/);
  assert.match(g, /If you pay base\.win’s setup fee, our sign-up service tells Google Analytics the amount paid and Stripe’s reference for the payment, with the random numbers Google Analytics gave your browser and that visit, and nothing that names you\./);
  assert.match(readFileSync(`${ROOT}apps/signup-worker/src/analytics.js`, 'utf8'), /const params = \{ currency: currency\.toUpperCase\(\), value: cents \/ 100, transaction_id: session\.id \};\n  const sid = gaSessionId\(row\.ga_session_id\);\n  if \(sid\) Object\.assign\(params, \{ session_id: sid, engagement_time_msec: 1 \}\);/);
  assert.match(g, /If you are signed in to hq\.base\.win, base\.win’s own app, Google Analytics gets your account’s internal number, never your name or email address, so your visits from different devices join up\. A hashed copy of your email address may also be shared with Google so it can match what you did to ads you saw\. Google calls this user-provided data\./);
  // user_id and user_data only after a yes; the email alone, never a phone.
  assert.match(hqWeb, /if \(!ga\(\) \|\| !who \|\| cookieChoice\(\) !== 'yes'\) return;\n  if \(idSet !== who\.id\) \{ window\.gtag\('set', \{ user_id: who\.id \}\);/);
  assert.match(hqWeb, /window\.gtag\('set', 'user_data', \{ email: who\.email \}\);/);
  assert.doesNotMatch(hqWeb, /phone/);
  assert.doesNotMatch(g, /phone number if you gave one/);
  // What Google does not keep, and the way to change the answer.
  assert.match(g, /Google Analytics 4 does not store your IP address\./);
  assert.match(g, /Google Analytics and Google Ads never get your name, email address, or phone number from us, except as the hashed copy of your email address above\./);
  assert.match(g, /“Change your cookie choice” under Questions on the front page , or “Cookie choice” at the foot of our other pages, and in hq\.base\.win, “Cookie choice” in the account menu\. A no clears Google’s cookies, and from then on none of the things in that list happen on that site\./);
  assert.match(readFileSync(`${ROOT}shared/i18n/en/support.js`, 'utf8'), /'support\.cookies\.again': 'Cookie choice',/);
  assert.match(readFileSync(`${ROOT}web/src/Shell.jsx`, 'utf8'), /askCookieChoice\(\); \}\}>\{cookieWords\('support\.cookies\.again'\)\}/);
  assert.match(page, /In hq\.base\.win, it is “Cookie choice” in the account menu\./);
  assert.match(readFileSync(`${FRONT}about/index.html`, 'utf8'), /id="cookie-choice">Cookie choice</);
  // The cookie card asks for what the yes turns on.
  assert.match(front, /<p>May we use Google's cookies\? They show us how people use base\.win and which of our ads bring them here, and let Google personalize the ads you see\.<\/p>/);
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

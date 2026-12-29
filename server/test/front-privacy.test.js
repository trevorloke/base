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
//     campaigns' copies), that Google signals, Ads personalization, the news
//     sign-up's event, hq's account id and hashed email (user-provided data,
//     never a phone) come only after a yes, what hq counts whatever the
//     answer, that each site keeps its own answer (no cookie another
//     *.base.win site could write), that Google Analytics 4 stores no IP
//     address, and how to change the answer, hq's account menu included:
//     each pinned to the scripts that do it. The setup fee is not counted:
//     /start/ sends sign-ups to the sign-up desk on hq.base.win.
//   · It says what signing up at base.win/start keeps on hq.base.win, what
//     Stripe is given, and how long each part is kept, as the sign-up desk's
//     clean-up does it, with what the form sends pinned to its script.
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
  // No setup fee counted: /start/ sends the sign-up to hq.base.win's desk,
  // not to the sign-up worker that would tell Google Analytics.
  assert.doesNotMatch(g, /setup fee/);
  assert.doesNotMatch(readFileSync(`${FRONT}start/index.html`, 'utf8'), /\/api\/(?:signup|config)\b/);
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

test('signing up at base.win/start: what is kept on hq.base.win, what Stripe gets, and for how long', () => {
  const su = /<section id="signup"[\s\S]*?<\/section>/.exec(page)?.[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') ?? '';
  assert.match(su, /If you sign up at base\.win\/start , we keep what you give us on base\.win’s own server, hq\.base\.win: your name, email address, and phone number if you give one; your organization’s name, kind, and place, and its office and election day if it has them; the web address you chose; what you said you would do first; your time zone, which your browser tells us; and when you accepted the User Agreement\./);
  // What the form sends, and where: the desk on hq.base.win.
  const start = readFileSync(`${FRONT}start/index.html`, 'utf8');
  assert.match(start, /const API = "https:\/\/hq\.base\.win\/start\/api";/);
  assert.match(start, /name: v\("name"\), email: v\("email"\), email2: v\("email2"\), org_name: v\("org_name"\), kind: kind\(\),\n {6}country: \$\("country"\)\.value, city: v\("city"\), slug: v\("slug"\), tz: zone\(\), first_use: picked\(\),\n {6}plan: "free", agree: \$\("agree"\)\.checked, terms_version: desk\.terms_version, website: \$\("website"\)\.value,/);
  assert.match(start, /if \(desk\.mode !== "waitlist"\) put\("phone", v\("phone"\)\);\n {4}put\("region", canada\(\) \? \$\("province"\)\.value : v\("region"\)\);\n {4}if \(election\(\)\) \{ put\("office", v\("office"\)\); put\("level", \$\("level"\)\.value\); put\("election_date", \$\("election_date"\)\.value\); \}/);
  // Beside those: the email typed a second time, and this browser's own
  // earlier sign-up by its id and token. Nothing else about the person.
  assert.match(start, /if \(earlier\) body\.earlier = \{ id: earlier\.id, t: earlier\.t \};/);
  assert.match(su, /Stripe takes the payment\. We give it your email address and the web address you chose, and we never see your card\. From Stripe we keep the payment’s reference, when it was paid, and how risky Stripe rated it\./);
  // The waiting list: what the email is kept for, with no promise that an
  // email will come (nothing sends one, and the sign-up page says so). It
  // keeps no phone number: the form sends none for it (above), none is
  // saved with a place on it, and the clean-up blanks any saved before.
  const store = readFileSync(`${ROOT}server/ext/start/store.js`, 'utf8');
  const tables = readFileSync(`${ROOT}server/ext/start/sql.js`, 'utf8');
  assert.match(su, /or, if you join the waiting list, so that we can write to you about a place\. On the waiting list we keep no phone number\./);
  assert.doesNotMatch(su, /to tell you when/);
  assert.match(start, /We don't email the list automatically: check back here any time, or write to <a href="mailto:go@base\.win">go@base\.win<\/a> to ask when there's room\./);
  assert.match(store, /await insertSignup\(tx, \{ \.\.\.row, state: 'waitlist', phone: null \}, at\);/);
  assert.match(store, /set phone = null where phone is not null\n\s+and \(state = 'waitlist' or /);
  // The mark of the network address: a keyed hash of it, never the address;
  // only on a row whose payment page is open (every change that takes a row
  // out of 'checkout' blanks it, and the clean-up blanks any left on a page
  // that can no longer be open); there to count open pages.
  assert.match(su, /While your payment page is open we keep a scrambled mark of your network address, to limit how many can be open at once; it is removed after the page closes\. We never save the address itself\. Our server holds it in memory only, to count sign-up tries over the last day\. If the form asks you to confirm you are a person, Cloudflare runs that check and sees your network address\./);
  assert.match(store, /return createHmac\('sha256', key\)\.update\(lineOf\(ip\)\)\.digest\('hex'\);/);
  assert.match(store, /where state = 'checkout' and from_hash = \$1`, \[from\]\)\)\.rows\[0\]\.n\);\n\s+if \(open >= OPEN_PAGES_MAX\) return \{ took: 'too-many', preview \};/);
  const leaving = [...store.matchAll(/update start_signups set state = [^`]*?where id = \$1 and state = 'checkout'/g)].map((m) => m[0]);
  assert.equal(leaving.length, 4, 'paid or held, expired (twice) and cancelled');
  for (const change of leaving) assert.match(change, /from_hash = null/, change.slice(0, 60));
  assert.match(store, /set from_hash = null where from_hash is not null and \(state <> 'checkout' or created_at < \$1\)`, \[ago\(STUCK_MS\)\]/);
  const columns = [.../create table if not exists start_signups \(([\s\S]*?)\n\);/.exec(tables)[1].matchAll(/^\s+(\w+) /gm)].map((m) => m[1]);
  assert.ok(columns.includes('phone') && columns.length > 30, 'the sign-up’s columns');
  for (const c of [...columns, 'from_hash']) assert.doesNotMatch(c, /^(ip|addr|address|remote|client)/, `${c}: no column holds an address`);
  assert.deepEqual([...tables.matchAll(/alter table start_signups add column if not exists (\w+)/g)].map((m) => m[1]), ['from_hash', 'level', 'ward'],
    'and the columns added since: the mark, the level of election the form asks, and whether the seat is a ward');
  // The address itself: in the server's memory only (lib/guard.js
  // makeLimiter keeps its counts in a Map), as the key of its counts of
  // tries, and no count looks further back than a day.
  const routes = readFileSync(`${ROOT}server/ext/start/routes.js`, 'utf8');
  const guard = readFileSync(`${ROOT}server/lib/guard.js`, 'utf8');
  assert.match(routes, /const limit = \(windowMs, max\) => Object\.assign\(makeLimiter\(\{ windowMs, max, now, dropOldest: true \}\), \{ max \}\);/);
  assert.match(guard, /export const makeLimiter = \(\{[^}]*\}\) => \{\n\s+const hits = new Map\(\);/);
  assert.match(routes, /const MINUTE = 60_000;/);
  assert.match(routes, /const TRIES = \[limit\(10 \* MINUTE, 5\), limit\(24 \* 60 \* MINUTE, 20\)\];/);
  const windows = [...routes.matchAll(/\blimit\(((?:\d+ \* )*MINUTE), \d+\)/g)].map((m) => m[1].split(' * ').reduce((n, f) => n * (f === 'MINUTE' ? 1 : Number(f)), 1));
  assert.ok(windows.length >= 8 && Math.max(...windows) === 24 * 60, 'no count by address lasts longer than a day');
  assert.match(routes, /const key = lineOf\(ip\);/);
  assert.match(guard, /const arr = \(hits\.get\(key\) \|\| \[\]\)\.filter\(\(t\) => now - t < windowMs\);/);
  // The check that a person sent the form: Cloudflare's, loaded by the
  // sign-up page only when the desk gives its key, and asked by the desk
  // with the address. Named here, as "Who else sees it" says every service is.
  assert.match(start, /if \(key\) \{\n\s+\$\("turnstile"\)\.dataset\.sitekey = key;\n\s+const s = document\.createElement\("script"\);\n\s+s\.src = "https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js";/);
  const outside = readFileSync(`${ROOT}server/ext/start/outside.js`, 'utf8');
  assert.match(outside, /if \(ip && ip !== 'local'\) body\.set\('remoteip', ip\);/);
  assert.match(outside, /challenges\.cloudflare\.com\/turnstile\/v0\/siteverify/);
  assert.match(words, /Who else sees it Only the services named on this page, and only for the job each one does\./);
  // How long: what the sign-up desk's clean-up does, and nothing more.
  assert.match(su, /We remove your phone number 30 days after your workspace is live at its web address, or 30 days after a sign-up ends without a workspace\. A sign-up that is cancelled, or whose payment page expires, is deleted after 30 days, and a place on the waiting list after 180 days\. Any other sign-up’s record is kept\./);
  // The phone, in whatever state a sign-up comes to rest: 30 days after
  // live, or 30 days after it last changed; and for one handed out for
  // set-up again and again, 30 days after its payment
  // (server/test/start-desk.test.js has each state).
  assert.match(store, /\(case when state = 'live' then coalesce\(live_at, updated_at\)\n\s+when state = 'claiming' then coalesce\(paid_at, updated_at\) else updated_at end\) < \$1\)`,\n\s+\[ago\(30 \* DAY\)\]/);
  assert.match(store, /delete from start_signups where state = 'waitlist' and created_at < \$1`, \[ago\(180 \* DAY\)\]/);
  assert.match(store, /delete from start_signups where state in \('expired', 'cancelled'\) and updated_at < \$1`, \[ago\(30 \* DAY\)\]/);
  const keep = /<section id="keep"[\s\S]*?<\/section>/.exec(page)?.[0] ?? '';
  assert.match(keep, /<li>A sign-up at base\.win\/start: as <a href="#signup">Signing up for a workspace<\/a> says above\.<\/li>/);
  assert.match(words, /Some information we hold for ourselves: what happens on this website, the demo, our email list, sign-ups for a workspace, and messages you send us\./);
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

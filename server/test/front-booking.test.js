// The front page (apps/front/index.html, https://base.win) asks a visitor
// to do one of four things, in the same words everywhere: Start your
// campaign (the main button since Dec 4, 2026: front-v4.test.js), Book a
// call, Try the demo, or write to go@base.win.
//   · Every "Book a call" is the owner's booking page, on Google's
//     calendar, in a new tab that cannot reach back to the page.
//   · The address is a mail link and is shown as itself.
//   · Prices only where the owner put them (Dec 4, 2026): the answer to
//     "What does it cost?", its card under Why base.win and the plans strip,
//     with every plan and fee on /pricing/; no other price or price word.
//   · One h1, "Campaigns win here".
//   · Nothing is loaded from anywhere else; the only outside addresses are
//     the demo, the booking page, base.win itself, schema.org (the name of
//     the structured data's vocabulary, never fetched), Google's tag, which
//     the page's script adds, with Google's cookies off until a yes
//     (server/test/front-ads.test.js), and the email sign-up's form at
//     base.win's own CRM, hq.base.win (server/test/front-signup.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FRONT = fileURLToPath(new URL('../../apps/front/', import.meta.url));
const page = readFileSync(`${FRONT}index.html`, 'utf8');
const BOOKING = 'https://calendar.app.google/UmrChmWmgmzM3AAf9';

const links = (html) => [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
  attrs: m[1],
  href: m[1].match(/\bhref="([^"]*)"/)?.[1],
  target: m[1].match(/\btarget="([^"]*)"/)?.[1],
  rel: m[1].match(/\brel="([^"]*)"/)?.[1] ?? '',
  text: m[2].replace(/<span class="sr">[\s\S]*?<\/span>/g, '').replace(/<[^>]*>/g, '').replace(/&#?\w+;/g, '').trim(),
}));
// The words a visitor reads: no style, no script, no tags.
const words = (html) => html.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<script>[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, ' ').replace(/&#39;|&rsquo;/g, '\'').replace(/\s+/g, ' ');

test('every Book a call opens the booking page in a new tab that cannot reach back', () => {
  const book = links(page).filter((a) => /^book a call/i.test(a.text));
  assert.ok(book.length >= 4, `Book a call in the invitation, How you start, the questions and the footer (${book.length})`);
  for (const a of book) {
    assert.equal(a.href, BOOKING, a.attrs);
    assert.equal(a.target, '_blank', a.attrs);
    assert.ok(a.rel.split(/\s+/).includes('noopener'), a.attrs);
    assert.match(a.attrs, /\bdata-book\b/, 'the page’s script knows it was pressed');
  }
  const url = new URL(BOOKING);
  assert.equal(url.protocol, 'https:');
  assert.ok(['calendar.app.google', 'calendar.google.com'].includes(url.host), url.host);
  assert.equal(url.search, '', 'no tracking on the link');
  assert.doesNotMatch(page, /BOOKING_URL/, 'no placeholder left');
});

test('the booking page is named nowhere but on Book a call', () => {
  for (const a of links(page).filter((l) => l.href === BOOKING)) assert.match(a.text, /^Book a call$/, a.attrs);
});

test('go@base.win is a mail link wherever it is shown, and it is shown as itself', () => {
  const mail = links(page).filter((a) => /@/.test(a.text) || /^mailto:/.test(a.href ?? ''));
  assert.ok(mail.length >= 2, 'in the questions and the last block');
  for (const a of mail) {
    assert.equal(a.href, 'mailto:go@base.win', a.attrs);
    assert.equal(a.text, 'go@base.win', a.attrs);
  }
  const shown = [...words(page).matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)].map((m) => m[0]);
  assert.deepEqual([...new Set(shown)], ['go@base.win'], 'no other address');
});

test('prices only where the owner put them: the cost answer, its card under Why base.win and the plans strip', () => {
  const PRICE = 'Plans open in early 2027 and start at $0 a month. <a href="/pricing/">See all plans</a>, with setup, donation and usage fees in the <a href="/pricing/#fees">small print</a>.';
  const cost = /<details><summary>What does it cost\?<\/summary><p>([\s\S]*?)<\/p><\/details>/.exec(page)?.[1];
  assert.equal(cost, PRICE);
  // (The demo's caption is the owner's own words: features can be customized
  // "as part of your plan", which names no price.)
  const CAPTION = 'Features can be customized as part of your plan.';
  assert.equal(page.split(CAPTION).length, 2, 'the caption, once');
  // Its card under Why base.win: the same words as the answer, after the moment it answers.
  const card = /<li><details><summary>(?:(?!<\/li>)[\s\S])*?\$0<small aria-hidden="true">\/mo<\/small>[\s\S]*?<\/li>/.exec(page)?.[0] ?? '';
  assert.match(card, /<h3><span class="num">\$0<small aria-hidden="true">\/mo<\/small><span class="sr"> a month<\/span><\/span> to start, from early 2027<\/h3><\/summary><svg class="pic"[^]*?<\/svg><p>Every dollar you raise should go to the race, not to software\. ([^<]|<a [^>]*>[^<]*<\/a>)*<\/p><\/details><\/li>$/);
  assert.ok(card.includes(`<p>Every dollar you raise should go to the race, not to software. ${PRICE}</p>`));
  assert.equal(page.split(card).length, 2, 'the card, once');
  // The plans strip (front-v4.test.js has its words).
  const plans = /<section class="plain q2" aria-labelledby="plans-h">[\s\S]*?<\/section>/.exec(page)?.[0] ?? '';
  assert.ok(plans, 'the plans strip');
  // Everywhere else: no price, and nothing that says otherwise (hands-free
  // is how a volunteer walks, not a price); the links to
  // /pricing/ in the bar and the footer are named Pricing.
  const rest = page.replace(card, ' ').replace(PRICE, ' ').replace(CAPTION, ' ').replace(plans, ' ')
    .replace(/<a href="\/pricing\/">Pricing<\/a>/g, ' ');
  const text = words(rest);
  for (const [what, re] of [
    ['a currency and an amount', /[$€£¥]\s?\d|\d\s?(?:\$|€|£|CAD|USD|EUR|GBP)\b|\b(?:CAD|USD|EUR|GBP)\s?\d|\d\s?%/i],
    ['a price word', /\bpric(?:e|es|ing)\b|\bper (?:month|year|user|seat)\b|\/\s?(?:mo|month|yr|year)\b|(?<!hands-)\bfree\b|\bdiscount|\btrial\b|\bfees?\b|\bplans?\b/i],
    ['a starting price', /\bfrom \d|\bstarting at\b|\bstarts at\b/i],
    ['the old price', /0\.99|\$19\/mo|tell you on the call/i],
  ]) assert.doesNotMatch(text, re, `the page names ${what} outside the price`);
  assert.equal(page.split(PRICE).length, 3, 'said in full in the answer and its card');
});

test('one h1, and it reads Campaigns win here', () => {
  const h1 = [...page.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim());
  assert.deepEqual(h1, ['Campaigns win here']);
});

test('nothing is loaded from anywhere else; the only outside addresses are the demo, the booking page, base.win, Google’s ad tag and the sign-up’s form', () => {
  assert.doesNotMatch(page, /<script\b[^>]*\bsrc=/i, 'no outside script');
  assert.doesNotMatch(page, /<link\b[^>]*\brel="stylesheet"/i, 'no style sheet');
  assert.doesNotMatch(page, /<img\b|@import|url\(\s*['"]?(?:https?:)?\/\//i, 'no picture or font from elsewhere');
  assert.doesNotMatch(page, /<(?:video|audio|source|object|embed|track|picture)\b/i, 'no media or plug-in');
  assert.doesNotMatch(page, /\bsrcset=/i, 'no picture sets');
  // Anything the browser fetches by itself: a src, or a link's href (icon,
  // preconnect, preload...). Only the one demo frame points off the page.
  // (The canonical link names the page's own address; nothing fetches it.)
  const fetched = [
    ...[...page.matchAll(/<(\w+)\b[^>]*\bsrc="([^"]*)"/gi)].map((m) => `${m[1].toLowerCase()} ${m[2]}`),
    ...[...page.matchAll(/<link\b[^>]*\bhref="([^"]*)"/gi)].filter((m) => !/\brel="canonical"/.test(m[0])).map((m) => `link ${m[1]}`),
  ].filter((f) => /^\w+ (?:[a-z][\w+.-]*:|\/\/)/i.test(f) && !/^\w+ data:/i.test(f));
  assert.deepEqual(fetched, ['iframe https://demo.base.win/api/auth/demo'], 'only the demo frame is loaded from elsewhere');
  // Every address on the page, with or without its https:.
  const hosts = new Set([...page.matchAll(/(?:https?:)?\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)].map((m) => m[1].toLowerCase()));
  assert.deepEqual([...hosts].sort(), ['base.win', 'calendar.app.google', 'demo.base.win', 'hq.base.win', 'schema.org', 'www.googletagmanager.com'].filter((h) => hosts.has(h)).sort());
  for (const a of links(page).filter((l) => /^https?:/.test(l.href ?? '') && l.target === '_blank')) {
    assert.ok(a.rel.split(/\s+/).includes('noopener'), a.attrs);
  }
});

test('the page names no client and no count of users, and its one testimonial is the owner’s, unnamed', () => {
  assert.doesNotMatch(words(page), /imagine surrey|\btrusted by\b|\bcustomers?\b|\bclients? (?:say|love)|\d[\d,]*\+? (?:campaigns|teams|users|organizations|doors)/i);
  // The words and who said them are in server/test/front-more.test.js.
  assert.equal(page.match(/<blockquote\b/g)?.length, 1, 'one quote on the page');
});

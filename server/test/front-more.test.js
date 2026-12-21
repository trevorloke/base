// What the owner asked the front page (apps/front/index.html, https://base.win)
// to add, in his words:
//   · a testimonial from a campaign manager, said by a municipal campaign
//     manager: the owner's words exactly (since front-3's second round, "base.win helped us
//     to more than triple our support in just weeks"), and no other quote,
//     name, photo or number;
//   · at the very bottom, made and run in Vancouver, Canada, with a
//     Canadian maple leaf;
//   · five kinds of campaign it is for, nonprofits and advocacy campaigns
//     and universities and fundraising campaigns among them;
//   · more drawings, the background included, in the page's own style: all
//     of them drawn on the page (nothing fetched), kept from screen
//     readers, and still.
// And then, in a second round:
//   · the first kind of campaign is election candidates and political
//     parties, and a sixth is businesses and sales teams; six cards sit
//     3+3, 2+2+2 or one by one;
//   · "Website", not "Your website", on the tape and on its tile; the tile
//     shows the campaign's site on its own domain, built on base.win, and
//     no <campaign>.base.win address;
//   · email, texts, social and training on the tape too;
//   · at least six checkmarks under the tape, each a short true line;
//   · three more questions, in the owner's words (the price is in
//     front-booking.test.js);
//   · the very bottom reads "Made and run from Vancouver, Canada".
// After review: no "your website" anywhere (the hero line says "a
// website"), the big <campaign>.base.win address is labelled Team sign-in,
// the tile's address and badge are drawn large enough to read, and the
// checkmarks are named At a glance (some are promises, not checkable facts).
// The website's fourth round (Dec 4, 2026): "Who it's for" leads with the
// three groups base.win serves first, each linked to its own page, and
// businesses and sales teams are gone; the checkmarks say only what is true
// today (front-v4.test.js has the rest of that round).
// In a browser (e2e-front.mjs): no sideways scroll at any width, the new
// words readable in light and dark, and nothing moving with reduced motion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FRONT = fileURLToPath(new URL('../../apps/front/', import.meta.url));
const page = readFileSync(`${FRONT}index.html`, 'utf8');
const text = (html) => html.replace(/<svg\b[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, ' ').replace(/&#39;|&rsquo;/g, '\'').replace(/\s+/g, ' ').trim();
const body = page.slice(page.indexOf('<body>'));

test('the campaign manager’s words, exactly, said by a municipal campaign manager', () => {
  const figures = [...page.matchAll(/<figure\b[^>]*>([\s\S]*?)<\/figure>/g)].map((m) => m[1]);
  assert.equal(figures.length, 1, 'one testimonial');
  const quote = /<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/.exec(figures[0])?.[1];
  assert.equal(text(quote ?? ''), 'base.win helped us to more than triple our support in just weeks');
  assert.equal(text(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/.exec(figures[0])?.[1] ?? ''), 'Municipal campaign manager');
  assert.equal(page.match(/<blockquote\b/g).length, 1, 'no other quote');
  assert.equal(page.match(/triple/g).length, 1, 'said once');
});

test('the testimonial has no name, photo or number beside it', () => {
  const section = /<section\b[^>]*class="[^"]*\bsay\b[^"]*"[^>]*>([\s\S]*?)<\/section>/.exec(page)?.[0] ?? '';
  assert.ok(section, 'the testimonial’s block');
  assert.equal(text(section), 'base.win helped us to more than triple our support in just weeks Municipal campaign manager');
  assert.doesNotMatch(section, /<img\b|<picture\b/i);
  assert.doesNotMatch(text(section), /\d/, 'no number');
  // Its block is named for screen readers, and its drawings are kept from them.
  assert.match(section, /^<section\b[^>]*aria-label="[^"]+"/);
  // (Those behind the block are in its hidden .deco, tested below.)
  for (const svg of section.replace(/<div class="deco" aria-hidden="true">[\s\S]*?<\/div>/, '').match(/<svg\b[^>]*>/g)) assert.match(svg, /aria-hidden="true"/, svg);
});

test('the very bottom of the page: made and run from Vancouver, Canada, with a red maple leaf kept from screen readers', () => {
  const footer = /<footer\b[^>]*>([\s\S]*?)<\/footer>/.exec(page)?.[1] ?? '';
  const made = /<span class="made">([\s\S]*?)<\/span>\s*<\/div>\s*$/.exec(footer)?.[1];
  assert.ok(made, 'the last line of the footer');
  assert.equal(text(made), 'Made and run from Vancouver, Canada');
  const leaf = /<svg\b([^>]*)>([\s\S]*?)<\/svg>/.exec(made);
  assert.ok(leaf, 'a drawn leaf');
  assert.match(leaf[1], /class="leaf"/);
  assert.match(leaf[1], /aria-hidden="true"/);
  assert.match(leaf[2], /fill="#d80621"/i, 'Canadian red');
  // On a white disc, so it reads on the ink footer in light and dark.
  assert.match(page, /\.leaf\{[^}]*background:#fff/);
  assert.ok(page.lastIndexOf('Vancouver') > page.lastIndexOf('Already a client'), 'after the other lines');
});

test('who it is for: the three groups served first, each linked to its page, with one plain line and a drawing', () => {
  const section = /<section\b[^>]*id="who"[^>]*>([\s\S]*?)<\/section>/.exec(page)?.[1] ?? '';
  const cards = [...section.matchAll(/<li class="who">([\s\S]*?)<\/li>/g)].map((m) => m[1]);
  const heads = cards.map((c) => /<h3><a href="([^"]+)">([^<]*)<\/a><\/h3>/.exec(c)?.slice(1));
  assert.deepEqual(heads, [
    ['/for/local-candidates/', 'Local candidates and slates'],
    ['/for/nomination-races/', 'Nomination and leadership races'],
    ['/for/organizations/', 'Organizations'],
  ]);
  // Each line says only what base.win does today; a new claim is a change made on purpose here.
  assert.deepEqual(cards.map((c) => text(/<p>([\s\S]*?)<\/p>/.exec(c)?.[1] ?? '')), [
    'Your list, doors, calls, volunteers and donations in one place, from the first week to election day.',
    'Sign up members and knock on doors against a deadline.',
    'Unions, residents\' associations, advocacy groups and nonprofits: keep your people organized all year, not only at election time.',
  ]);
  for (const c of cards) assert.match(c, /^<svg class="ico"[^>]*aria-hidden="true"/, 'a drawing first, kept from screen readers');
  // Businesses and sales teams are not a 2027 market (the owner, Dec 4, 2026).
  assert.doesNotMatch(section, /Businesses|sales teams|\bCRM\b|pipeline/i);
  assert.doesNotMatch(section, /First-time candidates/);
});

test('the cards sit three by three on a wide screen, two by two in the middle, one by one on a phone', () => {
  assert.match(page, /@media \(min-width:1040px\)\{\.cards\{grid-template-columns:repeat\(3,1fr\)\}\}/);
  assert.match(page, /@media \(min-width:640px\)\{\.cards\{grid-template-columns:repeat\(2,1fr\)\}\}/);
  assert.doesNotMatch(page, /\.who[^{]*\{[^}]*grid-column/, 'no card spans more than its own column');
  // But three cards in two columns leave the third alone: it takes the row.
  assert.match(page, /@media \(min-width:640px\) and \(max-width:1039px\)\{\.cards>:last-child:nth-child\(odd\)\{grid-column:1\/-1\}\}/);
});

test('Website, not Your website: on the tape and on its tile', () => {
  const tape = /<div class="tape"[^>]*>([\s\S]*?)<\/div><\/div>/.exec(page)?.[1] ?? '';
  const tile = /<li class="tile t6">([\s\S]*?)<\/li>/.exec(page)?.[1] ?? '';
  assert.equal(text(/<h3>([\s\S]*?)<\/h3>/.exec(tile)?.[1].replace(/<span class="sr">[\s\S]*?<\/span>|<span class="go"[^>]*>[\s\S]*?<\/span>/g, '') ?? ''), 'Website');
  assert.match(tape, /<i><\/i>Website<i><\/i>/);
  assert.doesNotMatch(tape + tile, /your website/i);
  assert.doesNotMatch(text(body.replace(/<script>[\s\S]*?<\/script>/g, '')), /Your website/, 'no label says Your website');
});

test('the website tile: the campaign’s own domain, with a lock, a page inside and a Built on base.win badge', () => {
  const tile = /<li class="tile t6">([\s\S]*?)<\/li>/.exec(page)?.[1] ?? '';
  const art = /<svg class="art"[\s\S]*?<\/svg>/.exec(tile)?.[0] ?? '';
  const labels = [...art.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
  assert.deepEqual(labels, ['yourcampaign.org', 'Built on base.win']);
  assert.doesNotMatch(tile, /[\w-]+\.base\.win/, 'no <campaign>.base.win address on the tile');
  assert.match(art, /<rect x="\d+" y="\d+" width="14" height="10"[^>]*\/><text\b[^>]*>yourcampaign\.org/, 'a lock beside the address');
  assert.match(tile, /<p>[^<]*your own domain[^<]*<\/p>/);
});

test('the tape: the old words and email, texts, social and training, and it is still with reduced motion', () => {
  const tape = /<div class="tape"[^>]*>([\s\S]*?)<\/div><\/div>/.exec(page)?.[1] ?? '';
  const words = new Set(tape.replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean));
  for (const w of ['People', 'Doors', 'Calls', 'Shifts', 'Donations', 'Events', 'Website', 'Email', 'Texts', 'Social', 'Training']) assert.ok(words.has(w), w);
  assert.match(page, /<div class="tape" aria-hidden="true">/);
  // It moves only inside the no-preference block, and reduce stops every animation.
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)[1];
  const free = /@media \(prefers-reduced-motion:no-preference\)\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
  assert.match(free, /\.tape p\{animation:slide/);
  assert.equal(css.match(/\.tape p\{animation/g).length, 1, 'nowhere else');
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{[^@]*\*,\*::before,\*::after\{animation:none!important/);
  // Twice the speed (Dec 4, 2026): six copies of the words, so the band is
  // twice as long and the same -42% of it is twice the distance over the same
  // scroll. (The owner's -84% with six copies would be four times the speed,
  // and leaves a gap at the right on a 2560 px screen: e2e-front.mjs checks.)
  assert.match(css, /@keyframes slide\{to\{transform:translateX\(-42%\)\}\}/);
  const copies = tape.split('People<i></i>').length - 1;
  assert.equal(copies, 6, `${copies} copies of the words`);
  const one = /<p>([\s\S]*?)<\/p>/.exec(tape)[1];
  assert.equal(one, one.slice(0, one.length / 6).repeat(6), 'six copies, each the same');
});

test('under the tape: at least six checkmarks, each a short line the page backs up', () => {
  const chips = [...(/<ul class="chips">([\s\S]*?)<\/ul>/.exec(page)?.[1] ?? '').matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1]);
  assert.ok(chips.length >= 6, `${chips.length} checkmarks`);
  for (const c of chips) {
    assert.match(c, /^<svg viewBox="0 0 30 30" aria-hidden="true"[^>]*><circle[^>]*\/><path d="M9 15\.5l4 4 8-9" fill="none"\/><\/svg>/, 'a checkmark first');
    // Short: the owner's own line for setup (Dec 4, 2026) is the longest.
    assert.ok(text(c).split(' ').length <= 16, text(c));
  }
  // Doors saved if signal drops: e2e-offline.mjs proves it (front-v4.test.js);
  // donations to the campaign's own account wait for online giving.
  assert.deepEqual(chips.map(text), [
    'Runs in a browser, on a computer or a phone',
    'Doors you log are saved if signal drops',
    "Each campaign's data in its own private database",
    'Donations go to your own payment processor account, from early 2027',
    'A website on your own domain',
    'Up and running within hours, not weeks',
    'Set up in an afternoon, or let us do it for you with a launch package',
    'Built by campaigners for campaigners',
  ]);
});

test('the owner’s questions, in his words: getting started after the price, customizing and worldwide last', () => {
  const qs = [...page.matchAll(/<details><summary>([^<]*)<\/summary><p>([\s\S]*?)<\/p><\/details>/g)].map((m) => [m[1], text(m[2])]);
  const at = qs.findIndex(([q]) => q === 'What does it cost?');
  assert.deepEqual(qs.slice(at + 1, at + 2), [
    ['How long does it take to get started?', 'Set up in an afternoon, or let us do it for you with a launch package.'],
  ]);
  const tail = qs.slice(-2);
  assert.deepEqual(tail, [
    ['Do you offer customized solutions?', 'Yes! We can work with you to customize, including white-label versions of our software.'],
    ['Do you work worldwide?', 'Yes! We\'re based in Vancouver, Canada, and we work with clients all over the world.'],
  ]);
});

test('the drawings behind the blocks are drawn on the page, kept from screen readers, and never move', () => {
  const decos = [...body.matchAll(/<div class="deco"([^>]*)>([\s\S]*?)<\/div>/g)];
  assert.ok(decos.length >= 6, `${decos.length} blocks with drawings behind them`);
  for (const [, attrs, inner] of decos) {
    assert.match(attrs, /aria-hidden="true"/);
    assert.doesNotMatch(inner, /<a\b|<button\b|tabindex|<img\b|https?:|\burl\(/i);
  }
  // Every <use> points at a drawing on this page.
  const ids = new Set([...page.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]));
  for (const [, ref] of page.matchAll(/<use href="([^"]*)"/g)) assert.ok(ref.startsWith('#') && ids.has(ref.slice(1)), ref);
  // Nothing in them animates. Every rule that sets an animation or a
  // transition (other than none) must aim at none of the drawings, nor at
  // a block they sit in: its last part names no tag or class that a drawing,
  // or an element holding one, carries. (e2e-front.mjs also watches them
  // with reduced motion as the page scrolls.)
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)[1].replace(/\/\*[\s\S]*?\*\//g, '');
  const drawn = new Set(['*', 'i', 'svg', 'use', 'path', 'circle', 'rect', 'g', 'span', 'div', 'section', 'footer', 'figure', 'main', 'body', 'html', '.deco']);
  const classes = (tag) => (/class="([^"]+)"/.exec(tag)?.[1] ?? '').split(/\s+/).filter(Boolean).map((c) => `.${c}`);
  for (const [tag] of body.matchAll(/<(?:svg|i)\b[^>]*>/g)) for (const c of classes(tag)) drawn.add(c);
  for (const m of body.matchAll(/<div class="deco"/g)) {
    const holder = body.slice(0, m.index).match(/<(?:section|footer)\b[^>]*>/g).pop();
    for (const c of classes(holder)) drawn.add(c);
  }
  for (const [, sel, decl] of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    if (!/(animation|transition)(-name)?\s*:\s*(?!none)/.test(decl)) continue;
    for (const one of sel.split(',')) {
      const last = one.trim().split(/\s*[ >+~]\s*/).pop().replace(/:not\([^)]*\)|::?[\w-]+/g, '').replace(/\[[^\]]*\]/g, '');
      for (const part of last.match(/^[\w*-]+|\.[\w-]+/g) ?? ['*']) assert.ok(!drawn.has(part), `${one.trim()} {${decl.trim()}} could move a drawing (${part})`);
    }
  }
  // Clipped to their block, so never wider than the screen.
  assert.match(css, /\.deco\{position:absolute;inset:0;overflow:hidden;/);
});

test('no tag says the same attribute twice', () => {
  for (const [tag] of page.matchAll(/<[a-zA-Z][^>]*>/g)) {
    const names = [...tag.slice(1).replace(/"[^"]*"|'[^']*'/g, '""').matchAll(/\s([\w:-]+)(?==|\s|\/?>)/g)].map((m) => m[1].toLowerCase());
    assert.equal(new Set(names).size, names.length, tag);
  }
});

test('the raised sign in the crowd has a board on its stick', () => {
  const crowd = /<svg class="crowd"[\s\S]*?<\/svg>/.exec(page)[0];
  const stick = /<path d="M(\d+) (\d+)l(-?\d+)-(\d+)" stroke="#ffe680"/.exec(crowd);
  assert.ok(stick, 'the stick');
  const [x, y] = [Number(stick[1]) + Number(stick[3]), Number(stick[2]) - Number(stick[4])];
  const boards = [...crowd.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/g)].map((m) => m.slice(1).map(Number));
  assert.ok(boards.some(([bx, by, w, h]) => w >= 30 && h >= 18 && x >= bx && x <= bx + w && y >= by && y <= by + h + 2), 'a board at the top of the stick');
});

test('no "your website" anywhere on the page, the hero line included', () => {
  assert.doesNotMatch(text(body.replace(/<script>[\s\S]*?<\/script>/g, '')), /your website/i);
  assert.match(page, /<p>The operating system for your campaign: your people, map, field, money, and message in one walled workspace\.<\/p>/);
});

test('the big <campaign>.base.win address says it is where the team signs in, not the website', () => {
  const url = /<p class="url">([\s\S]*?)<\/p>/.exec(page)?.[1] ?? '';
  assert.match(text(url), /^Team sign-in yourcampaign \.base\.win$/);
});

test('the website tile drawing: its address and badge are drawn large enough to read', () => {
  const art = /<li class="tile t6">[\s\S]*?(<svg class="art"[\s\S]*?<\/svg>)/.exec(page)?.[1] ?? '';
  const sizes = [...art.matchAll(/<text\b[^>]*font-size:(\d+(?:\.\d+)?)px[^>]*>/g)].map((m) => Number(m[1]));
  assert.equal(sizes.length, 2);
  for (const z of sizes) assert.ok(z >= 13, `${z} units`);
});

test('the checkmarks are named for what they are: some are promises, not facts a visitor can check', () => {
  assert.match(page, /<section class="plain proof" aria-label="At a glance">/);
  assert.doesNotMatch(page, /Facts you can check/);
});

// Raised from 52 KB to 62 KB (a 10 KB raise) for the Why base.win block, the
// four new tiles and the longer questions (front-3); then from 62 KB to 78 KB
// (a 16 KB raise) for Why base.win's nine drawn cards and its large drawing
// (front-3, second round); then to 84 KB when main's cookie choice and Google
// Ads consent script (#48) joined it. Google's own tag is not counted here, since
// the page's script fetches it. The Events tile and its drawing (b15) fit under
// the same 84 KB: the page is about 83 KB. Raised to 88 KB (a 4 KB raise) when
// Why base.win's cards were folded to save room (Dec 3, 2026): the page was
// then 4 bytes under 84 KB, and folding nine cards adds under 1 KB. The
// Calendar, Drive and other integrations tile and its drawing (Dec 3, 2026)
// fit under the same 88 KB: the page was about 87 KB. Raised to 100 KB (a
// 12 KB raise) for the "Ask a question" chat, its panel, styles and script
// (Dec 4, 2026): the chat adds about 9.4 KB, and the page with the
// integrations tile was then about 96.1 KB (98,437 bytes). The chat's
// answers come from demo.base.win, not the page.
// Raised to 104 KB (a 4 KB raise) for the email sign-up card and its script
// (hq, Dec 4, 2026): the card, its wording, its timing, the cookie choice
// and the chat’s button stepping aside for it come to about 7.2 KB, and the
// page was then about 103.3 KB (105,825 bytes).
// Raised to 112 KB (an 8 KB raise) for the website's fourth round (Dec 4,
// 2026): the icons, share image and structured data in the head (about
// 2.4 KB), the links to every page in the bar and footer, a More link on each
// tile, the plans strip and the demo's manager/volunteer toggle; the page was
// then about 110.0 KB (112,596 bytes).
// Raised to 120 KB (an 8 KB raise) for Where base.win is going (Dec 21,
// 2026): the 2027 product vision, its city drawing, six cards and their
// styles come to about 6.1 KB, and the page was then about 117.8 KB.
test('the page stays light: the whole of it under 120 KB', () => {
  assert.ok(Buffer.byteLength(page) < 120 * 1024, `${Buffer.byteLength(page)} bytes`);
});

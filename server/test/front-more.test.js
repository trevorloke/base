// What the owner asked the front page (apps/front/index.html, https://base.win)
// to add, in his words:
//   · a testimonial from a campaign manager, "base.win helped us to triple
//     our support in weeks", said by a municipal campaign manager: those
//     words exactly, and no other quote, name, photo or number;
//   · at the very bottom, made and run in Vancouver, Canada, with a
//     Canadian maple leaf;
//   · five kinds of campaign it is for, nonprofits and advocacy campaigns
//     and universities and fundraising campaigns among them;
//   · more drawings, the background included, in the page's own style: all
//     of them drawn on the page (nothing fetched), kept from screen
//     readers, and still.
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
  assert.equal(text(quote ?? ''), 'base.win helped us to triple our support in weeks');
  assert.equal(text(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/.exec(figures[0])?.[1] ?? ''), 'Municipal campaign manager');
  assert.equal(page.match(/<blockquote\b/g).length, 1, 'no other quote');
  assert.equal(page.match(/triple/g).length, 1, 'said once');
});

test('the testimonial has no name, photo or number beside it', () => {
  const section = /<section\b[^>]*class="[^"]*\bsay\b[^"]*"[^>]*>([\s\S]*?)<\/section>/.exec(page)?.[0] ?? '';
  assert.ok(section, 'the testimonial’s block');
  assert.equal(text(section), 'base.win helped us to triple our support in weeks Municipal campaign manager');
  assert.doesNotMatch(section, /<img\b|<picture\b/i);
  assert.doesNotMatch(text(section), /\d/, 'no number');
  // Its block is named for screen readers, and its drawings are kept from them.
  assert.match(section, /^<section\b[^>]*aria-label="[^"]+"/);
  // (Those behind the block are in its hidden .deco, tested below.)
  for (const svg of section.replace(/<div class="deco" aria-hidden="true">[\s\S]*?<\/div>/, '').match(/<svg\b[^>]*>/g)) assert.match(svg, /aria-hidden="true"/, svg);
});

test('the very bottom of the page: made and run in Vancouver, Canada, with a red maple leaf kept from screen readers', () => {
  const footer = /<footer\b[^>]*>([\s\S]*?)<\/footer>/.exec(page)?.[1] ?? '';
  const made = /<span class="made">([\s\S]*?)<\/span>\s*<\/div>\s*$/.exec(footer)?.[1];
  assert.ok(made, 'the last line of the footer');
  assert.equal(text(made), 'Made and run in Vancouver, Canada');
  const leaf = /<svg\b([^>]*)>([\s\S]*?)<\/svg>/.exec(made);
  assert.ok(leaf, 'a drawn leaf');
  assert.match(leaf[1], /class="leaf"/);
  assert.match(leaf[1], /aria-hidden="true"/);
  assert.match(leaf[2], /fill="#d80621"/i, 'Canadian red');
  // On a white disc, so it reads on the ink footer in light and dark.
  assert.match(page, /\.leaf\{[^}]*background:#fff/);
  assert.ok(page.lastIndexOf('Vancouver') > page.lastIndexOf('Already a client'), 'after the other lines');
});

test('who it is for: five kinds of campaign, each with one plain line and a drawing', () => {
  const section = /<section\b[^>]*id="who"[^>]*>([\s\S]*?)<\/section>/.exec(page)?.[1] ?? '';
  const cards = [...section.matchAll(/<li class="who">([\s\S]*?)<\/li>/g)].map((m) => m[1]);
  const heads = cards.map((c) => text(/<h3>([\s\S]*?)<\/h3>/.exec(c)?.[1] ?? ''));
  assert.deepEqual(heads, [
    'First-time candidates and small teams',
    'Nomination and leadership races',
    'Unions and residents\' associations',
    'Nonprofits and advocacy campaigns',
    'Universities and fundraising campaigns',
  ]);
  // Each line says only what base.win does today; a new claim is a change made on purpose here.
  assert.deepEqual(cards.map((c) => text(/<p>([\s\S]*?)<\/p>/.exec(c)?.[1] ?? '')), [
    'One place to work from, from the first week to election day.',
    'Sign up members and knock on doors against a deadline.',
    'Keep your people organized all year, not only at election time.',
    'Sign up supporters, fill your volunteer shifts and phone or text your list.',
    'Take donations through your own Stripe account and fill your events with volunteers.',
  ]);
  for (const c of cards) assert.match(c, /^<svg class="ico"[^>]*aria-hidden="true"/, 'a drawing first, kept from screen readers');
  // Only what base.win does: the money goes through the campaign's own Stripe.
  assert.match(cards[4], /your own Stripe account/);
  assert.doesNotMatch(section, /advocacy groups/, 'advocacy is its own card now');
});

test('five cards sit three then two on a wide screen, two by two on a middle one', () => {
  assert.match(page, /@media \(min-width:1040px\)\{\.cards\{grid-template-columns:repeat\(6,1fr\)\}\.who,\.who:last-child\{grid-column:span 2\}\.who:nth-child\(n\+4\)\{grid-column:span 3\}\}/);
  assert.match(page, /@media \(min-width:640px\)\{\.cards\{grid-template-columns:repeat\(2,1fr\)\}\.who:last-child\{grid-column:1\/-1\}\}/);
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

test('the page stays light: the whole of it under 52 KB', () => {
  assert.ok(Buffer.byteLength(page) < 52 * 1024, `${Buffer.byteLength(page)} bytes`);
});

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
  for (const c of cards) {
    const line = text(/<p>([\s\S]*?)<\/p>/.exec(c)?.[1] ?? '');
    assert.ok(line.length > 20 && line.length < 100 && line.endsWith('.'), line);
    assert.match(c, /^<svg class="ico"[^>]*aria-hidden="true"/, 'a drawing first, kept from screen readers');
  }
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
  // Nothing in them animates: no animation or transition is named for them.
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)[1];
  for (const rule of css.match(/[^{}]*\{[^{}]*\}/g).filter((r) => /\.deco|\.ico|\.crowd|\.qm|\.leaf|\.quote/.test(r.split('{')[0]))) {
    assert.doesNotMatch(rule, /animation|transition/, rule.trim());
  }
  // Clipped to their block, so never wider than the screen.
  assert.match(css, /\.deco\{position:absolute;inset:0;overflow:hidden;/);
});

test('the page stays light: the whole of it under 52 KB', () => {
  assert.ok(Buffer.byteLength(page) < 52 * 1024, `${Buffer.byteLength(page)} bytes`);
});

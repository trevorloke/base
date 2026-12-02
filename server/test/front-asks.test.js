// The owner's third round of words for the front page (apps/front/index.html,
// https://base.win), each ask checked on the page as written:
//   · the hero line: a hub for people, donations, signs, media, training
//     and everything else an organization needs;
//   · a Why base.win block: what sets base.win apart, each line true of the
//     product today, compared only with juggling several tools, and no
//     other company named;
//   · the demo's caption in the owner's words;
//   · "within hours, not weeks", never "48 hours";
//   · no payment company named: the campaign's own payment processor account;
//   · four more tiles under What you can do: Training, Media relations,
//     Email and newsletters, Signs, each with a drawing;
//   · security wording, not "never pooled"; the block named Private and
//     secure by design;
//   · How you start: Book a call is the booking link, and the third step is
//     Launch, with go@base.win as a mail link;
//   · more questions, and not "Who is behind base.win?";
//   · the pledge in the footer.
// In a browser (e2e-front.mjs): the new blocks at every width, light and
// dark, with no sideways scroll and AA contrast.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FRONT = fileURLToPath(new URL('../../apps/front/', import.meta.url));
const page = readFileSync(`${FRONT}index.html`, 'utf8');
const body = page.slice(page.indexOf('<body>'));
const text = (html) => html.replace(/<script>[\s\S]*?<\/script>/g, '').replace(/<svg\b[\s\S]*?<\/svg>/g, '').replace(/<span class="sr">[\s\S]*?<\/span>/g, '').replace(/<[^>]*>/g, ' ').replace(/&#39;|&rsquo;/g, '\'').replace(/&#?\w+;/g, ' ').replace(/\s+/g, ' ').trim();
const section = (id) => new RegExp(`<section\\b[^>]*id="${id}"[^>]*>([\\s\\S]*?)</section>`).exec(page)?.[1] ?? '';
const BOOKING = 'https://calendar.app.google/UmrChmWmgmzM3AAf9';

test('the hero line is the owner’s: a hub for people, donations, signs, media, training and the rest', () => {
  const line = /<div class="pitch">\s*<p>([^<]*)<\/p>/.exec(page)?.[1];
  assert.equal(line, 'Your hub for managing people, donations, signs, media, training and everything else your organization needs.');
  assert.doesNotMatch(page, /People, doors, calls, shifts, donations and a website, in one place/);
});

test('the demo’s caption is the owner’s words', () => {
  const under = /<p class="under"[^>]*>([^<]*)<\/p>/.exec(page)?.[1];
  assert.equal(under, 'Sample data is not real. The demo shows how the app works. Features can be customized as part of your plan.');
  assert.doesNotMatch(page, /The street map is real|everything in the sample is made up/i);
});

test('within hours, not weeks: no "48 hours" anywhere, and the promise where it was', () => {
  assert.doesNotMatch(page, /48\s*hours|\b48h\b/i);
  assert.match(text(page), /Up and running within hours, not weeks/);
  assert.match(page, /<summary>How long does it take to get started\?<\/summary><p>Up and running within hours, not weeks,/);
});

test('no payment company named anywhere: the campaign’s own payment processor account', () => {
  assert.doesNotMatch(page, /stripe/i);
  assert.match(text(page), /Donations go to your own payment processor account/);
});

test('security wording, not "pooled"; the block is Private and secure by design', () => {
  assert.doesNotMatch(page, /pooled|walled/i);
  assert.doesNotMatch(text(body), /military|bank-grade|certified|guarantee|unhackable|100%/i, 'no claim the product cannot back');
  assert.doesNotMatch(page, /Your list stays yours/);
  const data = section('data');
  assert.match(data, /<h2 id="data-h">Private and secure by design<\/h2>/);
  const words = text(data);
  for (const said of ['its own private database', 'never shared with another', 'proprietary information', 'Two-step sign-in', 'permissions by role', 'tamper-evident history']) assert.ok(words.includes(said), said);
  assert.match(text(page), /Secure, private data, with modern security protections/);
  assert.match(page, /<li class="opt"><a href="#data">Security<\/a><\/li>/);
});

test('What you can do: ten tiles, the four new ones each with a line and a drawing, laid out evenly', () => {
  const can = section('can');
  const tiles = [...can.matchAll(/<li class="tile (t\d+)">([\s\S]*?)<\/li>/g)].map((m) => ({ t: m[1], h: text(/<h3>([\s\S]*?)<\/h3>/.exec(m[2])?.[1] ?? '').replace(/\s*$/, ''), p: text(/<p>([\s\S]*?)<\/p>/.exec(m[2])?.[1] ?? ''), art: /<svg class="art"[^>]*aria-hidden="true"/.test(m[2]) }));
  assert.deepEqual(tiles.map((x) => x.t), ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10']);
  assert.deepEqual(tiles.slice(6).map((x) => x.h), ['Training', 'Media relations', 'Email and newsletters', 'Signs']);
  // Each line only what base.win does today (server/ext/learn, media,
  // letters, abtests; the signs table and sign.place).
  assert.deepEqual(tiles.slice(6).map((x) => x.p), [
    'Build courses for volunteers, staff or the public from videos, documents and links, and see who has done each module.',
    'Keep your press list, send press releases to reporters and help volunteers write letters to the editor.',
    'Write a newsletter, test two subject lines and see who opened and clicked.',
    'Take sign requests at the door and track each sign from requested to installed.',
  ]);
  assert.ok(tiles.every((x) => x.art), 'a drawing on every tile, kept from screen readers');
  // On a wide screen, six columns: each row adds up to six (4+2, 2+4, 3+3, 2+4, 4+2).
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)[1];
  const span = {};
  for (const [, sel, n] of css.matchAll(/([.\w,]+)\{grid-column:span (\d)\}/g)) for (const c of sel.split(',')) span[c.slice(1)] = Number(n);
  const rows = [];
  let row = 0;
  for (const { t } of tiles) { row += span[t]; if (row === 6) { rows.push(6); row = 0; } }
  assert.equal(row, 0, `the last row is full (${JSON.stringify(span)})`);
  assert.equal(rows.length, 5);
  // Two columns in the middle: ten tiles, five even rows.
  assert.equal(tiles.length % 2, 0);
});

test('Why base.win: six true differentiators, compared with no named company', () => {
  const why = section('why');
  assert.match(why, /<h2 id="why-h">Why base\.win<\/h2>/);
  const cards = [...why.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1]);
  assert.equal(cards.length, 6);
  assert.deepEqual(cards.map((c) => text(/<h3>([\s\S]*?)<\/h3>/.exec(c)?.[1] ?? '')), [
    'Everything in one place',
    'Your own private database',
    'Works with no signal',
    'A history you can trust',
    'Consent built in',
    'Live in hours, not weeks',
  ]);
  for (const c of cards) assert.match(c, /^<svg class="ico"[^>]*aria-hidden="true"/);
  // Compared only with juggling several tools; no competitor and no number.
  assert.doesNotMatch(text(why), /\d/);
  assert.doesNotMatch(text(why), /nationbuilder|ecanvasser|action ?network|action ?builder|\bvan\b|ngp|minivan|qomon|nation ?builder|callhub|mailchimp|better than|unlike /i);
  assert.match(page, /@media \(min-width:1040px\)\{\.why\{grid-template-columns:repeat\(3,1fr\)\}\}/);
  assert.match(page, /@media \(min-width:640px\)\{\.why\{grid-template-columns:repeat\(2,1fr\)\}\}/);
  // It sits after What you can do.
  assert.ok(page.indexOf('id="why"') > page.indexOf('id="can"') && page.indexOf('id="why"') < page.indexOf('id="data"'));
});

test('no competitor is named anywhere on the page', () => {
  assert.doesNotMatch(text(body), /nationbuilder|nation builder|ecanvasser|action ?network|action ?builder|\bNGP\b|\bVAN\b|minivan|qomon|giverlever|salesforce|hubspot|callhub|call hub|mailchimp/i);
});

test('How you start: Book a call is the booking link; the third step is Launch, with a mail link to go@base.win', () => {
  const steps = [...section('start').matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1]);
  assert.equal(steps.length, 3);
  assert.match(steps[1], /<h3>Book a call<\/h3>/);
  const book = /<a\b([^>]*)>([\s\S]*?)<\/a>/.exec(steps[1]);
  assert.ok(book, 'a link in the step');
  assert.match(book[1], new RegExp(`href="${BOOKING}"`));
  assert.match(book[1], /target="_blank"/);
  assert.match(book[1], /rel="noopener noreferrer"/);
  assert.match(book[1], /\bdata-book\b/);
  assert.match(steps[2], /^<h3>Launch<\/h3>/);
  assert.match(text(steps[2]), /Email us and we'll get you launched within hours\./);
  assert.match(steps[2], /<a href="mailto:go@base\.win"[^>]*>go@base\.win<\/a>/);
  assert.doesNotMatch(page, /Get your own address/);
});

test('questions: between eight and eleven, the owner’s kept, “Who is behind base.win?” gone', () => {
  const qs = [...page.matchAll(/<details><summary>([^<]*)<\/summary><p>([\s\S]*?)<\/p><\/details>/g)].map((m) => [m[1], text(m[2])]);
  assert.ok(qs.length >= 8 && qs.length <= 11, `${qs.length} questions`);
  const asked = qs.map(([q]) => q);
  assert.ok(!asked.some((q) => /who is behind/i.test(q)));
  assert.doesNotMatch(page, /Who is behind base\.win/);
  for (const q of ['What does it cost?', 'How long does it take to get started?', 'Do you offer customized solutions?', 'Do you work worldwide?', 'Is my data safe and private?', 'Can I bring my existing list, and take it with me?', 'Does it work on phones, and without signal?', 'Can volunteers use it without training?', 'Can I connect the tools I already use?', 'How does it handle consent and unsubscribes?']) {
    assert.ok(asked.includes(q), q);
  }
  // Consent: it records and honours; it does not claim to make anyone compliant.
  assert.doesNotMatch(text(body), /\bcomplian(?:t|ce)\b|\bCASL\b|\bPIPEDA\b|\bGDPR\b/i);
  assert.equal(new Set(asked).size, asked.length, 'each asked once');
});

test('the footer’s pledge: a portion of profits to advancing democracy, before where it is made', () => {
  const footer = /<footer\b[^>]*>([\s\S]*?)<\/footer>/.exec(page)?.[1] ?? '';
  const vow = /<span class="vow">([^<]*)<\/span>/.exec(footer)?.[1];
  assert.equal(vow, 'A portion of our profits is dedicated to advancing democracy and is donated to charitable organizations that pursue that mission.');
  assert.ok(footer.indexOf('class="vow"') < footer.indexOf('class="made"'));
});

test('the tape names signs and media too', () => {
  const tape = /<div class="tape"[^>]*>([\s\S]*?)<\/div><\/div>/.exec(page)?.[1] ?? '';
  for (const w of ['Signs', 'Media', 'Training']) assert.match(tape, new RegExp(`<i></i>${w}<i></i>`));
});

// ── The review of front-3: each line only as strong as the product ──
const faq = (q) => text(new RegExp(`<details><summary>${q.replace(/[?.]/g, '\\$&')}</summary><p>([\\s\\S]*?)</p></details>`).exec(page)?.[1] ?? '');

test('data safety: no “only the people you invite”, since base.win support can open a desk; the visit shows and managers can turn it off', () => {
  assert.doesNotMatch(text(body), /Only the people you invite/i);
  const a = faq('Is my data safe and private?');
  assert.match(a, /Only your team signs in, each seeing what their role allows\./);
  assert.match(a, /If base\.win support ever opens your account to help, the visit shows in your history, and your managers can turn that off\./);
});

test('no company whose product overlaps base.win is named anywhere, nor a tool the repo never connects to', () => {
  assert.doesNotMatch(text(body), /callhub|call hub|mailchimp|\bMake\b|zapier/i);
  const a = faq('Can I connect the tools I already use?');
  assert.match(a, /Gmail, Google Calendar, Google Drive and Sheets/);
  assert.match(a, /send people to other tools by web address/);
  assert.match(a, /take new sign-ups from a website or form service/);
});

test('consent in Why base.win is said as the questions say it: across email and texts, not every email', () => {
  const why = text(section('why'));
  assert.doesNotMatch(why, /every email and text/);
  assert.match(why, /Unsubscribes and STOP replies, in many languages, are honoured across email and texts\./);
});

test('Why base.win makes no claim about most campaigns, and the history is of every change your team makes', () => {
  const why = text(section('why'));
  assert.doesNotMatch(why, /\bMost campaigns\b/i);
  assert.match(why, /Instead of juggling several tools that don't talk to each other, base\.win is one modern product, built for how campaigns work today\./);
  assert.match(why, /Every change your team makes is written to a tamper-evident history/);
});

test('the search and link-preview descriptions say what the hero says', () => {
  const want = 'base.win is your hub for managing people, donations, signs, media, training and everything else your organization needs. Try it right on the page.';
  assert.equal(/<meta name="description" content="([^"]*)">/.exec(page)?.[1], want);
  assert.equal(/<meta property="og:description" content="([^"]*)">/.exec(page)?.[1], want);
});

test('Training says only what lessons can be aimed at: volunteers, staff or the public', () => {
  assert.doesNotMatch(text(section('can')), /every role/);
  assert.match(text(section('can')), /Build courses for volunteers, staff or the public from videos, documents and links, and see who has done each module\./);
});

test('Launch’s mail link names its action for a screen reader, and keeps the address as its text', () => {
  const step = [...section('start').matchAll(/<li>([\s\S]*?)<\/li>/g)][2]?.[1] ?? '';
  assert.match(step, /<a href="mailto:go@base\.win" aria-label="Email go@base\.win">go@base\.win<\/a>/);
});

test('a step link’s arrow keeps a little space from its words', () => {
  assert.match(page, /\.steps a \[aria-hidden\]\{margin-left:\.25em\}/);
});

test('Is the demo real? does not say “Yes” and then “not real” with no bridge', () => {
  assert.equal(faq('Is the demo real?'), 'Yes. It is the real base.win app, running a sample campaign. The sample data is not real.');
});

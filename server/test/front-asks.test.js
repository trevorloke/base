// The owner's third round of words for the front page (apps/front/index.html,
// https://base.win), each ask checked on the page as written:
//   · the hero line: a hub for people, donations, signs, media, training
//     and everything else an organization needs;
//   · a Why base.win block: what sets base.win apart, each line true of the
//     product today, compared only with juggling several tools, and no
//     other company named; in a second round, much stronger: nine moments
//     campaigns live through, each answered with a big number pinned below
//     to where it is true in the repo (or the owner's own words), a drawing
//     on every card and a large one of many tools becoming one;
//   · the demo's caption in the owner's words;
//   · "within hours, not weeks", never "48 hours";
//   · no payment company named: the campaign's own payment processor account;
//   · four more tiles under What you can do: Training, Media relations,
//     Email and newsletters, Signs, each with a drawing; later (b15) an
//     Events and tickets tile, a whole row of its own; then (Dec 3, 2026)
//     a Calendar, files and other integrations tile beside it;
//   · security wording, not "never pooled"; the block named Private and
//     secure by design;
//   · How you start: Book a call is the booking link, and the third step is
//     Launch, with go@base.win as a mail link;
//   · more questions, and not "Who is behind base.win?";
//   · the pledge in the footer (gone in the fourth round, Dec 4, 2026: it
//     was vague, and the Democratize Fund line waits until the Fund is set up).
// The fourth round (Dec 4, 2026) made every claim match the product today:
// one record per contact instead of "0 bars", the walled-database wording
// instead of "its own service", $0/mo to start with the fees on /pricing/,
// setup in an afternoon or a launch package instead of an account manager,
// and the phones answer in the owner's words, kept because e2e-offline.mjs
// proves it (front-v4.test.js).
// In a browser (e2e-front.mjs): the new blocks at every width, light and
// dark, with no sideways scroll and AA contrast.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FRONT = fileURLToPath(new URL('../../apps/front/', import.meta.url));
const page = readFileSync(`${FRONT}index.html`, 'utf8');
const body = page.slice(page.indexOf('<body>'));
const text = (html) => html.replace(/<script>[\s\S]*?<\/script>/g, '').replace(/<svg\b[\s\S]*?<\/svg>/g, '').replace(/<span class="sr">[\s\S]*?<\/span>/g, '').replace(/<[^>]*>/g, ' ').replace(/&#39;|&rsquo;/g, '\'').replace(/&#?\w+;/g, ' ').replace(/\s+/g, ' ').trim();
const section = (id) => new RegExp(`<section\\b[^>]*id="${id}"[^>]*>([\\s\\S]*?)</section>`).exec(page)?.[1] ?? '';
const BOOKING = 'https://calendar.app.google/UmrChmWmgmzM3AAf9';

test('the hero line is the owner’s: the operating system for a campaign, in one walled workspace', () => {
  const line = /<div class="pitch">\s*<p>([^<]*)<\/p>/.exec(page)?.[1];
  assert.equal(line, 'The operating system for your campaign: your people, map, field, money, and message in one walled workspace.');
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
  assert.match(page, /<summary>How long does it take to get started\?<\/summary><p>Set up in an afternoon, or let us do it for you with a launch package\.<\/p>/);
  assert.doesNotMatch(page, /account manager/i, 'not everyone gets one');
});

test('no payment company named anywhere: the campaign’s own payment processor account', () => {
  assert.doesNotMatch(page, /stripe/i);
  assert.match(text(page), /Donations go to your own payment processor account/);
});

test('security wording: the owner’s walled database, never "its own service"; the block is Private and secure by design', () => {
  // Free and small campaigns move to shared hosting in 2027, so the page says
  // only what stays true: each campaign's data in its own walled database.
  const WALLED = "Every campaign's data sits in its own walled database, never pooled with anyone else's.";
  assert.ok(text(section('data')).includes(WALLED), 'the security block');
  assert.ok(faq('Is my data safe and private?').startsWith(WALLED), 'the data question');
  assert.doesNotMatch(page, /own service|never shared with another/i);
  assert.doesNotMatch(text(body), /military|bank-grade|certified|guarantee|unhackable|hacker[- ]?proof|100%|fully secure|completely secure|totally secure|keeps? (?:it|you|your \w+) safe|stays? (?:safe|protected)|modern security/i, 'no claim the product cannot back');
  assert.doesNotMatch(page, /Your list stays yours/);
  const data = section('data');
  assert.match(data, /<h2 id="data-h">Private and secure by design<\/h2>/);
  const words = text(data);
  for (const said of ['its own walled database', 'proprietary information', 'Passkeys', 'two-step sign-in', 'permissions by role', 'tamper-evident history']) assert.ok(words.includes(said), said);
  assert.match(text(page), /Each campaign's data in its own private database/);
  assert.match(page, /<li class="opt"><a href="\/trust\/">Trust<\/a><\/li>/, 'the bar links the trust page');
});

test('What you can do: twelve tiles, the new ones each with a line and a drawing, laid out evenly', () => {
  const can = section('can');
  const tiles = [...can.matchAll(/<li class="tile (t\d+)">([\s\S]*?)<\/li>/g)].map((m) => ({ t: m[1], h: text(/<h3>([\s\S]*?)<\/h3>/.exec(m[2])?.[1] ?? '').replace(/\s*$/, ''), p: text(/<p>([\s\S]*?)<\/p>/.exec(m[2])?.[1] ?? ''), art: /<svg class="art"[^>]*aria-hidden="true"/.test(m[2]) }));
  assert.deepEqual(tiles.map((x) => x.t), ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10', 't11', 't12']);
  assert.deepEqual(tiles.slice(6).map((x) => x.h), ['Training', 'Media relations', 'Email and newsletters', 'Signs', 'Events and tickets', 'Calendar, files and other integrations']);
  // Each line only what base.win does today (server/ext/learn, media,
  // letters, abtests; the signs table and sign.place; server/ext/gatherings:
  // ticket kinds with seats_per for tables and sponsorships, a town hall's
  // RSVP, seating.js, the door's scan, the evening-before reminder in
  // schedule/tell.js, followup.js's thank-you, and paid tickets behind their
  // own switch, which waits for the financial agent).
  assert.deepEqual(tiles.slice(6).map((x) => x.p), [
    'Build courses for volunteers, staff or the public from videos, documents and links, and see who has done each module.',
    'Keep your press list, send press releases to reporters and help volunteers write letters to the editor.',
    'Write a newsletter, test two subject lines and see who opened and clicked.',
    'Take sign requests at the door and track each sign from requested to installed.',
    'Run galas and fundraisers with tickets and sponsor tables, or let people RSVP to a town hall. Seat your guests, scan tickets at the door from a phone, and send reminders and a thank-you after. Paid tickets stay off until your financial agent has OK\'d them.',
    // Only what a campaign can turn on today: calendar links any calendar
    // app reads (server/ext/calendar, the group calendar's items in them:
    // server/ext/groupcal) and Shifts in Google Calendar (server/ext/gcal);
    // Sign in with Google (server/ext/google); one-to-one Gmail
    // (server/ext/gmail); Drive attachments and Send to Google Sheets
    // (server/ext/drive); the website key's POST /in/v1/people. Gmail, Drive,
    // Sheets and Google Calendar are each off until a manager turns them on.
    // Services built but not yet run against a real account are left out.
    // The page names none of them (front-no-partners.test.js): the calendar
    // link is the standard kind any calendar app reads, so "your own
    // calendar" holds; sign-in, the mailbox, the files and the spreadsheet
    // are one provider's, so they are said of "the popular provider we
    // connect to"; and Settings → Services in the app names each one.
    'Shifts and the campaign calendar show up in your own calendar, by a standard calendar link. With the popular provider we connect to, sign in with the account you already have, email one person from your own mailbox, attach files from your storage and send lists to a spreadsheet. Take sign-ups from a website or form service. The mailbox, files, spreadsheets and a live calendar sync each stay off until a manager turns them on. The app names each service under Settings.',
  ]);
  // Paid tickets are described, never promised as lawful: no law named, no compliance claimed.
  assert.doesNotMatch(tiles[10].p, /\b(?:complian|legal|law|LECFA|Election Act|CASL)/i);
  assert.ok(tiles.every((x) => x.art), 'a drawing on every tile, kept from screen readers');
  // On a wide screen, six columns: each row adds up to six (4+2, 2+4, 3+3, 2+4, 4+2),
  // then Events and the integrations tile, 3+3.
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)[1];
  const span = {};
  for (const [, sel, n] of css.matchAll(/([.\w,]+)\{grid-column:span (\d)\}/g)) for (const c of sel.split(',')) span[c.slice(1)] = Number(n);
  assert.match(css, /@media \(min-width:680px\)\{\.bento\{grid-template-columns:repeat\(2,1fr\)\}\}/);
  assert.equal(span.t11, 3);
  assert.equal(span.t12, 3);
  const rows = [];
  let row = 0;
  for (const { t } of tiles) { row += span[t]; if (row === 6) { rows.push(6); row = 0; } }
  assert.equal(row, 0, `the last row is full (${JSON.stringify(span)})`);
  assert.equal(rows.length, 6);
  // Two columns in the middle: twelve tiles in six even rows, none spanning both.
  assert.equal(tiles.length % 2, 0);
  assert.doesNotMatch(css, /\.t1[12]\{grid-column:1\/-1\}/);
});

// ── Why base.win, second round of front-3: the owner asked for it to be "a
// lot stronger", with "much more emotional language and hard numbers when we
// make a claim" and "lots of visuals". Each card is a moment a campaign lives
// through and base.win's answer, led by a big number; each number is pinned
// here to where it is true in the repo, or is the owner's own words.
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const whyCards = () => [...section('why').matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => ({
  html: m[1],
  num: text(/<span class="num">([\s\S]*?)<\/span>(?=[^<]*<\/h3>)/.exec(m[1])?.[1] ?? '').replace(/\s+/g, ''),
  spoken: /<span class="num">([\s\S]*?)<\/span>(?=[^<]*<\/h3>)/.exec(m[1])?.[1] ?? '',
  h: text(/<h3>([\s\S]*?)<\/h3>/.exec(m[1])?.[1] ?? '').replace(/ (-bit|\/mo)\b/, '$1'),
  p: text(/<p>([\s\S]*?)<\/p>/.exec(m[1])?.[1] ?? ''),
}));
const card = (h) => whyCards().find((c) => c.h.endsWith(h)) ?? { num: '', h: '', p: '', html: '' };

test('Why base.win: nine cards, each a big number, a drawing of its own and a moment campaigns live through', () => {
  const why = section('why');
  assert.match(why, /<h2 id="why-h">Why base\.win<\/h2>/);
  const cards = whyCards();
  assert.deepEqual(cards.map((c) => c.h), [
    '12 jobs, one place',
    '1 record: the whole campaign on one contact',
    '1 database, yours alone',
    '5 tabs for a new volunteer',
    '17 languages of STOP, recognised',
    '256-bit fingerprint on every change',
    `${cards[6]?.num} use cases tested`,
    '$0/mo to start, from early 2027',
    'Hours to go live, not weeks',
  ]);
  assert.equal(cards.length, 9);
  for (const c of cards) {
    // Folded by default: the number and its heading show; the drawing and the
    // words open under them (a native details, so no script and a keyboard works).
    assert.match(c.html, /^<details><summary><h3>[\s\S]*?<\/h3><\/summary><svg class="pic" viewBox="[^"]+" aria-hidden="true"[\s\S]*<\/details>$/, `${c.h}: folded, its own drawing kept from screen readers`);
    assert.doesNotMatch(c.html, /<details open/, `${c.h}: closed at first`);
    assert.ok(c.num, `${c.h}: a big number`);
    assert.ok(c.h.startsWith(c.num), c.h);
  }
  // Each drawing is different.
  assert.equal(new Set(cards.map((c) => /<svg[\s\S]*?<\/svg>/.exec(c.html)[0])).size, 9);
  // And the large drawing: many separate tools into one, kept from screen readers.
  const big = /<div class="big-art" aria-hidden="true">([\s\S]*?)<\/div>/.exec(why)?.[1] ?? '';
  assert.equal((big.match(/<svg\b/g) ?? []).length, 3, 'many, into, one');
  // Every number in the words is one of the numbers below, each pinned to its source.
  // (2027 is when plans open, said beside the price, not a number to check.)
  const allowed = new Set(['12', '0', '1', '5', '17', '256', '2,900', '2027']);
  for (const n of text(why).match(/\d[\d,.]*\d|\d/g)) assert.ok(allowed.has(n), `a number on the page with no source: ${n}`);
  // Wide: three by three; middle: two by two; a phone: one by one.
  assert.match(page, /@media \(min-width:1040px\)\{\.why\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)\}\}/);
  assert.match(page, /@media \(min-width:640px\)\{\.why\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/);
  // Two by two leaves the ninth alone: it takes the whole row.
  assert.match(page, /@media \(min-width:640px\) and \(max-width:1039px\)\{\.why li:last-child:nth-child\(odd\)\{grid-column:1\/-1\}\}/);
  // Opening one card never stretches its neighbours.
  assert.match(page, /\.why\{align-items:start\}/);
  // The lede promises what the cards keep: most promises, not every one, come with a number.
  assert.match(text(why), /and most of what we promise comes with a number you can check\./);
  assert.doesNotMatch(text(why), /every promise|hold us to/i);
  assert.ok(page.indexOf('id="why"') > page.indexOf('id="can"') && page.indexOf('id="why"') < page.indexOf('id="data"'));
});

test('Why base.win: the 12 jobs are the 12 named in its card, each one on the tape or a tile', () => {
  const c = card('jobs, one place');
  assert.equal(c.num, '12');
  const list = /In base\.win, (.*) share one list\./.exec(c.p)?.[1] ?? '';
  const jobs = list.replace(/ and /, ', ').split(', ');
  assert.deepEqual(jobs, ['people', 'doors', 'calls', 'texts', 'email', 'shifts', 'donations', 'website', 'training', 'media', 'signs', 'events']);
  assert.equal(jobs.length, Number(c.num));
  const tape = (/<div class="tape"[^>]*>([\s\S]*?)<\/div><\/div>/.exec(page)?.[1] ?? '').toLowerCase();
  for (const j of jobs) assert.match(tape, new RegExp(`<i></i>${j}<i></i>`), j);
  // The large drawing shows the same twelve, separate and then in one window.
  const big = /<div class="big-art"[\s\S]*?<\/div>/.exec(section('why'))[0];
  const many = /<svg class="many"[\s\S]*?<\/svg>/.exec(big)[0], one = /<svg class="one"[\s\S]*?<\/svg>/.exec(big)[0];
  const labels = (svg) => [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((m) => m[1].toLowerCase()).filter((l) => jobs.includes(l));
  assert.deepEqual(labels(many), jobs);
  assert.deepEqual(labels(one), jobs);
});

test('Why base.win: 1 record, the whole campaign on one contact: a profile’s History (server/ext/timeline)', () => {
  const c = card('record: the whole campaign on one contact');
  assert.equal(c.num, '1');
  assert.match(c.p, /In base\.win each person is one record: their knocks and calls, texts, emails, gifts, shifts and signs on one history, newest first\./);
  const timeline = readFileSync(`${ROOT}server/ext/timeline/index.js`, 'utf8');
  assert.match(timeline, /^\/\/ One history per person — a profile's History: everything the campaign and\n\/\/ the person did with each other, on one list, newest first\./);
  for (const kind of ['door · phone', 'text_out', 'email', 'gift', 'shift_booked', 'sign']) assert.ok(timeline.includes(kind), kind);
  assert.doesNotMatch(text(section('why')), /\bbars\b|no signal/i, 'no promise of working with no signal at all');
});

test('Why base.win: 1 database per campaign, walled, never pooled (the control centre makes one for each)', async () => {
  const c = card('database, yours alone');
  assert.equal(c.num, '1');
  assert.match(c.p, /Every campaign's data sits in its own walled database, never pooled with anyone else's\./);
  assert.doesNotMatch(c.p, /own service/, 'free and small campaigns share hosting from 2027');
  // And the control centre makes one database for every new campaign, named for it alone
  // (apps/platform/render-guard.mjs makeNames, used by render-make.mjs).
  const { makeNames } = await import('../../apps/platform/render-guard.mjs');
  const [a, b] = [makeNames('north'), makeNames('south')];
  assert.notEqual(a.database, b.database);
  assert.equal(a.database, 'base-win-north-db');
  assert.match(readFileSync(`${ROOT}apps/platform/render-make.mjs`, 'utf8'), /import \{ makeNames, REFUSALS \} from '\.\/render-guard\.mjs';/);
});

test('Why base.win: 5 tabs for a volunteer, the five in web/src/Shell.jsx', async () => {
  const c = card('tabs for a new volunteer');
  const shell = readFileSync(`${ROOT}web/src/Shell.jsx`, 'utf8');
  const nav = /const NAV_VOLUNTEER = \[([\s\S]*?)\];/.exec(shell)?.[1] ?? '';
  const tabs = [...nav.matchAll(/label: (?:'([^']+)'|BRAND\.(\w+))/g)];
  const { BRAND } = await import('../../shared/brand.js').catch(() => ({}));
  const names = tabs.map((m) => m[1] ?? (BRAND?.[m[2]] ?? (m[2] === 'learn' ? 'Training' : m[2])));
  assert.equal(Number(c.num), tabs.length);
  // Its drawing is a phone with a tab bar of that many slots, the volunteer beside it.
  const bar = /<g class="tabs">([\s\S]*?)<\/g>/.exec(c.html)?.[1] ?? '';
  assert.equal((bar.match(/<rect\b/g) ?? []).length, tabs.length);
  assert.doesNotMatch(c.html, /stroke-dasharray/, 'no loose arc');
  assert.match(c.p, new RegExp(`they get ${names.slice(0, -1).join(', ')} and ${names.at(-1)},`));
});

test('Why base.win: STOP in 17 languages, recognised in replies to texts (shared/i18n/stopwords.js), not "understood"', async () => {
  const { STOP_LISTS } = await import('../../shared/i18n/stopwords.js');
  const n = Object.keys(STOP_LISTS).length;
  const c = card('languages of STOP, recognised');
  assert.equal(Number(c.num), n);
  // The languages go with texts only: stopwords.js is read by the texting rules alone.
  // Sure replies opt the number out; the unsure ones raise a flag for a person.
  assert.match(c.p, new RegExp(`In ${n} languages, a STOP reply to your texts is recognised: a clear one opts the number out at once, and an unsure one is flagged for a person to decide\\. Every unsubscribe is honoured across email and texts\\.`));
  assert.doesNotMatch(c.p, /languages[^.]*email|email[^.]*languages/i, 'the languages are said of texts alone');
  assert.doesNotMatch(text(section('why')), /understood/i);
  // Every list is wired, reviewed or not (the file's own words).
  assert.match(readFileSync(`${ROOT}shared/i18n/stopwords.js`, 'utf8'), /\/\/ Every language is recognised always, whatever a campaign has switched on\./);
  // The texting rules use them (server/ext/texting/rules.js).
  assert.match(readFileSync(`${ROOT}server/ext/texting/rules.js`, 'utf8'), /if \(otherStop\(body\) \|\| STOP_WORDS\.has\(foldReply\(body\)\)\) return 'stop';/);
});

test('Why base.win: a 256-bit fingerprint on every change your team makes, the SHA-256 hash chain in server/lib/events.js', async () => {
  const c = card('fingerprint on every change');
  assert.equal(c.num, '256-bit');
  assert.match(c.p, /Every change your team makes is written to a tamper-evident history, each entry fingerprinted with a 256-bit code that takes in the one before it\. Alter one entry and the chain no longer checks\./);
  assert.doesNotMatch(c.p, /encrypt|seal/i, 'a fingerprint, not encryption');
  // (The page says 256-bit, not SHA, so the no-version guard's \bsha\b stays as it is.)
  // What the code does: 64 hex digits (256 bits), and each takes in the one before.
  const { chainHash } = await import('../../server/lib/events.js');
  const h = chainHash('0'.repeat(64), 1, 'person.create', 'person', 'p1', 'create', 'u1', 'x');
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.notEqual(chainHash('1'.repeat(64), 1, 'person.create', 'person', 'p1', 'create', 'u1', 'x'), h);
  const events = readFileSync(`${ROOT}server/lib/events.js`, 'utf8');
  assert.match(events, /createHash\('sha256'\)/);
  assert.match(events, /export const chainHash = \(prevHash, seq,/, 'each hash takes the one before it');
  assert.match(events, /Every mutation in the product goes through runAction\(\)/);
});

test('Why base.win: more than 2,900 use cases tested (the owner’s words), a floor the suite must stay above, run on every change (ci.yml)', () => {
  const c = card('use cases tested');
  assert.doesNotMatch(c.html, /automated/, 'the owner asked for “use cases tested”, not “automated”');
  assert.equal(c.num, '2,900+');
  assert.match(c.p, /every change to base\.win is tested against more than 2,900 use cases\./);
  // A floor, not a count that goes stale: npm test runs more than the files
  // declare (some test() calls are made in loops), so the declared count is
  // the lower bound. If it falls to 2,900 or below, the page is wrong and
  // this fails.
  let declared = 0;
  for (const f of readdirSync(`${ROOT}server/test`).filter((x) => x.endsWith('.test.js'))) declared += (readFileSync(`${ROOT}server/test/${f}`, 'utf8').match(/(^|[^.\w])test\(/gm) ?? []).length;
  assert.ok(declared > 2900, `${declared} declared, the page says more than 2,900`);
  const ci = readFileSync(`${ROOT}.github/workflows/ci.yml`, 'utf8');
  assert.match(ci, /\n  pull_request:\n/);
  assert.match(ci, /run: npm test\n/);
  assert.deepEqual(JSON.parse(readFileSync(`${ROOT}package.json`, 'utf8')).scripts.test.match(/server\/test\/\*\.test\.js/)?.[0], 'server/test/*.test.js');
});

test('Why base.win: $0/mo to start, as the cost answer says, with every plan and fee on /pricing/; setup in the owner’s words', () => {
  const price = card('to start, from early 2027');
  assert.equal(price.num, '$0/mo');
  // Said as "zero dollars a month": the /mo is kept from screen readers, the words are not.
  assert.equal(price.spoken, '$0<small aria-hidden="true">/mo</small><span class="sr"> a month</span>');
  const said = 'Plans open in early 2027 and start at $0 a month. See all plans, with setup, donation and usage fees in the small print.';
  // (Words only: a link's edge leaves a space before the comma and the stop.)
  const words = (t) => t.replace(/ ([,.])/g, '$1');
  assert.equal(words(faq('What does it cost?')), said);
  assert.ok(words(price.p).endsWith(said), price.p);
  for (const html of [price.html, /<summary>What does it cost\?<\/summary><p>([\s\S]*?)<\/p>/.exec(page)[1]]) {
    assert.match(html, /<a href="\/pricing\/">See all plans<\/a>/);
    assert.match(html, /<a href="\/pricing\/#fees">small print<\/a>/);
  }
  const live = card('to go live, not weeks');
  assert.equal(live.num, 'Hours');
  assert.match(live.p, /Set up in an afternoon, or let us do it for you with a launch package\./);
});

test('Why base.win: compared with no named company, and no claim it cannot back', () => {
  const why = text(section('why'));
  assert.doesNotMatch(why, /nationbuilder|ecanvasser|action ?network|action ?builder|\bvan\b|ngp|minivan|qomon|nation ?builder|callhub|mailchimp|better than|unlike |\btimes (?:faster|more)\b|\bx faster\b|survey|\bcustomers?\b|\bclients?\b/i);
  assert.doesNotMatch(why, /100%|guarantee|certified|unhackable|bank-grade|military/i);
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

test('questions: between eight and twelve, the owner’s kept, “Who is behind base.win?” gone', () => {
  const qs = [...page.matchAll(/<details><summary>([^<]*)<\/summary><p>([\s\S]*?)<\/p><\/details>/g)].map((m) => [m[1], text(m[2])]);
  assert.ok(qs.length >= 8 && qs.length <= 12, `${qs.length} questions`);
  const asked = qs.map(([q]) => q);
  assert.ok(!asked.some((q) => /who is behind/i.test(q)));
  assert.doesNotMatch(page, /Who is behind base\.win/);
  for (const q of ['What does it cost?', 'How long does it take to get started?', 'Do you offer customized solutions?', 'Do you work worldwide?', 'Is my data safe and private?', 'Can I bring my existing list, and take it with me?', 'Does it work on phones, and without signal?', 'Can volunteers use it without training?', 'Can I connect the tools I already use?', 'How does it handle consent and unsubscribes?', 'Does base.win use cookies?']) {
    assert.ok(asked.includes(q), q);
  }
  // Consent: it records and honours; it does not claim to make anyone compliant.
  assert.doesNotMatch(text(body), /\bcomplian(?:t|ce)\b|\bCASL\b|\bPIPEDA\b|\bGDPR\b/i);
  assert.equal(new Set(asked).size, asked.length, 'each asked once');
});

test('the footer makes no vague pledge, and no Democratize Fund line until the Fund is set up', () => {
  const footer = /<footer\b[^>]*>([\s\S]*?)<\/footer>/.exec(page)?.[1] ?? '';
  assert.doesNotMatch(footer, /class="vow"|portion of our profits|charitable/i);
  assert.doesNotMatch(page, /Democratize Fund|of our profits/i);
});

test('the tape names signs, media and events too', () => {
  const tape = /<div class="tape"[^>]*>([\s\S]*?)<\/div><\/div>/.exec(page)?.[1] ?? '';
  for (const w of ['Signs', 'Media', 'Training', 'Events']) assert.match(tape, new RegExp(`<i></i>${w}<i></i>`));
});

// The phones answer is the owner's (Dec 4, 2026), kept because e2e-offline.mjs
// proves it: doors logged with no signal are saved on the phone, survive a
// reload, and are sent once when the signal is back. The map is never promised.
test('the phones answer: doors saved if signal drops and sent once back online, the walk list opened before', () => {
  assert.equal(faq('Does it work on phones, and without signal?'), "Yes, on any phone with a browser. If signal drops mid-street, doors you've logged are saved on the phone and send once you're back online. Open your walk list before you head out.");
  const e2e = readFileSync(`${ROOT}e2e-offline.mjs`, 'utf8');
  assert.match(e2e, /a sign\s+\/\/ request and an Undo saved offline and sent once, in order, when the signal\s+\/\/ is back/);
  assert.match(e2e, /check\('offline reload: the map opens with the doors kept on this phone'/);
  assert.doesNotMatch(text(body), /map[^.]*offline|offline[^.]*map/i, 'no promise of the map with no signal');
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
  assert.match(a, /connects to one popular provider's mail, calendar, file storage and spreadsheets, and to a popular email list service and a calling service\./);
  assert.match(a, /The app names each one under Settings\./);
  assert.match(a, /send people to other tools by web address/);
  assert.match(a, /take new sign-ups from a website or form service/);
});

test('consent in Why base.win is said as the questions say it: across email and texts, not every email', () => {
  const why = text(section('why'));
  assert.doesNotMatch(why, /every email and text/);
  assert.match(why, /Every unsubscribe is honoured across email and texts\./);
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

// Security is said as outcomes the code backs, never as a promise of safety:
// own database, roles, two-step, the hash-chained history. Where the data lives
// is said plainly, and it must match every region the hosting blueprint and
// the client maker use.
test('data safety: outcomes, not a bare yes; the hosting region is said and is true', () => {
  const a = faq('Is my data safe and private?');
  assert.doesNotMatch(a, /^Yes\b/);
  const where = 'Your data is stored in the United States, in Oregon.';
  assert.ok(a.endsWith(where), a);
  assert.ok(text(section('data')).includes(where));
  const blueprint = readFileSync(`${ROOT}render.yaml`, 'utf8');
  const regions = [...blueprint.matchAll(/^\s*region:\s*(\S+)/gm)].map((m) => m[1]);
  assert.ok(regions.length > 0);
  assert.deepEqual([...new Set(regions)], ['oregon']);
  assert.match(readFileSync(`${ROOT}apps/platform/render-api.mjs`, 'utf8'), /region: 'oregon'/);
});

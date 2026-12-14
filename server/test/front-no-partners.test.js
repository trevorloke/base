// The public website (apps/front, https://base.win) does not name partner
// tools. The owner's rule (Dec 7, 2026): the outside companies and products
// base.win connects to or runs on are named only inside the app, in
// Settings. The website says what each one is for, by kind: "your own
// calendar", "a popular email list service", "our payment provider".
//   · Every page under apps/front is read as a visitor reads it: scripts,
//     styles, comments and the tags with their attributes are taken out, and
//     what is left must hold no partner name
//     (scripts/front-partner-names.mjs has the names).
//   · The few places where the name is the point are listed in ALLOWED, each
//     by file and by the element or the sentence it covers: the Privacy
//     Policy, the User Agreement, the trust page's table of who helps run
//     base.win, the cookie choice and the cookie question (whose cookies),
//     and the line under the chat (where the questions are sent). A name
//     anywhere else fails, and so does an allowance the page no longer uses.
//   · Nor is one named where a search result or a screen reader gets its
//     words: descriptions, labels, alt text, the structured data.
//   · Nor in the words a page's own scripts can put on the screen (their
//     quoted strings, less addresses and host names), the shared script, the
//     sitemap, robots.txt or the app manifest.
//   · The chat follows the same rule: its rules say never to name one and
//     where the names are shown, and neither the rules nor the grounding
//     (server/lib/frontchat/grounding.md) names one. A web address is where a
//     link goes, not a name said (the booking link is left as it is).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { partnersIn } from '../../scripts/front-partner-names.mjs';
import { BY_KIND, build, textOf, withoutPartners } from '../../scripts/front-chat-grounding.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FRONT = join(ROOT, 'apps/front');
const PAGES = readdirSync(FRONT, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name.endsWith('.html'))
  .map((f) => relative(FRONT, join(f.parentPath ?? f.path, f.name)).replace(/\\/g, '/'))
  .sort();
const read = (file) => readFileSync(join(FRONT, file), 'utf8');

// Where a name is the point. `element` finds the one element the allowance
// covers; with `phrase`, only that sentence inside it, word for word. A file
// of '*' is every page that carries the element (the cookie choice card is
// the same on each: scripts/site-pages/build.py, front-pages.test.js).
const COOKIE_CARD = /<div class="cookies" id="cookies"[^>]*>[\s\S]*?<\/div>\s*<\/div>/;
const ALLOWED = [
  { file: 'privacy.html', what: 'the Privacy Policy: who handles what, by name',
    element: /<main\b[\s\S]*<\/main>/ },
  // A draft awaiting legal review; it names no one today, and may once it
  // is final (who processes payments, who hosts): `open` keeps the allowance
  // though nothing uses it yet.
  { file: 'terms/index.html', what: 'the User Agreement', open: true,
    element: /<main\b[\s\S]*<\/main>/ },
  { file: 'trust/index.html', what: 'the table under “Who helps us run base.win”: who we share data with',
    element: /(?<=<h2>Who helps us run base\.win<\/h2>(?:(?!<h2>)[\s\S])*)<table>[\s\S]*?<\/table>/ },
  { file: 'index.html', what: 'the cookie question: whose cookies they are',
    element: /<details><summary>Does base\.win use cookies\?<\/summary>[\s\S]*?<\/details>/,
    phrase: "Without one, Google Analytics counts your visit with no cookies. With it, Google's cookies also show us return visits and which ad brought you, and let Google personalize the ads you see." },
  { file: 'index.html', what: 'the line under the chat: the outside service the questions are sent to',
    element: /<p class="note" id="chat-note">[^<]*<\/p>/,
    phrase: "Your questions are sent to Google's Gemini service to answer them, and base.win does not store them." },
  { file: '*', what: 'the cookie choice: whose cookies they are',
    element: COOKIE_CARD,
    phrase: "May we use Google's cookies? They show us how people use base.win and which of our ads bring them here, and let Google personalize the ads you see." },
];

// A page without what its allowances cover. Throws when an allowance on a
// named file no longer finds its element or its sentence, exactly once.
const allowancesFor = (file, html) => ALLOWED.filter((a) => a.file === file || (a.file === '*' && a.element.test(html)));
const withoutAllowed = (file, html) => allowancesFor(file, html).reduce((page, a) => {
  const found = page.match(new RegExp(a.element.source, `${a.element.flags.replace('g', '')}g`)) ?? [];
  assert.equal(found.length, 1, `${file}: ${a.what}: its element is there once`);
  if (!a.phrase) return page.replace(found[0], '\n');
  assert.equal(found[0].split(a.phrase).length - 1, 1, `${file}: ${a.what}: its sentence is there once, word for word`);
  return page.replace(found[0], found[0].replace(a.phrase, ' '));
}, html);

// What a visitor reads: no comment, script or style, no tag or attribute.
// A line break inside a run of words is a space, as a browser shows it. A
// tag inside a sentence leaves a space; any other ends the line, so a label
// in a drawing or a cell in a table stands alone.
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'button', 'cite', 'code', 'data', 'dfn', 'em', 'i', 'kbd', 'label', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'tspan', 'u', 'var']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–', hellip: '…', times: '×', middot: '·', copy: '©' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENTITIES[e.toLowerCase()] ?? m;
});
const visible = (html) => decode(html
  .replace(/(?<=[^\s>])[^\S\n]*\n\s*(?=[^\s<])/g, ' ')
  .replace(/<!--[\s\S]*?-->/g, '\n')
  .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '\n')
  .replace(/<![^>]*>/g, '\n')
  .replace(/<\/?([a-zA-Z][\w:-]*)(?:[^>"']|"[^"]*"|'[^']*')*>/g, (m, tag) => (INLINE.has(tag.toLowerCase()) ? ' ' : '\n')))
  .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');

// The words a search result, a shared link or a screen reader gets from a
// tag's attributes (in double quotes, single quotes or none) and from the
// structured data; never an address.
const SAID = /\s(?:content|alt|title|aria-label|aria-description|placeholder|label|value)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
const strings = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
const unseen = (html) => [
  ...[...html.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '').matchAll(SAID)].map((m) => decode(m[1] ?? m[2] ?? m[3])),
  ...[...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => strings(JSON.parse(m[1]))),
].join('\n');

// The words a page's own scripts can put on the screen: their quoted strings,
// without the comments and without addresses and host names (the booking
// link's host, the script addresses).
const HOST = /\b[\w-]+(?:\.[\w-]+)+\b/g;
const scripted = (js) => [...js.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
  .matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)]
  .map((m) => (m[1] ?? m[2] ?? m[3]).replace(HOST, ' ')).join('\n');
const scriptsOf = (html) => [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*ld\+json)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
const OTHER = readdirSync(FRONT, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && /\.(?:js|mjs|xml|txt|webmanifest|json)$/.test(f.name))
  .map((f) => relative(FRONT, join(f.parentPath ?? f.path, f.name)).replace(/\\/g, '/'))
  .sort();

test('the names are found where they are said, and everyday words and web addresses are let by', () => {
  for (const [text, names] of [
    // The lines that were on the website.
    ['Shifts and the campaign calendar show up in Google, Outlook or Apple Calendar.', ['Google', 'Outlook', 'Apple']],
    ['Sign in with Google, email from your own Gmail, attach files from Drive and send lists to Sheets.', ['Google', 'Gmail', 'Drive', 'Sheets']],
    ['Calendar, Drive and other integrations', ['Drive']],
    ['Payments are handled securely by Stripe.', ['Stripe']],
    ['Drive\nSheets\nGmail\nYour tools', ['Drive', 'Sheets', 'Gmail']],
    // Others of the kind.
    ['Syncs with MAILCHIMP and callhub; texts go out through Twilio', ['Mailchimp', 'CallHub', 'Twilio']],
    ['Render hosts it, Resend sends the email, Cloudflare guards the door', ['Render', 'Resend', 'Cloudflare']],
    ['Pay with Apple Pay; share on Facebook, Instagram or WhatsApp; connect Zapier', ['Apple', 'Facebook', 'Instagram', 'WhatsApp', 'Zapier']],
    ['Your Google  Workspace mailbox, and Google Analytics', ['Google', 'Workspace']],
    ['Answered by Gemini', ['Gemini']],
    ['Sheets export too. Workspace sign-in. Maps by CARTO on Postgres; forms from Typeform', ['Sheets', 'Workspace', 'CARTO', 'Postgres', 'Typeform']],
    // The app embeds both video players, and takes people's handles on these networks (shared/socials.js).
    ['Course videos from YouTube or Vimeo; handles on Instagram, Reddit, Threads or Bluesky', ['YouTube', 'Vimeo', 'Instagram', 'Reddit', 'Threads', 'Bluesky']],
    // Everyday words, and the words the website uses now.
    ['Drive turnout. Make the next ask. Make everyone an organizer', []],
    ['Threads of a conversation stay together', []],
    ['pages render fast; resend the link; an apple a day; a meta description; some slack in the plan', []],
    ['Shifts and the campaign calendar show up in your own calendar, by a standard calendar link.', []],
    ['a popular email list service and a calling service', []],
    ['Payments are handled securely by our payment provider.', []],
    ['Export it as spreadsheets, or all of it in one file', []],
    // An address is where a link goes, not a name said.
    ['Book a call: https://calendar.app.google/UmrChmWmgmzM3AAf9', []],
    ['book a call (https://calendar.app.google/UmrChmWmgmzM3AAf9) or email go@base.win', []],
  ]) assert.deepEqual(partnersIn(text), names, text);
});

test('a visitor’s reading of a page: its words and the labels in its drawings, never a script, a style, a comment or an attribute', () => {
  const html = '<!DOCTYPE html><html><head><title>One</title><style>.gmail{color:red}</style><script src="https://www.googletagmanager.com/gtag/js"></script>'
    + '<script>const OURS = ["calendar.app.google"];</script></head><body><!-- Google’s cookies only after a yes -->'
    + '<p class="stripe">Send lists to <strong>a spreadsheet</strong>.</p><a href="https://calendar.app.google/x" data-google="1">Book a call</a>'
    + '<svg><text x="1">Files</text><text x="2">Email</text></svg><table><tr><th>Company</th><td>Hosting</td></tr></table></body></html>';
  assert.equal(visible(html), 'One\nSend lists to a spreadsheet .\nBook a call\nFiles\nEmail\nCompany\nHosting');
  assert.deepEqual(partnersIn(visible(html)), []);
  assert.deepEqual(partnersIn(visible(html.replace('Files', 'Drive'))), ['Drive'], 'a label in a drawing');
  assert.deepEqual(partnersIn(visible(html.replace('a spreadsheet', 'Google Sheets'))), ['Google', 'Sheets'], 'a name inside a tag inside a sentence');
  assert.deepEqual(partnersIn(visible(html.replace('Book a call', 'Book on Google&#39;s calendar'))), ['Google'], 'a name before an entity');
  // A line break inside a sentence is a space on screen: the sentence is still one line.
  assert.deepEqual(partnersIn(visible(html.replace('Send lists to', 'Attach files from\n    Drive folders and send lists to'))), ['Drive'], 'a name at the start of a wrapped line');
  // Two buttons, each on its own line, are still two labels.
  assert.equal(visible('<div><button>Drive</button>\n  <button>Accept</button></div>'), 'Drive\nAccept');
});

test('no public page names a partner, outside the disclosures listed', () => {
  assert.ok(PAGES.length >= 16, `${PAGES.length} pages`);
  for (const file of PAGES) {
    const names = partnersIn(visible(withoutAllowed(file, read(file))));
    assert.deepEqual(names, [], `${file} names ${names.join(', ')}: say what it is for instead (“your own calendar”, “our payment provider”). The names are shown in the app, in Settings`);
  }
});

test('nor where a search result, a shared link or a screen reader gets its words: descriptions, labels, alt text, structured data, the app manifest', () => {
  for (const file of PAGES) {
    const names = partnersIn(unseen(read(file)));
    assert.deepEqual(names, [], `${file}: an attribute or the structured data names ${names.join(', ')}`);
  }
  assert.deepEqual(partnersIn(strings(JSON.parse(read('site.webmanifest'))).join('\n')), []);
  // The reading finds them: a description, a label and a structured answer.
  assert.deepEqual(partnersIn(unseen('<meta name="description" content="Works with Gmail"><img alt="Stripe checkout" src="/x.png">'
    + '<script type="application/ld+json">{"@type":"Answer","text":"Yes, with Mailchimp","url":"https://calendar.app.google/x"}</script>')), ['Gmail', 'Stripe', 'Mailchimp']);
  // An attribute in single quotes, or with none, is read the same by a browser.
  assert.deepEqual(partnersIn(unseen("<img alt='Paid through Stripe' src='/x.png'><input placeholder='Your Gmail address'><img alt=Twilio src=/y.png>")), ['Stripe', 'Gmail', 'Twilio']);
});

test('nor in the words a page’s scripts put on the screen, nor in the site’s other files: the shared script, the sitemap, robots.txt, the app manifest', () => {
  // Every page, the Privacy Policy too: its scripts say nothing by name.
  for (const file of PAGES) {
    const names = partnersIn(scripted(scriptsOf(read(file))));
    assert.deepEqual(names, [], `${file}: a script’s words name ${names.join(', ')}`);
  }
  assert.ok(['assets/consent.js', 'robots.txt', 'site.webmanifest', 'sitemap.xml'].every((f) => OTHER.includes(f)), OTHER.join(' '));
  for (const file of OTHER) {
    const words = /\.m?js$/.test(file) ? scripted(read(file)) : read(file).replace(/<[^>]*>/g, '\n');
    assert.deepEqual(partnersIn(words), [], `${file} names a partner`);
  }
  // The reading finds a message a script would show, and lets by a comment, a host name and a script address.
  const js = "// Google Analytics' ids\nconst OURS = ['base.win', 'calendar.app.google']; /* Stripe */ s.src = `https://www.googletagmanager.com/gtag/js?id=${GA}`;\nnote.textContent = 'Ready';";
  assert.deepEqual(partnersIn(scripted(js)), []);
  assert.deepEqual(partnersIn(scripted(js.replace('Ready', 'Paid through Stripe'))), ['Stripe']);
  assert.deepEqual(partnersIn(scripted(scriptsOf('<script src="/x.js"></script><script>say("Answered by Gemini")</script>'))), ['Gemini']);
});

test('each allowance is in use and covers only its own element or sentence: a name beside it fails', () => {
  // In use: every allowance for a named file finds its element (withoutAllowed
  // fails otherwise) and a name in it, the User Agreement's aside; the cookie
  // choice is on every page but the Privacy Policy.
  for (const a of ALLOWED.filter((x) => x.file !== '*')) {
    assert.ok(PAGES.includes(a.file), a.file);
    const html = read(a.file);
    withoutAllowed(a.file, html);
    const covered = a.phrase ?? visible(html.match(a.element)[0]);
    if (!a.open) assert.ok(partnersIn(covered).length, `${a.file}: ${a.what} names no one now: take the allowance out`);
  }
  const card = ALLOWED.find((a) => a.file === '*');
  assert.deepEqual(PAGES.filter((p) => !card.element.test(read(p))), ['privacy.html']);
  assert.ok(partnersIn(card.phrase).length);

  // A name beside each one is still found.
  const fails = (file, html) => partnersIn(visible(withoutAllowed(file, html)));
  const front = read('index.html');
  assert.deepEqual(fails('index.html', front), []);
  assert.deepEqual(fails('index.html', front.replace('<button type="button" class="linkish" id="cookie-choice">', 'Google Tag Manager too. $&')), ['Google'], 'in the cookie question, after its sentence');
  assert.deepEqual(fails('index.html', front.replace('Please leave out personal details.', 'Gemini is fast.')), ['Gemini'], 'in the line under the chat');
  assert.deepEqual(fails('index.html', front.replace('<summary>Is the demo real?</summary><p>', '$&Hosted on Render. ')), ['Render'], 'in another question');
  assert.deepEqual(fails('index.html', front.replace('<button type="button" class="btn small" id="cookies-yes">Accept</button>', '<button type="button" class="btn small" id="cookies-yes">Accept Google</button>')), ['Google'], 'in the cookie choice, outside its sentence');
  assert.throws(() => fails('index.html', front.replace("May we use Google's cookies?", "May we use Google's and Meta's cookies?")), /its sentence is there once, word for word/, 'a reworded disclosure is looked at again');
  const trust = read('trust/index.html');
  assert.deepEqual(fails('trust/index.html', trust), []);
  assert.deepEqual(fails('trust/index.html', trust.replace('<h2>Who helps us run base.win</h2>', '<h2>Who helps us run base.win</h2><p>Hosted by Render.</p>')), ['Render'], 'on the trust page, outside the table');
  assert.deepEqual(fails('trust/index.html', trust.replace('<h3>Consent</h3>', '<h3>Consent, by Twilio</h3>')), ['Twilio']);
  const features = read('features/index.html');
  assert.deepEqual(fails('features/index.html', features.replace('by a standard calendar link', 'in Google, Outlook or Apple Calendar')), ['Google', 'Outlook', 'Apple']);
  assert.deepEqual(fails('start/index.html', read('start/index.html').replace('our payment provider', 'Stripe')), ['Stripe']);
  // The Privacy Policy and the User Agreement are allowed in their main part only.
  assert.deepEqual(fails('privacy.html', read('privacy.html').replace('<main', '<p>Built on Render</p><main')), ['Render']);
});

test('the website says it by kind, and says where the names are: in the app, under Settings', () => {
  const front = visible(read('index.html'));
  assert.match(front, /Shifts and the campaign calendar show up in your own calendar, by a standard calendar link\./);
  assert.match(front, /With the popular provider we connect to, sign in with the account you already have, email one person from your own mailbox, attach files from your storage and send lists to a spreadsheet\./);
  assert.match(front, /The app names each service under Settings\./);
  assert.match(front, /connects to one popular provider's mail, calendar, file storage and spreadsheets, and to a popular email list service and a calling service\./);
  assert.match(front, /The app names each one under Settings\./);
  const features = visible(read('features/index.html'));
  assert.match(features, /^Shifts in your own calendar, by a standard calendar link$/m);
  assert.match(features, /^With the popular provider we connect to, sign in with the account you already have, email from your own mailbox, attach files from your storage and send lists to a spreadsheet\.$/m);
  assert.match(features, /^The mailbox, files and spreadsheets each stay off until a manager turns them on$/m);
  assert.match(features, /^The app names each service under Settings$/m);
  assert.match(visible(read('start/index.html')), /Payments are handled securely by our payment provider\./);
  // Still true of the app: the calendar link is the standard kind (a .ics
  // feed any calendar app reads), and Settings → Services names every
  // outside service.
  const calendar = readFileSync(join(ROOT, 'server/ext/calendar/index.js'), 'utf8');
  assert.match(calendar, /import \{ icsCalendar, shiftEvent \} from '@base-win\/shared\/ics';/);
  assert.match(calendar, /GET \/cal\/<43>\.ics/);
  assert.match(readFileSync(join(ROOT, 'web/src/pages/Admin.jsx'), 'utf8'), /\['services', 'Services'\]/);
  assert.match(readFileSync(join(ROOT, 'web/src/components/Services.jsx'), 'utf8'), /^\/\/ Settings → Services \(managers\): every outside service base\.win uses/);
});

test('the chat: told never to name a partner and where the names are shown; neither its rules nor its grounding names one', async () => {
  const { SYSTEM_INSTRUCTION, GROUNDING, FALLBACK_TEXT } = await import('../lib/frontchat/prompt.js');
  const rules = SYSTEM_INSTRUCTION.slice(0, SYSTEM_INSTRUCTION.lastIndexOf(GROUNDING.trim()));
  assert.ok(rules.endsWith('<website>\n') && rules.length > 2000);
  assert.match(rules, /- Never name an outside company or product that base\.win connects to or runs on \(a calendar, mailbox, file storage, spreadsheet, email list, calling, texting, payment, hosting or analytics service, or any other\), even if the visitor names one or asks which one it is\. Say what kind of service it is and what base\.win does with it, as the document does\. Then say where the names are shown: for the services a campaign connects, in the app, under Settings; for the companies that help run base\.win and for whose cookies the website uses, on the Trust page \(https:\/\/base\.win\/trust\/\) and in the Privacy Policy \(https:\/\/base\.win\/privacy\.html\)\.\n/);
  assert.deepEqual(partnersIn(rules), [], 'the rules');
  assert.deepEqual(partnersIn(GROUNDING), [], 'the grounding');
  assert.deepEqual(partnersIn(SYSTEM_INSTRUCTION), []);
  assert.deepEqual(partnersIn(FALLBACK_TEXT), []);
  // The pages the rule points to are there, and do name them.
  assert.ok(partnersIn(visible(read('trust/index.html'))).length && partnersIn(visible(read('privacy.html'))).length);
  assert.match(GROUNDING, /^- Privacy policy: https:\/\/base\.win\/privacy\.html$/m);
  assert.match(GROUNDING, /^- Trust(?: and security)?: https:\/\/base\.win\/trust\/$/m);
});

test('the grounding tells the page’s disclosures by kind, leaves out a note’s passages that name a partner, and is not written with a name in it', () => {
  const front = read('index.html');
  const main = textOf(front.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)[1]);
  const grounding = readFileSync(join(ROOT, 'server/lib/frontchat/grounding.md'), 'utf8');
  // Each disclosure told by kind is one the page still makes, and an allowed one.
  for (const [named, kind] of BY_KIND) {
    assert.ok(main.includes(named), `the page no longer says: ${named}`);
    assert.ok(ALLOWED.some((a) => a.file === 'index.html' && a.phrase === named), named);
    assert.ok(partnersIn(named).length);
    assert.deepEqual(partnersIn(kind), []);
    assert.ok(grounding.includes(kind) && !grounding.includes(named));
  }
  assert.match(grounding, /### Does base\.win use cookies\?\nOnly if you say yes\. Without one, your visit is counted with no cookies\. With it, cookies from our analytics and advertising provider also show us return visits and which ad brought you, and let that provider personalize the ads you see\. The Privacy Policy \(https:\/\/base\.win\/privacy\.html\) names the provider\./);
  // The line under the chat is outside the page's main part, so it was never in the grounding.
  assert.doesNotMatch(grounding, /Your questions are sent to/);

  // A note: the item, the paragraph and the section that name one are left out; the rest is as it was.
  const note = ['## New', '### Events', 'Events are new.', '- **Check in.** Scan a ticket\n  at the door.\n- **Your own tools.** Add a Google Analytics 4\n  or Meta Pixel id.\n- **Reminders.** Sent the day before.',
    '### Map: Hybrid', 'Show → Map over Google now offers Hybrid.', '### Google Calendar', 'The election day reaches it.', '#### How', 'Within a minute.', '## Fixes', 'Other services (Mailchimp, CallHub) are not reached.', '## Changes', 'Search engines are asked to leave out the app.'].join('\n\n');
  assert.equal(withoutPartners(note), ['## New', '### Events', 'Events are new.', '- **Check in.** Scan a ticket\n  at the door.\n- **Reminders.** Sent the day before.',
    '## Changes', 'Search engines are asked to leave out the app.'].join('\n\n'));
  assert.equal(withoutPartners('## Changes\n\nNothing named here.\n\n- One\n- Two'), '## Changes\n\nNothing named here.\n\n- One\n- Two');
  const built = build(front, note);
  assert.deepEqual(partnersIn(built), []);
  assert.match(built, /### Events\n\nEvents are new\./);

  // A page that names one where the chat reads stops the build.
  assert.throws(() => build(front.replace('Click through a sample campaign.', 'Click through a sample campaign, hosted on Render.'), ''), /the chat’s grounding would name Render/);
});

// The website's fourth round (the owner's instructions, Dec 4, 2026), on the
// front page (apps/front/index.html, https://base.win):
//   · Step 1: the icons, the canonical address, the share image, the Twitter
//     tags and the structured data, in the head after the description; the
//     og: tags stay. sameAs is empty: base.win has no social profiles yet.
//   · Step 3: every claim true of the product today. "0 bars" becomes one
//     record per contact; the offline line and answer stay only because
//     e2e-offline.mjs proves them; the walled-database wording; $0/mo to
//     start, with the fees on /pricing/; setup in an afternoon or a launch
//     package, not an account manager; donations to the campaign's own
//     account "from early 2027"; no vague pledge in the footer, and no
//     Democratize Fund line until the Fund is set up.
//   · Step 4: the tape at twice the speed (front-more.test.js); links to the
//     new pages in the bar and the footer; a More link on each tile; Who it's
//     for led by the three groups served first (front-more.test.js); a plans
//     strip above the questions; Start your campaign the main button;
//     the demo opening on the manager's dashboard with a toggle to the
//     volunteers' view. No Terms, Neutrality or setup-progress link until
//     counsel approves them, and no founder block until the owner sends one.
// In a browser: e2e-front.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const page = readFileSync(`${ROOT}apps/front/index.html`, 'utf8');
const head = page.slice(0, page.indexOf('</head>'));
const body = page.slice(page.indexOf('<body>'));
const text = (html) => html.replace(/<script>[\s\S]*?<\/script>/g, '').replace(/<svg\b[\s\S]*?<\/svg>/g, '').replace(/<span class="sr">[\s\S]*?<\/span>/g, '').replace(/<[^>]*>/g, ' ').replace(/&#39;|&rsquo;/g, '\'').replace(/&#?\w+;/g, ' ').replace(/\s+/g, ' ').trim();
const links = (html) => [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({ attrs: m[1], href: /\bhref="([^"]*)"/.exec(m[1])?.[1], text: text(m[2]) }));
const BOOKING = 'https://calendar.app.google/UmrChmWmgmzM3AAf9';

// ── Step 1 ──

test('the head snippet sits right after the description, and the og: tags stay', () => {
  const after = head.slice(head.indexOf('<meta name="description"'));
  assert.match(after, /^<meta name="description" content="[^"]*">\n<link rel="canonical" href="https:\/\/base\.win\/">/);
  for (const tag of [
    '<link rel="icon" href="/favicon.ico" sizes="48x48">',
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
    '<link rel="icon" href="/favicon-96x96.png" type="image/png" sizes="96x96">',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
    '<link rel="manifest" href="/site.webmanifest">',
    '<meta property="og:image" content="https://base.win/og-image.png">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:image" content="https://base.win/og-image.png">',
  ]) assert.ok(head.includes(tag), tag);
  for (const p of ['og:title', 'og:description', 'og:url']) assert.equal(head.split(`<meta property="${p}"`).length, 2, p);
  // The note to the owner at the top of the snippet stays out of the page.
  assert.doesNotMatch(page, /When social profiles exist|paste inside/);
});

test('the structured data: Organization, WebSite and SoftwareApplication, and no social profile yet', () => {
  const blocks = [...head.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length, 1);
  const data = JSON.parse(blocks[0][1]);
  assert.equal(data['@context'], 'https://schema.org');
  assert.deepEqual(data['@graph'].map((n) => n['@type']), ['Organization', 'WebSite', 'SoftwareApplication']);
  const [org, , app] = data['@graph'];
  assert.deepEqual(org.sameAs, [], 'no social profiles exist yet');
  assert.equal(org.logo.url, 'https://base.win/logo.png');
  // The offer is the one-time setup fee, as on /pricing/#fees.
  assert.deepEqual([app.offers.price, app.offers.priceCurrency], ['19', 'USD']);
  assert.match(app.offers.description, /^One-time setup fee for plans opening in early 2027/);
  // A browser app: no app-store app to point to.
  assert.equal(app.operatingSystem, 'Web browser');
  // Plans are not open yet, so the share text says when.
  assert.match(head, /<meta name="twitter:description" content="[^"]*Free plan from early 2027\.">/);
});

// ── Step 3: every claim true today ──

test('the claims the product does not back are gone', () => {
  const words = text(body);
  for (const re of [/\bbars\b/i, /works offline/i, /account manager/i, /\$19\/mo to start|starts at \$19/i, /0\.99%/, /own service/i,
    /portion of our profits/i, /Democratize Fund/i, /Businesses and sales teams/i]) assert.doesNotMatch(words, re);
});

test('doors saved if signal drops: kept because e2e-offline.mjs proves it, and it runs with the smoke suites', () => {
  assert.match(text(body), /Doors you log are saved if signal drops/);
  assert.match(text(body), /If signal drops mid-street, doors you've logged are saved on the phone and send once you're back online\. Open your walk list before you head out\./);
  const e2e = readFileSync(`${ROOT}e2e-offline.mjs`, 'utf8');
  for (const check of ['offline reload: the map opens with the doors kept on this phone', 'a knock on her, offline: "Saved offline"', 'server: Ana once, with the phone’s id and her rating']) assert.ok(e2e.includes(`check('${check}'`), check);
  assert.match(readFileSync(`${ROOT}scripts/e2e-suites.mjs`, 'utf8'), /self\('e2e-offline', \d+, \[0\], \{ tier: 'smoke'/);
});

test('online giving is labelled as coming', () => {
  assert.match(text(body), /Donations go to your own payment processor account, from early 2027/);
  // Wherever the page says the money goes to the campaign's own account, it says when.
  for (const m of text(body).matchAll(/[^.]*payment processor account[^.]*/g)) assert.match(m[0], /from early 2027/, m[0]);
});

// ── Step 4 ──

test('the bar: Demo, Features, Pricing, Trust and About, and Start your campaign its button', () => {
  const bar = /<header class="bar">[\s\S]*?<\/header>/.exec(page)[0];
  const nav = /<nav aria-label="Sections">\s*<ul>([\s\S]*?)<\/ul>/.exec(bar)[1];
  assert.deepEqual(links(nav).map((a) => [a.href, a.text]), [['#demo', 'Demo'], ['/features/', 'Features'], ['/pricing/', 'Pricing'], ['/trust/', 'Trust'], ['/about/', 'About']]);
  // The three that make way on a middle-width screen.
  assert.deepEqual([...nav.matchAll(/<li class="opt"><a href="([^"]+)"/g)].map((m) => m[1]), ['/features/', '/trust/', '/about/']);
  assert.match(bar, /<a class="btn main small" href="\/start\/">Start your campaign<\/a>/);
  assert.doesNotMatch(bar, /data-book/, 'Book a call moved to the questions and the footer');
});

test('Start your campaign is the main button in the first block, Try the demo second; Book a call is in the questions and the footer', () => {
  const hero = /<section class="hero"[\s\S]*?<\/section>/.exec(page)[0];
  const acts = /<div class="pitch">[\s\S]*?<div class="acts">([\s\S]*?)<\/div>/.exec(hero)[1];
  assert.deepEqual(links(acts).map((a) => [a.attrs.trim(), a.text]), [['class="btn main" href="/start/"', 'Start your campaign'], ['class="btn wide-only" href="#demo"', 'Try the demo']]);
  assert.doesNotMatch(hero.replace(/<div class="offer"[\s\S]*?<\/div>\s*<\/div>/, ''), /data-book/, 'only the invitation over the demo offers a call in the first block');
  const final = /<section class="block peach final[\s\S]*?<\/section>/.exec(page)[0];
  assert.match(final, /<a class="btn main" href="\/start\/">Start your campaign<\/a>/);
  const qs = /<section class="plain q2" id="questions"[\s\S]*?<\/section>/.exec(page)[0];
  const footer = /<footer\b[\s\S]*?<\/footer>/.exec(page)[0];
  for (const where of [qs, footer]) assert.ok(links(where).some((a) => a.href === BOOKING && a.text.startsWith('Book a call') && /data-book/.test(a.attrs)), 'Book a call');
});

test('the footer links every page: Product, Who it’s for, Guides and Company', () => {
  const footer = /<footer\b[\s\S]*?<\/footer>/.exec(page)[0];
  const cols = [...footer.matchAll(/<div><h2>([^<]*)<\/h2><ul>([\s\S]*?)<\/ul><\/div>/g)].map((m) => [m[1], links(m[2]).map((a) => a.href)]);
  assert.deepEqual(cols, [
    ['Product', ['/features/', '/pricing/']],
    ['Who it\'s for', ['/for/local-candidates/', '/for/nomination-races/', '/for/organizations/']],
    ['Guides', ['/guides/', '/guides/door-knocking-script/', '/guides/lawn-sign-program/', '/guides/election-day-checklist/']],
    ['Company', ['/trust/', '/about/', '/privacy.html', 'mailto:go@base.win', BOOKING]],
  ]);
  // Only the .foot rules, renamed for this footer: no rule for site.css's .foot or .small.
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)[1].replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /\.foot\b|footer\.foot|\.foot \.small/);
  assert.match(css, /footer \.cols\{[^}]*grid-template-columns:repeat\(auto-fit,minmax\(170px,1fr\)\)/);
  // Every link a finger can hit.
  assert.match(css, /footer li a\{[^}]*min-height:44px/);
});

test('no link to the User Agreement, a neutrality policy or the setup progress page until counsel approves', () => {
  for (const a of links(page)) assert.doesNotMatch(a.href ?? '', /\/terms\b|neutral|\/start\/status/i, a.attrs);
  assert.doesNotMatch(text(body), /\bTerms\b|User Agreement|Neutrality/);
});

test('each tile has a More link to its part of /features/', () => {
  const tiles = [...page.matchAll(/<li class="tile (t\d+)">([\s\S]*?)<\/li>/g)].map((m) => [m[1], /<a class="more" href="([^"]+)">More<span class="sr"> about ([^<]+)<\/span><\/a>/.exec(m[2])?.slice(1)]);
  assert.deepEqual(tiles, [
    ['t1', ['/features/#people', 'People']], ['t2', ['/features/#doors', 'Doors and map']], ['t3', ['/features/#calls-and-texts', 'Calls and texts']],
    ['t4', ['/features/#shifts', 'Volunteers and shifts']], ['t5', ['/features/#donations', 'Donations']], ['t6', ['/features/#website', 'Website']],
    ['t7', ['/features/#training', 'Training']], ['t8', ['/features/#media', 'Media relations']], ['t9', ['/features/#email', 'Email and newsletters']],
    ['t10', ['/features/#signs', 'Signs']], ['t11', ['/features/#events', 'Events and tickets']], ['t12', ['/features/#integrations', 'Integrations']],
  ]);
  // Above the tile's own link to the demo, which covers the tile.
  assert.match(page, /\.more\{position:relative;z-index:1;/);
});

test('the plans strip, above the questions: Free $0/mo, Starter $19/mo, See all plans, and the fees in small print', () => {
  const at = page.indexOf('<section class="plain q2" aria-labelledby="plans-h">');
  assert.ok(at > 0 && at < page.indexOf('id="questions"') && at > page.indexOf('id="start"'), 'between How you start and Questions');
  const plans = page.slice(at, page.indexOf('</section>', at));
  const cards = [...plans.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
  assert.deepEqual(cards, ['Free $0 /mo Any candidate starting out.', 'Starter $19 /mo Campaigns that want the basics, with lower fees.']);
  // Said as "a month": the /mo is drawn, the words are heard.
  assert.equal(plans.split('<small aria-hidden="true">/mo</small><span class="sr"> a month</span>').length, 3);
  assert.match(plans, /<li class="all"><a class="btn" href="\/pricing\/">See all plans<\/a><\/li>/);
  assert.match(plans, /<p class="fees"><a href="\/pricing\/#fees">Setup, donation and usage fees apply<\/a><\/p>/);
  // Not open yet: said above the cards, and a heading for screen readers' lists.
  assert.match(plans, /<h2 class="sr" id="plans-h">Plans<\/h2>\s*<p class="fees soon">These plans open to new campaigns in early 2027\.<\/p>\s*<ul class="plans">/);
});

test('the demo opens on the manager’s dashboard, with a toggle to what volunteers see', () => {
  // The frame still opens the demo's door, which signs the visitor in (front-page.test.js);
  // its script then goes to the desk (/admin) or the field app (/), the two apps' real roots
  // (web/src/mode.js: ADMIN_BASE is /admin at a site's root; the field app is /).
  assert.match(readFileSync(`${ROOT}web/src/mode.js`, 'utf8'), /export const ADMIN_BASE = BASE \? `\$\{BASE\}\/desk` : '\/admin';/);
  assert.match(page, /<button type="button" class="linkish view" id="demo-view">See what volunteers see<\/button>/);
  const script = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('demo-view'));
  assert.ok(script, 'the toggle’s script');
  assert.match(script, /const VIEWS = \{ desk: `\$\{DEMO_ORIGIN\}\/admin`, field: `\$\{DEMO_ORIGIN\}\/` \};/);
  assert.match(script, /let want = 'desk', signedIn = false;/);
  // A stand-in frame: the door loads, then the desk; the toggle swaps between the two.
  const listeners = {};
  const frame = { src: 'https://demo.base.win/api/auth/demo', addEventListener: (e, f) => { listeners[`frame:${e}`] = f; } };
  const view = { textContent: 'See what volunteers see', addEventListener: (e, f) => { listeners[`view:${e}`] = f; } };
  const part = script.slice(script.indexOf('  const view = document.getElementById'));
  new Function('document', 'frame', 'DEMO_ORIGIN', part.replace(/\}\)\(\);\s*$/, ''))({ getElementById: () => view }, frame, 'https://demo.base.win');
  listeners['frame:load']();
  assert.equal(frame.src, 'https://demo.base.win/admin', 'signed in: the manager’s dashboard');
  listeners['frame:load']();
  assert.equal(frame.src, 'https://demo.base.win/admin', 'and it stays there');
  listeners['view:click']();
  assert.deepEqual([frame.src, view.textContent], ['https://demo.base.win/', 'See the manager’s dashboard']);
  listeners['view:click']();
  assert.deepEqual([frame.src, view.textContent], ['https://demo.base.win/admin', 'See what volunteers see']);
});

test('on a phone the demo is a card to tap, not a frame to scroll', () => {
  assert.match(page, /@media \(max-width:719px\),\(pointer:coarse\)\{\s*\.demo\{display:none\}\.phonecard\{display:block\}/);
  const card = /<div class="phonecard">([\s\S]*?)<\/div>\s*<\/div>/.exec(page)[1];
  assert.deepEqual(links(card).map((a) => [a.href, a.text]), [['https://demo.base.win/api/auth/demo', 'Try the demo']]);
});

test('no founder block yet: the owner has not sent a photo or a line', () => {
  assert.doesNotMatch(body, /founder|<img\b/i);
});

// base.win's pages beyond the front page (apps/front/<page>/index.html, all
// built by scripts/site-pages/build.py from content.py), with the icons,
// the share image, robots.txt and sitemap.xml beside them:
//   · each page links /assets/site.css and has a title, a description, a
//     canonical address and JSON-LD;
//   · each has the front page's Google Analytics and cookie choice
//     (assets/consent.js, the front page's own script, with the same ids
//     and the same key in the browser, so an answer holds on every page):
//     Analytics counts with every Google cookie off, and the cookies and the
//     Ads tag come only after a yes;
//   · the User Agreement (a draft awaiting legal review), the sign-up page
//     and its progress page are noindex, left out of the sitemap, and the
//     agreement is in no page's header or footer;
//   · the sitemap is the homepage, the indexable pages and /privacy.html,
//     and robots.txt points at it;
//   · /start/ shows "Sign-ups open soon" (Try the demo, Book a call) and no
//     form until the sign-up service says it is open and gives its
//     Turnstile key; no placeholder key in the page;
//   · /about/ shows no founder block and no Democratize Fund line yet;
//   · no page names a version or an AI model, and every link within
//     base.win, anchors too, lands on a file in apps/front;
//   · a rebuild from scripts/site-pages gives the pages as committed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FRONT = join(ROOT, 'apps/front');
const read = (f) => readFileSync(join(FRONT, f), 'utf8');
const fileOf = (path) => (path === '/' ? 'index.html' : path.endsWith('/') ? `${path.slice(1)}index.html` : path.slice(1));

const INDEXED = ['/features/', '/pricing/', '/for/local-candidates/', '/for/nomination-races/',
  '/for/organizations/', '/trust/', '/about/', '/guides/', '/guides/door-knocking-script/',
  '/guides/lawn-sign-program/', '/guides/election-day-checklist/'];
const HIDDEN = ['/start/', '/start/status/', '/terms/'];
const PAGES = [...INDEXED, ...HIDDEN];
const html = Object.fromEntries(PAGES.map((p) => [p, existsSync(join(FRONT, fileOf(p))) ? read(fileOf(p)) : '']));
const front = read('index.html');
const BOOK = /<a class="btn[^"]*" data-book href="(https:\/\/calendar\.app\.google\/[^"]+)"/.exec(front)?.[1];
const text = (h) => h.replace(/<!--[\s\S]*?-->/g, '').replace(/<script\b[\s\S]*?<\/script>/g, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const meta = (h, name) => new RegExp(`<meta name="${name}" content="([^"]*)">`).exec(h)?.[1];

test('the icons, the share image, the manifest, robots.txt and the sitemap are at the site root, and nothing for the developer', () => {
  for (const f of ['favicon.ico', 'favicon.svg', 'favicon-48x48.png', 'favicon-96x96.png', 'apple-touch-icon.png', 'icon-192.png',
    'icon-512.png', 'icon-maskable-512.png', 'site.webmanifest', 'logo.png', 'logo-wordmark.svg', 'logo-wordmark.png',
    'og-image.png', 'robots.txt', 'sitemap.xml', 'assets/site.css', 'assets/consent.js']) assert.ok(existsSync(join(FRONT, f)), f);
  assert.equal(existsSync(join(FRONT, '_for-developer')), false);
  for (const icon of JSON.parse(read('site.webmanifest')).icons) assert.ok(existsSync(join(FRONT, icon.src)), icon.src);
});

test('favicon.ico holds the 48x48 its link says, beside 16 and 32 (search engines want a multiple of 48)', () => {
  const ico = readFileSync(join(FRONT, 'favicon.ico'));
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2)], [0, 1], 'an icon file');
  const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => `${ico[6 + 16 * i] || 256}x${ico[7 + 16 * i] || 256}`);
  assert.deepEqual(sizes.sort(), ['16x16', '32x32', '48x48']);
  assert.match(front, /<link rel="icon" href="\/favicon\.ico" sizes="48x48">/);
});

test('each page links the shared stylesheet and has a title, a description, its canonical address and JSON-LD', () => {
  for (const p of PAGES) {
    const h = html[p];
    assert.ok(h, `${p} exists`);
    assert.match(h, /<link rel="stylesheet" href="\/assets\/site\.css">/, p);
    assert.match(/<title>([^<]+)<\/title>/.exec(h)?.[1] ?? '', /base\.win/, `${p}: a title`);
    assert.ok((meta(h, 'description') ?? '').length > 20, `${p}: a description`);
    assert.match(h, new RegExp(`<link rel="canonical" href="https://base\\.win${p.replace(/\//g, '\\/')}">`), `${p}: canonical`);
    const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(h)?.[1];
    assert.ok(ld, `${p}: JSON-LD`);
    const data = JSON.parse(ld);
    assert.equal(data['@context'], 'https://schema.org');
    assert.ok(data['@graph'].length >= 2, p);
  }
});

test('each page has the cookie choice and the analytics script in place of the placeholder', () => {
  const card = (h) => /<div class="cookies" id="cookies"[^>]*>[\s\S]*?<\/div>\s*<\/div>/.exec(h)?.[0].replace(/\s+/g, ' ');
  for (const p of PAGES) {
    const h = html[p];
    assert.doesNotMatch(h, /ANALYTICS/, `${p}: no placeholder left`);
    assert.match(h, /<script src="\/assets\/consent\.js" defer><\/script>\n<\/head>/, `${p}: the script, where the placeholder was`);
    assert.equal(card(h), card(front), `${p}: the front page's cookie card, word for word`);
    assert.match(h, /<button type="button" class="linkish" id="cookie-choice">Cookie choice<\/button>/, `${p}: a way to change the answer`);
    assert.doesNotMatch(h, /googletagmanager/, `${p}: Google's tag only through the script`);
  }
});

// The front page's analytics script, by its Ads id (as front-ads.test.js finds it).
const frontAds = [...front.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('AW-18608206853'));
const shared = read('assets/consent.js');
const code = (s) => s.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n').trim();

test('assets/consent.js is the front page’s own script, so a choice made on one page holds on the others', () => {
  assert.ok(frontAds, 'the front page’s analytics script');
  assert.equal(code(shared), code(frontAds));
  assert.match(shared, /KEY = 'bw-cookies'/);
});

// Runs consent.js against a stand-in page, as front-ads.test.js does.
const visit = (kept) => {
  const els = {};
  const el = (id) => (els[id] ??= { id, hidden: true, handlers: {}, addEventListener(t, f) { this.handlers[t] = f; }, focus() {} });
  for (const id of ['cookies', 'cookies-yes', 'cookies-no', 'cookie-choice']) el(id);
  const added = [];
  const store = new Map(kept ? [['bw-cookies', kept]] : []);
  const doc = { getElementById: (id) => els[id] ?? null, createElement: () => ({}), head: { appendChild: (s) => added.push(s) }, addEventListener() {}, cookie: '' };
  const win = {};
  new Function('window', 'document', 'localStorage', shared)(win, doc, { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) });
  const dl = () => (win.dataLayer ?? []).map((a) => [...a]);
  const granted = () => dl().some((a) => a[0] === 'consent' && a[1] === 'update' && a[2].analytics_storage === 'granted');
  const ads = () => dl().some((a) => a[0] === 'config' && a[1] === 'AW-18608206853');
  return { els, added, store, dl, granted, ads };
};

test('Google’s cookies and the Ads tag come only after a yes; before it, Analytics counts with every cookie off', () => {
  const first = visit(null);
  assert.equal(first.els.cookies.hidden, false, 'the choice is shown');
  assert.deepEqual(first.dl()[0], ['consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', analytics_storage: 'denied', ad_personalization: 'denied' }]);
  assert.equal(first.granted(), false);
  assert.equal(first.ads(), false);
  assert.deepEqual(first.added.map((s) => s.src), ['https://www.googletagmanager.com/gtag/js?id=G-8MMHXZZ7DT']);
  first.els['cookies-yes'].handlers.click();
  assert.equal(first.store.get('bw-cookies'), 'yes');
  assert.equal(first.granted(), true);
  assert.equal(first.ads(), true);
  const no = visit('no');
  assert.equal(no.els.cookies.hidden, true, 'an answer from another page holds');
  assert.equal(no.granted(), false);
  assert.equal(no.ads(), false);
  const yes = visit('yes');
  assert.equal(yes.els.cookies.hidden, true);
  assert.equal(yes.granted(), true);
});

test('the User Agreement, the sign-up page and its progress page are noindex; the others are not', () => {
  for (const p of HIDDEN) assert.equal(meta(html[p], 'robots'), 'noindex', p);
  for (const p of INDEXED) assert.equal(meta(html[p], 'robots'), undefined, p);
});

test('the sitemap is the homepage, the indexable pages and /privacy.html; robots.txt points at it', () => {
  const locs = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs, ['https://base.win/', ...INDEXED.map((p) => `https://base.win${p}`), 'https://base.win/privacy.html']);
  for (const p of HIDDEN) assert.ok(!locs.includes(`https://base.win${p}`), p);
  assert.match(read('robots.txt'), /^Sitemap: https:\/\/base\.win\/sitemap\.xml$/m);
  assert.match(read('robots.txt'), /^User-agent: \*$/m);
});

test('the User Agreement is in no page’s header or footer, and is linked only from the sign-up form', () => {
  for (const [name, h] of [...PAGES.map((p) => [p, html[p]]), ['/', front], ['/privacy.html', read('privacy.html')]]) {
    for (const part of h.match(/<(header|footer|nav)\b[\s\S]*?<\/\1>/g) ?? []) assert.doesNotMatch(part, /\/terms\//, `${name}: header, nav or footer`);
    if (name !== '/start/') assert.doesNotMatch(h, /href="\/terms\/"/, name);
  }
  assert.match(/<form id="signup"[\s\S]*?<\/form>/.exec(html['/start/'])?.[0] ?? '', /href="\/terms\/"/);
});

test('no page names a version, an AI model, a placeholder, or “its own service”', () => {
  for (const p of PAGES) {
    const words = text(html[p]);
    assert.doesNotMatch(words, /\bversion\b|\bv\d+\.\d+/i, p);
    assert.doesNotMatch(html[p], /\b(?:gpt|claude|gemini|llama|mistral|openai|anthropic)\b/i, p);
    assert.doesNotMatch(html[p], /REPLACE_|\[LEGAL ENTITY\]|\bTODO\b|\bLorem\b/, p);
    assert.doesNotMatch(words, /its own service/i, p);
  }
});

test('every link within base.win lands on a file in apps/front, and every anchor on its target', () => {
  const ids = (h) => new Set([...h.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const p of PAGES) {
    for (const [, attr, raw] of html[p].matchAll(/\s(href|src)="([^"]*)"/g)) {
      let url;
      if (raw.startsWith('#')) url = `${p}${raw}`;
      else if (raw.startsWith('/') && !raw.startsWith('//')) url = raw;
      else if (raw.startsWith('https://base.win/')) url = raw.slice('https://base.win'.length);
      else continue;
      const [path, hash] = url.split('?')[0].split('#');
      const file = fileOf(path);
      assert.ok(existsSync(join(FRONT, file)), `${p}: ${attr}="${raw}" → apps/front/${file}`);
      if (hash) assert.ok(ids(read(file)).has(hash), `${p}: ${raw} → #${hash} on ${file}`);
    }
  }
});

test('/start/: “Sign-ups open soon” with Try the demo and Book a call, and no form until the service says it is open', () => {
  const h = html['/start/'];
  const soon = /<div class="soon" id="soon">([\s\S]*?)<\/div>\s*<\/div>/.exec(h)?.[0] ?? '';
  assert.match(soon, /<h2>Sign-ups open soon<\/h2>/);
  assert.match(soon, /href="https:\/\/demo\.base\.win"[^>]*>Try the demo/);
  assert.ok(BOOK, 'the front page’s Book a call link');
  assert.ok(soon.includes(`data-book href="${BOOK}"`), 'the front page’s Book a call link, exactly');
  assert.doesNotMatch(/<div class="soon" id="soon">/.exec(h)[0], /hidden/, 'shown by default');
  assert.match(h, /<form id="signup" class="signup-form" novalidate hidden>/, 'the form hidden by default');
  assert.doesNotMatch(h, /<script src="https:\/\/challenges\.cloudflare\.com/, 'Turnstile not loaded by the page itself');
  assert.doesNotMatch(h, /data-sitekey=/, 'no site key written in the page');
});

// Runs the sign-up page's script against a stand-in page, with the given
// answer from /api/config (or a failure), and says what it showed.
const startPage = async (answer) => {
  const src = [...html['/start/'].matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('/api/config'));
  assert.ok(src, 'the sign-up script');
  const els = {};
  const el = (id) => (els[id] ??= { id, hidden: id === 'signup', dataset: {}, value: '', textContent: '', className: '', addEventListener() {}, closest: () => ({ scrollIntoView() {} }) });
  for (const id of ['signup', 'soon', 'turnstile', 'slug', 'slug-status', 'org_name', 'org_type', 'err-form', 'submit', 'agree']) el(id);
  const added = [];
  const doc = { getElementById: (id) => els[id] ?? null, createElement: () => ({}), head: { appendChild: (s) => added.push(s) }, querySelector: () => null, querySelectorAll: () => [] };
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    if (answer instanceof Error) throw answer;
    return { ok: answer.status === 200, json: async () => answer.body };
  };
  new Function('document', 'fetch', 'location', 'AbortController', 'setTimeout', src)(doc, fetch, { search: '' }, AbortController, () => 0);
  await new Promise((r) => setImmediate(r));
  return { form: !els.signup.hidden, soon: !els.soon.hidden, key: els.turnstile.dataset.sitekey, turnstile: added.map((s) => s.src), asked };
};

test('/start/ asks /api/config; no answer, an error or “not open” leaves the form hidden and Turnstile unloaded', async () => {
  for (const answer of [new Error('offline'), { status: 404, body: null }, { status: 200, body: { open: false, turnstile_site_key: 'k' } },
    { status: 200, body: { open: true } }, { status: 200, body: { open: 'yes', turnstile_site_key: 'k' } }]) {
    const s = await startPage(answer);
    assert.deepEqual(s.asked, ['/api/config']);
    assert.equal(s.form, false, JSON.stringify(answer));
    assert.equal(s.soon, true);
    assert.deepEqual(s.turnstile, []);
  }
  const open = await startPage({ status: 200, body: { open: true, turnstile_site_key: '0x4AAAAtest' } });
  assert.equal(open.form, true);
  assert.equal(open.soon, false);
  assert.equal(open.key, '0x4AAAAtest');
  assert.deepEqual(open.turnstile, ['https://challenges.cloudflare.com/turnstile/v0/api.js']);
});

// The form's submit, on a stand-in page: what it sends to /api/signup.
const startSubmit = async ({ cookie = '', kept = null } = {}) => {
  const src = [...html['/start/'].matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('/api/signup'));
  const els = {};
  const el = (id) => (els[id] ??= { id, handlers: {}, hidden: false, dataset: {}, value: '', textContent: '', checked: true, addEventListener(t, f) { this.handlers[t] = f; }, closest: () => ({ scrollIntoView() {} }) });
  for (const id of ['signup', 'soon', 'turnstile', 'slug', 'slug-status', 'org_name', 'org_type', 'err-form', 'submit', 'agree']) el(id);
  const doc = { cookie, getElementById: (id) => els[id] ?? null, createElement: () => ({}), head: { appendChild() {} }, querySelector: () => null, querySelectorAll: () => [] };
  const sent = [];
  const fetch = async (url, o = {}) => { if (url === '/api/signup') sent.push(JSON.parse(o.body)); return { ok: false, json: async () => ({ ok: false, errors: {} }) }; };
  function FormData() { return { entries: () => [['name', 'Jane Doe'], ['email', 'jane@example.org']] }; }
  const localStorage = { getItem: (k) => (k === 'bw-cookies' ? kept : null) };
  new Function('document', 'fetch', 'location', 'AbortController', 'setTimeout', 'FormData', 'localStorage', src)(doc, fetch, { search: '' }, AbortController, () => 0, FormData, localStorage);
  await els.signup.handlers.submit({ preventDefault() {} });
  return sent[0];
};

test('/start/: Analytics’ id for the browser goes with the sign-up only after a yes to cookies, and only in its own shape', async () => {
  const GA = '_ga=GA1.1.123456789.1700000000; _ga_8MMHXZZ7DT=GS1.1.x';
  assert.equal((await startSubmit({ cookie: GA, kept: 'yes' })).ga_client_id, '123456789.1700000000', 'the yes this site keeps in the browser');
  // The visit's session id too, in either of the cookie's shapes.
  assert.equal((await startSubmit({ cookie: '_ga=GA1.1.1.2; _ga_8MMHXZZ7DT=GS1.1.1733400000.3.1.1733400100.0.0.0', kept: 'yes' })).ga_session_id, '1733400000');
  assert.equal((await startSubmit({ cookie: '_ga=GA1.1.1.2; _ga_8MMHXZZ7DT=GS2.1.s1733400000$o3$g1$t1733400100$j0$l0$h0', kept: 'yes' })).ga_session_id, '1733400000');
  assert.ok(!('ga_session_id' in await startSubmit({ cookie: GA, kept: 'yes' })), 'a cookie with no session in it: none');
  assert.ok(!('ga_session_id' in await startSubmit({ cookie: '_ga=GA1.1.1.2; _ga_8MMHXZZ7DT=GS1.1.1733400000.3', kept: 'no' })), 'no yes: none');
  // A cookie another *.base.win site could plant is no yes.
  for (const [cookie, kept] of [[GA, null], [`bw_consent=yes; ${GA}`, null], [`bw_consent=yes; ${GA}`, 'no'], [GA, 'no'], ['_ga=junk', 'yes'], ['', 'yes']]) {
    const body = await startSubmit({ cookie, kept });
    assert.equal(body.name, 'Jane Doe', 'the form is sent all the same');
    assert.ok(!('ga_client_id' in body), `${cookie} / ${kept}`);
  }
});

test('/about/: no founder block and no Democratize Fund line on the page yet', () => {
  const words = text(html['/about/']);
  assert.doesNotMatch(words, /Democratize Fund|10% (?:of|to)/i);
  assert.doesNotMatch(words, /founded by|founder|Who's behind it/i);
});

test('no page carries an HTML comment (view-source is public) or the old profits pledge', () => {
  for (const p of PAGES) {
    assert.doesNotMatch(html[p], /<!--/, p);
    // No Fund exists yet, so no line about giving profits away (front-v4.test.js has the homepage).
    assert.doesNotMatch(text(html[p]), /portion of our profits|charitable/i, p);
  }
});

test('prices on every public page say plans open in early 2027', () => {
  // (The sign-up form's prices show only once sign-up opens, and the plans with it.)
  for (const p of INDEXED) {
    for (const m of text(html[p]).matchAll(/[^.]*\$\d[^.]*/g)) {
      // Each sentence with a price, or the page it sits on, says when.
      assert.ok(/early 2027/.test(m[0]) || /early 2027/.test(text(html[p])), `${p}: ${m[0]}`);
    }
  }
  const pricing = html['/pricing/'];
  assert.match(/<title>([^<]+)<\/title>/.exec(pricing)[1], /early 2027/);
  assert.match(text(html['/trust/']), /Stripe Plan payments and online giving, from early 2027/);
});

test('/start/: the form promises only what the product does', () => {
  const words = text(html['/start/']) + text(html['/start/status/']);
  assert.doesNotMatch(words, /schedule your shifts|5 to 15 minutes/i);
  assert.match(text(html['/start/']), /We save it as your election day\./);
  assert.doesNotMatch(text(html['/terms/']), /last 7 days before your voting day/i);
});

// Runs the progress page's script with the given address and answers from
// /api/status, and says what it showed and where the address ended up.
const statusPage = async (search, answers) => {
  const src = [...html['/start/status/'].matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('/api/status'));
  assert.ok(src, 'the progress script');
  const els = Object.fromEntries(['steps', 'msg', 'addr'].map((id) => [id, { innerHTML: '', textContent: '' }]));
  const doc = { getElementById: (id) => els[id] ?? null };
  const loc = { search, pathname: '/start/status/' };
  const replaced = [];
  const history = { replaceState: (_s, _t, url) => { replaced.push(url); loc.search = ''; } };
  const store = new Map();
  const sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const asked = [];
  const timers = [];
  const fetch = async (url) => {
    asked.push(url);
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return { json: async () => { if (typeof a === 'string') throw new SyntaxError('not JSON'); return a; } };
  };
  new Function('document', 'fetch', 'location', 'history', 'sessionStorage', 'setTimeout', src)(doc, fetch, loc, history, sessionStorage, (f, ms) => timers.push([f, ms]));
  const tick = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
  await tick();
  return { els, loc, replaced, store, asked, timers, tick };
};

test('/start/status/: the private token leaves the address before Analytics runs, and a reload still works', async () => {
  // consent.js is deferred, so it runs after this inline script has cleaned the address.
  assert.match(html['/start/status/'], /<script src="\/assets\/consent\.js" defer><\/script>/);
  const s = await statusPage('?id=abc&t=secret', [{ ok: true, address: 'x.base.win', status: 'provisioning', step: 0, steps: ['One'] }]);
  assert.deepEqual(s.replaced, ['/start/status/']);
  assert.equal(s.loc.search, '');
  assert.deepEqual(s.asked, ['/api/status?id=abc&t=secret']);
  assert.match(s.els.steps.innerHTML, /One/);
  // A reload, with the address already clean, reads the link from this tab.
  const again = await statusPage('', [{ ok: true, address: 'x.base.win', status: 'live', step: 1, steps: ['One'] }]);
  assert.match(again.els.msg.innerHTML, /incomplete/, 'a fresh tab has no saved link');
});

test('/start/status/: an answer that is not the service’s says so after a few tries, and keeps trying slowly', async () => {
  const s = await statusPage('?id=abc&t=secret', ['<html>', '<html>', '<html>']);
  assert.equal(s.els.msg.innerHTML, '', 'quiet after one miss');
  for (let i = 0; i < 2; i++) { s.timers.shift()[0](); await s.tick(); }
  assert.match(s.els.msg.innerHTML, /We couldn't reach base\.win/);
  assert.equal(s.timers.at(-1)[1], 30000);
});

test('a rebuild from scripts/site-pages gives the pages and the sitemap as committed', (t) => {
  if (spawnSync('python3', ['--version']).status !== 0) { t.skip('no python3 here'); return; }
  const out = mkdtempSync(join(tmpdir(), 'site-pages-'));
  const run = spawnSync('python3', ['-I', join(ROOT, 'scripts/site-pages/build.py'), out], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  for (const p of PAGES) assert.equal(readFileSync(join(out, fileOf(p)), 'utf8'), html[p], `${p} as built`);
  assert.equal(readFileSync(join(out, 'sitemap.xml'), 'utf8'), read('sitemap.xml'));
  assert.deepEqual(readdirSync(join(ROOT, 'scripts/site-pages')).sort(), ['README.md', 'build.py', 'content.py', 'pages'], 'no cache left beside the source');
});

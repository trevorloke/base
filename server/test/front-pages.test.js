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
//     form until the sign-up desk on hq.base.win (server/ext/start) says it
//     is open, and loads Turnstile only with the desk's key; no placeholder
//     key in the page. The form offers the demo's three kinds and the Free
//     plan only, sends the desk one of its five kinds with no cookie, keeps
//     the key to the link to set a password in the browser that paid, and
//     says nothing was charged only on the desk's word;
//   · /start/status/ follows the desk's steps, hands the link to set a
//     password only to the browser that paid, shows the desk's own words,
//     and names no number of minutes, no partner and no app;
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
import { KINDS } from '../demo/kinds/index.js';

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
  assert.match(h, /<form id="signup" class="signup-form" hidden>/, 'the form hidden by default');
  assert.doesNotMatch(h, /<script src="https:\/\/challenges\.cloudflare\.com/, 'Turnstile not loaded by the page itself');
  assert.doesNotMatch(h, /data-sitekey=/, 'no site key written in the page');
});

// The sign-up desk on hq.base.win (server/ext/start) that /start/ and its
// progress page ask, and what it says once sign-up is open.
const API = 'https://hq.base.win/start/api';
const OPEN = { open: true, mode: 'open', turnstile_site_key: null, fee: { cents: 1900, currency: 'usd' }, terms_version: '2026-12-04',
  plans: ['free'], kinds: ['candidate', 'slate', 'nomination', 'organization', 'fundraising'] };
const scriptOf = (p) => [...html[p].matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes(`const API = "${API}";`));
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
const storage = (init = {}) => {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); },
    kept: (k) => JSON.parse(m.get(k) ?? 'null'), all: () => Object.fromEntries(m),
  };
};
const optionsOf = (h, id) => [...(new RegExp(`<select id="${id}"[^>]*>([\\s\\S]*?)</select>`).exec(h)?.[1] ?? '')
  .matchAll(/<option value="([^"]*)"( selected)?>([^<]*)<\/option>/g)].map(([, value, selected, label]) => ({ value, label, selected: Boolean(selected) }));

// A stand-in for a page: each element with an id, as the page writes it
// (hidden or not, its value, its class, its first words), and whatever a
// script then does to it.
const standIn = (h) => {
  const els = {};
  const focused = [];
  const element = (id, tag, attrs = '', words = '') => ({
    id, tag, handlers: {}, dataset: {}, children: [], innerHTML: '', disabled: false, textContent: words,
    hidden: /\shidden(?=[\s>]|$)/.test(attrs),
    checked: /\schecked(?=[\s>]|$)/.test(attrs),
    value: /\svalue="([^"]*)"/.exec(attrs)?.[1] ?? '',
    className: /\sclass="([^"]*)"/.exec(attrs)?.[1] ?? '',
    addEventListener(type, f) { this.handlers[type] = f; },
    closest: () => ({ scrollIntoView() {} }),
    appendChild(child) { this.children.push(child); },
    focus() { focused.push(id); },
  });
  for (const [, tag, before, id, after, words] of h.matchAll(/<(\w+)\b([^>]*?)\sid="([^"]+)"([^>]*)>([^<]*)/g)) {
    const e = (els[id] = element(id, tag, `${before} ${after}`, words));
    if (tag === 'select') { const o = optionsOf(h, id); e.value = (o.find((x) => x.selected) ?? o[0])?.value ?? ''; }
  }
  return { els, focused, element };
};

// Runs the sign-up page's script on a stand-in page, with the desk's answer
// to /config (or a failure) and to everything else, and says what it did.
const startPage = async ({ search = '', config = { status: 200, body: OPEN }, answer = () => ({ status: 400, body: { ok: false, errors: {} } }),
  cookie = '', kept = null, tab = {}, saved = {}, token = null, filled = {} } = {}) => {
  const src = scriptOf('/start/');
  assert.ok(src, 'the sign-up script');
  const { els, focused, element } = standIn(html['/start/']);
  // What a browser filled back in before the script ran (a reload, the way
  // back), with none of the fields' events.
  for (const [id, v] of Object.entries(filled)) { if (typeof v === 'boolean') els[id].checked = v; else els[id].value = v; }
  const loaded = [];
  const doc = {
    cookie,
    getElementById: (id) => els[id] ?? null,
    createElement: (tag) => element('', tag),
    head: { appendChild: (s) => loaded.push(s.src) },
    querySelector: (sel) => (sel === '[name="cf-turnstile-response"]' && token !== null ? { value: token } : null),
    querySelectorAll: (sel) => (sel === '.err' ? Object.values(els).filter((e) => e.className.split(' ').includes('err')) : []),
  };
  const asked = [];
  const fetch = async (url, o = {}) => {
    asked.push({ url, ...o, body: o.body === undefined ? undefined : JSON.parse(o.body) });
    const path = url.startsWith(API) ? url.slice(API.length).split('?')[0] : url;
    const a = path === '/config' ? config : answer(path, asked.at(-1).body);
    if (a instanceof Error) throw a;
    return { ok: a.status === 200, status: a.status, json: async () => a.body };
  };
  const timers = [];
  const local = storage({ ...(kept === null ? {} : { 'bw-cookies': kept }), ...saved });
  const session = storage(tab);
  const went = [];
  const loc = { search, pathname: '/start/', assign: (u) => went.push(u) };
  const replaced = [];
  const history = { replaceState: (_s, _t, url) => { replaced.push(url); loc.search = url.slice(loc.pathname.length); } };
  new Function('document', 'fetch', 'location', 'history', 'AbortController', 'setTimeout', 'clearTimeout', 'localStorage', 'sessionStorage', src)(
    doc, fetch, loc, history, AbortController,
    (f, ms) => timers.push({ f, ms, on: true }), (n) => { if (timers[n - 1]) timers[n - 1].on = false; }, local, session);
  await settle();
  // Fills the form as a person would, each field's own events included.
  const pick = (values) => {
    for (const [id, v] of Object.entries(values)) {
      const e = els[id];
      assert.ok(e, id);
      if (typeof v === 'boolean') e.checked = v; else e.value = v;
      e.handlers.change?.({ target: e });
      e.handlers.input?.({ target: e });
    }
  };
  const submit = async () => { await els.signup.handlers.submit({ preventDefault() {} }); await settle(); };
  const fire = async (t) => { t.on = false; t.f(); await settle(); };
  const sent = (path) => asked.filter((a) => a.url.split('?')[0] === API + path);
  return { els, focused, loaded, asked, sent, went, replaced, local, session, timers, pick, submit, fire };
};

const FORM = { name: 'Jane Doe', email: 'jane@example.org', email2: 'jane@example.org', kind: 'political', org_name: 'Jane Doe for Council', office: 'City council',
  country: 'CA', province: 'BC', city: 'Vancouver', election_date: '2030-10-19', 'use-people': true, 'use-website': true, agree: true };

test('/start/ asks the desk on hq.base.win with no cookie; no answer, an error or “not open” leaves the form hidden and Turnstile unloaded', async () => {
  for (const config of [new Error('offline'), { status: 404, body: { error: 'not here' } }, { status: 503, body: null },
    { status: 200, body: null }, { status: 200, body: { open: false, mode: 'closed', turnstile_site_key: 'k' } },
    { status: 200, body: { open: 'yes', mode: 'open', turnstile_site_key: 'k' } }, { status: 200, body: { open: 1, mode: 'open' } }]) {
    const s = await startPage({ config });
    assert.deepEqual(s.asked.map((a) => [a.url, a.mode, a.credentials, a.method]), [[`${API}/config`, 'cors', 'omit', undefined]]);
    assert.equal(s.els.signup.hidden, true, JSON.stringify(config));
    assert.equal(s.els.soon.hidden, false);
    assert.deepEqual(s.loaded, []);
  }
  for (const key of [null, '', '   ', 7]) {
    const s = await startPage({ config: { status: 200, body: { ...OPEN, turnstile_site_key: key } } });
    assert.equal(s.els.signup.hidden, false, 'open: the form');
    assert.equal(s.els.soon.hidden, true);
    assert.deepEqual(s.loaded, [], `no key (${JSON.stringify(key)}): no Turnstile`);
  }
  const open = await startPage({ config: { status: 200, body: { ...OPEN, turnstile_site_key: '0x4AAAAtest' } } });
  assert.equal(open.els.signup.hidden, false);
  assert.equal(open.els.turnstile.dataset.sitekey, '0x4AAAAtest');
  assert.deepEqual(open.loaded, ['https://challenges.cloudflare.com/turnstile/v0/api.js']);
  assert.equal(open.els.submit.textContent, 'Continue to payment');
  assert.equal(open.els['preview-note'].hidden, true);
});

test('/start/: the desk’s waiting list asks for nothing to pay, and its preview says so', async () => {
  const wait = await startPage({ config: { status: 200, body: { ...OPEN, mode: 'waitlist' } } });
  assert.equal(wait.els.signup.hidden, false);
  for (const id of ['plan-set', 'pay-print', 'pay-line']) assert.equal(wait.els[id].hidden, true, id);
  assert.equal(wait.els['wait-line'].hidden, false);
  // No email goes to the list by itself, and no page of the control centre
  // shows who is on it: the page promises no email, says so, and says what
  // to do. One name for the list wherever an applicant reads it.
  const waitLine = text(/<p class="small-print" id="wait-line" hidden>([\s\S]*?)<\/p>/.exec(html['/start/'])?.[1] ?? '').replace(/\s+/g, ' ').trim();
  assert.equal(waitLine, 'There\'s no room for a new workspace just now. You can join the waiting list, with nothing to pay. '
    + 'We don\'t email the list automatically: check back here any time, or write to go@base.win to ask when there\'s room.');
  const listed = text(/<div class="soon" id="listed"[^>]*>([\s\S]*?)<\/div>/.exec(html['/start/'])?.[1] ?? '').replace(/\s+/g, ' ').trim();
  assert.equal(listed, 'You\'re on the waiting list Nothing was charged. We don\'t email the list automatically: check back here any time, or write to go@base.win to ask when there\'s room.');
  assert.doesNotMatch(listed + waitLine, /we(?:'|’)ll (?:email|write|tell)|to tell you|waitlist|join the list/i);
  assert.equal(wait.els.submit.textContent, 'Join the waiting list');
  // The list keeps no phone number and sends no link: the form asks for no
  // phone there, says nothing of a link or of signing in, and sends no
  // phone even if the browser had filled one in.
  for (const id of ['phone-field', 'email-hint', 'email2-hint']) assert.equal(wait.els[id].hidden, true, id);
  assert.equal(wait.els['email2-hint'].textContent, 'We\'ll email your link to set a password here, so we ask twice.');
  assert.equal(wait.els['email-hint'].textContent, 'You\'ll sign in to your workspace with this email.');
  wait.pick({ ...FORM, phone: '604 555 0100' });
  await wait.submit();
  assert.ok(!('phone' in wait.sent('/signup')[0].body), 'no phone for the list');
  assert.equal(wait.sent('/signup')[0].body.email, 'jane@example.org');
  assert.deepEqual([wait.els['agree-num'].textContent, wait.els['agree-h'].textContent], ['4', 'Agreement']);
  const open = await startPage();
  assert.equal(open.els['wait-line'].hidden, true);
  for (const id of ['phone-field', 'email-hint', 'email2-hint']) assert.equal(open.els[id].hidden, false, id);
  assert.deepEqual([open.els['agree-num'].textContent, open.els['agree-h'].textContent], ['5', 'Agreement and payment']);
  // A preview code in the address goes to the desk, which alone says whether
  // it opens the form. It leaves the address before Analytics runs, and this
  // tab keeps it, for a reload or the way back from the payment page.
  const PREVIEW = { status: 200, body: { ...OPEN, mode: 'preview' } };
  const preview = await startPage({ search: '?preview=a b&cancelled=ID9', config: PREVIEW });
  assert.equal(preview.asked[0].url, `${API}/config?preview=a%20b`);
  assert.deepEqual(preview.replaced, ['/start/']);
  assert.equal(preview.session.kept('bw-preview'), 'a b');
  assert.equal(preview.els['preview-note'].hidden, false);
  assert.equal(preview.els['preview-note'].textContent, 'Preview: only you can see this form.');
  preview.pick(FORM);
  await preview.submit();
  assert.equal(preview.sent('/signup')[0].body.preview, 'a b');
  const reload = await startPage({ tab: { 'bw-preview': JSON.stringify('a b') }, config: PREVIEW });
  assert.equal(reload.asked[0].url, `${API}/config?preview=a%20b`);
  assert.deepEqual(reload.replaced, [], 'nothing in the address to take out');
  assert.deepEqual((await startPage()).replaced, [], 'no code: the address is left alone');
  // Nor does a sign-up's id back from the payment page reach Analytics; the
  // rest of the address stays.
  assert.deepEqual((await startPage({ search: '?cancelled=ID9&utm_source=x' })).replaced, ['/start/?utm_source=x']);
  assert.match(html['/start/'], /<script src="\/assets\/consent\.js" defer><\/script>/, 'Analytics runs after the page’s own script');
});

test('/start/: the first question offers the demo’s three kinds, in its words and order, and the desk gets one of its five', async () => {
  const h = html['/start/'];
  assert.match(h, /<label for="kind">What are you running\?<\/label>/);
  const kinds = optionsOf(h, 'kind');
  assert.deepEqual(kinds[0], { value: '', label: 'Choose one', selected: false }, 'nothing picked for you');
  assert.deepEqual(kinds.slice(1).map((o) => [o.value, o.label]), KINDS.map((k) => [k.key, k.label]));
  assert.match(h, /<label for="race">Which kind of election campaign\?<\/label>/);
  // The desk takes an election campaign without an office (rules.js checkSignup),
  // but not without its election day.
  assert.match(h, /<label for="office">Office or race <span class="opt">optional<\/span><\/label>/);
  assert.match(h, /<label for="election_date">Election or vote date<\/label>/);
  assert.deepEqual(optionsOf(h, 'race').map((o) => [o.value, o.label, o.selected]), [
    ['candidate', 'A candidate\'s campaign', true], ['slate', 'A slate or party', false], ['nomination', 'A nomination or leadership race', false]]);
  const wire = [];
  for (const [kind, race, election] of [['political', 'candidate', true], ['political', 'slate', true], ['political', 'nomination', true],
    ['nonprofit', 'nomination', false], ['fundraising', 'slate', false]]) {
    const s = await startPage();
    assert.equal(s.els.race.value, 'candidate', 'a candidate’s campaign unless you say otherwise');
    for (const id of ['race-field', 'office-field', 'date-field']) assert.equal(s.els[id].hidden, true, `${id} hidden at first`);
    s.pick({ ...FORM, kind, race });
    for (const id of ['race-field', 'office-field', 'date-field']) assert.equal(s.els[id].hidden, !election, `${kind}: ${id}`);
    await s.submit();
    const { body } = s.sent('/signup')[0];
    assert.equal('office' in body, election, `${kind}: office only for an election campaign`);
    assert.equal(body.level, election ? 'municipal' : undefined, `${kind}: a level only for an election campaign`);
    assert.equal('election_date' in body, election, `${kind}: election day only for an election campaign`);
    wire.push(body.kind);
  }
  assert.deepEqual(wire, OPEN.kinds, 'each of the desk’s five, and nothing else');
  // Nothing picked: no kind is made up for you.
  const none = await startPage();
  none.pick({ ...FORM, kind: '' });
  await none.submit();
  assert.equal(none.sent('/signup')[0].body.kind, '');
  // An election campaign may leave the office out: none is sent, and the day still is.
  const noOffice = await startPage();
  noOffice.pick({ ...FORM, office: '  ' });
  await noOffice.submit();
  const sentNoOffice = noOffice.sent('/signup')[0].body;
  assert.deepEqual(['office' in sentNoOffice, sentNoOffice.election_date, sentNoOffice.kind], [false, '2030-10-19', 'candidate']);
});

test('/start/: the sign-up goes to the desk with no cookie, on the Free plan, and only this browser keeps the key to the link', async () => {
  const s = await startPage({ token: 'turnstile-said-yes', answer: (path) => (path === '/signup'
    ? { status: 200, body: { ok: true, id: 'ID1', t: 'T1', k: 'K1', checkout_url: 'https://pay.example/c/1' } } : { status: 200, body: {} }) });
  s.pick({ ...FORM, phone: ' 604 555 0100 ' });
  await s.submit();
  const [post, ...more] = s.sent('/signup');
  assert.equal(more.length, 0);
  assert.deepEqual([post.method, post.mode, post.credentials, post.headers], ['POST', 'cors', 'omit', { 'content-type': 'application/json' }]);
  assert.deepEqual(Object.keys(post.body).sort(), ['agree', 'city', 'country', 'election_date', 'email', 'email2', 'first_use', 'kind', 'level', 'name', 'office',
    'org_name', 'phone', 'plan', 'region', 'slug', 'terms_version', 'turnstile_token', 'tz', 'website']);
  assert.deepEqual(post.body, {
    name: 'Jane Doe', email: 'jane@example.org', email2: 'jane@example.org', phone: '604 555 0100', org_name: 'Jane Doe for Council', kind: 'candidate', office: 'City council', level: 'municipal',
    election_date: '2030-10-19', country: 'CA', region: 'BC', city: 'Vancouver', slug: 'jane-doe-for-council',
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone, first_use: ['people', 'website'], plan: 'free', agree: true,
    terms_version: OPEN.terms_version, website: '', turnstile_token: 'turnstile-said-yes',
  });
  assert.deepEqual(s.local.kept('bw-start'), { id: 'ID1', t: 'T1', k: 'K1' }, 'this browser');
  assert.deepEqual(s.session.kept('bw-signup'), { id: 'ID1', t: 'T1' }, 'this tab, for the progress page: no key');
  assert.deepEqual(s.went, ['https://pay.example/c/1']);
  // Outside Canada the province or state is typed, and may be left out.
  const us = await startPage();
  us.pick({ ...FORM, country: 'US', region: 'WA' });
  assert.deepEqual([us.els['province-box'].hidden, us.els['region-box'].hidden], [true, false]);
  await us.submit();
  assert.equal(us.sent('/signup')[0].body.region, 'WA');
  const away = await startPage();
  away.pick({ ...FORM, country: 'NZ', province: 'BC' });
  await away.submit();
  assert.ok(!('region' in away.sent('/signup')[0].body));
  // In Canada, a province, which says whether B.C.'s rules apply.
  const ca = await startPage();
  ca.pick({ ...FORM, province: '' });
  assert.deepEqual([ca.els['province-box'].hidden, ca.els['region-box'].hidden], [false, true]);
  await ca.submit();
  assert.deepEqual(ca.sent('/signup'), [], 'not sent');
  assert.equal(ca.els['err-region'].textContent, 'Choose a province or territory.');
  // Every other country by its two capital letters, named in English.
  const others = (await startPage()).els.countries.children;
  assert.ok(others.length > 200 && others.every((o) => /^[A-Z]{2}$/.test(o.value) && o.textContent), 'two letters and a name each');
  assert.equal(new Set(others.map((o) => o.value)).size, others.length);
  for (const c of ['CA', 'US', 'GB', 'AU', 'NZ', 'IE']) assert.ok(!others.some((o) => o.value === c), `${c} is listed once, at the top`);
});

test('/start/: the browser checks the form before it is sent, and the email is asked for twice', async () => {
  const h = html['/start/'];
  const form = /<form id="signup"[^>]*>/.exec(h)[0];
  assert.doesNotMatch(form, /novalidate/, 'the browser’s own check is on');
  assert.match(h, /<label for="email2">Email again<\/label><input id="email2" name="email2" type="email" autocomplete="email" maxlength="254" required>/);
  assert.match(text(h), /We'll email your link to set a password here, so we ask twice\./);
  assert.match(h, /<p class="err" id="err-email2"><\/p>/);
  assert.match(h, /<input type="checkbox" id="agree" name="agree" required>/);
  for (const id of ['name', 'email', 'org_name', 'city', 'slug']) assert.match(new RegExp(`<input id="${id}"[^>]*>`).exec(h)[0], /\srequired/, id);
  for (const id of ['kind', 'country']) assert.match(new RegExp(`<select id="${id}"[^>]*>`).exec(h)[0], /\srequired/, id);
  // A box that isn't showing is never asked for: the browser couldn't point at it.
  for (const id of ['province', 'election_date', 'race', 'office', 'region', 'phone', 'website']) {
    assert.doesNotMatch(new RegExp(`<(?:input|select) id="${id}"[^>]*>`).exec(h)[0], /\srequired/, id);
  }
  const s = await startPage({ answer: () => ({ status: 200, body: { ok: true, waitlist: true } }) });
  assert.deepEqual([s.els.province.required, s.els.election_date.required], [false, false], 'nothing chosen yet');
  s.pick(FORM);
  assert.deepEqual([s.els.province.required, s.els.election_date.required], [true, true], 'Canada, an election campaign');
  s.pick({ kind: 'nonprofit', country: 'US' });
  assert.deepEqual([s.els.province.required, s.els.election_date.required], [false, false]);
  // The two emails differ: said beside the second box, and nothing is sent.
  s.pick({ email2: 'jame@example.org' });
  await s.submit();
  assert.deepEqual(s.sent('/signup'), [], 'not sent');
  assert.equal(s.els['err-email2'].textContent, 'The two email addresses don\'t match.');
  assert.deepEqual([s.els.submit.disabled, s.els.submit.textContent], [false, 'Continue to payment']);
  // The browser's own check says no (a box left empty): nothing is sent.
  s.pick({ email2: ' Jane@Example.ORG ' });
  s.els.signup.reportValidity = () => false;
  await s.submit();
  assert.deepEqual(s.sent('/signup'), [], 'not sent');
  // The same address, whatever the capitals: sent, both as typed.
  s.els.signup.reportValidity = () => true;
  await s.submit();
  const [post] = s.sent('/signup');
  assert.deepEqual([post.body.email, post.body.email2], ['jane@example.org', 'Jane@Example.ORG']);
  assert.equal(s.els['err-email2'].textContent, '');
});

test('/start/: trying again from the same browser sends its own last sign-up’s id and token, never the key; one paid after all goes on to its progress', async () => {
  const PAGE = { status: 200, body: { ok: true, id: 'ID2', t: 'T2', k: 'K2', checkout_url: 'https://pay.example/c/2' } };
  const go = async (opts) => {
    const s = await startPage({ answer: (path) => (path === '/signup' ? PAGE : { status: 200, body: { ok: true, state: 'cancelled' } }), ...opts });
    s.pick(FORM);
    await s.submit();
    return s;
  };
  // A first try: nothing earlier to send.
  const first = await go({});
  assert.ok(!('earlier' in first.sent('/signup')[0].body));
  // Back from the payment page (the browser's own way back), and sent again.
  const back = await go({ tab: { 'bw-signup': JSON.stringify({ id: 'ID1', t: 'T1' }) }, saved: { 'bw-start': JSON.stringify({ id: 'ID1', t: 'T1', k: 'K1' }) } });
  assert.deepEqual(back.sent('/signup')[0].body.earlier, { id: 'ID1', t: 'T1' });
  assert.ok(!JSON.stringify(back.sent('/signup')[0].body).includes('K1'), 'never the key');
  assert.deepEqual([back.went, back.local.kept('bw-start'), back.session.kept('bw-signup')],
    [['https://pay.example/c/2'], { id: 'ID2', t: 'T2', k: 'K2' }, { id: 'ID2', t: 'T2' }], 'the new sign-up takes its place');
  // A new tab in the same browser: this browser's note serves.
  const tabless = await go({ saved: { 'bw-start': JSON.stringify({ id: 'ID1', t: 'T1', k: 'K1' }) } });
  assert.deepEqual(tabless.sent('/signup')[0].body.earlier, { id: 'ID1', t: 'T1' });
  // This tab's own comes first.
  const two = await go({ tab: { 'bw-signup': JSON.stringify({ id: 'ID7', t: 'T7' }) }, saved: { 'bw-start': JSON.stringify({ id: 'ID1', t: 'T1', k: 'K1' }) } });
  assert.deepEqual(two.sent('/signup')[0].body.earlier, { id: 'ID7', t: 'T7' });
  // A note that isn't one: nothing sent for it.
  for (const note of ['not json', JSON.stringify({ id: 'ID1' }), JSON.stringify({ id: 7, t: 'T1' }), JSON.stringify('ID1')]) {
    assert.ok(!('earlier' in (await go({ tab: { 'bw-signup': note } })).sent('/signup')[0].body), note);
  }
  // Cancelled on the payment page, then sent again: the cancelled one's
  // notes went when the desk said so, so nothing earlier is sent, and the
  // new sign-up goes on.
  const cancelled = await go({ search: '?cancelled=ID1', tab: { 'bw-signup': JSON.stringify({ id: 'ID1', t: 'T1' }) } });
  assert.deepEqual(cancelled.sent('/cancel').map((a) => a.body), [{ id: 'ID1', t: 'T1' }]);
  assert.equal(cancelled.els.back.hidden, false);
  assert.ok(!('earlier' in cancelled.sent('/signup')[0].body));
  assert.deepEqual([cancelled.went, cancelled.session.kept('bw-signup')], [['https://pay.example/c/2'], { id: 'ID2', t: 'T2' }]);
  // The earlier one was paid after all: no second payment page, on to its progress.
  const paid = await go({ saved: { 'bw-start': JSON.stringify({ id: 'ID1', t: 'T1', k: 'K1' }) }, answer: () => ({ status: 200, body: { ok: true, paid: true } }) });
  assert.deepEqual(paid.went, ['/start/status/']);
  assert.deepEqual(paid.session.kept('bw-signup'), { id: 'ID1', t: 'T1' }, 'the progress page finds it in this tab');
  assert.deepEqual(paid.local.kept('bw-start'), { id: 'ID1', t: 'T1', k: 'K1' }, 'and its key is still this browser’s');
  // That answer with nothing earlier sent means nothing.
  const odd = await go({ answer: () => ({ status: 200, body: { ok: true, paid: true } }) });
  assert.deepEqual(odd.went, []);
  assert.equal(odd.els['err-form'].textContent, 'Something went wrong. Please try again.');
});

test('/start/: a payment page that is not https, the desk’s refusals and no answer at all keep you on the form with the words', async () => {
  const odd = await startPage({ answer: () => ({ status: 200, body: { ok: true, id: 'ID1', t: 'T1', k: 'K1', checkout_url: 'javascript:alert(1)' } }) });
  odd.pick(FORM);
  await odd.submit();
  assert.deepEqual(odd.went, []);
  assert.equal(odd.local.kept('bw-start'), null);
  assert.equal(odd.els['err-form'].textContent, 'Something went wrong. Please try again.');
  const said = await startPage({ answer: () => ({ status: 400, body: { ok: false, errors: {
    slug: 'That address is taken. Try another.', turnstile: 'Please try the check again.', postcode: 'Something else.' } } }) });
  said.pick(FORM);
  await said.submit();
  assert.equal(said.els['err-slug'].textContent, 'That address is taken. Try another.');
  assert.equal(said.els['err-turnstile'].textContent, 'Please try the check again.');
  assert.deepEqual([said.els['err-form'].hidden, said.els['err-form'].textContent], [false, 'Something else.'], 'a field the form has not: at the top');
  assert.deepEqual([said.els.submit.disabled, said.els.submit.textContent], [false, 'Continue to payment']);
  const closed = await startPage({ answer: () => ({ status: 403, body: { error: 'Sign-ups open soon.' } }) });
  closed.pick(FORM);
  await closed.submit();
  assert.equal(closed.els['err-form'].textContent, 'Sign-ups open soon.');
  const offline = await startPage({ answer: () => new Error('offline') });
  offline.pick(FORM);
  await offline.submit();
  assert.equal(offline.els['err-form'].textContent, 'We couldn\'t reach base.win. Check your connection and try again.');
  assert.equal(offline.els.submit.disabled, false);
  // The desk's waiting list: the form gives way to its words.
  const listed = await startPage({ config: { status: 200, body: { ...OPEN, mode: 'waitlist' } }, answer: () => ({ status: 200, body: { ok: true, waitlist: true } }) });
  listed.pick(FORM);
  await listed.submit();
  assert.deepEqual([listed.els.signup.hidden, listed.els.listed.hidden], [true, false]);
  assert.deepEqual(listed.focused, ['listed-h']);
  assert.deepEqual([listed.went, listed.local.kept('bw-start')], [[], null]);
  // The list is full: the desk's own words (server/ext/start/words.js), and
  // nothing says "You're on the list".
  const FULL = /waitlistFull: "([^"]+)"/.exec(readFileSync(join(ROOT, 'server/ext/start/words.js'), 'utf8'))?.[1];
  assert.equal(FULL, 'The waiting list is full for now, so we didn\'t keep your details. Write to go@base.win to ask when there\'s room.');
  const full = await startPage({ config: { status: 200, body: { ...OPEN, mode: 'waitlist' } }, answer: () => ({ status: 409, body: { error: FULL } }) });
  full.pick(FORM);
  await full.submit();
  assert.deepEqual([full.els['err-form'].textContent, full.els['err-form'].hidden], [FULL, false]);
  assert.deepEqual([full.els.listed.hidden, full.els.signup.hidden, full.els.submit.disabled, full.els.submit.textContent], [true, false, false, 'Join the waiting list']);
  assert.deepEqual([full.went, full.local.kept('bw-start'), full.session.kept('bw-signup')], [[], null, null]);
});

test('/start/: a form the browser filled back in shows the fields that go with its answers', async () => {
  const s = await startPage({ filled: { kind: 'political', race: 'slate', country: 'CA', province: 'BC', 'use-people': true, 'use-events': true, 'use-email': true } });
  for (const id of ['race-field', 'office-field', 'date-field']) assert.equal(s.els[id].hidden, false, id);
  assert.deepEqual([s.els['province-box'].hidden, s.els['region-box'].hidden], [false, true]);
  assert.deepEqual(['people', 'website', 'events', 'donations', 'volunteers', 'email'].map((u) => s.els[`use-${u}`].disabled), [false, true, false, true, true, false]);
  const other = await startPage({ filled: { kind: 'fundraising', country: 'US' } });
  for (const id of ['race-field', 'office-field', 'date-field']) assert.equal(other.els[id].hidden, true, id);
  assert.deepEqual([other.els['province-box'].hidden, other.els['region-box'].hidden], [true, false]);
});

test('/start/: what you will do first, up to three', async () => {
  assert.deepEqual([...html['/start/'].matchAll(/<input type="checkbox" id="use-(\w+)" value="(\w+)"><span>([^<]+)<\/span>/g)].map((m) => [m[1], m[2], m[3]]), [
    ['people', 'people', 'Add people'], ['website', 'website', 'Build the website'], ['events', 'events', 'Plan events'],
    ['donations', 'donations', 'Take donations'], ['volunteers', 'volunteers', 'Organize volunteers'], ['email', 'email', 'Send email']]);
  const s = await startPage();
  const all = ['people', 'website', 'events', 'donations', 'volunteers', 'email'];
  s.pick({ 'use-people': true, 'use-events': true, 'use-email': true });
  assert.deepEqual(all.map((u) => s.els[`use-${u}`].disabled), [false, true, false, true, true, false]);
  s.pick({ 'use-events': false });
  assert.deepEqual(all.map((u) => s.els[`use-${u}`].disabled), [false, false, false, false, false, false]);
  s.pick({ ...FORM, 'use-people': false, 'use-website': false, 'use-donations': true, 'use-volunteers': true });
  await s.submit();
  assert.deepEqual(s.sent('/signup')[0].body.first_use, ['donations', 'volunteers', 'email']);
});

test('/start/: the address is made from the name, and checked with the desk once typing stops for 400 ms', async () => {
  const answers = [];
  const s = await startPage({ answer: (path) => (path === '/check-name' ? { status: 200, body: answers.shift() } : { status: 200, body: {} }) });
  for (const [name, slug] of [['Élan — Ward 3 for Council!', 'elan-ward-3-for-council'], ['  --Jane   &  Doe--  ', 'jane-doe'],
    [`${'a'.repeat(39)} b`, 'a'.repeat(39)], ['', '']]) {
    s.pick({ org_name: name });
    assert.equal(s.els.slug.value, slug, name);
  }
  assert.equal(s.els['slug-status'].textContent, 'Lowercase letters, numbers and hyphens.');
  s.pick({ org_name: 'Jane Doe' });
  s.pick({ org_name: 'Jane Doe for Council' });
  assert.equal(s.els['slug-status'].textContent, 'Checking…');
  assert.deepEqual(s.sent('/check-name'), [], 'nothing asked while typing');
  const waiting = s.timers.filter((t) => t.on && t.ms === 400);
  assert.equal(waiting.length, 1, 'one check, for what was typed last');
  answers.push({ ok: true, available: true, problem: null });
  await s.fire(waiting[0]);
  assert.deepEqual(s.sent('/check-name').map((a) => [a.url, a.credentials]), [[`${API}/check-name?slug=jane-doe-for-council`, 'omit']]);
  assert.deepEqual([s.els['slug-status'].textContent, s.els['slug-status'].className], ['jane-doe-for-council.base.win is free', 'hint ok']);
  // Typed by hand: lower case, letters, numbers and single hyphens, and the name no longer changes it.
  s.pick({ slug: '-My--Own_Name' });
  assert.equal(s.els.slug.value, 'my-ownname');
  s.pick({ org_name: 'Something else' });
  assert.equal(s.els.slug.value, 'my-ownname');
  answers.push({ ok: true, available: false, problem: 'That address is reserved. Try another.' });
  await s.fire(s.timers.filter((t) => t.on && t.ms === 400).at(-1));
  assert.deepEqual([s.els['slug-status'].textContent, s.els['slug-status'].className], ['That address is reserved. Try another.', 'hint bad']);
});

test('/start/: back from the payment page, only the desk’s answer says nothing was charged', async () => {
  const tab = { 'bw-signup': JSON.stringify({ id: 'ID1', t: 'T1' }) };
  for (const [state, says, goes] of [['cancelled', true, false], ['expired', true, false], ['checkout', false, false], ['paid', false, true], ['review', false, true]]) {
    const s = await startPage({ search: '?cancelled=ID1', tab, answer: (path) => ({ status: 200, body: path === '/cancel' ? { ok: true, state } : {} }) });
    const asked = s.sent('/cancel');
    assert.deepEqual(asked.map((a) => [a.method, a.credentials, a.body]), [['POST', 'omit', { id: 'ID1', t: 'T1' }]], state);
    assert.equal(s.els.back.hidden, !says, state);
    assert.equal(s.els.back.textContent, says ? 'Payment cancelled. Nothing was charged, and your address is free again.' : '', state);
    // On to the progress page, which reads the sign-up from this tab: the
    // token is never put back into an address.
    assert.deepEqual(s.went, goes ? ['/start/status/'] : [], state);
    // Cancelled (or its page expired): that sign-up is over, and this
    // tab's note of it goes. Any other answer: the note stays.
    assert.deepEqual(s.session.kept('bw-signup'), says ? null : { id: 'ID1', t: 'T1' }, state);
    assert.deepEqual(s.replaced, ['/start/'], `${state}: the id leaves the address`);
  }
  // This browser's note of it goes too, key and all; a note of another
  // sign-up is not this one's to remove, in the browser or the tab.
  const NOTE = { 'bw-start': JSON.stringify({ id: 'ID1', t: 'T1', k: 'K1' }) };
  const OTHER = { 'bw-start': JSON.stringify({ id: 'ID9', t: 'T9', k: 'K9' }) };
  const cancelledSays = () => ({ status: 200, body: { ok: true, state: 'cancelled' } });
  const both = await startPage({ search: '?cancelled=ID1', tab, saved: NOTE, answer: cancelledSays });
  assert.deepEqual([both.local.kept('bw-start'), both.session.kept('bw-signup')], [null, null]);
  const others = await startPage({ search: '?cancelled=ID1', tab, saved: OTHER, answer: cancelledSays });
  assert.deepEqual([others.local.kept('bw-start'), others.session.kept('bw-signup')], [{ id: 'ID9', t: 'T9', k: 'K9' }, null]);
  const otherTab = await startPage({ search: '?cancelled=ID1', tab: { 'bw-signup': JSON.stringify({ id: 'ID9', t: 'T9' }) }, saved: NOTE, answer: cancelledSays });
  assert.deepEqual([otherTab.local.kept('bw-start'), otherTab.session.kept('bw-signup')], [null, { id: 'ID9', t: 'T9' }]);
  const stillOpen = await startPage({ search: '?cancelled=ID1', tab, saved: NOTE, answer: () => ({ status: 200, body: { ok: true, state: 'checkout' } }) });
  assert.deepEqual([stillOpen.local.kept('bw-start'), stillOpen.session.kept('bw-signup')], [{ id: 'ID1', t: 'T1', k: 'K1' }, { id: 'ID1', t: 'T1' }], 'not closed: kept, to try again');
  // A sign-up this browser kept, in a tab that has none: the tab gets it on the way.
  const paidAfterAll = await startPage({ search: '?cancelled=ID1', saved: { 'bw-start': JSON.stringify({ id: 'ID1', t: 'T1', k: 'K1' }) },
    answer: () => ({ status: 200, body: { ok: true, state: 'paid' } }) });
  assert.deepEqual([paidAfterAll.went, paidAfterAll.session.kept('bw-signup')], [['/start/status/'], { id: 'ID1', t: 'T1' }], 'never the key');
  // This browser's note serves when the tab has none; a sign-up this browser did not make, or no answer: nothing said.
  const fromNote = await startPage({ search: '?cancelled=ID1', saved: { 'bw-start': JSON.stringify({ id: 'ID1', t: 'T1', k: 'K1' }) },
    answer: () => ({ status: 200, body: { ok: true, state: 'cancelled' } }) });
  assert.deepEqual(fromNote.sent('/cancel').map((a) => a.body), [{ id: 'ID1', t: 'T1' }], 'never the key');
  assert.equal(fromNote.els.back.hidden, false);
  const notMine = await startPage({ search: '?cancelled=ID2', tab, answer: () => ({ status: 200, body: { ok: true, state: 'cancelled' } }) });
  assert.deepEqual([notMine.sent('/cancel'), notMine.els.back.hidden], [[], true]);
  const offline = await startPage({ search: '?cancelled=ID1', tab, answer: () => new Error('offline') });
  assert.deepEqual([offline.els.back.hidden, offline.went], [true, []]);
});

// The form's submit, on a stand-in page: what it sends to the desk.
const startSubmit = async ({ cookie = '', kept = null } = {}) => {
  const s = await startPage({ cookie, kept });
  s.pick(FORM);
  await s.submit();
  return s.sent('/signup')[0].body;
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

// Runs the progress page's script with the given address, this tab's and
// this browser's notes of the sign-up, and the desk's answers (in order, or
// by path), and says what it showed and where the address ended up.
const statusPage = async (search, reply, { tab = {}, saved = {}, clock = { now: 0 } } = {}) => {
  const src = scriptOf('/start/status/');
  assert.ok(src, 'the progress script');
  const { els } = standIn(html['/start/status/']);
  const went = [];
  const loc = { search, pathname: '/start/status/', assign: (u) => went.push(u) };
  const replaced = [];
  const history = { replaceState: (_s, _t, url) => { replaced.push(url); loc.search = ''; } };
  const session = storage(tab);
  const local = storage(saved);
  const asked = [];
  const timers = [];
  const answers = Array.isArray(reply) ? [...reply] : null;
  const fetch = async (url, o = {}) => {
    asked.push({ url, ...o, body: o.body === undefined ? undefined : JSON.parse(o.body) });
    const a = answers ? answers.shift() : reply(url.slice(API.length).split('?')[0], asked.at(-1).body);
    if (a instanceof Error) throw a;
    return { status: a?.status ?? 200, json: async () => { if (typeof a === 'string') throw new SyntaxError('not JSON'); return a?.body ?? a; } };
  };
  new Function('document', 'fetch', 'location', 'history', 'sessionStorage', 'localStorage', 'setTimeout', 'Date', src)(
    { getElementById: (id) => els[id] ?? null }, fetch, loc, history, session, local, (f, ms) => timers.push([f, ms]), { now: () => clock.now });
  await settle();
  const next = async () => { timers.shift()[0](); await settle(); };
  // Presses "Set your password" and waits for what follows.
  const button = { disabled: false };
  const click = async () => { const done = els.msg.handlers.click({ target: { closest: (sel) => (sel === '[data-set-password]' ? button : null) } }); await settle(); await done; };
  return { els, loc, replaced, session, local, asked, timers, went, next, click, button };
};

const STEPS = ['Payment received', 'Your own server', 'Your workspace is set up', 'x.base.win connected'];
const desk = (state, step, more = {}) => ({ ok: true, state, address: 'x.base.win', steps: STEPS, step, link_ready: false, message: '', ...more });
const ID = '?id=abc&t=secret';
const PAID_HERE = { 'bw-start': JSON.stringify({ id: 'abc', t: 'secret', k: 'key' }) };

test('/start/status/: the private token leaves the address before Analytics runs, and a reload still works', async () => {
  // consent.js is deferred, so it runs after this inline script has cleaned the address.
  assert.match(html['/start/status/'], /<script src="\/assets\/consent\.js" defer><\/script>/);
  const s = await statusPage(ID, [desk('paid', 1)]);
  assert.deepEqual(s.replaced, ['/start/status/']);
  assert.equal(s.loc.search, '');
  assert.deepEqual(s.asked.map((a) => [a.url, a.mode, a.credentials, a.method]), [[`${API}/status?id=abc&t=secret`, 'cors', 'omit', undefined]]);
  assert.deepEqual(s.session.kept('bw-signup'), { id: 'abc', t: 'secret' });
  assert.equal(s.els.addr.textContent, 'x.base.win');
  assert.deepEqual([...s.els.steps.innerHTML.matchAll(/<li class="(\w+)">/g)].map((m) => m[1]), ['done', 'now', 'todo', 'todo']);
  assert.match(text(s.els.steps.innerHTML), /Payment received \(done\) Your own server \(in progress\) Your workspace is set up/);
  assert.equal(text(s.els.msg.innerHTML).trim(), 'Setting up your workspace. Keep this page open: each step ticks off as it finishes.');
  // A reload, with the address already clean, reads the link from this tab.
  const again = await statusPage('', [desk('paid', 1)], { tab: { 'bw-signup': JSON.stringify({ id: 'abc', t: 'secret' }) } });
  assert.deepEqual(again.asked.map((a) => a.url), [`${API}/status?id=abc&t=secret`]);
  // A new tab in the browser that paid finds its sign-up in the form's note.
  const back = await statusPage('', [desk('paid', 1)], { saved: PAID_HERE });
  assert.deepEqual(back.asked.map((a) => a.url), [`${API}/status?id=abc&t=secret`]);
  // A browser with no note of any sign-up: words that are true of it,
  // whatever brought it here, and the desk is not asked.
  const fresh = await statusPage('', []);
  assert.equal(text(fresh.els.msg.innerHTML).trim(), 'This page has no sign-up to show in this browser. If you paid in another browser, open this page there. If you need help, write to go@base.win .', 'a fresh tab has no saved link');
  for (const half of ['?id=abc', '?t=secret']) assert.equal((await statusPage(half, [])).els.msg.innerHTML, fresh.els.msg.innerHTML, half);
  assert.match(fresh.els.msg.innerHTML, /<a href="mailto:go@base\.win">go@base\.win<\/a>/);
  assert.deepEqual(fresh.asked, []);
});

test('/start/status/: the link to set a password goes only to the browser that paid, for the temporary address and then the live one', async () => {
  const temp = 'https://pool-7.example/reset#t=tok3n';
  const live = 'https://x.base.win/reset#t=tok3n';
  const statuses = [desk('claimed', 3, { link_ready: true }), desk('claimed', 3, { link_ready: true })];
  const s = await statusPage(ID, (path) => (path === '/status' ? statuses.shift() : { ok: true, url: temp, temporary: true }), { saved: PAID_HERE });
  const link = () => s.asked.filter((a) => a.url === `${API}/link`);
  assert.equal(text(s.els.msg.innerHTML).trim(), 'Your workspace is ready x.base.win is still being connected. Your workspace opens at a temporary address for now. '
    + 'Once x.base.win works, sign in there with the same password and code. Set your password');
  assert.match(s.els.msg.innerHTML, /<button type="button" class="btn main" data-set-password>Set your password<\/button>/);
  // The desk hands a link over once: the page asks for it only when the
  // button is pressed, never while it waits.
  assert.deepEqual(link(), [], 'not asked before the button is pressed');
  await s.next();
  assert.deepEqual(link(), [], 'nor while the address is being connected');
  await s.click();
  assert.deepEqual(link().map((a) => [a.method, a.mode, a.credentials, a.body]), [['POST', 'cors', 'omit', { id: 'abc', t: 'secret', k: 'key' }]]);
  assert.deepEqual(s.went, [temp]);
  assert.ok(!s.els.msg.innerHTML.includes('tok3n'), 'the token is never written into the page');
  assert.equal(s.button.disabled, false);
  // Live, with a link to hand over (one not taken while the address was
  // being connected, or a new one): the button, now for the live address,
  // and nothing more to wait for.
  const l = await statusPage(ID, (path) => (path === '/status' ? desk('live', 4, { link_ready: true }) : { ok: true, url: live, temporary: false }), { saved: PAID_HERE });
  assert.match(text(l.els.msg.innerHTML), /^ ?Your workspace: x\.base\.win Set your password Sign in ?$/);
  assert.match(l.els.msg.innerHTML, /<a class="btn" href="https:\/\/x\.base\.win\/" rel="noreferrer">Sign in<\/a>/);
  assert.deepEqual([...l.els.steps.innerHTML.matchAll(/<li class="(\w+)">/g)].map((m) => m[1]), ['done', 'done', 'done', 'done']);
  assert.deepEqual(l.timers, [], 'no more asking');
  await l.click();
  assert.deepEqual(l.went, [live]);
  // Live, in a browser without the key: Sign in, and the way to the link.
  const away = await statusPage(ID, [desk('live', 4, { link_ready: true })]);
  assert.match(text(away.els.msg.innerHTML), /^ ?Your workspace: x\.base\.win To set your password, open this page in the browser you paid with\. If you can't, write to go@base\.win \. Sign in ?$/);
  assert.ok(!away.asked.some((a) => a.url.endsWith('/link')));
  // Live with the link already let go: Sign in alone.
  const gone = await statusPage(ID, [desk('live', 4)], { saved: PAID_HERE });
  assert.match(text(gone.els.msg.innerHTML), /^ ?Your workspace: x\.base\.win Sign in ?$/);
  assert.deepEqual(gone.timers, []);
  // An address that is not one of base.win's gets no Sign in link.
  const odd = await statusPage(ID, [desk('live', 4, { address: 'x.example' })]);
  assert.doesNotMatch(odd.els.msg.innerHTML, /<a\b/);
});

test('/start/status/: this browser’s notes of a sign-up go once its link is handed over, or it is refused, expired or cancelled; any other note stays', async () => {
  const TAB = { 'bw-signup': JSON.stringify({ id: 'abc', t: 'secret' }) };
  const OTHER = { 'bw-start': JSON.stringify({ id: 'other', t: 'x', k: 'key2' }) };
  const OTHER_TAB = { 'bw-signup': JSON.stringify({ id: 'other', t: 'x' }) };
  const ready = () => desk('claimed', 3, { link_ready: true });
  // The desk's answer with the link, where it emails each link too.
  const LINK = { ok: true, url: 'https://pool-7.example/reset#t=tok3n', temporary: true, emailed: true };
  const notes = (s) => [s.local.kept('bw-start'), s.session.kept('bw-signup')];
  const BOTH = [{ id: 'abc', t: 'secret', k: 'key' }, { id: 'abc', t: 'secret' }];
  // What is kept in the notes' place: what to say here again, and nothing
  // the desk would answer to (no id, no token, no key).
  const GIVEN = { over: 'link', address: 'x.base.win' };
  // Kept while the sign-up is under way, and while the link waits to be taken.
  for (const answer of [desk('checkout', 0), desk('paid', 1), desk('review', 1, { message: 'x' }), desk('claiming', 2), desk('problem', 2, { message: 'x' }), ready(), desk('live', 4, { link_ready: true })]) {
    const s = await statusPage('', [answer], { saved: PAID_HERE, tab: TAB });
    assert.deepEqual(notes(s), BOTH, answer.state);
  }
  // The link handed over: both notes go before the link is opened.
  const taken = await statusPage('', (path) => (path === '/status' ? ready() : LINK), { saved: PAID_HERE, tab: TAB });
  await taken.click();
  assert.deepEqual([taken.went, notes(taken)], [[LINK.url], [GIVEN, null]]);
  assert.doesNotMatch(JSON.stringify(taken.local.all()) + JSON.stringify(taken.session.all()), /abc|secret|"key"|tok3n/, 'no id, token, key or link is left');
  // Come straight from the payment page (the address said which sign-up): the same.
  const fromPay = await statusPage(ID, (path) => (path === '/status' ? ready() : LINK), { saved: PAID_HERE });
  assert.deepEqual(fromPay.session.kept('bw-signup'), { id: 'abc', t: 'secret' });
  await fromPay.click();
  assert.deepEqual(notes(fromPay), [GIVEN, null]);
  // Where the desk can't send email (it says so, or is an older one that
  // doesn't say), this page is the only way to a later link: the link is
  // opened and the notes stay, so a new link can be taken here.
  for (const emailed of [false, undefined, 'yes']) {
    const s = await statusPage('', (path) => (path === '/status' ? ready() : { ...LINK, emailed }), { saved: PAID_HERE, tab: TAB });
    await s.click();
    assert.deepEqual([s.went, notes(s)], [[LINK.url], BOTH], String(emailed));
  }
  // Not handed over (the desk's refusal, no answer, a link that is not https): the notes stay, to try again.
  for (const answer of [{ status: 404, body: { error: 'Your link isn\'t ready yet.' } }, new Error('offline'), { ...LINK, url: 'javascript:alert(1)' }, { ...LINK, ok: false }]) {
    const s = await statusPage('', (path) => (path === '/status' ? ready() : answer), { saved: PAID_HERE, tab: TAB });
    await s.click();
    assert.deepEqual([s.went, notes(s)], [[], BOTH]);
  }
  // Refused, expired or cancelled: the notes go, and the desk's last words
  // are kept to say again. On the list (never this page's sign-up): nothing to do.
  const ended = {};
  for (const state of ['refused', 'expired', 'cancelled']) {
    const s = ended[state] = await statusPage('', [desk(state, 0, { message: `Words for ${state} <b>as text</b>` })], { saved: PAID_HERE, tab: TAB });
    assert.deepEqual(notes(s), [{ over: state, said: `Words for ${state} <b>as text</b>` }, null], state);
    assert.equal(s.els.msg.innerHTML, `<p>Words for ${state} &lt;b&gt;as text&lt;/b&gt;</p>`, 'the desk’s words still show');
  }
  // A note of another sign-up is not this one's to remove, in the browser or the tab.
  const mixed = await statusPage(ID, [desk('cancelled', 0, { message: 'x' })], { saved: OTHER });
  assert.deepEqual(notes(mixed), [{ id: 'other', t: 'x', k: 'key2' }, null]);
  const mixedTab = await statusPage('', [desk('refused', 1, { message: 'x' })], { saved: PAID_HERE, tab: OTHER_TAB });
  assert.deepEqual(mixedTab.asked.map((a) => a.url), [`${API}/status?id=other&t=x`], 'the tab says which sign-up');
  assert.deepEqual(notes(mixedTab), [{ id: 'abc', t: 'secret', k: 'key' }, null]);
  // No note in the browser (it came by its address alone): the page works on.
  const none = await statusPage(ID, [desk('cancelled', 0, { message: 'x' })]);
  assert.equal(none.els.msg.innerHTML, '<p>x</p>');
  assert.deepEqual(notes(none), [{ over: 'cancelled', said: 'x' }, null]);

  // The page opened again in that browser, in the same tab or a new one,
  // with the notes gone: it never asks the desk, and what it says is true
  // of this browser. After the link: that it was handed over here, where
  // the same link is (the email), and where to sign in.
  for (const tab of [taken.session.all(), {}]) {
    const back = await statusPage('', [], { saved: taken.local.all(), tab });
    assert.deepEqual(back.asked, [], 'the desk is not asked');
    assert.equal(text(back.els.msg.innerHTML).replace(/\s+/g, ' ').trim(), 'Your workspace: x.base.win Your link to set a password was handed over in this browser. '
      + 'If you still need it, use the link we emailed you. If no email came, write to go@base.win . '
      + 'Once your password is set, you sign in at x.base.win . If that address doesn\'t open yet, try again a little later.');
    assert.match(back.els.msg.innerHTML, /<a href="https:\/\/x\.base\.win\/" rel="noreferrer">x\.base\.win<\/a>/);
    assert.match(back.els.msg.innerHTML, /<a href="mailto:go@base\.win">go@base\.win<\/a>/);
    assert.doesNotMatch(back.els.msg.innerHTML, /incomplete|the browser you paid with|data-set-password/);
    assert.deepEqual(back.local.kept('bw-start'), GIVEN, 'and it stays that way');
  }
  // After a refusal, an expired or a cancelled payment: the desk's own last words, as text.
  for (const state of ['refused', 'expired', 'cancelled']) {
    const back = await statusPage('', [], { saved: ended[state].local.all(), tab: ended[state].session.all() });
    assert.deepEqual([back.asked, back.els.msg.innerHTML], [[], `<p>Words for ${state} &lt;b&gt;as text&lt;/b&gt;</p>`], state);
  }
  // What was kept is read as words, never as markup or as an address to
  // link to; and one that says nothing gives the words of a browser with
  // no note at all.
  const NOTHING = 'This page has no sign-up to show in this browser. If you paid in another browser, open this page there. If you need help, write to go@base.win .';
  const odd = await statusPage('', [], { saved: { 'bw-start': JSON.stringify({ over: 'link', address: 'x.example"><b>' }) } });
  assert.equal(text(odd.els.msg.innerHTML).replace(/\s+/g, ' ').trim(), 'Your link to set a password was handed over in this browser. If you still need it, use the link we emailed you. If no email came, write to go@base.win .');
  assert.doesNotMatch(odd.els.msg.innerHTML, /x\.example|<b>/);
  for (const left of [{ over: 'refused' }, { over: 'refused', said: 7 }, { over: 7, said: 'x' }, { said: 'x' }, 'link', null]) {
    const s = await statusPage('', [], { saved: { 'bw-start': JSON.stringify(left) } });
    assert.equal(text(s.els.msg.innerHTML).trim(), NOTHING, JSON.stringify(left));
  }
  // Come again by its address (the payment page's way back, kept in the
  // history): the desk is asked as ever, and says where things stand.
  const again = await statusPage(ID, [desk('claimed', 3, { message: 'Your link was already handed over on this page.' })], { saved: taken.local.all() });
  assert.equal(again.asked.length, 1);
  assert.equal(text(again.els.msg.innerHTML).trim(), 'Your link was already handed over on this page.');
  // The form, afterwards in the same browser and tab: with no note left it
  // sends no earlier sign-up, and the sign-up goes through as a first one.
  const after = await startPage({ saved: taken.local.all(), tab: taken.session.all(), answer: () => ({ status: 200, body: { ok: true, id: 'ID2', t: 'T2', k: 'K2', checkout_url: 'https://pay.example/c/2' } }) });
  after.pick(FORM);
  await after.submit();
  assert.ok(!('earlier' in after.sent('/signup')[0].body));
  assert.deepEqual([after.went, after.local.kept('bw-start')], [['https://pay.example/c/2'], { id: 'ID2', t: 'T2', k: 'K2' }]);
  // Nor is what was kept taken for a sign-up on the way back from a payment page.
  const backToForm = await startPage({ search: '?cancelled=abc', saved: taken.local.all(), answer: () => ({ status: 200, body: { ok: true, state: 'cancelled' } }) });
  assert.deepEqual([backToForm.sent('/cancel'), backToForm.local.kept('bw-start')], [[], GIVEN]);
  // And with a note still there (the link not taken yet), it sends it as before.
  const still = await startPage({ saved: PAID_HERE, answer: () => ({ status: 200, body: { ok: true, id: 'ID2', t: 'T2', k: 'K2', checkout_url: 'https://pay.example/c/2' } }) });
  still.pick(FORM);
  await still.submit();
  assert.deepEqual(still.sent('/signup')[0].body.earlier, { id: 'abc', t: 'secret' });
});

test('/start/status/: a link the desk won’t hand over, or no answer, says so beside the button, which can be pressed again', async () => {
  const links = [{ status: 404, body: { error: 'Your link isn\'t ready yet.' } }, new Error('offline'), { ok: true, url: 'javascript:alert(1)' },
    { ok: true, url: 'https://pool-7.example/reset#t=tok3n', temporary: true }];
  const s = await statusPage(ID, (path) => (path === '/status' ? desk('claimed', 3, { link_ready: true }) : links.shift()), { saved: PAID_HERE });
  assert.equal(s.els['link-said'].hidden, true);
  await s.click();
  assert.deepEqual([s.els['link-said'].hidden, s.els['link-said'].textContent, s.went, s.button.disabled], [false, 'Your link isn\'t ready yet.', [], false]);
  await s.click();
  assert.deepEqual([s.els['link-said'].textContent, s.went], ['We couldn\'t reach base.win. Please try again.', []]);
  await s.click();
  assert.deepEqual(s.went, [], 'only an https link is opened');
  await s.click();
  assert.deepEqual([s.els['link-said'].hidden, s.went], [true, ['https://pool-7.example/reset#t=tok3n']]);
  // What was said goes once the page moves on.
  const moved = [desk('claimed', 3, { link_ready: true }), desk('live', 4, { link_ready: true })];
  const m = await statusPage(ID, (path) => (path === '/status' ? moved.shift() : { status: 404, body: { error: 'Your link isn\'t ready yet.' } }), { saved: PAID_HERE });
  await m.click();
  assert.equal(m.els['link-said'].hidden, false);
  await m.next();
  assert.equal(m.els['link-said'].hidden, true);
});

test('/start/status/: in another browser, or with no key kept, no link: the way on is the browser that paid, or go@base.win', async () => {
  for (const saved of [{}, { 'bw-start': JSON.stringify({ id: 'other', t: 'x', k: 'key' }) }, { 'bw-start': JSON.stringify({ id: 'abc', t: 'secret' }) }, { 'bw-start': 'not json' }]) {
    const s = await statusPage(ID, [desk('claimed', 3, { link_ready: true })], { saved });
    assert.equal(text(s.els.msg.innerHTML).trim(), 'To set your password, open this page in the browser you paid with. If you can\'t, write to go@base.win .', JSON.stringify(saved));
    assert.ok(!s.asked.some((a) => a.url.endsWith('/link')));
  }
});

test('/start/status/: the desk’s own words for a payment under review, a problem, a refusal, an expired or cancelled payment and the waiting list', async () => {
  for (const [state, step, more] of [['review', 1, true], ['problem', 2, true], ['refused', 1, false], ['expired', 0, false], ['cancelled', 0, false], ['waitlist', 0, false]]) {
    const s = await statusPage(ID, [desk(state, step, { message: `Words for ${state} <b>as text</b>` })]);
    assert.equal(s.els.msg.innerHTML, `<p>Words for ${state} &lt;b&gt;as text&lt;/b&gt;</p>`, state);
    assert.equal(s.timers.length, more ? 1 : 0, `${state}: asked again`);
  }
  const confirming = await statusPage(ID, [desk('checkout', 0)]);
  assert.equal(text(confirming.els.msg.innerHTML).trim(), 'Confirming your payment…');
  const gone = await statusPage('?id=abc&t=wrong', [{ status: 404, body: { error: 'not found' } }]);
  assert.equal(text(gone.els.msg.innerHTML).trim(), 'We couldn\'t find this sign-up. If you paid, write to go@base.win .');
  assert.deepEqual(gone.timers, []);
});

test('/start/status/: paid and waiting, the page shows the desk’s words once it has any, and where the link will be emailed', async () => {
  const quiet = await statusPage(ID, [desk('paid', 1)]);
  assert.equal(quiet.els.msg.innerHTML, '<p>Setting up your workspace. Keep this page open: each step ticks off as it finishes.</p>');
  const said = 'We have your payment. Your workspace is being made; this can take a while. We\'ll email you when it\'s ready.';
  for (const state of ['paid', 'claiming']) {
    const s = await statusPage(ID, [desk(state, 1, { message: said, email: 'jane@example.org' })]);
    assert.equal(s.els.msg.innerHTML, `<p>${said.replaceAll("'", '&#39;')}</p><p>We'll email your link to <strong>jane@example.org</strong>. If that isn't your address, write to <a href="mailto:go@base.win">go@base.win</a>.</p>`, state);
    assert.equal(s.timers.length, 1, 'asked again');
  }
  // The address is shown as text, whatever it holds.
  const odd = await statusPage(ID, [desk('paid', 1, { email: '"<b>x</b>"@example.org' })]);
  assert.match(odd.els.msg.innerHTML, /<strong>&quot;&lt;b&gt;x&lt;\/b&gt;&quot;@example\.org<\/strong>/);
  // Held for the owner: the desk's words, then the address.
  const held = await statusPage(ID, [desk('review', 1, { message: 'Held.', email: 'jane@example.org' })]);
  assert.match(held.els.msg.innerHTML, /^<p>Held\.<\/p><p>We'll email your link to <strong>jane@example\.org<\/strong>\./);
  // No address from the desk (it can't send email, or the link is already there): no such line.
  for (const answer of [desk('paid', 1, { email: null }), desk('paid', 1, { email: 7 }), desk('paid', 1, { email: '' }), desk('checkout', 0, { email: 'jane@example.org' })]) {
    assert.doesNotMatch((await statusPage(ID, [answer])).els.msg.innerHTML, /email your link/);
  }
  const ready = await statusPage(ID, [desk('claimed', 3, { link_ready: true, email: 'jane@example.org' })], { saved: PAID_HERE });
  assert.doesNotMatch(ready.els.msg.innerHTML, /email your link/, 'the link is here: nothing to wait for');
});

test('/start/status/: “While you wait” shows from “Payment received” on, and names no app', async () => {
  const panel = /<div class="card" id="wait"[^>]*>([\s\S]*?)<\/div>/.exec(html['/start/status/'])?.[1] ?? '';
  assert.match(text(panel), /The first time you sign in, your workspace asks for a code from an authenticator app on your phone: any app that shows 6-digit codes\. If you don't have one yet, install one now\./);
  // True because a new campaign on a client's server starts with two-step sign-in required.
  assert.match(readFileSync(join(ROOT, 'server/lib/setup.js'), 'utf8'), /export const twoStepByDefault = \(env = process\.env\) => envName\(env\) === 'production' && !onDemo\(\);/);
  for (const [answer, shown] of [[desk('checkout', 0), false], [desk('paid', 1), true], [desk('claiming', 2), true], [desk('review', 1, { message: 'x' }), true],
    [desk('live', 4), true], [desk('refused', 1, { message: 'x' }), false], [desk('waitlist', 0, { message: 'x' }), false]]) {
    const s = await statusPage(ID, [answer]);
    assert.equal(s.els.wait.hidden, !shown, answer.state);
  }
});

test('/start/status/: asked every 3 seconds, then every 10, then every 30', async () => {
  const clock = { now: 0 };
  const s = await statusPage(ID, () => desk('checkout', 0), { clock });
  const pauses = [s.timers.at(-1)[1]];
  for (const now of [119000, 121000, 599000, 601000, 3600000]) { clock.now = now; await s.next(); pauses.push(s.timers.at(-1)[1]); }
  assert.deepEqual(pauses, [3000, 3000, 10000, 10000, 30000, 30000]);
});

test('/start/status/: an answer that is not the desk’s says so after a few tries, and keeps trying slowly', async () => {
  const s = await statusPage(ID, ['<html>', '<html>', '<html>']);
  assert.equal(s.els.msg.innerHTML, '', 'quiet after one miss');
  for (let i = 0; i < 2; i++) await s.next();
  assert.equal(text(s.els.msg.innerHTML).trim(), 'We couldn\'t reach base.win. This page keeps trying. If it goes on, write to go@base.win .');
  assert.equal(s.timers.at(-1)[1], 30000);
  // No email with a link goes out yet, so the page sends no one to look for one.
  assert.doesNotMatch(text(html['/start/status/']) + scriptOf('/start/status/'), /in your email|the email we sent/i);
});

test('/start/ and its progress page: the Free plan only, no partner or app named, and no number of minutes', () => {
  const h = html['/start/'];
  const plan = text(/<fieldset id="plan-set">([\s\S]*?)<\/fieldset>/.exec(h)?.[1] ?? '').trim();
  assert.equal(plan, '4 Your plan Free, $0/mo, with your website at yourname.base.win One-time setup fee: $19 (card) Paid plans open in early 2027. Compare plans .');
  assert.doesNotMatch(h, /name="plan"|type="radio"|org_type/, 'no plan to choose, and no switch to another');
  for (const m of text(h).matchAll(/\$\d+(?:\.\d+)?\/mo/g)) assert.equal(m[0], '$0/mo');
  for (const p of ['/start/', '/start/status/']) {
    assert.doesNotMatch(html[p], /stripe|google authenticator|microsoft authenticator|1password|\bauthy\b/i, p);
    const code = scriptOf(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
    assert.doesNotMatch(text(html[p]) + code, /\bminutes?\b/i, p);
  }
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

// Google Analytics and Google Ads on the front page (apps/front/index.html,
// https://base.win).
//   · Google's tag is not in the page: the page's script adds it, by the
//     Analytics id (G-8MMHXZZ7DT), on every visit.
//   · Until a yes to cookies, every Google cookie is off (consent denied):
//     Analytics counts the visit without cookies, and the Ads tag is not
//     set up.
//   · Before any answer, the cookie choice is shown, with Accept and
//     No thanks side by side and alike.
//   · A yes turns on analytics and ad cookies and sets up the Ads tag; the
//     answer is kept in the browser; "Does base.win use cookies?" lets a
//     visitor change it, and a no after a yes tells Google and clears its
//     cookies.
//   · Every press of Book a call is Analytics' generate_lead; after a yes
//     it is also the Ads conversion.
//   · No personalized ads are asked for.
//   · The demo tells Analytics its first click, the invitation shown, and
//     the time spent in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const page = readFileSync(fileURLToPath(new URL('../../apps/front/index.html', import.meta.url)), 'utf8');
const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const ads = scripts.find((s) => s.includes('AW-18608206853'));
const TAG_URL = 'https://www.googletagmanager.com/gtag/js?id=';

test('Google’s tag is not in the page; one script adds it', () => {
  assert.ok(ads, 'the ads script');
  assert.equal(scripts.filter((s) => s.includes('googletagmanager')).length, 1);
  assert.doesNotMatch(page, /<script\b[^>]*\bsrc=/i, 'no script tag loads from elsewhere');
  assert.ok(ads.includes(TAG_URL), 'gtag.js, by the tag’s id');
});

// Runs the ads script against a stand-in page, as a visitor with the
// given answer already kept (or none), and says what it did.
const visit = (kept, cookie = '') => {
  const els = {};
  const el = (id) => (els[id] ??= { id, hidden: true, handlers: {}, addEventListener(t, f) { this.handlers[t] = f; }, focus() { this.focused = true; } });
  for (const id of ['cookies', 'cookies-yes', 'cookies-no', 'cookie-choice']) el(id);
  const added = [];
  const docHandlers = {};
  const store = new Map(kept ? [['bw-cookies', kept]] : []);
  const cleared = [];
  const doc = {
    getElementById: (id) => els[id] ?? null,
    createElement: () => ({}),
    head: { appendChild: (s) => added.push(s) },
    addEventListener: (t, f) => { docHandlers[t] = f; },
    get cookie() { return cookie; },
    set cookie(v) { cleared.push(v.split('=')[0]); },
  };
  const win = {};
  const localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  new Function('window', 'document', 'localStorage', ads)(win, doc, localStorage);
  const book = () => docHandlers.click({ target: { closest: (sel) => (sel === '[data-book]' ? {} : null) } });
  const dl = () => (win.dataLayer ?? []).map((a) => [...a]);
  const events = (name) => dl().filter((a) => a[0] === 'event' && a[1] === name);
  const adsSetUp = () => dl().filter((a) => a[0] === 'config' && a[1] === 'AW-18608206853').length;
  return { els, added, win, store, book, dl, events, adsSetUp, cleared };
};

const DENIED = { ad_storage: 'denied', ad_user_data: 'denied', analytics_storage: 'denied', ad_personalization: 'denied' };
const GRANTED = { ad_storage: 'granted', ad_user_data: 'granted', analytics_storage: 'granted' };

test('a first visit: the choice is shown, and Analytics counts it with every cookie off', () => {
  const v = visit(null);
  assert.equal(v.els.cookies.hidden, false);
  assert.deepEqual(v.added.map((s) => s.src), [`${TAG_URL}G-8MMHXZZ7DT`]);
  assert.deepEqual(v.dl()[0], ['consent', 'default', DENIED], 'cookies off before anything else');
  assert.ok(!v.dl().some((a) => a[0] === 'consent' && a[1] === 'update'), 'nothing granted');
  assert.ok(v.dl().some((a) => a[0] === 'config' && a[1] === 'G-8MMHXZZ7DT'));
  assert.equal(v.adsSetUp(), 0, 'no Ads tag without a yes');
  v.book();
  assert.deepEqual(v.events('generate_lead')[0], ['event', 'generate_lead', { method: 'book_call' }]);
  assert.equal(v.events('conversion').length, 0, 'no Ads conversion without a yes');
});

test('Accept turns on analytics and ad cookies and the Ads tag, and personalization not', () => {
  const v = visit(null);
  v.els['cookies-yes'].handlers.click();
  assert.equal(v.els.cookies.hidden, true);
  assert.equal(v.store.get('bw-cookies'), 'yes');
  assert.equal(v.added.length, 1, 'the one tag, already there');
  assert.deepEqual(v.dl().at(-2), ['consent', 'update', GRANTED]);
  assert.equal(v.adsSetUp(), 1);
  assert.ok(!v.dl().some((a) => a[2]?.ad_personalization === 'granted'), 'no personalized ads');
  v.els['cookies-yes'].handlers.click();
  assert.equal(v.adsSetUp(), 1, 'the Ads tag is set up once');
});

test('after a yes, cookies are on from the start and Book a call is also the conversion', () => {
  const v = visit('yes');
  assert.equal(v.els.cookies.hidden, true, 'not asked again');
  assert.deepEqual(v.dl().slice(0, 2), [['consent', 'default', DENIED], ['consent', 'update', GRANTED]]);
  assert.equal(v.adsSetUp(), 1);
  v.book();
  assert.equal(v.events('generate_lead').length, 1);
  assert.deepEqual(v.events('conversion')[0], ['event', 'conversion', { send_to: 'AW-18608206853/IcVZCLiFvMMdEIXoiqlF', value: 1.0, currency: 'CAD' }]);
});

test('No thanks keeps cookies off, is kept, and is not asked again', () => {
  const v = visit(null);
  v.els['cookies-no'].handlers.click();
  assert.equal(v.els.cookies.hidden, true);
  assert.equal(v.store.get('bw-cookies'), 'no');
  assert.deepEqual(v.dl().at(-1), ['consent', 'update', { ad_storage: 'denied', ad_user_data: 'denied', analytics_storage: 'denied' }]);
  const again = visit('no');
  assert.equal(again.els.cookies.hidden, true);
  assert.ok(!again.dl().some((a) => a[0] === 'consent' && a[1] === 'update'));
  assert.equal(again.adsSetUp(), 0);
  again.book();
  assert.equal(again.events('generate_lead').length, 1, 'still counted, without cookies');
  assert.equal(again.events('conversion').length, 0);
});

test('a no after a yes tells Google, clears its cookies and stops the conversion', () => {
  const v = visit('yes', '_ga=1; _ga_8MMHXZZ7DT=2; _gcl_au=3; other=4; _gat=5');
  v.els['cookie-choice'].handlers.click();
  assert.equal(v.els.cookies.hidden, false, 'Change your cookie choice shows the choice again');
  v.els['cookies-no'].handlers.click();
  assert.equal(v.store.get('bw-cookies'), 'no');
  assert.deepEqual(v.dl().at(-1), ['consent', 'update', { ad_storage: 'denied', ad_user_data: 'denied', analytics_storage: 'denied' }]);
  assert.deepEqual([...new Set(v.cleared)].sort(), ['_ga', '_ga_8MMHXZZ7DT', '_gcl_au']);
  v.book();
  assert.equal(v.events('conversion').length, 0);
});

test('the demo tells Analytics its first click, the invitation and the time in it', () => {
  const offer = scripts.find((s) => s.includes("'bw-call-offer'"));
  assert.match(offer, /clicks === 1\) track\('event', 'demo_start'\)/);
  assert.match(offer, /track\('event', 'demo_offer_shown'\)/);
  assert.match(offer, /track\('event', 'demo_time', \{ seconds, demo_clicks: clicks \}\)/);
  assert.match(offer, /visibilitychange[\s\S]*document\.hidden\) tell\(\)/);
  assert.match(offer, /addEventListener\('pagehide', tell\)/);
});

test('the choice: Accept and No thanks, alike, and a question to change it', () => {
  const bar = /<div class="cookies" id="cookies"[^>]*hidden>([\s\S]*?)<\/div>\s*<\/div>/.exec(page)?.[1] ?? '';
  assert.match(bar, /<button type="button" class="btn small" id="cookies-yes">Accept<\/button>/);
  assert.match(bar, /<button type="button" class="btn small" id="cookies-no">No thanks<\/button>/);
  assert.match(bar, /<p>May we use Google's cookies\?/);
  assert.match(page, /<details><summary>Does base\.win use cookies\?<\/summary><p>Only if you say yes\. Without one, Google Analytics counts your visit with no cookies\.[^<]*<button type="button" class="linkish" id="cookie-choice">Change your cookie choice<\/button><\/p><\/details>/);
  assert.match(page, /\.cookies\{[^}]*position:fixed/);
  assert.match(page, /@media print\{[\s\S]*\.cookies\{display:none!important\}/);
});

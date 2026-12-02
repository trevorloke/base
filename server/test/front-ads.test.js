// Google Ads on the front page (apps/front/index.html, https://base.win).
//   · Google's tag (AW-18608206853) is not in the page: the page's script
//     adds it, and only after a visitor's yes to cookies.
//   · Before any answer, the cookie choice is shown, with Accept and
//     No thanks side by side and alike; a no loads nothing of Google's.
//   · The answer is kept in the browser; "Does base.win use cookies?"
//     lets a visitor change it, and a no after a yes tells Google and
//     clears its ad cookies.
//   · The conversion is a press of Book a call, and only after a yes.
//   · No personalized ads are asked for.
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
const visit = (kept) => {
  const els = {};
  const el = (id) => (els[id] ??= { id, hidden: true, handlers: {}, addEventListener(t, f) { this.handlers[t] = f; }, focus() { this.focused = true; } });
  for (const id of ['cookies', 'cookies-yes', 'cookies-no', 'cookie-choice']) el(id);
  const added = [];
  const docHandlers = {};
  const store = new Map(kept ? [['bw-cookies', kept]] : []);
  const doc = {
    getElementById: (id) => els[id] ?? null,
    createElement: () => ({}),
    head: { appendChild: (s) => added.push(s) },
    addEventListener: (t, f) => { docHandlers[t] = f; },
    cookie: '',
  };
  const win = {};
  const localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  new Function('window', 'document', 'localStorage', ads)(win, doc, localStorage);
  const book = () => docHandlers.click({ target: { closest: (sel) => (sel === '[data-book]' ? {} : null) } });
  const conversions = () => (win.dataLayer ?? []).filter((a) => a[0] === 'event' && a[1] === 'conversion');
  return { els, added, win, store, book, conversions };
};

test('a first visit: the choice is shown and nothing of Google’s loads', () => {
  const v = visit(null);
  assert.equal(v.els.cookies.hidden, false);
  assert.equal(v.added.length, 0);
  v.book();
  assert.equal(v.conversions().length, 0, 'no conversion without a yes');
});

test('Accept loads the tag, with ad storage granted and personalization not', () => {
  const v = visit(null);
  v.els['cookies-yes'].handlers.click();
  assert.equal(v.els.cookies.hidden, true);
  assert.equal(v.store.get('bw-cookies'), 'yes');
  assert.deepEqual(v.added.map((s) => s.src), [`${TAG_URL}AW-18608206853`]);
  const dl = v.win.dataLayer.map((a) => [...a]);
  assert.deepEqual(dl[0], ['consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied' }]);
  assert.deepEqual(dl[1], ['consent', 'update', { ad_storage: 'granted', ad_user_data: 'granted' }]);
  assert.ok(dl.some((a) => a[0] === 'config' && a[1] === 'AW-18608206853'));
  assert.ok(!dl.some((a) => a[2]?.ad_personalization === 'granted'), 'no personalized ads');
});

test('after a yes, Book a call is the conversion', () => {
  const v = visit('yes');
  assert.equal(v.els.cookies.hidden, true, 'not asked again');
  assert.equal(v.added.length, 1);
  v.book();
  assert.deepEqual([...v.conversions()[0]], ['event', 'conversion', { send_to: 'AW-18608206853/IcVZCLiFvMMdEIXoiqlF', value: 1.0, currency: 'CAD' }]);
});

test('No thanks loads nothing, is kept, and is not asked again', () => {
  const v = visit(null);
  v.els['cookies-no'].handlers.click();
  assert.equal(v.els.cookies.hidden, true);
  assert.equal(v.store.get('bw-cookies'), 'no');
  assert.equal(v.added.length, 0);
  const again = visit('no');
  assert.equal(again.els.cookies.hidden, true);
  assert.equal(again.added.length, 0);
  again.book();
  assert.equal(again.conversions().length, 0);
});

test('a no after a yes tells Google and stops the conversion', () => {
  const v = visit('yes');
  v.els['cookie-choice'].handlers.click();
  assert.equal(v.els.cookies.hidden, false, 'Change your cookie choice shows the choice again');
  v.els['cookies-no'].handlers.click();
  assert.equal(v.store.get('bw-cookies'), 'no');
  assert.deepEqual([...v.win.dataLayer.at(-1)], ['consent', 'update', { ad_storage: 'denied', ad_user_data: 'denied' }]);
  v.book();
  assert.equal(v.conversions().length, 0);
});

test('the choice: Accept and No thanks, alike, and a question to change it', () => {
  const bar = /<div class="cookies" id="cookies"[^>]*hidden>([\s\S]*?)<\/div>\s*<\/div>/.exec(page)?.[1] ?? '';
  assert.match(bar, /<button type="button" class="btn small" id="cookies-yes">Accept<\/button>/);
  assert.match(bar, /<button type="button" class="btn small" id="cookies-no">No thanks<\/button>/);
  assert.match(page, /<details><summary>Does base\.win use cookies\?<\/summary><p>[^<]*<button type="button" class="linkish" id="cookie-choice">Change your cookie choice<\/button><\/p><\/details>/);
  assert.match(page, /\.cookies\{[^}]*position:fixed/);
  assert.match(page, /@media print\{[\s\S]*\.cookies\{display:none!important\}/);
});

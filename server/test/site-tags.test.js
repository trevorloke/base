// The campaign's own analytics tags on its website (Website numbers,
// ext/insights/tags.js; shared/site/tags.js):
//   · A page's Content Security Policy names Google's or Meta's hosts only
//     while an id is set and the numbers are on, and loses them the moment
//     the id is removed (the page is drawn again). Never on a plain page of
//     the site's own.
//   · Only on a campaign's own domain (SITE_HOSTS, a saved domain,
//     BASE_SITE_DOMAIN, a website's own): never on the app's own address
//     (/site/…, /site/sites/<key>/…), where the sign-in cookie lives.
//   · The page carries the ids as data and the cookie choice's script;
//     nothing of Google's or Meta's is in the page itself.
//   · In the browser: nothing loads before Accept; No thanks loads nothing;
//     the answer is kept; a no after a yes clears their cookies; Do Not
//     Track or Global Privacy Control is a no with no choice shown.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { withTagHosts, tagHosts } from '../ext/insights/tags.js';
import { cspFor } from '../ext/site/public.js';
import { _resetForTest } from '../ext/insights/count.js';
import { pageExtras } from '../ext/insights/site.js';

process.env.SITE_HOSTS = 'campaign.example.org';
const SITE = 'campaign.example.org';
const { hit: anyHit, ok, campaign } = await import('./site-helpers.js');
// The site on the campaign's own domain (the tags' only place); the app's own address apart.
const hit = (path, opts = {}) => anyHit(path.replace(/^\/site(?=\/)/, ''), { host: SITE, ...opts });
const atApp = (path, opts = {}) => anyHit(path, { host: 'localhost', ...opts });
const src = readFileSync(fileURLToPath(new URL('../../shared/site/tags.js', import.meta.url)), 'utf8');

let C;
before(async () => {
  C = await campaign();
  ok(await C.mgr.get('/api/site'));
  _resetForTest();
});

const cspOf = (r) => r.headers.get('content-security-policy') || '';
const directive = (csp, name) => csp.split('; ').find((p) => p.startsWith(`${name} `)) || '';

test('the hosts: exactly Google’s for Analytics or Tag Manager, Meta’s for the Pixel, added to three directives only', () => {
  assert.deepEqual(tagHosts({}), { script: [], connect: [], img: [] });
  const base = cspFor('<p>x</p>');
  assert.equal(withTagHosts(base, {}), base);
  const g = withTagHosts(base, { ga4: 'G-ABC1234' });
  assert.match(directive(g, 'script-src'), /^script-src 'self' https:\/\/www\.googletagmanager\.com$/);
  assert.match(directive(g, 'connect-src'), /google-analytics\.com/);
  assert.ok(!g.includes('facebook'));
  const m = withTagHosts(base, { meta_pixel: '1234567890' });
  assert.match(directive(m, 'script-src'), /connect\.facebook\.net/);
  assert.ok(!m.includes('google'));
  for (const d of ['default-src', 'frame-src', 'form-action', 'frame-ancestors', 'style-src']) assert.equal(directive(g, d), directive(base, d));
});

test('off, or on with no id: the page is as it was — no tags, no banner, no hosts', async () => {
  ok(await C.mgr.action('site.insights.save', { ga4: 'G-ABC1234' }));
  let r = await hit('/site/');
  assert.equal(r.status, 200);
  assert.ok(!/site-tags|googletagmanager/.test(r.text), 'off: nothing, though an id is saved');
  assert.ok(!cspOf(r).includes('googletagmanager'));
  ok(await C.mgr.action('site.insights.save', { ga4: '' }));
  ok(await C.mgr.action('workspace.insights', { on: true }));
  r = await hit('/site/');
  assert.ok(!/site-tags/.test(r.text));
  assert.ok(!cspOf(r).includes('googletagmanager'));
});

test('an id set: the ids as data, the choice’s script, the hosts in the policy; removed: gone at once', async () => {
  ok(await C.mgr.action('site.insights.save', { ga4: 'G-ABC1234', meta_pixel: '1234567890' }));
  const r = await hit('/site/');
  assert.equal(r.status, 200);
  const data = /<script type="application\/json" id="site-tags">([\s\S]*?)<\/script>/.exec(r.text);
  assert.ok(data, 'the ids as data');
  const cfg = JSON.parse(data[1]);
  assert.deepEqual(cfg.ids, { ga4: 'G-ABC1234', gtm: '', meta_pixel: '1234567890' });
  assert.equal(cfg.words.accept, 'Accept');
  assert.equal(cfg.words.decline, 'No thanks');
  assert.match(r.text, /<script src="[^"]*\/site-assets\/tags\.js" defer><\/script>/);
  assert.ok(!/googletagmanager\.com\/gtag|connect\.facebook\.net\/en_US/.test(r.text), 'nothing of theirs in the page');
  assert.match(directive(cspOf(r), 'script-src'), /googletagmanager\.com/);
  assert.match(directive(cspOf(r), 'script-src'), /connect\.facebook\.net/);
  const js = await hit('/site/site-assets/tags.js');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  ok(await C.mgr.action('site.insights.save', { ga4: '', meta_pixel: '' }));
  const gone = await hit('/site/');
  assert.ok(!/site-tags/.test(gone.text));
  assert.ok(!/googletagmanager|facebook/.test(cspOf(gone)));
});

test('the app’s own address (/site/…): never the tags, whatever is set — the sign-in cookie lives there', async () => {
  ok(await C.mgr.action('site.insights.save', { ga4: 'G-ABC1234', gtm: 'GTM-ABC123', meta_pixel: '1234567890' }));
  const onDomain = await hit('/site/');
  assert.match(onDomain.text, /id="site-tags"/, 'the campaign’s domain has them');
  for (const path of ['/site/', '/site/sites/nope/']) {
    const r = await atApp(path);
    assert.ok([200, 404].includes(r.status), `${path} ${r.status}`);
    assert.ok(!/site-tags|tags\.js/.test(r.text), `${path}: no ids, no script`);
    assert.ok(!/googletagmanager|google-analytics|facebook/.test(cspOf(r)), `${path}: ${cspOf(r)}`);
  }
  // Another website of the campaign at /site/sites/<key>/ on the app’s address: the same.
  const site = { ws: { settings: { insights: true } }, micro: { id: 'm1' }, onDomain: false };
  assert.equal(pageExtras(site, { insights: { ga4: 'G-ABC1234' } }, {}).tags, undefined);
  assert.ok(pageExtras({ ...site, onDomain: true }, { insights: { ga4: 'G-ABC1234' } }, {}).tags);
  ok(await C.mgr.action('site.insights.save', { ga4: '', gtm: '', meta_pixel: '' }));
});

test('a plain page of the site’s own never has them', async () => {
  ok(await C.mgr.action('site.insights.save', { ga4: 'G-ABC1234' }));
  const r = await hit('/site/preferences?t=nope');
  assert.ok(!/site-tags/.test(r.text));
  assert.ok(!cspOf(r).includes('googletagmanager'));
  ok(await C.mgr.action('site.insights.save', { ga4: '' }));
});

// ── The cookie choice in the browser, against a stand-in page ──
const page = ({ ids = { ga4: 'G-ABC1234', gtm: '', meta_pixel: '' }, kept = null, cookie = '', nav = {} } = {}) => {
  const made = [];
  const el = (tag) => {
    const e = {
      tag, children: [], attrs: {}, handlers: {}, parentNode: null, textContent: '', className: '',
      setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
      addEventListener(t, f) { this.handlers[t] = f; },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; },
      focus() { this.focused = true; },
    };
    made.push(e);
    return e;
  };
  const head = el('head'); const body = el('body'); const footer = el('footer');
  const data = { textContent: JSON.stringify({ ids, words: { accept: 'Accept', decline: 'No thanks', change: 'Cookie choices', banner: 'Words', label: 'Cookie choice' } }) };
  const cleared = [];
  const doc = {
    head, body,
    getElementById: (id) => (id === 'site-tags' ? data : null),
    createElement: (t) => el(t),
    querySelector: (s) => (s === 'footer' ? footer : null),
    get cookie() { return cookie; },
    set cookie(v) { cleared.push(v); },
  };
  const store = new Map(kept ? [['site:tags', kept]] : []);
  let reloaded = 0;
  const win = { navigator: nav, location: { hostname: 'www.example-campaign.org', reload: () => { reloaded += 1; } } };
  const ls = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  new Function('window', 'document', 'localStorage', src.replace(/\(function \(\) \{ try \{ return window\.localStorage; \} catch \(e\) \{ return null; \} \}\(\)\)/, 'localStorage'))(win, doc, ls);
  const banner = () => body.children.find((c) => c.className === 'site-tags') || null;
  const loaded = () => head.children.filter((c) => c.tag === 'script').map((c) => c.src);
  const press = (v) => {
    const b = made.find((e) => e.tag === 'button' && e.attrs['data-choice'] === v && banner() && e.parentNode?.parentNode === banner());
    b.handlers.click();
  };
  const change = () => footer.children.find((c) => c.className === 'site-tags-change');
  return { win, banner, loaded, press, store, cleared, change, reloads: () => reloaded };
};

test('before an answer: the choice is shown, Accept and No thanks side by side, and nothing loads', () => {
  const p = page();
  assert.ok(p.banner(), 'shown');
  const row = p.banner().children.find((c) => c.className === 'site-tags__row');
  assert.deepEqual(row.children.map((b) => b.textContent), ['Accept', 'No thanks']);
  assert.equal(row.children[0].className, row.children[1].className, 'alike');
  assert.equal(p.banner().attrs.role, 'region');
  assert.deepEqual(p.loaded(), []);
  assert.equal(p.win.dataLayer, undefined);
  assert.ok(p.change(), 'Cookie choices at the foot of the page');
});

test('Accept: kept, and Google’s tag loads by its id; Meta’s by its own', () => {
  const p = page();
  p.press('yes');
  assert.equal(p.banner(), null);
  assert.equal(p.store.get('site:tags'), 'yes');
  assert.deepEqual(p.loaded(), ['https://www.googletagmanager.com/gtag/js?id=G-ABC1234']);
  assert.ok(p.win.dataLayer.some((a) => a[0] === 'config' && a[1] === 'G-ABC1234'));
  const again = page({ kept: 'yes', ids: { ga4: '', gtm: 'GTM-ABCD12', meta_pixel: '1234567890' } });
  assert.equal(again.banner(), null, 'not asked again');
  assert.deepEqual(again.loaded(), ['https://www.googletagmanager.com/gtm.js?id=GTM-ABCD12', 'https://connect.facebook.net/en_US/fbevents.js']);
});

test('No thanks: nothing loads, kept, not asked again', () => {
  const p = page();
  p.press('no');
  assert.equal(p.store.get('site:tags'), 'no');
  assert.deepEqual(p.loaded(), []);
  const again = page({ kept: 'no' });
  assert.equal(again.banner(), null);
  assert.deepEqual(again.loaded(), []);
});

test('a no after a yes clears their cookies and draws the page again', () => {
  const p = page({ kept: 'yes', cookie: '_ga=1; _ga_ABC=2; _gid=3; _fbp=4; site_lang=pa' });
  assert.equal(p.loaded().length, 1);
  p.change().handlers.click();
  assert.ok(p.banner(), 'asked again');
  p.press('no');
  assert.equal(p.store.get('site:tags'), 'no');
  const names = new Set(p.cleared.map((c) => c.split('=')[0]));
  assert.deepEqual([...names].sort(), ['_fbp', '_ga', '_ga_ABC', '_gid']);
  assert.ok(p.cleared.some((c) => c.includes('domain=.example-campaign.org')));
  assert.ok(!names.has('site_lang'), 'the site’s own cookies stay');
  assert.equal(p.reloads(), 1);
});

test('Do Not Track or Global Privacy Control: a no, with no choice shown and nothing loaded', () => {
  for (const nav of [{ doNotTrack: '1' }, { globalPrivacyControl: true }]) {
    const p = page({ nav, kept: 'yes' });
    assert.equal(p.banner(), null);
    assert.deepEqual(p.loaded(), []);
  }
});

test('no ids: nothing at all', () => {
  const p = page({ ids: { ga4: '', gtm: '', meta_pixel: '' } });
  assert.equal(p.banner(), null);
  assert.equal(p.change(), undefined);
});

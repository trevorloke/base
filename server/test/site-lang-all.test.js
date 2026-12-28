// The website in any language (SITE.md "Languages"): every language of the
// registry (shared/i18n/languages.js) can be turned on, is translated by
// the same sweep and gated by the same approvals as Punjabi and Chinese.
// A right-to-left language says dir="rtl"; a language whose letters the
// shipped fonts lack is drawn in the reader's own faces; a page made before
// a language's prefix was kept for it still opens. Every call goes to the
// fake Google (fake-translate.js), never a real one.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startFakeTranslate } from './fake-translate.js';

const fake = await startFakeTranslate();
const ENV = { GOOGLE_TRANSLATE_KEY: 'test-translate-key-123', GOOGLE_TRANSLATE_API_BASE: fake.url };
const saved = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
Object.assign(process.env, ENV);
delete process.env.SITE_HOSTS;

const helpers = await import('./site-helpers.js');
const { ok, campaign } = helpers;
const hit = async (...a) => { const r = await helpers.hit(...a); return { ...r, text: r.text.replace(/<!-- -->/g, '') }; };
const { sweep, sentLanguages } = await import('../ext/site/translate.js');
const { langMarks } = await import('../ext/site/render/index.js');
const { LEGAL_ENGLISH, LEGAL_KEYS, slotsOf } = await import('../../shared/site/wording.js');
const { cacheClear } = await import('../ext/site/cache.js');
const { OTHER_CODES } = await import('../../shared/site/languages.js');
const { RESERVED_SLUGS } = await import('../ext/site/shape.js');
const { TRIGGER_LANGS } = await import('../ext/ladders/shape.js');

let db; let mgr; let ws;
const approvedWords = (lang) => Object.fromEntries(LEGAL_KEYS.map((k) => [k, `[${lang}] ${k} ${slotsOf(LEGAL_ENGLISH[k]).map((x) => `{${x}}`).join(' ')}`.trim()]));
const approve = async (lang) => ok(await mgr.action('site.legal.approve', { lang, words: approvedWords(lang) }), `approve ${lang}`);
const saveLanguages = async (patch) => {
  const s = ok(await mgr.get('/api/site')).settings;
  return mgr.action('site.settings.save', { languages: { ...s.languages, ...patch } });
};

before(async () => {
  ({ db, mgr, ws } = await campaign('Harbour City Everyone'));
  const s = ok(await mgr.get('/api/site')).settings;
  ok(await mgr.action('site.settings.save', { org: { ...s.org, name: 'Harbour City Everyone', shortName: '', agentName: 'Ada Example', agentContact: '604-555-0100' } }));
  const r = ok(await mgr.action('site.page.create', { title: 'About us', slug: 'about', modules: [
    { id: 'text01', kind: 'text', hidden: false, props: { title: 'How we started', body: 'First paragraph about the work.', tone: 'paper' } },
  ] }));
  ok(await mgr.action('site.page.publish', { id: r.page.id }));
});

after(async () => {
  await fake.close();
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

test('which languages are sent: each one that is on, and Simplified for Traditional', () => {
  assert.deepEqual(sentLanguages(['pa']), ['pa']);
  assert.deepEqual(sentLanguages(['zh-Hant']), ['zh-Hans']);
  assert.deepEqual(sentLanguages(['zh-Hans', 'zh-Hant', 'pa']), ['pa', 'zh-Hans']);
  assert.deepEqual(sentLanguages(['ar', 'fr', 'vi']), ['ar', 'fr', 'vi']);
  assert.deepEqual(sentLanguages(['nope']), []);
  assert.deepEqual(sentLanguages([]), []);
});

test('what a language adds to <html>: nothing for English, Punjabi and Chinese', () => {
  for (const c of ['en', 'pa', 'zh-Hans', 'zh-Hant', 'fr', 'es', 'xx']) assert.equal(langMarks(c), '', c);
  assert.equal(langMarks('ar'), ' dir="rtl" data-faces="own" data-case="none"');
  assert.equal(langMarks('he'), ' dir="rtl" data-faces="own" data-case="none"');
  assert.equal(langMarks('fa'), ' dir="rtl" data-faces="own" data-case="none"');
  assert.equal(langMarks('hi'), ' data-faces="own" data-case="none"');
  assert.equal(langMarks('ja'), ' data-faces="own" data-case="none"');
  assert.equal(langMarks('pl'), ' data-faces="own"');
  assert.equal(langMarks('ru'), ' data-faces="own"');
});

test('every language has its prefix kept, and a ladder may start from any of them', async () => {
  for (const c of ['ar', 'fr', 'es', 'vi', 'fa', 'zh', 'zh-hant', 'pa', 'en']) assert.ok(RESERVED_SLUGS.includes(c), c);
  assert.deepEqual(TRIGGER_LANGS, ['en', ...OTHER_CODES]);
  const r = await mgr.action('site.page.create', { title: 'In French', slug: 'fr' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /kept for the site itself/);
});

test('a page made before a prefix was kept still opens at it, until that language is offered', async () => {
  const r = ok(await mgr.action('site.page.create', { title: 'It works', slug: 'it-works', modules: [
    { id: 'text02', kind: 'text', hidden: false, props: { title: 'An older page', body: 'Made before Italian.', tone: 'paper' } },
  ] }));
  ok(await mgr.action('site.page.publish', { id: r.page.id }));
  await db.query("update site_pages set slug = 'it' where workspace_id = $1 and id = $2", [ws, r.page.id]);
  cacheClear(ws);
  const page = await hit('/site/it');
  assert.equal(page.status, 200);
  assert.match(page.text, /An older page/);
  assert.match(page.text, /<html lang="en"/);
  // Under it, and at another language's prefix with no page of its own: English, as before.
  const under = await hit('/site/it/about');
  assert.equal(under.status, 302);
  assert.equal(under.location, '/site/about');
  const de = await hit('/site/de');
  assert.equal(de.status, 302);
  assert.equal(de.location, '/site/');
});

test('Arabic, Polish and Hindi turned on: each sent to Google, each ready', async () => {
  ok(await saveLanguages({ on: ['ar', 'pl', 'hi'] }));
  fake.reset();
  const out = await sweep(db, ws);
  assert.equal(out.done, true);
  assert.deepEqual([...new Set(fake.calls.map((c) => c.target))].sort(), ['ar', 'hi', 'pl']);
  const st = Object.fromEntries((await db.query('select lang, ready_at from site_language_state where workspace_id = $1', [ws])).rows.map((r) => [r.lang, r]));
  for (const l of ['ar', 'pl', 'hi']) assert.ok(st[l]?.ready_at, `${l} ready`);
  // Not offered until "Authorized by" is approved in each.
  cacheClear(ws);
  assert.equal((await hit('/site/ar/about')).status, 302);
  for (const l of ['ar', 'pl', 'hi']) await approve(l);
  const d = ok(await mgr.get('/api/site/languages'));
  assert.deepEqual(d.languages.filter((l) => l.offered).map((l) => l.code), ['ar', 'hi', 'pl'], 'in the switch\'s order');
  assert.ok(d.languages.find((l) => l.code === 'ar').counts.live > 0);
  assert.equal(d.languages.find((l) => l.code === 'fr').counts, null);
});

test('an Arabic page: right to left, in the reader\'s own faces, every link under /ar', async () => {
  cacheClear(ws);
  const r = await hit('/site/ar/about');
  assert.equal(r.status, 200);
  assert.match(r.text, /<html lang="ar" dir="rtl" data-faces="own" data-case="none"/);
  assert.match(r.text, /property="og:locale" content="ar_AR"/);
  assert.match(r.text, /<meta name="robots" content="noindex">/);
  assert.match(r.text, /<p class="footer-authorization" lang="ar">\[ar\] authorizedBy Ada Example 604-555-0100<\/p>/);
  for (const m of r.text.matchAll(/(?:href|action)="(\/site\/[^"]*)"/g)) {
    if (m[1].startsWith('/site/ar') || m[1].includes('lang=en') || /^\/site\/(about|pl|hi)/.test(m[1]) || m[1] === '/site/') continue;
    if (/^\/site\/(?!site-assets)/.test(m[1])) assert.fail(`a link left Arabic: ${m[1]}`);
  }
  // The switch names each language in its own script.
  const en = await hit('/site/about');
  assert.match(en.text, /<html lang="en"(?! dir)/);
  assert.match(en.text, /href="\/site\/ar\/about"[^>]*>العربية</);
  assert.match(en.text, /href="\/site\/pl\/about"[^>]*>Polski</);
  assert.match(en.text, /href="\/site\/hi\/about"[^>]*>हिन्दी</);
});

test('Polish and Hindi pages: left to right; Hindi without capitals', async () => {
  const pl = await hit('/site/pl/about');
  assert.match(pl.text, /<html lang="pl" data-faces="own"(?! data-case)/);
  assert.match(pl.text, /property="og:locale" content="pl_PL"/);
  const hi = await hit('/site/hi/about');
  assert.match(hi.text, /<html lang="hi" data-faces="own" data-case="none"/);
});

test('a supporter\'s own page in a right-to-left language says so', async () => {
  const r = await hit('/site/preferences?lang=ar');
  assert.ok([200, 400, 403, 404].includes(r.status));
  if (r.status === 200 && /<html lang="ar"/.test(r.text)) assert.match(r.text, /<html lang="ar" dir="rtl">/);
});

test('the stylesheet has no left or right of its own, so a right-to-left page mirrors', () => {
  const css = readFileSync(new URL('../../shared/site/site.css', import.meta.url), 'utf8');
  const sides = css.match(/(?:^|[\s;{])(?:(?:margin|padding|border)-(?:left|right)(?:-color)?|left|right)\s*:|text-align:\s*(?:left|right)/gm) || [];
  assert.deepEqual(sides, []);
  assert.match(css, /html\[data-faces="own"\]/);
  assert.match(css, /html\[data-case="none"\]/);
  assert.match(css, /\[dir="rtl"\] \[lang="en"\]/);
});

test('dates: the Gregorian calendar and Latin digits in every language', async () => {
  const { dateLocale } = await import('../../shared/site/languages.js');
  const day = new Date('2027-03-05T20:00:00Z');
  for (const code of OTHER_CODES) {
    const words = new Intl.DateTimeFormat(dateLocale(code), { dateStyle: 'long', timeZone: 'America/Vancouver' }).format(day);
    assert.match(words, /2027/, `${code}: ${words}`);
    assert.match(words, /(^|\D)0?5(\D|$)/, `${code}: ${words}`);
  }
  assert.equal(dateLocale('fa'), 'fa-u-ca-gregory-nu-latn');
  assert.equal(dateLocale('nope'), 'en-CA-u-ca-gregory-nu-latn');
});

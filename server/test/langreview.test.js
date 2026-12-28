// The app in another language (ext/langreview): base.win ships drafted
// words; a manager approves a part of a language, then switches it on;
// only then may a member pick it. A word whose English or whose shipped
// translation changes after the approval goes back to English.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client } from './helpers.js';
import '../index.js';
import { hashOf } from '../../shared/i18n/catalogue.js';
import { _setCatalogueForTest, _setShippedForTest, REVIEW_CODES } from '../ext/langreview/index.js';

const tag = Math.random().toString(36).slice(2, 8);
const mail = (who) => `${who}.lr.${tag}@example.org`;
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
let mgr; let vol;

const english = {
  words: {
    'today.hello': 'Hello {name}', 'today.doors': { one: '{n} door', other: '{n} doors' }, 'common.save': 'Save',
    'email.unsubscribe': 'Unsubscribe', 'site.donate': 'Donate',
  },
  areaOf: { 'today.hello': 'today', 'today.doors': 'today', 'common.save': 'common', 'email.unsubscribe': 'email', 'site.donate': 'site' },
};
const entry = (key, text, from = english.words[key]) => ({ text, source_hash: hashOf(from), origin: 'claude' });
let shipped;
const french = () => ({
  'today.hello': entry('today.hello', 'Bonjour {name}'),
  'today.doors': entry('today.doors', { one: '{n} porte', many: '{n} de portes', other: '{n} portes' }),
  'common.save': entry('common.save', 'Enregistrer'),
  'email.unsubscribe': entry('email.unsubscribe', 'Se désabonner'),
  'site.donate': entry('site.donate', 'Faire un don'),
});

before(async () => {
  await freshDb();
  _setCatalogueForTest(english);
  shipped = { fr: french() };
  _setShippedForTest((code) => shipped[code] || {});
  mgr = new Client();
  assert.ok((await mgr.signup({ workspaceName: `Languages ${tag}`, email: mail('mgr'), jurisdiction: 'bc-municipal' })).json.workspace.id);
  const inv = await mgr.action('member.invite', { email: mail('vol'), role: 'volunteer' });
  vol = new Client();
  ok(await vol.post('/api/auth/join', { token: inv.json.joinUrl.split('/join/')[1], name: 'Vic Volunteer', password: 'langreview-1' }));
});
after(() => { _setCatalogueForTest(null); _setShippedForTest(null); });

test('only the app’s own languages can be reviewed', () => {
  assert.ok(REVIEW_CODES.includes('fr') && REVIEW_CODES.includes('ar'));
  assert.ok(!REVIEW_CODES.includes('en'));
  assert.ok(!REVIEW_CODES.includes('pl'), 'a website-only language has no app words');
  assert.equal(REVIEW_CODES.length, 16);
});

test('before anything: English only, and a manager sees what is shipped', async () => {
  assert.deepEqual(ok(await vol.get('/api/i18n/offered')).offered.map((l) => l.code), ['en']);
  assert.deepEqual(ok(await vol.get('/api/i18n/words?lang=fr')), { lang: 'en', words: {}, english: [] });
  assert.equal((await vol.get('/api/i18n/languages')).status, 403);
  const d = ok(await mgr.get('/api/i18n/languages'));
  assert.deepEqual(d.languages.map((l) => l.code), ['fr'], 'only languages with words shipped');
  const fr = d.languages[0];
  assert.equal(fr.on, false);
  assert.deepEqual(fr.parts.app, { words: 3, of: 3, approved_at: null, waiting: 3 });
  assert.deepEqual(fr.parts.messages, { words: 1, of: 1, approved_at: null, waiting: 1 });
  const words = ok(await mgr.get('/api/i18n/languages/fr/app')).words;
  assert.deepEqual(words.map((w) => w.key), ['common.save', 'today.doors', 'today.hello']);
  assert.equal(words[2].english, 'Hello {name}');
  assert.equal(words[2].text, 'Bonjour {name}');
});

test('a language cannot be switched on before its app words are approved; only a manager approves', async () => {
  const early = await mgr.action('language.switch', { lang: 'fr', on: true });
  assert.equal(early.status, 409);
  assert.match(early.json.error, /Approve the app’s words in French first/);
  assert.equal((await vol.action('language.approve', { lang: 'fr', part: 'app' })).status, 403);
  assert.equal((await mgr.action('language.approve', { lang: 'pl', part: 'app' })).status, 400, 'not an app language');
  assert.equal((await mgr.action('language.approve', { lang: 'de', part: 'app' })).status, 409, 'nothing shipped in German');
});

test('approved and switched on: members may pick it, and get only the approved part', async () => {
  const a = ok(await mgr.action('language.approve', { lang: 'fr', part: 'app' }));
  assert.equal(a.words, 3);
  assert.deepEqual(ok(await vol.get('/api/i18n/offered')).offered.map((l) => l.code), ['en'], 'approved is not yet on');
  assert.deepEqual(ok(await mgr.action('language.switch', { lang: 'fr', on: true })).on, ['fr']);
  assert.deepEqual(ok(await vol.get('/api/i18n/offered')).offered, [
    { code: 'en', label: 'English', name: 'English', dir: 'ltr' }, { code: 'fr', label: 'Français', name: 'French', dir: 'ltr' },
  ]);
  const w = ok(await vol.get('/api/i18n/words?lang=fr'));
  assert.equal(w.lang, 'fr');
  assert.deepEqual(w.words, {}, 'no wording of the campaign’s own yet');
  assert.deepEqual(w.english, ['email.unsubscribe', 'site.donate'], 'parts not approved stay English');
  const d = ok(await mgr.get('/api/i18n/languages')).languages[0];
  assert.equal(d.on, true);
  assert.equal(d.parts.app.waiting, 0);
  assert.ok(d.parts.app.approved_at);
});

test('English changed, or the shipped words changed, since the approval: that word is English again', async () => {
  english.words['today.hello'] = 'Hi {name}';
  shipped.fr['common.save'] = entry('common.save', 'Sauvegarder');
  const w = ok(await vol.get('/api/i18n/words?lang=fr'));
  assert.ok(w.english.includes('common.save'), 'a new translation nobody here approved');
  assert.ok(!w.english.includes('today.doors'));
  const d = ok(await mgr.get('/api/i18n/languages')).languages[0];
  assert.equal(d.parts.app.words, 2, 'the stale word is not shipped any more');
  assert.equal(d.parts.app.waiting, 1);
  // Approving again accepts today's words.
  ok(await mgr.action('language.approve', { lang: 'fr', part: 'app' }));
  assert.ok(!ok(await vol.get('/api/i18n/words?lang=fr')).english.includes('common.save'));
  english.words['today.hello'] = 'Hello {name}';
});

test('withdrawn: nobody may pick it', async () => {
  ok(await mgr.action('language.withdraw', { lang: 'fr', part: 'app' }));
  assert.deepEqual(ok(await vol.get('/api/i18n/offered')).offered.map((l) => l.code), ['en']);
  assert.equal(ok(await vol.get('/api/i18n/words?lang=fr')).lang, 'en');
  assert.equal(ok(await mgr.get('/api/i18n/languages')).languages[0].on, false);
});

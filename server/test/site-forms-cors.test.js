// The newsletter sign-up from base.win's own front page (apps/front, a
// static page at https://base.win) to the CRM's own website form at
// https://hq.base.win/site/api/forms/newsletter (ext/site/forms.js,
// SITE.md "Public forms", BASE_FORM_ORIGINS):
//   · a listed origin may read the newsletter's answer (Access-Control-
//     Allow-Origin: that origin, Vary: Origin), never "*" and never with
//     credentials; every other origin, every other kind, and every server
//     without the setting (each client's, staging) hears nothing new;
//   · the same rules as every website form: the consent box is a must, a
//     form from another site is refused, the honeypot keeps nothing, too
//     many tries from one address wait, and the answer never says whether
//     the address was already on file;
//   · what one sign-up records: the person, the list, and the consent in
//     the words the page shows (shared/site/wording.js), with the source it
//     came from.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { hit, send, campaign, personBy } from './site-helpers.js';
import { consentWords } from '../../shared/site/wording.js';
import { formOrigins } from '../ext/site/forms.js';
import { consentWording } from '../ext/site/shape.js';
import baseSeed from '../ext/site/seeds/base.js';

const FRONT = 'https://base.win';
const WWW = 'https://www.base.win';
const ACAO = 'access-control-allow-origin';
let db, ws;
const had = { origins: process.env.BASE_FORM_ORIGINS, max: process.env.SITE_FORMS_PER_MINUTE };

// The suite runs under a client's preset; hq is BASE_BRAND=base, whose
// website starts from the base seed with the workspace's name (base.win).
before(async () => {
  ({ db, ws } = await campaign('base.win'));
  await hit('/site/');
  const org = baseSeed({ name: 'base.win' }).settings.org;
  await db.query('update site_settings set org = $2 where workspace_id = $1', [ws, JSON.stringify(org)]);
});

test('hq’s website, made from the base seed under the name base.win, records the words the front page shows', () => {
  const { org, seo } = baseSeed({ name: 'base.win' }).settings;
  assert.equal(consentWording(org, seo).newsletter, 'By signing up you agree to get email from base.win. Unsubscribe at any time.');
});
after(() => {
  for (const [k, v] of [['BASE_FORM_ORIGINS', had.origins], ['SITE_FORMS_PER_MINUTE', had.max]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
const listed = (v = `${FRONT},${WWW}`) => { process.env.BASE_FORM_ORIGINS = v; };
const unset = () => { delete process.env.BASE_FORM_ORIGINS; };

// As the front page sends it: a plain form body that asks for JSON back
// (a "simple" request, so no preflight), from base.win to hq.base.win.
const fromFront = (form, { origin = FRONT, site = 'same-site', ip, kind = 'newsletter' } = {}) => hit(`/site/api/forms/${kind}`, {
  method: 'POST', form, ip, headers: { origin, accept: 'application/json', 'sec-fetch-site': site },
});
const signUp = (email, more = {}) => ({ email, consent_email: '1', client_key: crypto.randomUUID(), source: 'base.win-website', website: '', ...more });
const noCredentials = (r) => {
  assert.equal(r.headers.get('access-control-allow-credentials'), null, 'never with credentials');
  assert.notEqual(r.headers.get(ACAO), '*', 'never "*"');
};

test('the setting: exact https origins only, anything else in it dropped', () => {
  listed(' https://base.win/ , https://www.base.win,http://base.win,*,https://*.base.win,base.win,https://evil.example/path ');
  assert.deepEqual(formOrigins(), [FRONT, WWW]);
  unset();
  assert.deepEqual(formOrigins(), []);
});

test('a sign-up from base.win: 200 JSON the page can read, and the person, the list and the consent kept', async () => {
  listed();
  const r = await fromFront(signUp('Front.Reader@Example.org', { first_name: 'Ria' }));
  assert.equal(r.status, 200, r.text);
  assert.equal(r.headers.get(ACAO), FRONT);
  assert.match(r.headers.get('vary') || '', /Origin/i);
  noCredentials(r);
  assert.deepEqual(Object.keys(r.json).sort(), ['ok', 'ref_code']);
  const [p] = await personBy(db, ws, "lower(email) = 'front.reader@example.org'");
  assert.equal(p.first_name, 'Ria');
  const sub = (await db.query('select status from subscriptions where workspace_id = $1 and email = $2', [ws, 'front.reader@example.org'])).rows[0];
  assert.equal(sub.status, 'subscribed');
  const consent = (await db.query("select granted, wording, source, address from consent_events where workspace_id = $1 and person_id = $2 and channel = 'email'", [ws, p.id])).rows;
  assert.deepEqual(consent, [{ granted: true, wording: consentWords('base.win').newsletter, source: 'website-newsletter', address: 'front.reader@example.org' }]);
  const action = (await db.query("select source from site_actions where workspace_id = $1 and person_id = $2 and kind = 'newsletter'", [ws, p.id])).rows[0];
  assert.equal(action.source, 'base.win-website', 'where it came from');
  // The same as JSON (a preflighted post), and from www.
  const j = await hit('/site/api/forms/newsletter', { method: 'POST', body: signUp('json.reader@example.org'), headers: { origin: WWW, 'sec-fetch-site': 'same-site' } });
  assert.equal(j.status, 200, j.text);
  assert.equal(j.headers.get(ACAO), WWW);
  noCredentials(j);
});

test('the consent box is a must: refused, in words the page can show, and nothing kept', async () => {
  listed();
  const r = await fromFront(signUp('no.box@example.org', { consent_email: '' }));
  assert.equal(r.status, 400);
  assert.equal(r.json.field, 'consent_email');
  assert.equal(r.headers.get(ACAO), FRONT, 'the page reads why');
  assert.equal((await personBy(db, ws, "lower(email) = 'no.box@example.org'")).length, 0);
  const none = await fromFront({ consent_email: '1', client_key: crypto.randomUUID() });
  assert.equal(none.status, 400);
});

test('any other origin, any other kind, or a server without the setting: no way in for a page', async () => {
  listed();
  for (const origin of ['https://evil.example', 'http://base.win', 'https://base.win.evil.example', 'null']) {
    const r = await fromFront(signUp(`other.${Math.random().toString(36).slice(2, 8)}@example.org`), { origin });
    assert.equal(r.headers.get(ACAO), null, origin);
    noCredentials(r);
  }
  for (const kind of ['donate', 'join', 'tickets', 'contact', 'petition', 'volunteer']) {
    const r = await fromFront({ email: 'kind@example.org' }, { kind });
    assert.equal(r.headers.get(ACAO), null, kind);
  }
  unset();
  const r = await fromFront(signUp('unset@example.org'));
  assert.equal(r.status, 200, 'the form works as before');
  assert.equal(r.headers.get(ACAO), null, 'every client’s server and staging: nothing new');
  assert.equal(r.headers.get('vary'), null);
});

test('a form from another site is still refused, listed or not', async () => {
  listed();
  const r = await fromFront(signUp('cross@example.org'), { site: 'cross-site', origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  assert.equal(r.headers.get(ACAO), null);
  assert.equal((await personBy(db, ws, "lower(email) = 'cross@example.org'")).length, 0);
});

test('the preflight: 204 with the headers for a listed origin, nothing that lets anyone else in', async () => {
  listed();
  const pre = (origin, kind = 'newsletter') => hit(`/site/api/forms/${kind}`, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
  const yes = await pre(FRONT);
  assert.equal(yes.status, 204);
  assert.equal(yes.headers.get(ACAO), FRONT);
  assert.equal(yes.headers.get('access-control-allow-methods'), 'POST');
  assert.equal(yes.headers.get('access-control-allow-headers'), 'content-type, accept');
  assert.equal(yes.headers.get('access-control-max-age'), '600');
  noCredentials(yes);
  for (const [origin, kind] of [['https://evil.example', 'newsletter'], [FRONT, 'donate'], [FRONT, 'join']]) {
    const no = await pre(origin, kind);
    assert.equal(no.status, 204);
    for (const h of [ACAO, 'access-control-allow-methods', 'access-control-allow-headers']) assert.equal(no.headers.get(h), null, `${origin} ${kind} ${h}`);
  }
  unset();
  const off = await pre(FRONT);
  assert.equal(off.headers.get(ACAO), null);
});

test('the answer never says whether the address was on file, and a retry never adds a second person', async () => {
  listed();
  const first = await fromFront(signUp('known@example.org'));
  const again = await fromFront(signUp('known@example.org'));
  const fresh = await fromFront(signUp('brand.new@example.org'));
  const shape = (j) => Object.keys(j).sort().map((k) => `${k}:${typeof j[k]}:${String(j[k]).length}`);
  assert.deepEqual([first.status, again.status, fresh.status], [200, 200, 200]);
  assert.deepEqual(shape(again.json), shape(fresh.json));
  const [known] = await personBy(db, ws, "lower(email) = 'known@example.org'");
  assert.notEqual(again.json.ref_code, known.attrs.ref_code, 'never their own code');
  const key = crypto.randomUUID();
  const one = await fromFront(signUp('retry@example.org', { client_key: key }));
  const two = await fromFront(signUp('retry@example.org', { client_key: key }));
  assert.deepEqual(one.json, two.json);
  assert.equal((await personBy(db, ws, "lower(email) = 'retry@example.org'")).length, 1);
  // Someone who left the list is not put back by a website form; they hear ok.
  await db.query("update subscriptions set status = 'unsubscribed' where workspace_id = $1 and email = 'known@example.org'", [ws]);
  const back = await fromFront(signUp('known@example.org'));
  assert.equal(back.status, 200);
  const sub = (await db.query('select status from subscriptions where workspace_id = $1 and email = $2', [ws, 'known@example.org'])).rows[0];
  assert.equal(sub.status, 'unsubscribed');
});

test('the honeypot keeps nothing; too many tries from one address wait — and the page can read both', async () => {
  listed();
  const bot = await fromFront(signUp('bot@example.org', { website: 'https://spam.example' }));
  assert.equal(bot.status, 200);
  assert.equal(bot.json.ok, true, 'a bot hears what a person would');
  assert.equal(bot.headers.get(ACAO), FRONT);
  assert.equal((await personBy(db, ws, "lower(email) = 'bot@example.org'")).length, 0);
  process.env.SITE_FORMS_PER_MINUTE = '2';
  const ip = '203.0.113.77';
  const answers = [];
  for (let i = 0; i < 3; i += 1) answers.push(await fromFront(signUp(`busy${i}@example.org`), { ip }));
  assert.deepEqual(answers.map((r) => r.status), [200, 200, 429]);
  assert.match(answers[2].json.error, /Too many tries/);
  assert.equal(answers[2].headers.get(ACAO), FRONT);
  assert.equal((await personBy(db, ws, "lower(email) = 'busy2@example.org'")).length, 0);
  delete process.env.SITE_FORMS_PER_MINUTE;
});

test('a sign-up reads nothing back: the route answers only ok, a code that is nobody’s or a reason', async () => {
  listed();
  const r = await fromFront(signUp('reads.nothing@example.org'));
  assert.deepEqual(Object.keys(r.json).sort(), ['ok', 'ref_code']);
  // Nothing else under the site's /api answers a GET from the front page.
  const g = await hit('/site/api/forms/newsletter', { headers: { origin: FRONT } });
  assert.notEqual(g.status, 200);
  assert.equal(g.headers.get(ACAO), null);
});

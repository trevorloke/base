// The demo in the app (DEMO.md 3.11, lane D4): the chooser's lists and
// words, the bar's time left, the invitation to book a call (once a visit),
// the nav less a kind's hidden areas, the 410 "your sample ended" answer,
// the sample map drawn from the sample's own pins, and the version line
// hidden on the demo while a client's, staging's and the control centre's
// stay exactly as they were.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import './helpers.js';
import { app } from '../index.js';
import { versionOf, lineOf } from '../../shared/version.js';
import { bothNames } from '../../shared/old-names.js';
import { currentVersion, shownVersion, versionHiddenHere, HIDDEN } from '../lib/version.js';
import { NOTICE, BOOK_URL as SERVER_BOOK, CONTACT as SERVER_CONTACT } from '../routes/demo.js';
import { KINDS } from '../demo/kinds/index.js';
import { PLACES } from '../demo/places/index.js';
import { SCREENS } from '../demo/off.js';
import { opsVersion, opsPlace, notesHeld } from '../../apps/platform/version.mjs';
import { running } from '../lib/running.js';
import { countSource } from '../../scripts/i18n-count.mjs';
import english from '../../shared/i18n/en/demo.js';
import { partOf } from '../../shared/i18n/areas.js';
import {
  t, BOOK_URL, CONTACT, ENDED_PATH, demoOf, demoServer, versionHidden, markDemoPage, _resetDemoPageForTest, timeLeft, inviteDue,
  inviteShown, markInviteShown, INVITE_SCREENS, INVITE_AFTER_MS, withoutAreasOff, shapeChoices, readyLines, firstReady, screenOf,
  keptPicks, keepPicks, chooserParts, openNeedsConfirm, inviteEscape,
} from '../../web/src/demo.js';
import { demoEnded, goDemoEnded, _resetDemoEndedForTest } from '../../web/src/api.js';
import { streetOf, streetsFrom, drawTile, onSampleMap, mapCredit, cardPersons, googleOnDemo, sampleNote, googleDownWords } from '../../web/src/components/SampleGrid.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (f) => readFileSync(`${ROOT}${f}`, 'utf8');
const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };

// ── Words ──
test('the chooser’s and the bar’s words are in the language layer, and agree with the server', () => {
  assert.equal(partOf('demo'), 'app', 'its own area, reviewed with the app');
  assert.equal(t('demo.try.notice'), NOTICE, 'the made-up-data notice is the server’s sentence');
  assert.equal(BOOK_URL, 'https://calendar.app.google/UmrChmWmgmzM3AAf9');
  assert.equal(BOOK_URL, SERVER_BOOK);
  assert.equal(CONTACT, 'go@base.win');
  assert.equal(CONTACT, SERVER_CONTACT);
  for (const k of KINDS) assert.ok(Object.hasOwn(english, `demo.kind.${k.key}`), `a word for the kind ${k.key}`);
  for (const p of PLACES) assert.ok(Object.hasOwn(english, `demo.place.${p.key}`), `a word for the city ${p.key}`);
  // Every new file of the lane has no words written into the code.
  for (const f of ['web/src/demo.js', 'web/src/pages/DemoStart.jsx', 'web/src/components/DemoBar.jsx', 'web/src/components/SampleGrid.js']) {
    assert.equal(countSource(read(f)), 0, `${f} has its words through t()`);
  }
});

// ── The chooser's lists ──
test('the chooser: the owner’s three kinds in order, eleven cities in the owner’s order, only what is built is ready', () => {
  const c = shapeChoices({ kinds: KINDS, places: PLACES });
  assert.deepEqual(c.kinds.map((k) => k.label), ['Election campaign', 'Nonprofit or advocacy group', 'Fundraising campaign']);
  assert.deepEqual(c.kinds.map((k) => k.preview), [false, false, false]);
  assert.deepEqual(c.places.map((p) => p.label), ['Vancouver', 'New York', 'London', 'Paris', 'Berlin', 'Tokyo', 'Mumbai', 'Cape Town', 'Brisbane', 'Auckland', 'Rio de Janeiro']);
  // Three kinds built and listed (server/demo/kinds/), in five cities (server/demo/places/).
  assert.deepEqual(c.kinds.filter((k) => k.ready).map((k) => k.key), ['political', 'nonprofit', 'fundraising']);
  assert.deepEqual(c.places.filter((p) => p.ready).map((p) => p.key), ['vancouver', 'new-york', 'london', 'paris', 'berlin']);
  assert.deepEqual(readyLines(c), {
    kinds: 'Ready now: Election campaign, Nonprofit or advocacy group, Fundraising campaign.',
    places: 'Ready now: Vancouver, New York, London, Paris, Berlin. 6 more cities are coming soon.',
  });
  assert.equal(firstReady(c.kinds, 'charity'), 'political', 'a kind that is not ready is never picked');
  assert.equal(firstReady(c.kinds, 'union'), 'political', 'a kept pick of a kind off the chooser falls back to the first');
  assert.equal(firstReady(c.kinds, 'fundraising'), 'fundraising');
  assert.equal(firstReady(c.places, 'vancouver'), 'vancouver');
  assert.equal(firstReady([{ key: 'x', ready: false }]), null);
  // A list the server sends badly is no list, never an error.
  assert.deepEqual(shapeChoices(null), { kinds: [], places: [] });
  assert.deepEqual(shapeChoices({ kinds: [null, { key: 7 }], places: 'x' }), { kinds: [], places: [] });
  // A kind the app has no word for yet shows the server's label.
  assert.equal(shapeChoices({ kinds: [{ key: 'later', label: 'Later kind', ready: false }] }).kinds[0].label, 'Later kind');
  // One ready of each: said in the singular.
  assert.equal(readyLines({ kinds: [{ label: 'A', ready: true }, { label: 'B', ready: false }], places: [] }).kinds, 'Ready now: A. One more kind is coming soon.');
});

test('the picks a visitor last opened are kept for “Start a new one”, in this tab only', () => {
  const s = store();
  assert.equal(keptPicks(s), null);
  keepPicks(s, { kind: 'political', place: 'vancouver', extra: 'x' });
  assert.deepEqual(keptPicks(s), { kind: 'political', place: 'vancouver' });
  s.setItem('base-win:demo-picks:v1', '{bad');
  assert.equal(keptPicks(s), null);
  assert.equal(keptPicks(null), null);
});

// ── The bar ──
test('the bar’s time left: hours, then minutes, then ended, never rounded up', () => {
  const at = Date.parse('2026-12-02T00:00:00Z');
  const end = new Date(at + 24 * 3_600_000).toISOString();
  assert.equal(timeLeft(end, at).text, 'Ends in 24 hours');
  assert.equal(timeLeft(end, at + 1).text, 'Ends in 23 hours');
  assert.equal(timeLeft(end, at + 23 * 3_600_000).text, 'Ends in 1 hour');
  assert.equal(timeLeft(end, at + 23 * 3_600_000 + 1).text, 'Ends in 59 minutes');
  assert.equal(timeLeft(end, at + 24 * 3_600_000 - 60_000).text, 'Ends in 1 minute');
  assert.equal(timeLeft(end, at + 24 * 3_600_000 - 5_000).text, 'Ends in 1 minute');
  assert.deepEqual(timeLeft(end, at + 24 * 3_600_000), { ended: true, text: 'Ended' });
  assert.equal(timeLeft(null, at), null);
  assert.equal(timeLeft('not a date', at), null);
});

test('the invitation to book a call: due after three screens or two minutes, once a visit', () => {
  assert.equal(INVITE_SCREENS, 3);
  assert.equal(INVITE_AFTER_MS, 120_000);
  const since = 1_000_000;
  assert.equal(inviteDue({ screens: 0, since, nowMs: since }), false);
  assert.equal(inviteDue({ screens: 2, since, nowMs: since + 119_999 }), false);
  assert.equal(inviteDue({ screens: 3, since, nowMs: since }), true);
  assert.equal(inviteDue({ screens: 0, since, nowMs: since + 120_000 }), true);
  assert.equal(inviteDue({ screens: 9, since, nowMs: since + 999_999, shown: true }), false, 'never twice');
  assert.equal(inviteDue({ screens: 0, since: null, nowMs: since }), false);
  const s = store();
  assert.equal(inviteShown(s), false);
  markInviteShown(s);
  assert.equal(inviteShown(s), true);
  // Storage blocked: never an error.
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(inviteShown(blocked), false);
  assert.doesNotThrow(() => markInviteShown(blocked));
});

test('the nav: a kind’s hidden areas are left out on the demo; everywhere else the nav is the same list', () => {
  const nav = [{ to: '/', label: 'Today' }, { to: '/money', area: 'money' }, { to: '/signs', area: 'signs' }, { to: '/website/languages', area: 'site_words' }];
  const client = { org: { env: 'production', demo: { kind: null, areasOff: [] } } };
  assert.equal(withoutAreasOff(nav, client), nav, 'a client’s nav: the very same list');
  assert.equal(withoutAreasOff(nav, { org: { env: 'staging' } }), nav, 'staging’s nav: the very same list');
  assert.equal(withoutAreasOff(nav, undefined), nav);
  const union = { org: { env: 'demo', demo: { kind: 'union', areasOff: ['money', 'site_words'] } } };
  assert.deepEqual(withoutAreasOff(nav, union).map((n) => n.to), ['/', '/signs']);
  assert.equal(withoutAreasOff(nav, { org: { demo: { kind: 'political', areasOff: [] } } }), nav);
  assert.equal(demoOf(client), null);
  assert.equal(demoOf(union).kind, 'union');
  assert.equal(demoServer(client), false);
  assert.equal(demoServer({ org: { env: 'staging' } }), false);
  assert.equal(demoServer({ org: { env: 'demo' } }), true);
  assert.equal(onSampleMap(client), false);
  assert.equal(onSampleMap(union), true);
});

test('the screens counted are the app’s own, from the address', () => {
  assert.equal(screenOf('/'), 'home');
  assert.equal(screenOf('/people/12'), 'people');
  assert.equal(screenOf('/money?new=1'), 'money');
  assert.equal(screenOf('/%3Cx%3E'), 'home', 'anything odd counts as nothing new');
  for (const p of ['/', '/map', '/people', '/shifts', '/money', '/outreach', '/website', '/activity']) assert.ok(SCREENS.includes(screenOf(p)), p);
});

// ── 410: the sample ended ──
test('a 410 that says the sample ended goes to the chooser once; nothing else does', () => {
  assert.equal(ENDED_PATH, '/try?ended=1');
  assert.equal(demoEnded(410, { demoEnded: true }), true);
  assert.equal(demoEnded(410, {}), false, 'only the demo says it');
  assert.equal(demoEnded(401, { demoEnded: true }), false);
  assert.equal(demoEnded(410, null), false);
  const went = [];
  const win = (pathname) => ({ location: { pathname, assign: (to) => went.push(to) } });
  _resetDemoEndedForTest();
  assert.equal(goDemoEnded(win('/admin/people')), true);
  assert.equal(goDemoEnded(win('/admin/people')), false, 'once, never a loop of loads');
  _resetDemoEndedForTest();
  assert.equal(goDemoEnded(win('/try')), false, 'already on the chooser');
  assert.deepEqual(went, ['/try?ended=1']);
  _resetDemoEndedForTest();
  assert.match(read('web/src/api.js'), /if \(demoEnded\(res\.status, body\) && typeof window !== 'undefined'\) goDemoEnded\(window\);/);
});

// ── The sample map ──
test('the sample map: each street from its own pins, drawn on paper, nothing fetched', () => {
  assert.equal(streetOf('9912 Main St, Vancouver'), 'Main St');
  assert.equal(streetOf('9901A  E 10th Ave'), 'E 10th Ave');
  assert.equal(streetOf('Main St'), null);
  assert.equal(streetOf(null), null);
  const persons = [
    { address: '9910 Main St, Vancouver', lat: 49.26, lng: -123.10 },
    { address: '9950 Main St, Vancouver', lat: 49.262, lng: -123.10 },
    { address: '9930 Main St, Vancouver', lat: 49.261, lng: -123.10 },
    { address: '9920 Quebec St, Vancouver', lat: 49.26, lng: -123.103 },
    { address: '9921 Lonely Rd', lat: 49.25, lng: -123.2 },
    { address: '9922 Lonely Rd', lat: null, lng: -123.2 },
    { address: 'no number here', lat: 49.25, lng: -123.2 },
  ];
  const streets = streetsFrom(persons);
  assert.deepEqual(streets.map((s) => s.name), ['Main St'], 'a street needs two pins');
  const [main] = streets;
  const lats = [main.a[0], main.b[0]].sort();
  assert.ok(Math.abs(lats[0] - 49.2596) < 1e-9 && Math.abs(lats[1] - 49.2624) < 1e-9, 'its first and last pins, a fifth longer each way');
  assert.deepEqual(streetsFrom(null), []);
  const calls = [];
  const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : (...a) => calls.push([k, ...a])), set: (o, k, v) => { o[k] = v; return true; } });
  // A made-up projection: 1 pixel a millionth of a degree from a corner.
  const project = ([lat, lng]) => [(lng + 123.101) * 1e5, (49.263 - lat) * 1e5];
  const drawn = drawTile(ctx, { x: 0, y: 0, size: 256, zoom: 16, project }, streets);
  assert.equal(drawn, 1);
  assert.deepEqual(calls[0], ['fillRect', 0, 0, 256, 256], 'paper first');
  assert.equal(calls.filter((c) => c[0] === 'stroke').length, 2, 'the road’s edge, then the road');
  calls.length = 0;
  assert.equal(drawTile(ctx, { x: 100_000, y: 100_000, size: 256, zoom: 16, project }, streets), 0, 'a tile the street does not cross');
  // No outside map in the file: nothing to fetch.
  const src = read('web/src/components/SampleGrid.js');
  assert.ok(!/https?:\/\//.test(src.replace(/^\/\/.*$/gm, '')), 'no address of any map service');
  assert.ok(!/tileLayer|fetch\(/.test(src));
});

// ── The version line on the demo ──
const ENV_KEYS = [...bothNames('BASE_ENV'), 'NODE_ENV', 'RENDER', 'RENDER_GIT_COMMIT', 'RENDER_GIT_BRANCH', 'GIT_COMMIT'];
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const setEnv = (settings) => { for (const k of ENV_KEYS) delete process.env[k]; Object.assign(process.env, settings); };
after(() => { for (const k of ENV_KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
const COMMIT = '754770c0123456789abcdef0123456789abcdef0';
const asked = async () => (await app.request('/api/version')).json();

test('the demo: its answer to the app names no version, no commit, no date', async () => {
  const demos = [
    { BASE_ENV: 'demo', RENDER: 'true', RENDER_GIT_COMMIT: COMMIT },
    { BASE_ENV: 'demo', RENDER: 'true', RENDER_GIT_COMMIT: COMMIT, RENDER_GIT_BRANCH: 'production' },
    { BASE_ENV: 'demo' },
    // demo.base.win as it is set up today: staging's name, the branch only Promote moves.
    { BASE_ENV: 'staging', RENDER: 'true', RENDER_GIT_COMMIT: COMMIT, RENDER_GIT_BRANCH: 'production' },
  ];
  for (const e of demos) {
    setEnv(e);
    assert.equal(versionHiddenHere(), true, JSON.stringify(e));
    const body = await asked();
    assert.deepEqual(body, HIDDEN, JSON.stringify(e));
    assert.ok(!/754770c|20\d\d-\d\d-\d\d/.test(JSON.stringify(body)));
  }
  // The app hides the line for that answer, and for any answer naming the demo.
  _resetDemoPageForTest();
  assert.equal(versionHidden(HIDDEN), true);
  assert.equal(versionHidden({ env: 'demo', state: 'released', release: { id: '2026-12-04' } }), true);
  // A page that knows it is the demo's hides it before any answer.
  assert.equal(versionHidden(null), false);
  markDemoPage();
  assert.equal(versionHidden(null), true);
  _resetDemoPageForTest();
});

test('a client’s server: its line exactly as before, on every branch', async () => {
  for (const branch of [{}, { RENDER_GIT_BRANCH: 'production' }, { RENDER_GIT_BRANCH: 'main' }]) {
    setEnv({ BASE_ENV: 'production', RENDER: 'true', RENDER_GIT_COMMIT: COMMIT, ...branch });
    assert.equal(versionHiddenHere(), false);
    const body = await asked();
    assert.deepEqual(body, currentVersion());
    assert.deepEqual(shownVersion(), currentVersion());
    assert.equal(body.env, 'production');
    assert.equal(body.commit, '754770c');
    assert.equal(versionHidden(body), false);
  }
  // Unset on Render: production, shown.
  setEnv({ RENDER: 'true', RENDER_GIT_COMMIT: COMMIT });
  assert.deepEqual(await asked(), currentVersion());
  assert.equal((await asked()).env, 'production');
});

test('staging: its line exactly as before (it follows main, or no branch is said)', async () => {
  for (const branch of [{ RENDER_GIT_BRANCH: 'main' }, { RENDER_GIT_BRANCH: 'demo' }, {}]) {
    setEnv({ BASE_ENV: 'staging', RENDER: 'true', RENDER_GIT_COMMIT: COMMIT, ...branch });
    assert.equal(versionHiddenHere(), false, JSON.stringify(branch));
    const body = await asked();
    assert.deepEqual(body, currentVersion());
    assert.equal(body.env, 'staging');
    assert.equal(versionHidden(body), false);
    assert.equal(lineOf(body, '2026-12-05', 'UTC').place, 'staging', 'the line still says Staging');
  }
  // A developer's machine too.
  setEnv({});
  assert.deepEqual(await asked(), currentVersion());
  assert.equal(versionHidden(await asked()), false);
});

test('the control centre: its own line exactly as before', () => {
  for (const settings of [{ onRender: true, gitBranch: 'main', gitCommit: COMMIT }, { onRender: true, gitBranch: 'production', gitCommit: COMMIT }, { onRender: false }]) {
    const { sha, ...v } = opsVersion(settings);
    const { whatsnew, next } = notesHeld();
    const run = running({ RENDER_GIT_COMMIT: settings.gitCommit || '' });
    assert.deepEqual(v, versionOf({ env: opsPlace(settings), commit: run.commit, startedAt: run.startedAt, whatsnew, next }));
    assert.notEqual(v.state, 'hidden');
    assert.equal(sha, run.sha);
  }
  // Its files do not read the demo's rule.
  assert.ok(!/versionHidden|shownVersion|HIDDEN/.test(read('apps/platform/version.mjs')));
  assert.ok(!/versionHidden|shownVersion|HIDDEN/.test(read('shared/version.js')));
});

test('/api/health is not changed by it (the checks and the control centre read it)', async () => {
  setEnv({ BASE_ENV: 'staging', RENDER: 'true', RENDER_GIT_COMMIT: COMMIT, RENDER_GIT_BRANCH: 'production' });
  const h = await (await app.request('/api/health')).json();
  assert.ok('commit' in h && 'startedAt' in h, 'it still says what runs');
  assert.equal(h.release, currentVersion().release?.id ?? null, 'and which release, as before');
});

// ── Where the app shows it ──
test('the app’s frame: the bar above the nav, the nav less the hidden areas, /try in both apps, the sign-in page to the chooser', () => {
  const shell = read('web/src/Shell.jsx');
  assert.match(shell, /\{demo && <DemoBar me=\{who\} mode=\{mode\} \/>\}/);
  assert.match(shell, /withoutAreasOff\(/);
  assert.match(shell, /me\.org\?\.env === 'staging' && <span className="env-badge">Staging<\/span>/, 'the Staging badge line is untouched');
  const appSrc = read('web/src/App.jsx');
  assert.equal((appSrc.match(/<Route path="\/try" element=\{demoStart\} \/>/g) || []).length, 2, '/try in the field app and the desk');
  const login = read('web/src/pages/Login.jsx');
  assert.match(login, /setup\.data\?\.demo === 'sandbox'/);
  const fp = read('web/src/components/Fineprint.jsx');
  assert.match(fp, /if \(versionHidden\(v\)\) return null;/);
});

// ── After review ──
test('/try off the demo says only that there is no demo: none of the demo’s sentences', () => {
  assert.deepEqual(chooserParts({ status: 'none', ended: false }), { demo: false, ended: false, loading: false, none: true, failed: false });
  assert.deepEqual(chooserParts({ status: 'none', ended: true }), { demo: false, ended: false, loading: false, none: true, failed: false }, 'not “your sample ended” either');
  assert.deepEqual(chooserParts({ status: 'loading', ended: true }), { demo: false, ended: false, loading: true, none: false, failed: false });
  assert.deepEqual(chooserParts({ status: 'failed', ended: false }), { demo: false, ended: false, loading: false, none: false, failed: true });
  assert.deepEqual(chooserParts({ status: 'ready', ended: true }), { demo: true, ended: true, loading: false, none: false, failed: false });
  const src = read('web/src/pages/DemoStart.jsx');
  // The title, the lead, the notice and Book a call are drawn only inside the demo's part.
  const demoPart = src.slice(src.indexOf('{parts.demo && ('));
  assert.ok(src.indexOf('{parts.demo && (') > 0, 'one block for the demo’s own words');
  for (const key of ['demo.try.title', 'demo.try.lead', 'demo.try.notice', 'demo.bar.book', 'demo.try.talk', 'demo.try.ended']) {
    const at = src.lastIndexOf(`t('${key}'`);
    assert.ok(at > src.indexOf('{parts.demo && ('), `${key} only inside the demo’s block`);
    assert.ok(demoPart.includes(`t('${key}'`));
  }
  // The page's title is the demo's only once the demo answered.
  assert.match(src, /if \(!parts\.demo\) return undefined;/);
});

test('opening a new sample while one is open asks first, in one line', () => {
  assert.equal(openNeedsConfirm({ held: { kind: 'political' }, ended: false, confirming: false }), true);
  assert.equal(openNeedsConfirm({ held: { kind: 'political' }, ended: false, confirming: true }), false, 'the second press opens it');
  assert.equal(openNeedsConfirm({ held: null, ended: false, confirming: false }), false);
  assert.equal(openNeedsConfirm({ held: { kind: 'political' }, ended: true, confirming: false }), false, 'an ended sample is already gone');
  assert.equal(t('demo.try.confirm'), 'This deletes your open sample.');
  assert.equal(t('demo.try.confirmOpen'), 'Open a new one');
  assert.equal(t('demo.try.confirmKeep'), 'Keep mine');
});

test('Escape puts the invitation away wherever the focus is, except while typing or in another dialog', () => {
  assert.equal(inviteEscape({ key: 'Escape', tag: 'BODY' }), true);
  assert.equal(inviteEscape({ key: 'Escape', tag: 'A' }), true);
  assert.equal(inviteEscape({ key: 'Escape', tag: 'INPUT', type: 'radio' }), true, 'a radio button is not typing');
  assert.equal(inviteEscape({ key: 'Escape', tag: 'INPUT', type: 'text' }), false);
  assert.equal(inviteEscape({ key: 'Escape', tag: 'TEXTAREA' }), false);
  assert.equal(inviteEscape({ key: 'Escape', tag: 'SELECT' }), false);
  assert.equal(inviteEscape({ key: 'Escape', tag: 'DIV', editable: true }), false);
  assert.equal(inviteEscape({ key: 'Escape', tag: 'BUTTON', inOtherDialog: true }), false);
  assert.equal(inviteEscape({ key: 'Escape', tag: 'BUTTON', handled: true }), false, 'something else already took it');
  assert.equal(inviteEscape({ key: 'Enter', tag: 'BODY' }), false);
  const bar = read('web/src/components/DemoBar.jsx');
  assert.match(bar, /document\.addEventListener\('keydown', onKey\)/, 'listened for on the whole page while it shows');
  assert.match(bar, /bookRef\.current\?\.focus\(\)/, 'focus goes back to the bar’s Book a call when it was inside');
});

test('the ended chooser: focus on the message, said in the page title; the button outside any live line', () => {
  const src = read('web/src/pages/DemoStart.jsx');
  assert.match(src, /endedRef\.current\?\.focus\(\)/);
  assert.match(src, /<p className="demo-ended__text" ref=\{endedRef\} tabIndex=\{-1\}>/);
  assert.ok(!/demo-ended" role="status"/.test(src));
  assert.equal(t('demo.try.endedTitle'), 'Your sample ended · base.win');
});

test('the chooser’s foot says Book a call once', () => {
  assert.equal(t('demo.try.talk', { email: 'go@base.win' }), 'Questions? Write to go@base.win.');
  assert.ok(!/Book a call/.test(english['demo.try.talk']));
});

test('Try this on a phone opens under the bar, inside the screen', () => {
  const css = read('web/src/pages/demo.css');
  const bar = /\n\.demo-bar \{([^}]*)\}/.exec(css)?.[1] || '';
  assert.match(bar, /position: relative;/, 'the bar holds the list on a phone');
});

test('the Today map card on the demo: the sample note, never a street map’s credit, and the sample’s streets', () => {
  const sample = { org: { env: 'demo', demo: { kind: 'political' } } };
  const client = { org: { env: 'production', demo: { kind: null } } };
  const osm = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
  assert.deepEqual(mapCredit(sample, osm), { note: 'Sample streets, made up' });
  assert.deepEqual(mapCredit(sample, null), { note: 'Sample streets, made up' });
  assert.deepEqual(mapCredit(client, osm), { html: osm }, 'a client’s credit as before');
  assert.equal(mapCredit(client, null), null);
  const mine = [{ id: 1 }]; const all = [{ id: 1 }, { id: 2 }];
  assert.equal(cardPersons({ sampleMap: true, band: 'council', mine: undefined, all }), all, 'the manager’s card: the whole sample’s streets');
  assert.equal(cardPersons({ sampleMap: true, band: null, mine, all: undefined }), mine);
  assert.equal(cardPersons({ sampleMap: false, band: 'council', mine, all }), undefined, 'off the demo: no grid at all');
  const card = read('web/src/components/MapWindowMap.jsx');
  assert.match(card, /enabled: sampleMap && Boolean\(band\)/, 'the whole sample is asked for only on the demo’s manager card');
  assert.match(card, /mapCredit\(me, tiles\?\.attribution\)/);
});

test('the demo’s Map with Google’s map: Google drawn over the sample’s paper, the paper’s names only while Google isn’t drawing; elsewhere nothing new', () => {
  const sample = { org: { env: 'demo', demo: { kind: 'political' } } };
  const client = { org: { env: 'production', demo: { kind: null } } };
  const withGoogle = { tiles: { url: '/tiles/{z}/{x}/{y}.png' }, google: { tiles: true, places: false, demo: true } };
  assert.equal(googleOnDemo(sample, withGoogle), true);
  assert.equal(googleOnDemo(sample, { google: { tiles: false, places: false } }), false, 'no Google: the paper alone, as before');
  assert.equal(googleOnDemo(sample, undefined), false, 'the map’s settings not in yet: the paper');
  assert.equal(googleOnDemo(client, { google: { tiles: true, places: true } }), false, 'a client’s Google map is the map it always was');
  assert.equal(googleOnDemo(client, withGoogle), false);
  assert.equal(sampleNote(false), 'Sample streets, made up');
  assert.equal(sampleNote(true), 'Sample people and house numbers, made up');
  assert.match(googleDownWords(), /showing the sample’s streets/);
  const map = read('web/src/pages/Map.jsx');
  assert.match(map, /const googleDemo = googleOnDemo\(me, tilesQ\.data\);/);
  assert.match(map, /const paperOnly = sampleMap && !googleDemo;/);
  assert.match(map, /if \(!map \|\| !tileUrl \|\| paperOnly\) return undefined;/, 'the street layer is skipped only where the paper is the whole map');
  assert.match(map, /showNames\(!googleDemo \|\| street\.down\)/);
  const grid = read('web/src/components/SampleGrid.js');
  assert.match(grid, /zIndex: 0/, 'the paper is under every other layer');
  assert.ok(!/https?:\/\//.test(grid.replace(/^\/\/.*$/gm, '')), 'still no address of any map service in the paper');
});

// The command bar (web/src/components/commands.js and the people search it
// uses): what each person is offered follows their areas; what's typed finds
// the right screen or job first; a phone typed any way finds the person.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own } from './helpers.js';
import { commandsFor, rank, scoreItem, fold, SCREENS, QUICK, QUICK_MAX, quickFor } from '../../web/src/components/commands.js';

const NAV = [
  { to: '/', label: 'Today' }, { to: '/map', label: 'Map' }, { to: '/people', label: 'People' }, { to: '/shifts', label: 'Shifts' },
  { to: '/money', label: 'Donations' }, { to: '/signs', label: 'Signs' }, { to: '/outreach', label: 'Outreach' },
];
const labels = (items) => items.map((i) => i.label);
// What Imagine Surrey's sign-in says it has (me.org.features): the membership
// form is offered only to a campaign that has a membership.
const ORG = { features: ['membership'] };

test('a manager is offered every job and the settings', () => {
  const { actions, screens } = commandsFor({ role: 'manager', areas: [], org: ORG }, NAV);
  assert.deepEqual(labels(actions), ['Add person', 'Log a gift', 'Enter a membership form', 'Draw a turf', 'New shift', 'Write an email', 'Write a text', 'Write a letter']);
  assert.equal(actions.find((a) => a.label === 'New shift').to, '/shifts?add=1', 'the week’s add sheet — by tap — not the long form');
  for (const s of ['Today', 'Donations', 'Members', 'Permissions', 'Services', 'Rating scale', 'Profile fields', 'Your profile']) {
    assert.ok(labels(screens).includes(s), s);
  }
  assert.equal(screens.filter((s) => s.to === '/people').length, 1, 'a tab is offered once');
});

test('New event: only once a manager has turned events on, and only for someone with the Events area', () => {
  const offered = (me) => labels(commandsFor(me, NAV).actions).includes('New event');
  const on = { workspace: { settings: { gatherings: true } } };
  assert.equal(offered({ role: 'manager', areas: [], org: ORG }), false, 'off by default');
  assert.equal(offered({ role: 'manager', areas: [], org: ORG, ...on }), true);
  assert.equal(offered({ role: 'staff', areas: ['people', 'events'], ...on }), true);
  assert.equal(offered({ role: 'staff', areas: ['people'], ...on }), false, 'denied Events');
  assert.equal(offered({ role: 'volunteer', areas: ['events'], ...on }), false, 'the desk’s');
  assert.equal(commandsFor({ role: 'manager', areas: [], org: ORG, ...on }, NAV).actions.find((a) => a.label === 'New event').to, '/gatherings?new=1');
});

test('Link Google account: only while Google sign-in is on and theirs isn’t linked', () => {
  const offered = (google) => labels(commandsFor({ role: 'volunteer', areas: [], google }, []).actions).includes('Link Google account');
  assert.equal(offered(undefined), false, 'an old server says nothing');
  assert.equal(offered({ on: false, linked: false }), false);
  assert.equal(offered({ on: true, linked: true }), false);
  assert.equal(offered({ on: true, linked: false }), true);
});

test('staff without Donations: no gift, no form, no money screens; no settings', () => {
  const staff = { role: 'staff', areas: ['people', 'map', 'shifts', 'signs', 'outreach', 'data', 'learn'], org: ORG };
  const { actions, screens } = commandsFor(staff, NAV.filter((n) => n.to !== '/money'));
  assert.ok(!labels(actions).includes('Log a gift') && !labels(actions).includes('Enter a membership form'));
  assert.ok(labels(actions).includes('Add person') && labels(actions).includes('Write a text'));
  for (const s of ['Donations', 'Receipts', 'Stewardship', 'Members', 'Settings', 'Rating scale']) assert.ok(!labels(screens).includes(s), s);
  assert.ok(labels(screens).includes('Your profile'));
});

test('Import donations is offered to managers and the treasurer only, as Donations → More offers it', () => {
  const offered = (role) => labels(commandsFor({ role, areas: ['people', 'money', 'data'] }, NAV).screens).includes('Import donations');
  assert.deepEqual(['manager', 'treasurer', 'staff', 'volunteer'].map(offered), [true, true, false, false], 'staff would find a page that only says who may');
});

test('a volunteer given Outreach: its jobs are the desk’s — no jobs, and only what the area opens', () => {
  const vol = { role: 'volunteer', areas: ['outreach'] };
  const { actions, screens } = commandsFor(vol, [{ to: '/outreach', label: 'Outreach' }]);
  assert.deepEqual(labels(actions), [], 'writing a send is the desk’s');
  assert.ok(labels(screens).includes('Ladders') && labels(screens).includes('Surveys'));
  assert.ok(!labels(screens).includes('Reports') && !labels(screens).includes('Phone banks') && !labels(screens).includes('Volunteers'));
});

test('what’s typed: the label’s start first, then a word in it, then its other words; every word must match', () => {
  const { actions, screens } = commandsFor({ role: 'manager', areas: [], org: ORG }, NAV);
  const all = [...screens, ...actions];
  assert.equal(rank(all, 'don')[0].label, 'Donations');
  assert.equal(rank(all, 'gift')[0].label, 'Log a gift');
  // Once something is typed the bar lists the screens that fit before the jobs (CommandBar.jsx): were a
  // screen to answer to "gift", Enter would open it instead of the gift form.
  assert.deepEqual(labels(rank(screens, 'gift')), [], 'no screen answers to “gift”');
  // The same for email: "newsletter" or "email" + Enter writes one; "templates" opens Templates.
  assert.equal(rank(all, 'newsletter')[0].label, 'Write an email');
  assert.equal(rank(all, 'email')[0].label, 'Write an email');
  assert.deepEqual(labels(rank(screens, 'newsletter')), [], 'no screen answers to “newsletter”');
  assert.equal(rank(all, 'templates')[0].label, 'Templates');
  assert.ok(labels(rank(screens, 'import')).includes('Import donations') && labels(rank(screens, 'donations file')).includes('Import donations'));
  assert.equal(rank(all, 'turf')[0].label, 'Turfs and walk lists');
  assert.ok(labels(rank(all, 'turf')).includes('Draw a turf'));
  assert.equal(rank(all, 'membership')[0].label, 'Enter a membership form');
  assert.equal(rank(all, 'sms')[0].label, 'Text inbox', 'its other words count');
  assert.deepEqual(labels(rank(all, 'write text')), ['Write a text']);
  assert.deepEqual(rank(all, 'zzz'), []);
  assert.equal(rank(all, '').length, all.length, 'nothing typed: everything, in order');
  assert.equal(fold('  Café   ÉXAMPLE '), 'cafe example');
  assert.ok(scoreItem({ label: 'Two-step' }, 'two') > scoreItem({ label: 'Not two' }, 'two'));
});

let mgr;
before(async () => {
  await freshDb();
  mgr = new Client();
  await mgr.signup({ workspaceName: 'Imagine Surrey', email: own('cmd.manager@example.org') });
  await mgr.createPerson('Lena Example', { phone: '604-555-0142', email: 'lena@example.org' });
  await mgr.createPerson('Omar Example', { phone: '(778) 555-0199' });
  await mgr.createPerson('Pat Example', { phone: '+1 604 555 0177 ext. 22' });
});

test('the quick search: the start of a name or a last name, a phone typed any way, a whole email', async () => {
  const find = async (q, who = mgr) => (await who.get(`/api/search/people?q=${encodeURIComponent(q)}`)).json.persons.map((p) => p.name);
  assert.deepEqual(await find('lena'), ['Lena Example']);
  assert.deepEqual(await find('LENA EX'), ['Lena Example']);
  assert.deepEqual(await find('exam'), ['Lena Example', 'Omar Example', 'Pat Example'], 'the last name’s start, in name order');
  assert.deepEqual(await find('604 555 0142'), ['Lena Example']);
  assert.deepEqual(await find('(778) 555'), ['Omar Example']);
  assert.deepEqual(await find('+1 778 555 0199'), ['Omar Example']);
  assert.deepEqual(await find('604 555 0177'), ['Pat Example'], 'saved with a country code and an extension');
  assert.deepEqual(await find('1-604-555-0177'), ['Pat Example']);
  assert.deepEqual(await find('+1604555'), ['Lena Example', 'Pat Example'], 'the start of an E.164 number');
  assert.deepEqual(await find('604 555 01'), ['Lena Example', 'Pat Example'], 'the start of a number');
  assert.deepEqual(await find('lena@example.org'), ['Lena Example']);
  assert.deepEqual(await find('ena'), [], 'the middle of a name is People’s own search (the command bar asks it next)');
  assert.deepEqual(await find('l'), [], 'two letters at least');
  assert.deepEqual(await find('50%_\\'), [], 'its own wildcards are just characters');
});

test('the quick search keeps People’s rules: a volunteer never matches on an email nor sees one; denied People, refused', async () => {
  const inv = await mgr.action('member.invite', { email: own('vic.cmd@example.org'), role: 'volunteer' });
  const vol = new Client();
  await vol.post('/api/auth/join', { token: inv.json.joinUrl.split('/join/')[1], name: 'Vic Example', password: 'command-bar-2026' });
  assert.deepEqual((await vol.get('/api/search/people?q=lena%40example.org')).json.persons, []);
  const seen = (await vol.get('/api/search/people?q=lena')).json.persons;
  assert.deepEqual([seen.length, seen[0].name, seen[0].email], [1, 'Lena Example', null]);
  const inv2 = await mgr.action('member.invite', { email: own('sam.cmd@example.org'), role: 'staff' });
  const staff = new Client();
  const j = await staff.post('/api/auth/join', { token: inv2.json.joinUrl.split('/join/')[1], name: 'Sam Example', password: 'command-bar-2026' });
  assert.equal((await staff.get('/api/search/people?q=lena')).json.persons.length, 1);
  await mgr.action('permission.member.set', { user_id: j.json.user.id, grant: [], deny: ['people'] });
  assert.equal((await staff.get('/api/search/people?q=lena')).status, 403);
  assert.equal((await new Client().get('/api/search/people?q=lena')).status, 401);
});

test('the quick search: a name either way round, an accent not typed, and “more” past its six', async () => {
  await mgr.createPerson('Kevin Smith');
  await mgr.createPerson('José Example');
  for (const f of ['Ada', 'Ben', 'Cy', 'Dev', 'Eve', 'Fay', 'Gus']) await mgr.createPerson(`${f} Morename`);
  const ask = async (q) => (await mgr.get(`/api/search/people?q=${encodeURIComponent(q)}`)).json;
  assert.deepEqual((await ask('smith kevin')).persons.map((p) => p.name), ['Kevin Smith']);
  assert.deepEqual((await ask('jose')).persons.map((p) => p.name), ['José Example']);
  const more = await ask('morename');
  assert.deepEqual([more.persons.length, more.more, more.total, more.many], [6, true, 7, false]);
  assert.deepEqual([(await ask('lena')).more, (await ask('lena')).total], [false, 1]);
});

test('people: a phone typed any way finds them, digits against digits', async () => {
  const find = async (q) => (await mgr.get(`/api/persons?q=${encodeURIComponent(q)}&limit=6`)).json.persons.map((p) => p.name);
  assert.deepEqual(await find('6045550142'), ['Lena Example']);
  assert.deepEqual(await find('604 555 0142'), ['Lena Example']);
  assert.deepEqual(await find('+1 604 555 0142'), ['Lena Example']);
  assert.deepEqual(await find('778-555-0199'), ['Omar Example']);
  assert.deepEqual(await find('7785550199'), ['Omar Example']);
  assert.deepEqual(await find('555-01'), ['Lena Example', 'Omar Example', 'Pat Example'], 'part of a number, however it was saved');
  assert.deepEqual(await find('1604'), ['Pat Example'], 'four digits starting with 1: searched as typed');
  assert.deepEqual(await find('6045550199'), [], 'no one has that number');
  assert.deepEqual(await find('lena@'), ['Lena Example'], 'email');
  assert.deepEqual(await find('omar'), ['Omar Example'], 'name');
});

test('quick reports: an entry needing several areas is offered only with all of them', async () => {
  const { allowed } = await import('../../web/src/components/commands.js');
  const item = { label: 'x', areas: ['data', 'money'] };
  assert.equal(allowed({ role: 'staff', areas: ['data', 'money'] }, item), true);
  assert.equal(allowed({ role: 'staff', areas: ['data'] }, item), false);
  assert.equal(allowed({ role: 'staff', areas: ['money'] }, item), false);
  assert.equal(allowed({ role: 'manager', areas: [] }, item), true, 'a manager has every area');
  assert.equal(allowed({ role: 'staff', areas: ['map'] }, { label: 'y', area: 'map' }), true, 'one area works as before');

  const offered = (me) => labels(commandsFor(me, []).screens);
  const all = ['Print a walking list', 'Donors report', 'Interested in being a candidate'];
  assert.deepEqual(all.filter((s) => offered({ role: 'manager', areas: [] }).includes(s)), all);
  const noData = offered({ role: 'staff', areas: ['people', 'map', 'shifts', 'money', 'signs', 'outreach'] });
  assert.ok(!noData.includes('Donors report') && !noData.includes('Interested in being a candidate'), 'denied Data: neither report');
  assert.ok(noData.includes('Print a walking list'), 'the sheet needs Map alone');
  const noMoney = offered({ role: 'staff', areas: ['people', 'map', 'shifts', 'signs', 'outreach', 'data'] });
  assert.ok(!noMoney.includes('Donors report') && noMoney.includes('Interested in being a candidate'), 'denied Donations: no Donors report');
  const mapOnly = offered({ role: 'staff', areas: ['map'] });
  assert.deepEqual(all.filter((s) => mapOnly.includes(s)), ['Print a walking list']);
  assert.ok(!mapOnly.includes('Reports'), 'nor Reports itself');
  const vol = offered({ role: 'volunteer', areas: ['map', 'data', 'money', 'people'] });
  assert.deepEqual(all.filter((s) => vol.includes(s)), [], 'a volunteer, even granted the areas: desk only');
  assert.equal(rank(commandsFor({ role: 'manager', areas: [] }, []).screens, 'walking list')[0].label, 'Print a walking list');
});

// ── HOME: the new screens, the tightened gates, and Today's Go to ──
test('Path to win, Activity and Mainstreeting are in the bar, behind their own gates', () => {
  const byTo = (to) => SCREENS.find((s) => s.to === to);
  assert.equal(byTo('/path-to-win').area, 'data');
  assert.equal(byTo('/activity').manager, true);
  assert.equal(byTo('/mainstreet').area, 'people');
  const { screens } = commandsFor({ role: 'manager', areas: [] }, NAV);
  assert.equal(rank(screens, 'win')[0].label, 'Path to win');
  assert.equal(rank(screens, 'dashboard')[0].label, 'Activity');
  assert.equal(rank(screens, 'activity')[0].label, 'Activity');
  const staff = labels(commandsFor({ role: 'staff', areas: ['people', 'map', 'data'] }, NAV).screens);
  assert.ok(staff.includes('Path to win') && staff.includes('Mainstreeting') && !staff.includes('Activity'), 'Activity is managers only');
});

test('Phone banks need People and Turfs and walk lists need Map, as their data does', () => {
  const offered = (me) => labels(commandsFor(me, []).screens);
  const noPeople = offered({ role: 'staff', areas: ['map', 'shifts', 'data'] });
  assert.ok(!noPeople.includes('Phone banks'));
  const noMap = offered({ role: 'staff', areas: ['people', 'shifts', 'data'] });
  assert.ok(!noMap.includes('Turfs and walk lists'));
  const mgr = offered({ role: 'manager', areas: [] });
  assert.ok(mgr.includes('Phone banks') && mgr.includes('Turfs and walk lists'));
});

test('Go to: at most six, in QUICK order, by each person’s areas, never a tab twice', () => {
  const ROLES = [
    { role: 'manager', areas: [] },
    { role: 'staff', areas: ['people', 'map', 'shifts', 'money', 'signs', 'outreach', 'data'] },
    { role: 'staff', areas: ['people', 'map', 'shifts'] },
    { role: 'treasurer', areas: ['money', 'data'] },
    { role: 'volunteer', areas: [] },
  ];
  for (const me of ROLES) {
    for (const brief of [{}, { letters: { has: true } }, { letters: { has: false } }, null]) {
      assert.ok(quickFor(me, NAV, brief).length <= QUICK_MAX, JSON.stringify({ me, brief }));
    }
  }
  assert.equal(QUICK_MAX, 6);
  const mgr = labels(quickFor({ role: 'manager', areas: [] }, NAV, {}));
  assert.equal(mgr[0], 'Reports');
  const at = (l) => mgr.indexOf(l);
  assert.ok(at('Lists') < at('Phone banks') && at('Lists') > 0);
  assert.ok(at('Path to win') < at('Get out the vote') && at('Path to win') > 0);
  if (mgr.includes('Print a walking list')) assert.equal(at('Print a walking list'), 1, 'directly after Reports');
  // The order is QUICK's, whatever subset is shown.
  const order = QUICK.map((q) => q.to);
  const tos = quickFor({ role: 'manager', areas: [] }, NAV, {}).map((q) => q.to);
  assert.deepEqual([...tos].sort((a, b) => order.indexOf(a) - order.indexOf(b)), tos);
  // Staff denied Data: no Reports, no Path to win.
  const noData = labels(quickFor({ role: 'staff', areas: ['people', 'map', 'shifts'] }, NAV, {}));
  assert.ok(!noData.includes('Reports') && !noData.includes('Path to win'));
  assert.ok(noData.includes('Lists') && noData.includes('Get out the vote'));
});

test('Go to: a when entry only when the brief says so; a place with no screen and no label is skipped; a tab is left out', () => {
  const writer = { role: 'staff', areas: ['people'] };
  assert.ok(!labels(quickFor(writer, [], {})).includes('Your letters'));
  assert.ok(labels(quickFor(writer, [], { letters: { has: true } })).includes('Your letters'));
  const real = QUICK.slice();
  QUICK.unshift({ to: '/nowhere-made-up' });
  try {
    assert.ok(!quickFor({ role: 'manager', areas: [] }, [], {}).some((q) => q.to === '/nowhere-made-up'));
  } finally { QUICK.splice(0, QUICK.length, ...real); }
  const asTab = quickFor({ role: 'manager', areas: [] }, [...NAV, { to: '/reports', label: 'Reports' }], {});
  assert.ok(!labels(asTab).includes('Reports'), 'Reports as a tab is not offered twice');
});

test('Go to: a desk member who writes letters gets “Your letters” in place of the last everyday place; the search finds it', () => {
  for (const me of [{ role: 'manager', areas: [] }, { role: 'staff', areas: ['people', 'map', 'shifts', 'money', 'signs', 'outreach', 'data'] }]) {
    const got = labels(quickFor(me, NAV, { letters: { has: true, unseen: 1 } }));
    assert.ok(got.length <= QUICK_MAX);
    assert.equal(got[got.length - 1], 'Your letters', JSON.stringify(me));
    assert.equal(got[0], 'Reports');
    assert.ok(!labels(quickFor(me, NAV, { letters: { has: false } })).includes('Your letters'));
  }
  // Typed into the search, for any desk role and a volunteer alike.
  for (const me of [{ role: 'manager', areas: [] }, { role: 'staff', areas: ['people'] }, { role: 'volunteer', areas: [] }]) {
    const { screens } = commandsFor(me, NAV);
    assert.equal(rank(screens, 'your letters')[0]?.to, '/letters', me.role);
  }
});

// HOME's search meets TR's Website → Languages: the words people type find
// it for whoever has Website translations (site_words), and for nobody else.
test('Website languages: found by “languages”, “translate”, “punjabi” and “chinese”, behind Website translations', () => {
  const words = ['languages', 'translate', 'punjabi', 'chinese'];
  const manager = commandsFor({ role: 'manager', areas: [] }, NAV).screens;
  for (const w of words) assert.equal(rank(manager, w)[0]?.to, '/website/languages', w);
  // The server gives site_words to whoever has the Website (perms.js decideArea).
  const builder = commandsFor({ role: 'staff', areas: ['people', 'site', 'site_words'] }, NAV).screens;
  assert.equal(rank(builder, 'translate')[0]?.to, '/website/languages');
  const staff = commandsFor({ role: 'staff', areas: ['people', 'map', 'shifts', 'money', 'signs', 'outreach', 'data'] }, NAV).screens;
  assert.ok(!staff.some((s) => s.to === '/website/languages'), 'not without the area');
  // A volunteer with Website translations alone: their one desk tab is
  // Translations (Shell.jsx NAV_DESK, with these words); offered once, found by each word.
  const tab = { to: '/website/languages', label: 'Translations', words: 'website languages translate punjabi chinese language' };
  const reader = commandsFor({ role: 'volunteer', areas: ['site_words'] }, [tab]).screens;
  assert.equal(reader.filter((s) => s.to === '/website/languages').length, 1, 'the tab, not a second entry');
  for (const w of [...words, 'translations']) assert.equal(rank(reader, w)[0]?.to, '/website/languages', w);
  // Not a Go to tile: Today's places stay the everyday ones.
  assert.ok(!quickFor({ role: 'manager', areas: [] }, NAV, {}).some((q) => q.to === '/website/languages'));
});

// HOME's search meets VG's Website → Voter guide: the words a person types
// on the day the City's notice is out find it, behind the Website area.
test('Voter guide: found by “voter guide”, “polls”, “ballot” and “where to vote”, behind the Website', () => {
  const words = ['voter guide', 'polls', 'ballot', 'where to vote', 'voting places', 'polling place', 'polling station'];
  const manager = commandsFor({ role: 'manager', areas: [] }, NAV).screens;
  for (const w of words) assert.equal(rank(manager, w)[0]?.to, '/website/guide', w);
  const builder = commandsFor({ role: 'staff', areas: ['people', 'site', 'site_words'] }, NAV).screens;
  assert.equal(rank(builder, 'voter guide')[0]?.to, '/website/guide');
  const staff = commandsFor({ role: 'staff', areas: ['people', 'map', 'shifts', 'money', 'signs', 'outreach', 'data'] }, NAV).screens;
  assert.ok(!staff.some((s) => s.to === '/website/guide'), 'not without the Website');
  // GOTV's own words still find GOTV.
  assert.equal(rank(manager, 'gotv')[0]?.to, '/voted');
});

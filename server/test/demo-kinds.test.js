// The demo's kinds of organization (server/demo/kinds/; DEMO.md 3.8). The
// chooser offers the owner's three: an election campaign (the political
// kind), a nonprofit or advocacy group, and a fundraising campaign. The
// union and the community organization are built and kept, off the
// chooser. Each is a real sample, made in a few seconds, with data on every
// screen it shows, words that read right for it, and who knows whom seeded
// on the screen it opens on (People → Most connected). A union's sample
// talks about workers, members, house calls and a card; never a candidate,
// a ballot or an opponent. A fundraising campaign's is built from what the
// app has: two years of gifts, monthly and lapsed donors, thank-yous,
// major-gift prospects with next steps and someone who knows them, call
// time, a Donate page and a sign-up. And a political campaign's sample is
// still staging's, exactly.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const { emptyServer, restore, asDemo, visitor } = await import('./demo-helpers.js');
const { app } = await import('../index.js');
const { KINDS, kindOf, offeredKind, START } = await import('../demo/kinds/index.js');
const { placeOf } = await import('../demo/places/index.js');
const { sandboxOf, remove, build } = await import('../demo/sandbox.js');
const { Browser } = await import('./demo-helpers.js');
const { createSession, SESSION_COOKIE } = await import('../lib/auth.js');
const { sampleDataset } = await import('../lib/samplecampaign.js');
const { SEGMENTS } = await import('../lib/samplecast.js');
const { AREA_KEYS } = await import('../lib/perms.js');
const { offsetHours, utcHour } = await import('../demo/kinds/shape.js');

let db;
beforeEach(async () => { db = await emptyServer(); });
afterEach(restore);
const n = async (sql, args = []) => Number((await db.query(sql, args)).rows[0].n);
const NEW = ['union', 'nonprofit', 'community', 'fundraising'];
const OFF = ['union', 'community'];
const POLITICAL = /candidate|ballot|opponent|elector|election|vote|campaign/i;
// Which desk area each tab a "Try this" line names is in (web/src/Shell.jsx NAV_DESK).
const SCREEN_AREA = { Map: 'map', People: 'people', Shifts: 'shifts', Donations: 'money', Signs: 'signs', Outreach: 'outreach', Media: 'media', Events: 'events', Website: 'site' };

test('the chooser: exactly an election campaign, a nonprofit or advocacy group and a fundraising campaign, each ready', () => {
  assert.deepEqual(KINDS.map((k) => [k.key, k.label, k.ready, k.preview]), [
    ['political', 'Election campaign', true, false],
    ['nonprofit', 'Nonprofit or advocacy group', true, false],
    ['fundraising', 'Fundraising campaign', true, false],
  ]);
  for (const k of KINDS) assert.equal(kindOf(k.key).label, k.label, `${k.key}: its own label is the chooser's`);
  // Off the chooser: built and kept (a sample of one already open still
  // works), never started again; nothing coming soon is shown.
  for (const key of OFF) {
    assert.ok(kindOf(key), key);
    assert.equal(offeredKind(key), null, key);
  }
  for (const key of ['charity', 'business', 'nowhere', '__proto__']) assert.equal(offeredKind(key), null, key);
});

test('every kind opens on who knows whom: the desk’s People → Most connected', () => {
  assert.equal(START, '/admin/people/connected');
  for (const key of ['political', ...NEW]) assert.equal(kindOf(key).start, START, key);
  for (const key of ['political', ...NEW]) assert.match(kindOf(key).tryThis[0] || '', /Most connected/, `${key}: its first "Try this" line says where it starts`);
  // Never called a map of a network: that is not built.
  assert.doesNotMatch(JSON.stringify(['political', ...NEW].map((key) => kindOf(key).tryThis)), /network/i);
});

test('each new kind says who it is, hides only real areas, and tells its visitor to try only screens it shows', () => {
  for (const key of NEW) {
    const k = kindOf(key);
    assert.equal(k.key, key);
    assert.ok(k.name && k.manager && k.start, key);
    assert.ok(k.areasOff.every((a) => AREA_KEYS.includes(a)), `${key}: ${k.areasOff}`);
    assert.equal(k.opponents, false, `${key} names no opponents`);
    assert.ok(k.tryThis.length >= 3 && k.tryThis.length <= 5, key);
    assert.ok(k.tryThis.some((t) => /volunteers see/.test(t)), `${key}: the volunteer's view`);
    for (const line of k.tryThis) {
      for (const [screen, area] of Object.entries(SCREEN_AREA)) {
        if (new RegExp(`Open ${screen}\\b`).test(line)) assert.ok(!k.areasOff.includes(area), `${key}: “${line}” names a hidden screen`);
      }
    }
    assert.doesNotMatch(JSON.stringify([k.name, k.manager, k.tryThis]), POLITICAL, key);
    // "Fundraising campaign" is the owner's own name for the kind.
    assert.doesNotMatch(k.label, key === 'fundraising' ? /candidate|ballot|opponent|elector|election|vote/i : POLITICAL, key);
  }
  assert.deepEqual(kindOf('union').areasOff, ['money', 'signs'], 'a union drive takes no donations and puts up no lawn signs');
  assert.ok(!kindOf('union').tryThis.some((t) => /Donations/.test(t)));
});

test('a political campaign’s sample is still staging’s, exactly; another kind’s is its own on the same streets', () => {
  const vancouver = placeOf('vancouver');
  assert.deepEqual(vancouver.dataset(kindOf('political'), 200), sampleDataset(200));
  assert.deepEqual(vancouver.dataset(null, 50), sampleDataset(50));
  const staging = sampleDataset(200);
  for (const key of NEW) {
    const d = vancouver.dataset(kindOf(key), 200);
    assert.deepEqual(d, vancouver.dataset(kindOf(key), 200), `${key}: the same sample every time`);
    assert.deepEqual(d.opponents, [], key);
    assert.equal(d.people.length, 200);
    assert.equal(d.shifts.length, 5, key);
    assert.ok(d.events.some((e) => e.startsIn != null && e.checkedIn > 0), `${key}: an event on now, with guests in at the door`);
    assert.notDeepEqual(d.people.map((p) => p.tags), staging.people.map((p) => p.tags), `${key}: its own tags`);
    for (const p of d.people) {
      // The same made-up people and places as staging's: 9900-9999 on the map's streets, each pin in the roadway.
      const street = p.address.slice(5);
      assert.match(p.address, /^99\d\d /);
      assert.ok(SEGMENTS[street], p.address);
    }
    for (const [, , , hour] of d.shifts) assert.ok(Number.isInteger(hour) && hour >= 0 && hour < 24, `${key}: ${hour}`);
    for (const e of d.events) if (e.startsIn == null) assert.ok(Number.isInteger(e.hour) && e.hour >= 0 && e.hour < 24, `${key}: ${e.title}`);
    // Nothing in a new kind's sample is a political campaign's.
    // (Its opponents, none, and the political field it takes off are named, not shown.)
    const { opponents: _none, fieldsOff, ...rest } = d;
    assert.deepEqual(fieldsOff, ['Interested in being a candidate'], key);
    assert.doesNotMatch(JSON.stringify(rest), /candidate|ballot|opponent|elector|election|lawn sign/i, key);
  }
  assert.ok(vancouver.dataset(kindOf('union'), 200).people.every((p) => !p.gift), 'a union drive logs no gifts');
  // Gifts that are no election contribution get no receipt.
  for (const key of ['nonprofit', 'fundraising']) assert.equal(vancouver.dataset(kindOf(key), 200).taxReceipts, false, key);
  assert.equal(staging.taxReceipts, undefined, 'an election’s gifts get their receipts');
  // A fundraising campaign's own: its website with a Donate page and no
  // "authorized by", its prospects, its call time, and a sign-up with no goal.
  const f = vancouver.dataset(kindOf('fundraising'), 200);
  assert.ok(f.website?.donate?.intro && f.website.donate.note?.body && !f.website.agent, JSON.stringify(f.website).slice(0, 200));
  assert.equal(f.prospects.tag, 'major gift prospect');
  assert.ok(f.callTime.ask > 0 && f.callTime.bank);
  assert.deepEqual(f.petitions.map((p) => p.goal ?? null), [null], 'a sign-up, never a goal or a running total');
  assert.ok(f.people.filter((p) => p.gift).length >= 40, 'many donors');
  // Nothing in it claims what is not built.
  assert.doesNotMatch(JSON.stringify(f), /peer[- ]to[- ]peer|network map|tax receipt|thermometer|raised so far|of our goal/i);
  // A nonprofit's and a fundraising campaign's websites are their own: no
  // "authorized by", a Donate page in their words, and ways to help that
  // are not an election's (no voting place, no candidate).
  for (const key of ['nonprofit', 'fundraising']) {
    const w = vancouver.dataset(kindOf(key), 200).website;
    assert.ok(w?.headline && w.donate?.note?.body && !w.agent, key);
    assert.ok(w.roles.length >= 8 && w.roles.includes('Doorknocking'), `${key}: ${w.roles}`);
    assert.doesNotMatch(w.roles.join(', '), /Scrutineer|Poll greeter|Runner|Candidate aide|Zone house captain|Burmashave|Mainstreeting/, key);
  }
  assert.equal(staging.website.roles, undefined, 'an election’s website offers every way to help');
});

test('a kind’s hours are on its place’s clock', () => {
  const winter = Date.parse('2026-01-15T12:00:00Z');
  const summer = Date.parse('2026-07-15T12:00:00Z');
  assert.equal(offsetHours('America/Vancouver', winter), -8);
  assert.equal(offsetHours('America/Vancouver', summer), -7);
  assert.equal(offsetHours('Asia/Tokyo', winter), 9);
  assert.equal(utcHour('America/Vancouver', 18, winter), 2, '6 pm in Vancouver is 02:00 UTC in winter');
  assert.equal(utcHour('America/Vancouver', 18, summer), 1);
  assert.equal(utcHour('Asia/Tokyo', 6, winter), 21);
});

// The reads behind the screens a kind shows, each with what must be in it.
const SCREENS = {
  people: ['/api/persons?limit=500', (j) => j.persons.length],
  map: ['/api/turfs', (j) => j.turfs.length],
  shifts: ['/api/shifts', (j) => j.shifts.length],
  money: ['/api/records/gift?limit=50', (j) => Object.values(j).find(Array.isArray)?.length || 0],
  events: ['/api/gatherings', (j) => j.upcoming.length + j.past.length],
};

// A sample of a kind: as a visitor starts one from the chooser, or, for a
// kind off the chooser, as the demo makes one (build) with its manager's
// sign-in, since no visitor can start it.
const startKind = async (key) => {
  if (offeredKind(key)) return visitor(db, { kind: key });
  const row = await build(db, { kind: key, place: 'vancouver' }, () => {});
  const c = new Browser();
  if (row?.workspace_id) c.cookie = `${SESSION_COOKIE}=${await createSession(db, row.manager_id, row.workspace_id, { expiresAt: new Date(row.expires_at) })}`;
  return { c, res: { status: row?.workspace_id ? 201 : 500, json: row }, id: row?.workspace_id };
};

test('a kind off the chooser is never started by a visitor, and nothing is made', async () => {
  await asDemo(db);
  for (const key of [...OFF, 'charity', 'business']) {
    const { res } = await visitor(db, { kind: key });
    assert.equal(res.status, 400, key);
  }
  assert.equal(await n('select count(*) as n from demo_sandboxes'), 0);
});

for (const key of NEW) {
  test(`${key}: made in a few seconds at full size, and every screen it shows has data`, async (t) => {
    await asDemo(db, { DEMO_SAMPLE_PEOPLE: '' });
    const at = Date.now();
    const { c, res, id } = await startKind(key);
    const took = Date.now() - at;
    t.diagnostic(`${key}: made in ${took} ms`);
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.ok(took < 30_000, `${key} took ${took} ms`);
    const k = kindOf(key);
    const me = (await c.get('/api/auth/me')).json;
    assert.equal(me.org.demo.kind, key);
    assert.deepEqual(me.org.demo.areasOff, k.areasOff);
    assert.deepEqual(me.org.candidates, [], 'no opponents on its scale');
    assert.equal(await n('select count(*) as n from persons where workspace_id = $1', [id]), 201, '200 people and the volunteer');
    for (const [area, [path, count]] of Object.entries(SCREENS)) {
      if (k.areasOff.includes(area)) continue;
      const r = await c.get(path);
      assert.equal(r.status, 200, `${key} ${path}: ${r.status} ${r.text?.slice(0, 200)}`);
      assert.ok(count(r.json) > 0, `${key} ${path} is empty`);
    }
    if (k.areasOff.includes('money')) assert.equal(await n('select count(*) as n from gifts where workspace_id = $1', [id]), 0);
    assert.ok(await n("select count(*) as n from contacts where workspace_id = $1 and channel = 'door'", [id]) > 50, 'door visits');
    assert.ok(await n('select count(*) as n from gatherings where workspace_id = $1', [id]) >= 2);
    assert.ok(await n('select count(*) as n from tickets where workspace_id = $1 and checked_in_at is not null', [id]) >= 1, 'someone is in at the door');
    const fields = (await c.get('/api/fields')).json.fields.filter((f) => !f.retired).map((f) => f.name);
    assert.ok(fields.length >= 8 && !fields.includes('Interested in being a candidate'), fields.join(', '));
    const { scale } = (await c.get('/api/scale')).json;
    assert.deepEqual(scale.candidates, []);
    assert.equal(scale.steps[0].word, k.sample(placeOf('vancouver')).scale[1]);
    if (key !== 'union') {
      const site = await c.get('/api/site/campaigns');
      assert.equal(site.status, 200);
      assert.equal(Object.values(site.json).find(Array.isArray)?.length, 1, `its petition on the Website screen: ${JSON.stringify(site.json).slice(0, 200)}`);
    }
    // Where it opens: who knows whom, filled.
    const connected = await c.get('/api/relationships/connected');
    assert.equal(connected.status, 200, connected.text?.slice(0, 200));
    assert.ok(connected.json.people.length >= 5 && connected.json.people.every((p) => p.knows > 0), `${key}: ${connected.json.people.length} connected`);
    assert.ok(connected.json.people.some((p) => p.brought_in > 0), `${key}: someone brought someone in`);
    if (!k.areasOff.includes('money')) {
      // Gifts over two years, monthly and lapsed donors, thank-yous and next steps.
      const years = (await db.query("select distinct to_char(date, 'YYYY') as y from gifts where workspace_id = $1 and deleted_at is null", [id])).rows.map((r) => r.y);
      assert.ok(years.length >= 2, `${key}: gifts in ${years}`);
      const st = (await c.get('/api/stewardship')).json;
      assert.ok(st.lapsed.length > 0 && st.steps.length > 0 && st.top.length > 0, `${key}: stewardship ${JSON.stringify(st.counts)}`);
      assert.ok(await n('select count(*) as n from gift_thanks where workspace_id = $1', [id]) > 0, `${key}: thank-yous`);
      assert.ok(await n("select count(*) as n from persons where workspace_id = $1 and tags ? 'monthly donor'", [id]) > 0, `${key}: monthly donors`);
    }
    if (k.sample(placeOf('vancouver')).taxReceipts === false) {
      // No receipt, so nothing reads as an election's receipt or a tax receipt.
      assert.equal(await n('select count(*) as n from receipts where workspace_id = $1', [id]), 0, `${key}: no receipts`);
      const rs = (await c.get('/api/receipts')).json;
      assert.doesNotMatch(JSON.stringify(rs), /election/i, `${key}: ${JSON.stringify(rs).slice(0, 200)}`);
    }
    if (k.sample(placeOf('vancouver')).website) {
      // Its sample website, as a visitor reads it: its own words, never the
      // template's, and no voting-place or candidate's roles, no campaign
      // finance rules and no "authorized by" (an election's).
      const words = [];
      for (const path of ['/site/', '/site/donate', '/site/volunteer']) {
        const r = await app.request(path, { headers: { cookie: c.cookie } });
        assert.equal(r.status, 200, `${key} ${path}`);
        words.push((await r.text()).replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' '));
      }
      const site = words.join(' ');
      assert.match(site, new RegExp(k.sample(placeOf('vancouver')).website.headline), `${key}: its own headline`);
      assert.match(site, /no money is taken here/, `${key}: its Donate page says no money is taken`);
      assert.match(site, /Doorknocking/, `${key}: its volunteer forms offer ways to help`);
      assert.doesNotMatch(site, /Your campaign headline|A sentence on what a gift pays for|First point/, `${key}: the template's placeholders`);
      assert.doesNotMatch(site, /Scrutineer|Poll greeter|Candidate aide|Zone house captain|Burmashave|Mainstreeting|Who can give|yearly limit|Authori[sz]ed by/, `${key}: an election's words on its website`);
    }
    // "Open Shifts and see who …": people on a shift this week, and the volunteer's turf.
    assert.ok(await n('select count(*) as n from shift_assignments where workspace_id = $1', [id]) >= 3);
    assert.equal((await c.reqWith('POST', '/api/demo/as', { who: 'volunteer' })).status, 200);
    assert.ok((await c.get('/api/turfs')).json.turfs.length >= 1, 'the volunteer has a turf');
  });
}

test('union: nothing political on its screens (no candidate, ballot or opponent), and it is deleted whole', async () => {
  await asDemo(db);
  const { c, res, id } = await startKind('union');
  assert.equal(res.status, 201);
  const words = [];
  // The data each screen it shows is drawn from: its people, turfs, shifts,
  // events, tags, scale and the sample's own words.
  // A profile's fields are People's too: the ones on its profiles (a
  // retired one is on none).
  for (const path of ['/api/auth/me', '/api/persons?limit=500', '/api/fields', '/api/turfs', '/api/shifts', '/api/gatherings', '/api/lists/tags', '/api/scale', '/api/contacts', '/api/dashboard', '/api/schedule/week']) {
    const r = await c.get(path);
    assert.equal(r.status, 200, path);
    if (path === '/api/fields') r.json.fields = r.json.fields.filter((f) => !f.retired);
    const values = [];
    (function walk(v) {
      if (typeof v === 'string') values.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    })(r.json);
    for (const v of values) if (/candidate|ballot|opponent/i.test(v)) words.push(`${path}: ${v.slice(0, 120)}`);
  }
  assert.deepEqual(words, []);
  const row = await sandboxOf(db, id);
  assert.equal(row.kind, 'union');
  assert.equal(await remove(db, id), true);
  assert.equal(await n('select count(*) as n from persons where workspace_id = $1', [id]), 0);
  assert.equal(await n('select count(*) as n from users where id = any ($1::uuid[])', [[row.manager_id, row.volunteer_id]]), 0);
});

// Every kind in every city (server/demo/places/): the kind's own sample on
// the city's streets and people, its shifts meeting at the city's own
// corners and stations, its events in the city's made-up halls, its gifts
// in the city's money, and no opponents but a political campaign's.
test('every ready kind works in every ready city', async () => {
  const { PLACES } = await import('../demo/places/index.js');
  const ready = PLACES.filter((p) => p.ready).map((p) => placeOf(p.key));
  assert.ok(ready.length >= 5);
  for (const place of ready) {
    const political = place.dataset(kindOf('political'), 40);
    assert.equal(political.opponents.length, place.candidates.length, place.key);
    for (const key of NEW) {
      const kind = kindOf(key);
      const d = place.dataset(kind, 40);
      const again = place.dataset(kind, 40);
      assert.deepEqual(d.people, again.people, `${place.key} ${key}: the same every time`);
      assert.equal(d.people.length, 40, `${place.key} ${key}`);
      assert.deepEqual(d.opponents, [], `${place.key} ${key}: no opponents`);
      assert.deepEqual(d.areas.map((a) => a.name), political.areas.map((a) => a.name), `${place.key} ${key}: the city's own turfs`);
      assert.ok(d.people.every((p) => political.areas.some((a) => a.name === p.area)), `${place.key} ${key}: people in the city's areas`);
      assert.ok(d.shifts.length >= 4 && d.shifts.every(([title, where, days, hour]) => title && where && !/undefined/.test(`${title} ${where}`)
        && Number.isInteger(days) && Number.isInteger(hour) && hour >= 0 && hour < 24), `${place.key} ${key}: ${JSON.stringify(d.shifts)}`);
      const meets = Object.values(place.meet);
      assert.ok(d.shifts.some(([, where]) => meets.includes(where)), `${place.key} ${key}: a shift meets at one of the city's own corners`);
      assert.ok(d.events.length >= 2 && d.events.every((e) => e.where && !/undefined/.test(e.where)), `${place.key} ${key}`);
      assert.ok(d.scale && d.scale[1], `${place.key} ${key}: its own scale words`);
      const gifts = d.people.filter((p) => p.gift).map((p) => p.gift);
      if (key === 'union') assert.deepEqual(gifts, [], `${place.key}: a union drive logs no gifts`);
      else assert.ok(gifts.every((g) => g % place.giftScale === 0), `${place.key} ${key}: gifts in the city's money`);
    }
  }
});

// A fundraising campaign's own, on a full-size sample: major-gift prospects
// tagged, each with a next step and someone close who knows them; call time
// for the campaign chair; the website's Donate page in its own words and a
// sign-up with no goal; and no election words on its screens.
test('fundraising: prospects with next steps and who knows them, call time, a Donate page and a sign-up', async () => {
  await asDemo(db, { DEMO_SAMPLE_PEOPLE: '' });
  const { c, res, id } = await visitor(db, { kind: 'fundraising' });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  assert.equal(res.json.start, START, 'the visitor lands on who knows whom');
  const me = (await c.get('/api/auth/me')).json;
  assert.equal(me.org.demo.label, 'Fundraising campaign · Vancouver');
  assert.equal(me.workspace.name, 'Sample Kitchen Fund');

  const prospects = (await db.query("select id from persons where workspace_id = $1 and tags ? 'major gift prospect' and deleted_at is null", [id])).rows.map((r) => r.id);
  assert.equal(prospects.length, 6);
  const steps = await n('select count(*) as n from donor_steps where workspace_id = $1 and person_id = any ($2::uuid[])', [id, prospects]);
  assert.equal(steps, 6, 'each prospect has a next step');
  const known = await n(
    `select count(distinct p) as n from (select unnest(array[person_a, person_b]) as p from relationships
      where workspace_id = $1 and removed_at is null and close) x where p = any ($2::uuid[])`, [id, prospects],
  );
  assert.equal(known, 6, 'someone close knows each prospect');

  // Call time: the campaign chair's seat, a teammate's account in it, and a bank of numbers for them.
  const seat = (await db.query("select * from candidates where workspace_id = $1 and removed_at is null", [id])).rows;
  assert.equal(seat.length, 1);
  assert.equal(seat[0].office, 'Campaign chair');
  assert.ok(seat[0].user_id, 'a teammate sits in it');
  const bank = (await db.query('select * from call_banks where workspace_id = $1 and candidate_id = $2 and deleted_at is null', [id, seat[0].id])).rows[0];
  assert.ok(bank, 'a call-time bank');
  assert.equal(Number(bank.ask_cents), 50000);
  assert.ok(await n('select count(*) as n from call_bank_numbers where bank_id = $1 and assigned_to = $2', [bank.id, seat[0].user_id]) >= 6, 'the prospects are the chair’s to call');
  const banks = await c.get('/api/banks');
  assert.equal(banks.status, 200);
  assert.match(JSON.stringify(banks.json), /Call time: major-gift prospects/);

  // Donor tiers: monthly and one-time.
  const tiers = new Set();
  for (const pid of (await db.query('select distinct person_id from gifts where workspace_id = $1 limit 40', [id])).rows.map((r) => r.person_id)) {
    const p = (await c.get(`/api/persons/${pid}`)).json;
    if (p?.donor?.tier) tiers.add(p.donor.tier);
  }
  assert.deepEqual([...tiers].sort(), ['monthly', 'one-time']);

  // The website: its Donate page says what a gift pays for, and that no money is taken here; a sign-up with no goal.
  const site = (await c.get('/api/site')).json;
  const donate = site.pages.find((p) => p.slug === 'donate');
  const page = (await c.get(`/api/site/pages/${donate.id}`)).json.page;
  const words = JSON.stringify(page.published?.modules || page.draft.modules);
  assert.match(words, /ovens, its classes and the meals/);
  assert.match(words, /no money is taken here/);
  assert.doesNotMatch(words, /Who can give|yearly limit/);
  const campaigns = Object.values((await c.get('/api/site/campaigns')).json).find(Array.isArray);
  assert.deepEqual(campaigns.map((x) => [x.title, x.goal ?? null]), [['Count me in for the community kitchen', null]]);
  const home = await app.request('/site/', { headers: { cookie: c.cookie } });
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /A kitchen where the neighbourhood cooks and eats together/);
  assert.doesNotMatch(html, /Authori[sz]ed by/i);

  // No election words on what its screens are drawn from.
  const found = [];
  for (const path of ['/api/auth/me', '/api/persons?limit=500', '/api/lists/tags', '/api/scale', '/api/shifts', '/api/gatherings', '/api/stewardship', '/api/receipts']) {
    const r = await c.get(path);
    assert.equal(r.status, 200, path);
    const values = [];
    (function walk(v) {
      if (typeof v === 'string') values.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    })(r.json);
    for (const v of values) if (/candidate|ballot|opponent|election|elector/i.test(v)) found.push(`${path}: ${v.slice(0, 120)}`);
  }
  assert.deepEqual(found, []);
});

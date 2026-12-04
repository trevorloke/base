// The demo's other kinds of organization (server/demo/kinds/: union.js,
// nonprofit.js, community.js; DEMO.md 3.8): each is a real sample, made in
// a few seconds, with data on every screen it shows, and words that read
// right for it. A union's sample talks about workers, members, house calls
// and a card; never a candidate, a ballot or an opponent. And a political
// campaign's sample is still staging's, exactly.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const { emptyServer, restore, asDemo, visitor } = await import('./demo-helpers.js');
const { KINDS, kindOf } = await import('../demo/kinds/index.js');
const { placeOf } = await import('../demo/places/index.js');
const { sandboxOf, remove } = await import('../demo/sandbox.js');
const { sampleDataset } = await import('../lib/samplecampaign.js');
const { SEGMENTS } = await import('../lib/samplecast.js');
const { AREA_KEYS } = await import('../lib/perms.js');
const { offsetHours, utcHour } = await import('../demo/kinds/shape.js');

let db;
beforeEach(async () => { db = await emptyServer(); });
afterEach(restore);
const n = async (sql, args = []) => Number((await db.query(sql, args)).rows[0].n);
const NEW = ['union', 'nonprofit', 'community'];
const POLITICAL = /candidate|ballot|opponent|elector|election|vote|campaign/i;
// Which desk area each tab a "Try this" line names is in (web/src/Shell.jsx NAV_DESK).
const SCREEN_AREA = { Map: 'map', People: 'people', Shifts: 'shifts', Donations: 'money', Signs: 'signs', Outreach: 'outreach', Media: 'media', Events: 'events', Website: 'site' };

test('the chooser: political, union, non-profit and community are ready; charity and business are still coming soon', () => {
  assert.deepEqual(KINDS.filter((k) => k.ready).map((k) => k.key), ['political', ...NEW]);
  assert.deepEqual(KINDS.filter((k) => !k.ready).map((k) => k.key), ['charity', 'business']);
  assert.equal(kindOf('nonprofit').label, 'Non-profit or advocacy group');
  assert.equal(kindOf('community').label, 'Community organization');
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
    assert.doesNotMatch(JSON.stringify([k.name, k.manager, k.tryThis, k.label]), POLITICAL, key);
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

for (const key of NEW) {
  test(`${key}: made in a few seconds at full size, and every screen it shows has data`, async (t) => {
    await asDemo(db, { DEMO_SAMPLE_PEOPLE: '' });
    const at = Date.now();
    const { c, res, id } = await visitor(db, { kind: key });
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
    // "Open Shifts and see who …": people on a shift this week, and the volunteer's turf.
    assert.ok(await n('select count(*) as n from shift_assignments where workspace_id = $1', [id]) >= 3);
    assert.equal((await c.reqWith('POST', '/api/demo/as', { who: 'volunteer' })).status, 200);
    assert.ok((await c.get('/api/turfs')).json.turfs.length >= 1, 'the volunteer has a turf');
  });
}

test('union: nothing political on its screens (no candidate, ballot or opponent), and it is deleted whole', async () => {
  await asDemo(db);
  const { c, res, id } = await visitor(db, { kind: 'union' });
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

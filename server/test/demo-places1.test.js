// The demo's New York, London, Paris and Berlin (server/demo/places/:
// new-york.js, london.js, paris.js, berlin.js, citycast.js, streets/*.js;
// scripts/demo-place-streets.mjs; DEMO.md 3.9). Each is vancouver.js's
// shape; its streets are real and its people, numbers, opponents and halls
// made up: every house number is above twice the highest the city has on
// that street, every pin is on its street's straight piece of centreline
// inside its neighbourhood's box, no listed real name appears, and phones
// are in a range kept for fiction or absent. A sample made from each fills
// a campaign through the app's own doors with nothing refused. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { offLine, metres, chains, straightest, direction, houseNumbers, houseRange, TOLERANCE, MIN_METRES, PLANS } from '../../scripts/demo-place-streets.mjs';
import { findReal } from './real-names.js';
import vancouver from '../demo/places/vancouver.js';
import { KINDS } from '../demo/kinds/index.js';
import { PLACES } from '../demo/places/index.js';
import { CURRENCIES, fmtCurrency } from '../../shared/i18n/money.js';

const KEYS = ['new-york', 'london', 'paris', 'berlin'];
const load = async (key) => ({
  place: (await import(`../demo/places/${key}.js`)).default,
  cast: (await import(`../demo/places/${key}.js`)).CAST,
  data: (await import(`../demo/places/streets/${key}.js`)).default,
});
const PHONES = {
  'new-york': /^212-555-01\d\d$/, // NANP's 555-0100 to 0199, kept for fiction
  london: /^020 7946 0\d\d\d$/, // Ofcom's London drama range
  berlin: /^030 23125 \d\d\d$/, // the Bundesnetzagentur's Berlin drama range
  paris: null, // none: no French range kept for fiction was found
};
const NOTE = 'Sample rules, made up for the demo, not legal advice.';
const inBox = (p, [s, w, n, e]) => p.lat >= s && p.lat <= n && p.lng >= w && p.lng <= e;
const SHIPPED = (code) => code === 'en' || existsSync(fileURLToPath(new URL(`../../shared/i18n/locales/${code}/`, import.meta.url)));

test('each is in vancouver.js’s shape, with its own country, clock, money and words', async () => {
  const expect = {
    'new-york': ['US', 'NY', 'New York', 'America/New_York', 'USD', 'en-US'],
    london: ['GB', 'ENG', 'London', 'Europe/London', 'GBP', 'en-GB'],
    paris: ['FR', 'IDF', 'Paris', 'Europe/Paris', 'EUR', 'fr-FR'],
    berlin: ['DE', 'BE', 'Berlin', 'Europe/Berlin', 'EUR', 'de-DE'],
  };
  for (const key of KEYS) {
    const { place } = await load(key);
    assert.deepEqual(Object.keys(place).sort(), Object.keys(vancouver).sort(), key);
    assert.equal(place.key, key);
    assert.equal(place.label, PLACES.find((p) => p.key === key).label, `${key}: the chooser's own label`);
    assert.deepEqual([place.country, place.region, place.city, place.tz, place.currency, place.locale], expect[key]);
    assert.ok(Object.hasOwn(CURRENCIES, place.currency), `${key}: the app prints ${place.currency}`);
    assert.equal(fmtCurrency(250000, place.currency), `${CURRENCIES[place.currency].symbol}2,500.00`, `${key}: its own symbol`);
    assert.doesNotThrow(() => new Intl.DateTimeFormat('en', { timeZone: place.tz }), `${key}: a real time zone`);
    assert.doesNotThrow(() => new Intl.NumberFormat(place.locale, { style: 'currency', currency: place.currency }));
    assert.ok(place.languages.length && place.languages.every(SHIPPED), `${key}: only languages the app ships words for`);
    assert.deepEqual(place.rules, { note: NOTE });
    assert.ok(place.slates.length && place.slates.every((s) => s.code && s.label));
    assert.equal(place.candidates.length, 3);
    for (const c of place.candidates) assert.match(c.code, /^4[A-C]$/);
    assert.equal(place.people, 200);
    const [s, w, n, e] = place.map.box;
    assert.ok(s < n && w < e && n - s < 0.5 && e - w < 0.5, `${key}: one city's box`);
    assert.ok(inBox({ lat: (s + n) / 2, lng: (w + e) / 2 }, PLANS[key].cityBox), `${key}: inside the city`);
  }
});

test('the street map: real streets, each a straight piece inside its neighbourhood; the numbers a range none of them has', async () => {
  for (const key of KEYS) {
    const { data, place } = await load(key);
    assert.match(data.checkedOn, /^\d{4}-\d\d-\d\d$/);
    assert.equal(data.areas.length, 4, `${key}: four neighbourhoods`);
    const [first, last] = data.house;
    assert.equal(last - first, 99, 'a hundred numbers');
    for (const [street, highest] of Object.entries(data.highest)) {
      assert.ok(Number.isInteger(highest) && highest >= 0);
      assert.ok(first > 2 * highest, `${key}: ${street}'s highest real number is ${highest}; the sample's start at ${first}`);
    }
    // A street the sample uses with no numbered address found on the map
    // (the map's addresses are not complete everywhere): only a range no
    // street of the city comes near, from 9900 up.
    const used = data.areas.flatMap((a) => a.streets);
    if (used.some((st) => data.highest[st] === 0)) assert.ok(first >= 9900, `${key}: a street with no number found, so 9900 up`);
    for (const a of data.areas) {
      assert.ok(a.streets.length >= 3, `${key} ${a.name}: at least three streets (${a.streets.length})`);
      assert.ok(inBox({ lat: a.box[0], lng: a.box[1] }, place.map.box) && inBox({ lat: a.box[2], lng: a.box[3] }, place.map.box));
      for (const st of a.streets) {
        assert.ok(Object.hasOwn(data.highest, st), `${key}: ${st}'s numbers were checked`);
        const seg = a.segments[st];
        assert.ok(seg, `${key}: ${st} has a piece`);
        for (const [lat, lng] of seg) assert.ok(inBox({ lat, lng }, a.box), `${key}: ${st} inside ${a.name}`);
        assert.ok(metres(seg[0], seg[1]) >= MIN_METRES, `${key}: ${st} at least ${MIN_METRES} m`);
      }
    }
  }
});

test('every kind’s sample: made-up people on real streets, pins in the roadway, numbers nobody has', async () => {
  for (const key of KEYS) {
    const { place, data, cast } = await load(key);
    const [first, last] = data.house;
    for (const kind of KINDS) {
      const ds = place.dataset(kind, 120);
      // An election's sample also has its website's words (lib/samplecast.js WEBSITE).
      assert.deepEqual(Object.keys(ds).sort(), ['areas', 'events', 'opponents', 'people', 'shifts', ...(kind.sample ? [] : ['website'])]);
      assert.equal(ds.people.length, 120, `${key} ${kind.key}`);
      assert.deepEqual(ds.areas.map((a) => a.name), data.areas.map((a) => a.name));
      assert.deepEqual(place.dataset(kind, 120), ds, 'the same sample every time');
    }
    const ds = place.dataset(KINDS[0]);
    assert.equal(ds.people.length, 200, 'the place’s own number by default');
    for (const p of ds.people) {
      const area = data.areas.find((a) => a.name === p.area);
      const m = /^(\d+) (.+)$/.exec(p.address);
      assert.ok(m && area.streets.includes(m[2]), `${key}: ${p.address} on one of ${p.area}'s streets`);
      const n = Number(m[1]);
      assert.ok(n >= first && n <= last && n > 2 * data.highest[m[2]], `${key}: ${p.address} is no real number`);
      assert.ok(inBox(p, area.box) && inBox(p, place.map.box), `${key}: ${p.address} inside ${p.area}`);
      const seg = area.segments[m[2]];
      assert.ok(offLine([p.lat, p.lng], seg[0], seg[1]) < 0.5, `${key}: ${p.address} on its street's centreline`);
      assert.equal(p.city, place.city);
      assert.ok(cast.firstNames.includes(p.first_name) && cast.surnames.includes(p.last_name));
      if (p.email) assert.match(p.email, /^[a-z]+\.[a-z]+\.\d+@example\.org$/);
      if (PHONES[key]) { if (p.phone) assert.match(p.phone, PHONES[key]); } else assert.equal(p.phone, null);
    }
    assert.ok(ds.people.some((p) => p.knock) && ds.people.some((p) => p.gift), `${key}: visits and gifts to see`);
    for (const e of ds.events) {
      const m = /, (\d+) (.+)$/.exec(e.where);
      assert.ok(m && Object.hasOwn(data.highest, m[2]) && Number(m[1]) >= first && Number(m[1]) <= last, `${key}: ${e.where} is no real address`);
    }
    for (const [, , days, hour] of ds.shifts) assert.ok(days >= 1 && hour >= 0 && hour < 24);
  }
});

test('no listed real name anywhere in a sample, and every surname, opponent and organization is its own', async () => {
  const seen = new Map();
  for (const key of KEYS) {
    const { place, cast } = await load(key);
    const ds = place.dataset(KINDS[0]);
    const text = JSON.stringify({ ds, candidates: place.candidates, cast: { ...cast, phone: null } });
    assert.deepEqual(findReal(text), [], `${key}: a real name`);
    assert.equal(new Set(cast.surnames).size, cast.surnames.length);
    for (const s of [...cast.surnames, ...cast.opponents.map((o) => o.name)]) {
      assert.ok(!seen.has(s), `${s} is in ${seen.get(s)} and ${key}`);
      seen.set(s, key);
    }
  }
});

// ── The by-hand script's pieces ──
test('the script: ways joined end to end, the longest straight run in the box, the numbers’ direction, the range', () => {
  const ways = [
    { nodes: [1, 2, 3], geometry: [[50, 0], [50, 0.001], [50, 0.002]] },
    { nodes: [5, 4, 3], geometry: [[50, 0.004], [50, 0.003], [50, 0.002]] },
    { nodes: [9, 8], geometry: [[51, 0], [51, 0.001]] },
  ];
  const got = chains(ways);
  assert.equal(got.length, 2);
  assert.deepEqual(got.find((c) => c.length === 5), [[50, 0], [50, 0.001], [50, 0.002], [50, 0.003], [50, 0.004]]);
  // A bend: the straight run stops at it.
  const bent = [[50, 0], [50, 0.001], [50, 0.002], [50.001, 0.003]];
  const s = straightest(bent, [49, -1, 51, 1]);
  assert.deepEqual(s.segment, [[50, 0], [50, 0.002]]);
  assert.ok(offLine([50.00001, 0.001], [50, 0], [50, 0.002]) < TOLERANCE);
  // Only the part inside the box.
  assert.deepEqual(straightest([[50, 0], [50, 0.001], [50, 0.002]], [49, 0.0005, 51, 1]).segment, [[50, 0.001], [50, 0.002]]);
  assert.equal(direction([[50, 0], [50, 0.002]], [{ lat: 50.0001, lng: 0.0001, n: 2 }, { lat: 50.0001, lng: 0.0019, n: 40 }]), 1);
  assert.equal(direction([[50, 0], [50, 0.002]], [{ lat: 50.0001, lng: 0.0001, n: 40 }, { lat: 50.0001, lng: 0.0019, n: 2 }]), -1);
  assert.equal(direction([[50, 0], [50, 0.002]], []), 0);
  assert.deepEqual(houseNumbers('12bis'), [12]);
  assert.deepEqual(houseNumbers('12-14'), [12, 14]);
  assert.deepEqual(houseRange(250), [900, 999]);
  assert.deepEqual(houseRange(449), [900, 999]);
  assert.deepEqual(houseRange(450), [9900, 9999]);
  assert.deepEqual(houseRange(5200), [19900, 19999]);
});

// ── Through the app's own doors ──
test('a sample of each fills a campaign with nothing refused', async () => {
  const { freshDb, Client } = await import('./helpers.js');
  const { app } = await import('../index.js');
  const { fillCampaign } = await import('../lib/samplecampaign.js');
  const db = await freshDb();
  for (const key of KEYS) {
    const { place, data } = await load(key);
    const c = new Client();
    const up = await c.signup({ workspaceName: `Sample ${key}`, email: `places1.${key}.${Math.random().toString(36).slice(2, 8)}@example.org` });
    assert.ok(up.status < 300, JSON.stringify(up.json));
    const said = [];
    const made = await fillCampaign(app, c.cookie, place.dataset(KINDS[0], 24), (l) => said.push(l));
    assert.equal(made.failed, 0, `${key}: ${said.join('\n')}`);
    assert.equal(made.people, 24);
    assert.equal(made.turfs, 4);
    assert.equal(made.shifts, 5);
    const rows = (await db.query('select address, house_number, lat, lng from persons where workspace_id = $1', [up.json.workspace.id])).rows;
    assert.equal(rows.length, 24);
    for (const r of rows) {
      const n = Number(r.house_number);
      assert.ok(n >= data.house[0] && n <= data.house[1], `${key}: ${r.address} kept its made-up number`);
      assert.ok(Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng)), `${key}: ${r.address} kept its pin`);
    }
  }
});

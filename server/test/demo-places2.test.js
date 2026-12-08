// The demo's Tokyo, Mumbai and Cape Town (server/demo/places/: tokyo.js,
// mumbai.js, cape-town.js, castkit.js, data/*.js; scripts/demo-streets.mjs;
// DEMO.md 3.9). Each is vancouver.js's shape; its streets are real and its
// people, addresses, opponents and halls made up: in Mumbai and Cape Town
// every house number is above twice the highest the city has on that
// street; in Tokyo every address is in a chome its district doesn't have;
// every pin is on its street's straight piece of centreline inside its
// neighbourhood's box; no listed real name appears; there are no phones.
// Money is the city's own (yen with no decimals). A sample made from each
// fills a campaign through the app's own doors with nothing refused.
//
// The street maps are made by hand (the script asks OpenStreetMap). Until a
// city's is made, its file says so (null: the chooser shows "coming soon"),
// and the checks here run on a stand-in map drawn inside the plan's own
// boxes. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { offLine, metres, chains, straightest, direction, houseNumbers, houseRange, chomeOf, TOKYO_CHOME, MIN_METRES, PLANS } from '../../scripts/demo-streets.mjs';
import { cityPlace, pinOn, numberedDoor, NOTE } from '../demo/places/castkit.js';
import { findReal } from './real-names.js';
import vancouver from '../demo/places/vancouver.js';
import { KINDS } from '../demo/kinds/index.js';
import { PLACES } from '../demo/places/index.js';
import { CURRENCIES, fmtCurrency } from '../../shared/i18n/money.js';

const KEYS = ['tokyo', 'mumbai', 'cape-town'];
const made = (key) => existsSync(fileURLToPath(new URL(`../demo/places/data/${key}.js`, import.meta.url)));
// A stand-in street map inside the plan's boxes: each street a straight
// piece across the middle of its neighbourhood's box. Only for these checks.
const standIn = (key) => {
  const plan = PLANS[key];
  const areas = plan.areas.map((a, i) => {
    const [s, w, n, e] = a.box;
    const streets = a.streets.map((x) => (Array.isArray(x) ? x[0] : x));
    const segments = Object.fromEntries(streets.map((st, k) => {
      const lat = s + ((n - s) * (k + 1)) / (streets.length + 1);
      return [st, [[lat, w + (e - w) * 0.1], [lat, w + (e - w) * 0.9]]];
    }));
    return { name: a.name, ...(a.ward ? { ward: a.ward } : {}), box: a.box, color: a.color, streets, segments, i };
  });
  if (key === 'tokyo') return { checkedOn: '2026-12-03', chome: TOKYO_CHOME, districtChome: Object.fromEntries(areas.map((a) => [a.name, 5])), areas };
  const highest = Object.fromEntries(areas.flatMap((a) => a.streets.map((s) => [s, 450])));
  return { checkedOn: '2026-12-03', highest, house: houseRange(450), areas };
};
const load = async (key) => {
  const mod = await import(`../demo/places/${key}.js`);
  if (made(key)) return { place: mod.default, cast: mod.CAST, data: (await import(`../demo/places/data/${key}.js`)).default, real: true };
  return { place: cityPlace(mod.CAST, standIn(key)), cast: mod.CAST, data: standIn(key), real: false, file: mod.default };
};
const inBox = (p, [s, w, n, e]) => p.lat >= s && p.lat <= n && p.lng >= w && p.lng <= e;

test('a city whose street map is not made yet is no place at all (the chooser says coming soon)', async () => {
  for (const key of KEYS) {
    const { file, real } = await load(key);
    if (!real) assert.equal(file, null, `${key}: nothing to pick until its streets are real`);
  }
  assert.equal(cityPlace({}, null), null);
});

test('each is in vancouver.js’s shape, with its own country, clock, money and words', async () => {
  const expect = {
    tokyo: ['JP', '13', 'Tokyo', 'Asia/Tokyo', 'JPY', 'en-JP'],
    mumbai: ['IN', 'MH', 'Mumbai', 'Asia/Kolkata', 'INR', 'en-IN'],
    'cape-town': ['ZA', 'WC', 'Cape Town', 'Africa/Johannesburg', 'ZAR', 'en-ZA'],
  };
  for (const key of KEYS) {
    const { place } = await load(key);
    assert.deepEqual(Object.keys(place).sort(), Object.keys(vancouver).sort(), key);
    assert.equal(place.key, key);
    assert.equal(place.label, PLACES.find((p) => p.key === key).label, `${key}: the chooser's own label`);
    assert.deepEqual([place.country, place.region, place.city, place.tz, place.currency, place.locale], expect[key]);
    assert.doesNotThrow(() => new Intl.DateTimeFormat('en', { timeZone: place.tz }), `${key}: a real time zone`);
    assert.doesNotThrow(() => new Intl.NumberFormat(place.locale, { style: 'currency', currency: place.currency }));
    assert.ok(Object.hasOwn(CURRENCIES, place.currency), `${key}: the app prints ${place.currency}`);
    assert.deepEqual(place.languages, ['en'], 'the app’s English, names romanised');
    assert.deepEqual(place.rules, { note: NOTE });
    assert.equal(NOTE, 'Sample rules, made up for the demo, not legal advice.');
    assert.ok(place.slates.length && place.slates.every((s) => s.code === 'council' && s.label));
    assert.equal(place.candidates.length, 3);
    for (const c of place.candidates) assert.match(c.code, /^4[A-C]$/);
    assert.equal(place.people, 200);
    const [s, w, n, e] = place.map.box;
    assert.ok(s < n && w < e && n - s < 0.5 && e - w < 0.5, `${key}: one city's box`);
    assert.ok(inBox({ lat: (s + n) / 2, lng: (w + e) / 2 }, PLANS[key].cityBox), `${key}: inside the city`);
  }
});

test('money in each: ¥ with no decimals, ₹ in lakhs, R', async () => {
  const { place: tokyo } = await load('tokyo');
  const gifts = tokyo.dataset(KINDS[0]).people.filter((p) => p.gift).map((p) => fmtCurrency(p.gift, tokyo.currency));
  assert.ok(gifts.length && gifts.every((g) => /^¥\d{1,2},000$/.test(g)), gifts.join(' '));
  const { place: mumbai } = await load('mumbai');
  assert.ok(mumbai.dataset(KINDS[0]).people.filter((p) => p.gift).every((p) => /^₹\d{1,3}(,\d{3})?\.00$/.test(fmtCurrency(p.gift, 'INR'))));
  assert.equal(fmtCurrency(10000000, 'INR'), '₹1,00,000.00');
  const { place: cape } = await load('cape-town');
  assert.ok(cape.dataset(KINDS[0]).people.filter((p) => p.gift).every((p) => /^R\d{1,3}(,\d{3})?\.00$/.test(fmtCurrency(p.gift, 'ZAR'))));
});

test('the street map: real streets, each a straight piece inside its neighbourhood; addresses nobody has', async () => {
  for (const key of KEYS) {
    const { data, place, real } = await load(key);
    assert.match(data.checkedOn, /^\d{4}-\d\d-\d\d$/);
    assert.equal(data.areas.length, 4, `${key}: four neighbourhoods`);
    if (key === 'tokyo') {
      for (const [d, most] of Object.entries(data.districtChome)) assert.ok(most >= 1 && data.chome > most, `${d} has ${most} chome; the sample’s is ${data.chome}`);
    } else {
      const [first, last] = data.house;
      assert.equal(last - first, 99, 'a hundred numbers');
      for (const [street, highest] of Object.entries(data.highest)) assert.ok(first > 2 * highest, `${key}: ${street}'s highest is ${highest}; the sample's start at ${first}`);
    }
    for (const a of data.areas) {
      assert.ok(a.streets.length >= (real ? 2 : 3), `${key} ${a.name}: streets (${a.streets.length})`);
      assert.ok(inBox({ lat: a.box[0], lng: a.box[1] }, place.map.box) && inBox({ lat: a.box[2], lng: a.box[3] }, place.map.box));
      for (const st of a.streets) {
        if (key !== 'tokyo') assert.ok(Object.hasOwn(data.highest, st), `${key}: ${st}'s numbers were checked`);
        const seg = a.segments[st];
        assert.ok(seg, `${key}: ${st} has a piece`);
        for (const [lat, lng] of seg) assert.ok(inBox({ lat, lng }, a.box), `${key}: ${st} inside ${a.name}`);
        assert.ok(metres(seg[0], seg[1]) >= MIN_METRES, `${key}: ${st} at least ${MIN_METRES} m`);
      }
    }
  }
});

test('every kind’s sample: made-up people, addresses that read naturally and that nobody has, pins in the roadway', async () => {
  for (const key of KEYS) {
    const { place, data, cast } = await load(key);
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
    const streetsUsed = new Set();
    for (const p of ds.people) {
      const area = data.areas.find((a) => a.name === p.area);
      let street;
      if (key === 'tokyo') {
        // "9-14-3 Kitazawa, Setagaya": chome-block-building, district, ward.
        const m = /^(\d+)-(\d+)-(\d+) ([A-Za-z-]+), ([A-Za-z]+)$/.exec(p.address);
        assert.ok(m, `${p.address} reads as a Tokyo address in English`);
        assert.equal(Number(m[1]), data.chome, `${p.address}: the chome nobody has`);
        assert.deepEqual([m[4], m[5]], [area.name, area.ward]);
        assert.equal(p.house_number, `${m[1]}-${m[2]}-${m[3]}`);
        // The pin: on one of the district's streets.
        street = area.streets.find((st) => offLine([p.lat, p.lng], ...area.segments[st]) < 0.5);
      } else {
        const m = /^(\d+) (.+), (.+)$/.exec(p.address);
        assert.ok(m && area.streets.includes(m[2]) && m[3] === area.name, `${key}: ${p.address} on one of ${p.area}'s streets`);
        const n = Number(m[1]);
        assert.equal(p.house_number, m[1]);
        assert.ok(n >= data.house[0] && n <= data.house[1] && n > 2 * data.highest[m[2]], `${key}: ${p.address} is no real number`);
        street = m[2];
        assert.ok(offLine([p.lat, p.lng], ...area.segments[street]) < 0.5, `${key}: ${p.address} on its street's centreline`);
      }
      assert.ok(street, `${key}: ${p.address}'s pin is in a roadway`);
      streetsUsed.add(street);
      assert.ok(inBox(p, area.box) && inBox(p, place.map.box), `${key}: ${p.address} inside ${p.area}`);
      assert.equal(p.city, place.city);
      assert.ok(cast.firstNames.includes(p.first_name) && cast.surnames.includes(p.last_name));
      if (p.email) assert.match(p.email, /^[a-z]+\.[a-z]+\.\d+@example\.org$/);
      assert.equal(p.phone, null, 'no phones: no range kept for fiction');
    }
    assert.ok(streetsUsed.size > 4, `${key}: people on many streets`);
    assert.ok(ds.people.some((p) => p.knock) && ds.people.some((p) => p.gift), `${key}: visits and gifts to see`);
    for (const e of ds.events) {
      if (key === 'tokyo') assert.match(e.where, new RegExp(`, ${data.chome}-\\d+-\\d+ [A-Za-z-]+, [A-Za-z]+$`), e.where);
      else {
        const m = /, (\d+) (.+), (.+)$/.exec(e.where);
        assert.ok(m && Object.hasOwn(data.highest, m[2]) && Number(m[1]) >= data.house[0] && Number(m[1]) <= data.house[1], `${key}: ${e.where} is no real address`);
      }
    }
    for (const [, , days, hour] of ds.shifts) assert.ok(days >= 1 && hour >= 0 && hour < 24);
  }
});

test('no listed real name anywhere in a sample, and every surname and opponent is its own', async () => {
  const seen = new Map();
  for (const key of KEYS) {
    const { place, cast } = await load(key);
    const ds = place.dataset(KINDS[0]);
    const text = JSON.stringify({ ds, candidates: place.candidates, cast: { ...cast, door: null, events: null } });
    assert.deepEqual(findReal(text), [], `${key}: a real name`);
    assert.equal(new Set(cast.surnames).size, cast.surnames.length);
    for (const s of [...cast.surnames, ...cast.opponents.map((o) => o.name)]) {
      if (cast.opponents.some((o) => o.name === s) && cast.surnames.includes(s)) continue;
      assert.ok(!seen.has(s), `${s} is in ${seen.get(s)} and ${key}`);
      seen.set(s, key);
    }
  }
});

// ── The pieces ──
test('a pin along a piece; a numbered door rises along it', () => {
  const seg = [[-33.93, 18.41], [-33.93, 18.42]];
  assert.deepEqual(pinOn(seg, 0), { lat: -33.93, lng: 18.41 });
  assert.deepEqual(pinOn(seg, 0.5), { lat: -33.93, lng: 18.415 });
  assert.deepEqual(pinOn(seg, 2), { lat: -33.93, lng: 18.42 }, 'never past its end');
  let k = 0;
  const r = () => [0, 0.999][k++ % 2];
  const door = numberedDoor({ house: [9900, 9999] });
  assert.deepEqual(door(r, 'Kloof Street', { name: 'Gardens' }), { house_number: '9900', address: '9900 Kloof Street, Gardens', f: 0 });
  assert.deepEqual(door(r, 'Kloof Street', { name: 'Gardens' }), { house_number: '9999', address: '9999 Kloof Street, Gardens', f: 0.99 });
});

test('the script: chains, straight runs, direction, ranges, and Tokyo’s chome read from their names', () => {
  const ways = [
    { nodes: [1, 2, 3], geometry: [[50, 0], [50, 0.001], [50, 0.002]] },
    { nodes: [5, 4, 3], geometry: [[50, 0.004], [50, 0.003], [50, 0.002]] },
  ];
  assert.deepEqual(chains(ways)[0], [[50, 0], [50, 0.001], [50, 0.002], [50, 0.003], [50, 0.004]]);
  assert.deepEqual(straightest([[50, 0], [50, 0.001], [50, 0.002], [50.001, 0.003]], [49, -1, 51, 1]).segment, [[50, 0], [50, 0.002]]);
  assert.equal(direction([[50, 0], [50, 0.002]], [{ lat: 50.0001, lng: 0.0001, n: 40 }, { lat: 50.0001, lng: 0.0019, n: 2 }]), -1);
  assert.deepEqual(houseNumbers('Shop 4, 12-14'), [4, 12, 14]);
  assert.deepEqual(houseRange(450), [9900, 9999]);
  assert.deepEqual([chomeOf('北沢五丁目', '北沢'), chomeOf('北沢5丁目', '北沢'), chomeOf('谷中七丁目', '谷中'), chomeOf('北沢十二丁目', '北沢'), chomeOf('北沢二十丁目', '北沢')], [5, 5, 7, 12, 20]);
  assert.equal(chomeOf('北沢', '北沢'), null);
  assert.equal(chomeOf('下北沢五丁目', '北沢'), null, 'another district');
  assert.equal(TOKYO_CHOME, 9);
});

// ── Through the app's own doors ──
test('a sample of each fills a campaign with nothing refused; Tokyo’s house numbers and streets kept as written', async () => {
  const { freshDb, Client } = await import('./helpers.js');
  const { app } = await import('../index.js');
  const { fillCampaign } = await import('../lib/samplecampaign.js');
  await freshDb();
  for (const key of KEYS) {
    const { place } = await load(key);
    const c = new Client();
    const up = await c.signup({ workspaceName: `Sample ${key}`, email: `places2.${key}.${Math.random().toString(36).slice(2, 8)}@example.org` });
    assert.ok(up.status < 300, JSON.stringify(up.json));
    const said = [];
    const ds = place.dataset(KINDS[0], 24);
    const got = await fillCampaign(app, c.cookie, ds, (l) => said.push(l));
    assert.equal(got.failed, 0, `${key}: ${said.join('\n')}`);
    assert.equal(got.people, 24);
    assert.equal(got.turfs, 4);
    assert.equal(got.shifts, 5);
    const first = ds.people[0];
    const list = await c.get(`/api/persons?q=${encodeURIComponent(first.last_name)}`);
    assert.ok(list.status < 300);
    const row = list.json.persons.find((p) => p.address === first.address);
    assert.ok(row, `${key}: ${first.address} kept as written`);
    assert.equal(row.house_number, first.house_number, `${key}: the house number kept whole`);
  }
});

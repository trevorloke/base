#!/usr/bin/env node
// The demo's street maps for Tokyo, Mumbai and Cape Town (by hand, not at
// run time): `node scripts/demo-streets.mjs [tokyo|mumbai|cape-town ...]`.
//
// For each place it asks OpenStreetMap's Overpass API, and writes what it
// found to server/demo/places/data/<place>.js, a small static file the
// server reads; the demo never looks anything up itself.
//
//   1. Each street's centreline inside its neighbourhood's box: the longest
//      straight piece of it (every point along it within TOLERANCE metres
//      of the line between its two ends), its low-numbered end first when
//      the street's own house numbers say which end that is. A sample
//      person's pin is put on that piece, so it is in the roadway.
//   2. Mumbai and Cape Town: every house number on those streets anywhere
//      in the city's box, so the sample's own numbers can be a range no
//      such street has: the first hundred above twice the highest found.
//   3. Tokyo, where an address is a numbered block of a district (its
//      chome, then the block, then the building: "9-14-3 Kitazawa") and not
//      a number on a street: that the sample's chome is one none of its
//      districts has. Each district's own chome are counted in
//      OpenStreetMap (北沢一丁目 …), and the script stops if the sample's
//      chome is among them.
//
// Tokyo's streets are asked for by their Japanese names (as OpenStreetMap
// has them) and written with their romanised ones, as the app's English
// shows them. A street with no straight piece of at least MIN_METRES in
// its box is left out, and the script says so.
// Map data © OpenStreetMap contributors, under the Open Database Licence
// (https://www.openstreetmap.org/copyright).
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ENDPOINT = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
export const TOLERANCE = 2; // metres
export const MIN_METRES = 120;
// Tokyo's sample chome: none of its four districts has one this high.
export const TOKYO_CHOME = 9;

// [south, west, north, east] everywhere, as in lib/samplecast.js. A street
// is [romanised, as OpenStreetMap names it] or one name for both.
export const PLANS = {
  tokyo: {
    // The 23 wards.
    cityBox: [35.5200, 139.5600, 35.8200, 139.9200],
    areas: [
      { name: 'Kitazawa', ward: 'Setagaya', ja: '北沢', box: [35.6580, 139.6600, 35.6690, 139.6720], color: '#2f6fed',
        streets: [['Chazawa-dori', '茶沢通り'], ['Kannana-dori', '環七通り'], ['Inokashira-dori', '井ノ頭通り']] },
      { name: 'Koenji-minami', ward: 'Suginami', ja: '高円寺南', box: [35.6960, 139.6420, 35.7060, 139.6560], color: '#1f9d6b',
        streets: [['Kannana-dori', '環七通り'], ['Ome-kaido', '青梅街道'], ['Koenji-dori', '高円寺通り']] },
      { name: 'Yanaka', ward: 'Taito', ja: '谷中', box: [35.7200, 139.7620, 35.7310, 139.7730], color: '#c7411f',
        streets: [['Shinobazu-dori', '不忍通り'], ['Kototoi-dori', '言問通り'], ['Sansakizaka', '三崎坂']] },
      { name: 'Ebisu', ward: 'Shibuya', ja: '恵比寿', box: [35.6410, 139.7080, 35.6510, 139.7200], color: '#8a4fd3',
        streets: [['Komazawa-dori', '駒沢通り'], ['Meiji-dori', '明治通り'], ['Ebisu-dori', '恵比寿通り']] },
    ],
  },
  mumbai: {
    // Greater Mumbai.
    cityBox: [18.8900, 72.7700, 19.2700, 72.9900],
    areas: [
      { name: 'Bandra West', box: [19.0500, 72.8200, 19.0680, 72.8400], color: '#2f6fed',
        streets: ['Hill Road', 'Linking Road', 'Carter Road', 'Turner Road', 'Waterfield Road'] },
      { name: 'Dadar West', box: [19.0120, 72.8320, 19.0260, 72.8460], color: '#1f9d6b',
        streets: ['Ranade Road', 'Gokhale Road', 'N C Kelkar Road', 'Senapati Bapat Marg', 'Keluskar Road'] },
      { name: 'Colaba', box: [18.9020, 72.8100, 18.9230, 72.8330], color: '#c7411f',
        streets: ['Shahid Bhagat Singh Road', 'Arthur Bunder Road', 'Nathalal Parekh Marg', 'Colaba Causeway'] },
      { name: 'Andheri West', box: [19.1150, 72.8250, 19.1400, 72.8480], color: '#8a4fd3',
        streets: ['Veera Desai Road', 'Jaiprakash Road', 'Swami Vivekananda Road', 'Juhu Lane', 'Lokhandwala Back Road'] },
    ],
  },
  'cape-town': {
    // The City of Cape Town's urban core.
    cityBox: [-34.3600, 18.3000, -33.4700, 18.9900],
    areas: [
      { name: 'Sea Point', box: [-33.9280, 18.3720, -33.9080, 18.3960], color: '#2f6fed',
        streets: ['Main Road', 'Regent Road', 'High Level Road', 'Kloof Road', 'Beach Road'] },
      { name: 'Gardens', box: [-33.9420, 18.4040, -33.9260, 18.4220], color: '#1f9d6b',
        streets: ['Kloof Street', 'Hof Street', 'Upper Orange Street', 'Breda Street', 'Belmont Avenue'] },
      { name: 'Observatory', box: [-33.9440, 18.4640, -33.9300, 18.4780], color: '#c7411f',
        streets: ['Lower Main Road', 'Station Road', 'Lytton Street', 'Trill Road', 'Wrensch Road'] },
      { name: 'Woodstock', box: [-33.9330, 18.4400, -33.9230, 18.4620], color: '#8a4fd3',
        streets: ['Victoria Road', 'Albert Road', 'Roodebloem Road', 'Mountain Road', 'Chapel Street'] },
    ],
  },
};

// ── Geometry (pure, tested in server/test/demo-places2.test.js) ──
const M_LAT = 110540;
const mLng = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);
// Metres from point p to the line a–b (as a piece: past its ends counts).
export const offLine = (p, a, b) => {
  const k = mLng(a[0]);
  const bx = (b[1] - a[1]) * k; const by = (b[0] - a[0]) * M_LAT;
  const px = (p[1] - a[1]) * k; const py = (p[0] - a[0]) * M_LAT;
  const len = bx * bx + by * by;
  const t = len ? Math.max(0, Math.min(1, (px * bx + py * by) / len)) : 0;
  return Math.hypot(px - t * bx, py - t * by);
};
export const metres = (a, b) => Math.hypot((b[1] - a[1]) * mLng(a[0]), (b[0] - a[0]) * M_LAT);
export const inBox = ([lat, lng], [s, w, n, e]) => lat >= s && lat <= n && lng >= w && lng <= e;

// Ways (each { nodes: [id], geometry: [[lat, lng]] }) joined end to end
// where they share an end node, into chains of points.
export const chains = (ways) => {
  let list = ways.map((w) => ({ ids: [...w.nodes], pts: w.geometry.map((g) => [g[0], g[1]]) }));
  let joined = true;
  while (joined) {
    joined = false;
    outer: for (let i = 0; i < list.length; i++) {
      for (let j = 0; j < list.length; j++) {
        if (i === j) continue;
        const a = list[i]; const b = list[j];
        const aEnd = a.ids.at(-1); const bEnd = b.ids.at(-1);
        let next = null;
        if (aEnd === b.ids[0]) next = { ids: [...a.ids, ...b.ids.slice(1)], pts: [...a.pts, ...b.pts.slice(1)] };
        else if (aEnd === bEnd) next = { ids: [...a.ids, ...b.ids.slice(0, -1).reverse()], pts: [...a.pts, ...b.pts.slice(0, -1).reverse()] };
        else if (a.ids[0] === b.ids[0]) next = { ids: [...[...a.ids].reverse(), ...b.ids.slice(1)], pts: [...[...a.pts].reverse(), ...b.pts.slice(1)] };
        if (next && a.ids[0] !== aEnd) { // never close a loop
          list = list.filter((_, k) => k !== i && k !== j);
          list.push(next);
          joined = true;
          break outer;
        }
      }
    }
  }
  return list.map((c) => c.pts);
};

// The longest straight run of consecutive points inside the box: every
// point between its two ends within `tol` metres of the line joining them.
export const straightest = (pts, box, tol = TOLERANCE) => {
  let best = null;
  const runs = [];
  let cur = [];
  for (const p of pts) {
    if (inBox(p, box)) cur.push(p);
    else { if (cur.length > 1) runs.push(cur); cur = []; }
  }
  if (cur.length > 1) runs.push(cur);
  for (const run of runs) {
    for (let i = 0; i < run.length - 1; i++) {
      for (let j = run.length - 1; j > i; j--) {
        const len = metres(run[i], run[j]);
        if (best && len <= best.metres) break;
        let ok = true;
        for (let k = i + 1; k < j && ok; k++) ok = offLine(run[k], run[i], run[j]) <= tol;
        if (ok) { best = { segment: [run[i], run[j]], metres: len }; break; }
      }
    }
  }
  return best;
};

// Every number in a house number ("12-14", "12A", "Shop 4, 12" → 12, 14 …).
export const houseNumbers = (raw) => (String(raw || '').match(/\d+/g) || []).map(Number);

// Which way the street's numbers rise along the piece: +1, -1, or 0 (no
// numbered address near it). points: [{ lat, lng, n }].
export const direction = (segment, points) => {
  const [a, b] = segment;
  const k = mLng(a[0]);
  const bx = (b[1] - a[1]) * k; const by = (b[0] - a[0]) * M_LAT;
  const len = Math.hypot(bx, by);
  const near = points.map((p) => {
    const px = (p.lng - a[1]) * k; const py = (p.lat - a[0]) * M_LAT;
    const t = (px * bx + py * by) / (len * len);
    const off = Math.abs(px * by - py * bx) / len;
    return { t, n: p.n, off };
  }).filter((p) => p.t >= 0 && p.t <= 1 && p.off <= 60);
  if (near.length < 2) return 0;
  const mt = near.reduce((s, p) => s + p.t, 0) / near.length;
  const mn = near.reduce((s, p) => s + p.n, 0) / near.length;
  const cov = near.reduce((s, p) => s + (p.t - mt) * (p.n - mn), 0);
  return Math.sign(cov);
};

// The sample's house numbers: the first hundred from 900 or 9900 (or
// higher) whose first number is above twice the highest real one.
export const houseRange = (highest) => {
  let first = 900;
  while (first <= 2 * highest) first = first < 9900 ? 9900 : first + 10000;
  return [first, first + 99];
};

// A district's chome as OpenStreetMap names them: 北沢一丁目 or 北沢1丁目 → 1.
const KANJI = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
export const chomeOf = (name, district) => {
  const m = new RegExp(`^${district}([一二三四五六七八九十]+|\\d+)丁目$`).exec(String(name || ''));
  if (!m) return null;
  if (/^\d+$/.test(m[1])) return Number(m[1]);
  const k = m[1];
  if (k.length === 1) return KANJI[k];
  if (k[0] === '十') return 10 + (KANJI[k[1]] || 0);
  return KANJI[k[0]] * 10 + (KANJI[k[2]] || 0);
};

// ── Asking Overpass ──
const round = (x) => Number(x.toFixed(6));
const q = (s) => JSON.stringify(s);
const each = (names, clause) => `(${names.map(clause).join('')});`;
const both = (s) => (Array.isArray(s) ? { shown: s[0], osm: s[1] } : { shown: s, osm: s });

const ask = async (query) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', 'user-agent': 'base-demo-streets/1 (by hand, once)' },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(180_000),
      });
      if (res.ok) return await res.json();
      throw new Error(`Overpass ${res.status}`);
    } catch (err) {
      // Overpass is often at capacity: wait longer each time.
      const wait = Math.min(300, 15 * 2 ** (attempt - 1));
      if (attempt >= 30) throw err;
      process.stderr.write(`  ${err.message}; again in ${wait} s\n`);
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
  }
};

const fetchPlace = async (key) => {
  const plan = PLANS[key];
  const out = { areas: [], checkedOn: new Date().toISOString().slice(0, 10) };
  const [cs, cw, cn, ce] = plan.cityBox;
  if (key === 'tokyo') {
    // 3. Each district's chome, counted.
    out.chome = TOKYO_CHOME;
    out.districtChome = {};
    const got = await ask(`[out:json][timeout:170];${each(plan.areas, (a) => `nwr["name"~${q(`^${a.ja}`)}]["name"~"丁目$"](${cs},${cw},${cn},${ce});`)}out tags;`);
    for (const a of plan.areas) {
      const have = got.elements.map((el) => chomeOf(el.tags?.name, a.ja)).filter(Number.isInteger);
      out.districtChome[a.name] = Math.max(0, ...have);
      if (have.includes(TOKYO_CHOME)) throw new Error(`${a.name} has a chome ${TOKYO_CHOME}: pick another`);
      if (!have.length) throw new Error(`${a.name}: no chome found in OpenStreetMap; nothing to check against`);
    }
  } else {
    // 2. Every house number on these streets anywhere in the city's box.
    const names = [...new Set(plan.areas.flatMap((a) => a.streets))];
    const addr = await ask(`[out:json][timeout:170];${each(names, (n) => `nwr["addr:street"=${q(n)}]["addr:housenumber"](${cs},${cw},${cn},${ce});`)}out tags;`);
    out.highest = Object.fromEntries(names.map((s) => [s, 0]));
    for (const el of addr.elements) {
      const s = el.tags['addr:street'];
      if (s in out.highest) out.highest[s] = Math.max(out.highest[s], ...houseNumbers(el.tags['addr:housenumber']), 0);
    }
    out.addresses = addr.elements.length;
  }
  for (const area of plan.areas) {
    const [s, w, n, e] = area.box;
    const list = area.streets.map(both);
    const got = await ask(`[out:json][timeout:120];${each(list, (x) => `way["highway"]["name"=${q(x.osm)}](${s},${w},${n},${e});`)}out body geom;`);
    const near = key === 'tokyo' ? { elements: [] }
      : await ask(`[out:json][timeout:120];${each(list, (x) => `nwr["addr:street"=${q(x.osm)}]["addr:housenumber"](${s - 0.003},${w - 0.004},${n + 0.003},${e + 0.004});`)}out center tags;`);
    const streets = [];
    const segments = {};
    for (const { shown, osm } of list) {
      const ways = got.elements.filter((el) => el.type === 'way' && el.tags?.name === osm)
        .map((el) => ({ nodes: el.nodes, geometry: el.geometry.map((g) => [g.lat, g.lon]) }));
      let best = null;
      for (const c of chains(ways)) {
        const b = straightest(c, area.box);
        if (b && (!best || b.metres > best.metres)) best = b;
      }
      if (!best || best.metres < MIN_METRES) { process.stderr.write(`  ${key}: ${shown} has no straight piece of ${MIN_METRES} m in ${area.name}; left out\n`); continue; }
      const points = near.elements.filter((el) => el.tags['addr:street'] === osm).map((el) => ({
        lat: el.lat ?? el.center?.lat, lng: el.lon ?? el.center?.lon, n: houseNumbers(el.tags['addr:housenumber'])[0],
      })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.n));
      let seg = best.segment.map(([la, ln]) => [round(la), round(ln)]);
      if (direction(seg, points) < 0) seg = [seg[1], seg[0]];
      streets.push(shown);
      segments[shown] = seg;
      process.stderr.write(`  ${key}: ${shown} ${Math.round(best.metres)} m\n`);
    }
    out.areas.push({ name: area.name, ...(area.ward ? { ward: area.ward } : {}), box: area.box, color: area.color, streets, segments });
  }
  if (out.highest) out.house = houseRange(Math.max(0, ...Object.values(out.highest)));
  return out;
};

const write = (key, data) => {
  const dir = fileURLToPath(new URL('../server/demo/places/data/', import.meta.url));
  mkdirSync(dir, { recursive: true });
  const what = data.highest
    ? `highest: the highest house number found on each street anywhere in the city (${data.addresses} addresses); house: the sample's own numbers, a range none of these streets has.`
    : `districtChome: the highest chome OpenStreetMap has for each district; chome: the sample's own, which none of them has.`;
  const body = `// Made by scripts/demo-streets.mjs on ${data.checkedOn}; edit there, not here.
// Map data © OpenStreetMap contributors, under the Open Database Licence
// (https://www.openstreetmap.org/copyright). Street names and centrelines
// only: no address and nobody's record.
// ${what}
export default ${JSON.stringify(data, null, 1)};
`;
  writeFileSync(`${dir}${key}.js`, body);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const keys = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PLANS);
  for (const key of keys) {
    if (!PLANS[key]) { console.error(`no plan for ${key}`); process.exitCode = 1; continue; }
    process.stderr.write(`${key}…\n`);
    write(key, await fetchPlace(key));
  }
}

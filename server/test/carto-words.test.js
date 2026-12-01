// "CARTO needs a key" is written in two places: the Services row on the
// server (ext/connections) and the Map's check on the phone (web
// mapView.js). Each is worded for where it is read, but they name the same
// settings, by their current names, the way the server reads them: the
// CARTO key (BASE_TILE_CARTO_KEY) and the Clean look's off switch
// (BASE_TILE_CLEAN=off). A rename of either setting on one side only fails
// here.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client } from './helpers.js';
import { NOTICE_CARTO, checkLines } from '../../web/src/pages/mapView.js';
import { OLD_SETTINGS } from '../../shared/old-names.js';

const KEYS = ['GOOGLE_MAPS_TILES', 'GOOGLE_MAPS_SERVER_KEY', 'BASE_TILE_CARTO_KEY', 'BASE_TILE_CLEAN', 'BASE_TILE_URL', 'BASE_TILE_PROVIDER', 'BASE_TILE_KEY']
  .flatMap((k) => [k, OLD_SETTINGS[k]].filter(Boolean));
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const tag = Math.random().toString(36).slice(2, 8);
let mgr;

before(async () => {
  for (const k of KEYS) delete process.env[k];
  await freshDb();
  mgr = new Client();
  const s = await mgr.signup({ email: `carto-words+${tag}@example.org` });
  assert.equal(s.status, 201, JSON.stringify(s.json));
});
after(() => {
  for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

// The Services row for the map's background, as a manager reads it.
const serverWords = async () => {
  const r = await mgr.get('/api/connections');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.services.find((s) => s.key === 'tiles').detail;
};
// The Map's check, for an operator's keyless CARTO address (the server's
// map check says so with ignored: ['carto-key']), and for a phone CARTO
// answers with its notice.
const CHECK = {
  people: { total: 12, onMap: 12, waiting: 0, noAddress: 0 },
  area: { box: [49.0, -122.9, 49.2, -122.7], inside: 12, outside: 0 },
  turfs: 1,
  placing: { state: 'done', located: 12, copied: 0, missed: 0, errors: 0, lastError: null, retryAt: null, remaining: 0, unmatched: 0, jobs: true, off: false },
  tiles: { source: 'CARTO', custom: true, ignored: ['carto-key'], clean: false },
  build: 'index-b.js',
  commit: 'c0ffee1',
};
const PAGE = { build: 'index-b.js', look: 'Clean', tilesFrom: 'basemaps.cartocdn.com', tiles: { loaded: 4, failed: 0, down: true, why: 'notice' }, size: { x: 800, y: 600 }, zoom: 12 };
const SERVICES = { state: 'ok', data: { tiles: { provider: 'CARTO', viaServer: false, probe: null, last: null }, lookup: { provider: 'BC Address Geocoder', fallback: null, probe: { ok: true } }, suggest: { provider: 'BC Address Geocoder', probe: { ok: true }, paused: null } } };
const phoneWords = () => {
  const lines = Object.fromEntries(checkLines(CHECK, PAGE, { services: SERVICES }).map((l) => [l.key, l]));
  return { service: lines.tilesvc?.note || '', notice: NOTICE_CARTO };
};
const settingsIn = (text) => [...String(text).matchAll(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g)].map((m) => m[0]);

test('both sides say CARTO needs a key, and name it BASE_TILE_CARTO_KEY — a setting the server reads by that name', async () => {
  process.env.BASE_TILE_URL = 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';
  try {
    const server = await serverWords();
    const phone = phoneWords();
    for (const [where, text] of [['the Services row', server], ['the Map check’s service line', phone.service], ['the Map check’s notice', phone.notice]]) {
      assert.match(text, /CARTO(’s free map)? needs a key now/, `${where}: ${text}`);
      assert.match(text, /\(BASE_TILE_CARTO_KEY\)/, `${where} names the key’s setting: ${text}`);
      for (const name of settingsIn(text)) {
        assert.ok(Object.hasOwn(OLD_SETTINGS, name), `${where} names ${name}, a setting base.win reads by that name`);
      }
    }
    // The key the words name is the key that ends it: set, the row is ready.
    process.env.BASE_TILE_CARTO_KEY = 'carto-test-key';
    assert.doesNotMatch(await serverWords(), /needs a key/);
  } finally {
    delete process.env.BASE_TILE_URL; delete process.env.BASE_TILE_CARTO_KEY;
  }
});

test('the way out the phone offers, BASE_TILE_CLEAN=off, is the one the server reads and names the same way', async () => {
  assert.match(NOTICE_CARTO, /turn the Clean look off \(BASE_TILE_CLEAN=off\)/);
  // Free map, no key: the server says Clean is off for want of the key it names.
  assert.match(await serverWords(), /Clean is off: CARTO’s free map needs a key \(BASE_TILE_CARTO_KEY\)/);
  process.env.BASE_TILE_CARTO_KEY = 'carto-test-key';
  process.env.BASE_TILE_CLEAN = 'off';
  try {
    // Set as the phone says: the server reads it, and says it with the same words.
    assert.match(await serverWords(), /Clean is off \(BASE_TILE_CLEAN=off\)/);
  } finally {
    delete process.env.BASE_TILE_CARTO_KEY; delete process.env.BASE_TILE_CLEAN;
  }
});

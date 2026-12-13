// The demo's map is Google's, the map production draws (lib/gtiles.js),
// with the demo's lock still on everything else (lib/demoguard.js):
//   · the map's two settings (GOOGLE_MAPS_SERVER_KEY, GOOGLE_MAPS_TILES=on)
//     are the only ones from the outside the demo takes, and only together;
//     every other key still stops the start;
//   · the lock lets through Google's Map Tiles API alone, only from the
//     map's own door (mapTilesFetch), and only what the map asks of it;
//     fetch itself still refuses every host, Google's tile host included;
//   · a day's tiles and sessions are limited, for everyone and for each
//     sample (lib/democaps.js); past them the tiles answer 503 and the map
//     shows the sample's own streets on paper;
//   · the key never reaches the browser, and /api/health says the map is
//     Google's and nothing more;
//   · address suggestions stay off: the demo never looks an address up.
// Off the demo nothing changes: the map's calls go to fetch as they did.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bothNames } from '../../shared/old-names.js';

const { Client } = await import('./helpers.js');
const { app } = await import('../index.js');
const { emptyServer, restore, bareSample } = await import('./demo-helpers.js');
const {
  DEMO_KEYS, DEMO_MAP_KEYS, MAP_TILES_HOST, mapSettings, mapCallOf, mapTilesFetch, demoOn, demoMapOn, lockDemo, demoState, egressRefused, _unlockDemoForTest,
} = await import('../lib/demoguard.js');
const { demoMapCaps, mapSpend, mapTileFor, mapToday, _resetCapsForTest } = await import('../lib/democaps.js');
const { standardLook, mapType, probeTiles, _resetForTest: resetTiles } = await import('../lib/gtiles.js');
const { placesFor } = await import('../lib/places.js');

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const KEY = 'AIza-made-up-for-the-test-0123456789';
const MAP = { GOOGLE_MAPS_SERVER_KEY: KEY, GOOGLE_MAPS_TILES: 'on' };
const SETTINGS = [...DEMO_KEYS, ...DEMO_MAP_KEYS].flatMap(bothNames).concat(['GOOGLE_MAPS_TILE_TYPE', 'GOOGLE_TILES_DAILY_MAX', 'ADDRESS_SUGGEST', 'GOOGLE_PLACES_LOGO',
  'DEMO_MAP_TILES_PER_DAY', 'DEMO_MAP_TILES_PER_SAMPLE_DAY', 'DEMO_MAP_SESSIONS_PER_DAY', 'NODE_ENV', 'RENDER']);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

let kept; let db; let reached;
const realFetch = globalThis.fetch;
// fetch as the server finds it: Google's Map Tiles API, stood in for, and
// a note of every call that reached it.
const standIn = async (input, init) => {
  const u = new URL(String(input?.url || input));
  reached.push({ host: u.hostname, path: u.pathname, body: init?.body ? String(init.body) : null });
  if (u.pathname === '/v1/createSession') {
    return new Response(JSON.stringify({ session: `sess-${reached.length}`, expiry: String(Math.floor(Date.now() / 1000) + 14 * 86400) }), { status: 200 });
  }
  if (u.pathname === '/tile/v1/viewport') return new Response(JSON.stringify({ copyright: 'Map data ©2026 Google' }), { status: 200 });
  return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
};
beforeEach(async () => {
  kept = Object.fromEntries(SETTINGS.map((k) => [k, process.env[k]]));
  for (const k of SETTINGS) delete process.env[k];
  reached = [];
  globalThis.fetch = standIn;
  resetTiles();
  db = await emptyServer();
});
afterEach(() => {
  restore();
  _resetCapsForTest();
  resetTiles();
  globalThis.fetch = realFetch;
  for (const k of SETTINGS) { if (kept[k] === undefined) delete process.env[k]; else process.env[k] = kept[k]; }
});
const lock = async (more = {}) => {
  Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: 'on' }, more);
  assert.equal(await lockDemo(db), null);
  assert.equal(demoOn(), true);
};
const sample = async () => {
  const c = new Client();
  assert.equal((await bareSample(c, db)).status, 201);
  return c;
};
const get = (path, cookie) => app.request(path, { headers: cookie ? { cookie } : {} });

// ── The settings ──

test('the map’s two settings are off the refused list; every other key, Google’s included, still is', () => {
  assert.deepEqual([...DEMO_MAP_KEYS], ['GOOGLE_MAPS_SERVER_KEY', 'GOOGLE_MAPS_TILES']);
  for (const k of DEMO_MAP_KEYS) assert.ok(!DEMO_KEYS.includes(k), `${k} is the map’s`);
  for (const k of ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_TOKEN_KEY', 'GOOGLE_TRANSLATE_KEY', 'GOOGLE_PICKER_KEY', 'BC_GEOCODER_KEY',
    'BASE_TILE_URL', 'BASE_TILE_KEY', 'BASE_TILE_CARTO_KEY']) {
    assert.ok(DEMO_KEYS.includes(k), `${k} is still refused`);
  }
  assert.equal(mapSettings({}), 'off');
  assert.equal(mapSettings(MAP), 'on');
  for (const yes of ['1', 'true', 'yes', ' ON ']) assert.equal(mapSettings({ ...MAP, GOOGLE_MAPS_TILES: yes }), 'on', yes);
  assert.match(mapSettings({ GOOGLE_MAPS_SERVER_KEY: KEY }), /without GOOGLE_MAPS_TILES=on/);
  assert.match(mapSettings({ GOOGLE_MAPS_TILES: 'on' }), /without GOOGLE_MAPS_SERVER_KEY/);
  assert.match(mapSettings({ ...MAP, GOOGLE_MAPS_TILES: 'off' }), /not on/);
});

test('with both, the demo starts with Google’s map; health says so, and never the key', async () => {
  await lock(MAP);
  assert.equal(demoMapOn(), true);
  const h = await (await app.request('/api/health')).json();
  assert.deepEqual(h.demo, { sandboxes: true, locked: true, keys: 0, refused: 0, map: 'google' });
  assert.ok(!JSON.stringify(h).includes(KEY), 'no key in health');
  assert.equal(standardLook(), 'hybrid', 'the demo opens on Hybrid');
});

test('with neither, the demo starts with the sample’s own map, as before', async () => {
  await lock();
  assert.equal(demoMapOn(), false);
  assert.equal(demoState().map, 'sample');
  assert.equal(standardLook(), mapType());
});

test('half set, the demo does not start: one line naming the setting, never the key', async () => {
  for (const half of [{ GOOGLE_MAPS_SERVER_KEY: KEY }, { GOOGLE_MAPS_TILES: 'on' }, { ...MAP, GOOGLE_MAPS_TILES: 'maybe' }]) {
    for (const k of DEMO_MAP_KEYS) delete process.env[k];
    Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: 'on' }, half);
    const said = await lockDemo(db);
    assert.match(said, /^base\.win: not starting — .*the map's settings are half set/, JSON.stringify(Object.keys(half)));
    assert.ok(!said.includes(KEY));
    assert.ok(!said.includes('\n'));
    assert.equal(demoOn(), false);
    assert.equal(demoMapOn(), false);
  }
});

test('the map’s key does not open any other refused setting: another key with it still stops the start', async () => {
  Object.assign(process.env, { BASE_ENV: 'demo', DEMO_SANDBOXES: 'on' }, MAP, { GOOGLE_TRANSLATE_KEY: 'made-up' });
  const said = await lockDemo(db);
  assert.match(said, /GOOGLE_TRANSLATE_KEY/);
  assert.ok(!said.includes('GOOGLE_MAPS_SERVER_KEY'), 'the map’s key is not what is wrong');
  assert.equal(demoOn(), false);
});

// ── The lock ──

test('mapCallOf: Google’s Map Tiles API, over https, its session, tile and credit calls; nothing else', () => {
  const t = `https://${MAP_TILES_HOST}`;
  assert.equal(mapCallOf(`${t}/v1/createSession?key=k`, { method: 'POST' }), 'session');
  assert.equal(mapCallOf(`${t}/v1/2dtiles/12/654/1404?session=s&key=k`), 'tile');
  assert.equal(mapCallOf(new URL(`${t}/tile/v1/viewport?zoom=3`)), 'credit');
  for (const [url, init] of [
    [`${t}/v1/createSession`, { method: 'GET' }],
    [`${t}/v1/2dtiles/12/654/1404`, { method: 'POST' }],
    [`http://${MAP_TILES_HOST}/v1/2dtiles/1/1/1`],
    [`https://${MAP_TILES_HOST}:8443/v1/2dtiles/1/1/1`],
    [`https://user@${MAP_TILES_HOST}/v1/2dtiles/1/1/1`],
    [`${t}/v1/3dtiles/root.json`],
    [`${t}/v1/streetview/metadata`],
    [`${t}/v1/2dtiles/1/1/1/extra`],
    ['https://maps.googleapis.com/maps/api/geocode/json'],
    ['https://places.googleapis.com/v1/places:autocomplete', { method: 'POST' }],
    ['https://translation.googleapis.com/language/translate/v2'],
    [`https://${MAP_TILES_HOST}.example.org/v1/2dtiles/1/1/1`],
    ['not an address'],
  ]) assert.equal(mapCallOf(url, init), null, url);
});

test('on the demo with the map, fetch itself still refuses every host, Google’s tile host too; the map’s door lets its own calls through', async () => {
  await lock(MAP);
  for (const url of [`https://${MAP_TILES_HOST}/v1/2dtiles/1/1/1`, 'https://maps.googleapis.com/maps/api/geocode/json', 'https://places.googleapis.com/v1/places:autocomplete']) {
    await assert.rejects(fetch(url), /demo: outside call refused/, url);
  }
  assert.deepEqual(reached, [], 'fetch itself reached nothing');
  assert.equal((await mapTilesFetch(`https://${MAP_TILES_HOST}/v1/createSession?key=k`, { method: 'POST', body: '{}' })).status, 200);
  assert.equal((await mapTilesFetch(`https://${MAP_TILES_HOST}/v1/2dtiles/1/1/1?session=s&key=k`)).status, 200);
  assert.equal((await mapTilesFetch(`https://${MAP_TILES_HOST}/tile/v1/viewport?session=s&key=k`)).status, 200);
  assert.deepEqual(reached.map((r) => r.path), ['/v1/createSession', '/v1/2dtiles/1/1/1', '/tile/v1/viewport']);
  // Anything else through the map's door is refused and counted, like any call.
  for (const url of ['https://maps.googleapis.com/maps/api/geocode/json', 'https://places.googleapis.com/v1/places:autocomplete', `https://${MAP_TILES_HOST}/v1/3dtiles/root.json`]) {
    await assert.rejects(mapTilesFetch(url, { method: 'POST' }), /demo: outside call refused/, url);
  }
  assert.equal(reached.length, 3);
  const counts = egressRefused();
  assert.equal(counts['maps.googleapis.com'], 2);
  assert.equal(counts['places.googleapis.com'], 2);
  assert.equal(counts[MAP_TILES_HOST], 2, 'fetch to the tile host, and a call that is not the map’s');
});

test('on the demo without the map, the map’s door is shut like every other', async () => {
  await lock();
  await assert.rejects(mapTilesFetch(`https://${MAP_TILES_HOST}/v1/2dtiles/1/1/1`), /demo: outside call refused/);
  assert.deepEqual(reached, []);
});

test('off the demo the map’s door is fetch itself, whatever the address (a client’s map as before)', async () => {
  for (const env of [{ BASE_ENV: 'production', ...MAP }, { BASE_ENV: 'staging', ...MAP }, { BASE_ENV: 'production', DEMO_SANDBOXES: 'on', ...MAP }, { BASE_ENV: 'demo', ...MAP }]) {
    _unlockDemoForTest();
    for (const k of [...SETTINGS, 'BASE_ENV', 'DEMO_SANDBOXES']) delete process.env[k];
    Object.assign(process.env, env);
    assert.equal(await lockDemo(db), null);
    assert.equal(demoMapOn(), false);
    assert.equal(globalThis.fetch, standIn);
    assert.equal((await mapTilesFetch('https://stand-in.example.org/v1/2dtiles/1/1/1')).status, 200, JSON.stringify(env));
    assert.equal(standardLook(), mapType());
  }
  assert.equal(reached.length, 4);
  assert.deepEqual(egressRefused(), {});
});

// ── The limits ──

test('the map’s limits: defaults, each a setting', () => {
  assert.deepEqual(demoMapCaps({}), { tilesPerDay: 10_000, tilesPerSampleDay: 1_500, sessionsPerDay: 20 });
  assert.deepEqual(demoMapCaps({ DEMO_MAP_TILES_PER_DAY: '50', DEMO_MAP_TILES_PER_SAMPLE_DAY: '5', DEMO_MAP_SESSIONS_PER_DAY: '2' }), { tilesPerDay: 50, tilesPerSampleDay: 5, sessionsPerDay: 2 });
  for (const bad of ['0', '-1', 'lots', '1.5']) assert.equal(demoMapCaps({ DEMO_MAP_TILES_PER_DAY: bad }).tilesPerDay, 10_000, bad);
  const env = { DEMO_MAP_TILES_PER_DAY: '2', DEMO_MAP_SESSIONS_PER_DAY: '1', DEMO_MAP_TILES_PER_SAMPLE_DAY: '1' };
  assert.equal(mapSpend('session', env), true);
  assert.equal(mapSpend('session', env), false);
  assert.equal(mapSpend('tile', env), true);
  assert.equal(mapSpend('credit', env), true, 'a credit line counts as a tile');
  assert.equal(mapSpend('tile', env), false);
  assert.deepEqual(mapToday(), { tiles: 2, sessions: 1 });
  assert.equal(mapTileFor('a', env), true);
  assert.equal(mapTileFor('a', env), false);
  assert.equal(mapTileFor('b', env), true, 'another sample has its own share');
});

test('the next day the limits start again', async () => {
  const env = { DEMO_MAP_TILES_PER_DAY: '1' };
  assert.equal(mapSpend('tile', env), true);
  assert.equal(mapSpend('tile', env), false);
  process.env.BASE_CLOCK_SHIFT_MS = String(24 * 3_600_000);
  try {
    assert.equal(mapSpend('tile', env), true);
  } finally { delete process.env.BASE_CLOCK_SHIFT_MS; }
});

test('past the day’s sessions or tiles, the lock refuses the map’s call before Google is asked, counted as the map’s limit', async () => {
  await lock({ ...MAP, DEMO_MAP_SESSIONS_PER_DAY: '1', DEMO_MAP_TILES_PER_DAY: '1' });
  const s = `https://${MAP_TILES_HOST}/v1/createSession?key=k`;
  const t = `https://${MAP_TILES_HOST}/v1/2dtiles/1/1/1?session=s&key=k`;
  assert.equal((await mapTilesFetch(s, { method: 'POST' })).status, 200);
  await assert.rejects(mapTilesFetch(s, { method: 'POST' }), /demo: outside call refused/);
  assert.equal((await mapTilesFetch(t)).status, 200);
  await assert.rejects(mapTilesFetch(t), /demo: outside call refused/);
  assert.equal(reached.length, 2);
  assert.equal(egressRefused()['map-limit'], 2);
});

// ── The map, as a visitor sees it ──

test('the visitor’s map: Google through base.win’s own /tiles, opening on Hybrid, no free map behind it, the key never sent', async () => {
  await lock(MAP);
  const c = await sample();
  const res = await get('/api/map/config', c.cookie);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(!text.includes(KEY), 'no key in the map’s settings');
  const cfg = JSON.parse(text);
  assert.equal(cfg.tiles.url, '/tiles/{z}/{x}/{y}.png');
  assert.equal(cfg.standardLabel, 'Hybrid');
  assert.deepEqual(cfg.views.map((v) => v.key).sort(), ['roadmap', 'satellite', 'terrain']);
  assert.ok(cfg.views.every((v) => v.url.startsWith('/tiles/')), 'every look from base.win’s own address');
  assert.ok(!cfg.views.some((v) => v.fallback), 'no free map from another site: the sample’s streets are under it instead');
  assert.deepEqual(cfg.google, { tiles: true, places: false, demo: true });

  const tile = await get('/tiles/12/654/1404.png', c.cookie);
  assert.equal(tile.status, 200);
  assert.equal(tile.headers.get('content-type'), 'image/png');
  assert.match(tile.headers.get('cache-control'), /private/);
  assert.deepEqual(reached.map((r) => r.path), ['/v1/createSession', '/v1/2dtiles/12/654/1404']);
  assert.deepEqual(JSON.parse(reached[0].body), { mapType: 'satellite', layerTypes: ['layerRoadmap'], overlay: false, language: 'en-CA', region: 'CA' }, 'Hybrid’s session');
  assert.ok(reached.every((r) => r.host === MAP_TILES_HOST));
  // The live credit line comes through the same door.
  const credit = await (await get('/api/map/credit?z=12&n=49.3&s=49.2&e=-123.0&w=-123.2', c.cookie)).json();
  assert.match(credit.text, /^Google Maps · Map data/);
  // The page the browser loads names no Google address and no key.
  for (const r of [await get('/', c.cookie), await get('/api/auth/me', c.cookie), await app.request('/api/health')]) {
    const body = await r.text();
    assert.ok(!body.includes(KEY), 'the key never leaves the server');
  }
});

test('/tiles answers only a sample’s sign-in, and not at all when the demo’s map is the sample’s own', async () => {
  await lock(MAP);
  assert.equal((await get('/tiles/1/0/0.png')).status, 404, 'no sign-in: not found');
  _unlockDemoForTest();
  for (const k of DEMO_MAP_KEYS) delete process.env[k];
  await lock();
  const c = await sample();
  assert.equal((await get('/tiles/1/0/0.png', c.cookie)).status, 404);
  assert.deepEqual(reached, []);
});

test('a sample past its share of the day’s tiles gets 503 until the next day, and Google is not asked; another sample still has its own', async () => {
  await lock({ ...MAP, DEMO_MAP_TILES_PER_SAMPLE_DAY: '2' });
  const a = await sample();
  const b = await sample();
  assert.equal((await get('/tiles/1/0/0.png', a.cookie)).status, 200);
  assert.equal((await get('/tiles/1/1/0.png', a.cookie)).status, 200);
  const asked = reached.length;
  const over = await get('/tiles/1/0/1.png', a.cookie);
  assert.equal(over.status, 503);
  assert.ok(Number(over.headers.get('retry-after')) > 0 && Number(over.headers.get('retry-after')) <= 86_400);
  assert.equal(reached.length, asked, 'nothing asked of Google');
  assert.equal((await get('/tiles/1/0/1.png', b.cookie)).status, 200);
});

test('past the day’s tiles for everyone, every sample gets 503 and Google is not asked', async () => {
  await lock({ ...MAP, DEMO_MAP_TILES_PER_DAY: '1' });
  const a = await sample();
  assert.equal((await get('/tiles/1/0/0.png', a.cookie)).status, 200);
  const asked = reached.length;
  const b = await sample();
  assert.equal((await get('/tiles/1/1/0.png', b.cookie)).status, 503);
  assert.equal(reached.length, asked);
});

test('the key is for the map alone: address suggestions and the live checks stay off on the demo', async () => {
  await lock({ ...MAP, ADDRESS_SUGGEST: 'google' });
  assert.equal(placesFor(null), 'off');
  const probe = await probeTiles();
  assert.equal(probe.ok, false);
  assert.equal(probe.code, 'demo');
  assert.deepEqual(reached, [], 'no check spends a session of its own');
});

test('only the map’s own file calls the map’s door', () => {
  const users = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.') || name === 'test' || name === 'dist') continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(m?js|jsx)$/.test(name) && /\bmapTilesFetch\b/.test(readFileSync(p, 'utf8').replace(/^\s*\/\/.*$/gm, ''))) users.push(p.slice(ROOT.length));
    }
  };
  for (const d of ['server', 'shared', 'web/src']) walk(join(ROOT, d));
  assert.deepEqual(users.sort(), ['server/lib/demoguard.js', 'server/lib/gtiles.js']);
});

// ── Every city, and the shared demo ──
// The owner's decision: the demo has Google's map, with the map's two
// settings and their daily limits, in every city the chooser lists. Google's
// tiles are asked by tile number alone, so the same door serves every place;
// this walks each built city's own streets (its map box) to be sure, and the
// demo with its one shared sample too.
const tileOf = (lat, lng, z) => {
  const n = 2 ** z;
  const r = (lat * Math.PI) / 180;
  return [Math.floor(((lng + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)];
};

test('the map’s limits are not refused settings either: the pair and its daily limits are all the demo needs', () => {
  for (const k of ['DEMO_MAP_TILES_PER_DAY', 'DEMO_MAP_TILES_PER_SAMPLE_DAY', 'DEMO_MAP_SESSIONS_PER_DAY', 'GOOGLE_TILES_DAILY_MAX', 'GOOGLE_MAPS_TILE_TYPE']) {
    assert.ok(!DEMO_KEYS.includes(k), k);
  }
  assert.equal(mapSettings({ ...MAP, DEMO_MAP_TILES_PER_DAY: '20000', DEMO_MAP_TILES_PER_SAMPLE_DAY: '600', DEMO_MAP_SESSIONS_PER_DAY: '50', GOOGLE_TILES_DAILY_MAX: '20000' }), 'on');
});

test('every city the chooser lists: a private sample there draws Google’s tiles over its own streets, through base.win’s /tiles', async () => {
  const { PLACES, placeOf } = await import('../demo/places/index.js');
  assert.equal(PLACES.length, 11, 'the eleven listed cities');
  const built = PLACES.filter((p) => p.ready);
  assert.ok(built.length >= 5);
  // The ones not built yet are listed, never openable: there is no sample there to draw.
  for (const p of PLACES.filter((x) => !x.ready)) assert.equal(placeOf(p.key), null, p.key);
  await lock({ ...MAP, DEMO_MAP_TILES_PER_SAMPLE_DAY: '100' });
  for (const p of built) {
    const place = placeOf(p.key);
    const c = new Client();
    const made = await bareSample(c, db);
    await db.query('update demo_sandboxes set place = $1 where workspace_id = $2', [p.key, made.workspaceId]);
    const cfg = await (await get('/api/map/config', c.cookie)).json();
    assert.deepEqual(cfg.google, { tiles: true, places: false, demo: true }, p.key);
    assert.equal(cfg.tiles.url, '/tiles/{z}/{x}/{y}.png', p.key);
    const [s, w, n, e] = place.map.box;
    const [x, y] = tileOf((s + n) / 2, (w + e) / 2, 16);
    const before = reached.length;
    const tile = await get(`/tiles/16/${x}/${y}.png`, c.cookie);
    assert.equal(tile.status, 200, `${p.key}: ${tile.status}`);
    assert.equal(tile.headers.get('content-type'), 'image/png', p.key);
    assert.ok(reached.slice(before).some((r) => r.host === MAP_TILES_HOST && r.path === `/v1/2dtiles/16/${x}/${y}`), `${p.key}: Google was asked for the city’s own tile`);
    // Every look, too.
    for (const look of ['roadmap', 'satellite', 'terrain']) assert.equal((await get(`/tiles/16/${x}/${y}.png?t=${look}`, c.cookie)).status, 200, `${p.key} ${look}`);
  }
  assert.ok(reached.every((r) => r.host === MAP_TILES_HOST), 'nothing but Google’s Map Tiles API');
});

test('the demo with its one shared sample (no private samples): the same pair draws Google’s map for the demo account', async () => {
  Object.assign(process.env, { BASE_ENV: 'demo' }, MAP);
  assert.equal(await lockDemo(db), null, 'nothing to lock without private samples');
  assert.equal(demoOn(), false);
  const c = new Client();
  assert.equal((await c.signup({ email: 'demo@example.org' })).status, 201);
  const cfg = await (await get('/api/map/config', c.cookie)).json();
  assert.equal(cfg.tiles.url, '/tiles/{z}/{x}/{y}.png');
  assert.equal(cfg.google.tiles, true);
  const [x, y] = tileOf(49.26, -123.12, 15);
  assert.equal((await get(`/tiles/15/${x}/${y}.png`, c.cookie)).status, 200);
  assert.ok(reached.some((r) => r.path === `/v1/2dtiles/15/${x}/${y}`));
  assert.equal((await get(`/tiles/15/${x}/${y}.png`)).status, 401, 'signed in only');
});

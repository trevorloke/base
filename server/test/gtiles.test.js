// Google Maps as the field map's tiles (lib/gtiles.js + ext/offline):
// /api/map/config points the map at /tiles/…, which base.win serves from
// Google with a session it keeps. Google is mocked.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client } from './helpers.js';
import { app } from '../index.js';
import { _resetForTest, probeTiles, tilesHealth } from '../lib/gtiles.js';

let mgr;
const realFetch = globalThis.fetch;
const env = { ...process.env };
const log = [];
let sessionN = 0;
let tileStatus = 200;
let viewportStatus = 200;
let sessionAnswer = null; // { status, body }: Google refuses the session
const tileAnswers = []; // { status, body }: the next tiles' answers, in turn
let tileCache = null; // Google's Cache-Control on a tile
let tileHang = false; // Google never answers a tile
let tileThrows = false; // the call fails outright (not a timeout)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

before(async () => {
  await freshDb();
  mgr = new Client();
  await mgr.signup({ workspaceName: 'Imagine Surrey', jurisdiction: 'bc-municipal' });
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    // No test reaches the network: an address not stood in for is an error.
    if (u.hostname !== 'tile.googleapis.com') throw new Error(`no stand-in for ${u.hostname}`);
    log.push({ path: u.pathname, key: u.searchParams.get('key'), session: u.searchParams.get('session'), body: init?.body });
    if (u.pathname === '/v1/createSession') {
      if (sessionAnswer) return new Response(JSON.stringify(sessionAnswer.body), { status: sessionAnswer.status });
      sessionN += 1;
      return new Response(JSON.stringify({ session: `sess-${sessionN}`, expiry: String(Math.floor(Date.now() / 1000) + 14 * 86400), tileWidth: 256, tileHeight: 256, imageFormat: 'png' }), { status: 200 });
    }
    if (u.pathname === '/tile/v1/viewport') {
      if (viewportStatus !== 200) return new Response('{"error":{"code":500}}', { status: viewportStatus });
      return new Response(JSON.stringify({ copyright: 'Map data ©2026 Google & <Partners>', maxZoomRects: [] }), { status: 200 });
    }
    const next = tileAnswers.shift();
    if (next) return new Response(typeof next.body === 'string' ? next.body : JSON.stringify(next.body), { status: next.status });
    if (tileStatus !== 200) return new Response('no', { status: tileStatus });
    if (tileHang) return new Promise((_, reject) => { init?.signal?.addEventListener('abort', () => reject(init.signal.reason)); });
    if (tileThrows) throw new Error(`socket hang up ${u.search}`);
    return new Response(PNG, { status: 200, headers: { 'content-type': 'image/png', ...(tileCache ? { 'cache-control': tileCache } : {}) } });
  };
});
after(() => {
  globalThis.fetch = realFetch;
  for (const k of ['GOOGLE_MAPS_TILES', 'GOOGLE_MAPS_SERVER_KEY', 'GOOGLE_MAPS_TILE_TYPE', 'BASE_TILE_CLEAN', 'BASE_TILE_CARTO_KEY', 'GOOGLE_TILES_DAILY_MAX']) {
    if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k];
  }
});

const get = (path, cookie) => app.request(path, { headers: cookie ? { cookie } : {} });

test('no key: OpenStreetMap, quietly, and /tiles is not a thing; a key alone keeps the free map, GOOGLE_MAPS_TILES=on makes Google the map', async () => {
  delete process.env.GOOGLE_MAPS_TILES;
  delete process.env.GOOGLE_MAPS_SERVER_KEY;
  const cfg = await (await get('/api/map/config', mgr.cookie)).json();
  assert.match(cfg.tiles.url, /openstreetmap/);
  assert.deepEqual(cfg.setup.ignored, [], 'nothing set up, nothing wrong');
  assert.deepEqual(cfg.google, { tiles: false, places: false });
  assert.equal((await get('/tiles/14/2611/5636.png', mgr.cookie)).status, 404);
  // Only the key: still the free map, quietly. A key set for address
  // lookup never turns Google's map on (phones keep the free map offline;
  // the owner chooses Google with GOOGLE_MAPS_TILES=on).
  process.env.GOOGLE_MAPS_SERVER_KEY = 'tiles-key';
  const keyOnly = await (await get('/api/map/config', mgr.cookie)).json();
  assert.match(keyOnly.tiles.url, /openstreetmap/);
  assert.deepEqual(keyOnly.setup.ignored, [], 'nothing wrong');
  assert.deepEqual(keyOnly.google, { tiles: false, places: false });
  assert.equal((await get('/tiles/14/2611/5636.png', mgr.cookie)).status, 404);
  // The key and =on: Google.
  process.env.GOOGLE_MAPS_TILES = 'on';
  const on = await (await get('/api/map/config', mgr.cookie)).json();
  assert.equal(on.tiles.url, '/tiles/{z}/{x}/{y}.png');
  assert.deepEqual(on.setup.ignored, []);
  assert.equal(on.standardLabel, 'Streets');
  assert.deepEqual(on.google, { tiles: true, places: false }, 'Google’s address rows stay off with only the map on');
  // =off and =0 with a key: the free map, and not said as a mistake.
  for (const off of ['off', '0']) {
    process.env.GOOGLE_MAPS_TILES = off;
    const c = await (await get('/api/map/config', mgr.cookie)).json();
    assert.match(c.tiles.url, /openstreetmap/, off);
    assert.deepEqual(c.setup.ignored, [], off);
  }
  // Turned on without a key: still OpenStreetMap, and the desk is told.
  process.env.GOOGLE_MAPS_TILES = '1';
  delete process.env.GOOGLE_MAPS_SERVER_KEY;
  const noKey = await (await get('/api/map/config', mgr.cookie)).json();
  assert.match(noKey.tiles.url, /openstreetmap/);
  assert.deepEqual(noKey.setup.ignored, ['google']);
});

test('on: the map draws /tiles from base.win, credited to Google, up to zoom 22', async () => {
  process.env.GOOGLE_MAPS_TILES = '1';
  process.env.GOOGLE_MAPS_SERVER_KEY = 'tiles-key';
  _resetForTest();
  const cfg = await (await get('/api/map/config', mgr.cookie)).json();
  assert.equal(cfg.tiles.url, '/tiles/{z}/{x}/{y}.png');
  assert.match(cfg.tiles.attribution, /Google/);
  assert.equal(cfg.tiles.maxZoom, 22);
  assert.equal(cfg.setup.source, 'Google Maps');
});

test('a tile: signed in only; one Google session shared and reused; bytes, type and Google’s own cache life, made private', async () => {
  log.length = 0;
  assert.equal((await get('/tiles/14/2611/5636.png')).status, 401, 'no cookie');
  tileCache = 'public, max-age=3600';
  const r = await get('/tiles/14/2611/5636.png', mgr.cookie);
  tileCache = null;
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal(r.headers.get('cache-control'), 'private, max-age=3600', 'never longer than Google gave, never public');
  assert.equal(Buffer.from(await r.arrayBuffer()).compare(PNG), 0);
  const r2 = await get('/tiles/14/2612/5636.png', mgr.cookie);
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('cache-control'), 'private, no-cache', 'none from Google: none kept');
  assert.equal(log.filter((l) => l.path === '/v1/createSession').length, 1, 'one session for both tiles');
  assert.equal(JSON.parse(log[0].body).mapType, 'roadmap');
  assert.ok(log.every((l) => l.key === 'tiles-key'));
  const tiles = log.filter((l) => l.path.startsWith('/v1/2dtiles/'));
  assert.deepEqual(tiles.map((l) => l.path), ['/v1/2dtiles/14/2611/5636', '/v1/2dtiles/14/2612/5636']);
  assert.ok(tiles.every((l) => l.session === 'sess-1'));
});

test('bad coordinates are refused; a rejected session is renewed once; Google down is a 502', async () => {
  for (const p of ['/tiles/23/0/0.png', '/tiles/3/9/0.png', '/tiles/a/0/0.png', '/tiles/-1/0/0.png']) {
    assert.equal((await get(p, mgr.cookie)).status, 400, p);
  }
  log.length = 0;
  tileStatus = 403; // Google no longer takes the session
  const r = await get('/tiles/10/160/350.png', mgr.cookie);
  assert.equal(r.status, 502);
  assert.equal(log.filter((l) => l.path === '/v1/createSession').length, 1, 'a new session was tried');
  assert.equal(log.filter((l) => l.path.startsWith('/v1/2dtiles/')).length, 2, 'then the tile once more');
  tileStatus = 200;
  assert.equal((await get('/tiles/10/160/350.png', mgr.cookie)).status, 200, 'the new session works');
});

test('other looks: Satellite, Hybrid, Terrain, Light and Dark offered with Google on, Traffic as a switch over them; each its own session; an unknown look is the standard one', async () => {
  process.env.GOOGLE_MAPS_TILES = '1';
  process.env.GOOGLE_MAPS_SERVER_KEY = 'tiles-key';
  tileStatus = 200;
  _resetForTest();
  log.length = 0;
  const cfg = await (await get('/api/map/config', mgr.cookie)).json();
  assert.deepEqual(cfg.views.map((v) => [v.key, v.label, v.url, Boolean(v.fallback)]), [
    ['satellite', 'Satellite', '/tiles/{z}/{x}/{y}.png?t=satellite', false],
    ['hybrid', 'Hybrid', '/tiles/{z}/{x}/{y}.png?t=hybrid', false],
    ['terrain', 'Terrain', '/tiles/{z}/{x}/{y}.png?t=terrain', false],
    ['light', 'Light', '/tiles/{z}/{x}/{y}.png?t=light', false],
    // Google's own dark road map: never the key 'dark' (the phone's filter,
    // which is not drawn over Google's tiles).
    ['night', 'Dark', '/tiles/{z}/{x}/{y}.png?t=night', false],
    // The free map the map goes to by itself while Google isn't answering:
    // never 'clean' (many phones have that saved as their pick). With no
    // CARTO key, OpenStreetMap's.
    ['free', 'Free map', 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', true],
  ]);
  assert.ok(!cfg.views.some((v) => v.key === 'clean'));
  assert.deepEqual(cfg.overlays.map((v) => [v.key, v.label, v.url]), [['traffic', 'Traffic', '/tiles/{z}/{x}/{y}.png?t=traffic']]);
  // With the campaign's CARTO key: CARTO's, keyed.
  process.env.BASE_TILE_CARTO_KEY = 'carto-test';
  assert.equal((await (await get('/api/map/config', mgr.cookie)).json()).views.find((v) => v.fallback).url,
    'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=carto-test');
  // BASE_TILE_CLEAN=off: no CARTO, but the free map is still there.
  process.env.BASE_TILE_CLEAN = 'off';
  assert.equal((await (await get('/api/map/config', mgr.cookie)).json()).views.find((v) => v.fallback).url, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', 'BASE_TILE_CLEAN=off: OpenStreetMap behind Google');
  delete process.env.BASE_TILE_CLEAN;
  assert.equal((await get('/tiles/14/2611/5636.png?t=satellite', mgr.cookie)).status, 200);
  assert.equal((await get('/tiles/14/2611/5636.png?t=satellite', mgr.cookie)).status, 200);
  assert.equal((await get('/tiles/14/2611/5636.png?t=bogus', mgr.cookie)).status, 200);
  const made = log.filter((l) => l.path === '/v1/createSession').map((l) => JSON.parse(l.body).mapType);
  assert.deepEqual(made, ['satellite', 'roadmap'], 'one satellite session reused; bogus → the standard look');
  // Google's further looks: what each session asks Google for.
  log.length = 0;
  for (const t of ['hybrid', 'terrain', 'light', 'night', 'traffic', 'hybrid']) assert.equal((await get(`/tiles/14/2611/5636.png?t=${t}`, mgr.cookie)).status, 200, t);
  const asked = log.filter((l) => l.path === '/v1/createSession').map((l) => JSON.parse(l.body));
  assert.deepEqual(asked.map((b) => [b.mapType, b.layerTypes || null, b.overlay ?? null, Array.isArray(b.styles)]), [
    ['satellite', ['layerRoadmap'], false, false],   // Hybrid: streets on the imagery, one tile
    ['terrain', ['layerRoadmap'], null, false],
    ['roadmap', null, null, true],                    // Light: Google's own styling
    ['roadmap', null, null, true],                    // Dark
    ['roadmap', ['layerTraffic'], true, false],       // Traffic: see-through, no base map
  ], 'one session per look, reused');
  assert.ok(asked.every((b) => b.language === 'en-CA' && b.region === 'CA'), 'every look is the Canadian map');
  assert.notDeepEqual(asked[2].styles, asked[3].styles);
  assert.equal((await (await get('/api/map/credit?z=14&n=49.2&s=49.1&e=-122.7&w=-122.9&t=hybrid', mgr.cookie)).json()).text.startsWith('Google Maps · '), true);
  process.env.GOOGLE_MAPS_TILES = 'off';
  const off = await (await get('/api/map/config', mgr.cookie)).json();
  assert.deepEqual(off.views.map((v) => [v.key, v.label]), [['clean', 'Clean']], 'OpenStreetMap, with a CARTO key: Clean, a quiet map of the same streets (Muted and Dark are the phone’s own)');
  assert.match(off.views[0].url, /^https:\/\/\{s\}\.basemaps\.cartocdn\.com\/light_all\/.*\?key=carto-test$/);
  assert.match(off.views[0].attribution, /OpenStreetMap/);
  process.env.BASE_TILE_CLEAN = 'off';
  assert.equal((await (await get('/api/map/config', mgr.cookie)).json()).views, undefined, 'BASE_TILE_CLEAN=off leaves it out');
  delete process.env.BASE_TILE_CLEAN;
  delete process.env.BASE_TILE_CARTO_KEY;
  assert.equal((await (await get('/api/map/config', mgr.cookie)).json()).views, undefined, 'no CARTO key: no Clean');
});

// ── Why a good key failed, and no hammering after a refusal ──
// Google's real answer to a key it doesn't know (captured live).
const KEY_INVALID = { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT',
  details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID', domain: 'googleapis.com', metadata: { service: 'tile.googleapis.com' } }] } };
const sessions = () => log.filter((l) => l.path === '/v1/createSession').length;
const google = (key = 'tiles-key') => {
  process.env.GOOGLE_MAPS_TILES = '1';
  process.env.GOOGLE_MAPS_SERVER_KEY = key;
  delete process.env.GOOGLE_MAPS_TILE_TYPE;
  sessionAnswer = null;
  tileAnswers.length = 0;
  tileStatus = 200;
  tileHang = false;
  tileThrows = false;
  tileCache = null;
  _resetForTest();
  log.length = 0;
};

test('one reading of the settings: a key or a 1 pasted with a newline works, on the map and in Services alike', async () => {
  google(' tiles-key\n');
  process.env.GOOGLE_MAPS_TILES = '1\n';
  const cfg = await (await get('/api/map/config', mgr.cookie)).json();
  assert.equal(cfg.tiles.url, '/tiles/{z}/{x}/{y}.png');
  assert.equal((await get('/tiles/14/2611/5636.png', mgr.cookie)).status, 200);
  assert.ok(log.every((l) => l.key === 'tiles-key'), 'the key is sent trimmed');
  const services = await (await get('/api/connections', mgr.cookie)).json();
  const tiles = services.services.find((x) => x.key === 'tiles');
  assert.deepEqual([tiles.name, tiles.state], ['Map background (Google Map Tiles)', 'ready']);
  for (const on of ['true', 'Yes', ' on ']) {
    process.env.GOOGLE_MAPS_TILES = on;
    assert.equal((await (await get('/api/map/config', mgr.cookie)).json()).tiles.url, '/tiles/{z}/{x}/{y}.png', on);
  }
  // Unset with a key: the free map, the same everywhere.
  process.env.GOOGLE_MAPS_TILES = '';
  assert.match((await (await get('/api/map/config', mgr.cookie)).json()).tiles.url, /openstreetmap/, 'unset');
  // A deliberate off is quietly off; a value that isn't a yes or a no is said.
  for (const off of ['0', 'off', 'false']) {
    process.env.GOOGLE_MAPS_TILES = off;
    const c = await (await get('/api/map/config', mgr.cookie)).json();
    assert.match(c.tiles.url, /openstreetmap/, off);
    assert.deepEqual(c.setup.ignored, [], off);
  }
  process.env.GOOGLE_MAPS_TILES = 'maybe';
  const unsure = await (await get('/api/map/config', mgr.cookie)).json();
  assert.match(unsure.tiles.url, /openstreetmap/);
  assert.deepEqual(unsure.setup.ignored, ['google']);
});

test('a refused key: 50 tiles make one call to Google, then 503 with Retry-After, on every look', async () => {
  google('bad-key');
  sessionAnswer = { status: 400, body: KEY_INVALID };
  const warns = [];
  const realWarn = console.warn;
  console.warn = (...a) => { warns.push(a.join(' ')); };
  try {
    for (let i = 0; i < 50; i += 1) {
      const r = await get(`/tiles/14/${2600 + i}/5636.png`, mgr.cookie);
      assert.equal(r.status, 503);
      assert.ok(Number(r.headers.get('retry-after')) > 0 && Number(r.headers.get('retry-after')) <= 60);
      assert.doesNotMatch(await r.text(), /bad-key/);
    }
    assert.equal(sessions(), 1, 'exactly one createSession');
    // One pause per server: Satellite isn't asked either.
    assert.equal((await get('/tiles/14/2611/5636.png?t=satellite', mgr.cookie)).status, 503);
    assert.equal(log.length, 1, 'nothing more went to Google');
    const { last } = tilesHealth();
    assert.equal(last.code, 'key-invalid');
    assert.equal(last.said, 'API key not valid. Please pass a valid API key.');
    assert.equal(last.step, 'Recipe B step 6');
  } finally { console.warn = realWarn; }
  assert.ok(warns.length >= 1 && warns.every((w) => !/bad-key/.test(w)), 'no key in a log line');
});

test('renewal only when it may help: never for a 404 or a key refusal; once for a session or an unplaced 400', async () => {
  google();
  assert.equal((await get('/tiles/14/2611/5636.png', mgr.cookie)).status, 200);
  assert.equal(sessions(), 1);
  // No data for that tile: passed on, the session kept.
  tileAnswers.push({ status: 404, body: { error: { code: 404, message: 'Tile not found.', status: 'NOT_FOUND' } } });
  assert.equal((await get('/tiles/14/2612/5636.png', mgr.cookie)).status, 404);
  assert.equal(sessions(), 1, 'a 404 makes no new session');
  // Google says the session ended: renewed exactly once, then the tile.
  tileAnswers.push({ status: 400, body: { error: { code: 400, message: 'The session token is expired.', status: 'INVALID_ARGUMENT' } } });
  assert.equal((await get('/tiles/14/2613/5636.png', mgr.cookie)).status, 200);
  assert.equal(sessions(), 2, 'one renewal');
  // An unplaced 400: renewed once, and the retried tile works.
  tileAnswers.push({ status: 400, body: 'Bad Request' });
  const r = await get('/tiles/14/2614/5636.png', mgr.cookie);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'private, no-cache');
  assert.equal(sessions(), 3);
  // Both answers unplaced: one renewal only, then 502.
  tileAnswers.push({ status: 403, body: 'no' }, { status: 403, body: 'no' });
  assert.equal((await get('/tiles/14/2615/5636.png', mgr.cookie)).status, 502);
  assert.equal(sessions(), 4);
  // The key refused on a tile: no renewal, and the pause starts.
  tileAnswers.push({ status: 403, body: { error: { code: 403, message: 'Requests from referer <empty> are blocked.', status: 'PERMISSION_DENIED',
    details: [{ reason: 'API_KEY_HTTP_REFERRER_BLOCKED' }] } } });
  assert.equal((await get('/tiles/14/2616/5636.png', mgr.cookie)).status, 503);
  assert.equal(sessions(), 4, 'a key refusal never renews');
  assert.equal(tilesHealth().last.code, 'referrer');
  const before = log.length;
  assert.equal((await get('/tiles/14/2617/5636.png', mgr.cookie)).status, 503);
  assert.equal(log.length, before, 'paused');
});

test('the live check: its own session, never kept; a good answer lifts the pause; cached 30 s', async () => {
  google();
  sessionAnswer = { status: 403, body: { error: { code: 403, message: 'This API method requires billing to be enabled.', status: 'PERMISSION_DENIED', details: [{ reason: 'BILLING_DISABLED' }] } } };
  assert.equal((await get('/tiles/14/2611/5636.png', mgr.cookie)).status, 503);
  assert.equal(tilesHealth().last.code, 'billing');
  const bad = await probeTiles();
  assert.deepEqual({ ok: bad.ok, step: bad.step, code: bad.code, fix: bad.fix }, { ok: false, step: 'session', code: 'billing', fix: 'Recipe B step 2' });
  assert.equal(sessions(), 2, 'the check asks even while paused');
  // Billing turned on: within 30 s the check gives its last answer, not a new call.
  sessionAnswer = null;
  assert.equal((await probeTiles()).ok, false);
  assert.equal(sessions(), 2, 'cached');
  _resetForTest();
  log.length = 0;
  sessionAnswer = { status: 403, body: { error: { code: 403, message: 'This API method requires billing to be enabled.', details: [{ reason: 'BILLING_DISABLED' }] } } };
  assert.equal((await get('/tiles/14/2611/5636.png', mgr.cookie)).status, 503, 'paused again');
  sessionAnswer = null;
  const good = await probeTiles();
  assert.equal(good.ok, true);
  assert.equal(tilesHealth().last.code, 'billing', 'kept for the Map check’s “Failed at …” (the next tile shows the pause is lifted)');
  const probeTile = log.find((l) => l.path.startsWith('/v1/2dtiles/12/'));
  assert.ok(probeTile, 'one tile at zoom 12 over the campaign');
  // The phones' own session is made fresh: the check's was thrown away.
  assert.equal((await get('/tiles/14/2611/5636.png', mgr.cookie)).status, 200);
  const tile = log.filter((l) => l.path.startsWith('/v1/2dtiles/14/')).at(-1);
  assert.notEqual(tile.session, probeTile.session);
  assert.equal(sessions(), 3);
});

test('the credit line: “Google Maps” in words; the live one for the view, asked once per box an hour, the static one on any trouble', async () => {
  google();
  const cfg = await (await get('/api/map/config', mgr.cookie)).json();
  assert.match(cfg.tiles.attribution, /^Google Maps · Map data &copy;\d{4} Google$/);
  const credit = (q) => get(`/api/map/credit?${q}`, mgr.cookie).then((r) => { assert.equal(r.status, 200); return r.json(); });
  const box = 'z=15&n=49.191&s=49.172&e=-122.83&w=-122.86';
  // No session yet: never a new one just for the credit.
  assert.equal((await credit(box)).text, cfg.tiles.attribution);
  assert.equal(sessions(), 0);
  assert.equal((await get('/tiles/15/5200/11300.png', mgr.cookie)).status, 200);
  const live = await credit(box);
  assert.equal(live.text, 'Google Maps · Map data ©2026 Google &amp; &lt;Partners&gt;', 'Google’s words, never as markup');
  // A small pan inside the same 0.05° box: no new call.
  assert.deepEqual(await credit('z=15&n=49.193&s=49.171&e=-122.831&w=-122.858'), live);
  const asked = log.filter((l) => l.path === '/tile/v1/viewport');
  assert.equal(asked.length, 1, 'two moves in one box: one viewport call');
  assert.equal(asked[0].session, log.find((l) => l.path.startsWith('/v1/2dtiles/')).session, 'the phones’ own session');
  // Google failing, or nonsense asked: the static line, never a 5xx.
  viewportStatus = 500;
  assert.equal((await credit('z=12&n=49.3&s=49.0&e=-122.6&w=-122.9')).text, cfg.tiles.attribution);
  assert.equal((await credit('z=a&n=x')).text, cfg.tiles.attribution);
  viewportStatus = 200;
  for (const l of log) assert.equal(l.key, 'tiles-key');
  assert.ok(!JSON.stringify(live).includes('tiles-key'));
});

// ── A slow Google, and the campaign's daily ceiling ──
test('Google never answering a tile: 504 within 6.2 s and no pause; a thrown error is still 502', async () => {
  google();
  assert.equal((await get('/tiles/14/2611/5636.png', mgr.cookie)).status, 200, 'a session to hand');
  tileHang = true;
  // (AbortSignal.timeout's timer doesn't hold a process open; a server does.)
  const awake = setInterval(() => {}, 1000);
  const began = Date.now();
  const r = await get('/tiles/14/2612/5636.png', mgr.cookie);
  const took = Date.now() - began;
  clearInterval(awake);
  tileHang = false;
  assert.equal(r.status, 504);
  assert.ok(took >= 5900 && took < 6200, `took ${took} ms`);
  assert.equal(tilesHealth().last, null, 'a slow answer is not a refusal: no pause');
  assert.equal((await get('/tiles/14/2613/5636.png', mgr.cookie)).status, 200, 'the next tile is asked');
  tileThrows = true;
  const warns = [];
  const realWarn = console.warn;
  console.warn = (...a) => { warns.push(a.join(' ')); };
  try {
    assert.equal((await get('/tiles/14/2614/5636.png', mgr.cookie)).status, 502);
  } finally { console.warn = realWarn; tileThrows = false; }
  assert.ok(warns.length && warns.every((w) => !/tiles-key/.test(w)), 'no key in a log line');
});

test('GOOGLE_TILES_DAILY_MAX=3: three tiles, then 503 until the campaign’s midnight; no key in any answer', async () => {
  const { _setNowForTest, _resetForTest: resetUsage } = await import('../lib/gusage.js');
  google();
  // 21:59:30 in Surrey (UTC-7 all year since March 2026): 2 h 30 s to midnight.
  const now = Date.parse('2026-11-13T04:59:30Z');
  _setNowForTest(() => now);
  resetUsage();
  process.env.GOOGLE_TILES_DAILY_MAX = '3';
  try {
    for (let i = 0; i < 3; i += 1) assert.equal((await get(`/tiles/14/${2620 + i}/5636.png`, mgr.cookie)).status, 200, `tile ${i + 1}`);
    const before = log.length;
    const r = await get('/tiles/14/2630/5636.png', mgr.cookie);
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('retry-after'), String(2 * 3600 + 30));
    assert.doesNotMatch(await r.text(), /tiles-key/);
    assert.equal(log.length, before, 'nothing went to Google');
  } finally {
    delete process.env.GOOGLE_TILES_DAILY_MAX;
    _setNowForTest(null);
    resetUsage();
  }
});

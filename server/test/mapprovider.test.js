// The street map's provider (GOING-LIVE §5, The street map): Stadia Maps,
// Google through this server, or the free map — each offered only while its
// key is set on the server; a manager picks the campaign's default
// (Settings → Services → Map background, map.provider: a word in the
// campaign's settings, never a key); each provider's views carry the ones
// the map turns to while it isn't loading (the other keyed one, then the
// free map). Each person's own switch lives on their phone (mapView.js,
// server/test/mapview.test.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client } from './helpers.js';
import { app } from '../index.js';
import { getDb } from '../db/client.js';
import { OLD_SETTINGS } from '@base-win/shared/old-names';
import { TILE_DEFAULTS, providerTiles, offeredProviders, campaignProvider, providerLabel } from '../ext/offline/index.js';

// The older names come from the table (shared/old-names.js): never written here.
const OLD_PROVIDER = OLD_SETTINGS.BASE_TILE_PROVIDER;
const NAMES = ['BASE_STADIA_KEY', 'BASE_TILE_PROVIDER', 'BASE_TILE_KEY', 'BASE_TILE_URL', 'BASE_TILE_CARTO_KEY', 'BASE_TILE_CLEAN',
  'GOOGLE_MAPS_SERVER_KEY', 'GOOGLE_MAPS_TILES', OLD_PROVIDER, OLD_SETTINGS.BASE_TILE_KEY];
const saved = Object.fromEntries(NAMES.map((k) => [k, process.env[k]]));
const setEnv = (vars) => {
  for (const k of NAMES) delete process.env[k];
  for (const [k, v] of Object.entries(vars)) process.env[k] = v;
};
after(() => { for (const k of NAMES) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

let mgr; let vol; let staff; let ws;
const tag = Math.random().toString(36).slice(2, 8);
const get = (path, cookie) => app.request(path, { headers: cookie ? { cookie } : {} });
const STADIA = 'https://tiles.stadiamaps.com/tiles/alidade_smooth/{z}/{x}/{y}{r}.png';
const GOOGLE = '/tiles/{z}/{x}/{y}.png';

before(async () => {
  await freshDb();
  mgr = new Client();
  const r = await mgr.signup({ workspaceName: 'Map Providers', email: `mp.mgr+${tag}@example.org` });
  assert.equal(r.status, 201);
  ws = r.json.workspace.id;
  for (const [role, set] of [['volunteer', (c) => { vol = c; }], ['staff', (c) => { staff = c; }]]) {
    const inv = await mgr.action('member.invite', { email: `mp.${role}+${tag}@example.org`, role });
    assert.equal(inv.status, 200, JSON.stringify(inv.json));
    const c = new Client();
    const j = await c.post('/api/auth/join', { token: inv.json.joinUrl.split('/join/')[1], name: `Map ${role}`, password: 'knock-knock-2026' });
    assert.ok(j.status === 200 || j.status === 201, JSON.stringify(j.json));
    set(c);
  }
});

// First in this file: the log keeps each line once per process.
test('Google on and working: no log line says its key is missing, and no setting is called ignored', () => {
  const warns = [];
  const realWarn = console.warn;
  console.warn = (...a) => { warns.push(a.join(' ')); };
  try {
    const t = providerTiles({ GOOGLE_MAPS_SERVER_KEY: 'gk', GOOGLE_MAPS_TILES: 'on', BASE_TILE_PROVIDER: 'stadia' });
    assert.ok(t.google && t.stadia);
    offeredProviders({ GOOGLE_MAPS_SERVER_KEY: 'gk', GOOGLE_MAPS_TILES: 'on' });
  } finally { console.warn = realWarn; }
  assert.deepEqual(warns.filter((w) => /GOOGLE_MAPS/.test(w)), [], 'Google is set up: nothing to say about it');
});

test('offered: the free map always; Stadia with BASE_STADIA_KEY (or the older BASE_TILE_PROVIDER=stadia); Google with its key unless GOOGLE_MAPS_TILES=off', () => {
  assert.deepEqual(offeredProviders({}), ['osm']);
  assert.deepEqual(offeredProviders({ BASE_STADIA_KEY: ' sk ' }), ['osm', 'stadia']);
  assert.deepEqual(offeredProviders({ BASE_STADIA_KEY: '   ' }), ['osm'], 'a blank key is no key');
  assert.deepEqual(offeredProviders({ BASE_TILE_PROVIDER: 'stadia' }), ['osm', 'stadia'], 'domain authentication: no key needed');
  assert.deepEqual(offeredProviders({ [OLD_PROVIDER]: 'stadia' }), ['osm', 'stadia'], 'the older name keeps working');
  assert.deepEqual(offeredProviders({ GOOGLE_MAPS_SERVER_KEY: 'gk' }), ['osm', 'google']);
  for (const off of ['off', '0', 'no', 'false', ' OFF ']) {
    assert.deepEqual(offeredProviders({ GOOGLE_MAPS_SERVER_KEY: 'gk', GOOGLE_MAPS_TILES: off }), ['osm'], off);
  }
  assert.deepEqual(offeredProviders({ GOOGLE_MAPS_TILES: 'on' }), ['osm'], 'on with no key: not offered');
  // Only unset or a yes offers it: a word it doesn't understand (meant as a no, or not) keeps Google's billed map off, as before.
  for (const odd of ['disabled', 'none', 'never', 'yes please']) {
    assert.deepEqual(offeredProviders({ GOOGLE_MAPS_SERVER_KEY: 'gk', GOOGLE_MAPS_TILES: odd }), ['osm'], odd);
  }
  for (const yes of ['on', '1', 'true', 'yes', ' On ', '', '  ']) {
    assert.deepEqual(offeredProviders({ GOOGLE_MAPS_SERVER_KEY: 'gk', GOOGLE_MAPS_TILES: yes }), ['osm', 'google'], JSON.stringify(yes));
  }
  assert.deepEqual(offeredProviders({ GOOGLE_MAPS_SERVER_KEY: 'gk', BASE_STADIA_KEY: 'sk' }), ['osm', 'stadia', 'google']);

  // Each one's tiles: the key in Stadia's address (phones see it, as Stadia's browser keys are used); Google's through the server.
  const t = providerTiles({ GOOGLE_MAPS_SERVER_KEY: 'gk', BASE_STADIA_KEY: 'stadia key' });
  assert.deepEqual(t.osm, { ...TILE_DEFAULTS });
  assert.deepEqual([t.stadia.url, t.stadia.maxZoom], [`${STADIA}?api_key=stadia%20key`, 20]);
  assert.match(t.stadia.attribution, /Stadia Maps/);
  assert.deepEqual([t.google.url, t.google.maxZoom], [GOOGLE, 22]);
  assert.ok(!JSON.stringify(t.google).includes('gk'), 'Google’s key never leaves the server');
  // The older preset: Stadia's address as before (BASE_STADIA_KEY, else BASE_TILE_KEY), and the free map is OpenStreetMap's.
  const pre = providerTiles({ BASE_TILE_PROVIDER: 'stadia', BASE_TILE_KEY: 'old' });
  assert.deepEqual([pre.stadia.url, pre.osm.url], [`${STADIA}?api_key=old`, TILE_DEFAULTS.url]);
  assert.equal(providerTiles({ BASE_TILE_PROVIDER: 'stadia', BASE_TILE_KEY: 'old', BASE_STADIA_KEY: 'new' }).stadia.url, `${STADIA}?api_key=new`);
  assert.equal(providerTiles({ BASE_TILE_PROVIDER: 'stadia' }).stadia.url, STADIA);
});

test('BASE_TILE_PROVIDER=stadia with BASE_TILE_URL: the address wins — the campaign’s own provider, named by its address, alone (no Stadia from the preset, no OpenStreetMap beside it)', async () => {
  const OWN = 'https://tiles.example/{z}/{x}/{y}.png';
  const env = { BASE_TILE_PROVIDER: 'stadia', BASE_TILE_URL: OWN };
  assert.deepEqual(offeredProviders(env), ['osm']);
  const t = providerTiles(env);
  assert.equal(t.osm.url, OWN);
  assert.equal(t.stadia, undefined);
  assert.equal(providerLabel('osm', env), 'tiles.example');
  assert.equal(campaignProvider(null, env), 'osm');
  // An address on Stadia itself (another of its styles) is still Stadia's, beside the free map.
  const style = 'https://tiles.stadiamaps.com/tiles/outdoors/{z}/{x}/{y}{r}.png';
  const st = providerTiles({ BASE_TILE_PROVIDER: 'stadia', BASE_TILE_URL: style });
  assert.deepEqual([st.stadia?.url, st.osm.url], [style, TILE_DEFAULTS.url]);
  // With BASE_STADIA_KEY as well, Stadia is offered by its key, beside the campaign's own.
  assert.deepEqual(offeredProviders({ ...env, BASE_STADIA_KEY: 'sk' }), ['osm', 'stadia']);
  assert.equal(providerTiles({ ...env, BASE_STADIA_KEY: 'sk' }).osm.url, OWN);
  // What every phone reads: the campaign's own tiles, nothing to turn to, no choice.
  setEnv(env);
  const cfg = (await vol.get('/api/map/config')).json;
  assert.deepEqual([cfg.provider, cfg.tiles.url, cfg.views], ['osm', OWN, undefined]);
  assert.deepEqual(cfg.providers.map((p) => [p.key, p.label, p.views]), [['osm', 'tiles.example', undefined]]);
  assert.ok(!JSON.stringify(cfg).includes(TILE_DEFAULTS.url), 'no OpenStreetMap address anywhere');
  setEnv({});
});

test('the campaign’s default: the manager’s pick while it is offered, else what the settings say (Google with =on, the older Stadia preset, else the free map)', () => {
  const both = { GOOGLE_MAPS_SERVER_KEY: 'gk', BASE_STADIA_KEY: 'sk' };
  assert.equal(campaignProvider({}, both), 'osm', 'keys alone never change the map');
  assert.equal(campaignProvider({ map: { provider: 'stadia' } }, both), 'stadia');
  assert.equal(campaignProvider({ map: { provider: 'google' } }, both), 'google');
  assert.equal(campaignProvider(JSON.stringify({ map: { provider: 'google' } }), both), 'google', 'as the database hands it back');
  assert.equal(campaignProvider({ map: { provider: 'google' } }, { BASE_STADIA_KEY: 'sk' }), 'osm', 'its key taken away: the free map');
  assert.equal(campaignProvider({ map: { provider: 'mapbox' } }, both), 'osm');
  assert.equal(campaignProvider(null, { ...both, GOOGLE_MAPS_TILES: 'on' }), 'google');
  assert.equal(campaignProvider({ map: { provider: 'osm' } }, { ...both, GOOGLE_MAPS_TILES: 'on' }), 'osm', 'the manager’s pick wins over =on');
  assert.equal(campaignProvider(null, { BASE_TILE_PROVIDER: 'stadia' }), 'stadia');
});

test('GET /api/map/config: every provider offered, each with its own views and the ones to turn to; the top-level tiles are the campaign’s default', async () => {
  setEnv({});
  let cfg = (await vol.get('/api/map/config')).json;
  assert.equal(cfg.provider, 'osm');
  assert.deepEqual(cfg.providers.map((p) => [p.key, p.label]), [['osm', 'OpenStreetMap']]);
  assert.deepEqual(cfg.providers[0].tiles, { ...TILE_DEFAULTS });
  assert.equal(cfg.providers[0].views, undefined, 'the free map, no CARTO key: nothing else');

  setEnv({ BASE_STADIA_KEY: 'sk', GOOGLE_MAPS_SERVER_KEY: 'gk', BASE_TILE_CARTO_KEY: 'ck' });
  cfg = (await vol.get('/api/map/config')).json;
  assert.equal(cfg.provider, 'osm');
  assert.deepEqual(cfg.tiles, { ...TILE_DEFAULTS });
  assert.deepEqual(cfg.google, { tiles: false, places: false }, 'Google isn’t the campaign’s map');
  assert.deepEqual(cfg.providers.map((p) => [p.key, p.label]), [['osm', 'OpenStreetMap'], ['stadia', 'Stadia Maps'], ['google', 'Google Maps']]);
  const by = Object.fromEntries(cfg.providers.map((p) => [p.key, p]));
  // The free map: Clean with the CARTO key; no provider of its own to turn to.
  assert.deepEqual(by.osm.views.map((v) => [v.key, Boolean(v.fallback)]), [['clean', false]]);
  // Stadia: Google, then the free map (CARTO's with its key).
  assert.equal(by.stadia.tiles.url, `${STADIA}?api_key=sk`);
  assert.deepEqual(by.stadia.views.map((v) => [v.key, v.fallback]), [['google', true], ['free', true]]);
  assert.equal(by.stadia.views[0].url, GOOGLE);
  assert.match(by.stadia.views[1].url, /basemaps\.cartocdn\.com.*\?key=ck$/);
  // Google: its other looks, then Stadia, then the free map.
  assert.equal(by.google.tiles.url, GOOGLE);
  assert.equal(by.google.standardLabel, 'Streets');
  assert.deepEqual(by.google.views.map((v) => [v.key, Boolean(v.fallback)]), [['satellite', false], ['terrain', false], ['stadia', true], ['free', true]]);
  assert.equal(by.google.views[2].url, `${STADIA}?api_key=sk`);
  assert.ok(!JSON.stringify(cfg).includes('gk'), 'never Google’s key');

  // Only Google offered: Google turns to the free map alone, as before.
  setEnv({ GOOGLE_MAPS_SERVER_KEY: 'gk', GOOGLE_MAPS_TILES: 'on' });
  cfg = (await vol.get('/api/map/config')).json;
  assert.equal(cfg.provider, 'google');
  assert.equal(cfg.tiles.url, GOOGLE);
  assert.deepEqual(cfg.google, { tiles: true, places: false });
  assert.deepEqual(cfg.views.map((v) => v.key), ['satellite', 'terrain', 'free']);
  assert.deepEqual(cfg.views.filter((v) => v.fallback).map((v) => [v.key, v.url]), [['free', TILE_DEFAULTS.url]]);
  setEnv({});
});

test('map.provider: a manager picks the campaign’s default among those offered; kept as a word in the campaign’s settings; nobody else may', async () => {
  setEnv({ BASE_STADIA_KEY: 'sk-secret', GOOGLE_MAPS_SERVER_KEY: 'gk-secret' });
  for (const who of [vol, staff]) {
    const r = await who.action('map.provider', { provider: 'stadia' });
    assert.equal(r.status, 403, JSON.stringify(r.json));
  }
  const r = await mgr.action('map.provider', { provider: 'stadia' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.provider, 'stadia');
  let cfg = (await vol.get('/api/map/config')).json;
  assert.equal(cfg.provider, 'stadia');
  assert.equal(cfg.tiles.url, `${STADIA}?api_key=sk-secret`);
  assert.deepEqual(cfg.views.map((v) => v.key), ['google', 'free']);
  // Kept in the campaign's settings: the word, never a key.
  const row = (await (await getDb()).query('select settings from workspaces where id = $1', [ws])).rows[0];
  const settings = typeof row.settings === 'string' ? JSON.parse(row.settings) : row.settings;
  assert.deepEqual(settings.map, { provider: 'stadia' });
  assert.doesNotMatch(JSON.stringify(settings), /secret/);
  const ev = (await mgr.get('/api/events?since=0&limit=5000')).json.events.filter((e) => e.action === 'workspace.update' || e.entity_type === 'workspace');
  assert.ok(!JSON.stringify(ev).includes('secret'));

  // Google: its map, its other looks, then Stadia and the free map.
  assert.equal((await mgr.action('map.provider', { provider: 'google' })).status, 200);
  cfg = (await vol.get('/api/map/config')).json;
  assert.deepEqual([cfg.provider, cfg.tiles.url, cfg.google.tiles], ['google', GOOGLE, true]);
  // One whose key isn't set can't be picked.
  setEnv({ BASE_STADIA_KEY: 'sk-secret' });
  const no = await mgr.action('map.provider', { provider: 'google' });
  assert.equal(no.status, 409, JSON.stringify(no.json));
  assert.match(no.json.error, /GOOGLE_MAPS_SERVER_KEY/);
  // …and a pick whose key was taken away: the free map meanwhile.
  assert.equal((await vol.get('/api/map/config')).json.provider, 'osm');
  // Unknown words are refused; the free map is always allowed; null goes back to the settings' own.
  assert.equal((await mgr.action('map.provider', { provider: 'mapbox' })).status, 400);
  assert.equal((await mgr.action('map.provider', { provider: 'osm' })).status, 200);
  assert.equal((await vol.get('/api/map/config')).json.provider, 'osm');
  setEnv({ BASE_TILE_PROVIDER: 'stadia' });
  assert.equal((await vol.get('/api/map/config')).json.provider, 'osm', 'the manager’s pick of the free map stays');
  assert.equal((await mgr.action('map.provider', { provider: null })).status, 200);
  assert.equal((await vol.get('/api/map/config')).json.provider, 'stadia', 'no pick: the older preset again');
  setEnv({});
});

test('Google’s tiles through the server only while Google is offered', async () => {
  setEnv({ GOOGLE_MAPS_SERVER_KEY: 'gk', GOOGLE_MAPS_TILES: 'off' });
  assert.equal((await get('/tiles/14/2611/5636.png', mgr.cookie)).status, 404);
  setEnv({});
  assert.equal((await get('/tiles/14/2611/5636.png', mgr.cookie)).status, 404);
  // Offered (key set, not off): signed in or not is what counts, before Google is asked.
  setEnv({ GOOGLE_MAPS_SERVER_KEY: 'gk' });
  assert.equal((await get('/tiles/14/2611/5636.png')).status, 401);
  setEnv({});
});

test('Settings → Services: the map row names the campaign’s default and carries the choice among those offered', async () => {
  setEnv({});
  const row = async () => (await mgr.get('/api/connections')).json.services.find((s) => s.key === 'tiles');
  let t = await row();
  assert.equal(t.name, 'Map background (OpenStreetMap)');
  assert.equal(t.panel, undefined, 'one provider: nothing to choose');
  setEnv({ BASE_STADIA_KEY: 'sk', GOOGLE_MAPS_SERVER_KEY: 'gk' });
  t = await row();
  assert.equal(t.name, 'Map background (OpenStreetMap)');
  assert.equal(t.panel, 'mapprovider');
  assert.deepEqual(t.choices, [{ key: 'osm', label: 'OpenStreetMap' }, { key: 'stadia', label: 'Stadia Maps' }, { key: 'google', label: 'Google Maps' }]);
  assert.equal(t.chosen, 'osm');
  assert.doesNotMatch(JSON.stringify(t), /"sk"|"gk"|api_key/);
  assert.equal((await mgr.action('map.provider', { provider: 'stadia' })).status, 200);
  t = await row();
  assert.deepEqual([t.name, t.state, t.chosen], ['Map background (Stadia Maps)', 'ready', 'stadia']);
  assert.match(t.detail, /^Stadia Maps, straight to the phones/);
  assert.equal((await mgr.action('map.provider', { provider: 'google' })).status, 200);
  t = await row();
  assert.deepEqual([t.name, t.chosen], ['Map background (Google Map Tiles)', 'google']);
  assert.match(t.detail, /While Google isn’t answering: Stadia Maps, then OpenStreetMap’s free map/);
  assert.equal((await mgr.action('map.provider', { provider: null })).status, 200);
  setEnv({});
});

test('the map check is about this phone’s provider where it names one (?p=), else the campaign’s', async () => {
  setEnv({ BASE_STADIA_KEY: 'sk', GOOGLE_MAPS_SERVER_KEY: 'gk' });
  const source = async (q) => (await mgr.get(`/api/map/check${q}`)).json.tiles.source;
  assert.equal(await source(''), 'OpenStreetMap');
  assert.equal(await source('?p=stadia'), 'Stadia Maps');
  assert.equal(await source('?p=google'), 'Google Maps');
  assert.equal(await source('?p=mapbox'), 'OpenStreetMap', 'a word it doesn’t know: the campaign’s');
  setEnv({ GOOGLE_MAPS_SERVER_KEY: 'gk' });
  assert.equal(await source('?p=stadia'), 'OpenStreetMap', 'not offered: the campaign’s');
  setEnv({});
});

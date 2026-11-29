// Each person's street map, as the page works it out (web/src/pages/mapView.js
// — no browser needed): the provider drawn on this phone (the person's own
// switch while it is offered, else the campaign's), the choices Show → Map
// offers, and where the map turns while the one drawn isn't loading — the
// other keyed provider, then the free map: the first of them that answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { providerChoice, providerOptions, pickLook, firstAnswering, frontTiles } from '../../web/src/pages/mapView.js';

const OSM = { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: 'OSM', maxZoom: 19 };
const STADIA = { url: 'https://tiles.stadiamaps.com/tiles/alidade_smooth/{z}/{x}/{y}{r}.png?api_key=k', attribution: 'Stadia', maxZoom: 20 };
const G = { url: '/tiles/{z}/{x}/{y}.png', attribution: 'Google', maxZoom: 22 };
const FREE = { key: 'free', label: 'Free map', ...OSM, fallback: true };
const CFG = {
  tiles: OSM, provider: 'osm', google: { tiles: false, places: false },
  providers: [
    { key: 'osm', label: 'OpenStreetMap', tiles: OSM },
    { key: 'stadia', label: 'Stadia Maps', tiles: STADIA, views: [{ key: 'google', label: 'Google Maps', ...G, fallback: true }, FREE] },
    {
      key: 'google', label: 'Google Maps', tiles: G, standardLabel: 'Streets',
      views: [{ key: 'satellite', label: 'Satellite', ...G, url: `${G.url}?t=satellite` }, { key: 'stadia', label: 'Stadia Maps', ...STADIA, fallback: true }, FREE],
    },
  ],
};

test('the provider drawn: the person’s own pick while it is offered, else the campaign’s; Google’s notice follows the one drawn', () => {
  let p = providerChoice(CFG, null);
  assert.deepEqual([p.key, p.tiles, p.views, p.standardLabel], ['osm', OSM, undefined, undefined]);
  assert.deepEqual(p.google, { tiles: false, places: false });
  p = providerChoice(CFG, 'google');
  assert.deepEqual([p.key, p.tiles.url, p.standardLabel, p.views.length], ['google', G.url, 'Streets', 3]);
  assert.deepEqual(p.google, { tiles: true, places: false });
  p = providerChoice(CFG, 'stadia');
  assert.deepEqual([p.key, p.tiles.url], ['stadia', STADIA.url]);
  // A pick this server no longer offers (its key taken away): the campaign's.
  assert.equal(providerChoice({ ...CFG, providers: CFG.providers.slice(0, 2) }, 'google').key, 'osm');
  assert.equal(providerChoice({ ...CFG, provider: 'stadia', tiles: STADIA }, 'mapbox').key, 'stadia');
  // An older server (or the copy an older one left on the phone): its tiles as they came.
  const old = { tiles: G, views: [FREE], standardLabel: 'Streets', google: { tiles: true, places: false } };
  p = providerChoice(old, 'stadia');
  assert.deepEqual([p.key, p.tiles, p.views, p.standardLabel, p.google], [null, G, [FREE], 'Streets', old.google]);
  assert.deepEqual(providerChoice(undefined, null), { key: null, tiles: undefined, views: undefined, standardLabel: undefined, google: undefined });
});

test('Show → Map offers the providers only where there are two or more', () => {
  assert.deepEqual(providerOptions(CFG), [{ key: 'osm', label: 'OpenStreetMap' }, { key: 'stadia', label: 'Stadia Maps' }, { key: 'google', label: 'Google Maps' }]);
  assert.deepEqual(providerOptions({ ...CFG, providers: CFG.providers.slice(0, 1) }), []);
  assert.deepEqual(providerOptions({ tiles: OSM }), []);
  assert.deepEqual(providerOptions(null), []);
});

test('not loading: the other keyed provider, then the free map — in that order; none from the free map itself', () => {
  const MUTED = { key: 'muted', label: 'Muted' };
  const st = providerChoice(CFG, 'stadia');
  let r = pickLook({ views: st.views, viewPick: 'standard', baseUrl: st.tiles.url, muted: MUTED });
  assert.deepEqual([r.providerView, r.otherLook.key, r.otherLooks.map((v) => v.key), r.shadeAllowed], [null, 'google', ['google', 'free'], true]);
  const g = providerChoice(CFG, 'google');
  r = pickLook({ views: g.views, viewPick: 'satellite', baseUrl: g.tiles.url, muted: MUTED });
  assert.deepEqual([r.providerView.key, r.otherLooks.map((v) => v.key), r.shadeAllowed], ['satellite', ['stadia', 'free'], false]);
  // Gone to one by itself: drawn, and no other from there (not loading either: back to the pick).
  r = pickLook({ views: g.views, viewPick: 'standard', drawnAuto: 'stadia', baseUrl: g.tiles.url, muted: MUTED });
  assert.deepEqual([r.providerView.key, r.otherLook, r.otherLooks, r.shadeAllowed], ['stadia', null, [], true]);
  r = pickLook({ views: st.views, viewPick: 'standard', drawnAuto: 'google', baseUrl: st.tiles.url, muted: MUTED });
  assert.deepEqual([r.providerView.key, r.shadeAllowed], ['google', false], 'Google drawn: no shade over it');
  // The free map: as before — no provider of its own to turn to.
  const osm = providerChoice(CFG, 'osm');
  r = pickLook({ views: osm.views || [], viewPick: 'standard', baseUrl: osm.tiles.url, muted: MUTED });
  assert.deepEqual([r.otherLook, r.otherLooks], [null, []]);
});

test('the first that answers is the one turned to; none: nothing', async () => {
  const asked = [];
  const ask = (answers) => (c) => { asked.push(c.key); return Promise.resolve(answers.includes(c.key)); };
  assert.equal((await firstAnswering([{ key: 'google' }, { key: 'free' }], ask(['google', 'free']))).key, 'google');
  assert.deepEqual(asked.splice(0), ['google'], 'the next is not asked once one answers');
  assert.equal((await firstAnswering([{ key: 'google' }, { key: 'free' }], ask(['free']))).key, 'free');
  assert.deepEqual(asked.splice(0), ['google', 'free']);
  assert.equal(await firstAnswering([{ key: 'google' }, { key: 'free' }], ask([])), null);
  assert.equal(await firstAnswering([], ask(['free'])), null);
  // An ask that throws is a no.
  assert.equal((await firstAnswering([{ key: 'a' }, { key: 'b' }], (c) => (c.key === 'a' ? Promise.reject(new Error('x')) : Promise.resolve(true)))).key, 'b');
});

test('the front page’s map, over Google, is the free map — never Stadia’s or Google’s billed tiles', () => {
  const g = providerChoice(CFG, 'google');
  assert.deepEqual(frontTiles({ views: g.views, baseTiles: g.tiles }).url, OSM.url);
  const st = providerChoice(CFG, 'stadia');
  assert.equal(frontTiles({ views: st.views, baseTiles: st.tiles }).url, STADIA.url, 'Stadia picked: Stadia, as before');
});

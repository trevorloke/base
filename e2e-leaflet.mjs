// A Leaflet map taken down while it moves leaves nothing running: the
// "Cannot read properties of undefined (reading '_leaflet_pos')" page error
// e2e-offline recorded under load (a map removed mid-zoom, or 200 ms after a
// resize, reads a pane that has gone). Leaflet itself, the app's own
// version, in Chromium; each map is taken down by the app's own removeMap
// (web/src/components/mapGone.js), and a page error or a handler of a
// removed map that still runs is a FAIL. The same cases with a bare
// map.remove() are printed as INFO (they show the case is a real one).
// Needs no server and no build.
//
//   node e2e-leaflet.mjs
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 400) : ''}`);
};
const helper = readFileSync(`${HERE}web/src/components/mapGone.js`, 'utf8').replace(/^export function /m, 'window.removeMap = function ');

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  const pg = await browser.newPage({ viewport: { width: 800, height: 600 } });
  const errors = [];
  pg.on('pageerror', (e) => errors.push(e.message));
  await pg.setContent('<!doctype html><meta charset="utf-8"><body style="margin:0"></body>');
  await pg.addStyleTag({ path: `${HERE}node_modules/leaflet/dist/leaflet.css` });
  await pg.addScriptTag({ path: `${HERE}node_modules/leaflet/dist/leaflet.js` });
  await pg.addScriptTag({ content: helper });

  // One map, moved one way, taken down at once; then half a second for
  // whatever Leaflet left behind. Returns how many times a handler of the
  // removed map ran after it went.
  const run = (how, by) => pg.evaluate(async ({ how, by }) => {
    const el = document.createElement('div');
    el.style.cssText = 'width:400px;height:300px';
    document.body.append(el);
    const map = L.map(el, { center: [49.1, -122.8], zoom: 12 });
    L.circleMarker([49.1, -122.8]).addTo(map);
    let gone = false; let after = 0;
    // A page's own handler, as Map.jsx's: what is on screen.
    map.on('moveend zoomend', () => { if (gone) after += 1; map.getBounds(); });
    await new Promise((r) => setTimeout(r, 50));
    if (how === 'zoom') map.setView([49.1, -122.8], 13, { animate: true });
    if (how === 'pan') map.panBy([120, 60], { animate: true });
    if (how === 'fly') map.flyTo([49.2, -122.7], 14);
    if (how === 'resize') { el.style.width = '320px'; window.dispatchEvent(new Event('resize')); }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    if (by === 'removeMap') window.removeMap(map); else map.remove();
    gone = true;
    await new Promise((r) => setTimeout(r, 600));
    el.remove();
    return after;
  }, { how, by });

  for (const how of ['zoom', 'pan', 'fly', 'resize']) {
    errors.length = 0;
    const bareAfter = await run(how, 'remove');
    console.log(`INFO  a bare map.remove() mid-${how}: ${errors.length ? errors.join(' | ') : 'no page error'}${bareAfter ? `, a handler ran ${bareAfter}× after` : ''}`);
    errors.length = 0;
    const after = await run(how, 'removeMap');
    check(`removeMap mid-${how}: no page error, no handler of the removed map runs`, errors.length === 0 && after === 0, JSON.stringify({ errors, after }));
  }
  // Nothing to take down: no throw.
  check('removeMap(null) does nothing', await pg.evaluate(() => { try { window.removeMap(null); return true; } catch { return false; } }));
} finally {
  await browser.close();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);

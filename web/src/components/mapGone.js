// Take a Leaflet map down with nothing of it left to run. map.remove() alone
// leaves three things behind that read the map's pane once it has gone, and
// throw "Cannot read properties of undefined (reading '_leaflet_pos')" on the
// next page (a phone under load shows it most: Today → Map → Today):
//   - a zoom still animating: Leaflet finishes it on its own 250 ms timer;
//   - a window resize: Leaflet fires moveend 200 ms later, and the page's
//     own moveend handlers read the map's bounds;
//   - a pan or a fly under way (map.stop() ends those).
// So: stop what moves, mark the zoom as over (its timer then finds nothing
// to finish), remove the map, then drop every handler, so no event of it
// reaches a page that has gone. Checked in a real browser by
// e2e-leaflet.mjs.
export function removeMap(map) {
  if (!map) return;
  map.stop();
  // Leaflet keeps this to itself; with it false the pending end of a zoom
  // returns at once (Map._onZoomTransitionEnd).
  map._animatingZoom = false;
  map.remove();
  map.off();
}

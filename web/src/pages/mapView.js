// The canvass map's own rules, with no map library in them (so they can be
// tested as they are — server/test/mapview.test.js): which part of the map a
// big list asks for, how many people it takes whole, what it draws once an
// answer is in, and how its marks are coloured; and how a walk list's
// houses and buildings are put together (with shared/units.js).
import { doorParts, unitWords } from '../../../shared/units.js';
import { floorOf, floorsShown, groupPlaces } from '@base-win/shared/buildings';

// A list too big to load at once (a city's voter file) is drawn three ways:
//   further out than DOT_ZOOM  a picture: people per patch of the map
//                              (GET /api/map/density), shaded squares;
//   from DOT_ZOOM              door by door (GET /api/map/doors?bbox&dots=1):
//                              the people themselves where they fit, else
//                              every door a dot;
//   from LONE_PIN_ZOOM         a door with room around it gets its pin, and
//   from PIN_ZOOM              every door does (18: where neighbouring houses
//                              on a street come apart, about 38 px).
export const DOT_ZOOM = 14;
export const LONE_PIN_ZOOM = 17;
export const PIN_ZOOM = 18;

// How many people one view takes whole; past it the server answers dots. At
// about 250 bytes a person, 2,400 keep an answer near 600 KB. At street
// level the pins and their names are the point: as many as the server gives.
export const rowsBudget = (zoom) => (zoom >= PIN_ZOOM ? 8000 : 2400);

// The part of the map to ask for: the screen and 15% more on every side, on
// a grid a quarter of the screen wide — a short pan asks for nothing new, and
// an answer is never many screens' worth of people (it was 8 to 11 screens,
// cut off and thrown away). center { lat, lng }; size { x, y }, the map in
// pixels; → [south, west, north, east], to the metre.
export const viewBox = (center, size, zoom) => {
  const perPx = 360 / (256 * 2 ** zoom); // degrees of longitude to a pixel
  const stepLng = (size.x / 4) * perPx;
  const stepLat = (size.y / 4) * perPx * Math.cos((Math.round(center.lat) * Math.PI) / 180);
  const lat = Math.round(center.lat / stepLat) * stepLat;
  const lng = Math.round(center.lng / stepLng) * stepLng;
  // In quarter-screens from the middle: half the screen (2), its 15% (0.6),
  // half a step for where the middle snapped to (0.5), and a hair.
  const reach = 3.2;
  // (Zoomed right out the screen is taller than the Earth: never a latitude
  // past a pole — the server refuses one.)
  return [Math.max(-90, lat - reach * stepLat), lng - reach * stepLng, Math.min(90, lat + reach * stepLat), lng + reach * stepLng]
    .map((v) => Number(v.toFixed(5)));
};
export const inBox = ([s, w, n, e], it) => it.lat >= s && it.lat <= n && it.lng >= w && it.lng <= e;

// What a big list draws for the view on screen, from the answers that have
// arrived for it — or null while one is still on its way: the map then keeps
// what it had (never an empty map, never "0", in between).
//   doors    this view asks door by door (zoom ≥ DOT_ZOOM)
//   view     /map/doors' answer for it, or null
//   density  /map/density's answer for it, or null
// → { kind: 'density', density, cut }  cut: too many doors here even for dots
//   { kind: 'dots' | 'rows', view }
export const drawnFor = ({ doors, view, density }) => {
  if (!doors) return density ? { kind: 'density', density, cut: false } : null;
  if (!view) return null;
  if (view.truncated) return density ? { kind: 'density', density, cut: true } : null;
  return { kind: view.dots ? 'dots' : 'rows', view };
};

// ── Doors as dots ──
// /map/doors?dots=1 answers one lean row per door, [lat, lng, band, people]
// (band: 0 not asked yet · 1 undecided · 2 support · 3 opposed — the
// household's, as a pin's colour is).
const BAND_NAME = ['unrated', 'undecided', 'support', 'opposed'];
// u: the most units at one address at the spot (a building from BUILDING_MIN);
// h: the doors of a house with suites there (its main door and suites, 2 or
// more; 0 when there is none, or an older server that sends five values).
export const dotsFrom = (rows) => (rows || []).map(([lat, lng, band, n, u, h]) => ({ lat, lng, band: BAND_NAME[band] || 'unrated', n, u: u || 0, h: h || 0 }));
// A house with suites: an item the map grouped from the doors it holds
// ({ isHouse }), or a busy view's dot with 2 or more doors at one house (h).
export const isHouseDot = (d) => Boolean(d?.isHouse || d?.h >= 2);

// ── Houses and buildings, for the walk list and the map's tags ──
// (shared/units.js reads each door; shared/buildings.js groups them.)
// Each door with its place: 'building' | 'house' | 'door', its group (the
// place's key; null for a door on its own), civic, units and unit_words.
// The server sends these on the walk list (worked out before a round
// leaves any door out, so a tower thinned to two units is still a
// building): they are kept as they came. A list kept on the phone by an
// older version has none, and they are worked out here from that list.
export const placesOf = (doors) => {
  const list = doors || [];
  if (list.every((d) => d.place)) return list;
  const { buildings, houses } = groupPlaces(list);
  const info = new Map();
  for (const b of buildings) for (const d of b.doors) info.set(d, { place: 'building', group: b.key, civic: b.civic, units: b.units });
  for (const h of houses) for (const d of h.doors) info.set(d, { place: 'house', group: h.key, civic: h.civic, units: h.units });
  return list.map((d) => {
    if (d.place) return d;
    const at = info.get(d) || { place: 'door', group: null, civic: doorParts(d).civic, units: 1 };
    return { ...d, ...at, unit_words: unitWords(doorParts(d).unit, at.place) };
  });
};

// The walk list in blocks, in the order it came (the server's walk order
// keeps a house's or a building's doors together): a door on its own, or a
// house or building with its doors under one address. A building's doors
// carry their floor; floors: whether to show floor headings.
export const walkBlocks = (doors) => {
  const out = [];
  for (const d of doors || []) {
    const last = out[out.length - 1];
    const grouped = d.group != null && (d.place === 'house' || d.place === 'building');
    if (grouped && last && last.group === d.group) { last.doors.push(d); continue; }
    out.push({
      key: grouped ? `${d.place}:${d.group}` : null,
      place: grouped ? d.place : 'door',
      group: grouped ? d.group : null,
      address: doorParts(d).shown || d.address || '',
      units: d.units ?? 1,
      doors: [d],
    });
  }
  for (const b of out) {
    if (b.place !== 'building') continue;
    const keys = b.doors.map((d) => doorParts(d).unit);
    b.floors = floorsShown(keys);
    b.doors = b.doors.map((d, i) => ({ ...d, floor: floorOf(keys[i]) }));
  }
  return out;
};

// The map's small words under a mark (a house's "+ Basement suite", a
// building's "Building"): screen boxes { left, top, right, bottom } in
// pixels, so a tag is shown only where it covers no other mark (two houses
// one lot apart at street zoom are about 38 px apart: their tags would).
// at: the mark's point on screen (a pin's tip, a square's middle).
export const TAG_PX = { font: 13, char: 7.4, pad: 12, height: 20 };
export const tagBox = (at, text, { below = 8 } = {}) => {
  const w = Math.ceil(String(text).length * TAG_PX.char + TAG_PX.pad);
  return { left: at.x - w / 2, right: at.x + w / 2, top: at.y + below, bottom: at.y + below + TAG_PX.height };
};
// A pin's 48 px tap box (its tip sits 42 px down it); a square's, centred.
export const pinBox = (at) => ({ left: at.x - 24, right: at.x + 24, top: at.y - 42, bottom: at.y + 6 });
export const squareBox = (at) => ({ left: at.x - 24, right: at.x + 24, top: at.y - 24, bottom: at.y + 24 });
export const boxesMeet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// ── Turfs ──
// New turfs cycle through hues that never read as a rating band (no green,
// yellow or red), so a turf outline can't be mistaken for support/opposed.
// A turf's own colour where it has a valid one, else one of these by its id.
export const TURF_COLORS = ['#2b6cb0', '#7b3fa0', '#b5651d', '#1f7a6d', '#a0306a', '#4c5a8a'];
const hashIndex = (s, n) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % n; };
const isColor = (c) => typeof c === 'string' && c.length <= 20 && typeof CSS !== 'undefined' && CSS.supports?.('color', c);
export const turfColor = (t) => (isColor(t?.color) ? t.color : TURF_COLORS[hashIndex(t?.id || t?.name || '', TURF_COLORS.length)]);

// ── Marks ──
// Colours are [r, g, b] or [r, g, b, alpha]; fixed values, not theme tokens:
// the base map is what it is in either scheme. Rating colours never change
// (support green, undecided ochre, opposed red). "Not asked yet" is every
// mark on a fresh voter file, so it has to read on any base map: slate at
// 85% (5 to 1 or better on the light ones), and from zoom 14 every dot wears
// a white ring. Undecided's ochre is too light to read by itself on a light
// map; its darker edge is what reads (3 to 1 or better).
export const MARK = {
  support: [19, 138, 82],
  undecided: [232, 150, 12],
  opposed: [212, 60, 60],
  // imagery: over Satellite's dark roofs and trees, slate (or a pale wash)
  // disappears — "Not asked yet" is white with an ink edge, and every dot
  // wears its white ring at every zoom.
  unrated: { light: [45, 58, 84, 0.85], dark: [205, 216, 238, 0.55], imagery: [255, 255, 255, 0.95] },
  unratedPin: [77, 88, 110], // the same slate where it can't be see-through: a pin, a bubble's ring, the filter's dot
  undecidedEdge: { light: [160, 100, 0], dark: [232, 150, 12], imagery: [160, 100, 0] },
  ring: { light: [255, 255, 255, 0.95], dark: [20, 26, 38, 0.9], imagery: [255, 255, 255, 0.95] },
  edge: [22, 26, 46], // the ink edge of a white mark over imagery
};
// The theme dots, pins and the key draw in, by the look under them.
export const markTheme = (view) => (view === 'satellite' ? 'imagery' : view === 'dark' ? 'dark' : 'light');
export const css = ([r, g, b, a = 1]) => (a >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`);

// A dot's radius (CSS px) as drawn on a tile of whole zoom z, big enough
// close in to aim a finger at. The map stops at quarter zooms too, and
// between whole zooms the nearest zoom's tiles are stretched: on screen a
// dot is 0.7 to 1.4 times this — never under 2.5 px (dotOnScreen).
export const dotRadius = (z) => (z <= 14 ? 3.6 : z <= 15 ? 4.2 : z <= 16 ? 5.4 : 7);
export const dotOnScreen = (zoom) => dotRadius(Math.round(zoom)) * 2 ** (zoom - Math.round(zoom));
// From zoom 14 every dot wears a white ring (a tile's whole zoom).
export const ringedAt = (z) => z >= 14;

// ── The far-out picture ──
// A patch of the map, in degrees, for a whole zoom: CELL_PX screen pixels a
// side near the given latitude (Web Mercator) — a block or two.
export const CELL_PX = 12;
export const cellOf = (z, lat) => {
  const dlng = (CELL_PX * 360) / (256 * 2 ** z);
  const dlat = dlng * Math.cos((lat * Math.PI) / 180);
  return [Number(dlat.toFixed(7)), Number(dlng.toFixed(7))];
};

// /map/density's rows → one item per patch, keeping only the ratings the
// filter wants (keep(code) — '' is not rated yet): its corners (s, w, n2, e)
// and middle, its people (n), how many of them are rated and the band most
// of those are in, and how thickly people live there (per km²).
const KM_PER_DEGREE = 111.32;
export function cellsFrom(data, bandOfCode, keep = () => true) {
  if (!data?.cells?.length) return [];
  const [dlat, dlng] = data.cell;
  const by = new Map();
  for (const [y, x, r, n] of data.cells) {
    if (!keep(r)) continue;
    const k = `${y}:${x}`;
    let c = by.get(k);
    if (!c) {
      c = { s: y * dlat, w: x * dlng, n2: (y + 1) * dlat, e: (x + 1) * dlng, lat: (y + 0.5) * dlat, lng: (x + 0.5) * dlng, n: 0, rated: 0, support: 0, undecided: 0, opposed: 0 };
      by.set(k, c);
    }
    c.n += n;
    const band = r ? bandOfCode(r) : null;
    if (band && band !== 'unrated') { c.rated += n; c[band] += n; }
  }
  const out = [...by.values()];
  for (const c of out) {
    c.band = c.support >= c.opposed && c.support >= c.undecided ? 'support' : c.opposed >= c.undecided ? 'opposed' : 'undecided';
    c.per = c.n / (dlat * KM_PER_DEGREE * dlng * KM_PER_DEGREE * Math.cos((c.lat * Math.PI) / 180));
  }
  return out;
}

// A patch's colour. More people, stronger shade: from a slate that still
// reads on any light map (3 to 1) to ink — on the Dark look the other way,
// lighter for more. Where people there are rated it takes the colour of the
// band most of them are in, as far as the people there are in that band: a
// patch where a tenth have said yes stays nearly neutral, one where nearly
// everyone has is green (or ochre, or red); a patch split between yes and no
// says neither loudly, and one or two answers don't colour a block (a map
// of single answers reads as confetti). → [r, g, b, alpha]; the alpha is
// the same for every patch (CELL_ALPHA: the picture is one see-through
// sheet — mapDots.js draws it solid and fades the sheet).
const SHADE = {
  light: { few: [100, 110, 134], many: [22, 26, 46] },
  dark: { few: [128, 138, 165], many: [232, 237, 247] },
};
const FULL_PER_KM2 = 8000; // as strong as it gets: a block of towers
export const CELL_ALPHA = 0.92;
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
export const cellFill = (c, dark) => {
  const ramp = SHADE[dark ? 'dark' : 'light'];
  const s = Math.min(1, Math.sqrt(c.per / FULL_PER_KM2));
  const neutral = mix(ramp.few, ramp.many, s);
  const lead = c.rated ? c[c.band] : 0;
  if (!lead) return [...neutral, CELL_ALPHA];
  const band = mix(MARK[c.band], ramp.many, s * 0.35);
  return [...mix(neutral, band, (lead / c.n) ** 0.75 * Math.min(1, lead / 3)), CELL_ALPHA];
};

// ── Is the street map loading? ──
// Leaflet asks for a view's tiles in one go ('loading' … 'load'). When a view
// is done and most of its tiles failed, the street map isn't loading; so too
// when a view is six seconds old and not one tile has come (a host that never
// answers), or most of what has settled by then failed. A later view where
// most come says it is loading again. Map.jsx feeds it the layer's events;
// loaded and failed count every tile since the layer was added (the map's
// check shows them).
// One tile that never answers keeps Leaflet's go open, though, and the views
// moved to meanwhile are not asked about at all: so six seconds after each
// move Map.jsx looks at the screen itself (screen: the share of the screen's
// tiles, at the zoom the map is at, that are drawn), and with tiles still out
// and not one street drawn on it, it isn't loading — until a later look
// finds streets there again (the ones the phone kept: back over them the
// note goes by itself, as it does when the hosts refuse). A slow signal the
// other way: six seconds and not one tile, then they come, all but one — a
// look after that (Map.jsx: a second after a tile comes while it says "not
// loading") finds most of the screen drawn, and takes it back too, unless
// most of what settled failed.
// A street map can also load and still show no streets: a provider that
// answers every tile with the same notice picture (CARTO without a key,
// "API KEY REQUIRED"; a lapsed account; a block). notice() says so — found
// by the page's probe (tileProbe.js) — and it stays for this layer whatever
// the tiles do after; a new layer starts afresh. why: 'notice', 'failing'
// or null.
export const TILE_WAIT_MS = 6000;
export const tileHealth = () => {
  let ok = 0; let bad = 0;         // this view's tiles
  let loaded = 0; let failed = 0;
  let since = null;                // when this view's tiles were asked for; null once they are all in
  let down = false;
  let blank = false;               // down by a look at the screen, not by the tiles' own count
  let noticed = false;             // the provider sends a notice, not streets
  return {
    notice() { noticed = true; },
    batch(now) { ok = 0; bad = 0; since = now; },
    tile(good) { if (good) { ok += 1; loaded += 1; } else { bad += 1; failed += 1; } },
    done() { if (ok + bad) { down = bad > ok; blank = false; } since = null; },
    late(now) { if (since != null && now - since >= TILE_WAIT_MS) { down = ok === 0 || bad > ok; blank = false; } },
    screen(share) {
      if (since == null) return;
      if (!share) { down = true; blank = true; } else if (blank || (ok > 0 && bad <= ok && share > 0.5)) { down = false; blank = false; }
    },
    get: () => ({ loaded, failed, down: down || noticed, why: noticed ? 'notice' : down ? 'failing' : null }),
  };
};

// The look the map opens on when the person has picked none: Clean where
// the server offers it (only with the campaign's CARTO key), else Standard.
export const defaultLook = (views = []) => (views.some((v) => v.key === 'clean' && !v.fallback) ? 'clean' : 'standard');

// One tile of a street map: the one under a point at a zoom (the nearest
// whole zoom, never past the provider's last), its address filled in as the
// map fills it ({s} its first host, {r} the plain one). Before the map goes
// to its other provider by itself it asks that one for this tile, and goes
// only if it answers: with weak signal neither does, and going would leave
// undrawn the streets this phone kept (Map.jsx).
export const tileAt = (template, { lat, lng }, zoom, maxZoom = 19) => {
  const z = Math.max(0, Math.min(Math.round(zoom), maxZoom));
  const n = 2 ** z;
  const whole = (v) => Math.min(n - 1, Math.max(0, Math.floor(v)));
  const sin = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180);
  const x = whole(((((lng + 180) % 360) + 360) % 360 / 360) * n);
  const y = whole((0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * n);
  return String(template).replace(/\{s\}/g, 'a').replace(/\{z\}/g, z).replace(/\{x\}/g, x).replace(/\{y\}/g, y).replace(/\{r\}/g, '');
};

// Two tiles of one place, far apart in zoom: half a continent (zoom 3) and
// a few streets (zoom 15, or the provider's last). A real map never draws
// them the same; a notice is the same picture everywhere (tileProbe.js).
export const noticeTiles = (template, center, maxZoom = 19) => [tileAt(template, center, 3, maxZoom), tileAt(template, center, 15, maxZoom)];
// Two answers' bytes the same? → true or false, nothing else.
export const sameBytes = (a, b) => {
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a); const y = new Uint8Array(b);
  for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return false;
  return true;
};

// What the map does when its street map isn't loading (Map.jsx), from:
//   down      this look's street map isn't loading, and the phone says it has signal
//   onAuto    the map is on a look it went to by itself (or one tapped from
//             the note whose streets haven't come yet), not the person's pick
//   other     there is a street map from another provider (a campaign's own
//             provider, or Google's, has none)
//   asked     that one, asked for one tile: null (not yet), 'asking', 'yes'
//             (it answered) or 'no' (not in a few seconds)
//   switched  the map has gone to the other by itself once already this visit
// The streets a phone keeps are its pick's. With weak signal the phone says
// it is online and no tile host answers: going to the other provider would
// leave those streets undrawn, so nothing goes there unless it has just
// answered — and on a look the map went to by itself, not loading either is
// the signal: back to the pick.
//   'back'       to the person's own pick
//   'ask'        ask the other provider for one tile first
//   'switch'     go to it, once, and say so
//   'try-other'  "The street map isn’t loading", one tap to the other (it just answered)
//   'try-again'  "The street map isn’t loading", one tap to ask this one again
//   null         nothing to do or say (loading, or still asking)
export const streetMove = ({ down, onAuto, other, asked, switched }) => {
  if (!down) return null;
  if (onAuto) return 'back';
  if (!other) return 'try-again';
  if (!asked) return 'ask';
  if (asked === 'asking') return null;
  if (asked === 'yes') return switched ? 'try-other' : 'switch';
  return 'try-again';
};
// A look tapped from "The street map isn’t loading", once its streets come:
// 'pick' — the person's pick from then on (a look of the provider's own, such
// as Muted) — or 'visit' — a look the map turns to (a fallback: the other
// provider, the free map), which can never be a pick: it stays for the
// visit, as one the map went to by itself, and the pick is asked again
// every minute (Map.jsx). Made a pick, it would draw the pick's own tiles —
// the ones not loading.
export const tappedKeeps = (key, views = []) => ((views || []).some((v) => v.key === key && v.fallback) ? 'visit' : 'pick');

// Where a tile address points, in a word a person (or a screenshot) can
// read: its host — never the whole address, which may carry a key. '' for
// the server's own tiles (Google's, through the server).
export const tileHost = (url) => {
  try { return /^https?:/i.test(url || '') ? new URL(url.replace(/\{s\}\./g, '').replace(/\{[^}]*\}/g, 'x')).hostname : ''; } catch { return ''; }
};

// Which provider look is drawn, and which one the map turns to when its
// street map isn't loading (Map.jsx), from:
//   views     /api/map/config's looks; one may be a fallback (with Google
//             on: the free map, for while Google isn't answering)
//   viewPick  the person's saved pick ('clean' on nearly every phone)
//   drawnAuto the look the map went to by itself, or null
//   baseUrl   the campaign's standard tiles; muted: the Muted look
// A fallback is never a pick (nor found from one, nor offered in Show →
// Map): it is drawn only when the map went there by itself, and it is the
// first look turned to — Google's own looks share its server, so they are
// no way round it failing.
// → { providerView, otherLook, shadeAllowed, look }
//   shadeAllowed  false while a Google look is drawn: no Muted or Dark filter
//                 over Google's tiles (its imagery may not be altered)
//   look          the pick to draw: a saved Clean, Muted or Dark is the
//                 standard look while shades aren't allowed
export const isGoogleUrl = (url) => !tileHost(url) && /\/tiles\/\{z\}/.test(url || '');
const SHADE_PICKS = ['clean', 'muted', 'dark'];
export const pickLook = (args) => {
  const r = pickProvider(args);
  const shadeAllowed = !isGoogleUrl(r.providerView ? r.providerView.url : args.baseUrl);
  const look = !shadeAllowed && SHADE_PICKS.includes(args.viewPick) ? 'standard' : args.viewPick;
  return { ...r, shadeAllowed, look };
};

// Show → Map's list. While a Google look is drawn: the standard look,
// called by its own word (standardLabel: "Streets" for the roadmap), then
// Google's other types — never Muted or Dark. Otherwise the shades and the
// provider's looks, as before. A fallback is never offered.
export const mapLooks = ({ shades = [], views = [], standardLabel = null, shadeAllowed = true }) => {
  const others = views.filter((v) => !v.fallback);
  if (shadeAllowed) return [...shades, ...others];
  const standard = shades.find((x) => x.key === 'standard') || { key: 'standard', label: 'Standard' };
  return [{ ...standard, label: standardLabel || standard.label }, ...others];
};

// otherLooks: every look the map may turn to, in order (a provider's
// fallbacks: the other keyed provider, then the free map — the first that
// answers is the one gone to, Map.jsx); otherLook is the first.
const pickProvider = (args) => {
  const r = pickOne(args);
  return { ...r, otherLooks: r.otherLooks || (r.otherLook ? [r.otherLook] : []) };
};
const pickOne = ({ views = [], viewPick, drawnAuto = null, baseUrl = null, muted = null }) => {
  const look = drawnAuto || viewPick;
  const providerView = views.find((v) => v.key === look && (!v.fallback || v.key === drawnAuto)) || null;
  const fallbacks = views.filter((v) => v.fallback);
  if (providerView?.fallback) return { providerView, otherLook: null, otherLooks: [] };
  if (fallbacks.length) return { providerView, otherLook: fallbacks[0], otherLooks: fallbacks };
  const here = tileHost(providerView ? providerView.url : baseUrl);
  if (!here || !baseUrl) return { providerView, otherLook: null };
  if (providerView) return { providerView, otherLook: tileHost(baseUrl) && tileHost(baseUrl) !== here ? muted : null };
  return { providerView, otherLook: views.find((v) => !v.fallback && tileHost(v.url) && tileHost(v.url) !== here) || null };
};

// ── Each person's street map ──
// /api/map/config names every provider offered on this server (a key set
// for each: ext/offline) and the campaign's own (a manager's pick). Each
// person may switch on their own phone (Show → Map, kept on the phone for the
// campaign: mapQueries.js readProviderPref); a pick no longer offered is the
// campaign's again. An older server (or the copy one left on the phone) has
// no providers: its tiles as they came.
//   cfg   /api/map/config's answer; pick  the person's saved pick, or null
// → { key, tiles, views, standardLabel, google } — the shape the map reads
//   (google.tiles: Google is the map drawn, for its notice)
export const providerChoice = (cfg, pick) => {
  const list = Array.isArray(cfg?.providers) ? cfg.providers : [];
  const p = list.find((x) => x.key === pick) || list.find((x) => x.key === cfg?.provider) || list[0];
  if (!p) return { key: null, tiles: cfg?.tiles, views: cfg?.views, standardLabel: cfg?.standardLabel, google: cfg?.google };
  return { key: p.key, tiles: p.tiles, views: p.views, standardLabel: p.standardLabel, google: { ...(cfg.google || {}), tiles: p.key === 'google' } };
};
// Google's notice (components/GoogleNotice.jsx, Your profile) for this
// phone: { tiles, places } — tiles while Google can be drawn here, picked or
// turned to by itself while the pick isn't loading (a fallback of the pick).
export const googleNotice = (cfg, pick) => {
  const p = providerChoice(cfg, pick);
  if (!p.key) return p.google;
  return { ...p.google, tiles: p.google.tiles || (p.views || []).some((v) => v.fallback && v.key === 'google') };
};
// Show → Map's providers: only where there are two or more to switch between.
export const providerOptions = (cfg) => {
  const list = Array.isArray(cfg?.providers) ? cfg.providers : [];
  return list.length < 2 ? [] : list.map((p) => ({ key: p.key, label: p.label }));
};
// The first of the looks to turn to whose provider answers (ask(look) →
// Promise<boolean>, one tile each, in turn; one that throws is a no) — or null.
export const firstAnswering = async (looks, ask) => {
  for (const look of looks || []) {
    // eslint-disable-next-line no-await-in-loop
    if (await Promise.resolve().then(() => ask(look)).catch(() => false)) return look;
  }
  return null;
};

// The small maps' rule (the front page's, Activity's): over Google's tiles,
// the free map beside them (the fallback keyed 'free' — never Stadia's,
// which may be listed before it), else null; any other tiles as they are.
export const freeOverGoogle = (tiles, views = []) => {
  if (!tiles) return null;
  if (!isGoogleUrl(tiles.url)) return tiles;
  return (views || []).find((v) => v.fallback && v.key === 'free') || null;
};

// The front page's map (components/MapWindow.jsx): the look the Map would
// open on (the saved pick, else defaultLook), shade and all — but never
// Google's billed tiles: the front page is opened far more often than the
// Map, so over Google it draws the free map behind it (always offered with
// Google on: CARTO with the campaign's key, else OpenStreetMap), with that
// map's own credit.
//   views, baseTiles  /api/map/config's; savedPick the saved pick or null
// → { url, attribution, maxZoom, shade: 'muted' | 'dark' | null }, or null
//   while there are no tiles to draw yet
export const frontTiles = ({ views = [], baseTiles = null, savedPick = null }) => {
  const pick = savedPick ?? defaultLook(views);
  const { providerView } = pickProvider({ views, viewPick: pick, baseUrl: baseTiles?.url });
  const t = freeOverGoogle(providerView || baseTiles, views);
  if (!t?.url) return null;
  return { url: t.url, attribution: t.attribution, maxZoom: t.maxZoom, shade: pick === 'muted' || pick === 'dark' ? pick : null };
};

// "3:40 pm", on the reader's own clock: when a paused placing run tries
// again (always a time of day — it may be after midnight).
export const timeOfDay = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};

// A paused run still paused a minute past the time it was to try again:
// that try didn't run (the server's job runner was off, or the try failed
// for good) — nothing is coming, and saying "tries again at" a time gone
// by would be untrue.
export const RETRY_LATE_MS = 60_000;
export const retryLate = (iso, now = Date.now()) => {
  const at = Date.parse(iso);
  return Number.isFinite(at) && at < now - RETRY_LATE_MS;
};

// How often the map looks at the placing run (desk, while anyone waits for
// a pin): every few seconds while it runs; just after a paused run is due
// to try again; else now and then, to notice one started elsewhere (an
// import, another tab) — and a try that never came is no reason to ask
// every two seconds. → ms
export const placingPoll = (st, now = Date.now()) => {
  if (st?.state === 'running') return 4000;
  if (st?.state === 'paused' && st.retryAt && !retryLate(st.retryAt, now)) {
    return Math.min(60_000, Math.max(2000, Date.parse(st.retryAt) - now + 1500));
  }
  return 30_000;
};

// ── The map's check, for managers ──
// GET /api/map/check (ext/mapcheck) and what only the page knows, as lines to
// read — and to screenshot: each way a map can look empty has a line of its
// own, flagged (warn) when it applies.
//   c     the server's answer
//   page  { build, look, tilesFrom, tiles: { loaded, failed, down, why }, size: { x, y }, zoom, picture }
//         tilesFrom: the host the street map's tiles come from ('' for the
//         server's own) — said by the provider's name where it has one;
//         why 'notice': it sends a notice, not streets; picture: the address
//         of the tile under the map's middle (drawn under the line, as an
//         image — what this phone gets)
//   services  GET /api/map/check/services, asked apart (it waits on Google):
//         { state: 'pending' | 'error' | 'offline' | 'ok', data } — or
//         undefined: no service lines
//   → [{ key, label, value, note, warn }]
const enCA = (n) => Number(n || 0).toLocaleString('en-CA');
const PROVIDER = { 'basemaps.cartocdn.com': 'CARTO', 'tile.openstreetmap.org': 'OpenStreetMap', 'tiles.stadiamaps.com': 'Stadia Maps' };
// A service's trouble, as the note under its line: the plain words, then
// Google's own (shown as text, never markup), then the setup step.
const troubleNote = (p) => [p.plain, p.said ? `Google said: “${p.said}”` : null, p.fix ? `See Going live §5, ${p.fix}.` : null].filter(Boolean).join('\n');
const HOUR = 3_600_000;
// Settings on the server the map couldn't use, said where the street map
// service is named (the map draws the free tiles meanwhile).
const IGNORED = {
  google: 'GOOGLE_MAPS_TILES can’t be used — set it to 1, with GOOGLE_MAPS_SERVER_KEY',
  provider: 'The map provider setting (BASE_TILE_PROVIDER) isn’t known — use stadia',
  'carto-key': 'CARTO needs a key now — the CARTO key setting (BASE_TILE_CARTO_KEY)',
};
// The street map sends a notice, not streets: why, by provider.
export const NOTICE_CARTO = 'Every place gets the same picture. CARTO’s free map needs a key now: set the CARTO key setting (BASE_TILE_CARTO_KEY) in Render, or turn the Clean look off (BASE_TILE_CLEAN=off).';
export const NOTICE_OTHER = 'Every place gets the same picture — usually a message from the map’s provider about a key or an account. The picture is below.';
// One tile, drawn under the Street map line: what this phone gets.
export const PICTURE = {
  label: 'What this phone gets for the middle of the map:',
  alt: 'A piece of the street map, as this phone gets it',
  failed: 'No picture came back.',
};
const ignoredNote = (c) => (c.tiles.ignored || []).map((k) => IGNORED[k]).filter(Boolean).join('\n') || null;
const serviceLines = (services, clock, now, page) => {
  // A failed read isn't "nothing wrong": flagged, with the one way to ask again.
  if (services.state === 'error') {
    const o = { warn: true };
    return [['tilesvc', 'Street map service', 'Unavailable — tap Check again', o], ['lookupsvc', 'Map pins', 'Unavailable — tap Check again', o]];
  }
  const waiting = { pending: 'Checking…', offline: 'No signal — the check needs it' }[services.state];
  if (waiting) return [['tilesvc', 'Street map service', waiting, {}], ['lookupsvc', 'Map pins', waiting, {}]];
  const { tiles: t, lookup: l, suggest: g } = services.data;
  let tiles;
  if (!t.viaServer) {
    // The phones reach it straight: name the service the map actually drew
    // from ("CARTO (Clean)"), so a failing look and its service agree.
    const drawn = PROVIDER[page?.tilesFrom];
    const name = drawn && drawn !== t.provider ? `${drawn}${page.look ? ` (${page.look})` : ''}` : t.provider;
    tiles = [`${name} · straight to the phones`, { warn: Boolean(page?.tiles?.down || page?.tiles?.why === 'notice') }];
  }
  else if (!t.probe?.ok) tiles = [`Not working · ${t.provider}`, { note: t.probe ? troubleNote(t.probe) : null, warn: true }];
  else {
    const at = t.last ? Date.parse(t.last.at) : NaN;
    tiles = [`Working · ${t.provider}`, { note: now - at < HOUR ? `Failed at ${clock(t.last.at)}: ${t.last.plain}` : null }];
  }
  let lookup;
  if (l.provider === 'off') lookup = ['Turned off', {}];
  else if (l.probe?.ok) lookup = [`Working · ${l.provider}`, {}];
  else lookup = [`Not working · ${l.provider}`, { note: l.probe ? troubleNote(l.probe) : null, warn: true }];
  // Who suggests addresses as people type, when it isn't the service that
  // places the pins (Google Places once turned on; paused after Google
  // refused: its words and the step) — the sheet stays one screen otherwise.
  // An older server: no line.
  let suggest = null;
  if (!g || (g.provider === l.provider && !g.paused)) suggest = null;
  else if (g.provider === 'off') suggest = ['Turned off', {}];
  else if (g.paused) suggest = [`Not working · ${g.provider}`, { note: troubleNote(g.paused), warn: true }];
  else if (g.probe?.ok) suggest = [`Working · ${g.provider}`, {}];
  else suggest = [`Not working · ${g.provider}`, { note: g.probe ? troubleNote(g.probe) : null, warn: true }];
  return [['tilesvc', 'Street map service', ...tiles], ['lookupsvc', 'Map pins', ...lookup], ...(suggest ? [['suggestsvc', 'Address suggestions', ...suggest]] : [])];
};
// The placing run's last error, in plain words ("geocoder billing: Billing
// isn’t turned on…" → "Billing isn’t turned on…"; a bare "geocoder 403" stays).
const plainError = (e) => String(e).replace(/^geocoder (?:\d+ )?[a-z-]+: (?=\S)/, '');

export const checkLines = (c, page, { num = enCA, clock = (iso) => iso, now = Date.now(), services } = {}) => {
  const p = c.people;
  const g = c.placing;
  const lines = [];
  const add = (key, label, value, { note = null, warn = false } = {}) => lines.push({ key, label, value, note, warn: Boolean(warn) });

  add('file', 'On file', num(p.total));
  add('onmap', 'On the map', num(p.onMap));
  // Nobody is placed by guessing: no address, no pin — counted here.
  const why = [p.waiting ? `${num(p.waiting)} waiting for a pin` : null, p.noAddress ? `${num(p.noAddress)} with no address` : null].filter(Boolean);
  add('offmap', 'Not on map', `${num(p.waiting + p.noAddress)}${why.length ? ` — ${why.join(', ')}` : ''}`, { warn: p.waiting > 0 && p.waiting * 100 >= p.total });

  const placed = g.located + g.copied;
  const waiting = `${num(g.remaining)} ${g.remaining === 1 ? 'address' : 'addresses'} waiting`;
  let run;
  if (g.off) run = ['Turned off', { note: g.remaining ? `${waiting} — addresses are not looked up on this server; drop pins by hand` : null, warn: g.remaining > 0 }];
  else if (g.state === 'running') run = [`Running · ${num(placed)} of ${num(placed + g.missed + g.remaining)}`, {}];
  else if (g.state === 'paused') {
    // When it tries again by itself — or, long past that time, that it didn't
    // (and with no job runner on this server, nothing will).
    const why = `Address lookup isn’t answering${g.lastError ? ` (${plainError(g.lastError)})` : ''}`;
    if (!g.jobs) run = ['Paused', { note: `${why} — background jobs are off on this server; “Look up addresses” works while its page stays open`, warn: true }];
    else if (g.retryAt && retryLate(g.retryAt, now)) run = [`Paused — was due to try again at ${clock(g.retryAt)}`, { note: `${why} — its try didn’t run: tap “Not on map”, then “Try now”`, warn: true }];
    else run = [`Paused${g.retryAt ? ` — tries again at ${clock(g.retryAt)}` : ''}`, { note: why, warn: true }];
  }
  else if (g.remaining > 0 && !g.jobs) run = ['Not running', { note: `${waiting} — background jobs are off on this server; “Look up addresses” works while its page stays open`, warn: true }];
  else if (g.remaining > 0) run = [g.state === 'stopped' ? 'Stopped' : 'Not running', { note: `${waiting} — tap “Not on map”, then “Look up addresses”`, warn: true }];
  else run = ['Nothing waiting', {}];
  if (g.unmatched > 0) run[1].note = [run[1].note, `${num(g.unmatched)} couldn’t be matched — they need a pin by hand`].filter(Boolean).join(' · ');
  add('placing', 'Placing addresses', run[0], run[1]);

  // A campaign with no map area set (area.box is null): said, with who sets
  // it — a manager has no screen for it.
  if (!c.area.box) add('area', 'Map area', 'Not set', { note: 'Ask base.win to set your map area.', warn: true });
  else {
    const elsewhere = p.onMap > 0 && c.area.inside * 2 <= p.onMap;
    add('area', 'Outside your area', `${num(c.area.outside)} of the ${num(p.onMap)} on the map`, {
      note: elsewhere ? 'Most of the list is outside the area this campaign is set to — the map opens on the middle of the list' : null, warn: elsewhere,
    });
  }
  add('turfs', 'Turfs', num(c.turfs));

  const t = page.tiles || { loaded: 0, failed: 0, down: false };
  const provider = PROVIDER[page.tilesFrom] || page.tilesFrom || c.tiles.source;
  const from = [page.look, provider].filter(Boolean).join(' · ');
  const ignored = ignoredNote(c);
  const svc = services ? serviceLines(services, clock, now, page) : null;
  const picture = page.picture ? { src: page.picture, label: PICTURE.label, alt: PICTURE.alt, failed: PICTURE.failed } : null;
  if (t.why === 'notice') {
    add('tiles', 'Street map', `${from} — sends a notice, not streets`, { note: provider === 'CARTO' ? NOTICE_CARTO : NOTICE_OTHER, warn: true });
  } else {
    add('tiles', 'Street map', `${from} — ${t.down ? 'isn’t loading: ' : ''}${num(t.loaded)} loaded, ${num(t.failed)} failed`, {
      note: [(c.tiles.ignored || []).includes('url') ? 'The street map address set on the server was ignored' : null, svc ? null : ignored].filter(Boolean).join('\n') || null,
      warn: t.down || (!svc && Boolean(ignored)),
    });
  }
  // Full size, with its words, when the street map line is flagged; else a
  // small one beside the value (the check stays one screen on a phone).
  if (picture) { const line = lines[lines.length - 1]; line.picture = { ...picture, small: !line.warn }; }
  if (svc) {
    for (const [key, label, value, o] of svc) {
      // A setting the map couldn't use: flagged on the service line, with what to set.
      if (key === 'tilesvc' && ignored) add(key, label, value, { note: [o.note, ignored].filter(Boolean).join('\n'), warn: true });
      else add(key, label, value, o);
    }
  }

  const known = Boolean(page.build && c.build);
  add('build', 'This page', !known ? 'Not compared' : page.build === c.build ? 'Up to date' : 'Older than the server — reload it', {
    note: c.commit ? `Version ${c.commit}` : null, warn: known && page.build !== c.build,
  });

  const { x = 0, y = 0 } = page.size || {};
  const cramped = x < 200 || y < 200;
  add('screen', 'Map on screen', `${num(x)} × ${num(y)} px · zoom ${page.zoom ?? '—'}`, { note: cramped ? 'The map has almost no room on this screen' : null, warn: cramped });
  return lines;
};

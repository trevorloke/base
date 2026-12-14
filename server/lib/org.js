// What this base.win runs for: one organization per deployment. Each
// client gets its own services and database; the campaign's name, rules
// and place come from the environment, never from code:
//
//   BASE_ORG_NAME      the campaign ("Imagine Surrey"). Unset: the first
//                          sign-up names it. Once it's set up, screens say
//                          the campaign's own name, which a manager can
//                          change (Settings → Campaign; routes/auth.js)
//   BASE_JURISDICTION  bc-municipal (default) | bc-provincial | federal |
//                          none — which contribution-limit rules apply.
//                          none: no limit is checked (lib/cap.js), so an
//                          organization outside a B.C. election never
//                          gets B.C.'s by mistake
//   BASE_TZ            the campaign's time zone (default America/Vancouver)
//   BASE_CITY          the city addresses default to. Unset: none
//   BASE_PROVINCE      two letters, for geocoding (default BC)
//   BASE_GEO_BOUNDS    "lat,lng|lat,lng", the campaign's map area: where
//                          maps open and what address lookups lean to.
//                          Unset: no area — maps open wide, lookups lean nowhere
//   BASE_SLATES        "code:Label,code:Label" — the slates a gift can go
//                          to, each its own annual limit (shared/canvass.js)
//   BASE_CANDIDATES    "4A:Avendrel:Opposed — Avendrel supporter;…"
//                          — the opposed candidates a new rating scale starts
//                          with (shared/scale.js); the desk edits them after.
//                          "none" or unset: nobody
//   BASE_ENV           production | staging | demo — said at /api/health,
//                          and staging says Staging on every screen, so
//                          nobody mistakes one for another (lib/envname.js)
//   BASE_BRAND         base, or a preset's name — what the campaign
//                          starts from (lib/preset.js). Unset: base
// Where a setting above says "unset: none", a server with a preset
// (lib/preset.js) has the preset's own city, map area and starting list.
//
// On the demo, where every visitor has a private sample of their own
// (lib/demoguard.js), the name, rules, place and map area are the sample's:
// each reader below looks at the sample in scope first (lib/demoscope.js
// sandboxOver), and answers as written here when there is none. On a
// client's server and on staging there never is one.
//
// The first sign-up sets up the one workspace; everyone after joins by
// invite. (Workspaces are still scoped by id underneath — tests and dev can
// open sign-up again with BASE_OPEN_SIGNUP=1.)
import { setting } from '@base-win/shared/old-names';
import { SLATES } from '@base-win/shared/canvass';
import { preset, brandHas } from './preset.js';
import { ENV_NAMES, SAMPLE_ENVS, envName, onSampleEnv } from './envname.js';
import { sandboxOver } from './demoscope.js';

// A setting by its name, or its older name while that is the one set (shared/old-names.js); any other name as it is.
const str = (k) => String(setting(k) || '').trim();

// The rules a setting may name. cap_rules (db/schema.js) has no row for
// 'none' and never gets one, so lib/cap.js finds no limit for it and checks
// none: it never guesses a cap.
export const JURISDICTIONS = ['bc-municipal', 'bc-provincial', 'federal', 'none'];
export const orgName = () => sandboxOver()?.name || str('BASE_ORG_NAME') || null;
// A sample's rules have a name of their own (sample-<place>), taken only
// from the sample in scope: JURISDICTIONS is what a setting may say, and
// any other value means B.C. municipal.
export const jurisdiction = () => sandboxOver()?.jurisdiction
  || (JURISDICTIONS.includes(str('BASE_JURISDICTION')) ? str('BASE_JURISDICTION') : 'bc-municipal');
export const DEFAULT_TZ = 'America/Vancouver';
export const timeZone = () => {
  const tz = sandboxOver()?.tz || str('BASE_TZ') || DEFAULT_TZ;
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return tz; } catch { return DEFAULT_TZ; }
};
// "3:40 pm" on the campaign's clock (not the server's or the device's): the
// one way a Google pause's end time is said (ext/google, gmail, drive).
export const clockAt = (t) => new Date(t).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: timeZone() })
  .replace(/\./g, '').replace(/\s+/g, ' ');
// '' when no city is set (and the server's preset names none).
export const city = () => {
  const over = sandboxOver();
  return over && over.city != null ? String(over.city) : str('BASE_CITY') || preset().org.city;
};
export const province = () => (sandboxOver()?.region || str('BASE_PROVINCE') || 'BC').toUpperCase().slice(0, 2);
// The map area of the sample in scope, [south, west, north, east], or null.
const overBox = () => {
  const b = sandboxOver()?.box;
  return Array.isArray(b) && b.length === 4 && b.every((n) => Number.isFinite(n)) ? b : null;
};
// The map area as typed in BASE_GEO_BOUNDS, or null when it is unset or
// can't be read. A sample in scope answers with its own area, as it would
// have been typed.
export const geoBounds = () => (overBox() ? `${overBox()[0]},${overBox()[1]}|${overBox()[2]},${overBox()[3]}` : typedBounds());
const typedBounds = () => (/^-?\d+(\.\d+)?,-?\d+(\.\d+)?\|-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(str('BASE_GEO_BOUNDS'))
  ? str('BASE_GEO_BOUNDS') : null);
// The campaign's own area as numbers, [south, west, north, east], whichever
// corner was typed first (where the map opens; its check): the typed one,
// else the preset's, else null — a campaign with no area. Every caller
// takes null.
export const geoBox = () => {
  const typed = geoBounds();
  if (!typed) return preset().org.box ? [...preset().org.box] : null;
  const [a, b] = typed.split('|').map((pt) => pt.split(',').map(Number));
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
};
// The zoom a typed area opens at: the largest whole zoom, from 3 to 16, at
// which the whole box fits a view of 600 by 600 pixels (256-pixel web map
// tiles). A city of about 20 km opens at 11, a neighbourhood at 14.
const VIEW_PX = 600;
const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
export const zoomForBox = ([s, w, n, e]) => {
  // Pixels the box takes at zoom 0, across and down.
  const across = ((e - w) / 360) * 256;
  const down = ((mercY(n) - mercY(s)) / (2 * Math.PI)) * 256;
  const most = Math.max(across, down, 1e-9);
  return Math.max(3, Math.min(16, Math.floor(Math.log2(VIEW_PX / most))));
};
// Where the app's maps open: { centre: [lat, lng], zoom, bounds: [[south,
// west], [north, east]] } — worked out from a typed area, else the preset's
// own (its zoom as given), else null (the app opens wide and asks for the
// area to be set).
export const mapHome = () => {
  if (geoBounds()) {
    const [s, w, n, e] = geoBox();
    const mid = (a, b) => Number(((a + b) / 2).toFixed(5));
    const zoom = overBox() && Number.isInteger(sandboxOver().zoom) ? sandboxOver().zoom : zoomForBox([s, w, n, e]);
    return { centre: [mid(s, n), mid(w, e)], zoom, bounds: [[s, w], [n, e]] };
  }
  return preset().map || null;
};
// The environment's name, read exactly: "production", "staging" or "demo"
// (lib/envname.js). Unset or misspelled, a hosted server is production, so
// what staging and demo may do (the demo sign-in, the sample campaign and its
// reset) stays off. Only a developer's machine is "local".
export { ENV_NAMES, SAMPLE_ENVS, envName, onSampleEnv };

// Sign-up past first run: only when this is set (tests, local dev).
export const openSignupForced = () => setting('BASE_OPEN_SIGNUP') === '1';

// Sign-up once the campaign is set up: name is the campaign's own, as it is
// called now (routes/auth.js reads it), not necessarily BASE_ORG_NAME.
export const setupClosedMessage = (name) => `base.win is already set up for ${name || orgName() || 'this campaign'} — ask a manager to invite you.`;

// What the app is told about this deployment (GET /api/auth/setup and /me).
// features: what this server's preset brings (the membership form, the
// sample data) — none for most campaigns. map: where maps open, or null.
const FEATURES = ['membership', 'sample'];
// For a sample in scope (the demo): its own slates of the ones this server
// takes, its currency and locale, and what the demo's bar shows (demo).
export const orgOut = () => {
  const out = {
    name: orgName(), jurisdiction: jurisdiction(), tz: timeZone(), city: city(), province: province(),
    slates: SLATES, env: envName(), features: FEATURES.filter((f) => brandHas(f)), map: mapHome(),
  };
  const over = sandboxOver();
  if (!over) return out;
  if (Array.isArray(over.slates)) {
    const mine = over.slates.filter((s) => SLATES.some((x) => x.code === s?.code)).map((s) => ({ code: s.code, label: String(s.label || s.code) }));
    if (mine.length) out.slates = mine;
  }
  out.currency = over.currency || 'CAD';
  out.locale = over.locale || 'en-CA';
  out.demo = { kind: null, place: null, label: null, endsAt: null, start: null, tryThis: [], areasOff: [], ...(over.demo || {}) };
  return out;
};

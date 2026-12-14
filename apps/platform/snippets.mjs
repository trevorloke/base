// What the New campaign wizard hands the owner to paste (spec §6.5): the
// .env block for Render's "Add from .env", and (for us) a render.yaml
// block. Built from the campaign's own values only: never staging's sample,
// demo or frame settings, its made-up opponents or its map area, and never
// a secret (the two random values are made in the browser).
import { settingNames } from '../../shared/old-names.js';

// The campaign server's own rules (server/lib/org.js JURISDICTIONS; a test
// keeps the two lists the same). none: the server checks no contribution
// limit, so an organization outside a B.C. election is never held to B.C.'s.
export const JURISDICTIONS = ['bc-municipal', 'bc-provincial', 'federal', 'none'];
export const RULE_WORDS = { 'bc-municipal': 'B.C. municipal', 'bc-provincial': 'B.C. provincial', federal: 'Federal', none: 'Contribution limits aren’t checked' };
export const PROVINCES = [
  ['BC', 'British Columbia', 'America/Vancouver'], ['AB', 'Alberta', 'America/Edmonton'], ['SK', 'Saskatchewan', 'America/Regina'],
  ['MB', 'Manitoba', 'America/Winnipeg'], ['ON', 'Ontario', 'America/Toronto'], ['QC', 'Quebec', 'America/Toronto'],
  ['NB', 'New Brunswick', 'America/Halifax'], ['NS', 'Nova Scotia', 'America/Halifax'], ['PE', 'Prince Edward Island', 'America/Halifax'],
  ['NL', 'Newfoundland and Labrador', 'America/St_Johns'], ['YT', 'Yukon', 'America/Whitehorse'],
  ['NT', 'Northwest Territories', 'America/Yellowknife'], ['NU', 'Nunavut', 'America/Iqaluit'],
];
export const TIME_ZONES = [...new Set(PROVINCES.map((p) => p[2]))];
export const tzFor = (province) => PROVINCES.find((p) => p[0] === province)?.[2] || 'America/Vancouver';
export const RACES = [['council', 'City council'], ['school_board', 'School board']];
// The only keys a campaign's saved values may have (no secrets, no people).
// bounds is the map area: "lat,lng|lat,lng", south-west corner then north-east.
export const VALUE_KEYS = ['city', 'province', 'rules', 'tz', 'races', 'bounds'];
export const pickValues = (v) => Object.fromEntries(VALUE_KEYS.filter((k) => v[k] != null).map((k) => [k, v[k]]));
// Every value the blocks below are made from is there. A campaign added
// when it was already running has none: its settings live in Render.
export const hasValues = (values) => VALUE_KEYS.every((k) => (Array.isArray(values?.[k]) ? values[k].length : values?.[k]));

// One corner as typed or pasted from a map ("49.123456, -122.654321") →
// [lat, lng] to five places (about a metre), or null.
export const parseCorner = (text) => {
  const m = /^\s*\(?\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*\)?\s*$/.exec(String(text ?? ''));
  if (!m) return null;
  const [lat, lng] = [Number(m[1]), Number(m[2])].map((n) => Math.round(n * 1e5) / 1e5);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null;
};
// The map area from its two corners → { bounds } (the campaign server's
// BASE_GEO_BOUNDS, server/lib/org.js geoBounds) or { problem }.
export const mapBounds = (swText, neText) => {
  const sw = parseCorner(swText);
  if (!sw) return { problem: 'Type the south-west corner as two numbers with a comma between, like 50.6, -120.5.' };
  const ne = parseCorner(neText);
  if (!ne) return { problem: 'Type the north-east corner as two numbers with a comma between, like 50.8, -120.2.' };
  if (!(sw[0] < ne[0] && sw[1] < ne[1])) return { problem: 'The first corner must be south-west of the second: lower on the map and further left.' };
  return { bounds: `${sw.join(',')}|${ne.join(',')}` };
};

// A value inside double quotes on one line: no quotes, backslashes or breaks.
const flat = (s) => String(s ?? '').replace(/["\\\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
const slates = (races = []) => RACES.filter(([code]) => races.includes(code)).map(([code, words]) => `${code}:${words}`).join(',');

// The .env block. The two random lines are left empty here: the page's
// script fills them in the browser (the server never sees them).
// → [{ key, value, random? }]
export const envLines = ({ name, display, values, publicKey = '' }) => [
  { key: 'NODE_ENV', value: 'production' },
  { key: 'BASE_ENV', value: 'production' },
  { key: 'BASE_PUBLIC_URL', value: `https://${name}.base.win` },
  { key: 'BASE_BRAND', value: 'base' },
  { key: 'BASE_ORG_NAME', value: `"${flat(display)}"` },
  { key: 'BASE_JURISDICTION', value: values.rules },
  { key: 'BASE_PROVINCE', value: values.province },
  { key: 'BASE_TZ', value: values.tz },
  { key: 'BASE_CITY', value: `"${flat(values.city)}"` },
  { key: 'BASE_SLATES', value: `"${slates(values.races)}"` },
  { key: 'BASE_GEO_BOUNDS', value: values.bounds },
  // No opponents on the rating scale until the campaign adds its own.
  { key: 'BASE_CANDIDATES', value: 'none' },
  { key: 'BASE_PLATFORM_PUBKEY', value: publicKey },
  { key: 'BASE_TWO_STEP_KEY', value: '', random: true },
  { key: 'GOOGLE_TOKEN_KEY', value: '', random: true },
];
export const envText = (opts) => envLines(opts).map((l) => `${l.key}=${l.value}`).join('\n');
// The same settings for Render's creating call (stage 2, Make it in
// Render): each value as it is, without the .env block's quotes; the two
// random keys made by Render itself (generateValue), so their values never
// reach the control centre. No database address here: render-api.mjs adds
// the new database's own, and nothing else is ever added.
// → [{ key, value } | { key, generateValue: true }]
export const serviceSettings = (opts) => envLines(opts).map((l) => (l.random ? { key: l.key, generateValue: true } : { key: l.key, value: String(l.value ?? '').replace(/^"(.*)"$/, '$1') }));

// Never in a block made here: staging's sample, demo and frame settings.
// (The map area and the opponents are written above from the campaign's
// own values, never from the sample's: its Vancouver box and its made-up
// names appear nowhere in this file.) Each by its name today and its older
// name (shared/old-names.js).
export const DENY = ['BASE_SAMPLE', 'BASE_SAMPLE_RESET', 'BASE_DEMO_EMAIL', 'BASE_FRAME_HOSTS'].flatMap(settingNames);
// Pasted or made by Render, never written here with a value. Blocks made
// here name them by their names today; either spelling is kept out of the
// value lines.
const SECRET = { BASE_PLATFORM_PUBKEY: 'sync', BASE_TWO_STEP_KEY: 'generate', GOOGLE_TOKEN_KEY: 'generate' };
const SECRET_NAMES = Object.keys(SECRET).flatMap(settingNames);
// The production block's services, asked for later in the app's Settings.
const LATER = ['RESEND_API_KEY', 'MAIL_FROM', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'GOOGLE_MAPS_SERVER_KEY', 'GOOGLE_TRANSLATE_KEY',
  'GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_PICKER_KEY', 'GOOGLE_CLOUD_PROJECT_NUMBER'];

// For us: the same campaign as a render.yaml service and database, made
// from the production block's shape. Like base-win's block, the client's
// own settings are sync: false, each value shown after its # to set once on
// the service in Render: a fixed value would be written over at every
// Blueprint sync, and the release-settings check refuses it
// (server/test/release-safety.js FIXED_OK). Only NODE_ENV and BASE_ENV,
// the same on every client, are fixed. The database has ipAllowList: [],
// as render.yaml's do and as the control centre makes one: without it Render
// lets outside addresses connect.
export const renderSnippet = ({ name, display, values }) => {
  const env = [];
  const add = (key, body, shown) => env.push(`      - key: ${shown == null ? key : `${key.padEnd(24)}# ${shown}`}`, ...body.map((l) => `        ${l}`));
  add('NODE_ENV', ['value: production']);
  add('BASE_ENV', ['value: production']);
  add('DATABASE_URL', ['fromDatabase:', `  name: base-win-${name}-db`, '  property: connectionString']);
  for (const l of envLines({ name, display, values })) {
    if (['NODE_ENV', 'BASE_ENV'].includes(l.key) || DENY.includes(l.key)) continue;
    if (SECRET_NAMES.includes(l.key)) continue;
    add(l.key, ['sync: false'], flat(l.value.replace(/^"|"$/g, '')));
  }
  for (const [key, how] of Object.entries(SECRET)) add(key, [how === 'sync' ? 'sync: false' : 'generateValue: true']);
  for (const key of LATER) add(key, ['sync: false']);
  return [
    '  # services:',
    '  - type: web',
    `    name: base-win-${name}`,
    '    runtime: docker',
    '    plan: starter',
    '    region: oregon',
    '    branch: production',
    '    dockerfilePath: ./Dockerfile',
    '    dockerContext: .',
    '    healthCheckPath: /api/health',
    '    autoDeploy: true',
    '    envVars:',
    ...env,
    '  # databases:',
    `  - name: base-win-${name}-db`,
    '    plan: basic-1gb',
    '    region: oregon',
    '    postgresMajorVersion: "16"',
    '    ipAllowList: []',
  ].join('\n');
};

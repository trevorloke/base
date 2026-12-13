// What a client's server (production), staging and the demo as it is today
// (one shared sample) say about themselves, taken for
// server/test/demo-unchanged.test.js: the values recorded in
// demo-snapshot.json were written by this file on main before the demo's
// sandbox mode was added (node server/test/demo-snapshot.mjs --write), and
// the test takes them again and compares. Nothing here is in that mode.
//
// What is recorded never depends on where the repository sits on a disk:
// the preset holds the address of its own folder, and the folder's place
// is taken out before the preset is hashed (the test checks the file holds
// no path).
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serviceBlock } from './sample-prints.js';

// The four servers looked at: a client's with no preset, the client whose
// preset this repository holds, and staging and today's demo as render.yaml
// sets them.
export const CASES = {
  'production, base': { BASE_ENV: 'production', BASE_BRAND: 'base', BASE_ORG_NAME: 'Harbour Example Campaign', BASE_TZ: 'America/Toronto', BASE_CITY: 'Sampleton', BASE_PROVINCE: 'ON', BASE_GEO_BOUNDS: '43.6,-79.5|43.8,-79.2', BASE_JURISDICTION: 'federal' },
  'production, preset': { BASE_ENV: 'production', BASE_BRAND: 'imagine-surrey' },
  staging: (() => { const b = serviceBlock('base-win-staging'); delete b.NODE_ENV; delete b.BASE_SAMPLE; return b; })(),
  // render.yaml's demo block, by the name it is being switched to (BASE_ENV=demo).
  'the demo as it is today': (() => { const b = serviceBlock('base-win-demo'); delete b.NODE_ENV; delete b.BASE_SAMPLE; delete b.DEMO_SANDBOXES; return { ...b, BASE_ENV: 'demo' }; })(),
};
export const SETTINGS = ['BASE_ENV', 'BASE_BRAND', 'BASE_ORG_NAME', 'BASE_TZ', 'BASE_CITY', 'BASE_PROVINCE', 'BASE_GEO_BOUNDS', 'BASE_JURISDICTION', 'BASE_CANDIDATES',
  'BASE_FRAME_HOSTS', 'BASE_DEMO_EMAIL', 'BASE_SAMPLE', 'BASE_SAMPLE_RESET', 'BASE_PUBLIC_URL', 'BASE_OPEN_SIGNUP', 'DEMO_SANDBOXES', 'NODE_ENV', 'RENDER'];
// Where this repository sits, as a file address and as a path: taken out of
// what is hashed, so the same code gives the same hash in any folder.
const ROOT_URL = new URL('../../', import.meta.url).href;
const ROOT_PATH = fileURLToPath(ROOT_URL);
export const noRoot = (text) => String(text).split(ROOT_URL).join('repo:/').split(ROOT_PATH).join('repo:/');
const sha = (v) => createHash('sha256').update(noRoot(JSON.stringify(v))).digest('hex');
const HEADERS = ['x-frame-options', 'content-security-policy', 'x-content-type-options', 'referrer-policy'];
const headersOf = (res) => Object.fromEntries(HEADERS.map((h) => [h, res.headers.get(h)]));

// One case, on the server as it is set now (the caller sets the settings
// and gives a fresh database).
export const take = async ({ app, orgOut, preset }) => {
  const health = await app.request('/api/health');
  const setup = await app.request('/api/auth/setup');
  // The demo's door: a 404 on a client's server, the sign-in with no password on staging.
  const door = await app.request('/api/auth/demo');
  return {
    orgOut: orgOut(),
    preset: sha(preset()),
    presetKeys: Object.keys(preset()).sort(),
    setup: await setup.json(),
    healthKeys: Object.keys(await health.json()).sort(),
    healthHeaders: headersOf(health),
    door: door.status,
    doorHeaders: headersOf(door),
  };
};

if (process.argv.includes('--write')) {
  const out = {};
  const kept = { ...process.env };
  process.env.BASE_OPEN_SIGNUP = '1';
  const { freshDb } = await import('./helpers.js');
  const { app } = await import('../index.js');
  const { orgOut } = await import('../lib/org.js');
  const { preset } = await import('../lib/preset.js');
  for (const [name, settings] of Object.entries(CASES)) {
    for (const k of SETTINGS) delete process.env[k];
    Object.assign(process.env, settings);
    await freshDb();
    out[name] = await take({ app, orgOut, preset });
  }
  writeFileSync(fileURLToPath(new URL('./demo-snapshot.json', import.meta.url)), `${JSON.stringify(out, null, 2)}\n`);
  process.env = kept;
  console.log(`written: ${Object.keys(out).join(', ')}`);
  process.exit(0);
}

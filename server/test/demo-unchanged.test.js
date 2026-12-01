// Nothing changed for a client's server or for staging when the demo's
// scope and gate were added (DEMO.md 6.1): what each says about itself
// (orgOut, the preset, /api/auth/setup, the fields of /api/health, the
// security headers, the demo's door) is what was recorded on main before
// (demo-snapshot.json, written there by demo-snapshot.mjs --write), with
// and without the demo's switch typed on it by mistake.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CASES, SETTINGS, take } from './demo-snapshot.mjs';

const { freshDb, fromNothing } = await import('./helpers.js');
const { app } = await import('../index.js');
const { demoOn, lockDemo, _unlockDemoForTest } = await import('../lib/demoguard.js');
const org = await import('../lib/org.js');
const { preset } = await import('../lib/preset.js');

let kept; let db;
beforeEach(async () => {
  kept = Object.fromEntries(SETTINGS.map((k) => [k, process.env[k]]));
  db = await freshDb();
  await fromNothing(db);
});
afterEach(() => {
  _unlockDemoForTest();
  for (const k of SETTINGS) { if (kept[k] === undefined) delete process.env[k]; else process.env[k] = kept[k]; }
});

const RECORDED = JSON.parse(readFileSync(new URL('./demo-snapshot.json', import.meta.url), 'utf8'));
for (const [name, settings] of Object.entries(CASES)) {
  test(`unchanged since before the demo’s scope — ${name}: orgOut, the preset, /api/auth/setup, /api/health’s fields, the headers`, async () => {
    for (const k of SETTINGS) delete process.env[k];
    Object.assign(process.env, settings, { BASE_OPEN_SIGNUP: '1' });
    // Even with the demo's switch typed on it by mistake.
    for (const mistake of [false, true]) {
      if (mistake) process.env.DEMO_SANDBOXES = 'on';
      assert.equal(await lockDemo(db), null);
      assert.equal(demoOn(), false);
      assert.deepEqual(await take({ app, orgOut: org.orgOut, preset }), RECORDED[name], mistake ? 'with DEMO_SANDBOXES=on' : undefined);
    }
  });
}

// A ready server, as a process: set up by one signed call, then started
// again with Render's settings only. The address, name and place it was
// given come back from its own database before it answers anyone, Render's
// own value still wins, and the start-up log names the settings, never a
// value (server/index.js, lib/adopted.js, routes/bootstrap.js).
//
// This starts the real server (node server/index.js) on a built-in
// database in a folder of its own, kept between the starts.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OLD_SETTINGS, settingNames } from '../../shared/old-names.js';
import { ADOPTABLE } from '../lib/adopted.js';
import { BOOT_PREFIX } from '../lib/platformtoken.js';
import { signRequest } from './platform-token-sign.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PV = JSON.parse(readFileSync(new URL('./platform-token-vector.json', import.meta.url), 'utf8'));
const BODY = PV.cases.find((c) => c.name === 'boot').body;
const DATA = mkdtempSync(join(tmpdir(), 'base-win-adopted-boot-'));
after(() => rmSync(DATA, { recursive: true, force: true }));

const freePort = () => new Promise((ok, no) => {
  const s = createServer();
  s.once('error', no);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
// The host's own settings cleared, under every name: each start names only its own.
const CLEARED = ['NODE_TEST_CONTEXT', 'DATABASE_URL', 'RENDER', 'RENDER_EXTERNAL_URL', 'BASE_PATH', 'NODE_ENV', 'BOOTSTRAP_FROM', 'BOOTSTRAP_SECRET',
  ...Object.keys(OLD_SETTINGS).flatMap(settingNames)];

// Start the server on the kept folder, do what is asked at its own
// address, stop it; → what it said, and what was asked.
const run = async (extra, work) => {
  const port = await freePort();
  const own = `http://127.0.0.1:${port}`;
  const env = { ...process.env };
  for (const k of CLEARED) delete env[k];
  Object.assign(env, {
    PORT: String(port), BASE_ENV: 'production', BASE_BRAND: 'base', BASE_DATA: DATA, BASE_JOBS: 'off', BASE_SECURE_COOKIES: '0',
    BOOTSTRAP_FROM: 'platform', BASE_PLATFORM_PUBKEY: PV.publicKey, BASE_OWN_URL: own,
  }, extra);
  const child = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const exited = new Promise((ok) => child.on('exit', (code) => ok(code)));
  const listening = new Promise((ok) => {
    child.stdout.on('data', (d) => { out += d; if (new RegExp(` on :${port}\\b`).test(out)) ok(true); });
  });
  const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
  try {
    const up = await Promise.race([listening, exited.then(() => false)]);
    assert.ok(up, `the server started: ${err.slice(-400)}`);
    const health = async () => (await fetch(`${own}/api/health`)).json();
    const got = await work({ own, health });
    child.kill('SIGTERM');
    await exited;
    return { out, err, got };
  } finally {
    clearTimeout(timer);
    child.kill('SIGKILL');
  }
};

test('set up by one signed call, then started again with Render\'s settings only: the place comes back before anyone is answered', async () => {
  // A ready server: no address, place or time zone of its own.
  const first = await run({}, async ({ own, health }) => {
    const before = await health();
    assert.deepEqual([before.bootstrap, before.adopted, before.campaignMade, before.address], ['signed', [], false, null]);
    const { token } = signRequest({ signingKey: PV.signingKey, prefix: BOOT_PREFIX, aud: own, method: 'POST', path: '/api/ops/bootstrap', body: BODY });
    const res = await fetch(`${own}/api/ops/bootstrap`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-base-token': token }, body: BODY });
    const made = await res.json();
    assert.equal(res.status, 200, JSON.stringify(made));
    assert.match(made.sign_in_url, /^https:\/\/jane-for-council\.base\.win\/reset#t=[0-9a-f]{64}$/);
    // Taken at once: no restart.
    const now = await health();
    assert.deepEqual([now.adopted, now.campaignMade, now.address, now.organization], [[...ADOPTABLE], true, 'https://jane-for-council.base.win', 'Jane for Council — Squamish']);
    return made;
  });
  assert.equal(first.got.ok, true);

  // Started again with Render's settings only: taken from its own database.
  const again = await run({}, async ({ health }) => health());
  assert.match(again.out, new RegExp(`settings kept in this server's database, in use: ${ADOPTABLE.join(', ')}`));
  assert.deepEqual([again.got.adopted, again.got.address, again.got.organization, again.got.campaignMade], [[...ADOPTABLE], 'https://jane-for-council.base.win', 'Jane for Council — Squamish', true]);
  // Before the start-up notes read it: no warning that the address is missing.
  assert.doesNotMatch(again.out + again.err, /BASE_PUBLIC_URL is not set/);

  // Render's own value wins, and the log names it.
  const render = await run({ BASE_TZ: 'America/Edmonton' }, async ({ health }) => health());
  assert.match(render.err, /Render's own value is used for BASE_TZ, not the one kept in this server's database/);
  assert.deepEqual(render.got.adopted, ADOPTABLE.filter((n) => n !== 'BASE_TZ'));
  // Names only, never a value, in any start's log.
  for (const said of [first, again, render]) {
    for (const value of ['jane-for-council', 'Squamish', 'America/Vancouver', 'bc-municipal']) {
      assert.ok(!(said.out + said.err).includes(value), `${value} in the log`);
    }
  }
});

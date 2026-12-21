// Passkeys end to end, in Chromium with its built-in pretend authenticator
// (a "virtual authenticator": a passkey made and used with real signatures,
// the device's unlock always yes). A manager signs up, adds a passkey on
// Your profile (the password again), signs out, and signs in with
// "Sign in with a passkey" alone; then removes it, and the same passkey no
// longer signs in. At 1440x900 and 390x844.
//
// It starts its own server on PORT (default 5840) at http://localhost
// (passkeys need a name, never a bare IP). Build the web app first.
//
//   SHOTS=/tmp/passkeys [PORT=5840] node e2e-passkeys.mjs
import { launchChromium } from './scripts/e2e-browser.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { bothNames } from './shared/old-names.js';

if (bothNames('BASE_BRAND').every((k) => process.env[k] === undefined)) process.env.BASE_BRAND = 'imagine-surrey';
const SHOTS = process.env.SHOTS || '/tmp/base-win-passkeys';
mkdirSync(SHOTS, { recursive: true });
const PORT = Number(process.env.PORT) || 5840;
const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'surrey-forward-2026';
const tag = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, cond, detail = '') => { if (cond) console.log(`  ✓ ${name}`); else { failed += 1; console.log(`  ✗ ${name} ${detail}`); } };

const child = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, BASE_OPEN_SIGNUP: '1', BASE_DATA: 'memory', PORT: String(PORT), BASE_PUBLIC_URL: BASE, BASE_BOOKCHECK: 'off' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (d) => { log += d; });
child.stderr.on('data', (d) => { log += d; });
for (let i = 0; i < 100; i += 1) {
  if (child.exitCode !== null) break;
  try { if ((await fetch(`${BASE}/api/health`)).status < 500) break; } catch { /* starting */ }
  await sleep(200);
}

const browser = await launchChromium();
try {
  for (const [label, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    console.log(label);
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    const email = `rae.${label}.${tag}@example.org`;
    const r = await page.request.post(`${BASE}/api/auth/signup`, {
      headers: { origin: BASE },
      data: { name: 'Rae Example', email, password: PASSWORD, workspaceName: `Passkeys ${label}`, jurisdiction: 'bc-municipal' },
    });
    check('signed up', r.ok(), String(r.status()));

    await page.goto(`${BASE}/profile`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Passkeys' }).waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: 'Add a passkey' }).click();
    await page.fill('#pk-password', PASSWORD);
    await page.fill('#pk-name', 'Rae’s laptop');
    await page.screenshot({ path: `${SHOTS}/${label}-1-add.png`, fullPage: true });
    await page.locator('form.ts-form button[type="submit"]').click();
    await page.getByText('Passkey added.').waitFor({ timeout: 10000 });
    check('added on Your profile', await page.getByText('Rae’s laptop').count() === 1);
    await page.screenshot({ path: `${SHOTS}/${label}-2-added.png`, fullPage: true });

    // Signed out: the cookie gone, the passkey still on the device.
    await ctx.clearCookies();
    await page.goto(`${BASE}/login?stay=1`, { waitUntil: 'domcontentloaded' });
    const btn = page.getByRole('button', { name: 'Sign in with a passkey' });
    await btn.waitFor({ timeout: 10000 });
    await page.screenshot({ path: `${SHOTS}/${label}-3-login.png`, fullPage: true });
    await btn.click();
    await page.waitForURL((u) => !u.pathname.endsWith('/login'), { timeout: 10000 });
    const me = await page.request.get(`${BASE}/api/auth/me`);
    check('signed in with the passkey alone', me.status() === 200 && (await me.json()).user.email === email);

    // Removed: the device still offers it, and the server says no.
    await page.goto(`${BASE}/profile`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Remove Rae’s laptop' }).click();
    await page.getByText('Removed.').waitFor({ timeout: 10000 });
    await ctx.clearCookies();
    await page.goto(`${BASE}/login?stay=1`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await page.locator('.error').waitFor({ timeout: 10000 });
    check('a removed passkey signs nobody in', (await page.request.get(`${BASE}/api/auth/me`)).status() === 401);
    await page.screenshot({ path: `${SHOTS}/${label}-4-removed.png`, fullPage: true });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check('no sideways scroll', !wide);
    check('no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
} finally {
  await browser.close();
  child.kill('SIGTERM');
}
if (failed) { console.log(`${failed} failed\n${log.slice(-1500)}`); process.exit(1); }
console.log('passkeys: all passed');

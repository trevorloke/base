// The walk of the live staging site (GATE.md 3.2). The e2e-*.mjs suites
// prove the code on a local server; this proves the deployed service: the
// Docker image, Render's Postgres, the real addresses, the map and the
// service worker over https.
//
//   node scripts/staging-walk.mjs https://staging.base.win
//
// It enters by the demo's own door (as scripts/staging-check.mjs does) and,
// at 1280 px and again at 390 px, walks:
//   1. Today loads with no page error and no request answering 5xx.
//   2. Path to win shows numbers, not "Counting…", within 20 s.
//   3. Activity is not stuck on "Loading…" after 20 s.
//   4. People lists 320 or more, and a person opens.
//   5. The map draws turfs and doors.
//   6. Shifts and the Calendar list at least one shift to come.
//   7. Money opens; Website opens, and /site/ answers 200.
//   8. The field app (/) registers its service worker; the manifest answers.
//   9. At 390 px, no page is wider than the screen.
// (Steps 10 and 11, the switches and What's new, join when shared/features.js
// and shared/whatsnew.json exist: GATE G3 and G4.)
// Each step prints PASS or FAIL and its name, never a value from a page. It
// writes nothing on staging apart from the door's own sign-in. Screenshots
// of failed steps go to SHOTS (default /tmp/staging-walk). The last line is
//   RESULT {"sha":"<40 hex or null>","commit":"<7>","passed":n,"total":m}
// which .github/workflows/staging-suite.yml turns into the commit status
// staging-suite. e2e-staging-walk.mjs runs it against a local staging.
import { chromium } from 'playwright-core';
import { mkdirSync, existsSync } from 'node:fs';

const base = String(process.argv[2] || '').replace(/\/+$/, '');
if (!/^https?:\/\/[^/]+$/.test(base)) {
  console.error('usage: node scripts/staging-walk.mjs https://staging.base.win');
  process.exit(2);
}
const SHOTS = process.env.SHOTS || '/tmp/staging-walk';
mkdirSync(SHOTS, { recursive: true });
const WAIT = Number(process.env.WALK_WAIT_MS) || 20_000;
// A browser given by path (BASE_CHROMIUM), else the one Playwright installed.
const executablePath = process.env.BASE_CHROMIUM && existsSync(process.env.BASE_CHROMIUM) ? process.env.BASE_CHROMIUM : undefined;

let passed = 0;
let total = 0;
const step = (name, ok) => {
  total += 1;
  if (ok) passed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  return ok;
};
const health = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(20_000) }).then((r) => r.json()).catch(() => ({}));
console.log(`staging: commit ${health.commit || 'unknown'}, env ${health.env || 'unknown'}`);
const result = () => {
  const sha = /^[0-9a-f]{40}$/.test(health.sha || '') ? health.sha : null;
  const commit = /^[0-9a-f]{7}$/.test(health.commit || '') ? health.commit : null;
  console.log(`RESULT ${JSON.stringify({ sha, commit, passed, total })}`);
};

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const sizes = [
  { label: '1280', viewport: { width: 1280, height: 900 } },
  { label: '390', viewport: { width: 390, height: 844 }, phone: true },
];
try {
  for (const size of sizes) {
    const ctx = await browser.newContext({ viewport: size.viewport, timezoneId: 'America/Vancouver', ...(size.phone ? { isMobile: true, hasTouch: true } : {}) });
    const page = await ctx.newPage();
    const errors = [];
    const bad = [];
    page.on('pageerror', () => errors.push(1));
    page.on('response', (r) => { if (r.status() >= 500 && r.url().startsWith(base)) bad.push(1); });
    const at = (n, name) => `${size.label} · ${n}. ${name}`;
    const shot = (n) => page.screenshot({ path: `${SHOTS}/${size.label}-${n}.png`, fullPage: true }).catch(() => {});
    const narrow = async () => !size.phone || page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    const wide = [];
    const visit = async (path) => {
      await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});
      if (!(await narrow())) wide.push(path);
    };
    const api = (path) => page.evaluate(async (p) => { const r = await fetch(p); return r.ok ? r.json() : null; }, path).catch(() => null);
    const still = (text) => page.getByText(text, { exact: true }).first().isVisible().catch(() => false);
    const quietly = async (n, name, fn) => {
      errors.length = 0; bad.length = 0;
      let ok = false;
      try { ok = Boolean(await fn()); } catch { ok = false; }
      if (!step(at(n, name), ok)) await shot(n);
    };

    // In by the demo's door.
    await page.goto(`${base}/api/auth/demo`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const me = await api('/api/auth/me');
    if (!step(at(0, 'the demo’s door signs the visitor in'), Boolean(me?.user))) { await shot(0); await ctx.close(); continue; }

    await quietly(1, 'Today loads with no page error and no 5xx', async () => {
      await visit('/admin/');
      return errors.length === 0 && bad.length === 0;
    });
    await quietly(2, 'Path to win shows numbers, not “Counting…”', async () => {
      await visit('/admin/path-to-win');
      await page.waitForFunction(() => ![...document.querySelectorAll('[role=status]')].some((e) => /Counting…/.test(e.textContent || '')), null, { timeout: WAIT });
      // Its numbers, not an error or "no signal" (either may hold digits of
      // its own): no alert on the page, and the "Where we stand" tiles
      // (web/src/pages/PathToWin.jsx, Standing) each show a number.
      if (await page.locator('.ptw-page [role=alert], .ptw-page .no-signal').count()) return false;
      const tiles = await page.locator('.ptw-page .ptw-stand__n').allInnerTexts();
      return tiles.length > 0 && tiles.every((t) => /\d/.test(t));
    });
    await quietly(3, 'Activity is not stuck on “Loading…”', async () => {
      await visit('/admin/activity');
      await page.waitForFunction(() => ![...document.querySelectorAll('p.muted')].some((e) => (e.textContent || '').trim() === 'Loading…'), null, { timeout: WAIT });
      return !(await still('Loading…'));
    });
    await quietly(4, 'People lists 320 or more, and a person opens', async () => {
      await visit('/admin/people');
      const count = (await api('/api/persons/count'))?.count ?? (await api('/api/persons?limit=2000'))?.persons?.length ?? 0;
      const first = (await api('/api/persons?limit=1'))?.persons?.[0];
      if (count < 320 || !first) return false;
      await visit(`/admin/people/${first.id}`);
      return errors.length === 0 && !(await still('Not found'));
    });
    await quietly(5, 'The map draws turfs and doors', async () => {
      await visit('/admin/map');
      await page.locator('.leaflet-container').first().waitFor({ timeout: WAIT });
      await page.waitForFunction(() => {
        // The desk map's own panes (web/src/pages/Map.jsx): turfs, and doors
        // as dots (a canvas) or pins.
        const root = document.querySelector('.leaflet-container');
        const turfs = root.querySelectorAll('.leaflet-turfs-pane path, .leaflet-overlay-pane path').length;
        const doors = root.querySelectorAll('.leaflet-dots-pane canvas, .leaflet-dots-pane path, .leaflet-patches-pane canvas, .map-pin-wrap, .map-house-wrap').length;
        return turfs > 0 && doors > 0;
      }, null, { timeout: WAIT });
      return true;
    });
    await quietly(6, 'Shifts and the Calendar list a shift to come', async () => {
      // /api/shifts lists only shifts not over yet (its own filter, server/routes/api.js).
      const shifts = (await api('/api/shifts'))?.shifts || [];
      await visit('/admin/shifts');
      const okShifts = errors.length === 0;
      await visit('/admin/calendar');
      return shifts.length > 0 && okShifts && errors.length === 0;
    });
    await quietly(7, 'Money and Website open; /site/ answers 200', async () => {
      await visit('/admin/money');
      await visit('/admin/website');
      const site = await page.evaluate(async () => (await fetch('/site/', { redirect: 'manual' })).status);
      return errors.length === 0 && bad.length === 0 && site === 200;
    });
    await quietly(8, 'The field app registers its service worker; the manifest answers', async () => {
      await visit('/');
      const manifest = await page.evaluate(async () => (await fetch('/manifest.webmanifest')).status);
      const sw = await page.waitForFunction(async () => Boolean(await navigator.serviceWorker?.getRegistration()), null, { timeout: WAIT }).then(() => true, () => false);
      return manifest === 200 && sw;
    });
    if (size.phone) step(at(9, `no page is wider than the screen${wide.length ? ` (${wide.length} were)` : ''}`), wide.length === 0);
    await ctx.close();
  }
} catch (e) {
  step(`the walk ran to the end (${e.name})`, false);
} finally {
  await browser.close();
}
console.log(`\n${passed} of ${total} steps passed.`);
result();
process.exit(passed === total && total > 0 ? 0 : 1);

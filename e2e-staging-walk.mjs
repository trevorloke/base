// The staging walk's own test (GATE.md 3.2): one server set up exactly as
// render.yaml's staging block sets staging (as e2e-demo.mjs does), and
// scripts/staging-walk.mjs run against it. So a red staging-suite status
// means staging is wrong, not the script. Then the same walk against a
// server with no demo account (no sample, so the door cannot sign anyone
// in): the walk must fail. Its output names steps, never a value from a page.
//
//   npm run build  then  PORT=6601 node e2e-staging-walk.mjs
// E2E_CHROMIUM: a browser by path (scripts/e2e-browser.mjs, which the walk
// launches through; else the local one, else Playwright's own).
import { spawn, execFile } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stagingBlock } from './server/test/sample-prints.js';
import { bothNames } from './shared/old-names.js';
import { chromiumFrom } from './scripts/e2e-browser.mjs';

const PORT = Number(process.env.PORT) || 6601;
const A = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.SHOTS || '/tmp/base-win-staging-walk';
const DATA = `${SHOTS}/data`;
rmSync(SHOTS, { recursive: true, force: true });
mkdirSync(DATA, { recursive: true });
const ROOT = fileURLToPath(new URL('.', import.meta.url));
console.log(`browser: ${chromiumFrom().from}`);
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + String(extra).slice(0, 400) : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BLOCK = stagingBlock();
delete BLOCK.NODE_ENV; // its Secure cookies need https
const env = { ...process.env, ...BLOCK, BASE_DATA: DATA, PORT: String(PORT), BASE_JOBS: 'off', GEOCODER: 'off', GEOCODE_ON_SAVE: 'off', RENDER_GIT_COMMIT: '34a4194f2c2b6936bec15092e1070ae90b11a7fe' };
for (const k of ['BASE_OPEN_SIGNUP', 'BASE_SAMPLE_RESET', 'BASE_PLATFORM_PUBKEY', 'BASE_PUBLIC_URL', 'BASE_PATH', 'DATABASE_URL'].flatMap(bothNames)) delete env[k];

let server = null;
let log = '';
const start = (drop = []) => new Promise((resolve, reject) => {
  log = '';
  const own = { ...env };
  for (const k of drop.flatMap(bothNames)) delete own[k];
  server = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: own, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  const t = setTimeout(() => reject(new Error(`the server did not start: ${log.slice(-400)}`)), 60_000);
  const look = setInterval(() => { if (/base\.win on :/.test(log)) { clearInterval(look); clearTimeout(t); resolve(); } }, 100);
});
const stop = () => new Promise((resolve) => {
  if (!server || server.exitCode !== null) { resolve(); return; }
  server.once('exit', () => resolve());
  server.kill('SIGTERM');
});
process.on('exit', () => { try { server?.kill('SIGKILL'); } catch { /* gone */ } });
const until = async (what, test, ms = 120_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await test()) return true; await sleep(250); }
  throw new Error(`waited ${ms / 1000} s for ${what}; the server said: ${log.slice(-600)}`);
};
const walk = () => new Promise((resolve) => {
  execFile(process.execPath, ['scripts/staging-walk.mjs', A], {
    cwd: ROOT, timeout: 600_000, env: { ...process.env, SHOTS: `${SHOTS}/shots`, WALK_WAIT_MS: '20000' },
  }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, out: `${stdout}${stderr}` }));
});
const resultOf = (out) => JSON.parse(/^RESULT (.*)$/m.exec(out)?.[1] || 'null');

try {
  await start();
  await until('the sample', () => /sample: made/.test(log));

  // ── 1. Staging as render.yaml makes it: every step passes ──
  const good = await walk();
  console.log(good.out.split('\n').filter((l) => /^(PASS|FAIL)/.test(l)).map((l) => `      ${l}`).join('\n'));
  const r = resultOf(good.out);
  check('the walk passes on a staging made as render.yaml makes it', good.code === 0 && r && r.passed === r.total, good.out.slice(-1200));
  check('it walks both widths: the door and eight steps each, and the 390 px width check', r?.total === 19, r?.total);
  check('its RESULT line names the running commit', r?.sha === env.RENDER_GIT_COMMIT && r?.commit === '34a4194', JSON.stringify(r));
  check('its output names steps only (PASS/FAIL lines, the health line, the totals)', good.out.split('\n').filter(Boolean).every((l) => /^(PASS|FAIL) {2}(1280|390) · \d+\. |^staging: commit |^RESULT |^\d+ of \d+ steps passed\.$/.test(l)), good.out.slice(0, 600));

  // ── 2. A staging whose sample is missing: the walk fails, and says where ──
  await stop();
  rmSync(DATA, { recursive: true, force: true });
  mkdirSync(DATA, { recursive: true });
  await start(['BASE_DEMO_EMAIL']);
  await until('the server to say it makes no sample', () => /no sample made/.test(log), 30_000);
  const bad = await walk();
  const b = resultOf(bad.out);
  check('the walk fails on a staging with no demo campaign', bad.code === 1 && b && b.passed < b.total, bad.out.slice(-600));
} catch (e) {
  check(`the test ran to the end: ${e.message}`, false);
} finally {
  await stop();
}
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

// The one way a browser suite (e2e-*.mjs) gets its browser, so a person's
// computer and CI run the same suite the same way (VISION-PIPELINE W1 item 2).
//
// Playwright: `playwright-core`, the pinned devDependency (package.json),
// which `npm ci` installs; where it is not installed, the local install in
// /opt/node-tools (a checkout whose node_modules/playwright-core is linked
// there resolves to it anyway).
//
// The browser, in this order:
//   · E2E_CHROMIUM (E2E_WEBKIT for WebKit): a browser you name;
//   · the local Chromium in /opt/pw-browsers, as every suite used before;
//   · Playwright's own, as `npx playwright-core install --with-deps chromium
//     webkit` puts it (CI). Chromium is then its full build in new headless
//     mode (channel 'chromium'), as the local one runs, not the headless shell.
//
//   import { launchChromium, launchWebkit } from './scripts/e2e-browser.mjs';
//   const browser = await launchChromium();                 // --no-sandbox, --disable-dev-shm-usage
//   const browser = await launchChromium({ args: ['--host-resolver-rules=MAP a.test 127.0.0.1'] });
//
// Under the runner (scripts/e2e-suites.mjs sets E2E_NO_OUTSIDE=1) Chromium
// resolves this machine's names only: localhost, *.localhost, 127.0.0.1,
// and whatever the suite itself maps with --host-resolver-rules; and it
// uses no proxy (--no-proxy-server), since a proxy would resolve the names
// itself. Any other name, or an outside address, is "not found" before a
// packet leaves, so a page gets the same answer on a computer with a
// network as on one with none: a tile, a font or a script from outside is
// there only when the suite answers for it (page.route / context.route are
// asked first, and still are). The suites' servers are held the same way
// by scripts/e2e-no-outside.mjs. Launched by hand, or by
// scripts/staging-walk.mjs against the real staging, the browser is as it
// always was.
import { existsSync } from 'node:fs';

const LOCAL_PLAYWRIGHT = '/opt/node-tools/node_modules/playwright-core/index.mjs';
const LOCAL_CHROMIUM = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
const ARGS = ['--no-sandbox', '--disable-dev-shm-usage'];

async function load() {
  try {
    return await import('playwright-core');
  } catch (err) {
    if (existsSync(LOCAL_PLAYWRIGHT)) return import(LOCAL_PLAYWRIGHT);
    throw new Error(`playwright-core is not installed: run npm ci (it is a devDependency), then npx playwright-core install chromium webkit (${err.message})`);
  }
}

const pw = await load();
export const { chromium, webkit, devices } = pw;

// Where the browser comes from, said once in the log.
export function chromiumFrom(env = process.env) {
  if (env.E2E_CHROMIUM) return { executablePath: env.E2E_CHROMIUM, from: 'E2E_CHROMIUM' };
  if (existsSync(LOCAL_CHROMIUM)) return { executablePath: LOCAL_CHROMIUM, from: 'the local install' };
  return { channel: 'chromium', from: 'Playwright\'s own' };
}

// Chromium takes one --host-resolver-rules; the first rule that matches a
// name wins, so the suite's own come first and "everything else is not
// found" last.
const RULES = '--host-resolver-rules=';
const THIS_MACHINE_ONLY = 'MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE *.localhost, EXCLUDE 127.0.0.1, EXCLUDE [::1]';
export function chromiumArgs(asked = [], env = process.env) {
  const args = [...new Set([...ARGS, ...asked])];
  if (env.E2E_NO_OUTSIDE !== '1') return args;
  const own = args.filter((a) => a.startsWith(RULES)).map((a) => a.slice(RULES.length).trim()).filter(Boolean);
  const rest = args.filter((a) => !a.startsWith(RULES) && a !== '--no-proxy-server');
  return [...rest, '--no-proxy-server', `${RULES}${[...own, THIS_MACHINE_ONLY].join(', ')}`];
}

export async function launchChromium(opts = {}) {
  const { from, ...where } = chromiumFrom();
  return chromium.launch({ ...where, ...opts, args: chromiumArgs(opts.args) });
}

export async function launchWebkit(opts = {}) {
  const where = process.env.E2E_WEBKIT ? { executablePath: process.env.E2E_WEBKIT } : {};
  return webkit.launch({ ...where, ...opts });
}

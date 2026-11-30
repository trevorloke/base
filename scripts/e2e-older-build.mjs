// The app as it was at an older commit, built from git for the update cases
// (e2e-offline, e2e-basepath: the older app saves work on the phone, the new
// one replaces it and sends it once).
//
//   import { olderBuild, serveOlder, serveThisBuild } from './scripts/e2e-older-build.mjs';
//   const dist = olderBuild();          // …/node_modules/.cache/base-win-upgrade/<rev>/web/dist
//     UPGRADE_REV=<commit>   the older commit (default 82c8990)
//     UPGRADE_FROM=<dir>     a build made elsewhere, used as it is
//   serveOlder(dist);                   // web/dist holds the older app for a while
//   serveThisBuild();                   // and this build again
//
// The build needs nothing but this checkout: the commit from its history
// (`git fetch --unshallow` where it is missing; fetch-depth: 0 in a workflow),
// its web/ and shared/ unpacked into the cache, and today's node_modules
// for everything else. The older app imports its shared code by the name
// the package had at that commit, which no longer exists in node_modules,
// so that name is linked, inside the unpacked tree, to the tree's own
// shared/ folder: read from its package.json, never typed out here, and
// never found by chance in a folder above this checkout.
//
// The cache is a speed-up only: a build is used again when it was made by
// this recipe from this very commit with the packages installed now
// (built.json says so: the older app is built with today's vite, react and
// the rest, so package-lock.json is part of what made it), and made again
// otherwise, so a machine that has run the suite before and one that never
// has serve the same older app.
//
// Serving it: the server reads web/dist from disk on every request, so the
// older app is served by putting it there, and this build goes back
// afterwards: when the suite says so, when it ends for any reason it can
// see (an error, its time limit: the runner's SIGTERM), and, for a suite
// stopped dead, by the runner before the next suite starts
// (scripts/e2e-suites.mjs). serving-older.json in the cache says the older
// app is in web/dist, so the next suite is never served it.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const UPGRADE_REV = '82c8990';
// Raise this when the way the build is made changes: older caches are then rebuilt.
const RECIPE = 2;
const WHAT = ['web/src', 'web/public', 'web/index.html', 'web/vite.config.js', 'shared'];

export const olderCache = (root = ROOT) => join(root, 'node_modules/.cache/base-win-upgrade');

const json = (file) => {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
};
const builtBy = (dir) => json(join(dir, 'built.json'));
const sha = (file) => {
  try { return createHash('sha256').update(readFileSync(file)).digest('hex'); } catch { return null; }
};

// The older commit in full, as this clone has it; null with UPGRADE_FROM
// (nothing is built then). Throws, in words, when git or tar is not
// installed or the commit is not in this clone: the runner asks before it
// starts a suite that needs it (TOOLS.git in scripts/e2e-suites.mjs).
export function olderCommit({ root = ROOT, env = process.env } = {}) {
  if (env.UPGRADE_FROM) return null;
  const rev = env.UPGRADE_REV || UPGRADE_REV;
  for (const cmd of ['git', 'tar']) {
    try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); } catch { throw new Error(`${cmd} is not installed (the update case builds the app as it was at commit ${rev})`); }
  }
  try {
    return execFileSync('git', ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    throw new Error(`commit ${rev} (the older app the update case builds) is not in this clone: fetch the whole history (git fetch --unshallow; in a workflow, actions/checkout with fetch-depth: 0)`);
  }
}

export function olderBuild({ root = ROOT, env = process.env } = {}) {
  if (env.UPGRADE_FROM) return env.UPGRADE_FROM;
  const rev = env.UPGRADE_REV || UPGRADE_REV;
  const dir = join(olderCache(root), rev);
  const dist = join(dir, 'web/dist');
  const commit = olderCommit({ root, env });
  // What the older app is built with: today's packages, as the lock file pins them.
  const lock = sha(join(root, 'package-lock.json'));
  const made = builtBy(dir);
  if (made?.recipe === RECIPE && made.commit === commit && made.lock === lock && existsSync(join(dist, 'index.html'))) return dist;

  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const tar = execFileSync('git', ['archive', commit, ...WHAT], { cwd: root, maxBuffer: 1 << 28 });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
  // Its shared code under the name it had then, from its own folder.
  const name = JSON.parse(readFileSync(join(dir, 'shared/package.json'), 'utf8')).name;
  if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/.test(String(name))) throw new Error(`The older app's shared/package.json has no usable name (${name})`);
  const link = join(dir, 'node_modules', name);
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(join(dir, 'shared'), link, 'dir');
  execFileSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn'], { cwd: join(dir, 'web'), stdio: ['ignore', 'ignore', 'inherit'] });
  if (!existsSync(join(dist, 'index.html'))) throw new Error(`The older app (${rev}) did not build: no ${dist}/index.html`);
  writeFileSync(join(dir, 'built.json'), `${JSON.stringify({ rev, commit, recipe: RECIPE, lock, shared: name }, null, 2)}\n`);
  return dist;
}

// ── Serving it from web/dist, and this build again ──
const places = (root) => ({ dist: join(root, 'web/dist'), kept: join(olderCache(root), 'this-build'), mark: join(olderCache(root), 'serving-older.json') });

// This build back in web/dist, if the older app is there: true when it was
// put back. Safe to ask at any time, by anyone: nothing is served older →
// false. A build made since (npm run build after a run was stopped dead)
// is left as it is.
export function serveThisBuild({ root = ROOT } = {}) {
  const { dist, kept, mark } = places(root);
  const m = json(mark);
  if (!m) return false;
  const now = sha(join(dist, 'index.html'));
  // The older app, this build half put back, or nothing at all: not a newer build.
  const back = (now === null || now === m.older || now === m.mine) && existsSync(join(kept, 'index.html'));
  if (back) {
    rmSync(dist, { recursive: true, force: true });
    cpSync(kept, dist, { recursive: true });
  }
  rmSync(mark, { force: true }); // last: stopped half-way, the next ask finishes it
  return back;
}

let tidies = false;
// `dir` (a build of the older app) in web/dist until serveThisBuild(), or
// until this process ends: on its own, by an error, or asked to stop
// (SIGTERM from the runner at the suite's time limit, Ctrl-C, a closed
// terminal), which without this would leave the older app there for every
// suite after it.
export function serveOlder(dir, { root = ROOT } = {}) {
  const { dist, kept, mark } = places(root);
  serveThisBuild({ root }); // a run stopped dead before this one: never keep the older app as "this build"
  rmSync(kept, { recursive: true, force: true });
  mkdirSync(dirname(kept), { recursive: true });
  cpSync(dist, kept, { recursive: true });
  writeFileSync(mark, `${JSON.stringify({ older: sha(join(dir, 'index.html')), mine: sha(join(dist, 'index.html')), pid: process.pid }, null, 2)}\n`);
  rmSync(dist, { recursive: true, force: true });
  cpSync(dir, dist, { recursive: true });
  if (tidies) return;
  tidies = true;
  process.on('exit', () => serveThisBuild({ root }));
  for (const [sig, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) process.on(sig, () => process.exit(code));
}

// node scripts/e2e-older-build.mjs: build it now (or say where it is).
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(olderBuild());
}

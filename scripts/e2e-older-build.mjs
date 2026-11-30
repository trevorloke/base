// The app as it was at an older commit, built from git for the update cases
// (e2e-offline, e2e-basepath: the older app saves work on the phone, the new
// one replaces it and sends it once).
//
//   import { olderBuild } from './scripts/e2e-older-build.mjs';
//   const dist = olderBuild();          // …/node_modules/.cache/base-win-upgrade/<rev>/web/dist
//     UPGRADE_REV=<commit>   the older commit (default 82c8990)
//     UPGRADE_FROM=<dir>     a build made elsewhere, used as it is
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
// this recipe from this very commit (built.json says so), and made again
// otherwise, so a machine that has run the suite before and one that never
// has serve the same older app.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const UPGRADE_REV = '82c8990';
// Raise this when the way the build is made changes: older caches are then rebuilt.
const RECIPE = 2;
const WHAT = ['web/src', 'web/public', 'web/index.html', 'web/vite.config.js', 'shared'];

export const olderCache = (root = ROOT) => join(root, 'node_modules/.cache/base-win-upgrade');

const builtBy = (dir) => {
  try { return JSON.parse(readFileSync(join(dir, 'built.json'), 'utf8')); } catch { return null; }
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
  const made = builtBy(dir);
  if (made?.recipe === RECIPE && made.commit === commit && existsSync(join(dist, 'index.html'))) return dist;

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
  writeFileSync(join(dir, 'built.json'), `${JSON.stringify({ rev, commit, recipe: RECIPE, shared: name }, null, 2)}\n`);
  return dist;
}

// node scripts/e2e-older-build.mjs: build it now (or say where it is).
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log(olderBuild());
}

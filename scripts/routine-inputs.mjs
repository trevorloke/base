// What the Monday planning routine reads before it proposes a week's work
// (version 1: GitHub and health). It reads, since the Monday before:
//   - GitHub: merged and open pull requests, open issues, the tests on main
//     (CI), the nightly browser run, the daily staging check, and each
//     commit staging ran with its walk and its check;
//   - /api/health of staging, the demo and the client service, and the
//     control centre's /healthz;
//   - the release notes under docs/releases/ in this checkout.
// It prints one JSON document and a short summary in plain words.
//
//   node scripts/routine-inputs.mjs --out <file>     JSON to the file, summary printed
//   node scripts/routine-inputs.mjs                  JSON printed, summary to stderr
//   --since <day | time | 24h>   read from then, not from the Monday before
//   --repo <owner/name>          another repository than this checkout's
//
// Read only: every call is a GET. It never writes to GitHub, to Render or to
// any server, and it changes nothing in this checkout.
// An input that cannot be read is written as "could not read", with the
// reason, and the run goes on. No value is ever made up for it. The exit
// code is 0 whenever the document was made, however much was missing.
// --out must be outside any repository: the inputs are scratch work.
// No key is printed. GitHub is read with the job's token in Actions, and
// through the gh command anywhere else. Behind a proxy, Node reads the
// health addresses only with NODE_USE_ENV_PROXY=1 set.
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gather, summary, windowOf, githubApi, ghApi, outAllowed } from './routine-inputs-lib.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] ?? '' : undefined; };
const usage = (why) => {
  console.error(`${why}\nusage: node scripts/routine-inputs.mjs [--out <file outside any repository>] [--since <day | time | 24h>] [--repo <owner/name>]`);
  process.exit(2);
};
for (const a of args) if (a.startsWith('--') && !['--out', '--since', '--repo'].includes(a)) usage(`${a} is not an option`);

const env = process.env;
const repo = flag('repo') || env.GITHUB_REPOSITORY || (() => {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return /[:/]([\w.-]+\/[\w.-]+?)(\.git)?$/.exec(url)?.[1] || '';
  } catch { return ''; }
})();
if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) usage('Which repository? Say it with --repo <owner/name>.');

const out = flag('out');
if (out !== undefined) {
  if (!out) usage('--out needs a file name');
  if (!outAllowed(resolve(out), ROOT, existsSync)) usage(`--out ${out} is inside a repository. Write the inputs to scratch space, never into a repository.`);
}

// In Actions, the job's token; anywhere else, the gh command's own sign-in.
const token = env.GITHUB_ACTIONS === 'true' ? env.GITHUB_TOKEN || env.GH_TOKEN || '' : '';
const api = token
  ? githubApi({ fetch, token, apiBase: env.GITHUB_API_URL || 'https://api.github.com' })
  : ghApi({ exec: (cmd, a) => execFileSync(cmd, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }) });

const readNotes = async () => {
  const dir = join(ROOT, 'docs', 'releases');
  return readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => ({ path: `docs/releases/${f}`, text: readFileSync(join(dir, f), 'utf8') }));
};

const now = Date.now();
const since = flag('since');
try { windowOf(now, { since }); } catch (e) { usage(e.message); }
const doc = await gather({ now, repo, api, fetch, readNotes, since });
const json = `${JSON.stringify(doc, null, 2)}\n`;
const text = summary(doc);
if (out) {
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(resolve(out), json);
  console.log(`${text}\n\nThe JSON is in ${resolve(out)}`);
} else {
  process.stdout.write(json);
  console.error(text);
}

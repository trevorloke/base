// What the Monday planning routine reads before it proposes a week's work
// (version 1: GitHub and health). It reads, since the Monday before:
//   - GitHub: merged and open pull requests, open issues, the tests on main
//     (CI), the nightly browser run, the daily staging check, the daily demo
//     check once its workflow is on main, each commit staging ran with its
//     walk and its check, and the commit staging runs now with its own;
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
// --out must be outside any repository: the inputs are scratch work. A link
// is followed first, so one that points into a repository is refused too.
// It handles no key. GitHub is read through the gh command, with gh's own
// sign-in. Behind a proxy, Node reads the health addresses only with
// NODE_USE_ENV_PROXY=1 set.
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gather, summary, windowOf, ghApi, outAllowed, realOf, readFlags } from './routine-inputs-lib.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const usage = (why) => {
  console.error(`${why}\nusage: node scripts/routine-inputs.mjs [--out <file outside any repository>] [--since <day | time | 24h>] [--repo <owner/name>]`);
  process.exit(2);
};
let flags;
try { flags = readFlags(process.argv.slice(2)); } catch (e) { usage(e.message); }

const repo = flags.repo || process.env.GITHUB_REPOSITORY || (() => {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return /[:/]([\w.-]+\/[\w.-]+?)(\.git)?$/.exec(url)?.[1] || '';
  } catch { return ''; }
})();
if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) usage('Which repository? Say it with --repo <owner/name>.');

// Where the JSON goes: the file's real path, with every link followed.
let out = null;
if (flags.out) {
  const fs = { exists: existsSync, realpath: realpathSync };
  try { out = realOf(resolve(flags.out), fs); } catch { usage(`--out ${flags.out}: that folder could not be read.`); }
  if (!outAllowed(out, realOf(ROOT, fs), existsSync)) usage(`--out ${flags.out} is inside a repository. Write the inputs to scratch space, never into a repository.`);
}

const api = ghApi({ exec: (cmd, a) => execFileSync(cmd, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }) });

const readNotes = async () => {
  const dir = join(ROOT, 'docs', 'releases');
  return readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => ({ path: `docs/releases/${f}`, text: readFileSync(join(dir, f), 'utf8') }));
};

const now = Date.now();
try { windowOf(now, { since: flags.since }); } catch (e) { usage(e.message); }
const doc = await gather({ now, repo, api, fetch, readNotes, since: flags.since });
const json = `${JSON.stringify(doc, null, 2)}\n`;
const text = summary(doc);
if (out) {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, json);
  console.log(`${text}\n\nThe JSON is in ${out}`);
} else {
  process.stdout.write(json);
  console.error(text);
}

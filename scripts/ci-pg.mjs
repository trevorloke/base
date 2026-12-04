// Whether this CI run takes the server suite over the Postgres wire protocol
// (npm run test:pg), the slowest step in ci.yml's base-win job.
//
//   node scripts/ci-pg.mjs        (in Actions: writes run=true|false to
//                                  $GITHUB_OUTPUT and says why in the log)
//
// It always runs on a push (main, production) and on a run started by hand
// (Actions → CI → Run workflow), so every commit on main gets the whole
// suite, and the base-win check Promote's gate reads on that commit
// (release-gate.json ciCheck) is the full one, as before.
//
// On a pull request it runs unless every file the pull request changes is
// one the Postgres suite cannot see differently from the SQLite run that
// base-win makes on every pull request anyway: writing (any .md, docs/),
// the front end (web/), the stand-alone pages and apps (apps/front,
// apps/door, apps/web, which has its own tests, apps/signup-worker, the
// sign-up service, whose own test ci.yml runs), the browser suites at the
// top (e2e*.mjs) and the other workflows. Any other file runs it: all of
// server/ and its tests, shared/, scripts/, apps/platform/, samples/, the
// dependencies, this file, ci.yml, and anything new. It also runs when:
//   · the pull request has the label pg-tests (add it, then push again);
//   · the repository variable CI_PG_ON_PRS is 1 (Settings → Secrets and
//     variables → Actions → Variables): every pull request, as before;
//   · the files it changes cannot be listed (it then runs, to be safe).
// What the suite would have caught on a pull request it still catches on
// the push to main, before that commit can be promoted.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

export const LABEL = 'pg-tests';

// Folders a pull request may change without the Postgres suite (everything
// under them). Anything not listed here, or below, runs it.
export const SKIP_DIRS = ['docs/', 'web/', 'apps/front/', 'apps/door/', 'apps/web/', 'apps/signup-worker/'];

const skippable = (file) =>
  file.endsWith('.md')
  || SKIP_DIRS.some((d) => file.startsWith(d))
  || /^e2e[^/]*\.mjs$/.test(file)
  || (file.startsWith('.github/workflows/') && file !== '.github/workflows/ci.yml');

// event: GITHUB_EVENT_NAME. labels: the pull request's label names.
// onPrs: the CI_PG_ON_PRS variable. files: the changed paths, or null when
// they could not be listed. → { run, why }
export const decide = ({ event, labels = [], onPrs = '', files = null }) => {
  if (event !== 'pull_request') return { run: true, why: `a ${event || 'run'} event: the whole suite runs` };
  if (labels.includes(LABEL)) return { run: true, why: `the pull request has the label ${LABEL}` };
  if (String(onPrs).trim() === '1') return { run: true, why: 'the repository variable CI_PG_ON_PRS is 1' };
  if (!Array.isArray(files)) return { run: true, why: 'the changed files could not be listed, so it runs to be safe' };
  const hit = files.filter((f) => !skippable(f));
  if (hit.length) return { run: true, why: `it changes ${hit.slice(0, 5).join(', ')}${hit.length > 5 ? ` and ${hit.length - 5} more` : ''}` };
  return { run: false, why: `it changes only writing, the front end, pages or browser suites, which the SQLite run covers as well; the push to main runs it. Add the label ${LABEL} to run it here` };
};

// The pull request's merge commit (what actions/checkout checks out) against
// the base it was made on: its first parent. Needs fetch-depth: 2.
// --no-renames lists a moved file by its old path as well as its new one, so
// moving server code into docs/ (or any folder it may skip) still runs it.
const changedFiles = () => {
  try {
    const out = execFileSync('git', ['diff', '--no-renames', '--name-only', 'HEAD^1', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\n').map((l) => l.trim()).filter(Boolean);
  } catch {
    return null;
  }
};

const labelsOf = (path) => {
  try {
    const ev = JSON.parse(readFileSync(path, 'utf8'));
    return (ev.pull_request?.labels || []).map((l) => l?.name).filter((n) => typeof n === 'string');
  } catch {
    return [];
  }
};

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  const env = process.env;
  const event = env.GITHUB_EVENT_NAME || '';
  const { run, why } = decide({
    event,
    labels: event === 'pull_request' && env.GITHUB_EVENT_PATH ? labelsOf(env.GITHUB_EVENT_PATH) : [],
    onPrs: env.CI_PG_ON_PRS || '',
    files: event === 'pull_request' ? changedFiles() : [],
  });
  console.log(`Postgres suite: ${run ? 'runs' : 'skipped'}: ${why}.`);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `run=${run}\n`);
}

// The staging watcher (GATE.md 3.1): waits until staging runs a commit, then
// writes the GitHub Deployment record the release gate reads as staging's
// timeline (environment staging-live). Run by .github/workflows/staging-suite.yml.
//
//   node scripts/staging-watch.mjs
//
// Settings:
//   WATCH_EVENT     push, schedule or workflow_dispatch
//   WATCH_SHA       push: the commit pushed to main; dispatch: an optional commit
//   STAGING_URL     default https://staging.base.win
//   GITHUB_TOKEN, GITHUB_REPOSITORY (deployments: write, statuses: write, actions: read)
//   GITHUB_RUN_ID   this run (a scheduled run steps aside while another runs)
//   WATCH_EVERY_MS, WATCH_FOR_MS    30 s and 30 minutes
// Writes to $GITHUB_OUTPUT: sha (what staging runs), outcome (ready,
// superseded, late, busy, unanswered) and walk (true when the walk and the
// check should run on it).
//
// A scheduled run is the catch-up, so it is quiet: it steps aside while
// another run of this workflow is going, looks at staging once (a staging
// that does not answer is the daily check's business, not an issue every 15
// minutes), and walks only a commit with no walk yet, or one whose walk
// errored (a deploy later than 30 minutes, an install that broke off) fewer
// than MAX_ERRORS times. A walk that failed waits for a fix, or a run by hand.
import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const FULL = /^[0-9a-f]{40}$/;
const MAX_ERRORS = 3;

// One look at staging's health, against the commit wanted.
//   ready       staging runs it
//   superseded  staging runs a later commit (a newer push will see to it)
//   wait        not yet
export const decide = ({ wanted, health, isAncestor }) => {
  const sha = FULL.test(health?.sha || '') ? health.sha : null;
  if (!sha || health.env !== 'staging') return 'wait';
  if (!wanted || sha === wanted) return 'ready';
  if (isAncestor(wanted, sha)) return 'superseded';
  return 'wait';
};

// Is a new staging-live record needed? Only when the newest is for another commit.
export const needsRecord = (deployments, sha) => !deployments.length || deployments[0].sha !== sha;

// How long to wait for staging: a scheduled run looks once.
export const patience = (event, forMs) => (event === 'schedule' ? 0 : forMs);

// Staging did not get there in time: set the error status on the commit
// (a push, or a commit asked for by hand), and fail the run, except on a
// scheduled run, which says nothing.
export const onLate = ({ event, wanted }) => (event === 'schedule' ? { status: false, exit: 0 } : { status: Boolean(wanted), exit: 1 });

// Should the walk and the check run on this commit? statuses: the commit's
// statuses as GitHub lists them.
export const shouldWalk = ({ event, statuses = [] }) => {
  if (event !== 'schedule') return true;
  const mine = statuses.filter((s) => s.context === 'staging-suite')
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  if (!mine.length) return true;
  return mine[0].state === 'error' && mine.filter((s) => s.state === 'error').length < MAX_ERRORS;
};

// Is another run of this workflow queued or going?
export const othersActive = (runs = [], myId) => runs.some((r) => String(r.id) !== String(myId) && ['queued', 'in_progress', 'waiting', 'pending', 'requested'].includes(r.status));

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  const env = process.env;
  const staging = (env.STAGING_URL || 'https://staging.base.win').replace(/\/+$/, '');
  const every = Number(env.WATCH_EVERY_MS) || 30_000;
  const event = env.WATCH_EVENT || 'workflow_dispatch';
  const forMs = patience(event, Number(env.WATCH_FOR_MS) || 30 * 60_000);
  const wanted = event === 'schedule' ? null : (FULL.test(env.WATCH_SHA || '') ? env.WATCH_SHA : null);
  const repo = env.GITHUB_REPOSITORY;
  const token = env.GITHUB_TOKEN;
  const api = async (path, init = {}) => {
    const res = await fetch(`${env.GITHUB_API_URL || 'https://api.github.com'}${path}`, {
      ...init, headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'staging-watch' },
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} to ${init.method || 'GET'} ${path.split('?')[0]}`);
    return res.json();
  };
  const out = (k, v) => { if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${k}=${v}\n`); console.log(`${k}: ${v}`); };
  const isAncestor = (a, b) => { try { execFileSync('git', ['merge-base', '--is-ancestor', a, b]); return true; } catch { return false; } };
  const look = () => fetch(`${staging}/api/health`, { signal: AbortSignal.timeout(20_000) }).then((r) => r.json()).catch(() => null);

  // A scheduled run steps aside while a push's run or one by hand is going:
  // that run records and walks the commit itself.
  if (event === 'schedule' && repo && token && env.GITHUB_RUN_ID) {
    const runs = await (async () => {
      const me = await api(`/repos/${repo}/actions/runs/${env.GITHUB_RUN_ID}`);
      const all = [];
      for (const status of ['in_progress', 'queued']) all.push(...((await api(`/repos/${repo}/actions/workflows/${me.workflow_id}/runs?status=${status}&per_page=20`)).workflow_runs || []));
      return all;
    })().catch((e) => { console.log(`Could not list the other runs (${e.message}); going on.`); return []; });
    if (othersActive(runs, env.GITHUB_RUN_ID)) {
      out('outcome', 'busy'); out('sha', ''); out('walk', 'false');
      console.log('Another run of the staging suite is going; it sees to staging.');
      process.exit(0);
    }
  }

  const end = Date.now() + forMs;
  let health = null;
  let outcome = 'wait';
  for (;;) {
    health = await look();
    outcome = decide({ wanted, health, isAncestor });
    if (outcome !== 'wait' || Date.now() + every > end) break;
    await new Promise((r) => setTimeout(r, every));
  }
  if (outcome === 'wait') {
    const late = onLate({ event, wanted });
    out('outcome', event === 'schedule' ? 'unanswered' : 'late');
    out('sha', wanted || '');
    out('walk', 'false');
    if (event === 'schedule') {
      console.log('Staging did not say which commit it runs; the next run looks again (the daily staging check covers its health).');
    } else {
      console.log(`Staging did not deploy ${(wanted || 'a commit').slice(0, 7)} within ${Math.round(forMs / 60_000)} minutes.`);
    }
    if (late.status && repo && token) {
      await api(`/repos/${repo}/statuses/${wanted}`, { method: 'POST', body: JSON.stringify({ state: 'error', context: 'staging-suite', description: `Staging did not deploy ${wanted.slice(0, 7)} within ${Math.round(forMs / 60_000)} minutes` }) }).catch((e) => console.log(e.message));
    }
    process.exit(late.exit);
  }
  if (outcome === 'superseded') {
    out('outcome', 'superseded');
    out('sha', health.sha);
    out('walk', 'false');
    console.log(`Staging already runs ${health.sha.slice(0, 7)}, later than ${wanted.slice(0, 7)}: that push's run sees to it.`);
    process.exit(0);
  }
  const sha = health.sha;
  console.log(`Staging runs ${sha.slice(0, 7)} (started ${health.startedAt || 'unknown'}).`);
  if (!repo || !token) { out('outcome', 'ready'); out('sha', sha); out('walk', 'true'); process.exit(0); }

  const deployments = await api(`/repos/${repo}/deployments?environment=staging-live&per_page=5`);
  if (needsRecord(deployments, sha)) {
    const d = await api(`/repos/${repo}/deployments`, { method: 'POST', body: JSON.stringify({
      ref: sha, environment: 'staging-live', auto_merge: false, required_contexts: [], production_environment: false, transient_environment: false,
      description: 'Staging runs this commit (the release gate’s timeline)', payload: { startedAt: health.startedAt || null },
    }) });
    await api(`/repos/${repo}/deployments/${d.id}/statuses`, { method: 'POST', body: JSON.stringify({ state: 'success', environment_url: staging, description: 'live on staging' }) });
    console.log(`Recorded: staging-live is ${sha.slice(0, 7)}.`);
  } else if (deployments[0]?.payload?.startedAt && health.startedAt && deployments[0].payload.startedAt !== health.startedAt) {
    // A restart on the same commit: the record stands; the gate notes it from startedAt.
    console.log(`Staging restarted on the same commit (started ${health.startedAt}); the record of ${sha.slice(0, 7)} stands.`);
  }
  const statuses = event === 'schedule' ? await api(`/repos/${repo}/commits/${sha}/statuses?per_page=100`).catch(() => []) : [];
  const walk = shouldWalk({ event, statuses });
  out('outcome', 'ready');
  out('sha', sha);
  out('walk', String(walk));
}

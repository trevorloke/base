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
//   GITHUB_TOKEN, GITHUB_REPOSITORY (deployments: write, statuses: write)
//   WATCH_EVERY_MS, WATCH_FOR_MS    30 s and 30 minutes
// Writes to $GITHUB_OUTPUT: sha (what staging runs), outcome (ready,
// superseded, late) and walk (true when the walk and the check should run
// on it: always after a push or by hand, and on a schedule only for a commit
// that has no staging-suite status yet).
import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const FULL = /^[0-9a-f]{40}$/;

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

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  const env = process.env;
  const staging = (env.STAGING_URL || 'https://staging.base.win').replace(/\/+$/, '');
  const every = Number(env.WATCH_EVERY_MS) || 30_000;
  const forMs = Number(env.WATCH_FOR_MS) || 30 * 60_000;
  const event = env.WATCH_EVENT || 'workflow_dispatch';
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
    out('outcome', 'late');
    out('sha', wanted || '');
    out('walk', 'false');
    console.log(`Staging did not deploy ${(wanted || 'a commit').slice(0, 7)} within ${Math.round(forMs / 60_000)} minutes.`);
    if (wanted && repo && token) {
      await api(`/repos/${repo}/statuses/${wanted}`, { method: 'POST', body: JSON.stringify({ state: 'error', context: 'staging-suite', description: `Staging did not deploy ${wanted.slice(0, 7)} within ${Math.round(forMs / 60_000)} minutes` }) }).catch((e) => console.log(e.message));
    }
    process.exit(1);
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
  let walk = event !== 'schedule';
  if (!walk) {
    const statuses = await api(`/repos/${repo}/commits/${sha}/statuses?per_page=100`).catch(() => []);
    walk = !statuses.some((s) => s.context === 'staging-suite');
  }
  out('outcome', 'ready');
  out('sha', sha);
  out('walk', String(walk));
}

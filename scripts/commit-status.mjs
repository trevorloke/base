// Turns the RESULT line of the staging check or the staging walk into a
// commit status the release gate reads (GATE.md 3.1-3.3):
//
//   node scripts/commit-status.mjs staging-check staging-check.txt
//   node scripts/commit-status.mjs staging-suite staging-walk.txt [--sha <40 hex>] [--fail-if-blocking]
//
// staging-check: success "passed" (· owner steps n), or failure
//   "code n · content n · setting n · owner n" — the gate blocks on code,
//   and a release may accept the rest with a reason.
// staging-suite: success or failure "n of m steps passed".
// No RESULT line (the run broke off before it): error, on the commit staging
// runs now. The commit is the one the walk or the check saw (the RESULT
// line's sha); --sha is the commit the run was watching. When they differ
// (staging deployed a newer commit mid-run), the result goes on the one seen
// and the watched one gets error, so it is walked again. With no sha in
// RESULT: --sha, else its 7-character commit looked up in this checkout,
// else staging's /api/health.
// --fail-if-blocking: exit 1 (after setting the status) when the result is
// one Promote never accepts: a walk that did not pass, a code finding, or a
// check that broke off. content and setting findings do not fail the job.
// Needs GITHUB_TOKEN (statuses: write) and GITHUB_REPOSITORY; prints what it
// would set when they are missing. Nothing it sets holds a value from staging.
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

export const resultFrom = (text) => {
  const m = /^RESULT (\{.*\})\s*$/m.exec(String(text || ''));
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
};

// The status for one RESULT line ({ state, description }).
export const statusFor = (context, r) => {
  if (!r) return { state: 'error', description: context === 'staging-check' ? 'the check did not finish (the door or health failed first)' : 'the walk did not finish' };
  if (context === 'staging-check') {
    const n = (k) => Number(r[k]) || 0;
    if (!n('code') && !n('content') && !n('setting')) return { state: 'success', description: `passed${n('owner') ? ` · owner steps ${n('owner')}` : ''}` };
    return { state: 'failure', description: `code ${n('code')} · content ${n('content')} · setting ${n('setting')} · owner ${n('owner')}` };
  }
  const ok = r.total > 0 && r.passed === r.total;
  return { state: ok ? 'success' : 'failure', description: `${r.passed} of ${r.total} steps passed` };
};

const full = (s) => /^[0-9a-f]{40}$/.test(s || '');

// The statuses to set: [{ sha, state, description }].
export const plan = ({ context, result, given }) => {
  const st = statusFor(context, result);
  const seen = full(result?.sha) ? result.sha : null;
  const watched = full(given) ? given : null;
  if (seen && watched && seen !== watched) {
    return [{ sha: seen, ...st }, { sha: watched, state: 'error', description: `staging moved to ${seen.slice(0, 7)} during the run; run it again: Actions → Staging suite → Run workflow` }];
  }
  const sha = seen || watched;
  return sha ? [{ sha, ...st }] : [];
};

// Does this result block Promote whatever is accepted?
export const blocks = (context, r) => {
  if (!r) return true;
  if (context === 'staging-check') return (Number(r.code) || 0) > 0;
  return !(r.total > 0 && r.passed === r.total);
};

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  const [context, file] = process.argv.slice(2);
  if (!['staging-check', 'staging-suite'].includes(context) || !file) {
    console.error('usage: node scripts/commit-status.mjs staging-check|staging-suite <output file> [--sha <commit>] [--fail-if-blocking]');
    process.exit(2);
  }
  const i = process.argv.indexOf('--sha');
  const given = i > 0 ? String(process.argv[i + 1] || '') : '';
  const failIfBlocking = process.argv.includes('--fail-if-blocking');
  const r = resultFrom(existsSync(file) ? readFileSync(file, 'utf8') : '');
  const staging = process.env.STAGING_URL || 'https://staging.base.win';
  let todo = plan({ context, result: r, given });
  let sha = null;
  if (!todo.length && /^[0-9a-f]{7}$/.test(r?.commit || '')) {
    try { sha = execFileSync('git', ['rev-parse', '--verify', '-q', `${r.commit}^{commit}`], { encoding: 'utf8' }).trim() || null; } catch { sha = null; }
  }
  if (!todo.length && !sha) {
    const h = await fetch(`${staging}/api/health`, { signal: AbortSignal.timeout(20_000) }).then((x) => x.json()).catch(() => ({}));
    if (full(h.sha)) sha = h.sha;
    else if (/^[0-9a-f]{7}$/.test(h.commit || '')) { try { sha = execFileSync('git', ['rev-parse', '--verify', '-q', `${h.commit}^{commit}`], { encoding: 'utf8' }).trim() || null; } catch { sha = null; } }
  }
  if (!todo.length && sha) todo = [{ sha, ...statusFor(context, r) }];
  const verdict = failIfBlocking && blocks(context, r) ? 1 : 0;
  if (!todo.length) { const st = statusFor(context, r); console.log(`No commit to set ${context} on (staging did not say which it runs): ${st.state}, ${st.description}`); process.exit(verdict); }
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const runUrl = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}` : undefined;
  let failed = false;
  for (const st of todo) {
    if (!repo || !token) { console.log(`Would set ${context} on ${st.sha.slice(0, 7)}: ${st.state}, ${st.description}`); continue; }
    const res = await fetch(`${process.env.GITHUB_API_URL || 'https://api.github.com'}/repos/${repo}/statuses/${st.sha}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'commit-status' },
      body: JSON.stringify({ state: st.state, context, description: st.description.slice(0, 140), ...(runUrl ? { target_url: runUrl } : {}) }),
    });
    console.log(`${context} on ${st.sha.slice(0, 7)}: ${st.state}, ${st.description} (GitHub answered ${res.status})`);
    if (!res.ok) failed = true;
  }
  if (verdict) console.log(`${context}: ${r ? 'Promote never accepts this result' : 'the run broke off'}, so this job fails.`);
  process.exit(failed || verdict ? 1 : 0);
}

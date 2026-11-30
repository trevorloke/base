// Turns the RESULT line of the staging check or the staging walk into a
// commit status the release gate reads (GATE.md 3.1-3.3):
//
//   node scripts/commit-status.mjs staging-check staging-check.txt
//   node scripts/commit-status.mjs staging-suite staging-walk.txt [--sha <40 hex>]
//
// staging-check: success "passed" (· owner steps n), or failure
//   "code n · content n · setting n · owner n" — the gate blocks on code,
//   and a release may accept the rest with a reason.
// staging-suite: success or failure "n of m steps passed".
// No RESULT line (the run broke off before it): error, on the commit staging
// runs now. The commit comes from --sha, else the RESULT line's sha, else its
// 7-character commit looked up in this checkout, else staging's /api/health.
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

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain) {
  const [context, file] = process.argv.slice(2);
  if (!['staging-check', 'staging-suite'].includes(context) || !file) {
    console.error('usage: node scripts/commit-status.mjs staging-check|staging-suite <output file> [--sha <commit>]');
    process.exit(2);
  }
  const i = process.argv.indexOf('--sha');
  const given = i > 0 ? String(process.argv[i + 1] || '') : '';
  const r = resultFrom(existsSync(file) ? readFileSync(file, 'utf8') : '');
  const staging = process.env.STAGING_URL || 'https://staging.base.win';
  const full = (s) => /^[0-9a-f]{40}$/.test(s || '');
  let sha = full(given) ? given : full(r?.sha) ? r.sha : null;
  if (!sha && /^[0-9a-f]{7}$/.test(r?.commit || '')) {
    try { sha = execFileSync('git', ['rev-parse', '--verify', '-q', `${r.commit}^{commit}`], { encoding: 'utf8' }).trim() || null; } catch { sha = null; }
  }
  if (!sha) {
    const h = await fetch(`${staging}/api/health`, { signal: AbortSignal.timeout(20_000) }).then((x) => x.json()).catch(() => ({}));
    if (full(h.sha)) sha = h.sha;
    else if (/^[0-9a-f]{7}$/.test(h.commit || '')) { try { sha = execFileSync('git', ['rev-parse', '--verify', '-q', `${h.commit}^{commit}`], { encoding: 'utf8' }).trim() || null; } catch { sha = null; } }
  }
  const st = statusFor(context, r);
  if (!sha) { console.log(`No commit to set ${context} on (staging did not say which it runs): ${st.state}, ${st.description}`); process.exit(0); }
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const runUrl = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}` : undefined;
  if (!repo || !token) { console.log(`Would set ${context} on ${sha.slice(0, 7)}: ${st.state}, ${st.description}`); process.exit(0); }
  const res = await fetch(`${process.env.GITHUB_API_URL || 'https://api.github.com'}/repos/${repo}/statuses/${sha}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'commit-status' },
    body: JSON.stringify({ state: st.state, context, description: st.description.slice(0, 140), ...(runUrl ? { target_url: runUrl } : {}) }),
  });
  console.log(`${context} on ${sha.slice(0, 7)}: ${st.state}, ${st.description} (GitHub answered ${res.status})`);
  process.exit(res.ok ? 0 : 1);
}

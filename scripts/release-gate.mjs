// The release gate (GATE.md 2): may this commit go to production (or to the
// demo)? It reads git, GitHub (check runs, commit statuses, the staging-live
// deployments, the production environment) and staging's /api/health,
// prints the report in plain words, and exits 1 when Promote must refuse.
// It never pushes anything: .github/workflows/promote.yml does, after it.
//
//   node scripts/release-gate.mjs --for production      (Promote's gate job)
//   node scripts/release-gate.mjs --for demo            (demo-follow, DEMO.md 3.3)
//
// Inputs, as environment settings (the workflow passes Promote's inputs so):
//   GATE_REF          the commit to promote; blank = what staging runs now
//   GATE_SOAK_HOURS   hours on staging needed; blank = release-gate.json's (24); never below 1
//   GATE_ACCEPT       checks accepted despite a failure (soak, check-findings, demo, demo-check, when, class)
//   GATE_REASON       why, for any override (at least 20 characters; public: no client names)
//   GATE_DRY_RUN      true: say so in the report (the workflow skips the promote job)
//   GATE_EXPECT_SHA   after approval: the commit the first report named; any other refuses.
//                     It also makes G-OK read this run's approval (GITHUB_RUN_ID).
// Flags --ref, --soak-hours, --accept, --reason, --dry-run and --expect-sha
// do the same by hand. --tag-message <file> writes the release tag's message.
//
// GitHub is read with the job's GITHUB_TOKEN (GH_TOKEN) in Actions, and
// through the gh command when run by hand. Writes the report to
// $GITHUB_STEP_SUMMARY and sha, tag, previous and pass to $GITHUB_OUTPUT.
import { readFileSync, appendFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { loadRules, parseInputs, gather, evaluate, report, realGit } from './release-gate-lib.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] ?? '' : undefined; };
const forWhat = flag('for') || 'production';
if (!['production', 'demo'].includes(forWhat)) { console.error('usage: node scripts/release-gate.mjs --for production|demo'); process.exit(2); }

const rules = loadRules(JSON.parse(readFileSync(join(ROOT, 'release-gate.json'), 'utf8')));
const env = process.env;
const inputs = parseInputs({
  ref: flag('ref') ?? env.GATE_REF,
  soak_hours: flag('soak-hours') ?? env.GATE_SOAK_HOURS,
  accept: flag('accept') ?? env.GATE_ACCEPT,
  reason: flag('reason') ?? env.GATE_REASON,
  dry_run: args.includes('--dry-run') || env.GATE_DRY_RUN === 'true',
}, rules, forWhat);
const expect = (flag('expect-sha') ?? env.GATE_EXPECT_SHA ?? '').trim();

const repo = env.GITHUB_REPOSITORY || (() => {
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' }).trim();
  return /github\.com[:/]([\w.-]+\/[\w.-]+?)(\.git)?$/.exec(url)?.[1] || '';
})();
// In Actions, the job's token; by hand, the gh command's own sign-in.
const token = env.GITHUB_ACTIONS === 'true' ? env.GITHUB_TOKEN || env.GH_TOKEN || '' : '';
const apiBase = (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
const api = async (path) => {
  if (!token) {
    try {
      return JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
    } catch (e) {
      const status = Number(/HTTP (\d{3})/.exec(String(e.stderr || ''))?.[1]) || undefined;
      throw Object.assign(new Error(status ? `GitHub answered ${status}` : 'gh api failed'), { status });
    }
  }
  const res = await fetch(`${apiBase}${path}`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'release-gate' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw Object.assign(new Error(`GitHub answered ${res.status}`), { status: res.status });
  return res.json();
};
const health = async (base) => {
  try {
    const res = await fetch(`${base.replace(/\/+$/, '')}/api/health`, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    const j = await res.json().catch(() => null);
    if (!j) return { reachable: false, error: `answered ${res.status}, not health` };
    return { reachable: true, ok: j.ok === true, env: j.env, sha: j.sha || null, commit: j.commit || null, startedAt: j.startedAt || null };
  } catch (e) {
    return { reachable: false, error: e.cause?.code || e.name === 'TimeoutError' ? (e.cause?.code || 'timeout') : e.message };
  }
};
const git = realGit((a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }));

// G-SWITCH: the registry at the target and at the branch (GATE.md 4.2).
const loadFeatures = async (now, before) => {
  if (now === null) return null;
  const dir = mkdtempSync(join(tmpdir(), 'gate-features-'));
  const load = async (text, name) => {
    if (text === null) return {};
    const file = join(dir, `${name}.mjs`);
    writeFileSync(file, text);
    return (await import(pathToFileURL(file).href)).FEATURES || {};
  };
  try {
    const [a, b] = [await load(now, 'now'), await load(before, 'before')];
    return { newKeys: Object.keys(a).filter((k) => !(k in b)).map((k) => ({ key: k, existing: a[k]?.existing })) };
  } catch (e) {
    return { error: `could not be read (${e.message})` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

// After approval (GATE_EXPECT_SHA, the promote job), G-OK reads this run's
// own approval record; by hand there is no run, so it refuses.
const approvalRun = expect ? env.GITHUB_RUN_ID || 'none' : undefined;
const facts = await gather({ rules, inputs, forWhat, now: Date.now(), repo, git, api, health, loadFeatures, approvalRun });
const ev = evaluate(facts);
if (expect && ev.target !== expect) {
  ev.pass = false;
  ev.errors.push(`The commit is now ${ev.target ? ev.target.slice(0, 7) : 'unknown'}, not ${expect.slice(0, 7)}, the one the report you approved named. Run Promote again.`);
}
const text = report(ev);
console.log(text);
if (inputs.dryRun) console.log('\nDry run: nothing is promoted.');

if (env.GITHUB_STEP_SUMMARY) {
  const title = forWhat === 'demo' ? 'Demo follow: the gate' : inputs.dryRun ? 'Promote (dry run): the report' : 'Promote: the report';
  appendFileSync(env.GITHUB_STEP_SUMMARY, `## ${title}\n\n\`\`\`\n${text}\n\`\`\`\n${inputs.dryRun ? '\nDry run: nothing is promoted.\n' : ''}`);
}
if (env.GITHUB_OUTPUT) {
  appendFileSync(env.GITHUB_OUTPUT, `sha=${ev.target || ''}\ntag=${ev.tag}\nprevious=${ev.previous || ''}\npass=${ev.pass}\n`);
}
const tagFile = flag('tag-message');
if (tagFile) {
  const lines = [`${ev.tag}: ${ev.target}`, ''];
  if (ev.overrides.length) lines.push(`Overrides: ${ev.overrides.join(', ')}`, `Reason: ${inputs.reason}`, '');
  writeFileSync(tagFile, `${lines.join('\n')}${text}\n`);
}
process.exit(ev.pass ? 0 : 1);

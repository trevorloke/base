// The release gate's rules (GATE.md 2): pure functions over facts, and one
// function (gather) that collects those facts from git, GitHub and the
// health answers. scripts/release-gate.mjs runs it for Promote;
// server/test/release-gate.test.js runs it over made-up answers.
//
// Nothing here prints a value about people: the facts are commits, times,
// counts, check names and the owner's own override reason.
import { classify, addedLines } from './risk-class.mjs';

// ── The checks (GATE.md 2.1) ──
// id → [short id, what the report calls it]
const CHECKS = [
  ['main', 'G-MAIN', 'On main'],
  ['ff', 'G-FF', 'The branch can move straight to it'],
  ['ci', 'G-CI', 'Tests passed (base-win)'],
  ['smoke', 'G-SMOKE', 'Browser tests, quick set'],
  ['full', 'G-FULL', 'Browser tests, full set'],
  ['live', 'G-LIVE', 'Staging runs it, healthy'],
  ['soak', 'G-SOAK', 'Time on staging'],
  ['suite', 'G-SUITE', 'Staging walk-through'],
  ['check', 'G-CHECK', 'Daily staging check'],
  ['demo', 'G-DEMO', 'demo.base.win runs it'],
  ['democheck', 'G-DEMOCHECK', 'Demo check'],
  ['class', 'G-CLASS', 'Risk classes'],
  ['note', 'G-NOTE', 'Release note'],
  ['switch', 'G-SWITCH', 'New features ship off for live clients'],
  ['when', 'G-WHEN', 'Not in a no-release window'],
  ['ok', 'G-OK', 'Your approval in GitHub'],
];
export const CHECK_IDS = CHECKS.map(([id]) => id);
const LABEL = Object.fromEntries(CHECKS.map(([id, , label]) => [id, label]));
const SHORT = Object.fromEntries(CHECKS.map(([id, short]) => [id, short]));

// What `accept` may name, and the check each one is about. Every other check
// can never be overridden. `soak` means the floor (soakFloorHours), never no
// soak at all. `class` covers G-CLASS's rules: a second risk:data change in
// one release, a PR without its timing, and a risk:data change outside Monday
// to Wednesday (only at a time G-WHEN itself allows, never through accept: when).
export const ACCEPTABLE = { soak: 'soak', 'check-findings': 'check', demo: 'demo', 'demo-check': 'democheck', when: 'when', class: 'class' };

const DEFAULTS = {
  soakHours: 24, soakFloorHours: 1, demoSoakHours: 18, minReason: 20, tz: 'America/Vancouver',
  docsOnly: ['**/*.md', 'docs/**', '!docs/releases/**'], noRelease: [], fridayNoonPacific: true, tuesdayDeploy: false,
  require: ['main', 'ff', 'ci', 'live', 'soak', 'suite', 'check', 'class', 'note', 'when', 'ok'],
  ciCheck: 'base-win', smokeCheck: 'browser-smoke', stagingUrl: 'https://staging.base.win', demoUrl: 'https://demo.base.win',
  // G-OK's mode. reviewer: GitHub holds the promote job until a required
  // reviewer of the production environment approves it. start: starting
  // Promote (dry_run unticked) is the approval; nothing waits, but the
  // production environment must still exist (its main-only branch rule is
  // what keeps a run from another branch away from production).
  approval: 'reviewer',
};

export const loadRules = (raw = {}) => {
  const r = { ...DEFAULTS, ...raw };
  for (const id of r.require) if (!CHECK_IDS.includes(id)) throw new Error(`release-gate.json: require names “${id}”, which is not a check`);
  if (!(r.soakFloorHours >= 1)) throw new Error('release-gate.json: soakFloorHours is never below 1');
  if (!['reviewer', 'start'].includes(r.approval)) throw new Error(`release-gate.json: approval is “reviewer” or “start”, not “${r.approval}”`);
  if (r.tuesdayDeploy) throw new Error('release-gate.json: tuesdayDeploy needs deploy-approved.yml, which is not built yet (GATE.md 2.6, W10)');
  return r;
};

// What each kind of run requires. The demo follows staging (DEMO.md 3.3):
// no approval, no release note, no window; its own shorter soak.
const profile = (rules, forWhat) => {
  if (forWhat === 'demo') {
    return { require: ['main', 'ff', 'ci', ...(rules.require.includes('smoke') ? ['smoke'] : []), 'live', 'soak', 'suite', 'check'], soakHours: rules.demoSoakHours, branch: 'demo' };
  }
  return { require: rules.require, soakHours: rules.soakHours, branch: 'production' };
};

// ── Inputs (GATE.md 2.5) ──
export const parseInputs = (raw = {}, rules = loadRules(), forWhat = 'production') => {
  const errors = [];
  const base = profile(rules, forWhat).soakHours;
  const ref = String(raw.ref || '').trim();
  const reason = String(raw.reason || '').replace(/\s+/g, ' ').trim();
  const accept = new Set();
  for (const word of String(raw.accept || '').split(/[,\s]+/).map((w) => w.trim().toLowerCase()).filter(Boolean)) {
    if (ACCEPTABLE[word]) accept.add(word);
    else if (CHECK_IDS.includes(word)) errors.push(`accept: “${word}” cannot be overridden (${LABEL[word]})`);
    else errors.push(`accept: “${word}” is not a check that can be accepted (any of ${Object.keys(ACCEPTABLE).join(', ')})`);
  }
  let soakHours = base;
  const rawSoak = String(raw.soak_hours ?? '').trim();
  if (rawSoak) {
    const n = Number(rawSoak);
    if (!Number.isFinite(n)) errors.push(`soak_hours must be a number of hours, not “${rawSoak.slice(0, 20)}”`);
    else if (n < rules.soakFloorHours) errors.push(`soak_hours must be at least ${rules.soakFloorHours} (never below ${rules.soakFloorHours} hour${rules.soakFloorHours === 1 ? '' : 's'}): Promote never skips staging`);
    else soakHours = n;
  }
  if (accept.has('soak') && !rawSoak) soakHours = rules.soakFloorHours;
  const soakLowered = soakHours < base;
  const overriding = soakLowered || accept.size > 0;
  if (overriding && reason.length < rules.minReason) errors.push(`Write why you are overriding (at least ${rules.minReason} characters).`);
  return { ref, soakHours, soakLowered, accept, reason, dryRun: raw.dry_run === true || raw.dry_run === 'true', errors };
};

// ── Small helpers ──
const short = (s) => (s ? String(s).slice(0, 7) : 'unknown');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const fmtHours = (ms) => {
  const m = Math.max(0, Math.floor(ms / 60_000));
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} m`;
};
const hoursWord = (h) => `${Number.isInteger(h) ? h : h.toFixed(1)} h`;

// A glob over repository paths: ** any depth, * within one folder; a leading
// ! takes the match away again.
const globRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0000').replace(/\*\*/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\u0000/g, '(?:.*/)?').replace(/\u0001/g, '.*')}$`);
export const matchesDocs = (file, patterns) => {
  let hit = false;
  for (const p of patterns) {
    if (p.startsWith('!')) { if (globRe(p.slice(1)).test(file)) hit = false; } else if (globRe(p).test(file)) hit = true;
  }
  return hit;
};
export const docsOnly = (files, patterns) => files.every((f) => matchesDocs(f, patterns));

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// B.C. stays on UTC-7 all year from March 8, 2026 (server/lib/tzcheck.js). A
// runtime whose time-zone rules predate that would put Friday noon an hour
// off in winter, so for Vancouver it then uses UTC-7 itself.
const BC_ALL_YEAR = Date.parse('2026-03-08T10:00:00Z');
const staleBC = (() => {
  try { return Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Vancouver', hour: 'numeric', hourCycle: 'h23' }).format(new Date('2026-11-15T20:00:00Z'))) !== 13; } catch { return false; }
})();
// The wall clock in the owner's time zone (Vancouver).
export const pacific = (ms, tz = DEFAULTS.tz) => {
  const zone = tz === 'America/Vancouver' && staleBC && ms >= BC_ALL_YEAR ? 'Etc/GMT+7' : tz;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const weekday = DAYS.indexOf(parts.weekday);
  const hour = Number(parts.hour);
  const minute = Number(parts.minute);
  const hm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return { weekday, date: `${parts.year}-${parts.month}-${parts.day}`, hour, minute, hm, label: `${parts.weekday} ${hm}` };
};

// G-WHEN: after 12:00 Pacific on Friday, Saturday, Sunday, or a noRelease range.
export const whenCheck = (now, rules) => {
  const p = pacific(now, rules.tz);
  for (const r of rules.noRelease || []) {
    if (p.date >= r.from && p.date <= r.to) return { ok: false, message: `${p.date} is in a no-release window (${r.why}, ${r.from} to ${r.to}). An urgent fix may go with accept: when and a reason.` };
  }
  if (p.weekday === 6 || p.weekday === 0) return { ok: false, message: `It is ${DAY_NAMES[p.weekday]} ${p.hm} in Vancouver: no releases on a weekend. An urgent fix may go with accept: when and a reason.` };
  if (rules.fridayNoonPacific && p.weekday === 5 && p.hour >= 12) {
    return { ok: false, message: `It is Friday ${p.hm} in Vancouver: releases go before 12:00 on Friday. An urgent fix may go with accept: when and a reason.` };
  }
  return { ok: true, message: `${p.label} in Vancouver` };
};

// G-SOAK (GATE.md 2.3). deployments: the staging-live timeline, newest first,
// each marked `same` when its commit has the code staging runs now (the same
// commit, or one whose difference is documents only). The soak starts at the
// oldest record of that run, or at staging's own startedAt when the watcher
// saw the deploy late (but never before the previous different commit).
export const soakStart = ({ deployments = [], staging = {}, target, chain = [target] }) => {
  const run = [];
  let endedBy = null;
  for (const d of deployments) {
    if (d.same) run.push(d);
    else { endedBy = d; break; }
  }
  const a = run.length ? Date.parse(run[run.length - 1].created_at) : null;
  let b = null;
  const started = Date.parse(staging?.startedAt || '');
  if (staging?.sha && chain.includes(staging.sha) && Number.isFinite(started) && (!endedBy || started > Date.parse(endedBy.created_at))) b = started;
  const candidates = [a, b].filter((x) => x !== null && Number.isFinite(x));
  const start = candidates.length ? Math.min(...candidates) : null;
  const from = start === null ? null : start === a ? 'deployment' : 'startedAt';
  // A restart on the same commit: staging started after its newest record.
  const newest = run.length ? Date.parse(run[0].created_at) : null;
  const restartedAt = newest !== null && Number.isFinite(started) && started > newest + 60_000 ? started : null;
  const targetSeen = staging?.sha === target || run.some((d) => d.sha === target);
  return { start, from, restartedAt, targetSeen };
};

// The staging check's status description: "code n · content n · setting n · owner n".
export const parseCheck = (description = '') => {
  const out = {};
  for (const k of ['code', 'content', 'setting', 'owner']) {
    const m = new RegExp(`\\b${k}(?: steps)? (\\d+)`).exec(description);
    if (m) out[k] = Number(m[1]);
  }
  if (out.code === undefined && out.content === undefined && out.setting === undefined) return out.owner !== undefined ? { code: 0, content: 0, setting: 0, owner: out.owner } : null;
  return { code: 0, content: 0, setting: 0, owner: 0, ...out };
};

// ── Release notes (GATE.md 5.1): a json block first, then the long words ──
const KINDS = ['fix', 'new', 'change'];
export const parseNote = (path, text) => {
  const errors = [];
  const name = String(path).split('/').pop();
  // An urgent fix: <date>-fix.md, and a second one that day <date>-fix-2.md.
  const m = /^(\d{4}-\d\d-\d\d)(-fix(?:-[2-9]|-[1-9]\d+)?)?\.md$/.exec(name);
  if (!m) errors.push(`${path}: name it docs/releases/<yyyy-mm-dd>.md (or <yyyy-mm-dd>-fix.md for an urgent fix, -fix-2.md for a second one that day)`);
  const block = /^```json[ \t]*\r?\n([\s\S]*?)\r?\n```/.exec(String(text).trimStart());
  if (!block) return { ok: false, errors: [...errors, `${path}: it must start with a \`\`\`json block (docs/PROMOTE.md shows one)`] };
  let note;
  try { note = JSON.parse(block[1]); } catch (e) { return { ok: false, errors: [...errors, `${path}: its json block is not valid JSON (${e.message})`] }; }
  if (!note || typeof note !== 'object' || Array.isArray(note)) return { ok: false, errors: [...errors, `${path}: its json block must be an object`] };
  if (m && note.release !== m[1]) errors.push(`${path}: release is ${note.release}, not the file's date ${m[1]}`);
  if (!Array.isArray(note.items)) errors.push(`${path}: items must be a list`);
  const counts = { fix: 0, new: 0, change: 0 };
  for (const [i, it] of (Array.isArray(note.items) ? note.items : []).entries()) {
    if (!KINDS.includes(it?.kind)) { errors.push(`${path}: item ${i + 1} has kind “${it?.kind}”; use fix, new or change`); continue; }
    counts[it.kind] += 1;
    if (typeof it.text !== 'string' || !it.text.trim() || /\n/.test(it.text) || it.text.length > 90) errors.push(`${path}: item ${i + 1}'s text must be one line of 90 characters or fewer`);
    if (it.kind === 'new' && (typeof it.feature !== 'string' || !it.feature)) errors.push(`${path}: item ${i + 1} is new but names no feature (shared/features.js)`);
  }
  if (m?.[2] && (counts.new || counts.change)) errors.push(`${path}: an urgent fix's note holds fixes only`);
  if (note.next !== undefined && !Array.isArray(note.next)) errors.push(`${path}: next must be a list`);
  if (note.ok !== undefined && note.ok !== null && typeof note.ok !== 'string') errors.push(`${path}: ok is the owner's written OK, or null`);
  return { ok: errors.length === 0, errors, note, counts, release: note.release };
};

export const releaseTag = (date, tags = []) => {
  const base = `release-${date}`;
  if (!tags.includes(base)) return base;
  for (let n = 2; ; n += 1) if (!tags.includes(`${base}-${n}`)) return `${base}-${n}`;
};

// ── The checks over the facts ──
const statusLine = (st) => (st ? `${st.state}${st.description ? `: ${st.description}` : ''}` : 'none');

const run = {
  main: (f) => (f.main?.contains
    ? { ok: true, message: 'On main' }
    : { ok: false, message: `${short(f.target.sha)} is not on main. Promote moves only what main holds.` }),
  ff: (f) => {
    const name = f.branch?.name || 'production';
    if (f.branch?.sha && f.branch.sha === f.target.sha) return { ok: false, message: `${name} already runs ${short(f.target.sha)}: nothing new to promote` };
    if (f.branch?.ff) return { ok: true, message: `${name === 'production' ? 'Production' : 'The demo'} can move straight to it` };
    return { ok: false, message: `${name} has commits that ${short(f.target.sha)} does not. ${name === 'production' ? 'Merge them into main first; production is never rewritten.' : 'The demo never moves backwards by itself (GATE.md 7.2).'}` };
  },
  ci: (f) => {
    const c = f.checkRuns?.[f.rules.ciCheck] || 'none';
    return c === 'success' ? { ok: true, message: `Tests passed (${f.rules.ciCheck})` } : { ok: false, message: `Tests (${f.rules.ciCheck}) have not passed on ${short(f.target.sha)} (it is: ${c}). Wait for green, or fix main.` };
  },
  smoke: (f) => {
    const c = f.checkRuns?.[f.rules.smokeCheck] || 'none';
    return c === 'success' ? { ok: true, message: 'Browser tests, quick set, passed' } : { ok: false, message: `Browser tests, quick set (${f.rules.smokeCheck}), have not passed on ${short(f.target.sha)} (it is: ${c})` };
  },
  full: (f) => {
    const st = f.statuses?.['browser-full'];
    return st?.state === 'success' ? { ok: true, message: 'Browser tests, full set, passed' } : { ok: false, message: `Browser tests, full set (browser-full), have not passed on ${short(f.target.sha)} (it is: ${statusLine(st)}). Actions → Browser tests (full) → Run workflow with this commit.` };
  },
  live: (f) => {
    const s = f.staging || {};
    const host = hostOf(f.rules.stagingUrl);
    if (!s.reachable) return { ok: false, message: `${host} did not answer (${s.error || 'no answer'})` };
    if (s.env !== 'staging') return { ok: false, message: `${host} says env “${s.env}”, not staging` };
    if (!s.ok) return { ok: false, message: `${host} is not healthy (its database is not reachable)` };
    if (!s.sha) return { ok: false, message: `${host} does not say its full commit (it runs a version from before the gate; deploy main there first)` };
    if (!f.chain?.ok) {
      const why = f.chain?.why === 'code' ? `it changes code since (${(f.chain.files || []).slice(0, 5).join(', ')})`
        : f.chain?.why === 'behind' ? 'staging has not deployed it yet' : 'it is not a later commit of the same line';
      return { ok: false, message: `Staging runs ${short(s.sha)}, not ${short(f.target.sha)}: ${why}` };
    }
    return { ok: true, message: `Staging runs ${short(s.sha)}, healthy` };
  },
  soak: (f, ctx) => {
    const need = ctx.soakHours;
    const s = ctx.soak;
    if (s.start === null) return { ok: false, overridable: false, message: `No record yet of staging running ${short(f.target.sha)}. The staging watcher writes one within 15 minutes of a deploy.` };
    if (!s.targetSeen) return { ok: false, overridable: false, message: `No record of staging running ${short(f.target.sha)} itself (only later commits with the same code). Promote what staging runs: leave ref blank.` };
    const on = f.now - s.start;
    if (on >= need * 3600_000) return { ok: true, message: `On staging for ${fmtHours(on)} (needs ${hoursWord(need)})` };
    const until = pacific(s.start + need * 3600_000, f.rules.tz).label;
    // Lowering it is soak_hours itself; accept never goes below the floor.
    return { ok: false, overridable: false, message: `On staging for ${fmtHours(on)}; needs ${hoursWord(need)}. Wait until ${until}, or set soak_hours (at least ${f.rules.soakFloorHours}) with a reason.` };
  },
  suite: (f) => {
    const st = f.statuses?.['staging-suite'];
    if (!st) return { ok: false, message: `The staging walk-through has not run on ${short(f.target.sha)}; run Actions → Staging suite → Run workflow` };
    return st.state === 'success' ? { ok: true, message: `Staging walk-through passed${st.description ? ` (${st.description})` : ''}` } : { ok: false, message: `The staging walk-through failed: ${st.description || st.state}. Its issue and run say which step. Run it again: Actions → Staging suite → Run workflow.` };
  },
  check: (f) => {
    const st = f.statuses?.['staging-check'];
    if (!st) return { ok: false, overridable: false, message: `The staging check has not run on ${short(f.target.sha)}; run Actions → Staging check → Run workflow` };
    const when = st.created_at ? ` (${pacific(Date.parse(st.created_at), f.rules.tz).label})` : '';
    if (st.state === 'success') return { ok: true, message: `Daily staging check passed${when}${/owner/.test(st.description || '') ? `; ${st.description.replace(/^passed\s*·\s*/, '')} waiting (they hold nothing up)` : ''}` };
    const counts = st.state === 'failure' ? parseCheck(st.description) : null;
    if (!counts) return { ok: false, overridable: false, message: `The staging check did not finish on ${short(f.target.sha)} (${statusLine(st)}); run it again: Actions → Staging check → Run workflow` };
    if (counts.code > 0) return { ok: false, overridable: false, message: `The staging check found ${plural(counts.code, 'code finding')} on ${short(f.target.sha)} (${st.description}); code findings are never accepted. Fix it on main.` };
    if (f.for === 'demo') return { ok: true, message: `Daily staging check: no code findings (${st.description})` };
    return { ok: false, overridable: true, message: `The staging check found ${st.description}${when}. If they are a visitor's typing or a setting, accept: check-findings with a reason.` };
  },
  demo: (f, ctx) => {
    if (ctx.soakHours < f.rules.demoSoakHours) return { skip: `skipped: the soak asked for is under ${f.rules.demoSoakHours} h, so the demo cannot have moved yet` };
    const d = f.demo || {};
    if (!d.reachable) return { ok: false, overridable: true, message: `${hostOf(f.rules.demoUrl)} did not answer (${d.error || 'no answer'})` };
    if (!d.ok || !ctx.chain.includes(d.sha)) return { ok: false, overridable: true, message: `${hostOf(f.rules.demoUrl)} runs ${short(d.sha)}${d.ok ? '' : ', not healthy'}, not ${short(f.target.sha)}` };
    return { ok: true, message: `${hostOf(f.rules.demoUrl)} runs ${short(d.sha)}` };
  },
  democheck: (f, ctx) => {
    if (ctx.soakHours < f.rules.demoSoakHours) return { skip: `skipped with ${SHORT.demo}` };
    const st = f.statuses?.['demo-check'];
    return st?.state === 'success' ? { ok: true, message: 'Demo check passed' } : { ok: false, overridable: true, message: `The demo check has not passed on ${short(f.target.sha)} (it is: ${statusLine(st)})` };
  },
  class: (f) => {
    const merges = f.merges || [];
    // A risk:data change the release undoes again (a revert later in the
    // range) leaves no risky SQL in the release's net change, so it does
    // not count. A hand label is the owner's to remove from the PR.
    const labelled = (m) => (m.labels || []).includes('risk:data');
    const undone = (m) => m.riskData && !labelled(m) && f.net && f.net.riskData === false;
    const isRisk = (m) => (m.riskData && !undone(m)) || labelled(m);
    const isInfra = (m) => m.infra || (m.labels || []).includes('infra');
    const notes = merges.filter((m) => isInfra(m) && [0, 4, 5, 6].includes(pacific(Date.parse(m.date), f.rules.tz).weekday))
      .map((m) => `An infra change merged on ${pacific(Date.parse(m.date), f.rules.tz).label} (${prOf(m)}): it took effect when it merged, not now. Infra merges Monday to Wednesday (VISION-PIPELINE 3.7).`);
    for (const m of merges.filter(undone)) notes.push(`The risk:data change ${prOf(m)} is undone later in this release (none of its start-up SQL is in the release), so it does not count.`);
    if (f.unlabelled) notes.push(`${plural(f.unlabelled, 'older commit')} in this release ${f.unlabelled === 1 ? 'was' : 'were'} classified by ${f.unlabelled === 1 ? 'its' : 'their'} changes only, not ${f.unlabelled === 1 ? 'its' : 'their'} PR labels.`);
    const risky = merges.filter(isRisk);
    if (!risky.length) return { ok: true, message: `No risk:data change in this release${notes.length ? `; ${plural(notes.length, 'note')} below` : ''}`, notes };
    const day = pacific(f.now, f.rules.tz).weekday;
    const offDay = ![1, 2, 3].includes(day);
    const list = risky.map(prOf).join(', ');
    const what = risky.length > 1 ? `Risk:data changes (${list})` : `A risk:data change (${list})`;
    if (offDay && !whenCheck(f.now, f.rules).ok) return { ok: false, overridable: false, notes, message: `A risk:data change is in this release (${list}): outside Monday to Wednesday it ships only at a time G-WHEN allows (a weekday, before 12:00 on Friday, outside no-release windows), never through accept: when. Promote it on Monday, or promote the commit before it.` };
    const problems = [];
    if (offDay) problems.push(`${what} on ${DAY_NAMES[day]}: data changes ship Monday to Wednesday unless you accept`);
    if (risky.length > 1) problems.push(`${risky.length} risk:data changes (${list}): the Tuesday lane takes one a week`);
    for (const m of risky) if (!/^\s*timing:/im.test(m.body || '')) problems.push(`the PR for ${prOf(m)} does not record its timing (a line starting “Timing:” with the lock time on the seeded copy)`);
    if (problems.length) {
      // Accepted on an off day, the report says so plainly.
      const accepted = offDay ? `${what} ${risky.length > 1 ? 'ship' : 'ships'} on ${DAY_NAMES[day]}, outside Monday to Wednesday${problems.length > 1 ? `; also: ${problems.slice(1).join('; ')}` : ''}` : undefined;
      return { ok: false, overridable: true, notes, accepted, message: `${problems.join('; ')}. accept: class with a reason if you have checked.` };
    }
    return { ok: true, notes, message: `One risk:data change (${prOf(risky[0])}), timed, on a ${DAY_NAMES[day]}` };
  },
  note: (f) => {
    const fresh = f.notes?.fresh || [];
    // The note is in the release itself: a note merged afterwards is a new
    // commit staging must run (docs/releases/ is not docs-only), so an
    // urgent fix carries its note in its own pull request.
    if (!fresh.length) return { ok: false, message: `No new release note since ${f.branch?.name || 'production'}: the release merges docs/releases/<yyyy-mm-dd>.md (the day you will promote it) before the cut-off; an urgent fix carries docs/releases/<yyyy-mm-dd>-fix.md in the fix’s own pull request (docs/PROMOTE.md shows the shape).` };
    const parsed = fresh.map((n) => parseNote(n.path, n.text));
    const bad = parsed.flatMap((p) => p.errors);
    if (bad.length) return { ok: false, message: bad.slice(0, 3).join('; ') };
    // A note production holds under another name (renamed to the day it
    // really shipped) is not new: the same items as a note that is gone.
    const gone = new Set((f.notes.gone || []).map((n) => parseNote(n.path, n.text)).filter((p) => p.ok).map((p) => itemsKey(p.note)));
    const renamed = (p) => gone.has(itemsKey(p.note));
    const added = parsed.map((p, i) => ({ ...p, path: fresh[i].path })).filter((p) => !renamed(p));
    if (!added.length) return { ok: false, message: `No new release note since ${f.branch?.name || 'production'}: ${plural(parsed.length, 'note')} in it ${parsed.length === 1 ? 'is a note' : 'are notes'} production already holds under another name. The release needs its own docs/releases/<yyyy-mm-dd>.md, named for today.` };
    // Every date a client reads is the day the release reached them: each
    // new note is named for today in Vancouver, the day Promote runs (the
    // release tag's day too). It cannot be accepted: a release that slips
    // renames its note (docs/PROMOTE.md, "When a release slips").
    const today = pacific(f.now, f.rules.tz).date;
    const wrong = added.filter((p) => p.release !== today);
    if (wrong.length) {
      // A note dated on or before the newest note production holds may be a
      // shipped note, renamed and edited (its items no longer match): never
      // tell anyone to date that one today.
      const shipped = (f.notes.held || []).map((p) => (p.match(/(\d{4}-\d\d-\d\d)[^/]*\.md$/) || [])[1]).filter(Boolean).sort().pop() || null;
      const past = wrong.filter((p) => shipped && p.release <= shipped);
      const ahead = wrong.filter((p) => !past.includes(p));
      const to = (list) => list.map((p) => p.path.replace(/\d{4}-\d\d-\d\d(?=[^/]*$)/, today)).join(', ');
      const say = wrong.map((p) => `${p.path} is dated ${p.release}`).join('; ');
      const parts = [`${say}, but this release reaches production today, ${today} in Vancouver. A note is named for the day it reaches clients, never a planned day.`];
      if (ahead.length) parts.push(`Rename ${past.length ? `${ahead.map((p) => p.path).join(', ')} ` : 'it '}to ${to(ahead)} (and its "release" to "${today}"), run node scripts/whatsnew-build.mjs, merge that, and Promote once staging runs it.`);
      if (past.length) parts.push(`${past.map((p) => p.path).join(', ')} ${past.length === 1 ? 'is' : 'are'} dated on or before ${shipped}, the newest note production holds. If ${past.length === 1 ? 'it is a note' : 'they are notes'} production already shipped under another name, ${past.length === 1 ? 'its' : 'their'} items must match production's exactly (an edited item reads as a new note): never date a shipped note today. If ${past.length === 1 ? 'it is' : 'they are'} new, name ${past.length === 1 ? 'it' : 'them'} for today (${to(past)}).`);
      return { ok: false, message: parts.join(' ') };
    }
    const newest = added.map((p) => p.release).sort().pop();
    if (f.notes.builder && !(f.notes.whatsnew || '').includes(`"${newest}"`)) return { ok: false, message: `shared/whatsnew.json was not rebuilt from the note ${newest} (node scripts/whatsnew-build.mjs, then commit it)` };
    const c = added.reduce((n, p) => ({ fix: n.fix + p.counts.fix, new: n.new + p.counts.new, change: n.change + p.counts.change }), { fix: 0, new: 0, change: 0 });
    const moved = parsed.length - added.length;
    return { ok: true, message: `Release note ${newest}, today in Vancouver: ${plural(c.fix, 'fix', 'fixes')}, ${c.new} new${c.new ? ' (off for clients)' : ''}, ${plural(c.change, 'change')}${moved ? `; ${plural(moved, 'older note')} renamed to the day ${moved === 1 ? 'it' : 'they'} shipped` : ''}` };
  },
  switch: (f) => {
    const x = f.features;
    if (!x) return { ok: false, message: 'shared/features.js is not on this commit (the switches come with GATE G3)' };
    if (x.error) return { ok: false, message: `shared/features.js: ${x.error}` };
    const on = x.newKeys.filter((k) => k.existing !== false);
    if (on.length) return { ok: false, message: `New features must ship off for live clients (existing: false): ${on.map((k) => k.key).join(', ')}` };
    return { ok: true, message: x.newKeys.length ? `${plural(x.newKeys.length, 'new feature')}, each off for live clients` : 'No new features' };
  },
  when: (f) => whenCheck(f.now, f.rules),
  ok: (f) => {
    const e = f.environment || {};
    if (f.rules.approval === 'start') {
      // The owner's decision (Dec 2, 2026): starting Promote is the approval.
      // The environment must still exist: GitHub would otherwise make it on
      // the fly, without the main-only branch rule.
      if (f.afterApproval) return { ok: true, message: 'Started by you: no reviewer needed (release-gate.json approval: start)' };
      if (e.error) return { ok: false, message: `Could not read the production environment (${e.error}), so nothing moves. Run Promote again.` };
      if (!e.exists) return { ok: false, message: 'GitHub has no production environment. Settings → Environments → New environment → production → Deployment branches and tags → Selected → main → Save protection rules.' };
      return { ok: true, message: 'No reviewer needed: starting Promote is the approval (release-gate.json approval: start)' };
    }
    // After approval (the promote job): GitHub makes an environment a job
    // names if it does not exist, with no reviewer, and then nothing waits.
    // So this run's own approval record decides, and unknown refuses.
    if (f.afterApproval) {
      const a = f.approval || {};
      if (a.approved) return { ok: true, message: 'You approved this run in GitHub (environment production)' };
      if (a.error) return { ok: false, message: `Could not read this run’s approval (${a.error}), so nothing moves. Run Promote again.` };
      return { ok: false, message: 'GitHub has no approval of this run for the production environment, so nothing moves. Settings → Environments → production → Required reviewers → add yourself → Save protection rules, then run Promote again.' };
    }
    if (e.error) return { ok: true, message: `Could not read the production environment (${e.error}). GitHub still asks you to approve when it is set up as docs/PROMOTE.md says.`, warn: true };
    if (!e.exists) return { ok: false, message: 'GitHub has no production environment yet. Settings → Environments → New environment → production → Required reviewers → add yourself → Save protection rules.' };
    if (!(e.reviewers > 0)) return { ok: false, message: 'The production environment has no required reviewer, so nothing would wait for you. Settings → Environments → production → Required reviewers → add yourself → Save protection rules.' };
    return { ok: true, message: 'You approve in GitHub before anything moves (environment production)' };
  },
};
// A note's items, as one string: the same items are the same note, whatever its name.
const itemsKey = (note) => JSON.stringify(note?.items ?? null);
const hostOf = (url) => { try { return new URL(url).host; } catch { return String(url); } };
const prOf = (m) => { const n = /#(\d+)/.exec(m.subject || ''); return n ? `#${n[1]}` : short(m.sha); };

// facts → { pass, target, results: [{ id, short, label, state, message }], … }
// state: pass, fail, accepted, skipped, not-required.
export const evaluate = (facts) => {
  const f = { for: 'production', ...facts };
  const prof = profile(f.rules, f.for);
  const inputs = f.inputs || parseInputs({}, f.rules, f.for);
  const tag = releaseTag(pacific(f.now, f.rules.tz).date, f.tags || []);
  const base = { for: f.for, inputs, tag, overrides: [], notes: [], soak: null, chain: f.chain };
  if (!f.target?.sha) {
    return { ...base, pass: false, target: null, results: [], errors: [...inputs.errors, `No commit to promote: ${f.target?.error || 'unknown'}`] };
  }
  const chain = f.chain?.ok ? f.chain.commits : [f.target.sha];
  const soak = soakStart({ deployments: f.deployments, staging: f.staging, target: f.target.sha, chain });
  const ctx = { soakHours: inputs.soakHours, soak, chain };
  const results = [];
  const notes = [];
  for (const id of CHECK_IDS) {
    const required = prof.require.includes(id);
    let r;
    try { r = run[id](f, ctx); } catch (e) { r = { ok: false, message: `could not be checked (${e.message})` }; }
    notes.push(...(r.notes || []));
    const acceptWord = Object.keys(ACCEPTABLE).find((k) => ACCEPTABLE[k] === id);
    let state;
    if (!required) state = 'not-required';
    else if (r.skip) state = 'skipped';
    else if (r.ok) state = 'pass';
    else if (acceptWord && acceptWord !== 'soak' && r.overridable !== false && inputs.accept.has(acceptWord)) state = 'accepted';
    else state = 'fail';
    const message = r.skip ? `${LABEL[id]}: ${r.skip}` : `${state === 'accepted' && r.accepted ? r.accepted : r.message}${required ? '' : ' — not required yet'}`;
    results.push({ id, short: SHORT[id], label: LABEL[id], state, message });
  }
  const overrides = [];
  if (inputs.soakLowered) overrides.push(`soak_hours ${inputs.soakHours} (normally ${prof.soakHours})`);
  for (const r of results) if (r.state === 'accepted') overrides.push(`accept ${Object.keys(ACCEPTABLE).find((k) => ACCEPTABLE[k] === r.id)} (${r.short})`);
  if (soak.restartedAt) notes.push(`Staging restarted at ${pacific(soak.restartedAt, f.rules.tz).label}; Render → base-win-staging → Events says why. Look before ${f.rules.approval === 'start' ? 'promoting' : 'approving'}.`);
  const pass = inputs.errors.length === 0 && results.every((r) => r.state !== 'fail');
  return { ...base, approval: f.rules.approval, pass, target: f.target.sha, subject: f.target.subject, results, overrides, notes, soak, errors: inputs.errors, merges: f.merges || [], docs: f.chain?.ok ? f.chain : null, previous: f.branch?.sha || null };
};

const MARK = { pass: '✓', accepted: '✓', fail: '✗', skipped: '–', 'not-required': '–' };
export const report = (ev) => {
  const lines = [];
  const what = ev.for === 'demo' ? 'Demo follow' : `Release ${ev.tag.replace(/^release-/, '')}`;
  lines.push(ev.target ? `${what} · ${short(ev.target)} "${ev.subject || ''}"` : what);
  if (ev.target && ev.merges?.length) lines.push(`Since ${ev.for === 'demo' ? 'the demo' : 'production'}: ${ev.merges.map((m) => `${prOf(m)}${/from [\w.-]+\/([\w./-]+)/.test(m.subject || '') ? ` ${/from [\w.-]+\/([\w./-]+)/.exec(m.subject)[1]}` : ''}`).join(', ')}`);
  if (ev.docs && ev.docs.commits.length > 1) lines.push(`Docs-only merges since ${short(ev.target)}: ${ev.docs.commits.length - 1} (files: ${ev.docs.docsFiles.slice(0, 8).join(', ')})`);
  lines.push('');
  for (const e of ev.errors || []) lines.push(`  ✗ ${e}`);
  for (const r of ev.results) lines.push(`  ${MARK[r.state]} ${r.message}${r.state === 'accepted' ? ' — accepted' : ''}`);
  if (ev.notes?.length) { lines.push(''); for (const n of ev.notes) lines.push(n); }
  if (ev.overrides?.length) { lines.push(''); lines.push(`Overrides: ${ev.overrides.join(', ')}. Reason: ${ev.inputs.reason}`); }
  lines.push('');
  if (ev.pass) lines.push(ev.for === 'demo' ? `The demo may move to ${short(ev.target)}.` : `Promote may go ahead: ${short(ev.target)} as ${ev.tag}${ev.approval === 'start' ? (ev.inputs?.dryRun ? '. This was a dry run: run Promote again without dry_run and it goes straight to production.' : ', now.') : ', after your approval in GitHub.'}`);
  else lines.push(ev.for === 'demo' ? 'The demo stays where it is.' : 'Promote refuses. Each ✗ above says why and what to do.');
  return lines.join('\n');
};

// ── Facts ──
// git: revParse, isAncestor, diffNames, firstParent(a, b) newest first,
//   info(sha) → { subject, date, parent }, classify(parent, sha), lsTree(rev, dir),
//   show(rev, path) → text or null, tags() → names.
// api(path) → JSON (throws with .status). health(url) → { reachable, ok, env, sha, startedAt, error }.
// approvalRun: the promote job's own run id, after approval (G-OK).
export const gather = async ({ rules, inputs, forWhat = 'production', now = Date.now(), repo, git, api, health, loadFeatures, approvalRun }) => {
  const prof = profile(rules, forWhat);
  const facts = { for: forWhat, rules, inputs, now, tags: safe(() => git.tags(), []) };
  const staging = await health(rules.stagingUrl);
  const S = /^[0-9a-f]{40}$/.test(staging?.sha || '') ? staging.sha : null;
  facts.staging = { ...staging, sha: S };
  let T;
  if (inputs.ref) {
    T = git.revParse(inputs.ref);
    if (!T) return { ...facts, target: { sha: null, error: `“${inputs.ref}” is not a commit here` } };
  } else {
    if (!staging?.reachable) return { ...facts, target: { sha: null, error: `${hostOf(rules.stagingUrl)} did not answer (${staging?.error || 'no answer'}), so there is no commit staging runs to promote` } };
    if (!S) return { ...facts, target: { sha: null, error: `${hostOf(rules.stagingUrl)} does not say its full commit yet (it runs a version from before the gate)` } };
    T = git.revParse(S);
    if (!T) return { ...facts, target: { sha: null, error: `staging runs ${short(S)}, which this checkout does not hold` } };
  }
  facts.target = { sha: T, subject: safe(() => git.info(T).subject, '') };
  const mainSha = git.revParse('origin/main');
  facts.main = { contains: Boolean(mainSha && git.isAncestor(T, mainSha)) };
  const branchSha = git.revParse(`origin/${prof.branch}`);
  facts.branch = { name: prof.branch, sha: branchSha, ff: !branchSha || git.isAncestor(branchSha, T) };

  // The chain from the target to what staging runs (GATE.md 2.4).
  if (!S) facts.chain = { ok: false, why: 'unknown' };
  else if (S === T) facts.chain = { ok: true, commits: [T], docsFiles: [] };
  else if (git.revParse(S) && git.isAncestor(T, S)) {
    const files = git.diffNames(T, S);
    facts.chain = docsOnly(files, rules.docsOnly) ? { ok: true, commits: [T, ...git.firstParent(T, S)], docsFiles: files } : { ok: false, why: 'code', files: files.filter((x) => !matchesDocs(x, rules.docsOnly)) };
  } else facts.chain = { ok: false, why: git.revParse(S) && git.isAncestor(S, T) ? 'behind' : 'other' };
  const chain = facts.chain.ok ? facts.chain.commits : [T];

  // The staging-live timeline: which records have the code staging runs now.
  const deployments = await safeAsync(() => api(`/repos/${repo}/deployments?environment=staging-live&per_page=100`), []);
  facts.deployments = [];
  let running = true;
  for (const d of deployments) {
    let same = false;
    if (running && S) same = d.sha === S || Boolean(git.revParse(d.sha) && git.isAncestor(d.sha, S) && docsOnly(git.diffNames(d.sha, S), rules.docsOnly));
    if (!same) running = false;
    facts.deployments.push({ sha: d.sha, created_at: d.created_at, same });
  }

  facts.checkRuns = {};
  for (const name of [rules.ciCheck, rules.smokeCheck]) {
    const runs = await safeAsync(() => api(`/repos/${repo}/commits/${T}/check-runs?check_name=${encodeURIComponent(name)}&per_page=100`), { check_runs: [] });
    const mine = (runs.check_runs || []).filter((c) => c.name === name).sort((a, b) => String(a.completed_at || '').localeCompare(String(b.completed_at || '')));
    facts.checkRuns[name] = mine.length ? (mine[mine.length - 1].conclusion || mine[mine.length - 1].status || 'none') : null;
  }
  facts.statuses = {};
  for (const c of chain.slice(0, 30)) {
    const list = await safeAsync(() => api(`/repos/${repo}/commits/${c}/statuses?per_page=100`), []);
    for (const st of list) {
      const have = facts.statuses[st.context];
      if (!have || String(st.created_at || '') > String(have.created_at || '')) facts.statuses[st.context] = { state: st.state, description: st.description || '', created_at: st.created_at, sha: c };
    }
  }
  for (const k of ['staging-suite', 'staging-check', 'browser-full', 'demo-check']) facts.statuses[k] ||= null;

  if (prof.require.includes('demo') || prof.require.includes('democheck')) facts.demo = await health(rules.demoUrl);

  // What is in the release, and its risk classes. Every commit is classified
  // by its own changes (git, no limit); its pull request (labels, the
  // Timing: line) is read for the newest PR_LOOKUPS and for any commit its
  // changes flag, so GitHub's rate limit is never the reason one escapes.
  // The release's net change is classified too: a risk:data change undone
  // later in the range is not in it (G-CLASS).
  facts.merges = [];
  if (branchSha && branchSha !== T && git.isAncestor(branchSha, T)) {
    const none = { infra: false, riskData: false, why: [] };
    let unlabelled = 0;
    for (const [i, c] of git.firstParent(branchSha, T).entries()) {
      const info = safe(() => git.info(c), { subject: '', date: null, parent: null });
      const cls = info.parent ? safe(() => git.classify(info.parent, c), none) : none;
      let pr = null;
      if (i < PR_LOOKUPS || cls.infra || cls.riskData) {
        const pulls = await safeAsync(() => api(`/repos/${repo}/commits/${c}/pulls`), []);
        pr = Array.isArray(pulls) ? pulls[0] : null;
      } else unlabelled += 1;
      facts.merges.push({ sha: c, subject: info.subject, date: info.date, ...cls, labels: (pr?.labels || []).map((l) => l.name), body: pr?.body || '' });
    }
    facts.net = safe(() => git.classify(branchSha, T), null);
    if (unlabelled) facts.unlabelled = unlabelled;
  }

  // The release note: one at the target that the branch does not have yet.
  if (forWhat === 'production') {
    const had = new Set(branchSha ? safe(() => git.lsTree(branchSha, 'docs/releases'), []) : []);
    const atTarget = safe(() => git.lsTree(T, 'docs/releases'), []);
    // A name both hold is a new note under a shipped note's old name only
    // when production's note there turns up under another, new name with
    // the same items (renamed to the day it really shipped) and today's
    // note took the day it was once planned for: then the target's is fresh
    // and production's is gone. An old note edited in place is not.
    const items = (rev, p) => itemsKey(parseNote(p, git.show(rev, p) || '').note);
    const renamedTo = new Set(atTarget.filter((p) => p.endsWith('.md') && !had.has(p)).map((p) => safe(() => items(T, p), null)));
    const reused = atTarget.filter((p) => p.endsWith('.md') && had.has(p) && safe(() => items(T, p) !== items(branchSha, p) && renamedTo.has(items(branchSha, p)), false));
    const fresh = atTarget.filter((p) => p.endsWith('.md') && (!had.has(p) || reused.includes(p)));
    // Production's notes that the release no longer holds by that name, or
    // holds with other items: a fresh note with the same items is one of
    // them, renamed (G-NOTE).
    const gone = [...had].filter((p) => p.endsWith('.md') && (!atTarget.includes(p) || reused.includes(p)));
    facts.notes = { held: [...had], fresh: fresh.map((p) => ({ path: p, text: git.show(T, p) || '' })), gone: gone.map((p) => ({ path: p, text: git.show(branchSha, p) || '' })), builder: git.show(T, 'scripts/whatsnew-build.mjs') !== null, whatsnew: git.show(T, 'shared/whatsnew.json') };
    if (prof.require.includes('switch') && loadFeatures) facts.features = await loadFeatures(git.show(T, 'shared/features.js'), branchSha ? git.show(branchSha, 'shared/features.js') : null);
    const env = await api(`/repos/${repo}/environments/production`).then(
      (e) => ({ exists: true, reviewers: (e.protection_rules || []).filter((p) => p.type === 'required_reviewers').reduce((n, p) => n + (p.reviewers || []).length, 0) }),
      (e) => (e.status === 404 ? { exists: false } : { error: e.status ? `GitHub answered ${e.status}` : e.message }),
    );
    facts.environment = env;
    // After approval (the promote job): did GitHub record this run's approval?
    if (approvalRun) {
      facts.afterApproval = true;
      facts.approval = await api(`/repos/${repo}/actions/runs/${approvalRun}/approvals`).then(
        (list) => ({ approved: Array.isArray(list) && list.some((a) => a.state === 'approved' && (a.environments || []).some((e) => e.name === 'production')) }),
        (e) => ({ error: e.status ? `GitHub answered ${e.status}` : e.message }),
      );
    }
  }
  return facts;
};
const PR_LOOKUPS = 60;
const safe = (fn, dflt) => { try { return fn(); } catch { return dflt; } };
const safeAsync = async (fn, dflt) => { try { return await fn(); } catch { return dflt; } };

// The real git, for scripts/release-gate.mjs.
export const realGit = (exec) => ({
  revParse: (ref) => { try { return exec(['rev-parse', '--verify', '-q', `${ref}^{commit}`]).trim() || null; } catch { return null; } },
  isAncestor: (a, b) => { try { exec(['merge-base', '--is-ancestor', a, b]); return true; } catch { return false; } },
  diffNames: (a, b) => exec(['diff', '--name-only', a, b]).split('\n').filter(Boolean),
  firstParent: (a, b) => exec(['rev-list', '--first-parent', `${a}..${b}`]).split('\n').filter(Boolean),
  info: (s) => { const [subject, date, parents] = exec(['log', '-1', '--format=%s%x09%cI%x09%P', s]).trim().split('\t'); return { subject, date, parent: (parents || '').split(' ')[0] || null }; },
  classify: (parent, s) => classify({
    files: exec(['diff', '--name-only', parent, s]).split('\n').filter(Boolean),
    added: addedLines(exec(['diff', '-U0', '--no-color', parent, s, '--', 'server'])),
  }),
  lsTree: (rev, dir) => exec(['ls-tree', '--name-only', `${rev}:${dir}`]).split('\n').filter(Boolean).map((n) => `${dir}/${n}`),
  show: (rev, path) => { try { return exec(['show', `${rev}:${path}`]); } catch { return null; } },
  tags: () => exec(['tag', '-l', 'release-*']).split('\n').filter(Boolean),
});

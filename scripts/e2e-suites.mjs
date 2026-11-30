// Every browser suite (e2e-*.mjs) in one table: the servers it needs, their
// ports and settings, so a person and CI run a suite the same way
// (VISION-PIPELINE W1 item 2; GATE.md 3.4). Each suite's own header still
// says how it runs; the table is that header as data, and
// server/test/e2e-suites.test.js checks the two agree.
//
//   node scripts/e2e-suites.mjs list [--tier smoke|full]
//   node scripts/e2e-suites.mjs show e2e-units:big          the commands, to type by hand
//   node scripts/e2e-suites.mjs run e2e-core e2e-units      (a name runs all its variants)
//   node scripts/e2e-suites.mjs run --tier smoke            what CI's browser-smoke runs
//   node scripts/e2e-suites.mjs run --tier full --shard 2/4 one part of the nightly browser-full
//     --ports 6620-6639   move every server into these ports (a busy machine; a
//                         suite with fixed ports that cannot move is refused)
//     --shots <dir>       screenshots and logs, one folder per suite
//                         (default $E2E_SHOTS, else <tmp>/base-e2e)
//
// Build the web app first (npm run build): almost every suite serves it.
// Each suite runs alone, one after another; the runner starts the servers a
// suite's header says to start by hand, stops them afterwards, stops a suite
// that runs past its minutes (with whatever it started), and ends its output
// with the failing suites and their FAIL lines.
//
// starts:
//   'self'    the suite starts its own servers: on `port.env` (usually PORT,
//             default `port.from`, using from+each of `port.uses`), or on
//             `fixed` ports it cannot move;
//   'server'  the runner starts node server/index.js for each of `servers`
//             (Imagine Surrey's brand, open sign-up, in memory, plus its env)
//             and hands the suite its address in `as` (BASE, BUSY);
//   'none'    no server at all.
// env: settings the suite itself reads. ports: more ports the suite reads,
// as an offset from the first server's usual port. needs: 'git' (it builds
// an older app from the history: a full clone), 'webkit'. minutes: when the
// runner stops it (20 if not said). pending: a lane is bringing the file.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createWriteStream, existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Ports Chromium will not load (net/base/port_util.cc) and fetch refuses
// (the Fetch standard's "bad ports"). A suite on one of these fails with
// ERR_UNSAFE_PORT before it starts.
const UNSAFE = new Set([1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103,
  104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530,
  531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060,
  5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);
export const unsafePort = (p) => UNSAFE.has(Number(p));

const self = (id, from, uses = [0], more = {}) => {
  const { portEnv = 'PORT', ...rest } = more;
  return { id, file: `${id.split(':')[0]}.mjs`, tier: 'full', starts: 'self', port: { env: portEnv, from, uses }, ...rest };
};
const served = (id, port, more = {}) => {
  const { serverEnv, busy, ...rest } = more;
  const servers = [{ as: 'BASE', port, env: serverEnv || {} }];
  if (busy) servers.push({ as: 'BUSY', ...busy });
  return { id, file: `${id.split(':')[0]}.mjs`, tier: 'full', starts: 'server', servers, ...rest };
};
const range = (n) => [...Array(n).keys()];
const BP = '/imaginesurrey';

export const SUITES = [
  // ── browser-smoke: on every pull request ──
  self('e2e-core', 4103, [0], { tier: 'smoke', minutes: 15 }),
  self('e2e-offline', 4102, [0], { tier: 'smoke', minutes: 25, needs: ['git'], note: 'the update case builds the app as it was at UPGRADE_REV from git' }),
  self('e2e-maplive', 5410, range(5), { portEnv: 'PORT_FROM', tier: 'smoke', minutes: 25 }),
  self('e2e-home', 5420, range(3), { portEnv: 'PORT_FROM', tier: 'smoke', minutes: 20 }),
  served('e2e-units', 5524, { tier: 'smoke', minutes: 15 }),
  self('e2e-consent', 4990, range(3), { tier: 'smoke', minutes: 15 }),
  self('e2e-site-render', 5150, [0], { tier: 'smoke', minutes: 15 }),
  { id: 'e2e-ops', file: 'e2e-ops.mjs', tier: 'smoke', starts: 'self', fixed: [5600, 5601, 5602, 5603, 5604, 5605, 5606, 5608, 5609], minutes: 20 },
  self('e2e-staging-walk', 6601, [0], { tier: 'smoke', pending: 'b13/gate (GATE G1)' }),

  // ── browser-full: nightly on main ──
  self('e2e-abtests', 4104, [0, 10000]),
  self('e2e-addresses', 4120),
  served('e2e-banks', 4132),
  served('e2e-base', 4140),
  served('e2e-basepath', 4141, { serverEnv: { BASE_PATH: BP }, needs: ['git'], minutes: 25 }),
  self('e2e-brand', 4180, [0, 1]),
  self('e2e-calendar', 5160),
  self('e2e-callhub', 4980, [0, 1]),
  served('e2e-candidates', 5170),
  served('e2e-cuts', 4130),
  served('e2e-data', 4135),
  self('e2e-demo', 5690),
  self('e2e-deploy', 4946, [0, 1]),
  self('e2e-desk-offline', 4214),
  self('e2e-drive', 5320, range(4)),
  served('e2e-duplicates', 4133),
  served('e2e-engagement', 4180, { serverEnv: { BASE_JOBS_EVERY_MS: '1000' } }),
  self('e2e-entry', 5630, range(3)),
  served('e2e-fieldreport', 4460),
  served('e2e-fields', 4213),
  self('e2e-gca', 5330, [0, 1]),
  self('e2e-gmail', 5240, range(4)),
  self('e2e-gmaps', 5340, range(3), { minutes: 25 }),
  self('e2e-google-signin', 5300, range(5)),
  self('e2e-gotv-live', 5500),
  served('e2e-highrise', 5520, { busy: { port: 5523, env: { BASE_MAP_ALL: '100', BASE_MAP_VIEW: '100' } } }),
  served('e2e-highrise:basepath', 5521, { serverEnv: { BASE_PATH: BP }, env: { BP, ONLY: '1,3,4' } }),
  served('e2e-imagineu', 4134),
  served('e2e-ladders', 4103, { serverEnv: { BASE_JOBS_EVERY_MS: '1000' } }),
  { id: 'e2e-leaflet', file: 'e2e-leaflet.mjs', tier: 'full', starts: 'none', build: false, pending: 'b12/tests' },
  self('e2e-letters', 5480, range(3)),
  served('e2e-litdrop', 4430),
  self('e2e-look', 4194, [0, 1]),
  self('e2e-mail', 4970, range(3)),
  self('e2e-mailchimp', 4970, range(3)),
  served('e2e-mainstreet', 4136),
  self('e2e-map', 4948, range(4), { minutes: 25 }),
  self('e2e-media', 4980, range(3)),
  served('e2e-membership', 4110),
  served('e2e-microsites', 5130),
  self('e2e-moved', 5430),
  self('e2e-moved:basepath', 5431, [0], { env: { BASE_PATH: BP } }),
  served('e2e-passes', 4410),
  served('e2e-path-to-win', 5610),
  self('e2e-payments', 5310, range(3)),
  self('e2e-picklists', 5450, [0, 1]),
  served('e2e-platform', 4150),
  self('e2e-quickreports', 5460),
  self('e2e-quickreports:basepath', 5461, [0], { env: { BASE_PATH: BP } }),
  served('e2e-receipts', 4106, { ports: { MAIL_PORT: 50 } }),
  served('e2e-relationships', 5100),
  served('e2e-requests', 4440),
  self('e2e-reset', 5620, [0, 1, 4]),
  served('e2e-scale', 4212),
  self('e2e-schedule', 4900, range(3)),
  served('e2e-scripts', 4131),
  served('e2e-search', 5440),
  served('e2e-search:basepath', 5441, { serverEnv: { BASE_PATH: BP }, env: { BASE_PATH: BP } }),
  self('e2e-services', 4121),
  served('e2e-sharing', 5110),
  self('e2e-shifthours', 5153),
  served('e2e-shiftturfs', 4450),
  served('e2e-site-admin', 5210, { needs: ['webkit'] }),
  self('e2e-site-fonts', 5490, range(3)),
  served('e2e-site-server:hosts', 5010, { serverEnv: { SITE_HOSTS: '127.0.0.1', SITE_SECRET: 'e2e-site-secret-0123456789' }, env: { SITE_SECRET: 'e2e-site-secret-0123456789' } }),
  served('e2e-site-server:domain', 5010, { serverEnv: { BASE_SITE_DOMAIN: 'campaign.example', SITE_SECRET: 'e2e-site-secret-0123456789' }, env: { DOMAIN: 'campaign.example', SITE_SECRET: 'e2e-site-secret-0123456789' } }),
  self('e2e-site-translate', 5470, range(3)),
  served('e2e-surveys', 4101),
  self('e2e-templates', 5400, range(3)),
  self('e2e-texting', 4105),
  served('e2e-units:big', 5525, { serverEnv: { BASE_MAP_ALL: '20', BASE_MAP_VIEW: '20', BASE_MAP_DOTS: '200' }, env: { BIG: '1' } }),
  served('e2e-volunteers', 4511),
  served('e2e-voted', 4420),
  self('e2e-voteguide', 5510, [0, 2, 3, 4]),
  self('e2e-voteguide:basepath', 5511, [0, 2, 3, 4], { env: { BASE_PATH: BP } }),
  served('e2e', 3200),
];

export const SMOKE = SUITES.filter((s) => s.tier === 'smoke' && !s.pending).map((s) => s.id);
// Suites the specs put in browser-smoke once their lanes bring them (GATE.md
// 3.2 and 8.2, DEMO.md D0). The test fails when one is on disk but not here.
export const SMOKE_LATER = ['e2e-staging-walk', 'e2e-features', 'e2e-demo-sandbox'];

// What every server the runner starts has, as each header's command line.
const SERVER_ENV = { BASE_BRAND: 'imagine-surrey', BASE_OPEN_SIGNUP: '1', BASE_DATA: 'memory' };
// What a suite reads to find its servers: set only from the table, never
// from the shell the runner was started in.
const SUITE_INPUTS = ['BASE', 'BUSY', 'BP', 'PORT', 'PORT_FROM', 'BASE_PATH', 'BIG', 'ONLY', 'RED', 'DOMAIN', 'SITE_SECRET', 'MAIL_PORT', 'HOOKS', 'SHOTS', 'DOOR_PORT', 'GOOGLE_PORT', 'GPORT'];

export function planPorts(s, within = null) {
  let all = [];
  const env = {};
  let servers = [];
  if (s.starts === 'self' && s.fixed) {
    all = [...s.fixed];
    if (within && all.some((p) => p < within.from || p > within.to)) {
      throw new Error(`${s.id} uses fixed ports ${all[0]}–${all[all.length - 1]}: it cannot move into ${within.from}–${within.to}`);
    }
  } else if (s.starts === 'self' && s.port) {
    const base = within ? within.from : s.port.from;
    all = s.port.uses.map((o) => base + o);
    env[s.port.env] = String(base);
  } else if (s.starts === 'server') {
    let next = within ? within.from : 0;
    servers = s.servers.map((sv) => ({ ...sv, port: within ? next++ : sv.port }));
    for (const sv of servers) env[sv.as] = `http://127.0.0.1:${sv.port}`;
    all = servers.map((sv) => sv.port);
    for (const [k, off] of Object.entries(s.ports || {})) {
      const p = within ? next++ : servers[0].port + off;
      env[k] = String(p);
      all.push(p);
    }
  }
  if (within && all.some((p) => p < within.from || p > within.to)) {
    throw new Error(`${s.id} needs ${all.length} ports (${all.join(', ')}): more than ${within.from}–${within.to} holds`);
  }
  const bad = all.filter(unsafePort);
  if (bad.length) throw new Error(`${s.id} would use :${bad.join(', :')}, which Chromium refuses to load`);
  return { env, servers, all };
}

// How long a suite usually takes, in minutes, for splitting the nightly run
// into parts (a run of them on a 4-core machine, Nov 30 2026; 2 for the rest).
const TYPICAL = { 'e2e-core': 0.5, 'e2e-consent': 0.7, 'e2e-site-render': 1.2, 'e2e-site-server:hosts': 0.7,
  'e2e-site-server:domain': 0.7, 'e2e-search': 0.8, 'e2e-search:basepath': 0.8, 'e2e-engagement': 0.4,
  'e2e-highrise': 1.7, 'e2e-highrise:basepath': 1, 'e2e-home': 2.1, 'e2e-units': 2.2, 'e2e-units:big': 0.2 };
const minutesOf = (id) => TYPICAL[id] ?? 2;

// Part i of n (1-based), balanced by each suite's typical minutes: the
// longest first, each to the part with the fewest minutes so far.
export function shard(list, i, n) {
  if (!(Number.isInteger(i) && Number.isInteger(n) && i >= 1 && i <= n)) throw new Error(`--shard ${i}/${n}: i from 1 to n`);
  const ids = list.map((x) => (typeof x === 'string' ? x : x.id));
  const parts = Array.from({ length: n }, () => ({ total: 0, ids: [] }));
  const order = ids.map((id, at) => ({ id, at, m: minutesOf(id) })).sort((a, b) => b.m - a.m || a.at - b.at);
  for (const x of order) {
    const p = parts.reduce((a, b) => (b.total < a.total ? b : a));
    p.total += x.m;
    p.ids.push(x);
  }
  const mine = new Set(parts[i - 1].ids.map((x) => x.id));
  return list.filter((x) => mine.has(typeof x === 'string' ? x : x.id));
}

export function pick({ tier = null, names = [] } = {}, table = SUITES) {
  let out;
  if (names.length) {
    out = [];
    for (const raw of names) {
      const name = raw.replace(/\.mjs$/, '');
      const hit = table.filter((s) => s.id === name || (!name.includes(':') && s.id.split(':')[0] === name));
      if (!hit.length) throw new Error(`No browser suite is called ${raw} (node scripts/e2e-suites.mjs list)`);
      for (const s of hit) if (!out.includes(s)) out.push(s);
    }
  } else {
    out = table.filter((s) => !s.pending);
  }
  if (tier === 'smoke') out = out.filter((s) => s.tier === 'smoke');
  return out;
}

// The shell lines a person would type for one entry.
export function commands(s, within = null) {
  const { env, servers } = planPorts(s, within);
  const kv = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join(' ');
  const lines = servers.map((sv) => `${kv({ ...SERVER_ENV, ...sv.env, PORT: sv.port })} node server/index.js &`);
  lines.push(`${kv({ ...(s.env || {}), ...env })}${Object.keys({ ...(s.env || {}), ...env }).length ? ' ' : ''}node ${s.file}`);
  return lines;
}

const portFree = (port) => new Promise((ok) => {
  const srv = createServer();
  srv.once('error', () => ok(false));
  srv.listen(port, '127.0.0.1', () => srv.close(() => ok(true)));
});

// A suite or server and everything it started (its process group): asked
// to stop, then made to after 4 seconds. The leader may be gone already
// while what it started is not.
const stopGroup = async (child) => {
  const signal = (sig) => { try { process.kill(-child.pid, sig); return true; } catch { return false; } };
  if (!signal('SIGTERM')) return;
  if (child.exitCode === null && child.signalCode === null) {
    await Promise.race([new Promise((r) => child.once('exit', r)), new Promise((r) => setTimeout(r, 4000))]);
  } else {
    await new Promise((r) => setTimeout(r, 500));
  }
  signal('SIGKILL');
};

const live = new Set();
let trapped = false;
const trap = () => {
  if (trapped) return;
  trapped = true;
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.once(sig, () => {
      for (const c of live) try { process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ }
      process.exit(130);
    });
  }
};

const startServer = (root, sv, log) => new Promise((resolveStart, reject) => {
  const env = { ...process.env, ...SERVER_ENV, ...sv.env, PORT: String(sv.port) };
  for (const k of ['DATABASE_URL']) delete env[k];
  const child = spawn(process.execPath, ['server/index.js'], { cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  live.add(child);
  const t = setTimeout(() => reject(Object.assign(new Error(`server :${sv.port} did not start in 60 s`), { child })), 60000);
  const onData = (b) => {
    log.write(`[server :${sv.port}] ${b}`);
    if (/base\.win on :/.test(String(b))) { clearTimeout(t); resolveStart(child); }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', (b) => log.write(`[server :${sv.port}] ${b}`));
  child.on('exit', (code) => { clearTimeout(t); live.delete(child); reject(Object.assign(new Error(`server :${sv.port} exited ${code}`), { child })); });
});

const ms = (t) => (t < 60000 ? `${Math.round(t / 1000)}s` : `${Math.floor(t / 60000)}m ${Math.round((t % 60000) / 1000)}s`);

export async function runSuites(entries, opts = {}) {
  const root = opts.root || ROOT;
  const shots = resolve(opts.shots || process.env.E2E_SHOTS || join(tmpdir(), 'base-e2e'));
  const say = opts.log || ((l) => console.log(l));
  const needBuild = opts.needBuild !== false;
  trap();
  const results = [];
  const t0 = Date.now();
  for (const s of entries) {
    const r = { id: s.id, ok: false, why: '', fails: [], log: join(shots, s.id.replace(':', '-'), 'log.txt'), ms: 0 };
    results.push(r);
    const dir = join(shots, s.id.replace(':', '-'));
    mkdirSync(dir, { recursive: true });
    if (!existsSync(join(root, s.file))) {
      r.ok = !!s.pending;
      r.skipped = !!s.pending;
      r.why = s.pending ? `not here yet (${s.pending} brings it)` : `${s.file} is missing`;
      say(`${r.ok ? 'SKIP' : 'FAIL'} ${s.id}: ${r.why}`);
      continue;
    }
    if (needBuild && s.build !== false && !existsSync(join(root, 'web/dist/index.html'))) {
      r.why = 'no web build: run npm run build first';
      say(`FAIL ${s.id}: ${r.why}`);
      continue;
    }
    let plan;
    try { plan = planPorts(s, opts.ports || null); } catch (err) { r.why = err.message; say(`FAIL ${s.id}: ${r.why}`); continue; }
    const busy = [];
    for (const p of plan.all) if (!(await portFree(p))) busy.push(p);
    if (busy.length) { r.why = `port :${busy.join(', :')} is in use (another run?)`; say(`FAIL ${s.id}: ${r.why}`); continue; }

    const log = createWriteStream(r.log);
    const started = Date.now();
    say(`── ${s.id} ${commands(s, opts.ports || null).join(' ; ')}`);
    const servers = [];
    try {
      for (const sv of plan.servers) servers.push(await startServer(root, sv, log));
      const env = { ...process.env };
      for (const k of SUITE_INPUTS) delete env[k];
      Object.assign(env, s.env || {}, plan.env, { SHOTS: dir });
      const child = spawn(process.execPath, [s.file], { cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      live.add(child);
      let tail = '';
      const onOut = (b) => {
        log.write(b);
        if (!opts.quiet) process.stdout.write(b);
        tail += String(b);
        const lines = tail.split('\n');
        tail = lines.pop();
        for (const l of lines) if (/^\s*(FAIL|✗)\b/.test(l)) r.fails.push(l.trim());
      };
      child.stdout.on('data', onOut);
      child.stderr.on('data', onOut);
      const limit = (s.minutes || 20) * 60000;
      let stopped = false;
      const timer = setTimeout(() => { stopped = true; stopGroup(child); }, limit);
      const code = await new Promise((r2) => child.on('close', (c, sig) => r2(c ?? sig)));
      clearTimeout(timer);
      if (tail && /^\s*(FAIL|✗)\b/.test(tail)) r.fails.push(tail.trim());
      await stopGroup(child);
      live.delete(child);
      r.ok = code === 0 && !stopped;
      r.why = stopped ? `stopped after ${s.minutes || 20} min` : (code === 0 ? '' : `exit ${code}`);
    } catch (err) {
      r.why = err.message;
    } finally {
      for (const c of servers) { await stopGroup(c); live.delete(c); }
      r.ms = Date.now() - started;
      await new Promise((r3) => log.end(r3));
    }
    say(`${r.ok ? 'ok  ' : 'FAIL'} ${s.id} (${ms(r.ms)})${r.why ? ` — ${r.why}` : ''}`);
  }

  const failed = results.filter((r) => !r.ok);
  const passed = results.filter((r) => r.ok && !r.skipped);
  const skipped = results.filter((r) => r.skipped);
  const head = `── Browser suites: ${passed.length} passed, ${failed.length} failed${skipped.length ? `, ${skipped.length} not here yet` : ''} (${ms(Date.now() - t0)})`;
  const out = [head];
  for (const r of failed) {
    out.push(`FAIL ${r.id} (${r.why}${r.ms ? `, ${ms(r.ms)}` : ''}) — log: ${r.log}`);
    for (const l of r.fails.slice(-30)) out.push(`    ${l}`);
  }
  for (const l of out) say(l);
  if (process.env.GITHUB_STEP_SUMMARY && !opts.root) {
    const md = [`### ${head.replace(/^── /, '')}`, '', '| Suite | Result | Time |', '|---|---|---|',
      ...results.map((r) => `| ${r.id} | ${r.skipped ? 'not here yet' : r.ok ? 'passed' : `**failed** (${r.why})`} | ${ms(r.ms)} |`),
      ...failed.flatMap((r) => (r.fails.length ? ['', `**${r.id}**`, '```', ...r.fails.slice(-30), '```'] : []))];
    try { appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md.join('\n')}\n`); } catch { /* no summary */ }
  }
  return results;
}

// ── The command line ──
function parse(argv) {
  const o = { cmd: argv[0] || 'list', names: [], tier: null, shard: null, ports: null, shots: null };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--tier') o.tier = argv[++i];
    else if (a === '--shard') { const [x, n] = String(argv[++i]).split('/').map(Number); o.shard = { i: x, n }; }
    else if (a === '--ports') { const [from, to] = String(argv[++i]).split('-').map(Number); o.ports = { from, to }; }
    else if (a === '--shots') o.shots = argv[++i];
    else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`);
    else o.names.push(a);
  }
  if (o.tier && !['smoke', 'full'].includes(o.tier)) throw new Error('--tier smoke or full');
  if (o.ports && !(o.ports.from > 0 && o.ports.to >= o.ports.from)) throw new Error('--ports <from>-<to>');
  return o;
}

async function main() {
  const o = parse(process.argv.slice(2));
  let list = pick({ tier: o.tier, names: o.names });
  if (o.shard) list = shard(list, o.shard.i, o.shard.n);
  if (o.cmd === 'list') {
    for (const s of list) {
      let where;
      try { where = planPorts(s, o.ports).all.map((p) => `:${p}`).join(' '); } catch (err) { where = `(${err.message})`; }
      const extra = [...(s.needs || []).map((n) => `needs ${n}`), ...(s.pending ? [`pending: ${s.pending}`] : [])];
      console.log(`${s.tier.padEnd(5)} ${s.id.padEnd(28)} ${s.starts.padEnd(6)} ${where}${extra.length ? `  (${extra.join(', ')})` : ''}`);
    }
    return 0;
  }
  if (o.cmd === 'show') {
    for (const s of list) { console.log(`# ${s.id}`); for (const l of commands(s, o.ports)) console.log(l); }
    return 0;
  }
  if (o.cmd === 'run') {
    const res = await runSuites(list, { ports: o.ports, shots: o.shots });
    return res.every((r) => r.ok) ? 0 : 1;
  }
  throw new Error(`Unknown command ${o.cmd}: list, show or run`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((code) => process.exit(code), (err) => { console.error(err.message); process.exit(2); });
}

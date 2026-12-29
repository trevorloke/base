// Every browser suite (e2e-*.mjs) in one table: the servers it needs, their
// ports and settings, so a person and CI run a suite the same way
// (VISION-PIPELINE W1 item 2; GATE.md 3.4). Each suite's own header still
// says how it runs; the table is that header as data, and
// server/test/e2e-suites.test.js checks the two agree.
//
//   node scripts/e2e-suites.mjs list [--tier smoke|full]
//   node scripts/e2e-suites.mjs show e2e-units:big          the commands, to type by hand (a server you start
//                                                           yourself is held by the first line it prints)
//   node scripts/e2e-suites.mjs needs [--tier smoke]        the system tools the suites need, and which this machine lacks
//   node scripts/e2e-suites.mjs run e2e-core e2e-units      (a name runs all its variants)
//   node scripts/e2e-suites.mjs run --tier smoke            what CI's browser-smoke runs
//   node scripts/e2e-suites.mjs run --tier full --shard 2/4 one part of the nightly browser-full
//     --ports 6620-6639   move every server into these ports (a busy machine; a
//                         suite with fixed ports that cannot move is refused)
//     --shots <dir>       screenshots and logs, one folder per suite
//                         (default $E2E_SHOTS, else <tmp>/base-e2e)
//     --budget <minutes>  the whole run's time: a suite still running when
//                         it is spent is stopped, the rest are not started,
//                         and the run still ends with its list of failures
//                         (CI sets it under the job's own time limit)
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
//             `helpers` are more processes the header starts first (the
//             stand-in receiver: PORT=<port> node <file>), handed to the
//             suite in `as` (HOOKS); a server setting written '{HOOKS}'
//             becomes that address;
//   'none'    no server at all.
// env: settings the suite itself reads. ports: more ports the suite reads,
// as an offset from the first server's usual port. needs: what the suite
// needs from the machine besides Node, the web build and Chromium, each a
// name in TOOLS below ('git': an older commit in this clone's history;
// 'pdftotext'; 'cjk-font'; 'webkit'). minutes: when the runner stops it (20
// if not said). pending: a lane is bringing the file.
//
// Before the first suite starts, the runner looks for every tool the chosen
// suites need and says which is missing and how to install it; a suite
// whose tool is missing fails there, with that reason, not ten minutes in
// with "spawnSync pdftotext ENOENT". The workflows install what TOOLS names
// (server/test/e2e-suites.test.js keeps the two in step).
//
// The servers, helpers and suites it starts get none of the shell's own
// base.win settings (BASE_PATH, DATABASE_URL, a provider's key, …): only
// the table's, so a person's exported setting never changes a run, and no
// real provider is ever handed made-up people.
//
// Nor do they reach anything outside this machine: every one is started
// with scripts/e2e-no-outside.mjs loaded, so a name that is not this
// machine's is "not found" and an outside address "unreachable", and the
// browser a suite launches resolves this machine's names only
// (scripts/e2e-browser.mjs, E2E_NO_OUTSIDE). A run on a computer with a
// network is then the run on one with none, and a result never hangs on
// whether the B.C. address service, a tile server or DNS answered. What was
// asked for and refused is said after each suite. A proxy the shell names
// is taken out too (heldEnv in scripts/e2e-no-outside.mjs): it is on this
// machine, and would fetch from outside for them.
//
// web/dist is this build for every suite: one stopped dead while it served
// the older app there (e2e-offline, e2e-basepath) has it put back before
// the next starts, and so does a run that follows one stopped that way
// (serveThisBuild in scripts/e2e-older-build.mjs).
import { spawn, spawnSync } from 'node:child_process';
import { createServer, connect } from 'node:net';
import { createWriteStream, existsSync, mkdirSync, appendFileSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bothNames } from '../shared/old-names.js';
import { olderCommit, serveThisBuild } from './e2e-older-build.mjs';
import { heldEnv } from './e2e-no-outside.mjs';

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
  served('e2e-units', 5524, { tier: 'smoke', minutes: 15, needs: ['pdftotext'], note: 'step 6 reads the printed walking list with pdftotext' }),
  self('e2e-consent', 4990, range(3), { tier: 'smoke', minutes: 15 }),
  self('e2e-site-render', 5150, [0], { tier: 'smoke', minutes: 15 }),
  self('e2e-ops', 5600, [0, 1, 2, 3, 4, 5, 6, 8, 9], { portEnv: 'PORT_FROM', tier: 'smoke', minutes: 20 }),
  self('e2e-staging-walk', 6601, [0], { tier: 'smoke' }),
  self('e2e-signup', 5740, range(5), { portEnv: 'PORT_FROM', tier: 'smoke', minutes: 15 }),
  self('e2e-demo-sandbox', 5710, range(5), { tier: 'smoke', minutes: 15 }),
  self('e2e-demo-web', 5730, [0], { tier: 'smoke', minutes: 15 }),

  // ── browser-full: nightly on main ──
  self('e2e-abtests', 4104, [0, 10000]),
  self('e2e-addresses', 4120),
  served('e2e-banks', 4132),
  served('e2e-base', 4140),
  served('e2e-basepath', 4141, { serverEnv: { BASE_PATH: BP }, needs: ['git'], minutes: 25 }),
  self('e2e-brand', 4180, [0, 1]),
  served('e2e-agents', 5752),
  self('e2e-calendar', 5160),
  self('e2e-callhub', 4980, [0, 1]),
  served('e2e-candidates', 5170),
  served('e2e-cuts', 4130),
  served('e2e-data', 4135),
  served('e2e-city', 5753),
  served('e2e-crews', 5754),
  served('e2e-stakeholders', 5758),
  served('e2e-echo', 5755),
  served('e2e-ask', 5756, { serverEnv: { ANTHROPIC_API_KEY: 'sk-ant-test-key', ANTHROPIC_BASE_URL: '{CLAUDE}' }, helpers: [{ as: 'CLAUDE', file: 'server/test/fake-anthropic.js', port: 5757 }] }),
  served('e2e-decide', 5751),
  served('e2e-delete-person', 4137),
  self('e2e-events', 5167),
  self('e2e-events-door', 5168),
  self('e2e-events-money', 5172, range(2)),
  self('e2e-events-gala', 5176),
  self('e2e-demo', 5690),
  self('e2e-demo-env', 5695, range(3)),
  self('e2e-deploy', 4946, [0, 1]),
  self('e2e-desk-offline', 4214),
  self('e2e-drive', 5320, range(4)),
  served('e2e-duplicates', 4133),
  served('e2e-engagement', 4180, { serverEnv: { BASE_JOBS_EVERY_MS: '1000' } }),
  self('e2e-entry', 5630, range(3)),
  served('e2e-fieldreport', 4460),
  served('e2e-fields', 4213),
  self('e2e-fineprint', 5700, range(7)),
  self('e2e-front', 5720, [0], { build: false, minutes: 10 }),
  self('e2e-gca', 5330, [0, 1]),
  self('e2e-gmail', 5240, range(4)),
  self('e2e-gmaps', 5340, range(3), { minutes: 25 }),
  self('e2e-google-signin', 5300, range(5)),
  self('e2e-gotv-live', 5500),
  served('e2e-highrise', 5520, { busy: { port: 5523, env: { BASE_MAP_ALL: '100', BASE_MAP_VIEW: '100' } } }),
  served('e2e-highrise:basepath', 5521, { serverEnv: { BASE_PATH: BP }, env: { BP, ONLY: '1,3,4' } }),
  served('e2e-imagineu', 4134),
  served('e2e-ladders', 4103, { serverEnv: { BASE_JOBS_EVERY_MS: '1000' } }),
  served('e2e-ladders:hooks', 4103, { serverEnv: { BASE_JOBS_EVERY_MS: '1000', LADDER_WEBHOOK_API_BASE: '{HOOKS}' }, helpers: [{ as: 'HOOKS', file: 'server/test/fake-receiver.js', port: 4104 }] }),
  { id: 'e2e-leaflet', file: 'e2e-leaflet.mjs', tier: 'full', starts: 'none', build: false },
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
  self('e2e-passkeys', 5840),
  self('e2e-app-language', 5850),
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
  served('e2e-site-insights', 5640, { serverEnv: { SITE_HOSTS: 'localhost' } }),
  self('e2e-site-fonts', 5490, range(3)),
  served('e2e-site-server:hosts', 5010, { serverEnv: { SITE_HOSTS: '127.0.0.1', SITE_SECRET: 'e2e-site-secret-0123456789' }, env: { SITE_SECRET: 'e2e-site-secret-0123456789' } }),
  served('e2e-site-server:domain', 5010, { serverEnv: { BASE_SITE_DOMAIN: 'campaign.example', SITE_SECRET: 'e2e-site-secret-0123456789' }, env: { DOMAIN: 'campaign.example', SITE_SECRET: 'e2e-site-secret-0123456789' } }),
  self('e2e-site-translate', 5470, range(3), { needs: ['cjk-font'], note: 'the translated pages are drawn in Chinese: without a system font for it the screenshots show boxes' }),
  served('e2e-surveys', 4101),
  self('e2e-templates', 5400, range(3)),
  self('e2e-texting', 4105),
  served('e2e-units:big', 5525, { serverEnv: { BASE_MAP_ALL: '20', BASE_MAP_VIEW: '20', BASE_MAP_DOTS: '200' }, env: { BIG: '1' } }),
  served('e2e-units:basepath', 5526, { serverEnv: { BASE_PATH: BP }, env: { BP, ONLY: '2,3,4' } }),
  served('e2e-use-limits', 5750),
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

// What a suite needs from the machine besides Node, the web build and
// Chromium (its `needs`). check(root) → null when it is there, else what is
// wrong, in words (no check: the runner does not look for it); how: what a
// person does about it; apt: the Ubuntu packages a workflow installs for it
// (ci.yml's browser-smoke for the smoke suites' tools, browser-full.yml for
// every suite's).
const runs = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000, ...opts });
const missingCommand = (cmd, args) => {
  const r = runs(cmd, args);
  if (r.error?.code === 'ENOENT') return `${cmd} is not installed`;
  return r.error ? `${cmd} did not run (${r.error.message})` : null;
};
export const TOOLS = {
  // e2e-offline, e2e-basepath: the app as it was at an older commit, built
  // from this clone's history (scripts/e2e-older-build.mjs says what is missing).
  git: {
    apt: [],
    how: '',
    check: (root) => { try { olderCommit({ root }); return null; } catch (err) { return err.message; } },
  },
  // e2e-units: the words of the printed walking list.
  pdftotext: {
    apt: ['poppler-utils'],
    how: 'apt-get install -y poppler-utils (macOS: brew install poppler)',
    check: () => missingCommand('pdftotext', ['-v']),
  },
  // e2e-site-translate: a system font that draws Chinese, asked of fontconfig as the suite asks.
  'cjk-font': {
    apt: ['fontconfig', 'fonts-noto-cjk'],
    how: 'apt-get install -y fontconfig fonts-noto-cjk',
    check: () => {
      const none = missingCommand('fc-list', ['--version']);
      if (none) return none;
      return runs('fc-list', [':lang=zh']).stdout.trim() ? null : 'no system font draws Chinese (fc-list :lang=zh is empty)';
    },
  },
  // e2e-site-admin: Playwright's own WebKit. Not looked for here: the suite
  // runs its Chromium checks without it and fails its one WebKit check with
  // these words, which is more than not starting it would say.
  webkit: { apt: [], how: 'npx playwright-core install --with-deps webkit', check: null },
};
// The Ubuntu packages the chosen suites' tools come in.
export const aptFor = (entries) => [...new Set(entries.flatMap((s) => (s.needs || []).flatMap((n) => TOOLS[n]?.apt || [])))].sort();
// tool → what is wrong, for each tool the chosen suites need that this machine lacks.
export function missingTools(entries, root = ROOT, tools = TOOLS) {
  const out = {};
  for (const n of new Set(entries.flatMap((s) => s.needs || []))) {
    const tool = tools[n];
    const why = tool ? (tool.check ? tool.check(root) : null) : `the table has no tool called ${n}`;
    if (why) out[n] = [why, tool ? tool.how : 'see TOOLS in scripts/e2e-suites.mjs'].filter(Boolean).join(': ');
  }
  return out;
}

// What every server the runner starts has, as each header's command line.
const SERVER_ENV = { BASE_BRAND: 'imagine-surrey', BASE_OPEN_SIGNUP: '1', BASE_DATA: 'memory' };
// What a suite reads to find its servers: set only from the table, never
// from the shell the runner was started in.
const SUITE_INPUTS = ['BASE', 'BUSY', 'BP', 'PORT', 'PORT_FROM', 'BASE_PATH', 'BIG', 'ONLY', 'RED', 'DOMAIN', 'SITE_SECRET', 'MAIL_PORT', 'HOOKS', 'SHOTS', 'DOOR_PORT', 'GOOGLE_PORT', 'GPORT'];
// The shell's own settings that change what a server does, under both
// names (shared/old-names.js): taken out of every server, helper and suite
// the runner starts (a suite that starts its own servers hands them its
// env), then the table's put in. The provider keys as e2e-ops and
// e2e-texting clear them.
const SHELL_SETTINGS = ['DATABASE_URL', 'BASE_PATH', 'SITE_HOSTS', 'SITE_SECRET', 'BASE_SITE_DOMAIN', 'BASE_JOBS', 'BASE_JOBS_EVERY_MS',
  'BASE_MAP_ALL', 'BASE_MAP_VIEW', 'BASE_MAP_DOTS', 'BASE_PUBLIC_URL', 'BASE_OWN_URL', 'RENDER_EXTERNAL_URL', 'BASE_ENV', 'BASE_DEMO_EMAIL',
  'BASE_SAMPLE', 'BASE_CLOCK_SHIFT_MS', 'LADDER_WEBHOOK_API_BASE', 'MAIL_PROVIDER', 'MAIL_FROM', 'RESEND_API_KEY', 'SENDGRID_API_KEY',
  'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'TWILIO_API_BASE', 'TWILIO_VOICE', 'TWILIO_WORKSPACE', 'STRIPE_SECRET_KEY',
  'GEOCODER', 'GEOCODER_FALLBACK', 'GEOCODE_ON_SAVE', 'BC_GEOCODER_URL', 'BC_GEOCODER_KEY']
  .flatMap(bothNames);
// What everything the runner starts is handed: none of the shell's own
// settings, and scripts/e2e-no-outside.mjs loaded with no proxy to go
// round it, so nothing outside this machine answers (the file says why).
// outsideLog: where each refusal is written.
const cleanEnv = (outsideLog = null) => {
  const env = heldEnv({ ...process.env });
  for (const k of SHELL_SETTINGS) delete env[k];
  if (outsideLog) env.E2E_OUTSIDE_LOG = outsideLog; else delete env.E2E_OUTSIDE_LOG;
  return env;
};
// The hosts a suite's processes asked for and were refused, most asked first: 'host ×3, other'.
const refusedIn = (file) => {
  let lines;
  try { lines = readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch { return ''; }
  const n = new Map();
  for (const h of lines) n.set(h, (n.get(h) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([h, k]) => (k > 1 ? `${h} ×${k}` : h)).join(', ');
};

export function planPorts(s, within = null) {
  let all = [];
  const env = {};
  let servers = [];
  let helpers = [];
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
    helpers = (s.helpers || []).map((h) => ({ ...h, port: within ? next++ : h.port }));
    for (const x of [...servers, ...helpers]) env[x.as] = `http://127.0.0.1:${x.port}`;
    // '{HOOKS}' in a server's setting: that helper's address.
    servers = servers.map((sv) => ({ ...sv, env: Object.fromEntries(Object.entries(sv.env || {}).map(([k, v]) => [k, String(v).replace(/\{(\w+)\}/g, (m, as) => env[as] ?? m)])) }));
    all = [...servers, ...helpers].map((x) => x.port);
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
  return { env, servers, helpers, all };
}

// How long a suite usually takes, in minutes, for splitting the nightly run
// into parts: the middle of four nightly browser-full runs on GitHub's
// runners (Dec 4-7, 2026), from one suite's start to the next's, so its
// servers' start and stop are counted too; 2 for a suite not measured yet.
// Guessed minutes (2 for most) had put 34 minutes of suites in one part and
// 16 in another. Measure again when a part's suites run past 30 minutes.
const TYPICAL = {
  'e2e': 1.0, 'e2e-abtests': 0.6, 'e2e-addresses': 0.4, 'e2e-banks': 0.5, 'e2e-base': 0.1, 'e2e-basepath': 0.5,
  'e2e-brand': 0.8, 'e2e-calendar': 0.3, 'e2e-callhub': 1.2, 'e2e-candidates': 0.4, 'e2e-consent': 0.7,
  'e2e-agents': 0.2, 'e2e-core': 0.4, 'e2e-cuts': 0.2, 'e2e-data': 0.9, 'e2e-city': 0.3, 'e2e-crews': 0.3, 'e2e-stakeholders': 0.2, 'e2e-echo': 0.2, 'e2e-ask': 0.3, 'e2e-decide': 0.3, 'e2e-delete-person': 0.2, 'e2e-demo': 0.6, 'e2e-demo-env': 0.6,
  'e2e-demo-sandbox': 0.8, 'e2e-demo-web': 3.9, 'e2e-deploy': 0.9, 'e2e-desk-offline': 3.4, 'e2e-drive': 1.7,
  'e2e-duplicates': 0.1, 'e2e-engagement': 0.3, 'e2e-entry': 0.1, 'e2e-events': 0.2, 'e2e-events-door': 0.1,
  'e2e-events-gala': 0.2, 'e2e-events-money': 0.7, 'e2e-fieldreport': 0.3, 'e2e-fields': 1.3, 'e2e-fineprint': 0.8,
  'e2e-front': 6.8, 'e2e-gca': 1.2, 'e2e-gmail': 1.8, 'e2e-gmaps': 4.5, 'e2e-google-signin': 1.3,
  'e2e-gotv-live': 10.1, 'e2e-highrise': 1.7, 'e2e-highrise:basepath': 1.0, 'e2e-home': 2.2, 'e2e-imagineu': 0.1,
  'e2e-ladders': 0.8, 'e2e-ladders:hooks': 1.6, 'e2e-leaflet': 0.1, 'e2e-letters': 1.6, 'e2e-litdrop': 0.4,
  'e2e-look': 13.0, 'e2e-mail': 0.2, 'e2e-mailchimp': 1.7, 'e2e-mainstreet': 0.1, 'e2e-map': 6.9, 'e2e-maplive': 2.2,
  'e2e-media': 0.6, 'e2e-membership': 0.1, 'e2e-microsites': 0.8, 'e2e-moved': 1.4, 'e2e-moved:basepath': 1.4,
  'e2e-app-language': 0.4, 'e2e-offline': 1.9, 'e2e-ops': 0.6, 'e2e-passes': 3.8, 'e2e-passkeys': 0.3, 'e2e-path-to-win': 0.4, 'e2e-payments': 0.3,
  'e2e-picklists': 2.2, 'e2e-platform': 0.6, 'e2e-quickreports': 0.9, 'e2e-quickreports:basepath': 1.0,
  'e2e-receipts': 1.1, 'e2e-relationships': 3.3, 'e2e-requests': 0.4, 'e2e-reset': 0.3, 'e2e-scale': 1.3,
  'e2e-schedule': 1.0, 'e2e-scripts': 0.2, 'e2e-search': 0.7, 'e2e-search:basepath': 0.7, 'e2e-services': 0.2,
  'e2e-sharing': 0.4, 'e2e-shifthours': 0.2, 'e2e-shiftturfs': 0.4, 'e2e-signup': 0.4, 'e2e-site-admin': 1.2, 'e2e-site-fonts': 1.4,
  'e2e-site-insights': 1.2, 'e2e-site-render': 1.2, 'e2e-site-server:domain': 0.7, 'e2e-site-server:hosts': 0.7,
  'e2e-site-translate': 2.6, 'e2e-staging-walk': 0.5, 'e2e-surveys': 0.8, 'e2e-templates': 4.3, 'e2e-texting': 0.9,
  'e2e-units': 2.2, 'e2e-units:basepath': 0.7, 'e2e-units:big': 0.2, 'e2e-use-limits': 0.3, 'e2e-volunteers': 0.3, 'e2e-voted': 0.7,
  'e2e-voteguide': 2.4, 'e2e-voteguide:basepath': 2.5,
};
export const minutesOf = (id) => TYPICAL[id] ?? 2;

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
  const { env, servers, helpers } = planPorts(s, within);
  const kv = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join(' ');
  const lines = helpers.map((h) => `PORT=${h.port} node ${h.file} &`);
  lines.push(...servers.map((sv) => `${kv({ ...SERVER_ENV, ...sv.env, PORT: sv.port })} node server/index.js &`));
  lines.push(`${kv({ ...(s.env || {}), ...env })}${Object.keys({ ...(s.env || {}), ...env }).length ? ' ' : ''}node ${s.file}`);
  return lines;
}

// The same lines for a person to type (`show`). A suite run by hand holds
// itself and the servers it starts (scripts/e2e-browser.mjs); a server or
// helper typed here is not the suite's to hold, so those entries start
// with the hold, for the shell they are typed in (from the checkout's own
// folder, as every header's lines are; $PWD because what is held starts
// programs in other folders).
export const HOLD = 'export NODE_OPTIONS="$NODE_OPTIONS --import=$PWD/scripts/e2e-no-outside.mjs"';
export function byHand(s, within = null) {
  const lines = commands(s, within);
  return lines.length > 1 ? [HOLD, ...lines] : lines;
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

// A server the table names: pushed on `started` the moment it is spawned, so
// it is stopped afterwards even if it never says it is up (and its port is
// free for the next suite that shares it).
const startServer = (root, sv, log, started, waitMs, outsideLog) => new Promise((resolveStart, reject) => {
  const env = { ...cleanEnv(outsideLog), ...SERVER_ENV, ...sv.env, PORT: String(sv.port) };
  const child = spawn(process.execPath, ['server/index.js'], { cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  live.add(child);
  started.push(child);
  const t = setTimeout(() => reject(new Error(`server :${sv.port} did not start in ${Math.round(waitMs / 1000)} s`)), waitMs);
  const onData = (b) => {
    log.write(`[server :${sv.port}] ${b}`);
    if (/base\.win on :/.test(String(b))) { clearTimeout(t); resolveStart(child); }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', (b) => log.write(`[server :${sv.port}] ${b}`));
  child.on('exit', (code) => { clearTimeout(t); reject(new Error(`server :${sv.port} exited ${code}`)); });
});

// A helper (PORT=<port> node <file>): up once its port answers.
const startHelper = async (root, h, log, started, waitMs, outsideLog) => {
  const child = spawn(process.execPath, [h.file], { cwd: root, env: { ...cleanEnv(outsideLog), PORT: String(h.port) }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  live.add(child);
  started.push(child);
  const say = (b) => log.write(`[${h.as} :${h.port}] ${b}`);
  child.stdout.on('data', say);
  child.stderr.on('data', say);
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`${h.file} on :${h.port} exited ${child.exitCode}`);
    const up = await new Promise((ok) => {
      const sock = connect(h.port, '127.0.0.1', () => { sock.end(); ok(true); });
      sock.once('error', () => ok(false));
    });
    if (up) return child;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${h.file} on :${h.port} did not start in ${Math.round(waitMs / 1000)} s`);
};

const ms = (t) => (t < 60000 ? `${Math.round(t / 1000)}s` : `${Math.floor(t / 60000)}m ${Math.round((t % 60000) / 1000)}s`);
const FAIL_LINE = /^\s*(FAIL\b|✗(?=\s|$))/;

export async function runSuites(entries, opts = {}) {
  const root = opts.root || ROOT;
  const shots = resolve(opts.shots || process.env.E2E_SHOTS || join(tmpdir(), 'base-e2e'));
  const say = opts.log || ((l) => console.log(l));
  const needBuild = opts.needBuild !== false;
  const waitMs = opts.serverStartMs || 60000;
  const budget = opts.budgetMinutes || null;
  trap();
  const results = [];
  const t0 = Date.now();
  const left = () => (budget ? budget * 60000 - (Date.now() - t0) : Infinity);
  const spent = `the run's ${budget} min were used up`;
  // What the chosen suites need from the machine, looked for once, before
  // anything starts: said here, and each suite that needs it fails with it.
  const here = entries.filter((s) => existsSync(join(root, s.file)));
  const lacking = missingTools(here, root, opts.tools || TOOLS);
  for (const [n, why] of Object.entries(lacking)) {
    say(`MISSING ${n} — ${why}. Needed by ${here.filter((s) => s.needs?.includes(n)).map((s) => s.id).join(', ')}`);
  }
  // A run before this one, stopped dead while the older app was in web/dist.
  if (serveThisBuild({ root })) say('An earlier run left the older app in web/dist: this build was put back');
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
    const lacks = (s.needs || []).filter((n) => lacking[n]);
    if (lacks.length) {
      r.why = lacks.map((n) => `needs ${n} — ${lacking[n]}`).join('; ');
      say(`FAIL ${s.id}: ${r.why}`);
      continue;
    }
    if (left() <= 0) { r.why = `not run: ${spent}`; say(`FAIL ${s.id}: ${r.why}`); continue; }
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

    // Output that comes after the suite is done (a process it left behind,
    // a server's last words) is dropped, never written to a closed file.
    const file = createWriteStream(r.log);
    const log = { write: (b) => { if (!file.writableEnded) file.write(b); } };
    const started = Date.now();
    say(`── ${s.id} ${commands(s, opts.ports || null).join(' ; ')}`);
    const servers = [];
    const outside = join(dir, 'outside.txt');
    rmSync(outside, { force: true });
    try {
      for (const h of plan.helpers) await startHelper(root, h, log, servers, waitMs, outside);
      for (const sv of plan.servers) await startServer(root, sv, log, servers, waitMs, outside);
      const env = cleanEnv(outside);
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
        for (const l of lines) if (FAIL_LINE.test(l)) r.fails.push(l.trim());
      };
      child.stdout.on('data', onOut);
      child.stderr.on('data', onOut);
      const own = (s.minutes || 20) * 60000;
      const limit = Math.min(own, left());
      let stopped = false;
      const closed = new Promise((r2) => child.once('close', r2));
      const timer = setTimeout(() => { stopped = true; stopGroup(child); }, limit);
      // The suite's own exit, not its output closing: a server it started
      // (and left running when it crashed) can hold the pipes open.
      const code = await new Promise((r2) => {
        if (child.exitCode !== null || child.signalCode !== null) r2(child.exitCode ?? child.signalCode);
        else child.once('exit', (c, sig) => r2(c ?? sig));
      });
      clearTimeout(timer);
      await stopGroup(child); // whatever it left running; then its pipes close
      await Promise.race([closed, new Promise((r2) => setTimeout(r2, 5000))]);
      child.stdout.destroy(); // still held by something outside its group: stop reading
      child.stderr.destroy();
      if (tail && FAIL_LINE.test(tail)) r.fails.push(tail.trim());
      live.delete(child);
      r.ok = code === 0 && !stopped;
      const byBudget = limit < own;
      r.why = stopped ? (byBudget ? `stopped: ${spent}` : `stopped after ${s.minutes || 20} min`) : (code === 0 ? '' : `exit ${code}`);
    } catch (err) {
      r.why = err.message;
    } finally {
      for (const c of servers) { await stopGroup(c); live.delete(c); }
      r.ms = Date.now() - started;
      r.outside = refusedIn(outside);
      if (r.outside) log.write(`[runner] asked for outside this machine, and refused: ${r.outside}\n`);
      // The suite and its servers are gone: if it could not put this build
      // back itself (stopped dead), the next suite must not be served the older app.
      r.putBack = serveThisBuild({ root });
      if (r.putBack) log.write('[runner] left the older app in web/dist: this build was put back\n');
      await new Promise((r3) => file.end(r3));
    }
    if (r.outside) say(`     ${s.id} asked for these outside this machine, and was refused: ${r.outside}`);
    if (r.putBack) say(`     ${s.id} left the older app in web/dist: this build was put back`);
    say(`${r.ok ? 'ok  ' : 'FAIL'} ${s.id} (${ms(r.ms)})${r.why ? ` — ${r.why}` : ''}`);
  }

  const failed = results.filter((r) => !r.ok);
  const passed = results.filter((r) => r.ok && !r.skipped);
  const skipped = results.filter((r) => r.skipped);
  const head = `── Browser suites: ${passed.length} passed, ${failed.length} failed${skipped.length ? `, ${skipped.length} not here yet` : ''} (${ms(Date.now() - t0)})`;
  const out = [head];
  for (const r of failed) {
    out.push(`FAIL ${r.id} (${r.why}${r.ms ? `, ${ms(r.ms)}` : ''})${r.ms ? ` — log: ${r.log}` : ''}`);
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
export function parseArgs(argv) {
  const o = { cmd: argv[0] || 'list', names: [], tier: null, shard: null, ports: null, shots: null, budget: null };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--tier') o.tier = argv[++i];
    else if (a === '--shard') { const [x, n] = String(argv[++i]).split('/').map(Number); o.shard = { i: x, n }; }
    else if (a === '--ports') { const [from, to] = String(argv[++i]).split('-').map(Number); o.ports = { from, to }; }
    else if (a === '--shots') o.shots = argv[++i];
    else if (a === '--budget') o.budget = Number(argv[++i]);
    else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`);
    else o.names.push(a);
  }
  if (o.tier && !['smoke', 'full'].includes(o.tier)) throw new Error('--tier smoke or full');
  if (o.ports && !(o.ports.from > 0 && o.ports.to >= o.ports.from)) throw new Error('--ports <from>-<to>');
  if (o.budget !== null && !(o.budget > 0)) throw new Error('--budget <minutes>, more than 0');
  return o;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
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
  if (o.cmd === 'needs') {
    // What the chosen suites need from this machine, and whether it is here.
    const lacking = missingTools(list);
    for (const n of [...new Set(list.flatMap((s) => s.needs || []))].sort()) {
      const mark = lacking[n] ? 'MISSING' : TOOLS[n]?.check ? 'ok     ' : '?      ';
      const more = lacking[n] || (TOOLS[n]?.check ? '' : `not looked for here (${TOOLS[n]?.how})`);
      console.log(`${mark} ${n.padEnd(10)} ${list.filter((s) => s.needs?.includes(n)).map((s) => s.id).join(', ')}${more ? ` — ${more}` : ''}`);
    }
    const apt = aptFor(list);
    if (apt.length) console.log(`apt: ${apt.join(' ')}`);
    return Object.keys(lacking).length ? 1 : 0;
  }
  if (o.cmd === 'show') {
    for (const s of list) { console.log(`# ${s.id}`); for (const l of byHand(s, o.ports)) console.log(l); }
    return 0;
  }
  if (o.cmd === 'run') {
    const res = await runSuites(list, { ports: o.ports, shots: o.shots, budgetMinutes: o.budget });
    return res.every((r) => r.ok) ? 0 : 1;
  }
  throw new Error(`Unknown command ${o.cmd}: list, show, needs or run`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((code) => process.exit(code), (err) => { console.error(err.message); process.exit(2); });
}

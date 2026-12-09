// A release never changes a client's settings in Render (GOING-LIVE.md
// section 0). render.yaml is a Blueprint: a sync writes every fixed value in
// it over what the service has. So on a client's service, a setting is
// `sync: false` (set once in Render, kept there), made by Render, or taken
// from its database, unless it is the same on every deployment of that
// service (FIXED_OK in release-safety.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseYaml, settingProblems, explainSettings, kindOf, howSet, FIXED_OK } from './release-safety.js';
import { OLD_SETTINGS } from '../../shared/old-names.js';
import { DEMO_KEYS } from '../lib/demoguard.js';

const root = new URL('../../', import.meta.url);
const YAML = readFileSync(new URL('render.yaml', root), 'utf8');
const doc = parseYaml(YAML);
const service = (name) => doc.services.find((s) => s.name === name);

test('render.yaml: no client setting is a fixed value a Blueprint sync would write over', () => {
  for (const name of ['base-win-staging', 'base-win-demo', 'base-win', 'base-win-hq', 'base-platform']) assert.ok(service(name), name);
  const problems = settingProblems(doc);
  if (problems.length) assert.fail(explainSettings(problems));
});

test('render.yaml: every client’s service deploys from production by itself, so one Promote updates them all', () => {
  const clients = doc.services.filter((s) => kindOf(s) === 'production');
  assert.ok(clients.length >= 1);
  for (const s of clients) {
    assert.equal(s.branch, 'production', `${s.name} deploys from production`);
    assert.equal(s.autoDeploy, true, `${s.name} deploys when production moves`);
  }
  assert.equal(service('base-win-staging').branch, 'main');
  assert.equal(service('base-win-staging').autoDeploy, true);
  // The public demo is base.win's own, not a client's, and it goes out with
  // Promote too: demo.base.win shows what clients run, never what is still
  // being tried on staging.
  assert.equal(kindOf(service('base-win-demo')), 'demo');
  assert.equal(service('base-win-demo').branch, 'production', 'the demo deploys from production');
  assert.equal(service('base-win-demo').autoDeploy, true);
  // The control centre is production too: it goes out with Promote, beside
  // every client, and deploys by itself when production moves.
  assert.equal(service('base-platform').branch, 'production', 'the control centre deploys from production');
  assert.equal(service('base-platform').autoDeploy, true);
});

test('the fixed-value list: each entry has a reason and is used', () => {
  for (const [kind, keys] of Object.entries(FIXED_OK)) {
    const fixed = new Set(doc.services.filter((s) => kindOf(s) === kind)
      .flatMap((s) => (s.envVars || []).filter((v) => howSet(v) === 'fixed').map((v) => v.key)));
    for (const [key, why] of Object.entries(keys)) {
      assert.ok(why.length > 15, `${kind} ${key}: a reason`);
      assert.ok(fixed.has(key), `${kind} ${key} is on the list but render.yaml does not fix it: take it off`);
    }
  }
});

// The public demo (demo.base.win): its own service and database, set up by
// hand in Render on 2026-11-30 and written here as it is there.
test('render.yaml: the demo’s block is the sample’s own settings, its own database, and no key that reaches real people', () => {
  const demo = service('base-win-demo');
  const staging = service('base-win-staging');
  const vars = (s) => Object.fromEntries(s.envVars.map((v) => [v.key, v]));
  const d = vars(demo);
  const st = vars(staging);
  for (const k of ['runtime', 'plan', 'region', 'dockerfilePath', 'dockerContext', 'healthCheckPath']) assert.equal(demo[k], staging[k], k);
  assert.equal(demo.runtime, 'docker');
  assert.equal(demo.plan, 'starter');
  assert.equal(demo.region, 'oregon');
  assert.equal(demo.healthCheckPath, '/api/health');
  // Its own database, never staging's and never a client's.
  assert.deepEqual(d.DATABASE_URL.fromDatabase, { name: 'base-win-demo-db', property: 'connectionString' });
  const database = doc.databases.find((x) => x.name === 'base-win-demo-db');
  assert.deepEqual([database.plan, database.region, database.postgresMajorVersion], ['basic-1gb', 'oregon', '16']);
  assert.equal(doc.services.filter((s) => (s.envVars || []).some((v) => v.fromDatabase?.name === 'base-win-demo-db')).length, 1);
  // The sample's settings, each the same value staging's block gives.
  for (const k of ['NODE_ENV', 'BASE_BRAND', 'BASE_ORG_NAME', 'BASE_JURISDICTION', 'BASE_TZ', 'BASE_CITY', 'BASE_GEO_BOUNDS', 'BASE_SLATES',
    'BASE_CANDIDATES', 'BASE_FRAME_HOSTS', 'BASE_DEMO_EMAIL', 'BASE_SAMPLE']) {
    assert.equal(howSet(d[k]), 'fixed', k);
    assert.equal(d[k].value, st[k].value, `${k} is staging's value`);
  }
  // Its address is set in Render, where the service's own domain is.
  assert.equal(howSet(d.BASE_PUBLIC_URL), 'sync');
  // BASE_ENV: the demo's own name (never "staging": it would wear the badge).
  assert.equal(howSet(d.BASE_ENV), 'fixed');
  assert.equal(d.BASE_ENV.value, 'demo');
  // A private sample for every visitor, turned on in Render by hand once the
  // demo has started as "demo" (a sync never turns it on early), and Google's
  // map: the key and its switch set in Render (sync: false, never a value
  // here), its daily limits written here.
  assert.equal(howSet(d.DEMO_SANDBOXES), 'sync');
  for (const k of ['GOOGLE_MAPS_SERVER_KEY', 'GOOGLE_MAPS_TILES']) assert.equal(howSet(d[k]), 'sync', k);
  for (const k of ['DEMO_MAP_TILES_PER_DAY', 'DEMO_MAP_TILES_PER_SAMPLE_DAY', 'DEMO_MAP_SESSIONS_PER_DAY', 'GOOGLE_TILES_DAILY_MAX']) {
    assert.equal(howSet(d[k]), 'fixed', k);
    assert.match(d[k].value, /^[1-9]\d*$/, k);
  }
  // Exactly what is set in Render: nothing else is listed, so no email,
  // texting, payment or sign-in key, no other Google key, and no older name.
  assert.deepEqual(Object.keys(d).sort(), ['BASE_BRAND', 'BASE_CANDIDATES', 'BASE_CITY', 'BASE_DEMO_EMAIL', 'BASE_ENV', 'BASE_FRAME_HOSTS', 'BASE_GEO_BOUNDS',
    'BASE_JURISDICTION', 'BASE_ORG_NAME', 'BASE_PUBLIC_URL', 'BASE_SAMPLE', 'BASE_SLATES', 'BASE_TZ', 'DATABASE_URL',
    'DEMO_MAP_SESSIONS_PER_DAY', 'DEMO_MAP_TILES_PER_DAY', 'DEMO_MAP_TILES_PER_SAMPLE_DAY', 'DEMO_SANDBOXES',
    'GOOGLE_MAPS_SERVER_KEY', 'GOOGLE_MAPS_TILES', 'GOOGLE_TILES_DAILY_MAX', 'NODE_ENV']);
  // None of them is a setting the demo refuses to start with.
  for (const k of Object.keys(d)) assert.ok(!DEMO_KEYS.includes(k), `${k} would stop the demo`);
  // The demo is not a client: a client's own setting fixed on it would
  // still be caught as on staging's, by its own list; it has only its own
  // few beyond staging's.
  assert.deepEqual(Object.keys(FIXED_OK.demo).filter((k) => !(k in FIXED_OK.staging)).sort(),
    ['DEMO_MAP_SESSIONS_PER_DAY', 'DEMO_MAP_TILES_PER_DAY', 'DEMO_MAP_TILES_PER_SAMPLE_DAY', 'GOOGLE_TILES_DAILY_MAX']);
  assert.ok(Object.keys(FIXED_OK.staging).every((k) => k in FIXED_OK.demo));
  assert.equal(kindOf({ name: 'base-win-demo' }), 'demo');
  assert.equal(kindOf({ name: 'base-win-demo-2' }), 'production', 'any other base-win-<name> is a client’s');
  // A key that reaches real people, written with a value on the demo, is refused.
  const at = YAML.indexOf('\n    envVars:\n', YAML.indexOf('\n    name: base-win-demo\n')) + '\n    envVars:\n'.length;
  const copy = `${YAML.slice(0, at)}      - key: RESEND_API_KEY\n        value: re_live_x\n${YAML.slice(at)}`;
  assert.deepEqual(settingProblems(parseYaml(copy)).map((p) => `${p.service} ${p.key}`), ['base-win-demo RESEND_API_KEY']);
});

test('a client’s name, brand or map area written as a fixed value is caught, with what to do', () => {
  // A copy of render.yaml with a second client pasted in; nothing on disk changes.
  const copy = YAML.replace('\ndatabases:', `
  - type: web
    name: base-win-riverton
    runtime: docker
    branch: production
    autoDeploy: true
    envVars:
      - key: BASE_ENV
        value: production
      - key: DATABASE_URL
        fromDatabase:
          name: base-win-riverton-db
          property: connectionString
      - key: BASE_ORG_NAME
        value: "Riverton Forward"   # a client's name
      - key: BASE_GEO_BOUNDS
        value: '43.6,-79.7|43.8,-79.4'
      - key: BASE_TWO_STEP_KEY
        generateValue: true
      - key: RESEND_API_KEY
        sync: false

databases:`);
  const problems = settingProblems(parseYaml(copy)).filter((p) => p.service === 'base-win-riverton');
  assert.deepEqual(problems.map((p) => `${p.service} ${p.key}`), ['base-win-riverton BASE_ORG_NAME', 'base-win-riverton BASE_GEO_BOUNDS']);
  const said = explainSettings(problems);
  assert.match(said, /base-win-riverton BASE_ORG_NAME: a fixed value \("Riverton Forward"\)/);
  assert.match(said, /write it as "sync: false" and set it once in Render/);
  // Staging's sample values are base.win's own; the same key on a client's
  // service is not.
  assert.equal(FIXED_OK.staging.BASE_ORG_NAME.length > 0, true);
  assert.equal(FIXED_OK.production.BASE_ORG_NAME, undefined);
  // A service this check does not know is asked about, not passed.
  assert.match(settingProblems({ services: [{ name: 'something-else', envVars: [] }] })[0].problem, /does not know/);
  // A setting with nothing at all is caught too.
  assert.match(settingProblems({ services: [{ name: 'base-win', envVars: [{ key: 'X' }] }] })[0].problem, /no value/);
});

test('the render.yaml reader: comments, quotes and nesting, and an error for YAML it does not know', () => {
  const d = parseYaml(`# top
services:
  - type: web   # a comment
    name: a
    envVars:
      - key: K
        value: "x # not a comment"
      - key: L
        value: 'it''s'
      - key: N
        value: "22"
      - key: D
        fromDatabase:
          name: a-db
          property: connectionString
      - key: S
        sync: false
`);
  const vars = d.services[0].envVars;
  assert.deepEqual(vars.map((v) => [v.key, howSet(v)]), [['K', 'fixed'], ['L', 'fixed'], ['N', 'fixed'], ['D', 'linked'], ['S', 'sync']]);
  assert.equal(vars[0].value, 'x # not a comment');
  assert.equal(vars[1].value, "it's");
  assert.equal(vars[2].value, '22');
  assert.deepEqual(vars[3].fromDatabase, { name: 'a-db', property: 'connectionString' });
  assert.throws(() => parseYaml('services:\n  - name: a\n    envVars: [ { key: K, value: v } ]\n'), /more YAML than this reader knows/);
  assert.throws(() => parseYaml('services:\n  - name: a\n    name: b\n'), /name twice/);
  // render.yaml as it is: every service and database read.
  assert.deepEqual(doc.services.map((s) => s.name), ['base-win-staging', 'base-win-demo', 'base-win', 'base-win-hq', 'base-platform']);
  assert.deepEqual(doc.databases.map((s) => s.name), ['base-win-staging-db', 'base-win-demo-db', 'base-win-db', 'base-win-hq-db', 'base-platform-db']);
  assert.equal(YAML.split('\n').filter((l) => /^\s+- key: /.test(l)).length, doc.services.reduce((n, s) => n + (s.envVars || []).length, 0));
});

test('GOING-LIVE section 0 says what production is and what a release never does', () => {
  const guide = readFileSync(new URL('GOING-LIVE.md', root), 'utf8');
  const zero = guide.slice(guide.indexOf('## 0 '), guide.indexOf('\n## 1 '));
  const flat = zero.replace(/\s+/g, ' ');
  assert.match(flat, /every live client/);
  assert.match(flat, /ops\.base\.win/);
  assert.match(flat, /One Promote updates all of them/);
  assert.match(flat, /replaces the app only/);
  assert.match(flat, /never changes a client's settings in Render/);
  assert.match(flat, /never erases its data/);
  assert.match(flat, /release-safety\.test\.js/);
  assert.match(flat, /release-settings\.test\.js/);
});

// The one map of what runs where (GOING-LIVE section 0) and the guides that
// point at it name four environments, each with its service and branch as
// render.yaml has them.
test('the guides name four environments: staging, demo, production and admin', () => {
  const read = (p) => readFileSync(new URL(p, root), 'utf8');
  const guide = read('GOING-LIVE.md');
  assert.match(guide, /^## 0 · Four environments$/m);
  const zero = guide.slice(guide.indexOf('## 0 '), guide.indexOf('\n## 1 '));
  const row = (start) => zero.split('\n').find((l) => l.startsWith(start))?.split('|').map((x) => x.trim()) || [];
  const branchOf = (name) => `\`${service(name).branch}\``;
  assert.deepEqual(row('| **Staging**').slice(2, 6), ['`base-win-staging`', branchOf('base-win-staging'), '`base-win-staging-db`', '`https://staging.base.win`']);
  assert.deepEqual(row('| **Demo**').slice(2, 6), ['`base-win-demo`', branchOf('base-win-demo'), '`base-win-demo-db`', '`https://demo.base.win`']);
  assert.deepEqual(row('| **Production**').slice(3, 6), [branchOf('base-win'), '`base-win-db`', '`https://imaginesurrey.base.win`']);
  assert.deepEqual(row('| **Admin**').slice(2, 6), ['`base-platform`', branchOf('base-platform'), '`base-platform-db`', '`https://ops.base.win`']);
  assert.match(row('| **Staging**')[6], /internal/);
  assert.match(row('| **Demo**')[6], /public demo/);
  assert.match(row('| **Demo**')[6], /Demo · made-up data/);
  assert.doesNotMatch(row('| **Demo**')[6], /no badge/);
  // The domains table (section 2) has the demo's address on the demo's service.
  const two = guide.slice(guide.indexOf('\n## 2 '), guide.indexOf('\n## 3 '));
  assert.match(two, /\| `demo\.base\.win` \| `base-win-demo` \|/);
  assert.match(two, /\| `staging\.base\.win` \| `base-win-staging` \|/);
  // No guide still counts three.
  for (const f of ['README.md', 'GOING-LIVE.md', 'TESTING.md', 'INTEGRATIONS.md', 'docs/PROMOTE.md', 'render.yaml']) {
    assert.ok(!/three environments/i.test(read(f)), `${f} still says three environments`);
  }
  for (const f of ['README.md', 'TESTING.md', 'docs/PROMOTE.md']) {
    const text = read(f).replace(/\s+/g, ' ');
    assert.match(text, /[Ff]our environments/, f);
    assert.match(text, /demo\.base\.win/, f);
    assert.match(text, /BASE_ENV=demo|`demo`/, f);
  }
});

test('render.yaml: every database is closed to the internet (an empty ipAllowList)', () => {
  assert.ok(doc.databases.length >= 4);
  for (const d of doc.databases) assert.deepEqual(d.ipAllowList, [], `${d.name}: ipAllowList: []`);
  assert.deepEqual(parseYaml('databases:\n  - name: a\n    ipAllowList: []\n').databases[0].ipAllowList, []);
  assert.throws(() => parseYaml('databases:\n  - name: a\n    ipAllowList: [ x ]\n'), /more YAML than this reader knows/);
});

// base.win's own CRM (https://hq.base.win): base.win's own deployment of
// its own product, set up like a client's production service, with its own
// closed database. Its sign-up origins are set in Render and on no other
// service; it holds no demo, sample or frame setting and no older name.
test('render.yaml: hq is a production service like a client’s, its own closed database, and the only one with BASE_FORM_ORIGINS', () => {
  const hq = service('base-win-hq');
  assert.equal(kindOf(hq), 'production');
  for (const [k, v] of Object.entries({ runtime: 'docker', plan: 'starter', region: 'oregon', branch: 'production', autoDeploy: true, healthCheckPath: '/api/health', dockerfilePath: './Dockerfile' })) {
    assert.equal(hq[k], v, k);
  }
  const v = Object.fromEntries(hq.envVars.map((x) => [x.key, x]));
  assert.equal(v.BASE_ENV.value, 'production');
  assert.deepEqual(v.DATABASE_URL.fromDatabase, { name: 'base-win-hq-db', property: 'connectionString' });
  assert.equal(doc.services.filter((s) => (s.envVars || []).some((x) => x.fromDatabase?.name === 'base-win-hq-db')).length, 1, 'its database is its own');
  for (const k of ['BASE_PUBLIC_URL', 'BASE_BRAND', 'BASE_ORG_NAME', 'BASE_FORM_ORIGINS', 'BASE_PLATFORM_PUBKEY', 'RESEND_API_KEY', 'MAIL_FROM']) assert.equal(howSet(v[k]), 'sync', k);
  for (const k of ['BASE_TWO_STEP_KEY', 'GOOGLE_TOKEN_KEY']) assert.equal(v[k].generateValue, true, k);
  const older = new Set(Object.values(OLD_SETTINGS));
  for (const k of Object.keys(v)) {
    assert.ok(!older.has(k), `${k}: a new service has no older names`);
    assert.ok(!['BASE_FRAME_HOSTS', 'BASE_DEMO_EMAIL', 'BASE_SAMPLE', 'BASE_SAMPLE_RESET', 'SITE_HOSTS', 'BASE_SITE_DOMAIN'].includes(k), `${k} is not hq’s`);
  }
  // The values to set in Render, after each #: the sign-up's two origins exactly.
  const block = YAML.slice(YAML.indexOf('\n    name: base-win-hq\n'), YAML.indexOf('\n  - type: web', YAML.indexOf('\n    name: base-win-hq\n')));
  const line = (key) => block.split('\n').find((l) => l.trim().startsWith(`- key: ${key} `)) || '';
  assert.match(line('BASE_FORM_ORIGINS'), /# https:\/\/base\.win,https:\/\/www\.base\.win$/);
  assert.match(line('BASE_PUBLIC_URL'), /# https:\/\/hq\.base\.win$/);
  assert.match(line('BASE_ORG_NAME'), /# base\.win$/);
  // No other service can read the sign-up's answers.
  for (const s of doc.services.filter((x) => x.name !== 'base-win-hq')) {
    assert.ok(!(s.envVars || []).some((x) => x.key === 'BASE_FORM_ORIGINS'), s.name);
  }
  // Google Analytics (server/lib/ga.js): set in Render on hq, base.win's own
  // public tag after its #, the secret never written here; on no other
  // service, and never in a new client's block (apps/platform).
  for (const k of ['APP_GA_ID', 'GA_API_SECRET']) assert.equal(howSet(v[k]), 'sync', k);
  assert.match(line('APP_GA_ID'), /# G-8MMHXZZ7DT$/);
  assert.match(line('GA_API_SECRET'), /paste it, never commit it$/);
  for (const s of doc.services.filter((x) => x.name !== 'base-win-hq')) {
    for (const k of ['APP_GA_ID', 'GA_API_SECRET', 'GA_DEBUG']) assert.ok(!(s.envVars || []).some((x) => x.key === k), `${s.name}: ${k}`);
  }
  assert.doesNotMatch(readFileSync(new URL('../../apps/platform/snippets.mjs', import.meta.url), 'utf8'), /APP_GA_ID|GA_API_SECRET/);
  const database = doc.databases.find((d) => d.name === 'base-win-hq-db');
  assert.deepEqual([database.region, database.postgresMajorVersion, database.ipAllowList], ['oregon', '16', []]);
});

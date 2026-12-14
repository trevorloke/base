// The shape that keeps the Render key safe, pinned so a change to it is a
// changed test: one file names Render's host and reads the key (and one
// other, base.win's DNS in Cloudflare, its own host and token); that file
// can make only the calls on a short list, none of which removes, stops or
// resizes anything; Render is asked only from inside a signed-in request,
// never by the poller or a page builder; every change goes through a code
// typed for it and the log; the lists of settings that may be read or
// written are exactly these; a ready server is made only by a press with a
// code, never on a timer or at start; and nothing under apps/platform can
// run other code or carries a package of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baseEnv } from './helpers.mjs';

baseEnv();
const { CALLS, SHAPES } = await import('../render-api.mjs');
const { DNS_CALLS } = await import('../dns-api.mjs');
const { READABLE, WRITABLE, WRITABLE_MADE, neededFor, writableFor } = await import('../render-guard.mjs');
const { WHATS } = await import('../render-routes.mjs');
const { DENY } = await import('../snippets.mjs');
const { cfg } = await import('../config.mjs');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const sources = (dir = ROOT) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  if (e.isDirectory()) return e.name === 'test' || e.name === 'node_modules' ? [] : sources(join(dir, e.name));
  return /\.(mjs|js|sql)$/.test(e.name) ? [join(dir, e.name)] : [];
});
const files = sources().map((path) => ({ path: path.slice(ROOT.length), text: readFileSync(path, 'utf8') }));
const file = (path) => files.find((f) => f.path === path).text;
const api = file('render-api.mjs');

// S1: two files each name one API host, build one header and read one key.
test('one file per API names its host, builds the key’s header and reads the key; cfg() has neither key', () => {
  const dnsApi = file('dns-api.mjs');
  for (const f of files.filter((x) => !['render-api.mjs', 'dns-api.mjs'].includes(x.path))) {
    assert.doesNotMatch(f.text, /api\.render\.com/, `${f.path} names Render’s API host`);
    assert.doesNotMatch(f.text, /api\.cloudflare\.com/, `${f.path} names Cloudflare’s API host`);
    assert.doesNotMatch(f.text, /Authorization/, `${f.path} builds an Authorization header`);
    assert.doesNotMatch(f.text, /renderKey\(/, `${f.path} reads the Render key`);
    assert.doesNotMatch(f.text, /dnsKey\(/, `${f.path} reads the Cloudflare token`);
    assert.doesNotMatch(f.text, /Bearer /, `${f.path} builds a Bearer header`);
  }
  for (const [path, text, host, key, otherHost, otherKey] of [
    ['render-api.mjs', api, /api\.render\.com/g, /renderKey\(/, /cloudflare/i, /dnsKey\(/],
    ['dns-api.mjs', dnsApi, /api\.cloudflare\.com/g, /dnsKey\(/, /api\.render\.com/, /renderKey\(/]]) {
    assert.equal([...text.matchAll(/Authorization/g)].length, 1, `${path}: the header is built in one place`);
    assert.equal([...text.matchAll(/Bearer /g)].length, 1, `${path}: one Bearer`);
    assert.equal([...text.matchAll(host)].length, 1, `${path}: the host is named once`);
    assert.match(text, key, `${path} reads its own key`);
    assert.doesNotMatch(text, otherHost, `${path} names the other API`);
    assert.doesNotMatch(text, otherKey, `${path} reads the other key`);
  }
  const config = file('config.mjs');
  const inCfg = /export const cfg = \(\) => \(\{([\s\S]*?)\n\}\);/.exec(config)[1];
  assert.doesNotMatch(inCfg, /RENDER_API_KEY|renderKey|keyValue\(\)(?!\))/, 'cfg() returns no Render key');
  assert.doesNotMatch(inCfg, /CLOUDFLARE_DNS_TOKEN|dnsKey|dnsTokenValue\(\)(?! &&)/, 'cfg() returns no Cloudflare token');
  assert.match(inCfg, /render: Boolean\(keyValue\(\)\)/, 'only whether one is set');
  assert.match(inCfg, /dns: Boolean\(dnsTokenValue\(\) && dnsZoneValue\(\)\)/, 'only whether a token and a zone are set');
  assert.equal([...config.matchAll(/env\.RENDER_API_KEY/g)].length, 1, 'the key is read from the settings in one place');
  assert.equal([...config.matchAll(/env\.CLOUDFLARE_DNS_TOKEN/g)].length, 1, 'the token is read from the settings in one place');
  assert.equal([...config.matchAll(/dnsTokenValue\(\)/g)].length, 2, 'the token is read in dnsKey() and cfg()’s yes-or-no alone');
  process.env.RENDER_API_KEY = 'rnd_0123456789abcdefghijklmnop';
  process.env.CLOUDFLARE_DNS_TOKEN = 'cf_0123456789abcdefghijklmnop';
  process.env.CLOUDFLARE_ZONE_ID = '0123456789abcdef0123456789abcdef';
  assert.equal(cfg().dns, true);
  assert.ok(!JSON.stringify(cfg()).includes('rnd_0123456789'));
  assert.ok(!JSON.stringify(cfg()).includes('cf_0123456789'));
  delete process.env.RENDER_API_KEY;
  delete process.env.CLOUDFLARE_DNS_TOKEN;
  delete process.env.CLOUDFLARE_ZONE_ID;
});

// S2
test('the calls Render can be asked are exactly these, and nothing destructive can be written in the file', () => {
  assert.deepEqual(CALLS, {
    self: ['GET', '/services/{id}'],
    workspaces: ['GET', '/owners?limit=20'],
    services: ['GET', '/services?ownerId={owner}&limit=100{cursor}'],
    service: ['GET', '/services/{id}'],
    lastDeploy: ['GET', '/services/{id}/deploys?limit=1'],
    domains: ['GET', '/services/{id}/custom-domains?limit=20'],
    isSet: ['GET', '/services/{id}/env-vars/{key}'],
    databases: ['GET', '/postgres?ownerId={owner}&limit=100{cursor}'],
    database: ['GET', '/postgres/{id}'],
    blueprints: ['GET', '/blueprints?limit=20'],
    deploy: ['POST', '/services/{id}/deploys'],
    restart: ['POST', '/services/{id}/restart'],
    setOne: ['PUT', '/services/{id}/env-vars/{key}'],
    addDomain: ['POST', '/services/{id}/custom-domains'],
    checkDomain: ['POST', '/services/{id}/custom-domains/{host}/verify'],
    closeDatabase: ['PATCH', '/postgres/{id}'],
    // Stage 2: a new campaign's database and service (spec rows 17 and 18).
    makeDatabase: ['POST', '/postgres'],
    connectionInfo: ['GET', '/postgres/{id}/connection-info'],
    makeService: ['POST', '/services'],
  });
  assert.ok(Object.isFrozen(CALLS));
  for (const never of ['DELETE', '/suspend', '/resume', '/scale', '/rollback', '/jobs', '/logs', '/export', '/recovery', '/credentials', '/secret-files',
    '/env-groups', '/disks', '/members', '/webhooks', 'rejectUnauthorized', 'action:']) {
    assert.ok(!api.includes(never), `render-api.mjs holds ${never}`);
  }
  // A new database's connection details: named once (the table), asked for
  // once (inside makeService), and never returned.
  assert.equal([...api.matchAll(/connection-info/g)].length, 1, 'connection-info is named once, in the table');
  assert.equal([...api.matchAll(/call\('connectionInfo'/g)].length, 1, 'and asked for in one place');
  const makeService = api.slice(api.indexOf('const makeService = '), api.indexOf('\n  };\n', api.indexOf('const makeService = ')));
  assert.match(makeService, /call\('connectionInfo'/, 'that place is makeService');
  assert.doesNotMatch(makeService, /return[^;]*internalConnectionString/, 'the address is never handed back');
  assert.equal([...api.matchAll(/internalConnectionString/g)].length, 1, 'read in one place');
  // A create only after the gate's target, and only through these two functions.
  assert.equal([...api.matchAll(/call\('makeDatabase'/g)].length, 1);
  assert.equal([...api.matchAll(/call\('makeService'/g)].length, 1);
  assert.doesNotMatch(api, /'PUT',\s*'[^']*\/env-vars'/, 'no write of the whole settings list');
  assert.doesNotMatch(api, /'(PATCH|PUT)',\s*'\/services(\/\{id\})?'/, 'no change to a service itself');
  assert.doesNotMatch(api, /method:\s*'(?!GET)/, 'no method outside the table');
  // The only quoted HTTP methods in the file are the table's.
  const methods = [...api.matchAll(/'(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)'/g)].map((m) => m[1]);
  assert.equal(methods.filter((m) => m !== 'GET').length, Object.values(CALLS).filter(([m]) => m !== 'GET').length + 0, 'every write is a row of the table');
  // A Small ready server is made with a new campaign's words but the
  // database plan (render.yaml's for base-platform-db); a Standard one with
  // a new campaign's. Nothing else differs, and nothing else is made.
  assert.deepEqual({ ...SHAPES.pool, databasePlan: null, databasePlanApi: null }, { ...SHAPES.make, databasePlan: null, databasePlanApi: null });
  assert.deepEqual([SHAPES.pool.databasePlan, SHAPES.pool.databasePlanApi, SHAPES.make.databasePlan, SHAPES.make.databasePlanApi], ['basic-256mb', 'basic_256mb', 'basic-1gb', 'basic_1gb']);
  assert.ok(Object.isFrozen(SHAPES.pool));
  // No request function is exported: only the client's maker, its table and its words.
  const exported = [...api.matchAll(/^export (?:const|function|class) (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual(exported.sort(), ['CALLS', 'SHAPES', 'makeRender', 'sharedRender']);
});

// S3
test('Render is asked only from inside a request: not by the poller, the database, the log, the checklist or a page', () => {
  const importers = files.filter((f) => /from\s+'[^']*render-api\.mjs'/.test(f.text)).map((f) => f.path).sort();
  assert.deepEqual(importers, ['server.mjs'], 'only server.mjs imports the client');
  // The sign-ups (signing, the signed calls, the runner, the claim and the
  // page's routes) never have the client either.
  const SIGNUPS = ['sign.mjs', 'signed-post.mjs', 'signup-runner.mjs', 'signup-claim.mjs', 'signup-routes.mjs'];
  for (const path of ['poller.mjs', 'safe-fetch.mjs', 'db.mjs', 'log.mjs', 'checklist.mjs', ...SIGNUPS, ...files.map((f) => f.path).filter((p) => p.startsWith('pages/'))]) {
    assert.doesNotMatch(file(path), /(?:from|import)\s*\(?\s*'[^']*render-api/, `${path} imports the Render client`);
  }
  for (const path of SIGNUPS) assert.doesNotMatch(file(path), /ctx\.render|sharedRender|makeRender/, `${path} reaches the Render client`);
  const server = file('server.mjs');
  const start = server.indexOf('export const makeApp');
  const end = server.indexOf('\n};\n', start);
  assert.ok(start > 0 && end > start);
  const outside = server.slice(0, start).replace(/^import .*$/gm, '') + server.slice(end);
  assert.doesNotMatch(outside, /sharedRender|makeRender/, 'server.mjs uses the client only inside makeApp');
  assert.match(server.slice(start, end), /sharedRender\(\)/);
  // The sign-up runner starts once, once the app serves, outside makeApp,
  // handed the database alone.
  assert.equal([...server.matchAll(/startRunner\(/g)].length, 1);
  assert.match(outside, /^ {2}startPoller\(db\);\n {2}startRunner\(db\);$/m);
  // The health checks still go out with no credentials of any kind.
  assert.doesNotMatch(file('safe-fetch.mjs'), /render|authorization|bearer/i);
  assert.doesNotMatch(file('poller.mjs'), /render-|ctx\.render/);
});

// S4
test('every Render change goes through a code typed for it and the log; the 10-minute window opens nothing there', () => {
  const routes = file('render-routes.mjs');
  assert.doesNotMatch(routes, /codeWindow/, 'the 10-minute window is not used for Render');
  assert.doesNotMatch(routes, /codeFresh/);
  // The file, cut at each route: a part runs from its app.get( or app.post( to the next.
  const parts = routes.split(/\n(?=\s*app\.(?:get|post)\()/);
  const posts = parts.filter((part) => /^\s*app\.post\(/.test(part));
  assert.ok(posts.length >= 2, `POST routes found: ${posts.length}`);
  let changes = 0;
  for (const body of posts) {
    const path = /app\.post\('([^']+)'/.exec(body)[1];
    if (path === '/render/check') {
      assert.doesNotMatch(body, /\.(deploy|restart|setOne|addDomain|checkDomain|closeDatabase|target)\(/, 'Check Render’s answers only reads');
      continue;
    }
    changes += 1;
    assert.match(body, /freshAppCode\(/, `${path} asks for a code typed for it`);
    assert.match(body, /appendLog/, `${path} writes the log`);
  }
  assert.equal(changes, 1, 'one route makes every change');
  // The start line is committed before Render is asked.
  const change = posts.find((p) => p.includes("'/c/:name/render/:what'"));
  assert.ok(change.indexOf("action: 'render.start'") > 0 && change.indexOf("action: 'render.start'") < change.indexOf('await run('), 'render.start is written before the call');
  assert.ok(change.indexOf('await run(') < change.indexOf("action: 'render.result'"), 'render.result after it');
  assert.deepEqual(WHATS, ['link', 'deploy', 'restart', 'key', 'domain', 'close-db', 'set', 'make', 'pool']);
});

// S4 for ready servers: made only by a press on the one change route,
// after a code typed for it; the press's own start line is committed
// before Render is asked; and nothing calls it on a timer, at start or
// from the poller.
test('a ready server is made only by a press with a code: its start line first, and nothing runs on its own', () => {
  const routes = file('render-routes.mjs');
  const pool = file('pool.mjs');
  // The press: the change route's own branch, the code checked before anything else is asked.
  const change = routes.split(/\n(?=\s*app\.(?:get|post)\()/).find((p) => p.includes("'/c/:name/render/:what'"));
  const press = change.slice(change.indexOf("if (what === 'pool')"), change.indexOf('const camp = client ? await getCampaign('));
  assert.ok(press.length > 200, 'the press is a branch of the change route');
  const code = press.indexOf('await freshAppCode(c, ctx, f)');
  const refused = press.indexOf("if (typed !== 'ok')");
  const starts = [...press.matchAll(/startPoolMake\(/g)];
  assert.equal(starts.length, 1, 'one press');
  assert.ok(code > 0 && code < refused && refused < starts[0].index, 'the code is checked before the press');
  assert.match(press.slice(refused, starts[0].index), /return c\.html\(String\(poolPage\(/, 'a code that isn’t right ends the request');
  assert.match(press.slice(starts[0].index), /^startPoolMake\(db, client, \{ plan, operatorId, askedBy: session\.tokenHash,/, 'an operator’s press');
  assert.match(press, /const operatorId = session\.operator\.id;/);
  assert.doesNotMatch(press, /\.(deploy|restart|setOne|addDomain|checkDomain|closeDatabase|target|makeTarget|poolTarget)\(/, 'the press asks Render nothing itself');
  // Only that route calls it (comments aside); only the routes import pool.mjs.
  const live = (text) => text.replace(/^\s*\/\/.*$/gm, '');
  for (const f of files.filter((x) => x.path !== 'pool.mjs')) {
    assert.equal([...live(f.text).matchAll(/startPoolMake\(/g)].length, f.path === 'render-routes.mjs' ? 1 : 0, f.path);
  }
  const importers = files.filter((f) => /from\s+'[^']*pool\.mjs'/.test(f.text)).map((f) => f.path).sort();
  assert.deepEqual(importers, ['render-routes.mjs', 'signup-routes.mjs'], 'only the routes use pool.mjs');
  // The Sign-ups page shows the ready servers' rows (poolRow) and takes
  // nothing else from it; the runner and the claim never touch it.
  assert.deepEqual([...file('signup-routes.mjs').matchAll(/^import .*pool\.mjs';$/gm)].map((m) => m[0]), ["import { poolRow } from './pool.mjs';"]);
  for (const path of ['server.mjs', 'poller.mjs', 'db.mjs', 'log.mjs', 'checklist.mjs', 'sign.mjs', 'signed-post.mjs', 'signup-runner.mjs', 'signup-claim.mjs']) {
    assert.doesNotMatch(file(path), /pool\.mjs|startPoolMake/, path);
  }
  // Nothing in pool.mjs runs by itself.
  for (const never of ['setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask', 'process.on', 'process.nextTick']) assert.ok(!pool.includes(never), `pool.mjs holds ${never}`);
  assert.doesNotMatch(pool, /^(await |[A-Za-z_$][\w$.]*\s*\()/m, 'pool.mjs calls nothing when it is loaded');
  // In one transaction: its row, its job and "Asked Render to…" are saved before the make steps run.
  const fn = pool.slice(pool.indexOf('export const startPoolMake'), pool.indexOf('\n};\n', pool.indexOf('export const startPoolMake')));
  const start = fn.indexOf("action: 'render.start'");
  const run = fn.indexOf('await runMake(');
  assert.ok(start > 0 && start < run, 'render.start is written before the make steps');
  assert.ok(fn.indexOf('await db.transaction(') < fn.indexOf('createCampaign(') && fn.indexOf('createCampaign(') < start, 'the row, then its start line, in one transaction');
  assert.ok(fn.indexOf('poolRefusal(') < fn.indexOf('createCampaign('), 'the gate and the limits, first');
  assert.ok(run < fn.indexOf("action: 'render.result'"), 'render.result after it');
  assert.doesNotMatch(fn, /\.make(Database|Service)\(/, 'the make steps make each thing, not the press');
  // Its random part is from node:crypto.
  const camps = file('campaigns.mjs');
  assert.match(camps, /import \{ randomInt \} from 'node:crypto';/);
  assert.match(camps, /export const newPoolName = \(\) => `pool-\$\{Array\.from\(\{ length: 6 \}, \(\) => POOL_LETTERS\[randomInt\(POOL_LETTERS\.length\)\]\)\.join\(''\)\}`;/);
  for (const path of ['campaigns.mjs', 'pool.mjs']) assert.doesNotMatch(file(path), /Math\.random/, path);
});

// S5
test('the settings that may be read or written are exactly these: no secret, nothing of staging’s', () => {
  // The last is a ready server's only: where its first campaign comes from.
  assert.deepEqual(READABLE, ['NODE_ENV', 'BASE_ENV', 'BASE_PUBLIC_URL', 'BASE_BRAND', 'BASE_ORG_NAME', 'BASE_JURISDICTION', 'BASE_TZ',
    'BASE_CITY', 'BASE_SLATES', 'BASE_PROVINCE', 'BASE_GEO_BOUNDS', 'BASE_CANDIDATES', 'BASE_PLATFORM_PUBKEY', 'BOOTSTRAP_FROM']);
  assert.deepEqual(WRITABLE, ['BASE_PLATFORM_PUBKEY']);
  const snippets = file('snippets.mjs');
  const LATER = /const LATER = \[([\s\S]*?)\];/.exec(snippets)[1].match(/[A-Z][A-Z0-9_]+/g);
  assert.ok(LATER.length >= 10);
  const never = ['DATABASE_URL', 'BASE_TWO_STEP_KEY', 'GOOGLE_TOKEN_KEY', 'RENDER_API_KEY', 'OPS_SECRET', 'OPS_SETUP_CODE', 'PLATFORM_SIGNING_KEY', 'BOOTSTRAP_SECRET', ...DENY, ...LATER];
  for (const name of never) {
    assert.ok(!READABLE.includes(name), `${name} can be read`);
    assert.ok(!WRITABLE.includes(name), `${name} can be written`);
  }
  for (const name of ['NODE_ENV', 'BASE_ENV', 'BASE_OWN_URL', 'APP_HOSTS', 'GOOGLE_MAPS_TILES', 'BASE_PUBLIC_URL']) assert.ok(!WRITABLE.includes(name), `${name} can be written`);
  for (const name of READABLE) assert.doesNotMatch(name, /SECRET|TOKEN|PASSWORD|DATABASE/, name);
  const running = { kind: 'client', values: {} };
  const made = { kind: 'client', values: { city: 'X', province: 'BC', rules: 'bc-municipal', tz: 'America/Vancouver', races: ['council'], bounds: '1,2|3,4' } };
  assert.deepEqual(neededFor({ kind: 'sample', values: {} }), ['BASE_ENV', 'BASE_PLATFORM_PUBKEY']);
  assert.deepEqual(neededFor(running), ['NODE_ENV', 'BASE_ENV', 'BASE_PUBLIC_URL', 'BASE_BRAND', 'BASE_ORG_NAME', 'BASE_JURISDICTION', 'BASE_TZ',
    'BASE_CITY', 'BASE_SLATES', 'BASE_PLATFORM_PUBKEY'], 'a campaign added as already running: the three it never had are its own configuration');
  assert.deepEqual(neededFor(made), READABLE.slice(0, -1), 'a campaign made with New campaign: all but a ready server’s own');
  const pool = { name: 'pool-abcdef', kind: 'pool', values: {}, pool_plan: 'small' };
  assert.deepEqual(neededFor(pool), ['NODE_ENV', 'BASE_ENV', 'BASE_BRAND', 'BASE_CANDIDATES', 'BASE_PLATFORM_PUBKEY', 'BOOTSTRAP_FROM'], 'a ready server: generic ones and base.win’s key');
  // A self-serve campaign: a ready server given to someone who signed up.
  // Its name, place and address are in its own database, not in Render, so
  // it needs what its ready server needed, and no setting is ever missing.
  const selfserve = { name: 'riverton', kind: 'client', values: {}, selfserve: true };
  assert.deepEqual(neededFor(selfserve), neededFor(pool), 'a self-serve campaign: what its ready server needed');
  assert.deepEqual(neededFor({ ...selfserve, selfserve: false }), neededFor(running), 'any other client as before');
  for (const c of [running, made, { kind: 'sample', values: {} }, pool, selfserve]) assert.deepEqual(writableFor(c), ['BASE_PLATFORM_PUBKEY']);
  // Stage 2, with the gate open: a campaign made with New campaign may have
  // its missing settings added, each to its own value. Never the others.
  assert.deepEqual(WRITABLE_MADE, ['BASE_PLATFORM_PUBKEY', 'BASE_PUBLIC_URL', 'BASE_BRAND', 'BASE_ORG_NAME', 'BASE_CITY', 'BASE_JURISDICTION',
    'BASE_PROVINCE', 'BASE_TZ', 'BASE_SLATES', 'BASE_GEO_BOUNDS', 'BASE_CANDIDATES']);
  for (const name of [...never, 'NODE_ENV', 'BASE_ENV', 'BASE_OWN_URL', 'APP_HOSTS', 'GOOGLE_MAPS_TILES']) assert.ok(!WRITABLE_MADE.includes(name), `${name} can be written`);
  assert.deepEqual(writableFor(made, { stage2: true }), WRITABLE_MADE);
  for (const c of [running, { kind: 'sample', values: {} }, { ...made, kind: 'sample' }, pool, { ...made, name: 'pool-abcdef', kind: 'pool' }, selfserve]) assert.deepEqual(writableFor(c, { stage2: true }), ['BASE_PLATFORM_PUBKEY']);
});

// S6
test('nothing under apps/platform can run other code, and it has no package of its own', () => {
  for (const f of files) {
    for (const never of ['child_process', 'eval(', 'new Function', 'node:vm', 'node:worker_threads']) {
      assert.ok(!f.text.includes(never), `${f.path} holds ${never}`);
    }
    assert.doesNotMatch(f.text, /\bimport\s*\(\s*[^'"]/, `${f.path} imports a path it works out`);
  }
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  for (const kind of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) assert.equal(pkg[kind], undefined, kind);
  assert.equal(readdirSync(ROOT).includes('node_modules'), false);
});

// S4 for making: each create is asked for only after its "Asked Render
// to…" line is committed, and a create is only ever called from the steps.
test('every create is asked for after its log line, from one place, with the gate’s target', () => {
  const make = file('render-make.mjs');
  for (const fn of ['makeDatabase', 'makeService']) {
    const calls = [...make.matchAll(new RegExp(`client\\.${fn}\\(`, 'g'))];
    assert.equal(calls.length, 1, `${fn} is called once`);
    const before = make.slice(0, calls[0].index);
    assert.ok(before.lastIndexOf('await begin(') > before.lastIndexOf('const step'), `${fn}: the start line is written first`);
  }
  assert.match(make, /const begin = [^\n]*\n[\s\S]*?action: 'render\.start'/, 'begin() writes render.start');
  for (const f of files.filter((x) => !['render-api.mjs', 'render-make.mjs'].includes(x.path))) {
    assert.doesNotMatch(f.text, /\.make(Database|Service|Target)\(/, `${f.path} makes something in Render`);
  }
  assert.match(file('render-routes.mjs'), /makeGate\(/, 'the routes ask the gate');
});

// S9: base.win's DNS. Cloudflare can be asked these three things and no
// more; the one change is a CNAME, DNS only, made in one place and called
// from one place; and only server.mjs has the client, inside makeApp.
test('Cloudflare can be asked exactly these, and only Add its address makes a record', () => {
  const dnsApi = file('dns-api.mjs');
  assert.deepEqual(DNS_CALLS, {
    records: ['GET', '/zones/{zone}/dns_records?name={name}&per_page=20'],
    page: ['GET', '/zones/{zone}/dns_records?per_page=100&page={page}'],
    addCname: ['POST', '/zones/{zone}/dns_records'],
  });
  assert.ok(Object.isFrozen(DNS_CALLS));
  for (const never of ['DELETE', 'PUT', 'PATCH', '/settings', '/purge_cache', '/workers', '/accounts', '/user', '/firewall', '/pagerules', '/ssl', '/dnssec', '/zones?',
    'rejectUnauthorized', "redirect: 'follow'", "redirect: 'manual'"]) {
    assert.ok(!dnsApi.includes(never), `dns-api.mjs holds ${never}`);
  }
  // The only quoted methods are the table's, and nothing names a method outside it.
  const methods = [...dnsApi.matchAll(/'(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)'/g)].map((m) => m[1]);
  assert.deepEqual(methods.filter((m) => m !== 'GET'), ['POST'], 'one write, the table’s');
  assert.doesNotMatch(dnsApi, /method:\s*'/, 'no method outside the table');
  assert.match(dnsApi, /redirect: 'error'/);
  assert.match(dnsApi, /AbortSignal\.timeout\(CALL_MS\)/);
  assert.match(dnsApi, /const CALL_MS = 15_000;/);
  assert.match(dnsApi, /const MAX_BYTES = 1024 \* 1024;/);
  // What it exports: the table, its root, the names it keeps (the sign-up
  // desk's own list is checked against them), its two name rules and the
  // client's makers.
  const exported = [...dnsApi.matchAll(/^export (?:const|function|class) (\w+)/gm)].map((m) => m[1]);
  assert.deepEqual(exported.sort(), ['DNS_CALLS', 'DNS_RESERVED', 'ROOT', 'labelOk', 'makeDns', 'sharedDns', 'targetOk']);
  // The record: built in one place, a CNAME, DNS only; asked for in one place, inside ensureCname.
  assert.equal([...dnsApi.matchAll(/type: 'CNAME'/g)].length, 1, 'one body');
  assert.match(dnsApi, /\{ type: 'CNAME', name: `\$\{label\}\.\$\{ROOT\}`, content: target, proxied: false, ttl: 1, comment: COMMENT \}/);
  assert.doesNotMatch(dnsApi, /proxied: true/);
  const calls = [...dnsApi.matchAll(/call\('addCname'/g)];
  assert.equal(calls.length, 1, 'addCname is asked for in one place');
  const ensure = dnsApi.slice(dnsApi.indexOf('const ensureCname = '), dnsApi.indexOf('\n  };\n', dnsApi.indexOf('const ensureCname = ')));
  assert.match(ensure, /call\('addCname'/, 'that place is ensureCname');
  assert.ok(ensure.indexOf('labelOk(label)') < ensure.indexOf("call('addCname'") && ensure.indexOf('targetOk(target)') < ensure.indexOf("call('addCname'"), 'the name and host are checked first');
  // Only server.mjs imports it, and uses it only inside makeApp.
  const importers = files.filter((f) => /from\s+'[^']*dns-api\.mjs'/.test(f.text)).map((f) => f.path).sort();
  assert.deepEqual(importers, ['server.mjs']);
  for (const f of files) assert.doesNotMatch(f.text, /(?:import)\s*\(\s*'[^']*dns-api/, `${f.path} loads dns-api.mjs later`);
  const server = file('server.mjs');
  const start = server.indexOf('export const makeApp');
  const end = server.indexOf('\n};\n', start);
  const outside = server.slice(0, start).replace(/^import .*$/gm, '') + server.slice(end);
  assert.doesNotMatch(outside, /sharedDns|makeDns|labelOk/, 'server.mjs uses it only inside makeApp');
  assert.match(server.slice(start, end), /ctx\.dns = \(\) => dns \?\? \(cfg\(\)\.dns \? sharedDns\(\) : null\);/);
  // Only render-routes.mjs makes a record (ops-signup-address will add its one pinned caller).
  const live = (text) => text.replace(/^\s*\/\/.*$/gm, '');
  for (const f of files.filter((x) => x.path !== 'dns-api.mjs')) {
    assert.equal([...live(f.text).matchAll(/\.ensureCname\(/g)].length, f.path === 'render-routes.mjs' ? 1 : 0, f.path);
    if (f.path !== 'server.mjs' && f.path !== 'render-routes.mjs') assert.doesNotMatch(live(f.text), /ctx\.dns\b/, `${f.path} reaches the Cloudflare client`);
  }
  // In the routes: only inside a change's run(), after its render.start line; Check Render’s answers only reads.
  const routes = file('render-routes.mjs');
  const runFn = routes.slice(routes.indexOf('const run = async'), routes.indexOf('\nexport const renderRoutes'));
  assert.match(runFn, /if \(what === 'domain'\) \{[\s\S]*?dns\.client\.ensureCname\(dns\.label, hostOf\(t\.url\)\)[\s\S]*?client\.domains\(/, 'the record first, then Render');
  const check = routes.split(/\n(?=\s*app\.(?:get|post)\()/).find((p) => p.includes("app.post('/render/check'"));
  assert.match(check, /dnsClient\.check\(\)/);
  assert.doesNotMatch(check, /ensureCname|lookup\(|labels\(/, 'Check Render’s answers only reads the zone');
  // The sign-ups and the poller never have it.
  for (const path of ['poller.mjs', 'sign.mjs', 'signed-post.mjs', 'signup-runner.mjs', 'signup-claim.mjs', 'signup-routes.mjs', 'render-api.mjs', 'safe-fetch.mjs']) {
    assert.doesNotMatch(file(path), /dns-api|ensureCname|sharedDns|makeDns/, path);
  }
});

// S7: nothing under apps/platform (but its tests) names a client.
test('no file of the control centre names a client', () => {
  for (const f of files) assert.doesNotMatch(f.text, /Surrey|Imagine/, f.path);
});

test('the tables keep ids, names of settings and states: never a value or a body', () => {
  const sql = file('db.sql');
  const jobs = /create table if not exists render_jobs \(([\s\S]*?)\n\);/.exec(sql)[1];
  const cols = jobs.split('\n').map((l) => /^\s*([a-z_]+)\s/.exec(l)?.[1]).filter(Boolean);
  assert.deepEqual(cols, ['id', 'campaign', 'env', 'what', 'target', 'detail', 'state', 'asked_in', 'asked_at', 'began_at', 'problem']);
  assert.match(sql, /alter table environments add column if not exists render_service text;/);
  assert.match(sql, /alter table environments add column if not exists render_db text;/);
  assert.match(sql, /create unique index if not exists render_jobs_one_running on render_jobs \(campaign\) where state = 'running';/);
  assert.doesNotMatch(sql, /create table if not exists render_(?!jobs)/, 'no table of Render’s answers');
});

// A Blueprint sync writes render.yaml's branch over one changed only in
// Render, so "Before the key" asks for the branch in render.yaml itself,
// in the page's own steps, the README and GOING-LIVE alike.
test('before the key: the control centre’s branch is production in render.yaml, not only in Render', () => {
  const read = (p) => readFileSync(new URL(p, new URL('../', import.meta.url)), 'utf8');
  const step = (text) => text.slice(text.indexOf('Before the key'), text.indexOf('Before the key') + 1500).replace(/<[^>]+>|[`*]/g, '').replace(/\s+/g, ' ');
  for (const [name, text] of [['pages/render.mjs', file('pages/render.mjs')], ['README.md', read('README.md')], ['GOING-LIVE.md', read('../../GOING-LIVE.md')]]) {
    const s = step(text);
    assert.match(s, /render\.yaml.{0,4}s base-platform block says branch: production/, name);
    assert.match(s, /A Blueprint sync writes render\.yaml.{0,4}s branch over a change made only in Render/, name);
  }
});

// base.win HQ's service (base-win-hq, hq.base.win) is base.win's own CRM:
// HQ connects to it alone, from the production branch; no client ever
// does; nothing is made under its names; and it is set up by hand, like a
// campaign added as already running.
test('base-win-hq links only to HQ', async () => {
  const { guard, REFUSALS, HQ_NAME, makeRefusal, domainFor } = await import('../render-guard.mjs');
  const OWNER = 'tea-000000000000000000aa';
  const REPO = 'https://github.com/example/base';
  const svcOf = (name, more = {}) => ({ id: `srv-${name}`, name, ownerId: OWNER, repo: REPO, type: 'web_service', url: `https://${name}.onrender.com`, branch: 'production', suspended: false, ...more });
  const ask = (campaign, svc, phase = 'link') => guard({ campaign, envRow: { server_url: svc.url, instance: 'inst-1', env: campaign.kind === 'sample' ? 'staging' : 'production' }, self: { ownerId: OWNER, repo: REPO }, svc, ownId: 'srv-base-platform', phase });
  const hq = { name: 'hq', kind: 'hq', values: {} };
  assert.equal(HQ_NAME, 'base-win-hq');
  assert.equal(ask(hq, svcOf(HQ_NAME)), null);
  assert.equal(ask(hq, svcOf(HQ_NAME, { branch: 'main' })), 'branch', 'from the production branch only');
  assert.equal(ask(hq, svcOf(HQ_NAME, { branch: 'production-hq' })), 'branch');
  assert.equal(ask(hq, svcOf(HQ_NAME, { branch: 'main' }), 'use'), 'changed');
  for (const other of ['base-win', 'base-win-riverton', 'base-win-staging', 'base-win-demo']) assert.notEqual(ask(hq, svcOf(other, { branch: other === 'base-win-staging' ? 'main' : 'production' })), null, other);
  assert.equal(ask(hq, svcOf('base-win-riverton')), 'not-hq');
  // A client, the sample: never HQ's service.
  assert.equal(ask({ name: 'riverton', kind: 'client' }, svcOf(HQ_NAME)), 'hq');
  assert.equal(ask({ name: 'riverton', kind: 'client' }, svcOf(HQ_NAME), 'use'), 'hq');
  assert.equal(ask({ name: 'sample', kind: 'sample' }, svcOf(HQ_NAME, { branch: 'main' })), 'not-staging');
  assert.equal(REFUSALS.hq, 'This is base.win HQ’s service. It can’t be a client’s.');
  assert.match(makeRefusal('hq'), /base-win-hq is kept for base\.win/);
  // What it should have set: the hand-set list, whatever its row holds.
  assert.deepEqual(neededFor(hq), ['NODE_ENV', 'BASE_ENV', 'BASE_PUBLIC_URL', 'BASE_BRAND', 'BASE_ORG_NAME', 'BASE_JURISDICTION', 'BASE_TZ', 'BASE_CITY', 'BASE_SLATES', 'BASE_PLATFORM_PUBKEY']);
  assert.deepEqual(neededFor({ ...hq, values: { city: 'X', province: 'BC', rules: 'bc-municipal', tz: 'America/Vancouver', races: ['council'], bounds: '1,2|3,4' } }), neededFor(hq));
  assert.deepEqual(writableFor(hq, { stage2: true }), ['BASE_PLATFORM_PUBKEY'], 'never a template: only base.win’s key');
  assert.equal(domainFor(hq), 'hq.base.win');
  assert.equal(domainFor({ name: 'sample', kind: 'sample' }), null);
});

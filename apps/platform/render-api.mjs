// The control centre's one way to Render's API, and the only file that
// names Render's host or reads the Render key (a structural test checks).
//
// It is a short, closed list of named calls (CALLS). There is no general
// "send a request" to import: a call that is not in the table cannot be
// made, and nothing that removes, stops or resizes anything is in the
// table. Every change takes a checked target (target() below), never an id.
//
// What comes back is cut down here before anyone else sees it: ids, names
// and states, each checked against the shape it should have. Render's own
// answer never leaves this file, a setting's value is dropped the moment
// it arrives, and nothing is ever printed.
//
// RENDER'S API IS WRITTEN HERE FROM MEMORY AND HAS NOT BEEN CHECKED AGAINST
// THE REAL THING. Every word of Render's that this file relies on is in
// CALLS and SHAPES and in the readers just below them, so a wrong guess is
// fixed in this file alone. "Check Render’s answers" on the Render page
// (check() here) says which answers are as expected.
//
// Stage 2 (making a new campaign's database and service) is off until that
// check has also seen, in Render's own answer about staging's service and
// database, every word the two creating calls send (checkMake() here); the
// routes keep that on the log and hand it to makeTarget(), which refuses
// without it. A new database's address passes from Render to Render inside
// makeService() and nowhere else.
//
// A ready server (pool.mjs) is made the same way, by the same two calls,
// through poolTarget(): the gate must also have seen this version's words
// for ready servers, and for a Small one, base-platform-db read with the
// plan a Small one's database is made on.
import http from 'node:http';
import https from 'node:https';
import { createHash } from 'node:crypto';
import { cfg, renderKey, RENDER_ID_RE } from './config.mjs';
import { normalizeOrigin, POOL_NAME_RE } from './campaigns.mjs';
import { READABLE, READ_NAMES, CANARY, guard, valueFor, domainFor, databaseNameFor, REFUSALS, settingsFor, makeNames, makeRefusal, madeHere, poolSettings } from './render-guard.mjs';
import { newNameOf, settingNames } from '../../shared/old-names.js';

const API_HOST = 'api.render.com';
const API_PATH = '/v1';
const MAX_BYTES = 512 * 1024;
const CALL_MS = 8000;
const CACHE_MS = 60_000;
const MAX_PAGES = 5;
const MAKE_MS = 20_000;

// ── The whole surface: every request this file can make ──
// {id} a Render id · {owner} the workspace's id · {key} a setting on READABLE
// · {host} a campaign's own address · {cursor} the next page of a list.
export const CALLS = Object.freeze({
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
  // Stage 2: a new campaign's database and service.
  makeDatabase: ['POST', '/postgres'],
  connectionInfo: ['GET', '/postgres/{id}/connection-info'],
  makeService: ['POST', '/services'],
});

// ── Every word of Render's this file relies on (all unverified) ──
// What a new campaign's service and database are made as (the same words
// as snippets.mjs renderSnippet and render.yaml's production block; a test
// keeps the three equal). ready: a database's status once it can be used;
// failed: the ones that mean Render couldn't make it.
const MAKE = Object.freeze({
  servicePlan: 'starter', databasePlan: 'basic-1gb', databasePlanApi: 'basic_1gb', region: 'oregon', postgres: '16',
  branch: 'production', runtime: 'docker', dockerfilePath: './Dockerfile', dockerContext: '.', healthCheckPath: '/api/health', autoDeploy: 'yes',
  ready: 'available', failed: Object.freeze(['unavailable', 'suspended', 'recovery_failed']),
});
export const SHAPES = Object.freeze({
  make: MAKE,
  // A Small ready server: the same, on the smallest database plan (the one
  // render.yaml gives base-platform-db). A Standard one is made as above.
  pool: Object.freeze({ ...MAKE, databasePlan: 'basic-256mb', databasePlanApi: 'basic_256mb' }),
  // The build command the control centre's own service should have.
  platformBuild: 'npm ci --omit=dev --ignore-scripts',
  platformBranch: 'production',
  // Answers.
  serviceTypes: ['web_service', 'static_site', 'private_service', 'background_worker', 'cron_job'],
  webService: 'web_service',
  autoDeploy: { yes: true, no: false },
  suspended: { suspended: true, not_suspended: false },
  deployStates: {
    live: 'live',
    created: 'deploying', queued: 'deploying', build_in_progress: 'deploying', update_in_progress: 'deploying', pre_deploy_in_progress: 'deploying',
    build_failed: 'failed', update_failed: 'failed', pre_deploy_failed: 'failed',
    canceled: 'other', deactivated: 'other',
  },
  domainVerified: { verified: true, unverified: false },
  databaseStates: ['creating', 'available', 'unavailable', 'config_restart', 'suspended', 'maintenance_scheduled', 'maintenance_in_progress', 'recovery_failed', 'recovery_in_progress', 'unknown', 'updating_instance'],
  servicePlans: ['free', 'starter', 'starter_plus', 'standard', 'standard_plus', 'pro', 'pro_plus', 'pro_max', 'pro_ultra'],
  databasePlans: ['free', 'basic_256mb', 'basic_1gb', 'basic_4gb', 'pro_4gb', 'pro_8gb', 'pro_16gb', 'pro_32gb', 'pro_64gb', 'basic-256mb', 'basic-1gb', 'basic-4gb', 'starter', 'standard', 'pro'],
  regions: ['oregon', 'ohio', 'virginia', 'frankfurt', 'singapore'],
  // "Anyone on the internet" in a database's allow-list.
  anywhere: ['0.0.0.0/0', '::/0'],
  clearCache: 'do_not_clear',
  // Lists come wrapped: [{ cursor, <thing> }].
  wrap: { services: 'service', databases: 'postgres', deploys: 'deploy', domains: 'customDomain', workspaces: 'owner', blueprints: 'blueprint' },
});

// ── Typed strings: anything that isn't the shape it should be is null ──
const str = (v, max = 200) => (typeof v === 'string' && v.length <= max ? v : null);
const T = {
  id: (v) => (str(v) && RENDER_ID_RE.test(v) ? v : null),
  name: (v) => (str(v) && /^[a-z0-9][a-z0-9.-]{0,80}$/.test(v) ? v : null),
  commit: (v) => (str(v) && /^[0-9a-f]{7,40}$/.test(v) ? v.slice(0, 7) : null),
  oneOf: (list) => (v) => (typeof v === 'string' && list.includes(v) ? v : null),
  mapped: (map) => (v) => (typeof v === 'string' && Object.hasOwn(map, v) ? map[v] : null),
  time: (v) => { const t = str(v, 40) ? Date.parse(v) : NaN; return Number.isFinite(t) ? new Date(t).toISOString() : null; },
  origin: (v) => (str(v, 300) ? normalizeOrigin(/^https?:\/\//.test(v) ? v : `https://${v}`) : null),
  repo: (v) => (str(v, 300) && /^https:\/\/(github|gitlab)\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(v.replace(/\.git$/, '')) ? v.replace(/\.git$/, '') : null),
  branch: (v) => (str(v, 120) && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/.test(v) ? v : null),
  // A workspace's name as shown: letters, numbers and plain marks; never an email.
  label: (v) => (str(v, 60) && /^[\p{L}\p{N}][\p{L}\p{N} .,'’&()_-]{0,59}$/u.test(v) ? v : null),
  version: (v) => (str(String(v ?? ''), 4) && /^\d{1,3}$/.test(String(v)) ? String(v) : null),
  cidr: (v) => (str(v, 60) && /^[0-9a-fA-F:.]{2,45}\/\d{1,3}$/.test(v) ? v : null),
};
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

// A reader notes which fields it needed and didn't get (by our own names
// for them, never Render's words).
const reading = () => {
  const need = [];
  const missing = [];
  return {
    must: (field, v) => { if (v == null) need.push(field); return v ?? null; },
    may: (field, v) => { if (v == null) missing.push(field); return v ?? null; },
    done: (value) => (need.length ? { value: null, need, missing } : { value, need, missing }),
  };
};

const serviceOf = (raw) => {
  const s = obj(raw);
  const d = obj(s.serviceDetails);
  const r = reading();
  return r.done({
    id: r.must('id', T.id(s.id)),
    name: r.must('name', T.name(s.name)),
    type: r.must('type', T.oneOf(SHAPES.serviceTypes)(s.type)),
    ownerId: r.must('ownerId', T.id(s.ownerId)),
    repo: r.may('repo', T.repo(s.repo)),
    branch: r.may('branch', T.branch(s.branch)),
    auto: r.may('autoDeploy', T.mapped(SHAPES.autoDeploy)(s.autoDeploy)),
    suspended: r.may('suspended', T.mapped(SHAPES.suspended)(s.suspended)),
    url: r.may('serviceDetails.url', T.origin(d.url)),
    plan: r.may('serviceDetails.plan', T.oneOf(SHAPES.servicePlans)(d.plan)),
    region: r.may('serviceDetails.region', T.oneOf(SHAPES.regions)(d.region)),
    createdAt: r.may('createdAt', T.time(s.createdAt)),
  });
};
// The control centre's own service: where it is, and how it is built.
const selfOf = (raw) => {
  const s = obj(raw);
  const d = obj(s.serviceDetails);
  const r = reading();
  const build = str(obj(d.envSpecificDetails).buildCommand, 500) ?? str(d.buildCommand, 500);
  return r.done({
    id: r.must('id', T.id(s.id)),
    ownerId: r.must('ownerId', T.id(s.ownerId)),
    repo: r.must('repo', T.repo(s.repo)),
    branch: r.may('branch', T.branch(s.branch)),
    // Only whether it is the build command it should be; the command itself is not kept.
    build: r.may('build command', build == null ? null : (build.trim() === SHAPES.platformBuild ? 'ignore-scripts' : 'other')),
  });
};
const databaseOf = (raw) => {
  const p = obj(raw);
  const r = reading();
  const list = Array.isArray(p.ipAllowList) ? p.ipAllowList : null;
  const blocks = list ? list.map((e) => T.cidr(obj(e).cidrBlock)) : null;
  const allow = blocks && blocks.every((b) => b != null) ? blocks : null;
  return r.done({
    id: r.must('id', T.id(p.id)),
    name: r.must('name', T.name(p.name)),
    ownerId: r.must('owner.id', T.id(obj(p.owner).id)),
    plan: r.may('plan', T.oneOf(SHAPES.databasePlans)(p.plan)),
    version: r.may('version', T.version(p.version)),
    region: r.may('region', T.oneOf(SHAPES.regions)(p.region)),
    status: r.may('status', T.oneOf(SHAPES.databaseStates)(p.status)),
    createdAt: r.may('createdAt', T.time(p.createdAt)),
    // Who may connect: whether "anyone" is on the list, and how many others. The addresses are not kept.
    open: r.may('ipAllowList', allow ? allow.some((b) => SHAPES.anywhere.includes(b)) : null),
    others: allow ? allow.filter((b) => !SHAPES.anywhere.includes(b)).length : null,
  });
};
const deployOf = (raw) => {
  const d = obj(raw);
  const r = reading();
  return r.done({
    state: r.must('status', typeof d.status === 'string' ? (SHAPES.deployStates[d.status] || 'other') : null),
    commit: r.may('commit.id', T.commit(obj(d.commit).id)),
    at: r.may('createdAt', T.time(d.finishedAt) || T.time(d.createdAt)),
    started: T.time(d.createdAt),
  });
};
const domainOf = (raw) => {
  const d = obj(raw);
  const r = reading();
  return r.done({
    name: r.must('name', T.name(str(d.name)?.toLowerCase())),
    verified: r.must('verificationStatus', T.mapped(SHAPES.domainVerified)(d.verificationStatus)),
  });
};
const blueprintOf = (raw) => {
  const b = obj(raw);
  const r = reading();
  return r.done({
    label: r.may('name', T.label(b.name)),
    branch: r.may('branch', T.branch(b.branch)),
    autoSync: r.may('autoSync', typeof b.autoSync === 'boolean' ? b.autoSync : null),
  });
};

// ── Stage 2: what Check Render’s answers compares before anything is made ──
// Render's own answer about staging's service and database (made from
// render.yaml with the same words) must use each word the creating calls
// send. → the names of the fields that don't match ([] when all do).
const differs = (list) => list.filter(([, got, want]) => (typeof want === 'function' ? !want(got) : got !== want)).map(([field]) => field);
const madeLikeService = (raw, self) => {
  const s = obj(raw);
  const d = obj(s.serviceDetails);
  const e = obj(d.envSpecificDetails);
  const m = SHAPES.make;
  return differs([
    ['type', s.type, SHAPES.webService], ['repo', T.repo(s.repo), self?.repo || ''], ['autoDeploy', s.autoDeploy, m.autoDeploy], ['createdAt', T.time(s.createdAt), (v) => v != null],
    ['serviceDetails.url', T.origin(d.url), (v) => v != null], ['serviceDetails.runtime', d.runtime, m.runtime], ['serviceDetails.plan', d.plan, m.servicePlan],
    ['serviceDetails.region', d.region, m.region], ['serviceDetails.healthCheckPath', d.healthCheckPath, m.healthCheckPath],
    ['serviceDetails.envSpecificDetails.dockerfilePath', e.dockerfilePath, m.dockerfilePath], ['serviceDetails.envSpecificDetails.dockerContext', e.dockerContext, m.dockerContext],
  ]);
};
const madeLikeDatabase = (raw, self) => {
  const p = obj(raw);
  const m = SHAPES.make;
  return differs([
    ['name', T.name(p.name), (v) => v != null], ['owner.id', obj(p.owner).id, self?.ownerId || ''], ['plan', p.plan, m.databasePlanApi], ['version', T.version(p.version), m.postgres],
    ['region', p.region, m.region], ['status', p.status, m.ready], ['createdAt', T.time(p.createdAt), (v) => v != null], ['ipAllowList', p.ipAllowList, Array.isArray],
  ]);
};
// Which version of the words above and of the creating calls a check saw:
// a release that changes any of them needs Check Render’s answers again.
const MAKE_SHAPES = createHash('sha256')
  .update(JSON.stringify([SHAPES.make, CALLS.makeDatabase, CALLS.connectionInfo, CALLS.makeService, madeLikeService.toString(), madeLikeDatabase.toString()]))
  .digest('hex').slice(0, 16);
// A Small ready server's database is made on base-platform-db's plan:
// Render's own answer about base-platform-db, in the list of databases,
// must use the word the creating call sends for it. got: databases().
const OWN_DB = 'base-platform-db';
const madeLikeSmall = (got) => {
  const own = got.list.filter((d) => d.name === OWN_DB);
  if (own.length !== 1 || got.skipped.some((x) => x.name === OWN_DB || !x.named)) return ['name'];
  return own[0].plan === SHAPES.pool.databasePlanApi ? [] : ['plan'];
};
// The same for ready servers: a release that changes their words, or the
// ones above, needs Check Render’s answers again before one is made.
const POOL_SHAPES = createHash('sha256')
  .update(JSON.stringify([MAKE_SHAPES, SHAPES.pool, CALLS.databases, madeLikeSmall.toString()]))
  .digest('hex').slice(0, 16);

// ── Problems, by name ──
const problemOf = (status) => {
  if (status === 401 || status === 403) return 'refused-key';
  if (status === 404) return 'not-found';
  if (status === 409) return 'conflict';
  if (status === 400 || status === 422) return 'invalid';
  if (status === 402) return 'payment';
  if (status === 429) return 'busy';
  return 'error';
};
const fail = (problem, { status = null, unsure = false, field = null } = {}) => ({ ok: false, status, problem, unsure, ...(field ? { field } : {}) });
const named = (name) => { const e = new Error(name); e.name = name; return e; };

// ── The transport: the only place a request is made ──
// → { status, json, retryAfter }; throws an Error whose name says why.
const transport = (key, base) => (method, path, body, { timeoutMs = CALL_MS } = {}) => new Promise((resolve, reject) => {
  // base is '' for Render itself; a test's stand-in is http://127.0.0.1:<port>/v1 (config.mjs allows no other).
  const local = base ? new URL(base) : null;
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
  const req = (local ? http : https).request({
    method,
    host: local ? local.hostname : API_HOST,
    port: local ? local.port : 443,
    path: `${local ? local.pathname.replace(/\/+$/, '') : API_PATH}${path}`,
    agent: false,
    timeout: timeoutMs,
    headers: {
      Authorization: `Bearer ${key}`,
      accept: 'application/json',
      'user-agent': 'base.win-control-centre',
      ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}),
    },
  }, (res) => {
    const chunks = [];
    let size = 0;
    let over = false;
    res.on('data', (d) => {
      size += d.length;
      if (size > MAX_BYTES) { over = true; res.destroy(); return reject(named('too-big')); }
      return chunks.push(d);
    });
    res.on('end', () => {
      if (over) return;
      const text = Buffer.concat(chunks).toString('utf8');
      let json = null;
      let unreadable = false;
      if (text.trim()) { try { json = JSON.parse(text); } catch { unreadable = true; } }
      const wait = Number(res.headers['retry-after']);
      resolve({ status: res.statusCode, json, unreadable, retryAfter: Number.isFinite(wait) ? wait : null });
    });
    res.on('error', () => (over ? null : reject(named('dropped'))));
  });
  // The whole answer within the time, not only each pause in it.
  const timer = setTimeout(() => req.destroy(named('timeout')), timeoutMs);
  timer.unref?.();
  req.on('close', () => clearTimeout(timer));
  req.on('timeout', () => req.destroy(named('timeout')));
  req.on('error', (e) => reject(named(e.name === 'timeout' || e.name === 'too-big' ? e.name : 'dropped')));
  req.end(payload || undefined);
});

const HOST_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
const CURSOR_RE = /^[A-Za-z0-9_=-]{1,200}$/;
const PARAM_OK = {
  id: (v) => RENDER_ID_RE.test(v),
  owner: (v) => RENDER_ID_RE.test(v),
  key: (v) => READ_NAMES.includes(v),
  host: (v) => HOST_RE.test(v) && v.length <= 200,
};

// → the client, or null with no key. `send` is how a test stands in for the
// transport; everything above it (the table, the id checks, the readers)
// is the same either way.
export const makeRender = ({ key = renderKey(), base = cfg().renderApi, send, timeoutMs = CALL_MS, cacheMs = CACHE_MS } = {}) => {
  if (!key) return null;
  const wire = send || transport(key, base);

  // One call from the table → { status, json } or { failed }.
  const call = async (name, params = {}, body) => {
    if (!Object.hasOwn(CALLS, name)) return { failed: fail('error') };
    const [method, template] = CALLS[name];
    const write = method !== 'GET';
    let bad = false;
    const path = template.replace(/\{(\w+)\}/g, (_, p) => {
      const v = params[p];
      if (p === 'cursor') {
        if (v == null) return '';
        if (typeof v !== 'string' || !CURSOR_RE.test(v)) { bad = true; return ''; }
        return `&cursor=${encodeURIComponent(v)}`;
      }
      if (typeof v !== 'string' || !PARAM_OK[p]?.(v)) { bad = true; return ''; }
      return encodeURIComponent(v);
    });
    // An id that isn't an id never reaches the wire.
    if (bad) return { failed: fail('error') };
    // The two creating calls get longer: Render may take a while to answer them.
    const creating = name === 'makeDatabase' || name === 'makeService';
    const ms = creating ? Math.max(timeoutMs, Math.min(MAKE_MS, timeoutMs * 3)) : timeoutMs;
    const once = async () => {
      let timer;
      try {
        return await Promise.race([
          wire(method, path, body, { timeoutMs: ms }),
          new Promise((_, no) => { timer = setTimeout(() => no(named('timeout')), ms + 250); timer.unref?.(); }),
        ]);
      } catch (e) {
        return { thrown: e?.name === 'timeout' ? 'timeout' : e?.name === 'too-big' ? 'unexpected-answer' : 'error' };
      } finally { clearTimeout(timer); }
    };
    let res = await once();
    if (res.status === 429) {
      // Asked to slow down: one more try, after the wait Render names (5 s at most).
      const wait = Math.min(Math.max(Number(res.retryAfter ?? 1) || 0, 0), 5) * 1000;
      await new Promise((r) => { setTimeout(r, wait); });
      res = await once();
    }
    // No answer: a change may or may not have happened. An answer too big
    // to read, or a yes that isn't JSON, to a creating call: it may well
    // have been made, so the next look finds it.
    if (res.thrown) return { failed: fail(res.thrown, { unsure: write && (res.thrown !== 'unexpected-answer' || creating) }) };
    const status = Number(res.status);
    if (!(status >= 200 && status < 300)) return { failed: fail(problemOf(status), { status, unsure: write && status >= 500 }) };
    if (res.unreadable) return { failed: fail('unexpected-answer', { status, unsure: creating }) };
    return { status, json: res.json };
  };

  // ── What was read, kept a minute (the cut-down shapes only) ──
  const cache = new Map();
  const cached = async (k, fresh, read) => {
    const hit = cache.get(k);
    if (!fresh && hit && Date.now() - hit.at < cacheMs) return hit.value;
    const value = await read();
    if (value.ok && cacheMs > 0) cache.set(k, { at: Date.now(), value });
    return value;
  };
  const forget = () => cache.clear();

  const one = (reader) => (res) => {
    if (res.failed) return res.failed;
    const { value, need, missing } = reader(res.json);
    if (!value) return fail('unexpected-answer', { status: res.status, field: need[0] });
    return { ok: true, ...value, missing };
  };
  // A wrapped list → its items, read one by one. An item that can't be read
  // is left out and counted: skipped keeps its id and name when each reads
  // as one (named: its name is at least a string), and what it lacked.
  const items = (res, wrap, reader) => {
    if (res.failed) return res.failed;
    if (!Array.isArray(res.json)) return fail('unexpected-answer', { status: res.status, field: 'a list' });
    const list = [];
    const need = new Set();
    const skipped = [];
    let last = null;
    for (const row of res.json) {
      const inner = obj(row)[wrap];
      if (inner === undefined) { need.add(wrap); skipped.push({ id: null, name: null, named: false, need: [wrap] }); continue; }
      const { value, need: n } = reader(inner);
      if (value) list.push(value);
      else {
        for (const f of n) need.add(f);
        skipped.push({ id: T.id(obj(inner).id), name: T.name(obj(inner).name), named: typeof obj(inner).name === 'string', need: n });
      }
      last = typeof obj(row).cursor === 'string' ? obj(row).cursor : null;
    }
    return { ok: true, list, cursor: last, count: res.json.length, missing: [...need], skipped };
  };

  // ── Reads ──
  const self = ({ fresh = false } = {}) => cached('self', fresh, async () => {
    const own = cfg().ownService;
    if (!own) return fail('no-own-id');
    const res = await call('self', { id: own });
    // The key can't see this very service: it belongs to some other workspace.
    if (res.failed?.problem === 'not-found') return fail('other-workspace', { status: 404 });
    return one(selfOf)(res);
  });
  // Every page of a list (five at most), ours only.
  const all = async (name, wrap, reader, fresh) => cached(name, fresh, async () => {
    const me = await self();
    if (!me.ok) return me;
    const list = [];
    const missing = new Set();
    const skipped = [];
    let cursor = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const got = items(await call(name, { owner: me.ownerId, cursor }), wrap, reader);
      if (!got.ok) return got;
      for (const x of got.list) if (x.ownerId === me.ownerId) list.push(x);
      for (const f of got.missing) missing.add(f);
      skipped.push(...got.skipped);
      if (got.count < 100 || !got.cursor || !CURSOR_RE.test(got.cursor)) break;
      cursor = got.cursor;
    }
    return { ok: true, list, missing: [...missing], skipped };
  });
  const workspaces = ({ fresh = false } = {}) => cached('workspaces', fresh, async () => {
    const me = await self();
    if (!me.ok) return me;
    const got = items(await call('workspaces'), SHAPES.wrap.workspaces, (raw) => {
      const r = reading();
      // The email Render sends with each is never read.
      return r.done({ id: r.must('id', T.id(obj(raw).id)), label: r.may('name', T.label(obj(raw).name)) });
    });
    if (!got.ok) return got;
    const mine = got.list.find((o) => o.id === me.ownerId);
    return { ok: true, count: got.list.length, label: mine?.label || null, missing: got.missing };
  });
  const services = ({ fresh = false } = {}) => all('services', SHAPES.wrap.services, serviceOf, fresh);
  const databases = ({ fresh = false } = {}) => all('databases', SHAPES.wrap.databases, databaseOf, fresh);
  const service = (id, { fresh = false } = {}) => cached(`service ${id}`, fresh, async () => one(serviceOf)(await call('service', { id })));
  const database = (id, { fresh = false } = {}) => cached(`database ${id}`, fresh, async () => one(databaseOf)(await call('database', { id })));
  const lastDeploy = (id, { fresh = false } = {}) => cached(`deploy ${id}`, fresh, async () => {
    const got = items(await call('lastDeploy', { id }), SHAPES.wrap.deploys, deployOf);
    if (!got.ok) return got;
    if (got.missing.length && !got.list.length) return fail('unexpected-answer', { field: got.missing[0] });
    // The commit's message comes with it and is never read.
    return got.list[0] ? { ok: true, ...got.list[0], missing: [] } : { ok: true, state: 'none', commit: null, at: null, started: null, missing: [] };
  });
  const domains = (id, { fresh = false } = {}) => cached(`domains ${id}`, fresh, async () => {
    const got = items(await call('domains', { id }), SHAPES.wrap.domains, domainOf);
    if (!got.ok) return got;
    if (got.missing.length) return fail('unexpected-answer', { field: got.missing[0] });
    return { ok: true, list: got.list, missing: [] };
  });
  // Is this setting set? Asked by its name today and by its older name
  // (shared/old-names.js): set when either is, and `older` when the older
  // one is (it still works on that service; the pages say the new name to
  // use). Each answer carries its value; it is dropped here and only "set"
  // or "not set" goes on. Either one unread: not known.
  const isSet = (id, key, { fresh = false } = {}) => {
    const now = newNameOf(String(key ?? ''));
    return cached(`set ${id} ${now}`, fresh, async () => {
      if (!READABLE.includes(now)) return fail('not-allowed');
      let set = false;
      let older = false;
      for (const name of settingNames(now)) {
        const res = await call('isSet', { id, key: name });
        if (res.failed?.problem === 'not-found') continue;
        if (res.failed) return res.failed;
        if (obj(res.json).key !== name) return fail('unexpected-answer', { status: res.status, field: 'key' });
        set = true;
        if (name !== now) older = true;
      }
      return older ? { ok: true, set, older } : { ok: true, set };
    });
  };
  const blueprints = ({ fresh = false } = {}) => cached('blueprints', fresh, async () => {
    const got = items(await call('blueprints'), SHAPES.wrap.blueprints, blueprintOf);
    return got.ok ? { ok: true, list: got.list, missing: got.missing } : got;
  });

  // ── Targets: the only thing a change may be made to ──
  // A target is made here, after the guard, and kept in a private set: a
  // change handed anything else (an id, a look-alike object) is refused.
  const targets = new WeakSet();
  const about = new WeakMap();
  const refused = (code) => ({ ok: false, refusal: REFUSALS[code] || REFUSALS.unread, code });
  const fits = (t, kind) => targets.has(t) && t.kind === kind;

  // The service saved for this campaign, read again now and checked.
  // health: the newest check of the campaign's saved Render address.
  // stage2: the gate is open (a campaign made here may have its missing
  // settings added); made: the service was made by this campaign's own make
  // job and hasn't answered yet, so there is no pin to check.
  const target = async (campaign, envRow, health, { database: wantDb = false, stage2 = false, made = false } = {}) => {
    if (!envRow?.render_service || !T.id(envRow.render_service)) return refused('changed');
    const me = await self({ fresh: true });
    if (!me.ok) return me;
    const svc = await service(envRow.render_service, { fresh: true });
    if (!svc.ok) return svc.problem === 'not-found' ? refused('changed') : svc;
    let db;
    if (wantDb) {
      if (!envRow.render_db || !T.id(envRow.render_db)) return refused('database');
      db = await database(envRow.render_db, { fresh: true });
      if (!db.ok) return db.problem === 'not-found' ? refused('database') : db;
    }
    const no = guard({ campaign, envRow, health, self: me, svc, db, ownId: cfg().ownService, phase: 'use', made });
    if (no) return refused(no);
    const t = Object.freeze({
      kind: wantDb ? 'database' : 'service', id: wantDb ? db.id : svc.id, service: svc.id,
      name: wantDb ? db.name : svc.name, label: svc.name, url: svc.url, branch: svc.branch, campaign: campaign.name,
    });
    targets.add(t);
    about.set(t, { campaign, stage2 });
    return { ok: true, target: t, svc, db: db || null };
  };

  // Connect: the one web service at the campaign's saved address, checked
  // the same way, and the database named after it. Nothing is changed.
  const candidate = async (campaign, envRow, health) => {
    const me = await self({ fresh: true });
    if (!me.ok) return me;
    const list = await services({ fresh: true });
    if (!list.ok) return list;
    const at = list.list.filter((s) => s.type === SHAPES.webService && s.url && s.url === envRow?.server_url);
    if (!at.length) return refused('address');
    if (at.length > 1) return refused('two');
    const svc = at[0];
    const no = guard({ campaign, envRow, health, self: me, svc, ownId: cfg().ownService, phase: 'link' });
    if (no) return refused(no);
    const dbs = await databases({ fresh: true });
    if (!dbs.ok) return dbs;
    const mine = dbs.list.filter((d) => d.name === databaseNameFor(svc.name));
    return { ok: true, service: svc, database: mine.length === 1 ? mine[0] : null };
  };

  // ── Changes: each takes a target ──
  const done = (res) => (res.failed ? res.failed : { ok: true });
  const NOT_ALLOWED = fail('not-allowed');
  const deploy = async (t) => {
    if (!fits(t, 'service')) return NOT_ALLOWED;
    return done(await call('deploy', { id: t.id }, { clearCache: SHAPES.clearCache }));
  };
  const restart = async (t) => {
    if (!fits(t, 'service')) return NOT_ALLOWED;
    return done(await call('restart', { id: t.id }));
  };
  // Set one setting. The caller names it; its value is worked out by
  // render-guard.mjs from base.win's own key. No caller can hand a value in.
  const setOne = async (t, key) => {
    if (!fits(t, 'service')) return NOT_ALLOWED;
    // Only ever a name today: never an older name, whatever is on the service.
    if (typeof key !== 'string' || newNameOf(key) !== key) return NOT_ALLOWED;
    const value = valueFor(about.get(t).campaign, key, { stage2: about.get(t).stage2 });
    if (value == null) return NOT_ALLOWED;
    return done(await call('setOne', { id: t.id, key }, { value }));
  };
  // Add the campaign's own address at base.win. The address is built from
  // the campaign's short name, never typed.
  const addDomain = async (t) => {
    const host = fits(t, 'service') ? domainFor(about.get(t).campaign) : null;
    if (!host) return NOT_ALLOWED;
    return done(await call('addDomain', { id: t.id }, { name: host }));
  };
  const checkDomain = async (t) => {
    const host = fits(t, 'service') ? domainFor(about.get(t).campaign) : null;
    if (!host) return NOT_ALLOWED;
    return done(await call('checkDomain', { id: t.id, host }));
  };
  // Close a database to the internet: read who may connect, send the same
  // list back without the "anyone" entries. It can only make the list
  // shorter: every entry sent is one that was just read.
  const closeDatabase = async (t) => {
    if (!fits(t, 'database')) return NOT_ALLOWED;
    const read = await call('database', { id: t.id });
    if (read.failed) return read.failed;
    const held = obj(read.json).ipAllowList;
    if (!Array.isArray(held)) return fail('unexpected-answer', { field: 'ipAllowList' });
    const entries = [];
    for (const e of held) {
      const block = T.cidr(obj(e).cidrBlock);
      if (!block) return fail('unexpected-answer', { field: 'ipAllowList' });
      const words = obj(e).description;
      entries.push(typeof words === 'string' ? { cidrBlock: block, description: words } : { cidrBlock: block });
    }
    const keep = entries.filter((e) => !SHAPES.anywhere.includes(e.cidrBlock));
    if (keep.length === entries.length) return { ok: true, already: true };
    const was = new Set(entries.map((e) => JSON.stringify(e)));
    if (keep.length >= entries.length || keep.some((e) => !was.has(JSON.stringify(e)))) return NOT_ALLOWED;
    return done(await call('closeDatabase', { id: t.id }, { ipAllowList: keep }));
  };

  // ── Stage 2: making a new campaign's database and service ──
  // A make target: this campaign, its two names, our workspace and
  // repository, read now. gate: what the newest Check Render’s answers on
  // the log saw ({ shapes, owner }); without a match nothing is made.
  const makeTarget = async (campaign, envRow, gate) => {
    if (!gate || gate.shapes !== MAKE_SHAPES) return refused('unread');
    if (!madeHere(campaign) || campaign.archived_at || makeRefusal(campaign.name) || !settingsFor(campaign)) return refused('not-client');
    const me = await self({ fresh: true });
    if (!me.ok) return me;
    if (me.ownerId !== gate.owner) return fail('other-workspace');
    const n = makeNames(campaign.name);
    const t = Object.freeze({ kind: 'make', campaign: campaign.name, serviceName: n.service, dbName: n.database, ownerId: me.ownerId, repo: me.repo });
    targets.add(t);
    about.set(t, { campaign, envRow });
    return { ok: true, target: t };
  };
  // A ready server's make target: the same, for a row of kind pool named
  // pool-xxxxxx, with its size (small or standard). The gate must also have
  // seen this version's words for ready servers, and for a Small one
  // base-platform-db read with the plan its database is made on.
  const poolTarget = async (campaign, envRow, gate) => {
    if (!gate || gate.shapes !== MAKE_SHAPES || gate.pool !== POOL_SHAPES) return refused('unread');
    const size = campaign?.pool_plan;
    if (campaign?.kind !== 'pool' || !POOL_NAME_RE.test(campaign.name) || campaign.archived_at || makeRefusal(campaign.name) || !poolSettings(campaign)
      || !['small', 'standard'].includes(size)) return refused('not-client');
    if (size === 'small' && gate.small !== true) return refused('unread');
    const me = await self({ fresh: true });
    if (!me.ok) return me;
    if (me.ownerId !== gate.owner) return fail('other-workspace');
    const n = makeNames(campaign.name);
    const t = Object.freeze({ kind: 'make', campaign: campaign.name, serviceName: n.service, dbName: n.database, ownerId: me.ownerId, repo: me.repo, size });
    targets.add(t);
    about.set(t, { campaign, envRow });
    return { ok: true, target: t };
  };
  // What a make target is made as: a Small ready server's words, or a campaign's.
  const shapeOf = (t) => (t.size === 'small' ? SHAPES.pool : SHAPES.make);
  // Every page of a list read again now, the names asked for only. An entry
  // that couldn't be read and may be under the name: nothing can be said.
  const byName = async (kind, name) => {
    const got = kind === 'service' ? await services({ fresh: true }) : await databases({ fresh: true });
    if (!got.ok) return got;
    if (got.skipped.some((x) => x.name === name || !x.named)) return fail('unexpected-answer', { field: 'name' });
    return { ok: true, list: got.list.filter((x) => x.name === name) };
  };
  // The database: closed to the internet, made with the words above. → { ok, id }
  const makeDatabase = async (t) => {
    if (!fits(t, 'make')) return NOT_ALLOWED;
    const m = shapeOf(t);
    const res = await call('makeDatabase', {}, { name: t.dbName, ownerId: t.ownerId, plan: m.databasePlanApi, region: m.region, version: m.postgres, ipAllowList: [] });
    if (res.failed) return res.failed;
    const id = T.id(obj(res.json).id);
    // Made, but its id can't be read: the next look finds it by name.
    return id && T.name(obj(res.json).name) === t.dbName ? { ok: true, id } : fail('unexpected-answer', { status: res.status, unsure: true, field: 'id' });
  };
  // The service, with every setting in the creating call (so it never
  // starts once on the code's defaults) and the new database's address.
  // proof: { database, since } from this campaign's make job: the database
  // it made (or found after a make with no answer) and when that began.
  // Refused, before the database's details are read, unless that database
  // is the one named for this campaign, in our workspace, made since then,
  // and no service has the name yet.
  const makeService = async (t, proof) => {
    if (!fits(t, 'make') || !proof || !T.id(proof.database)) return NOT_ALLOWED;
    const since = Date.parse(proof.since);
    const d = await database(proof.database, { fresh: true });
    if (!d.ok) return d;
    if (d.name !== t.dbName || d.ownerId !== t.ownerId || !Number.isFinite(since) || !d.createdAt || Date.parse(d.createdAt) < since - 120_000) return NOT_ALLOWED;
    const there = await byName('service', t.serviceName);
    if (!there.ok) return there;
    if (there.list.length) return NOT_ALLOWED;
    const camp = about.get(t).campaign;
    const settings = camp.kind === 'pool' ? poolSettings(camp) : settingsFor(camp);
    if (!settings) return NOT_ALLOWED;
    const info = await call('connectionInfo', { id: d.id });
    // Its address passes straight into the creating call; only a status leaves here.
    if (info.failed) return fail(info.failed.problem === 'not-found' ? 'not-found' : 'wire', { status: info.failed.status });
    const address = str(obj(info.json).internalConnectionString, 1000);
    if (!address || !/^postgres(ql)?:\/\//.test(address)) return fail('wire', { status: info.status });
    const m = shapeOf(t);
    const res = await call('makeService', {}, {
      type: SHAPES.webService, name: t.serviceName, ownerId: t.ownerId, repo: t.repo, branch: m.branch, autoDeploy: m.autoDeploy,
      envVars: [...settings, { key: 'DATABASE_URL', value: address }],
      serviceDetails: { runtime: m.runtime, plan: m.servicePlan, region: m.region, healthCheckPath: m.healthCheckPath, envSpecificDetails: { dockerfilePath: m.dockerfilePath, dockerContext: m.dockerContext } },
    });
    if (res.failed) return res.failed;
    const made = serviceOf(obj(res.json).service).value;
    return made && made.id && made.name === t.serviceName ? { ok: true, id: made.id, url: made.url } : fail('unexpected-answer', { status: res.status, unsure: true, field: 'service' });
  };

  // What Check Render’s answers compares for making, against staging's own
  // service and database (made-up data only). Reads only: rows 4 and 9.
  // Then, for a Small ready server, base-platform-db in the list of databases.
  // → { ready, lines: [{ call, ok, problem, status, fields }], shapes, owner, pool, small }
  const checkMake = async ({ service: sid = null, database: did = null } = {}) => {
    const me = await self({ fresh: true });
    const lines = [];
    const compare = async (callName, id, reader) => {
      if (!id || !T.id(id)) return null;
      const res = await call(callName, { id });
      if (res.failed) return { call: `make-${callName}`, ok: false, problem: res.failed.problem, status: res.failed.status, fields: [] };
      const fields = reader(res.json, me.ok ? me : null);
      return { call: `make-${callName}`, ok: !fields.length, problem: null, status: null, fields };
    };
    for (const l of [await compare('service', sid, madeLikeService), await compare('database', did, madeLikeDatabase)]) if (l) lines.push(l);
    const ready = Boolean(me.ok && lines.length === 2 && lines.every((l) => l.ok));
    let small = null;
    if (me.ok) {
      const got = await databases({ fresh: true });
      const fields = got.ok ? madeLikeSmall(got) : [];
      small = got.ok ? { call: 'make-small', ok: !fields.length, problem: null, status: null, fields } : { call: 'make-small', ok: false, problem: got.problem, status: got.status ?? null, fields: [] };
    }
    return { ready, lines: small ? [...lines, small] : lines, shapes: MAKE_SHAPES, owner: me.ok ? me.ownerId : null, pool: POOL_SHAPES, small: Boolean(ready && small?.ok) };
  };

  // ── Check Render’s answers: every read, and whether it came back as expected ──
  // ids: the sample's saved service and database (staging holds only made-up
  // data), or neither before the sample is connected.
  const check = async ({ service: sid = null, database: did = null } = {}) => {
    forget();
    const line = (name, r, extra = []) => ({
      call: name,
      ok: Boolean(r.ok) && !(r.missing || []).length && !extra.length,
      problem: r.ok ? null : r.problem,
      status: r.ok ? null : r.status,
      fields: r.ok ? [...(r.missing || []), ...extra] : (r.field ? [r.field] : []),
    });
    // A list: as expected when every entry the pages rely on was read. An
    // entry that couldn't be read is left out and counted; it fails the line
    // only when it may be one of those (its id can't be read, or it is the
    // control centre's own service, the sample's, or base-platform-db).
    const listLine = (name, r, { ids = [], names = [] } = {}) => {
      if (!r.ok) return line(name, r);
      const needed = r.skipped.filter((x) => !x.id || ids.includes(x.id) || names.includes(x.name));
      return {
        call: name, ok: !needed.length, problem: null, status: null, fields: [...new Set(needed.flatMap((x) => x.need))],
        ...(r.skipped.length ? { skipped: r.skipped.length } : {}),
      };
    };
    const out = [];
    const me = await self({ fresh: true });
    out.push(line('self', me));
    out.push(line('workspaces', await workspaces({ fresh: true })));
    out.push(listLine('services', await services({ fresh: true }), { ids: [cfg().ownService, sid].filter(Boolean) }));
    out.push(listLine('databases', await databases({ fresh: true }), { ids: [did].filter(Boolean), names: [OWN_DB] }));
    out.push(line('blueprints', await blueprints({ fresh: true })));
    if (sid && T.id(sid)) {
      out.push(line('service', await service(sid, { fresh: true })));
      out.push(line('lastDeploy', await lastDeploy(sid, { fresh: true })));
      out.push(line('domains', await domains(sid, { fresh: true })));
      const set = await isSet(sid, CANARY, { fresh: true });
      // Every campaign service has this setting (by one name or the other): "not set" means one setting can't be read alone.
      out.push(line('isSet', set, set.ok && !set.set ? ['one setting read alone'] : []));
    }
    if (did && T.id(did)) out.push(line('database', await database(did, { fresh: true })));
    forget();
    return out;
  };

  return Object.freeze({
    self, workspaces, services, service, lastDeploy, domains, isSet, databases, database, blueprints,
    target, candidate, deploy, restart, setOne, addDomain, checkDomain, closeDatabase, check, forget,
    makeTarget, poolTarget, byName, makeDatabase, makeService, checkMake, makeShapes: MAKE_SHAPES, poolShapes: POOL_SHAPES,
  });
};

// The control centre's own client: made when a key is there, made again
// when the key or the stand-in address changes (tests set them mid-run).
let shared = null;
export const sharedRender = () => {
  const key = renderKey();
  const base = cfg().renderApi;
  if (!key) { shared = null; return null; }
  if (!shared || shared.key !== key || shared.base !== base) shared = { key, base, client: makeRender({ key, base }) };
  return shared.client;
};

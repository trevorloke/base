// The control centre's one way to Cloudflare's API, for base.win's own DNS,
// and the only file that names Cloudflare's host or reads its token (a
// structural test checks).
//
// It can do one thing: add a CNAME record for one campaign's own name
// (<name>.base.win), pointing at that campaign's own Render host, DNS only
// (never through Cloudflare's proxy: Render makes the certificate, and it
// can't through the proxy). Everything else here only reads. It never
// changes or removes a record; the calls it can make are the three in
// DNS_CALLS, and there is no general "send a request" to import.
//
// Off (every answer 'no-token', and no call made) until CLOUDFLARE_DNS_TOKEN
// and CLOUDFLARE_ZONE_ID are both set on base-platform. Only server.mjs
// imports this file, inside makeApp, and hands the client to the routes.
//
// What comes back is cut down here: names, types, where a record points
// and whether it is proxied. A problem is one short word ('no-token',
// 'refused', 'unreachable', 'bad-answer', 'taken', 'unknown' and a few of
// our own), with Cloudflare's numeric codes at most: never the token and
// never Cloudflare's own words.
import { cfg, dnsKey } from './config.mjs';
import { NAME_RE, RESERVED } from './campaigns.mjs';

const API = 'https://api.cloudflare.com/client/v4';
export const ROOT = 'base.win';
const CALL_MS = 15_000;
const MAX_BYTES = 1024 * 1024;
const MAX_PAGES = 10;
const LABELS_MS = 10 * 60_000;
const COMMENT = 'base.win control centre';
// Cloudflare's codes for "a record with that name is already there".
const EXISTS = [81053, 81057, 81058];

// ── The whole surface: every request this file can make ──
// {zone} base.win's zone id · {name} <label>.base.win · {page} 1 to 10.
export const DNS_CALLS = Object.freeze({
  records: ['GET', '/zones/{zone}/dns_records?name={name}&per_page=20'],
  page: ['GET', '/zones/{zone}/dns_records?per_page=100&page={page}'],
  addCname: ['POST', '/zones/{zone}/dns_records'],
});

// Names base.win keeps for itself, for mail, or for things it may run one
// day: never made here, whatever a campaign is called. The control
// centre's own reserved names (campaigns.mjs) are kept too.
export const DNS_RESERVED = new Set(['www', 'mail', 'smtp', 'imap', 'pop', 'pop3', 'mx', 'ns', 'ns1', 'ns2', 'send', 'bounce', 'bounces', 'email', 'ftp',
  'autodiscover', 'autoconfig', 'webmail', 'hq', 'ops', 'demo', 'staging', 'api', 'app', 'admin', 'status', 'help', 'support', 'docs', 'blog',
  'shop', 'store', 'start', 'try', 'door', 'base', 'root', 'dev', 'test', ...RESERVED]);

// A campaign's own name, as the first label of <label>.base.win: 3 to 40
// letters, numbers and single dashes, no dash first or last, never xn--
// or pool-, never a kept name, and a name a campaign may have.
export const labelOk = (label) => typeof label === 'string'
  && /^[a-z0-9](?:[a-z0-9]|-(?!-)){1,38}[a-z0-9]$/.test(label)
  && !label.startsWith('xn--') && !label.startsWith('pool-')
  && !DNS_RESERVED.has(label) && NAME_RE.test(label);
// A Render host, as Render reports a service's address: one label, then
// onrender.com. No scheme, port or path.
export const targetOk = (host) => typeof host === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.onrender\.com$/.test(host);

const PARAM_OK = {
  zone: (v) => /^[0-9a-f]{32}$/.test(v),
  name: (v) => v.endsWith(`.${ROOT}`) && labelOk(v.slice(0, -(ROOT.length + 1))),
  page: (v) => /^(?:[1-9]|10)$/.test(v),
};

// A record as kept here: its name, type, where it points, and whether it
// goes through the proxy. Anything that isn't that shape is no record.
const bare = (v) => String(v).toLowerCase().replace(/\.$/, '');
const recordOf = (raw) => {
  if (!raw || typeof raw !== 'object') return null;
  const { name, type, content, proxied } = raw;
  if (typeof name !== 'string' || typeof type !== 'string' || typeof content !== 'string' || name.length > 300 || content.length > 4096) return null;
  return { name: bare(name), type: type.toUpperCase(), content: bare(content), proxied: proxied === true };
};
// Cloudflare's codes, numbers only.
const codesOf = (json) => (Array.isArray(json?.errors) ? json.errors.map((e) => e?.code).filter((n) => Number.isInteger(n)).slice(0, 5) : []);
const fail = (problem, more = {}) => ({ ok: false, problem, ...more });
// An answer not read is let go.
const drop = async (res) => { try { await res.body?.cancel(); } catch { /* already gone */ } };

// → the client. fetchImpl: tests may hand in their own (the token, zone and
// address are read here, from config.mjs, either way).
export const makeDns = ({ fetchImpl = globalThis.fetch } = {}) => {
  const token = dnsKey();
  const zone = cfg().dnsZone;
  const base = cfg().dnsApi || API;
  const configured = Boolean(token && zone);
  const headers = (write) => ({
    Authorization: `Bearer ${token}`,
    accept: 'application/json',
    'user-agent': 'base.win-control-centre',
    ...(write ? { 'content-type': 'application/json' } : {}),
  });

  // One call from the table → { status, json } or { failed }.
  const call = async (name, params = {}, body) => {
    if (!configured) return { failed: fail('no-token') };
    if (!Object.hasOwn(DNS_CALLS, name)) return { failed: fail('unknown') };
    const [method, template] = DNS_CALLS[name];
    let bad = false;
    const path = template.replace(/\{(\w+)\}/g, (_, p) => {
      const v = p === 'zone' ? zone : String(params[p] ?? '');
      if (!PARAM_OK[p]?.(v)) { bad = true; return ''; }
      return encodeURIComponent(v);
    });
    // A name that isn't a campaign's own never reaches the wire.
    if (bad) return { failed: fail('bad-name') };
    let res;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method, headers: headers(method !== 'GET'), redirect: 'error', signal: AbortSignal.timeout(CALL_MS),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch { return { failed: fail('unreachable') }; }
    if (res.status === 401 || res.status === 403) { await drop(res); return { failed: fail('refused') }; }
    // JSON only, and at most 1 MB of it.
    if (!/^application\/json\b/i.test(res.headers.get('content-type') || '')) { await drop(res); return { failed: fail(res.status >= 500 || res.status === 429 ? 'unreachable' : 'bad-answer') }; }
    let text = '';
    try {
      const reader = res.body.getReader();
      const chunks = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_BYTES) { await reader.cancel().catch(() => {}); return { failed: fail('bad-answer') }; }
        chunks.push(value);
      }
      text = Buffer.concat(chunks).toString('utf8');
    } catch { return { failed: fail('unreachable') }; }
    let json;
    try { json = JSON.parse(text); } catch { return { failed: fail('bad-answer') }; }
    if (res.status >= 200 && res.status < 300 && json?.success === true) return { status: res.status, json };
    const codes = codesOf(json);
    return { failed: fail(res.status >= 500 || res.status === 429 ? 'unreachable' : 'bad-answer', { status: res.status, codes }) };
  };

  // The records named exactly <label>.base.win.
  const lookup = async (label) => {
    if (!configured) return fail('no-token');
    if (!labelOk(label)) return fail('bad-name');
    const name = `${label}.${ROOT}`;
    const res = await call('records', { name });
    if (res.failed) return fail('unknown', { cause: res.failed.problem });
    // One page, at most 20: more means the name wasn't looked up alone, so nothing is known.
    const pages = res.json.result_info?.total_pages ?? 1;
    if (!Array.isArray(res.json.result) || res.json.result.length > 20 || !(Number.isInteger(pages) && pages <= 1)) return fail('unknown', { cause: 'bad-answer' });
    const all = res.json.result.map(recordOf);
    if (all.some((r) => r == null)) return fail('unknown', { cause: 'bad-answer' });
    return { ok: true, records: all.filter((r) => r.name === name).map(({ type, content, proxied }) => ({ type, content, proxied })) };
  };

  // Every record in the zone, a page at a time (at most 10 pages).
  const readAll = async () => {
    const out = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const res = await call('page', { page: String(page) });
      if (res.failed) return res.failed;
      const list = res.json.result;
      if (!Array.isArray(list)) return fail('bad-answer');
      const read = list.map(recordOf);
      if (read.some((r) => r == null)) return fail('bad-answer');
      out.push(...read);
      const pages = Number(res.json.result_info?.total_pages);
      if (!Number.isInteger(pages) || pages < 0) return fail('bad-answer');
      if (page >= pages) return { ok: true, records: out };
    }
    return fail('too-many');
  };

  // Is this base.win's zone, and how are its records set? Reads only.
  // survey keeps the records for labels(); check() hands back counts alone.
  const survey = async () => {
    if (!configured) return fail('no-token');
    const all = await readAll();
    if (!all.ok) return all;
    const { records } = all;
    const apex = records.some((r) => r.name === ROOT);
    const wildcard = records.some((r) => r.name === `*.${ROOT}`);
    const proxiedRender = records.filter((r) => r.content.endsWith('.onrender.com') && r.proxied).length;
    const foreign = records.filter((r) => r.name !== ROOT && !r.name.endsWith(`.${ROOT}`)).length;
    if (!apex || foreign) return fail('not-base-win', { count: records.length, foreign });
    return { ok: true, count: records.length, apex, wildcard, proxiedRender, foreign, records };
  };
  const check = async () => {
    const got = await survey();
    if (!got.ok) return got;
    return { ok: true, count: got.count, apex: got.apex, wildcard: got.wildcard, proxiedRender: got.proxiedRender, foreign: got.foreign };
  };

  // The first labels directly under base.win that have a record, kept 10
  // minutes. On a failure, the last good set, marked stale.
  let last = null;
  const labels = async () => {
    if (!configured) return fail('no-token');
    if (last && Date.now() - last.at < LABELS_MS) return { ok: true, labels: new Set(last.labels) };
    const got = await survey();
    if (!got.ok) return last ? { ok: true, labels: new Set(last.labels), stale: true } : fail(got.problem);
    const set = new Set();
    for (const r of got.records) {
      if (r.name === ROOT) continue;
      const parts = r.name.slice(0, -(ROOT.length + 1)).split('.');
      const label = parts[parts.length - 1];
      if (label && label !== '*' && !label.startsWith('_')) set.add(label);
    }
    last = { at: Date.now(), labels: set };
    return { ok: true, labels: new Set(set) };
  };

  // What is at the name now: ours (a CNAME to this target), someone
  // else's, nothing, or not known.
  const mineOr = (got, target) => {
    if (!got.records.length) return 'none';
    return got.records.every((r) => r.type === 'CNAME' && r.content === target) ? 'ours' : 'taken';
  };

  // The one change: a CNAME for <label>.base.win to this campaign's own
  // Render host, DNS only, made only when nothing is at that name.
  const ensureCname = async (label, target) => {
    if (!configured) return fail('no-token');
    if (!labelOk(label)) return fail('bad-name');
    if (!targetOk(target)) return fail('bad-target');
    const before = await lookup(label);
    if (!before.ok) return before;
    const now = mineOr(before, target);
    if (now === 'ours') return { ok: true, made: false };
    if (now === 'taken') return fail('taken');
    const body = { type: 'CNAME', name: `${label}.${ROOT}`, content: target, proxied: false, ttl: 1, comment: COMMENT };
    const res = await call('addCname', {}, body);
    if (res.failed && res.failed.problem === 'refused') return res.failed;
    // Whatever the answer, what is there now decides (an "already there"
    // answer, or no answer at all, may still mean it was made).
    const back = await lookup(label);
    if (!back.ok) return fail('unknown', { cause: back.cause, unsure: true });
    const after = mineOr(back, target);
    if (after === 'ours') return { ok: true, made: !(res.failed && res.failed.codes?.some((c) => EXISTS.includes(c))) };
    if (after === 'taken') return fail('taken');
    if (res.failed) return fail(res.failed.problem, { ...(res.failed.codes?.length ? { codes: res.failed.codes } : {}), unsure: res.failed.problem === 'unreachable' });
    return fail('unknown', { unsure: true });
  };

  return Object.freeze({ configured, check, labels, lookup, ensureCname });
};

// The control centre's own client: made when a token and zone are there,
// made again when either, or the stand-in address, changes.
let shared = null;
export const sharedDns = () => {
  const key = dnsKey();
  const { dnsZone, dnsApi } = cfg();
  if (!key || !dnsZone) { shared = null; return null; }
  if (!shared || shared.key !== key || shared.zone !== dnsZone || shared.api !== dnsApi) shared = { key, zone: dnsZone, api: dnsApi, client: makeDns() };
  return shared.client;
};

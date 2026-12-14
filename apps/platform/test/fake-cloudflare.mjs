// Tests only: a stand-in for Cloudflare's DNS API on 127.0.0.1, holding a
// made-up base.win zone. It answers the three calls dns-api.mjs can make
// (a name's records, a page of the zone, a new record), in Cloudflare's
// wrapping ({ success, errors, result, result_info }), and records every
// call. Anything else is noted under forbidden and answered 404.
//
// A test can tell it to fail (500), refuse the token (403), answer
// "already exists" to a new record, or hold foreign names, a wildcard or
// proxied records. Nothing here is a real zone id or token.
import { createServer } from 'node:http';

export const ZONE = '0123456789abcdef0123456789abcdef';
export const TOKEN = 'SENTINEL-CLOUDFLARE-TOKEN-4c1d9e7a2b5f8e30';
// Cloudflare's own words, which must never reach a page, a log row or an answer.
export const CF_WORDS = 'SENTINEL-CLOUDFLARE-BODY';

let nextId = 1;
const rec = (type, name, content, proxied = false) => ({ id: `rec${String(nextId++).padStart(6, '0')}`, type, name, content, proxied, ttl: 1, comment: null });

export const fakeCloudflare = () => {
  // base.win as it might be: the front page, www, the control centre and staging.
  const startingRecords = () => [
    rec('A', 'base.win', '192.0.2.10'),
    rec('CNAME', 'www.base.win', 'base.win'),
    rec('CNAME', 'ops.base.win', 'base-platform.onrender.com'),
    rec('CNAME', 'staging.base.win', 'base-win-staging.onrender.com'),
    rec('TXT', '_dmarc.base.win', 'v=DMARC1; p=none'),
    rec('MX', 'base.win', 'mail.example.org'),
  ];
  const w = {
    zone: ZONE,
    token: TOKEN,
    records: startingRecords(),
    received: [],
    forbidden: [],
    // { kind: 'fail' | 'refuse' | 'exists' | 'html' | 'big', on: RegExp over "METHOD path", times }
    faults: [],
    // How many records a page holds (Cloudflare's per_page; dns-api.mjs asks 100).
    pageSize: null,
    // Called with "METHOD path" on every request (a test keeps the order of calls with it).
    onCall: null,
  };
  // Back to the zone it started with, and nothing received.
  w.reset = () => {
    Object.assign(w, { zone: ZONE, token: TOKEN, records: startingRecords(), received: [], forbidden: [], faults: [], pageSize: null, onCall: null });
    return w;
  };
  w.add = (type, name, content, proxied = false) => { const r = rec(type, name, content, proxied); w.records.push(r); return r; };
  w.fault = (kind, { on = /./, times = 1 } = {}) => { w.faults.push({ kind, on, times }); return w; };
  w.clear = () => { w.faults = []; return w; };
  w.at = (name) => w.records.filter((r) => r.name === name);
  w.posts = () => w.received.filter((r) => r.method === 'POST');
  // → { status, json }
  w.handle = (method, url, body) => {
    const u = new URL(url, 'http://x');
    const path = u.pathname.replace(/^\/client\/v4/, '');
    const m = /^\/zones\/([^/]+)\/dns_records$/.exec(path);
    if (!m || m[1] !== w.zone) return { status: 404, json: { success: false, errors: [{ code: 7003, message: `${CF_WORDS}: no route` }], result: null } };
    if (method === 'GET' && u.searchParams.has('name')) {
      const list = w.at(u.searchParams.get('name'));
      return { status: 200, json: { success: true, errors: [], result: list, result_info: { page: 1, per_page: 20, count: list.length, total_count: list.length, total_pages: 1 } } };
    }
    if (method === 'GET') {
      const per = w.pageSize || Number(u.searchParams.get('per_page')) || 100;
      const page = Number(u.searchParams.get('page')) || 1;
      const list = w.records.slice((page - 1) * per, page * per);
      const pages = Math.max(1, Math.ceil(w.records.length / per));
      return { status: 200, json: { success: true, errors: [], result: list, result_info: { page, per_page: per, count: list.length, total_count: w.records.length, total_pages: pages } } };
    }
    if (method === 'POST') {
      if (!body || body.type !== 'CNAME' || typeof body.name !== 'string' || typeof body.content !== 'string') {
        return { status: 400, json: { success: false, errors: [{ code: 9000, message: `${CF_WORDS}: bad record` }], result: null } };
      }
      if (w.at(body.name).length) return { status: 400, json: { success: false, errors: [{ code: 81053, message: `${CF_WORDS}: already exists` }], result: null } };
      const r = w.add(body.type, body.name, body.content, body.proxied === true);
      r.ttl = body.ttl;
      r.comment = body.comment ?? null;
      return { status: 200, json: { success: true, errors: [], result: r } };
    }
    return { status: 405, json: { success: false, errors: [{ code: 10000, message: CF_WORDS }], result: null } };
  };
  return w;
};

// The same world behind a real listener, as Cloudflare's API is behind its
// own: /client/v4, a Bearer token, JSON in and out.
export const startFakeCloudflare = ({ world = fakeCloudflare() } = {}) => new Promise((resolve, reject) => {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      let body;
      try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }
      const path = req.url.replace(/^\/client\/v4/, '');
      const line = `${req.method} ${path}`;
      world.received.push({ method: req.method, path, auth: req.headers.authorization || null, body: body ?? null, headers: { ...req.headers } });
      world.onCall?.(line);
      const out = (status, json) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)); };
      const allowed = (req.method === 'GET' || req.method === 'POST') && /^\/zones\/[^/]+\/dns_records(\?|$)/.test(path) && req.url.startsWith('/client/v4/');
      if (!allowed) { world.forbidden.push(line); return out(404, { success: false, errors: [{ code: 7000, message: CF_WORDS }] }); }
      if (req.headers.authorization !== `Bearer ${world.token}`) return out(403, { success: false, errors: [{ code: 10000, message: `${CF_WORDS}: Authentication error` }] });
      const f = world.faults.find((x) => x.times > 0 && x.on.test(line));
      if (f) f.times -= 1;
      if (f?.kind === 'fail') return out(500, { success: false, errors: [{ code: 10001, message: `${CF_WORDS}: internal` }] });
      if (f?.kind === 'refuse') return out(403, { success: false, errors: [{ code: 9109, message: `${CF_WORDS}: Unauthorized` }] });
      if (f?.kind === 'html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(`<html>${CF_WORDS}</html>`); }
      if (f?.kind === 'big') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ success: true, result: [], filler: 'x'.repeat(1100 * 1024) })); }
      if (f?.kind === 'redirect') { res.writeHead(302, { location: 'http://127.0.0.1:9/elsewhere' }); return res.end(); }
      // "Already exists": someone made the same name a moment before (the record is put there first).
      if (f?.kind === 'exists' && req.method === 'POST') {
        // f.record: [type, name, content] put there first.
        if (f.record) world.add(...f.record);
        return out(400, { success: false, errors: [{ code: 81057, message: `${CF_WORDS}: record already exists` }] });
      }
      const r = world.handle(req.method, req.url, body);
      return out(r.status, r.json);
    });
  });
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => resolve({
    world, port: server.address().port, base: `http://127.0.0.1:${server.address().port}/client/v4`,
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
  }));
});

// The settings a console under test runs with when it holds a Cloudflare token.
export const dnsEnv = (base, over = {}) => Object.assign(process.env, { CLOUDFLARE_DNS_TOKEN: TOKEN, CLOUDFLARE_ZONE_ID: ZONE, OPS_ALLOW_LOCAL: '1', OPS_DNS_API: base, ...over });
export const noDnsEnv = () => { for (const k of ['CLOUDFLARE_DNS_TOKEN', 'CLOUDFLARE_ZONE_ID', 'OPS_DNS_API']) delete process.env[k]; };

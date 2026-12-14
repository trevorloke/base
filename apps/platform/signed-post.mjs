// The sign-up runner's calls out: to a ready server's first set-up (POST
// /api/ops/bootstrap) and to HQ's sign-up desk (/start/api/ops/…). Each
// carries a token made for it alone (sign.mjs) in the X-Base-Token header,
// and goes only to https, and only to a public address, checked when the
// connection is made, as the health checks' requests are (safe-fetch.mjs).
// No redirect is followed (any 3xx fails), 20 seconds in all, and the
// answer must be JSON of at most 64 KB. The token and the body are never
// logged, kept or shown: a failure is said in a word, never with either.
// OPS_ALLOW_LOCAL=1 (tests only) also allows http://127.0.0.1.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { addressAllowed, USER_AGENT } from './safe-fetch.mjs';
import { signPlatformToken } from './sign.mjs';
import { cfg } from './config.mjs';

export const MAX_ANSWER = 64 * 1024;
export const TIMEOUT_MS = 20_000;

// The lookup the connection uses: the real one, then every answer checked.
const guarded = (lookup, allowLocal) => (hostname, options, callback) => {
  lookup(hostname, options, (err, address, family) => {
    if (err) return callback(err);
    const list = Array.isArray(address) ? address : [{ address, family }];
    if (!list.length || list.some((a) => !addressAllowed(a.address, { allowLocal }))) {
      const e = new Error('blocked-address');
      e.code = 'blocked-address';
      return callback(e);
    }
    return callback(null, address, family);
  });
};

const failed = (problem, status = null) => ({ ok: false, status, json: null, problem });

// One signed call. body: what goes as JSON (none for a GET).
// → { ok, status, json, problem }: ok only for a 2xx whose answer is a JSON
// object; status null when no answer came; problem a word, or null.
export const signedCall = (url, { prefix, method = 'POST', body = null, lookup = dns.lookup, timeoutMs = TIMEOUT_MS } = {}) => new Promise((resolve) => {
  const allowLocal = cfg().allowLocal;
  let u;
  try { u = new URL(url); } catch { return resolve(failed('bad-url')); }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const local = allowLocal && host === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return resolve(failed('not-https'));
  if (u.username || u.password || u.hash) return resolve(failed('bad-url'));
  if (net.isIP(host) && !addressAllowed(host, { allowLocal })) return resolve(failed('blocked-address'));
  const text = method === 'GET' ? '' : JSON.stringify(body ?? {});
  let token;
  try {
    token = signPlatformToken({ prefix, aud: u.origin, method, path: u.pathname, query: u.search.slice(1), body: text });
  } catch {
    return resolve(failed('not-signed'));
  }
  const bytes = Buffer.from(text, 'utf8');
  const headers = { 'user-agent': USER_AGENT, accept: 'application/json', 'x-base-token': token };
  if (method !== 'GET') Object.assign(headers, { 'content-type': 'application/json', 'content-length': String(bytes.length) });
  let settled = false;
  const done = (r) => { if (!settled) { settled = true; resolve(r); } };
  const mod = u.protocol === 'https:' ? https : http;
  const req = mod.request(u, { method, headers, lookup: guarded(lookup, allowLocal), agent: false, timeout: timeoutMs }, (res) => {
    const status = res.statusCode;
    if (status >= 300 && status < 400) { res.destroy(); return done(failed('redirect', status)); }
    const chunks = [];
    let size = 0;
    res.on('data', (d) => {
      size += d.length;
      if (size > MAX_ANSWER) { res.destroy(); return done(failed('too-big', status)); }
      return chunks.push(d);
    });
    res.on('end', () => {
      let json = null;
      try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return done(failed('not-json', status)); }
      if (!json || typeof json !== 'object' || Array.isArray(json)) return done(failed('not-json', status));
      const ok = status >= 200 && status < 300;
      return done({ ok, status, json, problem: ok ? null : `http-${status}` });
    });
    res.on('error', (e) => done(failed(String(e?.code || 'read-error').slice(0, 40), status)));
  });
  // The whole answer within the time, not only each pause in it.
  const timer = setTimeout(() => { req.destroy(); done(failed('timeout')); }, timeoutMs);
  timer.unref?.();
  req.on('close', () => clearTimeout(timer));
  req.on('timeout', () => { req.destroy(); done(failed('timeout')); });
  req.on('error', (e) => done(failed(String(e?.code || e?.name || 'error').slice(0, 40))));
  req.end(bytes);
  return undefined;
});

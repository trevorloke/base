// Small guards for what faces the open internet: who a request is from,
// how often one address may do something, and whether a cookie-carrying
// write really came from the app.
//
// clientIp(c)  The address a request came from, as the proxy in front saw
//   it. Proxies append the address they saw to X-Forwarded-For, so the
//   trustworthy entry is the one BASE_TRUSTED_PROXIES hops from the
//   right (default 1: one proxy, e.g. Render); anything further left was
//   written by whoever sent the request and is ignored. With no proxy
//   header, X-Real-IP, else 'local'.
//   Behind the base.win door (apps/door) every request comes from the
//   door's own address, so the door says whose it is: x-base-client-ip,
//   believed only when x-base-door carries the key the door and this server
//   share (BASE_DOOR_KEY, 32+ characters; several, comma-separated, while
//   moving to a new one). Anyone else who sends those headers — straight to
//   this server's own address — is read by the rule above.
// trustedProxies()  How many proxies this server trusts when it reads that
//   address: BASE_TRUSTED_PROXIES, at least 1.
// makeLimiter({ windowMs, max })  → limited(key): true once `key` has done
//   more than `max` things in the window. Old entries are swept once a
//   window, and once the table holds LIMITER_MAX keys, at most once in
//   LIMITER_SWEEP_MS, so a call's work stays small however many keys come.
//   A count inside its window is never dropped: whatever else is counted
//   meanwhile, a key that is over its limit stays over it.
//   dropOldest: true  for a limiter whose keys are visitors' addresses and
//   which only spreads load: the table then never holds more than
//   LIMITER_MAX keys (each made-up address would otherwise be one more
//   entry), and full, each new key takes the place of the one heard from
//   longest ago. Never for a limit on tries at a password or a code.
//   `now` is the clock (Date.now unless given).
// crossSiteWrite(c)  A state-changing request that can't be the app's own
//   fetch: the browser says it came from another site, or the body isn't
//   JSON (a plain <form> can post text/plain or form data with the cookie
//   attached; the app never does). → the refusal to send, or null.
import { setting } from '@base-win/shared/old-names';
import { createHash, timingSafeEqual } from 'node:crypto';

const LIMITER_MAX = 20_000;
const LIMITER_SWEEP_MS = 5000;

export const DOOR_KEY_MIN = 32;
const digest = (s) => createHash('sha256').update(String(s)).digest();
const doorKeys = () => String(process.env.BASE_DOOR_KEY || '').split(',').map((k) => k.trim()).filter((k) => k.length >= DOOR_KEY_MIN);
// One address (IPv4 or IPv6), nothing else.
const ONE_ADDRESS = /^[0-9a-f.:]{2,64}$/i;
// Whether this server holds the door's key (server/index.js warns when it's
// behind the door without one).
export const doorKeySet = () => doorKeys().length > 0;
// The visitor's address, as the base.win door said it with its key; else null.
export const doorClientIp = (c) => {
  const keys = doorKeys();
  const said = c.req.header('x-base-door');
  if (!keys.length || !said) return null;
  const mine = digest(said);
  // Each key compared whole, in the same time, so a guess learns nothing.
  if (!keys.map((k) => timingSafeEqual(digest(k), mine)).includes(true)) return null;
  const ip = String(c.req.header('x-base-client-ip') || '').trim();
  return ONE_ADDRESS.test(ip) ? ip : null;
};

// A whole number of at least 1, whatever the setting holds.
export const trustedProxies = () => {
  const n = Math.floor(Number(setting('BASE_TRUSTED_PROXIES')));
  return Number.isFinite(n) && n >= 1 ? n : 1;
};

export const clientIp = (c) => {
  const door = doorClientIp(c);
  if (door) return door;
  const xff = c.req.header('x-forwarded-for');
  if (xff) {
    const hops = trustedProxies();
    const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
    const ip = parts[Math.max(0, parts.length - hops)];
    if (ip) return ip.slice(0, 64);
  }
  return c.req.header('x-real-ip')?.slice(0, 64) || 'local';
};

export const makeLimiter = ({ windowMs, max, now: clock = Date.now, dropOldest = false }) => {
  const hits = new Map();
  let sweptAt = clock();
  let sweeps = 0;
  const sweep = (now) => {
    for (const [k, arr] of hits) {
      const kept = arr.filter((t) => now - t < windowMs);
      if (kept.length) hits.set(k, kept); else hits.delete(k);
    }
    sweptAt = now;
    sweeps += 1;
  };
  const limited = (key) => {
    const now = clock();
    if (now - sweptAt > windowMs || (hits.size >= LIMITER_MAX && now - sweptAt > LIMITER_SWEEP_MS)) sweep(now);
    const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
    arr.push(now);
    // Kept in the order they were last heard from, this one last.
    hits.delete(key);
    hits.set(key, arr);
    // Full, where asked for: the key heard from longest ago goes.
    if (dropOldest) while (hits.size > LIMITER_MAX) hits.delete(hits.keys().next().value);
    return arr.length > max;
  };
  // How many `key` has done in the window, without counting one more.
  limited.count = (key) => { const now = clock(); return (hits.get(key) || []).filter((t) => now - t < windowMs).length; };
  limited.clear = (key) => hits.delete(key);
  limited._size = () => hits.size;
  limited._sweeps = () => sweeps;
  return limited;
};

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
export const crossSiteWrite = (c) => {
  if (SAFE.has(c.req.method)) return null;
  const site = c.req.header('sec-fetch-site');
  // same-site is another host under the same domain (the public website,
  // say): not the app, so not allowed to write with its cookie either.
  if (site && site !== 'same-origin' && site !== 'none') return 'requests from other sites are refused';
  const type = c.req.header('content-type');
  if (type && !/^application\/json\b/i.test(type)) return 'send JSON (Content-Type: application/json)';
  return null;
};

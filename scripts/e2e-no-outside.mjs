// Nothing a browser suite starts reaches a host outside this machine.
//
// scripts/e2e-suites.mjs loads this file (node --import, through
// NODE_OPTIONS) into every server, helper and suite it starts, and into
// whatever those start in turn. A suite run by hand (node e2e-x.mjs) is
// held the same way by its launcher (scripts/e2e-browser.mjs), with the
// servers it starts; a server you start yourself is held by the first line
// `node scripts/e2e-suites.mjs show <suite>` prints. heldEnv() below is
// what each is handed.
//
// A name that is not this machine's is "not found", as it is on a computer
// with no network, and an outside address is "unreachable"; this machine's
// own (localhost, *.localhost, 127.x, ::1) are untouched, so the stand-ins
// the suites start still answer.
//
// Why: a server started with no key still asks services that need none.
// The B.C. address service places a person saved with an address and no
// pin, answers as someone types an address, and names a place picked on
// the map; DNS is asked for a sender's DMARC record. With a network (a
// GitHub runner) those answer, with none (a computer behind a proxy) they
// fail, and one suite then saw 5 doors on its map on the first and 4 on the
// second. With this in, both see what the second saw, and no real service
// is handed the suites' made-up people.
//
// A suite that needs an answer from one of those services points the
// server at a stand-in on this machine (BC_GEOCODER_URL, STRIPE_API_BASE,
// …) or turns the lookup off (GEOCODER=off, GEOCODE_ON_SAVE=off), as it
// always should have: this is the net under that, not the way to do it.
//
// No proxy either: a proxy the shell names (HTTPS_PROXY with
// NODE_USE_ENV_PROXY=1 or --use-env-proxy) is on this machine, so a request
// handed to it would pass the check here and be fetched from outside by the
// proxy. heldEnv() takes those settings out.
//
// E2E_OUTSIDE_LOG=<file>: each refusal is written there (one line: what was
// asked for), and the runner says at the end of a suite which hosts were.
import dns from 'node:dns';
import net from 'node:net';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

export const isThisMachine = (host) => {
  const h = String(host ?? '').trim().replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (h === '' || h === 'localhost' || h.endsWith('.localhost')) return true;
  const family = net.isIP(h);
  if (family === 4) return h.startsWith('127.') || h === '0.0.0.0';
  if (family === 6) return h === '::1' || h === '::' || /^::ffff:127\./.test(h);
  return false;
};

// What a process is started with so that it, and whatever it starts, is
// held: this file loaded, the launcher told (E2E_NO_OUTSIDE), and no proxy
// to hand its requests to. Changes `env` and returns it.
const PROXIES = ['NODE_USE_ENV_PROXY', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'];
export function heldEnv(env = process.env) {
  for (const k of PROXIES) { delete env[k]; delete env[k.toLowerCase()]; }
  const load = `--import=${import.meta.url}`;
  const options = String(env.NODE_OPTIONS || '').split(load).join(' ').replace(/(^|\s)--use-env-proxy(?=\s|$)/g, ' ').trim();
  env.NODE_OPTIONS = [options, load].filter(Boolean).join(' ');
  env.E2E_NO_OUTSIDE = '1';
  return env;
}

const note = (host) => {
  const file = process.env.E2E_OUTSIDE_LOG;
  if (!file) return;
  try { appendFileSync(file, `${host}\n`); } catch { /* the folder is gone: the refusal stands */ }
};

const notFound = (syscall, hostname) => {
  note(hostname);
  return Object.assign(new Error(`${syscall} ENOTFOUND ${hostname}`), { errno: -3008, code: 'ENOTFOUND', syscall, hostname });
};
const unreachable = (address, port) => {
  note(address);
  return Object.assign(new Error(`connect ENETUNREACH ${address}${port ? `:${port}` : ''}`), { errno: -101, code: 'ENETUNREACH', syscall: 'connect', address, port });
};

if (!globalThis[Symbol.for('base.win/e2e-no-outside')]) {
  globalThis[Symbol.for('base.win/e2e-no-outside')] = true;

  // A name → an address (getaddrinfo): what fetch, http, https and tls use.
  const lookup = dns.lookup;
  dns.lookup = function guardedLookup(hostname, options, callback) {
    const cb = typeof options === 'function' ? options : callback;
    if (typeof hostname === 'string' && !isThisMachine(hostname) && typeof cb === 'function') {
      process.nextTick(cb, notFound('getaddrinfo', hostname));
      return {};
    }
    return lookup.apply(this, arguments);
  };
  const lookupP = dns.promises.lookup;
  dns.promises.lookup = function guardedLookup(hostname) {
    if (typeof hostname === 'string' && !isThisMachine(hostname)) return Promise.reject(notFound('getaddrinfo', hostname));
    return lookupP.apply(this, arguments);
  };

  // DNS records asked of a name server (a sender's DMARC, a domain's SOA):
  // the module's own functions, and the same on a resolver the caller makes
  // (new dns.Resolver(), new dns.promises.Resolver()), which asks the name
  // servers it is given and would otherwise answer wherever those do.
  const QUERIES = { resolve: 'queryA', resolve4: 'queryA', resolve6: 'queryAaaa', resolveAny: 'queryAny', resolveCaa: 'queryCaa',
    resolveCname: 'queryCname', resolveMx: 'queryMx', resolveNaptr: 'queryNaptr', resolveNs: 'queryNs', resolvePtr: 'queryPtr',
    resolveSoa: 'querySoa', resolveSrv: 'querySrv', resolveTxt: 'queryTxt', reverse: 'getHostByAddr' };
  for (const [fn, syscall] of Object.entries(QUERIES)) {
    const real = dns[fn];
    if (typeof real === 'function') {
      dns[fn] = function guardedQuery(name, ...rest) {
        const cb = rest[rest.length - 1];
        if (typeof name === 'string' && !isThisMachine(name) && typeof cb === 'function') {
          process.nextTick(cb, notFound(syscall, name));
          return {};
        }
        return real.call(this, name, ...rest);
      };
    }
    const realP = dns.promises[fn];
    if (typeof realP === 'function') {
      dns.promises[fn] = function guardedQuery(name, ...rest) {
        if (typeof name === 'string' && !isThisMachine(name)) return Promise.reject(notFound(syscall, name));
        return realP.call(this, name, ...rest);
      };
    }
    const own = dns.Resolver?.prototype;
    const realOwn = own?.[fn];
    if (typeof realOwn === 'function') {
      own[fn] = function guardedQuery(name, ...rest) {
        const cb = rest[rest.length - 1];
        if (typeof name === 'string' && !isThisMachine(name) && typeof cb === 'function') {
          process.nextTick(cb, notFound(syscall, name));
          return {};
        }
        return realOwn.call(this, name, ...rest);
      };
    }
    const ownP = dns.promises.Resolver?.prototype;
    const realOwnP = ownP?.[fn];
    if (typeof realOwnP === 'function') {
      ownP[fn] = function guardedQuery(name, ...rest) {
        if (typeof name === 'string' && !isThisMachine(name)) return Promise.reject(notFound(syscall, name));
        return realOwnP.call(this, name, ...rest);
      };
    }
  }

  // The connection itself: a name handed to a lookup of the caller's own,
  // or an address written as numbers.
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    let host = null;
    let port = null;
    let path = null;
    const first = Array.isArray(args[0]) ? args[0][0] : args[0]; // net.connect hands its arguments on already sorted
    if (first && typeof first === 'object') ({ host = null, port = null, path = null } = first);
    else if (typeof first === 'string' && !/^\d+$/.test(first)) path = first; // a socket file
    else { port = first; host = typeof args[1] === 'string' ? args[1] : null; }
    if (!path && host != null && !isThisMachine(host)) {
      const err = net.isIP(String(host).replace(/^\[|\]$/g, '')) ? unreachable(host, port) : notFound('getaddrinfo', host);
      process.nextTick(() => this.destroy(err));
      return this;
    }
    return connect.apply(this, args);
  };

  syncBuiltinESMExports();
}

// Sending to a web address somebody typed: which addresses may be used, and
// the one call that sends to them. A ladder's "Send to a web address" step
// (ext/ladders/webhook.js) is the first caller; what is sent, and how it is
// signed, are the caller's.
//
// The address is typed by the desk, so it is treated as hostile to the
// server's own network: https only, no name and password in it, never an
// address inside a private network — checked on the words when it is saved,
// and again each time it is sent to, after the name is looked up: the call
// then goes to the very address that was checked (a name can't answer
// "public" to the check and "inside" to the call), a redirect is never
// followed, and only the answer's number is read, never its words.
//
// node:http(s), not fetch: fetch can't be told which address to connect to.
// So the two guards fetch has are asked here by hand: no call from inside a
// write (lib/outside.js), and none at all on the demo (lib/demoguard.js).
//
// A leaf file: it imports nothing from a feature (server/ext).
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { inWrite } from './events.js';
import { OUTSIDE_IN_WRITE } from './outside.js';
import { demoOn, refuseOutside } from './demoguard.js';

export const HOOK_TIMEOUT_MS = 5000;
// Tests wait out an address that never answers in a fraction of that.
let hookTimeoutMs = HOOK_TIMEOUT_MS;
export const _setTimeoutForTest = (ms) => { hookTimeoutMs = ms || HOOK_TIMEOUT_MS; };
const LOOKUP_MS = 3000;
// A caller's stand-in for the address (tests only: a receiver on this
// machine that is handed every message instead), without a closing slash.
const baseOf = (standIn) => String(standIn || '').trim().replace(/\/+$/, '');

// ── Which addresses ──

// Not public: this network, private ranges, carrier NAT, loopback,
// link-local (where a cloud keeps its metadata), documentation and test
// ranges, multicast, reserved.
const inside4 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) inside4.addSubnet(net, bits, 'ipv4');
// IPv6: only the global range (2000::/3) is public — so not loopback,
// link-local, unique-local, multicast, or an IPv4 address written as IPv6 —
// less the parts of it that tunnel or document.
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
const inside6 = new BlockList();
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) inside6.addSubnet(net, bits, 'ipv6');

export const isPublicAddress = (address) => {
  const a = String(address || '');
  const family = isIP(a);
  if (family === 4) return !inside4.check(a, 'ipv4');
  if (family === 6) return global6.check(a, 'ipv6') && !inside6.check(a, 'ipv6');
  return false;
};

const PRIVATE = 'That address points inside a private network — it can’t be used';
const parse = (typed) => {
  const s = String(typed || '').trim();
  if (!/^https:\/\//i.test(s)) return { why: 'The address must start with https://' };
  let url;
  try { url = new URL(s); } catch { return { why: 'That isn’t a web address' }; }
  if (url.username || url.password) return { why: 'Leave the name and password out of the address' };
  // A written-out address ("https://10.0.0.5/…", in any spelling: the parser
  // reads 0x7f.1 as 127.0.0.1) is checked as it stands.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return isPublicAddress(host) ? { url, host } : { why: PRIVATE };
  if (host === 'localhost' || host.endsWith('.localhost')) return { why: PRIVATE };
  if (!host.replace(/\.$/, '').includes('.')) return { why: 'That isn’t a web address' };
  return { url, host };
};

// Why this address can't be used, from its words alone — or null.
export const addressProblem = (typed) => parse(typed).why || null;

// The address as it is kept: lower-case host, no default port, no #part.
export const cleanAddress = (typed) => {
  const url = new URL(String(typed).trim());
  url.hash = '';
  return url.href;
};

// Every address a name answers with: [{ address, family }].
let resolver = (host) => dns.promises.lookup(host, { all: true });
export const _setResolverForTest = (fn) => { resolver = fn || ((host) => dns.promises.lookup(host, { all: true })); };

class Inside extends Error {}
// A name's addresses, if every one of them is public (one inside answer
// among public ones is still a way in); a written-out address is itself.
const publicAddresses = async (host) => {
  const family = isIP(host);
  // The demo looks no name up (lib/demoguard.js): saving an address there
  // checks its words only, and nothing is ever sent to it.
  if (!family && demoOn()) throw refuseOutside(host, { as: 'web-address' });
  const found = family ? [{ address: host, family }] : await resolver(host);
  if (!found?.length) throw Object.assign(new Error(`no address for ${host}`), { code: 'ENOTFOUND' });
  if (!found.every((a) => isPublicAddress(a.address))) throw new Inside(host);
  return found;
};

const within = (ms, promise) => {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error('no answer'), { code: 'ETIMEDOUT' })), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};

// When an address is saved: why the name behind it can't be used — it
// points inside a private network, or there is no such name — or null. A
// lookup that can't be made just now is not a no: each send looks again.
// With the caller's stand-in set (tests) the words are checked and no name
// is looked up.
export const lookupProblem = async (typed, { standIn } = {}) => {
  const { host, why } = parse(typed);
  if (why) return why;
  if (baseOf(standIn)) return null;
  try {
    await within(LOOKUP_MS, publicAddresses(host));
    return null;
  } catch (e) {
    if (e instanceof Inside) return PRIVATE;
    return e?.code === 'ENOTFOUND' ? `We couldn’t find ${host} — check the address` : null;
  }
};

// ── Sending ──
const pinned = (found) => (hostname, options, cb) => (options?.all ? cb(null, found) : cb(null, found[0].address, found[0].family));

// The caller's headers go as given, but for the ones the connection sets
// for itself: which host, and how long the message is. A caller may hand
// over a function instead: it is asked just before the call, once the
// address has passed its checks (a signature carries the time it was made),
// and is waited for if it answers with a promise (a secret read first).
const CONNECTION_OWN = new Set(['host', 'content-length', 'transfer-encoding', 'connection']);
const callerHeaders = async (headers) => Object.fromEntries(
  Object.entries((typeof headers === 'function' ? await headers() : headers) || {}).filter(([name]) => !CONNECTION_OWN.has(name.toLowerCase())),
);

// One POST; the answer's status, nothing more. agent: false — its own
// connection, closed as soon as the status is in (an endless answer holds
// nothing open).
const post = (to, { body, headers, lookup, signal }) => new Promise((resolve, reject) => {
  const req = (to.protocol === 'https:' ? https : http).request(to, {
    method: 'POST', headers: { ...headers, 'Content-Length': Buffer.byteLength(body) }, lookup, signal, agent: false,
  }, (res) => {
    res.on('error', () => {});
    res.destroy();
    resolve(res.statusCode);
  });
  req.on('error', reject);
  req.end(body);
});

// Send `body` to `url` with the caller's `headers`, once. → { ok: true,
// status } when the address answered 2xx; { ok: false, status } for any
// other answer; { ok: false, why } when it never answered ('timeout'), has
// no such name ('not_found') or couldn't be reached ('unreachable'); and
// { ok: false, final: true, … } when trying again would meet the same wall —
// it answered with a redirect (status: never followed, and the same one
// would come back), it is not an address that may be used (why:
// 'bad_address'), or its name now points inside a private network (why:
// 'private'). On the demo nothing is sent and no name is looked up (why:
// 'demo'; lib/demoguard.js), whatever stand-in the caller names.
//
// From inside a write it throws, as lib/outside.js does: the call would
// hold the campaign's row lock for as long as the address takes to answer.
// A caller queues the send in the write and makes it once that has
// committed.
//
// `standIn` is for tests: the message goes to that receiver instead,
// keeping the typed address's path, and no name is looked up.
export const sendOnce = async ({ url, body, headers, standIn, timeoutMs = hookTimeoutMs }) => {
  if (inWrite()) throw new Error(OUTSIDE_IN_WRITE);
  const { url: target, host, why } = parse(url);
  if (why) return { ok: false, final: true, why: 'bad_address' };
  if (demoOn()) { refuseOutside(host, { as: 'web-address' }); return { ok: false, final: true, why: 'demo' }; }
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const base = baseOf(standIn);
    const to = base ? Object.assign(new URL(base), { pathname: target.pathname, search: target.search }) : target;
    const lookup = base ? undefined : pinned(await within(timeoutMs, publicAddresses(host)));
    const status = await post(to, { body, lookup, signal, headers: await callerHeaders(headers) });
    if (status >= 300 && status < 400) return { ok: false, final: true, status };
    return { ok: status >= 200 && status < 300, status };
  } catch (e) {
    if (e instanceof Inside) return { ok: false, final: true, why: 'private' };
    if (signal.aborted || e?.code === 'ETIMEDOUT') return { ok: false, why: 'timeout' };
    return { ok: false, why: e?.code === 'ENOTFOUND' ? 'not_found' : 'unreachable' };
  }
};

// ── An address that has stopped answering ──
// Every call that waits out its five seconds holds up whoever is next in
// line for the same address — and, once the line is long, the job runner
// and all it has queued: receipts, thank-you emails, other sends. After
// three calls in a row with no answer the address is left alone for five
// minutes: a caller asks silentUntil() first and does not call meanwhile —
// the first call after then finds out for everyone waiting. Any answer at
// all, a 500 too, clears it. Kept in this server's memory: a restart starts
// the count again.
const SILENT_AFTER = 3;
const SILENT_MS = 5 * 60_000;
const SILENT_KEEP = 500;
const silent = new Map(); // address → { misses, until }
export const _silentForTest = silent;
// When an address that has stopped answering may be called again (ms), or
// 0 when it may be called now.
export const silentUntil = (url) => {
  const until = silent.get(url)?.until || 0;
  return until > Date.now() ? until : 0;
};
export const notAnswering = (url) => silentUntil(url) > 0;
const heard = (url, res) => {
  const misses = res.why === 'timeout' ? (silent.get(url)?.misses || 0) + 1 : 0;
  silent.delete(url);
  if (!misses) return res;
  silent.set(url, { misses, until: misses >= SILENT_AFTER ? Date.now() + SILENT_MS : 0 });
  if (silent.size > SILENT_KEEP) silent.delete(silent.keys().next().value);
  return res;
};

// The call itself, and what it says about whether the address answers.
export const send = async (args) => heard(args.url, await sendOnce(args));

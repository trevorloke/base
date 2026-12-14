// What the sign-up desk asks outside base.win's own database (ext/start):
// DNS, whether an address already answers, and Turnstile, whether a person
// sent the form. Each has a stand-in for the tests (nothing there reaches
// real DNS or the internet).
//
//   START_TURNSTILE_SITE_KEY, START_TURNSTILE_SECRET   both, or the check
//       is off (the form shows no box, and nothing is asked)
import { randomBytes } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { setting } from '@base-win/shared/old-names';

// ── DNS ──
const ZONE = 'base.win';
const DNS_MS = 2000;
// Codes that mean "there is no such record", not "couldn't ask".
const NO_RECORD = new Set(['ENOTFOUND', 'ENODATA', 'NXDOMAIN', 'ENOENT']);
const TYPES = ['A', 'AAAA', 'CNAME'];
let stand = null;
let standMs = DNS_MS;
// ask(name, type) → the records (an array), or throws with a DNS code;
// ms: how long to wait (tests only).
export const _setDnsForTest = (ask, { ms = DNS_MS } = {}) => { stand = ask || null; standMs = ask ? ms : DNS_MS; };

const letters = (n) => [...randomBytes(n)].map((b) => String.fromCharCode(97 + (b % 26))).join('');

// Whether <slug>.base.win already answers (an A, AAAA or CNAME record) →
// true or false. First a made-up name of 20 letters is asked: if even that
// answers, every name does (the zone has a wildcard) and DNS can't tell,
// so it isn't counted. No answer within 2 s, or a lookup that fails:
// throws. Never a guess.
export const nameInDns = async (slug) => {
  const resolver = stand ? null : new Resolver({ timeout: DNS_MS, tries: 1 });
  const ask = stand || ((name, type) => resolver.resolve(name, type));
  const answers = async (name) => {
    const found = await Promise.all(TYPES.map(async (type) => {
      try {
        const records = await ask(name, type);
        return Array.isArray(records) && records.length > 0;
      } catch (e) {
        if (NO_RECORD.has(e?.code)) return false;
        throw e;
      }
    }));
    return found.includes(true);
  };
  let timer;
  try {
    const [wildcard, taken] = await Promise.race([
      Promise.all([answers(`${letters(20)}.${ZONE}`), answers(`${slug}.${ZONE}`)]),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('no answer'), { code: 'ETIMEOUT' })), stand ? standMs : DNS_MS); }),
    ]);
    return wildcard ? false : taken;
  } finally {
    clearTimeout(timer);
    resolver?.cancel();
  }
};

// ── Turnstile ──
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_MS = 5000;
let verifyUrl = SITEVERIFY;
export const _setTurnstileForTest = (url) => { verifyUrl = url || SITEVERIFY; };

const keys = () => {
  const site = String(setting('START_TURNSTILE_SITE_KEY') || '').trim();
  const secret = String(setting('START_TURNSTILE_SECRET') || '').trim();
  return site && secret ? { site, secret } : null;
};
// The box's key for the form when the check is on, else null.
export const turnstileSiteKey = () => keys()?.site || null;
export const turnstileOn = () => Boolean(keys());

// Whether Turnstile says the form's answer came from a person. No answer
// in 5 s, or any trouble asking: no.
export const personSaid = async (token, ip) => {
  const k = keys();
  if (!k || typeof token !== 'string' || !token || token.length > 2048) return false;
  const body = new URLSearchParams({ secret: k.secret, response: token });
  if (ip && ip !== 'local') body.set('remoteip', ip);
  try {
    const res = await fetch(verifyUrl, { method: 'POST', body, signal: AbortSignal.timeout(TURNSTILE_MS) });
    const said = await res.json().catch(() => null);
    return said?.success === true;
  } catch {
    return false;
  }
};

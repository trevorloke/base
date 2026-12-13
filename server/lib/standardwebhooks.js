// Standard Webhooks (standardwebhooks.com): the signature most webhook
// tools already know how to check. Resend's delivery events arrive signed
// this way (by Svix, under svix-* names; lib/mail/resend.js checks them
// with this file). Nothing base.win sends carries it yet.
//
//   webhook-id:        the message's own id, the same on every retry
//   webhook-timestamp: <seconds>, the time of this try
//   webhook-signature: v1,<base64 HMAC-SHA256 of "<id>.<timestamp>.<raw body>">[ v1,…]
//
// The key is the bytes of the secret: whsec_<base64>. One signature per
// secret, a space between, so a secret can be rolled: for a while both are
// sent, and a receiver holding either one finds its own.
//
// Checked over the exact bytes received, in constant time, against every
// secret given; a timestamp more than five minutes from now (either way) is
// refused, so a captured request can't be replayed later.
//
// A body is text or bytes, a secret is text, an id is one word a header can
// carry. Anything else is never guessed at: signing throws, checking says no.
//
// The other signature base.win knows (t=…,v1=<hex>, what Stripe sends and
// what a ladder step puts in Base-Signature) is lib/signature.js.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const TOLERANCE_S = 300;
const PREFIX = 'whsec_';
// What the standard asks of a secret: 24 to 64 bytes.
const SECRET_MIN = 24;
const SECRET_MAX = 64;

// The body's bytes: text as UTF-8, bytes as they are. Anything else (an
// object not yet written out, nothing at all) is no body: null, never the
// words it would make as text.
const bytes = (raw) => (typeof raw === 'string' ? Buffer.from(raw, 'utf8') : raw instanceof Uint8Array ? raw : null);
const listOf = (secrets) => (Array.isArray(secrets) ? secrets : secrets == null ? [] : [secrets]);
// The secret's bytes: what follows whsec_, read as base64. A secret is text;
// anything else (a list in a list, an answer nobody waited for) has no bytes.
const keyOf = (secret) => {
  if (typeof secret !== 'string') return Buffer.alloc(0);
  const s = secret.trim();
  return Buffer.from(s.startsWith(PREFIX) ? s.slice(PREFIX.length) : s, 'base64');
};
const mac = (key, id, t, body) => createHmac('sha256', key).update(`${id}.${t}.`).update(body).digest();
const seconds = (t) => (typeof t === 'string' || typeof t === 'number') && /^\d{1,12}$/.test(String(t));
// An id is one word of plain characters: what a header carries unchanged.
const ID_RE = /^[\x21-\x7E]+$/;

// A new secret from random (or derived) bytes, in the form receivers expect.
export const secretFromBytes = (given) => {
  if (!(given instanceof Uint8Array) || given.length < SECRET_MIN || given.length > SECRET_MAX) {
    throw new TypeError(`a webhook secret is made from ${SECRET_MIN} to ${SECRET_MAX} bytes`);
  }
  return `${PREFIX}${Buffer.from(given).toString('base64')}`;
};

// The three headers for these bytes. secrets: one, or a list while one is
// rolled to the next (newest first is the custom). id: the message's own,
// kept across retries; t: this try's time, now unless given.
// A body that isn't text or bytes, a missing id, a time that isn't whole
// seconds or a secret with no bytes in it is the caller's mistake and throws:
// nothing leaves half signed.
export const sign = (raw, secrets, { id, t = Math.floor(Date.now() / 1000) } = {}) => {
  const body = bytes(raw);
  if (!body) throw new TypeError('a signed webhook needs its body (text or bytes)');
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new TypeError('a signed webhook needs an id (one word)');
  if (typeof t === 'string' ? !seconds(t) : !(Number.isInteger(t) && seconds(t))) throw new TypeError('a signed webhook’s time is in whole seconds');
  const keys = listOf(secrets).map(keyOf);
  if (!keys.length || keys.some((k) => !k.length)) throw new TypeError('a signed webhook needs a secret (whsec_…)');
  return {
    'webhook-id': id,
    'webhook-timestamp': String(t),
    'webhook-signature': keys.map((k) => `v1,${mac(k, id, t, body).toString('base64')}`).join(' '),
  };
};

// Were these bytes signed with one of these secrets, within the window?
// given: the three headers' values as { id, timestamp, signature }.
// → { ok: true, t } or { ok: false, why }. Never throws.
// A secret with no bytes in it is no secret: it is never checked against.
// The window holds whatever it is handed: a clock or a width that isn't a
// number refuses, it never lets everything through.
export const verify = (raw, given, secrets, opts) => {
  const { toleranceS = TOLERANCE_S, nowS = Date.now() / 1000 } = opts || {};
  const { id, timestamp: t, signature } = given || {};
  const keys = listOf(secrets).map(keyOf).filter((k) => k.length);
  if (!keys.length) return { ok: false, why: 'no webhook secret is set' };
  if (typeof id !== 'string' || !id) return { ok: false, why: 'no id' };
  if (!seconds(t)) return { ok: false, why: 'no timestamp' };
  const sigs = (typeof signature === 'string' ? signature : '').split(/\s+/).filter((s) => s.startsWith('v1,')).map((s) => Buffer.from(s.slice(3), 'base64'));
  if (!sigs.length) return { ok: false, why: 'no v1 signature' };
  const body = bytes(raw);
  if (!body) return { ok: false, why: 'no body' };
  const inside = typeof nowS === 'number' && typeof toleranceS === 'number' && Math.abs(nowS - Number(t)) <= toleranceS;
  if (!inside) return { ok: false, why: 'too old (or the server clock is wrong)' };
  for (const key of keys) {
    const want = mac(key, id, t, body);
    if (sigs.some((s) => s.length === want.length && timingSafeEqual(s, want))) return { ok: true, t: Number(t) };
  }
  return { ok: false, why: 'signature doesn’t match' };
};

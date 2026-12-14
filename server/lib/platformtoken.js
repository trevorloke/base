// Signed calls from base.win's control centre (ops.base.win) to a server it
// looks after: a token for one request, good for a minute, used once. The
// control centre signs it with its Ed25519 key (PLATFORM_SIGNING_KEY, the
// key that also signs base.win support's entry, lib/entry.js), and this
// server checks it with BASE_PLATFORM_PUBKEY. The prefix says what it is for:
//
//   bw-boot.v1.   a ready server's first set-up (routes/bootstrap.js)
//   bw-ops.v1.    the control centre's calls to base.win's own server
//
//   token = prefix + P + "." + S
//   P = base64url of the payload as compact JSON, with exactly these keys
//       in this order:
//         v      1
//         kid    which key signed it (lib/entry.js kidOf)
//         aud    the receiving server's own origin (lib/entry.js ownOrigin)
//         iat    when it was made, in unix seconds
//         exp    iat + 60
//         nonce  16 random bytes as 22 base64url characters
//         m      the method, in capitals
//         p      the path, without the query
//         q      the raw query without its "?", or "" when there is none
//         b      base64url SHA-256 of the exact body bytes ("" for a GET)
//   S = base64url Ed25519 signature over the ASCII of prefix + P
//
// The token travels in the X-Base-Token header, never in Authorization.
// Its bytes are pinned by a test vector the control centre's signer must
// make byte for byte (server/test/platform-token-vector.json): change
// nothing here without it. Pure checks, then the one table: each nonce is
// kept (platform_nonces), so a token works once.
import { createHash, verify } from 'node:crypto';
import { ownOrigin, parseKeys } from './entry.js';

export const BOOT_PREFIX = 'bw-boot.v1.';
export const OPS_PREFIX = 'bw-ops.v1.';
export const PREFIXES = [BOOT_PREFIX, OPS_PREFIX];
export const TOKEN_HEADER = 'X-Base-Token';
export const LIFE_S = 60;

const KEYS = ['v', 'kid', 'aud', 'iat', 'exp', 'nonce', 'm', 'p', 'q', 'b'];
const SHAPE = /^(?:bw-boot|bw-ops)\.v1\.([A-Za-z0-9_-]{1,3000})\.([A-Za-z0-9_-]{86})$/;
const NONCE = /^[A-Za-z0-9_-]{22}$/;
const SKEW = 30;
const LIFE_MAX = 120;

// The body's bytes, whatever they came as: text is UTF-8.
const bytesOf = (body) => {
  if (body == null) return Buffer.alloc(0);
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  return Buffer.from(String(body), 'utf8');
};
// What b must say for these bytes.
export const bodyHash = (body) => createHash('sha256').update(bytesOf(body)).digest('base64url');

const plain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const inOrder = (o) => {
  const keys = Object.keys(o);
  return keys.length === KEYS.length && keys.every((k, i) => k === KEYS[i]);
};

// → { ok: true, payload } or { ok: false, why }. why is for tests and the
// control centre's own checks; a route answers every failure the same way.
//   prefix   the prefix this route takes (one of PREFIXES)
//   keys     the control centre's public keys (BASE_PLATFORM_PUBKEY)
//   aud      this server's own origin
//   method, path, query, body   the request as it came: the raw query
//            without "?", and the body's exact bytes
export const verifyPlatformToken = (token, {
  prefix, keys = parseKeys(), aud = ownOrigin(), method, path, query = '', body = '', nowMs = Date.now(),
} = {}) => {
  const no = (why) => ({ ok: false, why });
  if (typeof token !== 'string' || token.length > 4096) return no('shape');
  if (!PREFIXES.includes(prefix) || !token.startsWith(prefix)) return no('prefix');
  const m = SHAPE.exec(token);
  if (!m) return no('shape');
  const [, P, S] = m;
  let text;
  let p;
  try { text = Buffer.from(P, 'base64url').toString('utf8'); p = JSON.parse(text); } catch { return no('payload'); }
  // Compact JSON, each key once: the payload is exactly what it reads as,
  // so a key said twice, or spaces between them, is refused.
  if (!plain(p) || !inOrder(p) || p.v !== 1 || JSON.stringify(p) !== text) return no('payload');
  const pick = (keys || []).find((k) => k.kid === p.kid);
  if (!pick) return no('kid');
  let good = false;
  try { good = verify(null, Buffer.from(prefix + P, 'ascii'), pick.key, Buffer.from(S, 'base64url')); } catch { good = false; }
  if (!good) return no('sig');
  // Signed by the control centre from here on; still checked field by field.
  if (typeof aud !== 'string' || !aud || p.aud !== aud) return no('aud');
  if (typeof method !== 'string' || p.m !== method.toUpperCase()) return no('method');
  if (typeof path !== 'string' || p.p !== path) return no('path');
  if (p.q !== String(query ?? '')) return no('query');
  if (p.b !== bodyHash(body)) return no('body');
  const now = Math.floor(nowMs / 1000);
  if (!Number.isInteger(p.iat) || !Number.isInteger(p.exp) || p.exp <= p.iat || p.exp - p.iat > LIFE_MAX
    || p.iat - SKEW > now || now > p.exp + SKEW) return no('time');
  if (typeof p.nonce !== 'string' || !NONCE.test(p.nonce)) return no('nonce');
  return { ok: true, payload: p };
};

// A token works once: true the first time its nonce is seen, false ever
// after. kind says which use it was (boot, ops). A nonce is kept until a
// day after its token ran out, when the token could no longer be used
// anyway; those older ones are cleared at most once an hour.
const SWEEP_MS = 60 * 60_000;
let sweptAt = 0;
export const useNonce = async (db, payload, kind) => {
  if (Date.now() - sweptAt >= SWEEP_MS) {
    sweptAt = Date.now();
    await db.query("delete from platform_nonces where exp < now() - interval '1 day'");
  }
  const r = await db.query(
    `insert into platform_nonces (nonce, kind, exp) values ($1, $2, to_timestamp($3))
     on conflict (nonce) do nothing returning nonce`,
    [payload.nonce, kind, payload.exp],
  );
  return Boolean(r.rows[0]);
};
// Tests only: the next useNonce clears old nonces again.
export const _sweepNoncesNextForTest = () => { sweptAt = 0; };

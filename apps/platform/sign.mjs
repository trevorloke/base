// The token on each of the sign-up runner's calls: to a ready server's
// first set-up (bw-boot.v1.) and to HQ's sign-up desk (bw-ops.v1.). A
// one-minute, single-use token bound to the one request it goes with:
//   token = prefix + P + "." + S
//   P = base64url(JSON of the 10 keys, in order, no whitespace)
//   S = base64url(Ed25519 over the ASCII of prefix + P)
// The keys: v (1), kid, aud (the receiver's own origin), iat, exp (iat +
// 60), nonce (16 random bytes), m, p and q (the method, path and query as
// sent) and b (base64url SHA-256 of the body's bytes). The receiver checks
// it with BASE_PLATFORM_PUBKEY (server/lib/platformtoken.js); the two are
// held to server/test/platform-token-vector.json byte for byte. A token
// is never kept, logged or shown: it goes in the X-Base-Token header of
// the one request it was made for (signed-post.mjs).
import { createHash, randomBytes, sign } from 'node:crypto';
import { privateKeyOf, publicKeyOf, signingValues } from './keys.mjs';
import { audAllowed } from './mint.mjs';
import { cfg } from './config.mjs';

export const PREFIXES = ['bw-boot.v1.', 'bw-ops.v1.'];
export const LIFE_S = 60;
const METHODS = ['GET', 'POST'];
const NONCE_RE = /^[A-Za-z0-9_-]{22}$/;

// b: the SHA-256 of the body's exact bytes, base64url.
export const bodyHash = (body = '') => createHash('sha256').update(Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8')).digest('base64url');

// A token for one request, signed with the first value of PLATFORM_SIGNING_KEY.
// nonce: 16 random bytes, base64url (a test hands in the vector's).
export const signPlatformToken = ({ prefix, aud, method, path, query = '', body = '', nowMs = Date.now(), signingKey = cfg().signingKey, nonce = randomBytes(16).toString('base64url') }) => {
  if (!PREFIXES.includes(prefix)) throw new Error('sign: the prefix is bw-boot.v1. or bw-ops.v1.');
  if (typeof aud !== 'string' || !audAllowed(aud)) throw new Error('sign: the audience must be an https origin');
  if (!METHODS.includes(method)) throw new Error('sign: the method is GET or POST');
  if (typeof path !== 'string' || !/^\/(?!\/)[^?#\s]*$/.test(path)) throw new Error('sign: the path starts with one / and has no query');
  if (typeof query !== 'string' || /^\?|[#\s]/.test(query)) throw new Error('sign: the query is given without its ?');
  if (typeof nonce !== 'string' || !NONCE_RE.test(nonce)) throw new Error('sign: the nonce is 16 bytes, base64url');
  const values = signingValues(signingKey);
  if (!values.length) throw new Error('sign: PLATFORM_SIGNING_KEY is missing or too short');
  const iat = Math.floor(nowMs / 1000);
  const payload = { v: 1, kid: publicKeyOf(values[0]).kid, aud, iat, exp: iat + LIFE_S, nonce, m: method, p: path, q: query, b: bodyHash(body) };
  const P = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const S = sign(null, Buffer.from(prefix + P, 'ascii'), privateKeyOf(values[0])).toString('base64url');
  return `${prefix}${P}.${S}`;
};

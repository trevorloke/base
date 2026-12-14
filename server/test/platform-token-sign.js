// Tests only: signs a platform token (lib/platformtoken.js says the format)
// as base.win's control centre does, from a test signing key. It shares no
// code with the server's check, so the two can be held against each other
// and against platform-token-vector.json, which this file made and the
// control centre's signer must make byte for byte. Imported only under
// server/test (platform-token.test.js checks).
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign } from 'node:crypto';

const PK8 = Buffer.from('302e020100300506032b657004220420', 'hex');
export const LIFE_S = 60;

// The key as the control centre makes it (apps/platform/keys.mjs): the
// Ed25519 seed is SHA-256 of a fixed prefix and the first value of
// PLATFORM_SIGNING_KEY.
const firstOf = (signingKey) => String(signingKey).split(',')[0].trim();
export const seedOf = (signingKey) => createHash('sha256').update(`base.win/platform-signing/v1\n${firstOf(signingKey)}`, 'utf8').digest();
const privateOf = (signingKey) => createPrivateKey({ key: Buffer.concat([PK8, seedOf(signingKey)]), format: 'der', type: 'pkcs8' });
// The public half as BASE_PLATFORM_PUBKEY holds it, and its kid.
export const publicKeyOf = (signingKey) => createPublicKey(privateOf(signingKey)).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
export const kidOfKey = (signingKey) => createHash('sha256').update(Buffer.from(publicKeyOf(signingKey), 'base64url')).digest('hex').slice(0, 8);

const bytesOf = (body) => (body == null ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8'));
export const bodyHashOf = (body) => createHash('sha256').update(bytesOf(body)).digest('base64url');

// A whole payload, signed as given: a test changes one thing, then signs again.
export const signPayload = (signingKey, prefix, payload) => {
  const P = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const S = sign(null, Buffer.from(prefix + P, 'ascii'), privateOf(signingKey)).toString('base64url');
  return `${prefix}${P}.${S}`;
};

// The payload for one request, its keys in their one order.
export const payloadFor = ({ signingKey, aud, method = 'POST', path, query = '', body = '', nowMs = Date.now(), nonce = randomBytes(16).toString('base64url'), life = LIFE_S }) => {
  const iat = Math.floor(nowMs / 1000);
  return { v: 1, kid: kidOfKey(signingKey), aud, iat, exp: iat + life, nonce, m: String(method).toUpperCase(), p: path, q: query, b: bodyHashOf(body) };
};

// → { token, payload } for one request.
export const signRequest = (opts) => {
  const payload = payloadFor(opts);
  return { token: signPayload(opts.signingKey, opts.prefix, payload), payload };
};

// The vector file, made from its inputs alone: the signing key, and for
// each case the prefix, the request, the time and the nonce's 16 bytes.
// platform-token.test.js makes it again and holds it equal to the file.
export const vectorFrom = ({ signingKey, cases }) => ({
  signingKey,
  seedHex: seedOf(signingKey).toString('hex'),
  publicKey: publicKeyOf(signingKey),
  kid: kidOfKey(signingKey),
  cases: cases.map(({ name, prefix, aud, method, path, query, body, nowMs, nonceHex }) => {
    const payload = payloadFor({ signingKey, aud, method, path, query, body, nowMs, nonce: Buffer.from(nonceHex, 'hex').toString('base64url') });
    return {
      name, prefix, aud, method, path, query, body, nowMs, nonceHex,
      payloadJson: JSON.stringify(payload),
      token: signPayload(signingKey, prefix, payload),
    };
  }),
});

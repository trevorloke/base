// Tests only: the receiving side's check of a bw-boot.v1. or bw-ops.v1.
// token (a ready server's set-up, HQ's sign-up desk), written again here
// from the format, so the control centre's tokens are checked by the other
// side's rules and not by the code that made them (as verify-entry.mjs
// does for the desk's entry). Nothing of the server's code is imported.
import { createHash, createPublicKey, verify } from 'node:crypto';

const SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const KEYS = ['v', 'kid', 'aud', 'iat', 'exp', 'nonce', 'm', 'p', 'q', 'b'];

// BASE_PLATFORM_PUBKEY's value → [{ kid, key }].
export const keysOf = (raw) => String(raw || '').split(',').map((s) => s.trim())
  .filter((s) => /^[A-Za-z0-9_-]{43}$/.test(s) && Buffer.from(s, 'base64url').length === 32)
  .map((s) => {
    const rawKey = Buffer.from(s, 'base64url');
    return { kid: createHash('sha256').update(rawKey).digest('hex').slice(0, 8), key: createPublicKey({ key: Buffer.concat([SPKI, rawKey]), format: 'der', type: 'spki' }) };
  });

const hashOf = (body) => createHash('sha256').update(Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''), 'utf8')).digest('base64url');

// → { ok: true, payload } | { ok: false, why }
export const verifyPlatform = (token, { prefix, keys, aud, method, path, query = '', body = '', nowMs = Date.now() }) => {
  const no = (why) => ({ ok: false, why });
  if (typeof token !== 'string' || token.length > 4096 || !token.startsWith(prefix)) return no('shape');
  const m = /^([A-Za-z0-9_-]{1,3000})\.([A-Za-z0-9_-]{86})$/.exec(token.slice(prefix.length));
  if (!m) return no('shape');
  const json = Buffer.from(m[1], 'base64url').toString('utf8');
  let p;
  try { p = JSON.parse(json); } catch { return no('payload'); }
  if (!p || typeof p !== 'object' || Array.isArray(p) || JSON.stringify(Object.keys(p)) !== JSON.stringify(KEYS) || p.v !== 1) return no('payload');
  if (JSON.stringify(p) !== json) return no('payload');
  const k = keys.find((x) => x.kid === p.kid);
  if (!k) return no('kid');
  if (!verify(null, Buffer.from(prefix + m[1], 'ascii'), k.key, Buffer.from(m[2], 'base64url'))) return no('sig');
  if (p.aud !== aud) return no('aud');
  if (p.m !== method) return no('method');
  if (p.p !== path) return no('path');
  if (p.q !== query) return no('query');
  if (p.b !== hashOf(body)) return no('body');
  const now = Math.floor(nowMs / 1000);
  if (!Number.isInteger(p.iat) || !Number.isInteger(p.exp) || p.exp <= p.iat || p.exp - p.iat > 120 || p.iat > now + 30 || now > p.exp + 30) return no('time');
  if (typeof p.nonce !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(p.nonce)) return no('nonce');
  return { ok: true, payload: p };
};

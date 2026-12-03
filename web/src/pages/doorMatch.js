// The door's matching on the phone (pages/Door.jsx, server/ext/gatherings/
// door.js): what was scanned or typed, turned into the hashes the kept copy
// holds, so a code finds its place with no signal.
//
//   shortOf(typed)        'abc 2de' → 'ABC2DE', or null (6 of the short
//                         codes' letters and digits: no 0, O, 1 or I)
//   codeOfScan(text)      a QR's text (the place's /k/<code> address, or the
//                         code alone) → the 22-character code, or null
//   shortKey(gid, short)  the kept copy's `s` for a short code
//   codeKey(code)         the kept copy's `q` for a place's own code
//   findIn(tickets, { s } | { q })  the kept row, or null
//
// The same sums as the server's (shortHash, the code's sha256 cut to 16),
// through the browser's own SubtleCrypto (a secure page: https or localhost).
const SHORT_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
const CODE_RE = /^[A-Za-z0-9_-]{22}$/;

export const shortOf = (typed) => {
  const s = String(typed ?? '').toUpperCase().replace(/[\s-]/g, '');
  return SHORT_RE.test(s) ? s : null;
};

export const codeOfScan = (text) => {
  const raw = String(text ?? '').trim();
  if (CODE_RE.test(raw)) return raw;
  const m = /\/k\/([A-Za-z0-9_-]{22})(?:[/?#]|$)/.exec(raw);
  return m ? m[1] : null;
};

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (text) => hex(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

export const shortKey = async (gatheringId, short) => (await sha256(`${gatheringId}:${String(short).toUpperCase()}`)).slice(0, 16);
export const codeKey = async (code) => (await sha256(code)).slice(0, 16);

export const findIn = (tickets, { s = null, q = null } = {}) => (tickets || []).find((t) => (s && t.s === s) || (q && t.q === q)) || null;

// What a scan or a typed code is: { kind: 'code', code } | { kind: 'short',
// short } | null.
export const readCode = (text) => {
  const code = codeOfScan(text);
  if (code) return { kind: 'code', code };
  const short = shortOf(text);
  return short ? { kind: 'short', short } : null;
};

// The kept row for a scan or typed code (null: not on this phone's list).
export const matchCode = async (gatheringId, tickets, text) => {
  const r = readCode(text);
  if (!r) return null;
  return r.kind === 'code' ? findIn(tickets, { q: await codeKey(r.code) }) : findIn(tickets, { s: await shortKey(gatheringId, r.short) });
};

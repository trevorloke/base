// Passkeys (build plan WP-02: "passkeys first, codes as backup"). A passkey
// is a key pair made on the person's phone or laptop; base.win keeps only
// the public half. Signing in with one needs the device and its unlock (a
// face, a fingerprint or the device's PIN), so it stands in for both the
// password and the two-step code. The checks themselves are
// @simplewebauthn/server's; this file holds what base.win keeps and asks.
//
// What a passkey is tied to: the web address it was made at (its origin and
// that origin's host, the "relying party"). The browser writes the true
// origin into what it signs, so a passkey made at imaginesurrey.base.win
// works only there, and the check at sign-in expects the very origin the
// passkey was made at — never one a request claims.
//
//   PASSKEY_SQL                 passkeys, passkey_tickets
//   originOf(header)            the browser's Origin → { origin, rpID } or null
//   newTicket(q, {...})         a challenge kept for 5 minutes → the ticket to send back
//   peekTicket / spendTicket    read one (for the slow check) / use it up (once)
//   passkeysOf(db, userId)      the person's own, as the Profile lists them
//   toCredential(row)           a kept row → what the check reads
//
// Nothing here goes on the event log or in the export: they are sign-ins.
import { createHash, randomBytes } from 'node:crypto';

export const PASSKEY_SQL = `
create table if not exists passkeys (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  credential_id text not null unique,
  public_key text not null,
  counter bigint not null default 0,
  transports jsonb not null default '[]',
  rp_id text not null,
  origin text not null,
  name text not null,
  backed_up boolean not null default false,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists passkeys_user_idx on passkeys (user_id);

create table if not exists passkey_tickets (
  token_hash text primary key,
  kind text not null check (kind in ('add', 'signin')),
  user_id uuid references users(id) on delete cascade,
  challenge text not null,
  origin text not null,
  rp_id text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
`;

export const TICKET_MINUTES = 5;
// A person keeps up to this many: a phone, a laptop, a key on the keychain…
export const MAX_PASSKEYS = 10;
export const NAME_MAX = 60;

const hash = (t) => createHash('sha256').update(String(t)).digest('hex');
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

// The browser's Origin header → the origin and its host, or null for one a
// passkey can't belong to: anything but https, except a computer's own
// address (http://localhost) while building and testing.
export const originOf = (header) => {
  if (!header || typeof header !== 'string' || header.length > 300) return null;
  let u;
  try { u = new URL(header); } catch { return null; }
  if (u.origin !== header.replace(/\/$/, '')) return null;
  const host = u.hostname.toLowerCase();
  if (u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL.has(host))) return { origin: u.origin, rpID: host.replace(/^\[|\]$/g, '') };
  return null;
};

export const newTicket = async (q, { kind, userId = null, challenge, origin, rpID }) => {
  const token = randomBytes(24).toString('base64url');
  await q.query("delete from passkey_tickets where expires_at < now()");
  await q.query(
    `insert into passkey_tickets (token_hash, kind, user_id, challenge, origin, rp_id, expires_at)
     values ($1, $2, $3, $4, $5, $6, now() + interval '${TICKET_MINUTES} minutes')`,
    [hash(token), kind, userId, challenge, origin, rpID],
  );
  return token;
};

const TICKET_RE = /^[A-Za-z0-9_-]{32}$/;
export const peekTicket = async (q, token, kind) => {
  if (!TICKET_RE.test(String(token || ''))) return null;
  return (await q.query(
    'select * from passkey_tickets where token_hash = $1 and kind = $2 and expires_at > now()',
    [hash(token), kind],
  )).rows[0] || null;
};
// Used up: true only for the one request that took it.
export const spendTicket = async (q, token) => (await q.query(
  'delete from passkey_tickets where token_hash = $1 and expires_at > now()', [hash(token)],
)).affectedRows === 1;

export const passkeysOf = async (db, userId) => (await db.query(
  `select id, name, created_at, last_used_at, backed_up, rp_id from passkeys where user_id = $1 order by created_at`,
  [userId],
)).rows;

const parseJ = (v, d) => (typeof v === 'string' ? JSON.parse(v) : (v ?? d));
export const toCredential = (row) => ({
  id: row.credential_id,
  publicKey: new Uint8Array(Buffer.from(row.public_key, 'base64url')),
  counter: Number(row.counter),
  transports: parseJ(row.transports, []),
});

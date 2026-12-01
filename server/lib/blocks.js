// "Never contact this address or number again", kept after the person's
// record is gone (ext/deletepeople). A block holds a fingerprint of the
// address or number, keyed by a value only this campaign's database has
// (contact_block_keys.salt, never exported): it can be matched, not read.
//
//   contact_blocks (workspace_id, channel, key_hash, reason, …)
//     channel   email · text · call
//     reason    tag             a do-not tag on the record
//               asked           the manager's "also never contact" tick
//               asked_to_stop   "please stop texting me", in words
//               left_media      left the media list by its own link
//                               (holds for press releases only, as before)
//               no_text_consent said no to texts on a website form (holds
//                               for a ladder's texts only, as before)
//
// lib/reach.js reads it as one more reason per channel, a website form holds
// a ticked box for it as it does for a do-not tag (ext/site/consent.js), and
// CallHub's do-not-call list counts it (ext/callhub/people.js). Only the
// person can lift a block: their own yes from their signed link (email),
// START by text (text). Nothing lifts a call block. A block that holds for
// one sender is widened by a later reason that holds for all, never the
// other way.
import { createHash, randomBytes } from 'node:crypto';

export const BLOCK_CHANNELS = ['email', 'text', 'call'];
// A reason that holds for one sender only; every other holds for all.
const ONLY_FOR = { left_media: 'press', no_text_consent: 'ladder' };
export const NARROW = Object.keys(ONLY_FOR);
export const isNarrow = (reason) => reason in ONLY_FOR;
const NARROW_SQL = NARROW.map((r) => `'${r}'`).join(', ');

export const emailBlockKey = (email) => String(email ?? '').trim().toLowerCase();
// The last ten digits of a number as typed, its extension dropped: the same
// reading as lib/reach.js last10().
export const phoneBlockKey = (phone) => String(phone ?? '').replace(/\s*(ext\.?|x|#).*$/i, '').replace(/\D/g, '').slice(-10);
export const blockKey = (channel, value) => (channel === 'email' ? emailBlockKey(value) : phoneBlockKey(value));

export const blockHash = (salt, key) => createHash('sha256').update(`${salt}|${key}`).digest('hex');

export const blockSalt = async (q, ws, { make = false } = {}) => {
  const cur = (await q.query('select salt from contact_block_keys where workspace_id = $1', [ws])).rows[0];
  if (cur || !make) return cur?.salt || null;
  await q.query('insert into contact_block_keys (workspace_id, salt) values ($1, $2) on conflict (workspace_id) do nothing', [ws, randomBytes(24).toString('hex')]);
  return (await q.query('select salt from contact_block_keys where workspace_id = $1', [ws])).rows[0].salt;
};

// Write one block (a second for the same address and channel keeps the
// first; one that had been lifted stands again; one that held for one sender
// only is widened by a reason that holds for all). Answers whether it wrote.
export const writeBlock = async (tx, ws, salt, { channel, value, reason, eraseId = null }) => {
  const key = blockKey(channel, value);
  if (!key || (channel !== 'email' && key.length < 7)) return false;
  const r = await tx.query(
    `insert into contact_blocks (id, workspace_id, channel, key_hash, reason, erase_id)
     values (gen_random_uuid(), $1, $2, $3, $4, $5)
     on conflict (workspace_id, channel, key_hash) do update set lifted_at = null, reason = excluded.reason, since = now(), erase_id = excluded.erase_id
       where contact_blocks.lifted_at is not null
          or (contact_blocks.reason in (${NARROW_SQL}) and excluded.reason not in (${NARROW_SQL}))
     returning 1`,
    [ws, channel, blockHash(salt, key), reason, eraseId],
  );
  return r.rows.length > 0;
};

// The person's own yes: the block on that channel is lifted. By default the
// reasons that hold for every sender; { reason } lifts that one only (a
// form's yes to texts answers an earlier no on a form, nothing wider).
export const liftBlocks = async (tx, ws, channel, value, { reason = null } = {}) => {
  const key = blockKey(channel, value);
  if (!key) return 0;
  const salt = await blockSalt(tx, ws);
  if (!salt) return 0;
  return (await tx.query(
    `update contact_blocks set lifted_at = now() where workspace_id = $1 and channel = $2 and key_hash = $3 and lifted_at is null
        and ${reason ? 'reason = $4' : `reason not in (${NARROW_SQL})`} returning 1`,
    [ws, channel, blockHash(salt, key), ...(reason ? [reason] : [])],
  )).rows.length;
};

// Does a block that holds for every sender stand for this address or number?
export const isBlocked = async (q, ws, channel, value) => {
  const key = blockKey(channel, value);
  if (!key) return false;
  const salt = await blockSalt(q, ws);
  if (!salt) return false;
  return (await q.query(
    `select 1 from contact_blocks where workspace_id = $1 and channel = $2 and key_hash = $3 and lifted_at is null and reason not in (${NARROW_SQL}) limit 1`,
    [ws, channel, blockHash(salt, key)],
  )).rows.length > 0;
};

// The numbers among these (or, with none given, among everyone on file and
// CallHub's own list) that a block holds for every sender: [{ phone,
// channel }], channel call or text. A block is a fingerprint, so it can only
// be asked of a number someone still has. A campaign with no such block pays
// one look-up.
export const blockedNumbers = async (q, ws, phones = null) => {
  const live = `b.workspace_id = $1 and b.channel in ('call', 'text') and b.lifted_at is null and b.reason not in (${NARROW_SQL})`;
  if (!(await q.query(`select 1 from contact_blocks b where ${live} limit 1`, [ws])).rows.length) return [];
  const from = phones
    ? 'select distinct x as phone from unnest($2::text[]) x'
    : `select distinct phone from (select phone from persons where workspace_id = $1 and deleted_at is null and coalesce(phone, '') <> ''
         union all select phone from callhub_dnc where workspace_id = $1) y`;
  return (await q.query(
    `select n.phone, b.channel from (${from}) n
       join contact_blocks b on ${live}
        and b.key_hash = encode(sha256(convert_to((select k.salt from contact_block_keys k where k.workspace_id = $1) || '|'
              || right(regexp_replace(regexp_replace(n.phone, '\\s*(ext\\.?|x|#).*$', '', 'i'), '\\D', '', 'g'), 10), 'UTF8')), 'hex')`,
    phones ? [ws, phones] : [ws],
  )).rows;
};

// SQL, true when a block stands for this row on this channel for this
// sender. keySql: the row's address or number, already folded as the key is
// (lower-case address; last ten digits). A campaign with no block on the
// channel pays one look-up, not a fingerprint per row.
export const blockedSql = (channel, ws, keySql, sender) => {
  const live = `b.workspace_id = ${ws} and b.channel = '${channel}' and b.lifted_at is null`;
  const scoped = Object.entries(ONLY_FOR).filter(([, s]) => s !== sender).map(([r]) => `'${r}'`);
  return `(case when exists (select 1 from contact_blocks b where ${live})
    then exists (select 1 from contact_blocks b where ${live}${scoped.length ? ` and b.reason not in (${scoped.join(', ')})` : ''}
      and b.key_hash = encode(sha256(convert_to((select k.salt from contact_block_keys k where k.workspace_id = ${ws}) || '|' || ${keySql}, 'UTF8')), 'hex'))
    else false end)`;
};

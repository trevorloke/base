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
// lib/reach.js reads it as one more reason per channel. Only the person can
// lift a block: their own yes on the website (email), START by text (text).
import { createHash, randomBytes } from 'node:crypto';

export const BLOCK_CHANNELS = ['email', 'text', 'call'];
// A reason that holds for one sender only; every other holds for all.
const ONLY_FOR = { left_media: 'press', no_text_consent: 'ladder' };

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
// first; one that had been lifted stands again). Answers whether it wrote.
export const writeBlock = async (tx, ws, salt, { channel, value, reason, eraseId = null }) => {
  const key = blockKey(channel, value);
  if (!key || (channel !== 'email' && key.length < 7)) return false;
  const r = await tx.query(
    `insert into contact_blocks (id, workspace_id, channel, key_hash, reason, erase_id)
     values (gen_random_uuid(), $1, $2, $3, $4, $5)
     on conflict (workspace_id, channel, key_hash) do update set lifted_at = null, reason = excluded.reason, since = now(), erase_id = excluded.erase_id
       where contact_blocks.lifted_at is not null
     returning 1`,
    [ws, channel, blockHash(salt, key), reason, eraseId],
  );
  return r.rows.length > 0;
};

// The person's own yes: the block on that channel is lifted.
export const liftBlocks = async (tx, ws, channel, value) => {
  const key = blockKey(channel, value);
  if (!key) return 0;
  const salt = await blockSalt(tx, ws);
  if (!salt) return 0;
  return (await tx.query(
    'update contact_blocks set lifted_at = now() where workspace_id = $1 and channel = $2 and key_hash = $3 and lifted_at is null returning 1',
    [ws, channel, blockHash(salt, key)],
  )).rows.length;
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

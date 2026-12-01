// The newsletter list's hold: a row that says "unsubscribed" for an address
// that was never on the list, written when that address says no — by
// base.win's own unsubscribe link at the foot of a list email (/bu) or a
// ladder email (/lu), or by the campaign's website (ext/intake/consent.js).
// The list is keyed by address, so the row speaks for whoever has the
// address afterwards: a record imported, made at the desk, or signed up by
// a form later gets no list email (lib/reach.js), the desk's Add answers
// "only they can rejoin" (actions/field.js), and no form puts it back on
// the list. Only the person's own sign-up does.
// The row is unsubscribed from the write that makes it: unsubscribed_at is
// that write's now() (its created_at) or the earlier time a website gives
// (never later than the write),
// which is how the Subscribers report (ext/reports/rows.js) tells a hold
// from someone who joined and left.
// Inside the caller's write. A row already there (on the list, off it, or
// written a moment ago by a second click) is left as it is. → the new
// row's id, or null when there already was one.
import { newId } from './events.js';

export const holdOffList = async (tx, ws, email, { source, said = source, at = null }, emit) => {
  const id = newId();
  const made = (await tx.query(
    `insert into subscriptions (id, workspace_id, email, status, source, unsubscribed_at)
     values ($1, $2, $3, 'unsubscribed', $4, least(coalesce($5::timestamptz, now()), now()))
     on conflict (workspace_id, email) do nothing returning id`,
    [id, ws, email, source, at],
  )).rows[0];
  if (!made) return null;
  emit('subscription', id, 'create', { email, status: 'unsubscribed', source: said });
  return id;
};

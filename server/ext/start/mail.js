// The sign-up desk's emails (ext/start), sent only where this server can
// send email (lib/notify.js emailConfigured) and never on the demo (the
// desk is off there, and sendEmail sends nothing there either):
//
//   to the applicant   when the control centre reports their server set
//                      up: the link to set their password, as /link
//                      gives it (words.js readyEmail). Once for each link:
//                      a report that brings a new link sends it, saying it
//                      replaces the one before. The sender's idempotency
//                      key is start-ready-<id>-<a mark of that link>, so
//                      the same report again sends nothing more.
//   to the owner       START_NOTIFY_TO (one address, or several with
//                      commas), when set: a sign-up was paid, held for
//                      review, stopped with a problem, or set up. Only its
//                      address, its organization's name, its kind and its
//                      state (words.js noticeEmail), never the applicant's
//                      name, email or phone. And about the list as a
//                      whole: that it has passed ten sign-ups, or is full
//                      (words.js listEmail), one of each kind in a day at
//                      the most, with nothing about anyone on it.
//
// Each email goes after the answer that caused it, so a slow sender never
// holds up the applicant's progress page or the control centre's call. A
// failure is said in the log by the sign-up's address and the sender's
// status alone: never a link, a token or an email address.
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { setting } from '@base-win/shared/old-names';
import { emailConfigured, sendEmail } from '../../lib/notify.js';
import { LIST_NOTICES, NOTICE_STATES, listEmail, noticeEmail, readyEmail } from './words.js';

// Sends still on their way; tests wait for them (_mailSettledForTest).
const pending = new Set();
const inBackground = (work) => {
  const p = Promise.resolve().then(work).catch(() => null).finally(() => pending.delete(p));
  pending.add(p);
  return p;
};
export const _mailSettledForTest = () => Promise.allSettled([...pending]);

const said = (what, slug, r) => {
  if (!r?.sent) console.error(`start: the ${what} for ${slug}.base.win wasn't sent (${r?.status || 'failed'})`);
};

// ── To the applicant ──
// What the link opens (words.js readyEmail), as store.js linkOrigin picks it.
export const linkWhere = (row) => (row.live_at ? 'live' : row.temp_origin ? 'temporary' : 'connecting');

// The mark of one link in the sender's key: the same link, the same key.
export const linkMark = (token) => createHash('sha256').update(String(token)).digest('hex').slice(0, 16);

// row: the sign-up as saved, its link just sealed; url: that link, as
// /link gives it; token: the link's own token; again: a link was sent
// before, and this one replaces it. → the send on its way, or null when
// this server can't send email.
export const sendReady = (row, url, { token, again = false } = {}) => {
  if (!emailConfigured()) return null;
  const words = readyEmail({ name: row.name, orgName: row.org_name, slug: row.slug, url, where: linkWhere(row), again });
  return inBackground(async () => said('ready email', row.slug, await sendEmail({ essential: true,
    to: row.email, subject: words.subject, text: words.text, idempotencyKey: `start-ready-${row.id}-${linkMark(token ?? url)}`,
  })));
};

// ── To the owner ──
const emailOk = z.email().max(254);
// START_NOTIFY_TO's addresses, at most five.
export const ownerAddresses = () => [...new Set(String(setting('START_NOTIFY_TO') || '')
  .split(/[\s,;]+/).map((a) => a.trim().toLowerCase()).filter((a) => a && emailOk.safeParse(a).success))].slice(0, 5);

// One notice to each address: the sign-up moved to `state` (one of
// NOTICE_STATES) at `at`. → the sends on their way, or null when there is
// no one to tell or no way to send.
export const tellOwner = (row, state, at = Date.now()) => {
  const to = ownerAddresses();
  if (!NOTICE_STATES.includes(state) || !to.length || !emailConfigured()) return null;
  const words = noticeEmail({ slug: row.slug, orgName: row.org_name, kind: row.kind, state });
  const when = new Date(at).getTime();
  return inBackground(() => Promise.all(to.map(async (address) => said(`${state} notice`, row.slug, await sendEmail({ essential: true,
    to: address, subject: words.subject, text: words.text,
    // One send per address for this move: a sender that saw it once never sends it twice.
    idempotencyKey: `start-notice-${row.id}-${state}-${when}-${createHash('sha256').update(address).digest('hex').slice(0, 8)}`,
  })))));
};

// One notice to each address about the list as a whole: kind is one of
// LIST_NOTICES; tell and max are the list's two numbers (store.js
// WAITLIST_TELL, WAITLIST_MAX); at is when it happened. One of a kind in a
// day: the key names the kind and the day, and the words never change, so
// a sender that saw it once that day sends nothing more. → the sends on
// their way, or null.
export const tellOwnerOfList = (kind, { tell, max, at = Date.now() }) => {
  const to = ownerAddresses();
  if (!LIST_NOTICES.includes(kind) || !to.length || !emailConfigured()) return null;
  const words = listEmail({ kind, tell, max });
  const day = new Date(at).toISOString().slice(0, 10);
  return inBackground(() => Promise.all(to.map(async (address) => {
    const r = await sendEmail({ essential: true,
      to: address, subject: words.subject, text: words.text,
      idempotencyKey: `start-list-${kind}-${day}-${createHash('sha256').update(address).digest('hex').slice(0, 8)}`,
    });
    if (!r?.sent) console.error(`start: the waitlist notice (${kind}) wasn't sent (${r?.status || 'failed'})`);
  })));
};

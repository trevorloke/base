// The codes a ticket carries (EVENTS spec 4.9, 4.12).
//
//   orderCode()    22 random URL-safe characters: the buyer's link to their
//                  order (/t/<code>). Stored only as hashToken(code).
//   seatCode(orderCode, ticketId)  22 more: one ticket's own link
//                  (/k/<code>), the QR's — worked out from the order's code,
//                  so the order page (/t/<order code>) can show every
//                  place's QR while only hashes are stored, and a ticket's
//                  code never leads back to its order. A new order code (the
//                  ticket email, sent again) makes new ticket codes too.
//   shortCode()    6 characters from an alphabet with no 0, O, 1 or I: typed
//                  at the door. Unique within one event (freeShortCode).
// Nothing here is ever written into the event log.
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { hashToken } from '../voted/posts.js';

export { hashToken };
export const SHORT_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const SHORT_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
export const orderCode = () => randomBytes(16).toString('base64url');
export const ticketCode = () => randomBytes(16).toString('base64url');
export const seatCode = (orderCode, ticketId) => createHmac('sha256', String(orderCode)).update(`seat:${ticketId}`).digest('base64url').slice(0, 22);
export const CODE_RE = /^[A-Za-z0-9_-]{22}$/;
// The order's own calendar link (/t/<code>.ics, Part D): worked out from the
// order's code like a place's, kept hashed (ticket_orders.cal_hash), and
// never leading back to the order — a calendar app that keeps the link can
// read the event, nothing else.
export const calCode = (orderCode) => createHmac('sha256', String(orderCode)).update('calendar').digest('base64url').slice(0, 22);
export const shortCode = () => Array.from({ length: 6 }, () => SHORT_ALPHABET[randomInt(SHORT_ALPHABET.length)]).join('');

// A short code no other ticket of this event has. `taken`: codes already
// handed out in this same write.
export const freeShortCode = async (q, ws, gatheringId, taken = new Set()) => {
  for (let i = 0; i < 50; i += 1) {
    const c = shortCode();
    if (taken.has(c)) continue;
    const hit = (await q.query('select 1 from tickets where workspace_id = $1 and gathering_id = $2 and short_code = $3', [ws, gatheringId, c])).rows[0];
    if (!hit) { taken.add(c); return c; }
  }
  throw new Error('no free short code');
};

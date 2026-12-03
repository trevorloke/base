// Events and tickets (EVENTS spec): a campaign runs its galas, town halls,
// house parties and the like in base.win — an event page for a shift,
// free RSVPs as tickets, room kept, guests renamed or cancelled, the event
// called off with everyone told. Paid tickets, the door and the public
// pages are later parts.
//
// Off for every campaign until a manager turns it on (settings.gatherings,
// as ext/deletepeople's switch). While off, every route and action below
// answers 404, even for a manager — except GET /gatherings/switch — the
// website's RSVP books shifts as it always has, and no job writes anything.
//
//   sql.js       gatherings, ticket_types, ticket_orders, tickets; and
//                shifts.gathering_id, shift_notices.ticket_id
//   switch.js    workspace.gatherings { on } (managers; support only off)
//   actions.js   gathering.create · .edit · .publish · .cancel (managers) ·
//                .remove (managers) · .crew; ticket.type.save · .type.stop ·
//                .order.free · .attendee.set · .cancel · .order.cancel ·
//                .tellAll — the desk, or anyone given the Events area
//   issue.js     an event as read, and the one way tickets are made
//   capacity.js  seats held, and whether more can be sold
//   codes.js     order, ticket and short codes (hashes only are stored)
//   guards.js    shift.delete / shift.update / series guards for an event's shift
//   bookings.js  the shift's own bookings on an event's shift are places
//                (assign, "Count me in", back on; dropping out frees one),
//                and what changed while the switch was off is caught up
//   forget.js    when needs are cleared, queued with the first need
//   api.js       GET /gatherings/switch · /gatherings · /gatherings/shift/:id ·
//                /gatherings/:id · /:id/attendees · /:id/attendees.csv
//   jobs.js      gathering.forgetNeeds (needs cleared after the event);
//                gathering.ticketEmail (email.js)
//   door.js      the door (Part B): GET /gatherings/:id/door · /:id/find;
//                ticket.checkin · .checkin.undo · .walkin · .walkinNote ·
//                .person.take; gathering.walkin.resolve · .conflict.seen —
//                the Events area, or the event's crew on the day
//   email.js     the ticket email: the order's link, each place's QR, .ics
//   words.js     the words it answers with
//   sums.js      the money in an order (Part C): price, fair value, the
//                contribution part — pure
//   money.js     paid tickets (Part C, behind settings.ticketsPaid too):
//                the website's checkout, holds, the webhook's ticket branch,
//                refunds asked for, ticket.order.refund · .order.record
//                (the treasurer or a manager), contributions.csv's rows;
//                gathering.releaseHold (a hold's end)
//   Part D, the gala set (spec 4.19), behind the same switch:
//   seating.js   tables, seats, ticket.seat, "Seat everyone else"
//   waitlist.js  the waiting list, its offers and claim links
//   promos.js    promo and member codes, extras (paid parts behind the paid
//                switch)
//   hosts.js     a house party's host and their own link (/h/<code>)
//   followup.js  closing an event (no-shows) and the desk's follow-up
//   api.js also  GET /:id/seating · /:id/waitlist · /:id/dashboard
// Elsewhere: ext/site/forms.js (an RSVP to an event's shift is a ticket),
// ext/site/loaders.js and calendar.js (its spots left; a house party's
// address left off), ext/schedule/tell.js (reminders and "Tell everyone
// with a ticket", the follow-up, an event's text reminders; nothing while
// off), ext/ladders (event triggers), ext/timeline (an event on a person's
// History), server/actions/field.js
// (the guards and bookings), lib/perms.js (the Events area, shown only while
// on), ext/admin/api.js, ext/deletepeople/registry.js and erase.js.
//
// It loads after payments, schedule and site (`after`, honoured by
// server/ext.js): its SQL adds columns to their tables.
import { actions as eventActions } from './actions.js';
import { switchActions } from './switch.js';
import { doorActions } from './door.js';
import { paidActions } from './money.js';
import { seatingActions } from './seating.js';
import { waitlistActions, waitlistHook } from './waitlist.js';
import { promoActions } from './promos.js';
import { hostActions } from './hosts.js';
import { followupActions } from './followup.js';

export { sql } from './sql.js';
export { api } from './api.js';
export { jobs } from './jobs.js';
export const after = ['payments', 'schedule', 'site'];
export const actions = { ...switchActions, ...eventActions, ...doorActions, ...paidActions, ...seatingActions, ...waitlistActions, ...promoActions, ...hostActions, ...followupActions };
// The events hook: room that came free goes to whoever is waiting.
export const hooks = { events: waitlistHook };
// Every read but the switch and the door's is the desk's (or a volunteer
// given Events); the door decides for itself (door.js doorAccess).
export const deskOnlyReads = [/^\/api\/gatherings$/, /^\/api\/gatherings\/(?!switch$)(?![^/]+\/(?:door|find)$).+/];
// In the full export: every table, less the codes and the needs (4.15).
export const exportTables = [
  'gatherings', 'ticket_types',
  { table: 'ticket_orders', omit: ['code_hash', 'cal_hash'] },
  { table: 'tickets', omit: ['code_hash', 'short_code', 'needs'] },
  'ticket_checkins', 'gathering_walkins',
  // Part D.
  'gathering_tables', 'ticket_promos', 'ticket_addons', 'ticket_order_addons',
  { table: 'ticket_waitlist', omit: ['code_hash'] },
  { table: 'gathering_hosts', omit: ['code_hash'] },
];

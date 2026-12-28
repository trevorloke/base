// Field + outreach actions: canvassing contacts, signs, volunteer roles,
// shifts with notifications, newsletter, email blasts, workspace
// settings. Same contract as every action: zod input, transactional handler,
// events emitted for the log.
import { z } from 'zod';
import {
  CHANNELS, OUTCOMES, EMAIL_OUTCOMES, SIGN_KIND_CODES, SIGN_STATUSES,
  VOLUNTEER_ROLE_CODES, SOCIAL_PLATFORMS, SHIFT_STATUSES,
} from '@base-win/shared/canvass';
import { RATING_CODE_RE } from '@base-win/shared/scale';
// The campaign's own scale (ext/scale): which codes a new rating may use.
import { checkRating } from '../ext/scale/rules.js';
import { createHash, randomBytes } from 'node:crypto';
import { newId } from '../lib/events.js';
import { emailConfigured, sendEmail, sendText, shiftMessage } from '../lib/notify.js';
import { changedAt, shiftsAttachment, withCalendarLine } from '../lib/calendar.js';
// Addresses the campaign must not email (they bounced for good or reported spam).
import { httpError } from './util.js';
import { runHooks, hasHook } from '../lib/hooks.js';
// The tracked newsletter/press send path and A/B subject lines.
import {
  AB_MIN, NO_PROVIDER, NO_TEXT_PROVIDER, abInput, abGroups, abOf, blastCounts, composeBlast, deliver, finishRun, findLinks, footOf, inlineMs,
  newToken, openTest, queueSend, restReleased, retryable, runPayload, saveLinks, startTest,
} from '../ext/abtests/send.js';
import { ATTACH_COUNT, bindAttachments, loadAttachments } from '../ext/abtests/attach.js';
import { audienceOf, recipientsOf } from '../ext/lists/audience.js';
// The From a send goes from (the campaign's From addresses, ext/senders).
import { resolveFrom } from '../ext/senders/rules.js';
// Who is on the media list (ext/media): tagged media or influencer, any capitals.
import { LISTS, onLists, onMedia } from '../ext/media/rules.js';
import { fillText, firstOf, toCodes } from '@base-win/shared/email/words';
import { emailProblem, stillToFill, testProblem } from '@base-win/shared/email/check';
import { mayReach, person, address, whyNotSql } from '../lib/reach.js';
import { e164, namesCampaign, withAuthorized, withFooter, MAX_BODY as TEXT_MAX } from '../ext/texting/rules.js';
import { textConfigured } from '../lib/notify.js';
import { DEFAULT_TZ } from '../lib/org.js';
import { demoEmail, demoOn } from '../lib/demo.js';
// Kinds, saved places and the campaign's clock for shifts (ext/schedule).
import { SHIFT_KIND_CODES, shiftKind } from '@base-win/shared/shiftkinds';
import {
  BOTH_ENDS, END_FIRST, LONGEST_KEPT, clockInput, dayInput, endsAfterStart, fitHours, livePlace, minutesInput, movedTimes, needInput, titleFor,
  turfWords, tzOf,
} from '../ext/schedule/rules.js';
import { authorizedOf, askBeforeSending } from '../lib/authorized.js';
// A shift that is an event's page (ext/gatherings), while events are on.
import { MOVES as EVENT_MOVES, capacityGuard, deleteGuard, eventOfShift } from '../ext/gatherings/guards.js';
import { bookSeat, dropSeats, forgetBooking } from '../ext/gatherings/bookings.js';
import { seatsHeld } from '../ext/gatherings/capacity.js';

const ALL_ROLES = ['manager', 'treasurer', 'staff', 'volunteer'];
const DESK_ROLES = ['manager', 'treasurer', 'staff'];
const MANAGER_ONLY = ['manager'];

const uuid = () => z.uuid();
const isoTs = () => z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, 'expected ISO timestamp');

const requirePerson = async (tx, workspaceId, id) => {
  const p = (await tx.query(
    'select id, name, email, phone, address, lat, lng from persons where id = $1 and workspace_id = $2 and deleted_at is null',
    [id, workspaceId],
  )).rows[0];
  if (!p) throw httpError(400, 'person not found in this workspace');
  return p;
};

// The signed-in user's own supporter record, matched by login email (oldest
// first). With create, a volunteer who isn't on the list yet is added.
const selfPerson = async (tx, ctx, emit, { create = false } = {}) => {
  const email = String(ctx.user.email || '').trim().toLowerCase();
  const found = (await tx.query(
    `select id, name from persons where workspace_id = $1 and lower(email) = $2 and deleted_at is null
     order by created_at limit 1`,
    [ctx.workspaceId, email],
  )).rows[0];
  if (found || !create) return found || null;
  const id = newId();
  const person = { kind: 'person', name: ctx.user.name || email, email, tags: ['volunteer'] };
  await tx.query(
    `insert into persons (id, workspace_id, kind, name, email, tags) values ($1, $2, $3, $4, $5, $6)`,
    [id, ctx.workspaceId, person.kind, person.name, email, JSON.stringify(person.tags)],
  );
  emit('person', id, 'create', { id, ...person });
  return { id, name: person.name };
};

// A send's status rule (blastStatus), its counts (blastCounts) and its
// message (plain text + tracked HTML) live in ext/abtests/send.js, shared
// with the A/B winner job.

// A newsletter / press send in two phases (the A/B winner job's): the
// handler commits the send, its list (the rows to go now asked for) and a
// send job; its `after` step then sends for a few seconds, outside the
// transaction (send.js deliver), and hands whatever is left to that job.
// What the handler hands to `after` sits under this key — a Symbol, so it
// never reaches the reply.
const SEND = Symbol('send');
// Campaign email (blast.send, blast.test; media.send passes it through):
// the placeholders of the template it was started from.
export const PLACEHOLDERS_FROM = z.array(z.string().max(122)).max(200).optional();
// What was typed as "[first name]" / "[campaign]" → the codes, in both
// subjects and the message.
const emailCodes = (input) => ({
  ...input,
  subject: toCodes(input.subject),
  body: toCodes(input.body),
  ...(input.ab ? { ab: { ...input.ab, subject_b: toCodes(input.ab.subject_b) } } : {}),
});
const subjectsOf = (input) => [input.subject, input.ab?.subject_b].filter(Boolean).join('\n');
const blastOut = (b) => ({
  id: b.id, kind: b.kind, subject: b.subject, status: b.status,
  audience_count: b.audience_count, provider_note: b.provider_note, sent_at: b.sent_at,
  ...(b.ab_status ? { ab: abOf(b) } : {}),
});

// A booking holds its spot on the shift while it is booked (assigned),
// confirmed, or checked in on the day ("Here" — completed): room is counted
// over these, as every count of a shift's spots is (filled, booked). "Can't
// make it" (declined) and a no-show give the spot back.
const HOLD_SHIFT_STATUSES = ['assigned', 'confirmed', 'completed'];
const activeOnShift = async (tx, workspaceId, shiftId) => (await tx.query(
  `select count(*)::int as n from shift_assignments
   where shift_id = $1 and workspace_id = $2 and status = any($3::text[])`,
  [shiftId, workspaceId, HOLD_SHIFT_STATUSES],
)).rows[0].n;


// The public demo (lib/demo.js; never on production): every visitor is the
// demo account, a manager. Another manager a visitor invites can't remove
// or demote it: that would end the demo, and staging's sample could no
// longer be made again by itself (lib/samplecampaign.js demoOwnsIt).
const DEMO_KEEPS = 'The demo can’t change this.';
const isDemoAccount = async (tx, userId) => {
  // Where every visitor has a sample of their own, its two accounts are the
  // sample's: neither can be removed or demoted, or the two views would break.
  if (demoOn()) return true;
  const demo = demoEmail();
  if (!demo) return false;
  return Boolean((await tx.query('select 1 from users where id = $1 and lower(email) = $2', [userId, demo])).rows[0]);
};

export const FIELD_ACTIONS = {
  // ── Canvassing ──
  'contact.log': {
    roles: ALL_ROLES, // doorknockers and phoners are volunteers
    input: z.object({
      person_id: uuid(),
      channel: z.enum(CHANNELS),
      outcome: z.enum(OUTCOMES),
      // A code on the campaign's scale (checked in the handler, ext/scale).
      rating: z.string().regex(RATING_CODE_RE, 'not a rating on the scale').nullish(),
      note: z.string().max(2000).nullish(),
      // Offline outbox key: a knock replayed after reconnecting is the same
      // knock, never a second one.
      client_id: uuid().nullish(),
      // When the phone's knock was tapped (the outbox keeps it): the rating
      // scale counts a candidate taken off the list from the tap, not from
      // when the knock arrived (ext/scale/rules.js). Never later than now.
      client_at: isoTs().max(40).nullish(),
      // Survey answers given in the same conversation; a feature module
      // (contactLogged hook) stores them with this contact.
      answers: z.array(z.object({
        question_id: uuid(),
        value: z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(200)).max(50)]),
      })).max(50).nullish(),
      // The same visit: the client_id of this caller's earlier talked tap on
      // this person with no rating yet ("Save answers"). That contact gets
      // this tap's outcome, rating and note — one record per visit, not two;
      // a new answer to a question it already has replaces that answer.
      // If it isn't there (refused, someone else's, already rated), this tap
      // is logged on its own as usual.
      visit_of: uuid().nullish(),
    }),
    handler: async (tx, ctx, input, emit) => {
      // Email is logged at the desk, with its own few outcomes. Never
      // refused for the person's reach: it records what already happened.
      if (input.channel === 'email') {
        if (ctx.role === 'volunteer') throw httpError(403, 'Email is logged at the desk');
        if (!EMAIL_OUTCOMES.includes(input.outcome)) throw httpError(400, 'That outcome isn’t for email');
      }
      await requirePerson(tx, ctx.workspaceId, input.person_id);
      if (input.answers?.length && !hasHook('contactLogged')) throw httpError(400, 'surveys are not available');
      if (input.client_id) {
        const dup = (await tx.query(
          'select id, person_id, channel, outcome, rating, note from contacts where workspace_id = $1 and client_id = $2',
          [ctx.workspaceId, input.client_id],
        )).rows[0];
        if (dup) return { contact: dup, duplicate: true };
      }
      // A rating must be on the campaign's scale; one taken off the list is
      // still taken from a phone's knock for a while (ext/scale/rules.js).
      // Checked where it would be written, after the replay checks: a replay
      // of a knock already in is the same knock, whatever the list says now.
      const rated = () => input.rating && checkRating(tx, ctx.workspaceId, input.rating, {
        fromPhone: Boolean(input.client_id), tapped: input.client_id ? input.client_at : null,
      });
      // A hook (surveys) may add to the reply: answers it had to leave out.
      const reply = {};
      if (input.visit_of && input.visit_of !== input.client_id) {
        const first = (await tx.query(
          `select id, person_id, channel, outcome, rating, note, created_by, merged_client_ids from contacts
           where workspace_id = $1 and client_id = $2 for update`,
          [ctx.workspaceId, input.visit_of],
        )).rows[0];
        const merged = first ? (typeof first.merged_client_ids === 'string' ? JSON.parse(first.merged_client_ids) : first.merged_client_ids || []) : [];
        const mine = first && first.person_id === input.person_id && first.created_by === ctx.user.id && first.channel === input.channel;
        // This tap was already merged into it (a replay): the same tap, once.
        if (mine && input.client_id && merged.includes(input.client_id)) {
          return { contact: { id: first.id, person_id: first.person_id, channel: first.channel, outcome: first.outcome, rating: first.rating, note: first.note }, duplicate: true };
        }
        if (mine && first.outcome === 'contacted' && first.rating == null) {
          await rated();
          const note = [first.note, input.note].filter(Boolean).join('\n') || null;
          await tx.query(
            `update contacts set outcome = $3, rating = $4, note = $5, merged_client_ids = $6 where id = $1 and workspace_id = $2`,
            [first.id, ctx.workspaceId, input.outcome, input.rating || null, note,
             JSON.stringify(input.client_id ? [...merged, input.client_id] : merged)],
          );
          if (input.rating) {
            await tx.query(
              'update persons set rating = $3, rated_at = now(), updated_at = now() where id = $1 and workspace_id = $2',
              [input.person_id, ctx.workspaceId, input.rating],
            );
          }
          const payload = { id: first.id, ...input, note };
          emit('contact', first.id, 'update', payload);
          await runHooks('contactLogged', tx, ctx, { contact: { id: first.id, ...input }, input, reply }, emit);
          return { contact: payload, amended: true, ...reply };
        }
      }
      await rated();
      const id = newId();
      await tx.query(
        `insert into contacts (id, workspace_id, person_id, channel, outcome, rating, note, client_id, created_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [id, ctx.workspaceId, input.person_id, input.channel, input.outcome,
         input.rating || null, input.note || null, input.client_id || null, ctx.user.id],
      );
      if (input.rating) {
        await tx.query(
          'update persons set rating = $3, rated_at = now(), updated_at = now() where id = $1 and workspace_id = $2',
          [input.person_id, ctx.workspaceId, input.rating],
        );
      }
      const payload = { id, ...input };
      emit('contact', id, 'create', payload);
      await runHooks('contactLogged', tx, ctx, { contact: { id, ...input }, input, reply }, emit);
      return { contact: payload, ...reply };
    },
  },

  'person.locate': {
    roles: ALL_ROLES, // pins get placed in the field
    input: z.object({ id: uuid(), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
    handler: async (tx, ctx, input, emit) => {
      await requirePerson(tx, ctx.workspaceId, input.id);
      await tx.query(
        'update persons set lat = $3, lng = $4, updated_at = now() where id = $1 and workspace_id = $2',
        [input.id, ctx.workspaceId, input.lat, input.lng],
      );
      emit('person', input.id, 'update', { lat: input.lat, lng: input.lng });
      return { id: input.id, lat: input.lat, lng: input.lng };
    },
  },

  // ── Signs ──
  'sign.place': {
    roles: ALL_ROLES,
    input: z.object({
      kind: z.enum(SIGN_KIND_CODES),
      status: z.enum(SIGN_STATUSES).default('requested'),
      person_id: uuid().nullish(),
      address: z.string().max(400).nullish(),
      lat: z.number().min(-90).max(90).nullish(),
      lng: z.number().min(-180).max(180).nullish(),
      note: z.string().max(1000).nullish(),
      // Offline outbox key (the column comes from server/ext/offline): a
      // request replayed after reconnecting is the same request, never a
      // second sign.
      client_id: uuid().nullish(),
    }).refine((v) => v.person_id || v.address, { message: 'person_id or address required' }),
    handler: async (tx, ctx, input, emit) => {
      if (input.client_id) {
        const dup = (await tx.query(
          'select id, kind, status, person_id, address from signs where workspace_id = $1 and client_id = $2',
          [ctx.workspaceId, input.client_id],
        )).rows[0];
        if (dup) return { sign: { ...dup, person_id: dup.person_id || null }, duplicate: true };
      }
      let { address, lat, lng } = input;
      if (input.person_id) {
        const p = await requirePerson(tx, ctx.workspaceId, input.person_id);
        // Their home's pin only for a sign at their home: one at a different
        // address (their shop, a corner) would send the crew to the house.
        const elsewhere = Boolean(String(address || '').trim())
          && String(address).trim().toLowerCase().replace(/\s+/g, ' ') !== String(p.address || '').trim().toLowerCase().replace(/\s+/g, ' ');
        address = address || p.address;
        if (lat == null && lng == null && p.lat != null && p.lng != null && !elsewhere) { lat = p.lat; lng = p.lng; }
      }
      // A crew needs somewhere to go: an address or a pin.
      if (!String(address || '').trim() && (lat == null || lng == null)) {
        throw httpError(400, 'add an address first — the sign crew needs to know where it goes');
      }
      const id = newId();
      // client_id only when given, so sign.place never needs the column otherwise.
      const withClient = Boolean(input.client_id);
      await tx.query(
        `insert into signs (id, workspace_id, person_id, address, lat, lng, kind, status, note${withClient ? ', client_id' : ''})
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9${withClient ? ', $10' : ''})`,
        [id, ctx.workspaceId, input.person_id || null, address || null, lat ?? null, lng ?? null,
         input.kind, input.status, input.note || null, ...(withClient ? [input.client_id] : [])],
      );
      const payload = { id, kind: input.kind, status: input.status, person_id: input.person_id || null, address };
      emit('sign', id, 'create', { ...payload, client_id: input.client_id || undefined });
      return { sign: payload };
    },
  },

  'sign.update': {
    roles: ALL_ROLES,
    input: z.object({
      id: uuid(),
      status: z.enum(SIGN_STATUSES).nullish(),
      note: z.string().max(1000).nullish(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const cur = (await tx.query(
        'select id from signs where id = $1 and workspace_id = $2', [input.id, ctx.workspaceId],
      )).rows[0];
      if (!cur) throw httpError(404, 'sign not found');
      await tx.query(
        `update signs set status = coalesce($3, status), note = coalesce($4, note), updated_at = now()
         where id = $1 and workspace_id = $2`,
        [input.id, ctx.workspaceId, input.status || null, input.note ?? null],
      );
      emit('sign', input.id, 'update', { status: input.status, note: input.note });
      return { id: input.id };
    },
  },

  // Take back a request that never went up (a door-card Undo, a mistaken
  // tap). The request row goes — off every list, map and count — and the log
  // keeps a 'void' event carrying exactly what was cancelled. A sign that has
  // gone up is history, not a request: it is marked taken down instead.
  'sign.cancel': {
    roles: ALL_ROLES,
    input: z.object({ id: uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const s = (await tx.query(
        `select id, person_id, address, lat, lng, kind, status, note, created_at
         from signs where id = $1 and workspace_id = $2 for update`,
        [input.id, ctx.workspaceId],
      )).rows[0];
      if (!s) throw httpError(404, 'sign not found');
      if (s.status !== 'requested') {
        throw httpError(409, s.status === 'installed'
          ? 'that sign is already up — mark it taken down instead'
          : 'that sign was already put up and taken down');
      }
      await tx.query('delete from signs where id = $1 and workspace_id = $2', [s.id, ctx.workspaceId]);
      emit('sign', s.id, 'void', {
        cancelled: true, kind: s.kind, status: s.status, person_id: s.person_id || null,
        address: s.address || null, lat: s.lat ?? null, lng: s.lng ?? null, note: s.note || null,
        requested_at: s.created_at instanceof Date ? s.created_at.toISOString() : s.created_at,
      });
      return { id: s.id, cancelled: true };
    },
  },

  // ── Volunteer roles ──
  'volunteer.assign': {
    roles: DESK_ROLES,
    input: z.object({
      person_id: uuid(),
      role: z.enum(VOLUNTEER_ROLE_CODES),
      detail: z.string().max(200).nullish(), // language, community committee area
    }),
    handler: async (tx, ctx, input, emit) => {
      await requirePerson(tx, ctx.workspaceId, input.person_id);
      const id = newId();
      await tx.query(
        `insert into volunteer_roles (id, workspace_id, person_id, role, detail)
         values ($1, $2, $3, $4, $5)`,
        [id, ctx.workspaceId, input.person_id, input.role, input.detail || null],
      );
      const payload = { id, ...input };
      emit('volunteer_role', id, 'create', payload);
      return { volunteerRole: payload };
    },
  },

  'volunteer.unassign': {
    roles: DESK_ROLES,
    input: z.object({ id: uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const n = await tx.query(
        'delete from volunteer_roles where id = $1 and workspace_id = $2',
        [input.id, ctx.workspaceId],
      );
      if (n.affectedRows === 0) throw httpError(404, 'role assignment not found');
      emit('volunteer_role', input.id, 'void', {});
      return { id: input.id };
    },
  },

  // ── Shifts ──
  'shift.create': {
    roles: DESK_ROLES,
    input: z.object({
      title: z.string().trim().min(1).max(300),
      role: z.enum(VOLUNTEER_ROLE_CODES).nullish(),
      location: z.string().max(400).nullish(),
      starts_at: isoTs(),
      ends_at: isoTs().nullish(),
      instructions: z.string().max(4000).nullish(),
      link: z.string().max(1000).nullish(),
      capacity: z.number().int().positive().nullish(),
      // What it is (shared/shiftkinds.js), a saved place (its name is the
      // words shown unless other words come with it) and how many people it
      // wants — a target, never a limit (ext/schedule).
      kind: z.enum(SHIFT_KIND_CODES).nullish(),
      place_id: uuid().nullish(),
      need: needInput().nullish(),
      // "Drop in any time": people come and go between its hours (words only).
      drop_in: z.boolean().optional(),
    }),
    handler: async (tx, ctx, input, emit) => {
      if (!endsAfterStart(input.starts_at, input.ends_at)) throw httpError(400, END_FIRST);
      const place = input.place_id ? await livePlace(tx, ctx.workspaceId, input.place_id) : null;
      const location = input.location || place?.name || null;
      // A kind brings the role it prefers, unless one was picked.
      const role = input.role || shiftKind(input.kind)?.role || null;
      const id = newId();
      // title_custom: this name was typed, so it is kept whatever changes.
      await tx.query(
        `insert into shifts (id, workspace_id, title, role, location, starts_at, ends_at, instructions, link, capacity, created_by,
                             kind, place_id, need, title_custom, drop_in)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, true, $15)`,
        [id, ctx.workspaceId, input.title, role, location,
         input.starts_at, input.ends_at || null, input.instructions || null,
         input.link || null, input.capacity ?? null, ctx.user.id,
         input.kind || null, place?.id || null, input.need ?? null, input.drop_in || null],
      );
      const { drop_in: dropIn, ...said } = input;
      const payload = {
        id, ...said, ...(dropIn ? { drop_in: true } : {}),
        ...(location && !input.location ? { location } : {}), ...(role && !input.role ? { role } : {}),
      };
      emit('shift', id, 'create', payload);
      return { shift: payload };
    },
  },

  // A shift changed after it was made: any of its fields; only what's sent
  // changes. Room for fewer people than are booked is refused (take someone
  // off first). The desk tells those booked with shift.notify, as before.
  //   day, start, end   when, said as a day and clock times ('HH:MM') on the
  //                     campaign's clock — the server works out the moments.
  //                     Another day keeps its hours; end: null is no end.
  //   minutes           in place of end: how long from the start (from 15
  //                     minutes: a tap makes at most a day, and a longer
  //                     shift the long form made keeps its length, however
  //                     long, when its start moves) — the only way past
  //                     midnight. Never with end.
  //   drop_in           "Drop in any time" (words only).
  // People's own hours on it (./ext/schedule/hours.js) are fitted to new
  // times in the same write (fitHours).
  //   place_id          a saved place: its name becomes the words shown.
  //                     New words alone leave the saved place behind.
  //   turf_ids          its turfs, as shift.turfs.set sets them; with no
  //                     other place said, the turfs are the place.
  //   title             a typed name is kept; null goes back to the name
  //                     made from kind and place, which follows them.
  // In a repeating slot a shift changed here is changed on its own:
  // "this and the following" (shift.series.update) leaves it alone after.
  'shift.update': {
    roles: DESK_ROLES,
    input: z.object({
      id: uuid(),
      title: z.string().trim().min(1).max(300).nullish(),
      role: z.enum(VOLUNTEER_ROLE_CODES).nullish(),
      location: z.string().max(400).nullish(),
      starts_at: isoTs().optional(),
      ends_at: isoTs().nullish(),
      instructions: z.string().max(4000).nullish(),
      link: z.string().max(1000).nullish(),
      capacity: z.number().int().positive().nullish(),
      day: dayInput().optional(),
      start: clockInput().optional(),
      end: clockInput().nullish(),
      minutes: minutesInput(LONGEST_KEPT).optional(),
      kind: z.enum(SHIFT_KIND_CODES).nullish(),
      place_id: uuid().nullish(),
      need: needInput().nullish(),
      turf_ids: z.array(uuid()).max(20).optional(),
      drop_in: z.boolean().optional(),
    }),
    // opts.series: one of a series changed together (shift.series.update).
    handler: async (tx, ctx, input, emit, opts) => {
      const { id, day, start, end, minutes, turf_ids: turfIds, ...patch } = input;
      const ws = ctx.workspaceId;
      // Here, not in the schema: shift.series.update takes this schema's
      // fields (omit) — a refined schema has none to take.
      if (minutes !== undefined && 'end' in input) throw httpError(400, BOTH_ENDS);
      const cur = (await tx.query('select * from shifts where id = $1 and workspace_id = $2 and deleted_at is null', [id, ws])).rows[0];
      if (!cur) throw httpError(404, 'shift not found');
      if (day !== undefined || start !== undefined || end !== undefined || minutes !== undefined) {
        if ('starts_at' in patch || 'ends_at' in patch) throw httpError(400, 'say when as a day and times, or as timestamps — not both');
        Object.assign(patch, movedTimes(cur, { day, start, end, minutes }, tzOf(ctx)));
      }
      if (turfIds) {
        const { ACTIONS } = await import('./index.js');
        await ACTIONS['shift.turfs.set'].handler(tx, ctx, { shift_id: id, turf_ids: turfIds }, emit);
      }
      if (patch.place_id) {
        const place = await livePlace(tx, ws, patch.place_id);
        if (!('location' in patch)) patch.location = place.name;
      } else if (turfIds?.length && !('location' in patch) && !('place_id' in patch)) {
        patch.location = await turfWords(tx, ws, turfIds);
        if (cur.place_id) patch.place_id = null;
      } else if ('location' in patch && !('place_id' in patch) && cur.place_id) {
        patch.place_id = null;
      }
      // A new kind brings its own role, unless the desk had picked another.
      if (patch.kind && !('role' in patch) && (cur.role || null) === (shiftKind(cur.kind)?.role || null)) {
        patch.role = shiftKind(patch.kind).role;
      }
      // A name is typed when it comes in different from the one it has: a
      // form that sends back the made name it was shown hasn't typed one.
      const typed = typeof patch.title === 'string' && patch.title !== cur.title;
      let custom = cur.title_custom;
      if (patch.title === null) custom = false;
      else if (typed) custom = true;
      if (custom !== cur.title_custom) patch.title_custom = custom;
      const next = { ...cur, ...patch };
      if (custom === false && !typed) {
        next.title = titleFor(next);
        if (next.title === cur.title) delete patch.title; else patch.title = next.title;
      }
      if (!endsAfterStart(next.starts_at, next.ends_at)) throw httpError(400, END_FIRST);
      // An event's shift counts its seats from tickets (ext/gatherings).
      const event = await eventOfShift(tx, ctx, id);
      if ('capacity' in patch && patch.capacity != null) {
        if (event) await capacityGuard(tx, ctx, id, patch.capacity);
        else {
          const booked = await activeOnShift(tx, ws, id);
          if (patch.capacity < booked) throw httpError(409, `${booked} are booked — take someone off first, or leave room for them`);
        }
      }
      const own = Boolean(cur.series_id) && !opts?.series;
      await tx.query(
        `update shifts set title = $3, role = $4, location = $5, starts_at = $6, ends_at = $7, instructions = $8, link = $9, capacity = $10,
           kind = $11, place_id = $12, need = $13, title_custom = $14,
           series_edited_at = case when $15::boolean then now() else series_edited_at end, drop_in = $16
         where id = $1 and workspace_id = $2`,
        [id, ws, next.title, next.role || null, next.location || null, next.starts_at, next.ends_at || null,
         next.instructions || null, next.link || null, next.capacity ?? null,
         next.kind || null, next.place_id || null, next.need ?? null, next.title_custom ?? null, own, next.drop_in ?? null],
      );
      emit('shift', id, 'update', patch);
      await fitHours(tx, ws, id, emit, { before: cur, tz: tzOf(ctx) });
      // An event moved, with someone going: the desk asks "Tell everyone
      // with a ticket?" (ticket.tellAll).
      const same = (k) => (k.endsWith('_at')
        ? (patch[k] == null ? null : Date.parse(patch[k])) === (cur[k] == null ? null : new Date(cur[k]).getTime())
        : String(patch[k] ?? '') === String(cur[k] ?? ''));
      const moved = event && EVENT_MOVES.some((k) => k in patch && !same(k)) && (await seatsHeld(tx, ws, event.id)) > 0;
      return { shift: { id, ...patch, ...(turfIds ? { turf_ids: turfIds } : {}) }, ...(moved ? { ask: 'tellTickets', gathering_id: event.id } : {}) };
    },
  },

  // A shift called off: gone from every list, its bookings with it; the walk
  // lists it gave go back (ext/shiftturfs). On the log, like everything.
  'shift.delete': {
    roles: DESK_ROLES,
    input: z.object({ id: uuid() }),
    handler: async (tx, ctx, input, emit) => {
      await deleteGuard(tx, ctx, input.id);
      const r = await tx.query('update shifts set deleted_at = now() where id = $1 and workspace_id = $2 and deleted_at is null', [input.id, ctx.workspaceId]);
      if (!(r.affectedRows ?? r.rowCount)) throw httpError(404, 'shift not found');
      emit('shift', input.id, 'void', {});
      return { id: input.id };
    },
  },

  'shift.assign': {
    roles: DESK_ROLES,
    input: z.object({ shift_id: uuid(), person_id: uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const shift = (await tx.query(
        'select id, capacity from shifts where id = $1 and workspace_id = $2 and deleted_at is null',
        [input.shift_id, ctx.workspaceId],
      )).rows[0];
      if (!shift) throw httpError(404, 'shift not found');
      await requirePerson(tx, ctx.workspaceId, input.person_id);
      // An event's shift (ext/gatherings): room is counted from tickets.
      const event = await eventOfShift(tx, ctx, input.shift_id);
      if (!event && shift.capacity && await activeOnShift(tx, ctx.workspaceId, input.shift_id) >= shift.capacity) {
        throw httpError(409, 'shift is at capacity');
      }
      const id = newId();
      try {
        await tx.query(
          `insert into shift_assignments (id, workspace_id, shift_id, person_id)
           values ($1, $2, $3, $4)`,
          [id, ctx.workspaceId, input.shift_id, input.person_id],
        );
      } catch (e) {
        if (String(e.message).includes('shift_assignments_shift_id_person_id_key')) {
          throw httpError(409, 'already assigned to this shift');
        }
        throw e;
      }
      const payload = { id, ...input };
      emit('shift_assignment', id, 'create', payload);
      // …and the booking is a ticket, made under that count.
      if (event) await bookSeat(tx, ctx, emit, event, { personId: input.person_id, assignmentId: id, desk: true });
      return { assignment: payload };
    },
  },

  'shift.unassign': {
    roles: DESK_ROLES,
    input: z.object({ id: uuid() }),
    handler: async (tx, ctx, input, emit) => {
      // On an event's shift (ext/gatherings): the seat it held is freed.
      const was = (await tx.query('select shift_id from shift_assignments where id = $1 and workspace_id = $2', [input.id, ctx.workspaceId])).rows[0];
      if (was && await eventOfShift(tx, ctx, was.shift_id)) {
        await dropSeats(tx, ctx, emit, [input.id]);
        await forgetBooking(tx, ctx.workspaceId, input.id);
      }
      const n = await tx.query(
        'delete from shift_assignments where id = $1 and workspace_id = $2',
        [input.id, ctx.workspaceId],
      );
      if (n.affectedRows === 0) throw httpError(404, 'assignment not found');
      emit('shift_assignment', input.id, 'void', {});
      return { id: input.id };
    },
  },

  // A volunteer books themselves ("Count me in") or drops out ("Can't make
  // it"). They act only on their own record, matched by login email; a
  // newcomer who isn't on the list yet is added as a supporter.
  'shift.join': {
    roles: ALL_ROLES,
    input: z.object({ shift_id: uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const shift = (await tx.query(
        `select id, capacity, coalesce(ends_at, starts_at) < now() as over
         from shifts where id = $1 and workspace_id = $2 and deleted_at is null for update`,
        [input.shift_id, ctx.workspaceId],
      )).rows[0];
      if (!shift) throw httpError(404, 'shift not found');
      if (shift.over) throw httpError(409, 'that shift is over');
      const me = await selfPerson(tx, ctx, emit, { create: true });
      const cur = (await tx.query(
        'select id, status from shift_assignments where shift_id = $1 and person_id = $2 and workspace_id = $3',
        [shift.id, me.id, ctx.workspaceId],
      )).rows[0];
      // Checked in already ("Here") is on it too: never back to confirmed.
      if (cur && HOLD_SHIFT_STATUSES.includes(cur.status)) throw httpError(409, "you're already on this shift");
      // An event's shift (ext/gatherings): room is counted from tickets.
      const event = await eventOfShift(tx, ctx, shift.id);
      if (!event && shift.capacity && await activeOnShift(tx, ctx.workspaceId, shift.id) >= shift.capacity) {
        throw httpError(409, 'shift is full');
      }
      if (cur) {
        // Back on it: for the whole shift, whatever hours they had said before.
        await tx.query("update shift_assignments set status = 'confirmed', arrive_at = null, leave_at = null where id = $1", [cur.id]);
        emit('shift_assignment', cur.id, 'update', { status: 'confirmed', self: true, arrive_at: null, leave_at: null });
        if (event) await bookSeat(tx, ctx, emit, event, { personId: me.id, assignmentId: cur.id, desk: false });
        return { assignment: { id: cur.id, shift_id: shift.id, person_id: me.id, status: 'confirmed' } };
      }
      const id = newId();
      await tx.query(
        `insert into shift_assignments (id, workspace_id, shift_id, person_id, status)
         values ($1, $2, $3, $4, 'confirmed')`,
        [id, ctx.workspaceId, shift.id, me.id],
      );
      const payload = { id, shift_id: shift.id, person_id: me.id, status: 'confirmed', self: true };
      emit('shift_assignment', id, 'create', payload);
      if (event) await bookSeat(tx, ctx, emit, event, { personId: me.id, assignmentId: id, desk: false });
      return { assignment: payload };
    },
  },

  'shift.leave': {
    roles: ALL_ROLES,
    input: z.object({ shift_id: uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const me = await selfPerson(tx, ctx, emit);
      const cur = me && (await tx.query(
        `select id from shift_assignments where shift_id = $1 and person_id = $2 and workspace_id = $3
           and status in ('assigned', 'confirmed')`,
        [input.shift_id, me.id, ctx.workspaceId],
      )).rows[0];
      if (!cur) throw httpError(404, "you're not on this shift");
      // Declined, not deleted: the organizer still sees who dropped out.
      await tx.query("update shift_assignments set status = 'declined' where id = $1", [cur.id]);
      emit('shift_assignment', cur.id, 'update', { status: 'declined', self: true });
      // On an event's shift (ext/gatherings): the seat it held is freed.
      if (await eventOfShift(tx, ctx, input.shift_id)) await dropSeats(tx, ctx, emit, [cur.id]);
      return { id: cur.id, status: 'declined' };
    },
  },

  'shift.setStatus': {
    roles: DESK_ROLES,
    input: z.object({ id: uuid(), status: z.enum(SHIFT_STATUSES) }),
    handler: async (tx, ctx, input, emit) => {
      const cur = (await tx.query(
        `select a.status, a.shift_id, a.person_id, s.capacity from shift_assignments a join shifts s on s.id = a.shift_id
         where a.id = $1 and a.workspace_id = $2`,
        [input.id, ctx.workspaceId],
      )).rows[0];
      if (!cur) throw httpError(404, 'assignment not found');
      // Room is checked only when this takes a spot it didn't hold: from
      // declined or a no-show back to booked, confirmed or Here. Checking in
      // from a booking, or undoing a check-in, keeps the spot it had.
      const HOLD = HOLD_SHIFT_STATUSES;
      // An event's shift (ext/gatherings): room is counted from tickets.
      const event = await eventOfShift(tx, ctx, cur.shift_id);
      if (!event && cur.capacity && HOLD.includes(input.status) && !HOLD.includes(cur.status)
          && await activeOnShift(tx, ctx.workspaceId, cur.shift_id) >= cur.capacity) {
        throw httpError(409, 'shift is at capacity');
      }
      // Back on it from declined or a no-show (shift.add and the website's
      // sign-up come this way too): for the whole shift, as a fresh booking.
      const back = HOLD.includes(input.status) && !HOLD.includes(cur.status);
      await tx.query(
        `update shift_assignments set status = $3,
           arrive_at = case when $4::boolean then null else arrive_at end, leave_at = case when $4::boolean then null else leave_at end
         where id = $1 and workspace_id = $2`,
        [input.id, ctx.workspaceId, input.status, back],
      );
      // from: the status it had — a move between two active statuses
      // (assigned → confirmed) is not a fresh booking (ext/shiftturfs).
      emit('shift_assignment', input.id, 'update', {
        status: input.status, from: cur.status, ...(back ? { arrive_at: null, leave_at: null } : {}),
      });
      // On an event's shift (ext/gatherings): back on is a seat, made under
      // the room's count; dropping out frees the seat it held.
      if (event && back) await bookSeat(tx, ctx, emit, event, { personId: cur.person_id, assignmentId: input.id, desk: true });
      if (event && !HOLD.includes(input.status) && HOLD.includes(cur.status)) await dropSeats(tx, ctx, emit, [input.id]);

      return { id: input.id, status: input.status };
    },
  },

  // Notify every assignee by email AND text with time, place, instructions,
  // and the shift link. Provider calls happen inside the handler but each
  // result is recorded per-assignee; missing providers record 'queued' (not
  // sent, and nothing sends it later). Every run messages everyone on the
  // shift whatever their last result, so "Notify again" after connecting
  // email/text is how the 'queued' ones are reached. A text the texting rules
  // hold back records why: 'opted_out' (STOP or do-not-text) or 'quiet'
  // (outside the hours texts may go).
  // Each email carries an Idempotency-Key: the shift, the assignment and the
  // round (this shift's notices so far, plus one). The round only moves when
  // a round commits, so Notify again after a crash mid-round is the same
  // round with the same keys, and the email service drops the ones it took;
  // Notify again after a round that went through is a new round.
  'shift.notify': {
    roles: DESK_ROLES,
    input: z.object({ shift_id: uuid() }),
    handler: async (tx, ctx, input, emit) => {
      // With its saved place's pin, for the calendar file's GEO.
      const shift = (await tx.query(
        `select s.*, pl.lat as place_lat, pl.lng as place_lng from shifts s left join places pl on pl.id = s.place_id
          where s.id = $1 and s.workspace_id = $2 and s.deleted_at is null`,
        [input.shift_id, ctx.workspaceId],
      )).rows[0];
      if (!shift) throw httpError(404, 'shift not found');
      // Everyone holding a spot — checked in too: a shift moved after they
      // arrived still reaches them. Their own hours (arrive_at, leave_at) go
      // into their calendar file.
      const assignees = (await tx.query(
        `select a.id as assignment_id, a.arrive_at, a.leave_at, p.id, p.name, p.email, p.phone,
                ${whyNotSql('email', 'shift', person('p', '$2'))} as email_not
         from shift_assignments a join persons p on p.id = a.person_id
         where a.shift_id = $1 and a.workspace_id = $2 and a.status = any($3::text[])`,
        [input.shift_id, ctx.workspaceId, HOLD_SHIFT_STATUSES],
      )).rows;

      // Read under the campaign lock runAction holds: two taps can't share a round.
      const round = (await tx.query(
        `select count(*)::int as n from events
         where workspace_id = $1 and entity_type = 'shift' and entity_id = $2 and action = 'shift.notify'`,
        [ctx.workspaceId, shift.id],
      )).rows[0].n + 1;

      const tz = ctx.workspace.settings?.tz || DEFAULT_TZ;
      const results = [];
      for (const a of assignees) {
        // Each in their own hours, when they said they can do only part of it.
        const message = shiftMessage(shift, ctx.workspace.name, tz, a);
        // The email carries the shift as a calendar file and says so before
        // its sign-off; the text stays the message as it was.
        const emailText = withCalendarLine(message);
        // Who may get it is decided in one place (lib/reach.js), as for a
        // week's notice and a reminder: never an address that bounced for
        // good or reported spam, never someone asked not to be emailed.
        const emailRes = a.email && a.email_not === 'suppressed'
          ? { status: 'suppressed', detail: 'the address bounced or reported spam' }
          : a.email && a.email_not
          ? { status: 'opted_out', detail: 'asked not to be emailed' }
          : a.email
          ? await sendEmail({
            to: a.email, subject: `Your shift: ${shift.title}`, text: emailText,
            attachments: [shiftsAttachment(await changedAt(tx, ctx.workspaceId, [{ ...shift, assignment_id: a.assignment_id, arrive_at: a.arrive_at, leave_at: a.leave_at }]), { tz, name: ctx.workspace.name, filename: 'shift.ics' })],
            idempotencyKey: `shift-${shift.id}-${a.assignment_id}-${round}`,
          })
          : { status: 'skipped', detail: 'no email on file' };
        // The texting rules (server/ext/texting) apply to notices too: never
        // an opted-out or do-not-text number, never in quiet hours.
        let textRes = { status: 'skipped', detail: 'no phone on file' };
        if (a.phone) {
          const guard = { to: a.phone, status: null, detail: null };
          await runHooks('textOut', tx, ctx, { phone: a.phone, personId: a.id, kind: 'shift' }, guard);
          textRes = guard.status ? { status: guard.status, detail: guard.detail }
            : await sendText({ to: guard.to, body: shiftMessage(shift, ctx.workspace.name, tz, a, { forText: true }) });
        }
        await tx.query(
          `update shift_assignments set notified_at = now(), notify_email = $3, notify_text = $4

           where id = $1 and workspace_id = $2`,
          [a.assignment_id, ctx.workspaceId, emailRes.status, textRes.status],
        );
        results.push({
          person_id: a.id, name: a.name, email: emailRes.status, text: textRes.status,
          ...(['opted_out', 'quiet'].includes(textRes.status) ? { text_note: textRes.detail } : {}),
        });
      }
      emit('shift', shift.id, 'update', { notified: results.length, round });
      return { shift_id: shift.id, notified: results };
    },
  },

  // ── Newsletter ──
  'subscription.add': {
    roles: DESK_ROLES,
    input: z.object({
      email: z.string().email().max(320),
      name: z.string().max(300).nullish(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const email = input.email.toLowerCase();
      // Someone who left the list — by their own unsubscribe link, a ladder
      // email's, or the desk's Remove — is off-limits to the desk: only they
      // can rejoin, by signing up again themselves.
      const prev = (await tx.query(
        'select status, unsubscribed_at from subscriptions where workspace_id = $1 and email = $2', [ctx.workspaceId, email],
      )).rows[0];
      const optedOut = prev?.status === 'unsubscribed' || (await tx.query(
        `select 1 from persons where workspace_id = $1 and lower(email) = $2 and deleted_at is null
           and tags @> '"do-not-email"'::jsonb limit 1`,
        [ctx.workspaceId, email],
      )).rows.length > 0;
      if (optedOut) {
        const tz = ctx.workspace?.settings?.tz || DEFAULT_TZ;
        const on = prev?.unsubscribed_at
          ? ` on ${new Date(prev.unsubscribed_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: tz })}`
          : '';
        throw httpError(409, `Unsubscribed${on} — only they can rejoin`);
      }
      const id = newId();
      await tx.query(
        `insert into subscriptions (id, workspace_id, email, name, status, source)
         values ($1, $2, $3, $4, 'subscribed', 'manual')
         on conflict (workspace_id, email)
         do update set name = coalesce(excluded.name, subscriptions.name)`,
        [id, ctx.workspaceId, email, input.name || null],
      );
      const row = (await tx.query(
        'select id from subscriptions where workspace_id = $1 and email = $2',
        [ctx.workspaceId, email],
      )).rows[0];
      emit('subscription', row.id, 'create', { email, name: input.name });
      return { id: row.id };
    },
  },

  'subscription.remove': {
    roles: DESK_ROLES,
    input: z.object({ id: uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const n = await tx.query(
        `update subscriptions set status = 'unsubscribed', unsubscribed_at = coalesce(unsubscribed_at, now())
         where id = $1 and workspace_id = $2`,
        [input.id, ctx.workspaceId],
      );
      if (n.affectedRows === 0) throw httpError(404, 'subscription not found');
      emit('subscription', input.id, 'void', {});
      return { id: input.id };
    },
  },

  // ── Email blasts: newsletter → subscribed list; press → media-tagged people ──
  // The send, every recipient row ('queued', each with its own token for the
  // open pixel and its links; the ones to go now asked for) and a send job
  // commit first; then `after` sends them for a few seconds (SEND_INLINE_MS),
  // a few at a time, each claimed 'sending' before its email goes, and hands
  // the rest to the send job — the reply then says they're going ("Sending ·
  // 40 of 340"). A crash or a deploy mid-send leaves a true record: who has
  // it ('sent'), who might ('sending' — not sure; Try again with the same
  // key) and who doesn't yet ('queued' — the send job carries on with them),
  // never no record and never a second copy by itself.
  // Without email connected nothing is sent: the send is saved, and
  // blast.resend sends it once it is.
  // kind: newsletter (the list of subscribers) · press (people tagged media)
  // · eblast (an email to a list or a filter of People: everyone with an
  // address who may be emailed) · text (a text to a list or a filter:
  // everyone with a number that can be texted, through the campaign's
  // Twilio number, inside quiet hours, "Reply STOP to opt out" on each).
  // audience: { list_id } or { filter: { tag, rating, role, has, q } } for
  // eblast and text.
  'blast.send': {
    roles: DESK_ROLES,
    input: z.object({
      kind: z.enum(['newsletter', 'press', 'eblast', 'text']),
      subject: z.string().trim().max(300).default(''),
      body: z.string().trim().min(1).max(50000),
      audience: z.object({
        list_id: z.uuid().optional(),
        filter: z.record(z.string().max(40), z.string().max(400)).optional(),
        // press: who on the media list (media.send's To). Absent: media.
        media: z.array(z.enum(['media', 'influencer'])).min(1).max(2).optional(),
        // press: only contacts still on one of these lists (media.send's Only:).
        lists: z.array(z.enum(LISTS)).min(1).max(3).optional(),
      }).optional(),
      // Two subject lines: A and B go to two small groups now; the winner
      // goes to everyone else when the wait ends (ext/abtests).
      ab: abInput.nullish(),
      // Files uploaded with blast.attach (ext/abtests/attach.js), to go with every copy.
      attachment_ids: z.array(z.uuid()).max(ATTACH_COUNT).optional(),
      // One of the campaign's From addresses (ext/senders) — the desk's
      // pick; anyone else's is ignored. Absent: the kind's default.
      sender_id: z.uuid().nullish(),
      // The placeholders of the template the email was started from (GET
      // /api/templates/:ref): none may go out still in it. An email: the
      // ready-made templates' own never may (shared/email/check.js).
      placeholders_from: PLACEHOLDERS_FROM,
      // "Send without it": the Authorized by line's "needed from" date has
      // come with no line set, and the desk said send anyway (lib/authorized.js).
      withoutAuthorized: z.boolean().optional(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const isText = input.kind === 'text';
      const toList = input.kind === 'eblast' || isText;
      if (!isText && !input.subject) throw httpError(400, 'a subject is required');
      // An email: "[first name]" and "[campaign]" as typed (an older screen)
      // are stored as the codes each copy fills in.
      if (!isText) {
        input = emailCodes(input);
        const problem = emailProblem(subjectsOf(input), input.body, { from: input.placeholders_from });
        if (problem) throw httpError(400, problem);
      }
      if (isText) {
        if (input.ab) throw httpError(400, 'a text has no subject line to test');
        if (input.attachment_ids?.length) throw httpError(400, 'a text carries no files');
        if (!namesCampaign(input.body, ctx.workspace.name)) throw httpError(400, `Say it's ${ctx.workspace.name} in the text`);
        if (/\{\{[^}]*\}\}/.test(input.body)) throw httpError(400, 'Fill in the {{…}} parts first');
      }
      if (input.ab && input.ab.subject_b === input.subject) throw httpError(400, 'subject B is the same as subject A');
      // Winner by clicks needs something to click.
      if (input.ab?.metric === 'clicks' && findLinks(input.body).length === 0) {
        throw httpError(400, 'winner by clicks needs a link in the message');
      }
      // After the line's date with none set: asked first (409), never held.
      const auth = await authorizedOf(tx, ctx.workspaceId, { channel: isText ? 'sms-list' : input.kind === 'press' ? 'email-press' : 'email-list' });
      const { authMissing } = askBeforeSending(auth, input);
      // A text is counted as it goes: the words, then "Authorized by …"
      // when it is filled in and the STOP line (texting/blast.js), as the
      // composer counts it.
      if (isText && withFooter(withAuthorized(input.body, auth)).length > TEXT_MAX) {
        throw httpError(400, `a text is ${TEXT_MAX} characters at most, with the lines that go on the end`);
      }
      let picked = null;
      let audience;
      if (toList) {
        picked = await audienceOf(tx, ctx, input.audience || {});
        if (!picked) throw httpError(404, 'list not found');
        const rows = await recipientsOf(tx, ctx, { list: picked.list, filter: picked.filter, reach: isText ? 'phone' : 'email' });
        audience = isText
          ? rows.map((r) => ({ ...r, phone: e164(r.phone) })).filter((r) => r.phone)
          : rows;
      } else if (input.kind === 'newsletter') {
        // Who may get it is decided in one place (lib/reach.js): here, the
        // addresses on the newsletter list as subscribed.
        audience = (await tx.query(
          `select n.id, n.email, n.name from subscriptions n
           where n.workspace_id = $1 and ${mayReach('email', 'newsletter', address('n.email'))}`,
          [ctx.workspaceId],
        )).rows;
      } else {
        audience = (await tx.query(
          `select p.id as person_id, p.email, p.name from persons p
           where p.workspace_id = $1 and p.deleted_at is null and ${onMedia('p', input.audience?.media || ['media'])}
             and ${mayReach('email', 'press', person('p', '$1'))}
             ${input.audience?.lists ? `and exists (select 1 from media_contacts m where m.workspace_id = p.workspace_id and m.person_id = p.id and ${onLists('m', input.audience.lists)})` : ''}`,
          [ctx.workspaceId],
        )).rows;
      }
      if (audience.length === 0) {
        throw httpError(400, input.kind === 'newsletter' ? 'no subscribed addresses on the newsletter list yet'
          : input.kind === 'press' ? 'no one on the media list can be emailed yet'
          : isText ? 'no one on this list has a number that can be texted'
          : 'no one on this list has an email address that can be emailed');
      }

      // A test needs a list big enough to tell; a smaller one sends normally.
      const ab = input.ab && audience.length >= AB_MIN ? input.ab : null;
      const groups = ab ? abGroups(audience.length, ab.pct) : [];
      const live = isText ? textConfigured() : emailConfigured();
      const note = live ? null : (isText ? NO_TEXT_PROVIDER : NO_PROVIDER);
      const subject = isText ? (input.subject || input.body.replace(/\s+/g, ' ').slice(0, 80)) : input.subject;
      const fromAddr = isText ? null : await resolveFrom(tx, ctx, input.kind, input.sender_id);

      const id = newId();
      await tx.query(
        `insert into blasts (id, workspace_id, kind, subject, body, status, provider_note, audience_count, created_by, audience, list_id, from_addr)
         values ($1, $2, $3, $4, $5, 'queued', $6, $7, $8, $9, $10, $11)`,
        [id, ctx.workspaceId, input.kind, subject, input.body, note, audience.length, ctx.user.id,
          picked ? JSON.stringify({ list_id: picked.list?.id || null, list_name: picked.name, kind: picked.list?.kind || 'filter', filter: picked.list ? picked.list.filter : picked.filter })
            // A release to some of Media's lists says which (its detail line).
            : input.kind === 'press' && input.audience?.lists ? JSON.stringify({ media: input.audience.media || ['media'], lists: input.audience.lists })
              : null, picked?.list?.id || null,
          fromAddr],
      );
      const attachments = await bindAttachments(tx, ctx, id, input.attachment_ids);
      // The rows to go now are asked for. The rest of an A/B send waits for
      // the winner: nothing goes to them now.
      let now = 0;
      for (const [i, r] of audience.entries()) {
        const group = groups[i] || null;
        const asked = live && group !== 'rest';
        await tx.query(
          `insert into blast_recipients (id, workspace_id, blast_id, email, phone, person_id, name, status, token, ab_group, send_asked_at)
           values ($1, $2, $3, $4, $5, $6, $7, 'queued', $8, $9, case when $10 then now() end)`,
          [newId(), ctx.workspaceId, id, isText ? null : r.email, isText ? r.phone : null, r.person_id || (toList ? r.id : null) || null,
            r.name || null, newToken(), group, asked],
        );
        if (asked) now += 1;
      }
      await saveLinks(tx, ctx.workspaceId, id, findLinks(input.body));
      const jobId = now ? await queueSend(tx, ctx, id, 'blast.send') : null;
      // Not connected: the whole test is saved and starts on Send now.
      const test = ab ? await openTest(tx, ctx, id, ab, live) : null;
      emit('blast', id, 'create', {
        kind: input.kind, subject, audience: audience.length, status: 'queued', ...(fromAddr ? { from: fromAddr } : {}),
        ...(picked ? { list_id: picked.list?.id || null, list_name: picked.name, filter: picked.filter } : {}),
        ...(test ? { ab: { subject_b: ab.subject_b, pct: ab.pct, wait_hours: ab.wait_hours, metric: ab.metric, status: test.status } } : {}),
        ...(attachments.length ? { attachments: attachments.map((a) => a.filename) } : {}),
        ...(authMissing ? { auth_missing: true } : {}),
      });
      return {
        blast: {
          id, kind: input.kind, subject, status: 'queued', audience_count: audience.length, provider_note: note,
          from_addr: fromAddr, attachments, list_name: picked?.name || null,
          ...(test ? { ab: test } : {}),
        },
        counts: { total: audience.length, sent: 0, failed: 0, queued: audience.length },
        ...(input.ab && !ab ? { ab_skipped: `A/B needs at least ${AB_MIN}` } : {}),
        [SEND]: now ? {
          jobId,
          blast: { id, kind: input.kind, subject, body: input.body, ab_subject_b: ab?.subject_b ?? null, ab_winner: null, from_addr: fromAddr },
        } : null,
      };
    },
    // Committed: now the emails, for a few seconds; the send job sends the
    // rest. Answers the send as it stands then (counts.going: on their way).
    after: async (db, ctx, result) => {
      const plan = result[SEND];
      if (!plan) return { result };
      const run = await deliver(db, ctx, plan.blast, { actorId: ctx.user.id, budgetMs: inlineMs() });
      const done = await finishRun(db, ctx, {
        actorId: ctx.user.id, action: 'blast.send', blastId: plan.blast.id, note: run.note,
        payload: runPayload('blast.send', run), done: !run.more, jobId: plan.jobId, nextAt: run.heldUntil || null,
      });
      const { status, audience_count: audienceCount, provider_note: providerNote } = done.blast;
      return {
        result: { ...result, blast: { ...result.blast, status, audience_count: audienceCount, provider_note: providerNote }, counts: done.counts },
        lastSeq: done.lastSeq,
      };
    },
  },

  // "Send me a test": the message as it will go, to the person writing it
  // — their own address, no tracking, no list, nothing on record. The
  // files named are their own uploads not yet on a send (they stay for the
  // real send). Refused while email isn't connected.
  // It goes with placeholders still in it (so the writer sees the layout)
  // and says how many: { placeholders: n }. A link with no address or a
  // fill-in that won't fill stops it. Filled with the writer's own name.
  'blast.test': {
    roles: DESK_ROLES,
    input: z.object({
      kind: z.enum(['newsletter', 'press', 'eblast']),
      subject: z.string().trim().min(1).max(300),
      body: z.string().trim().min(1).max(50000),
      attachment_ids: z.array(z.uuid()).max(ATTACH_COUNT).optional(),
      sender_id: z.uuid().nullish(),
      placeholders_from: PLACEHOLDERS_FROM,
      withoutAuthorized: z.boolean().optional(),
    }),
    handler: async (tx, ctx, input, emit) => {
      input = emailCodes(input);
      const problem = testProblem(input.subject, input.body);
      if (problem) throw httpError(400, problem);
      const { authMissing } = askBeforeSending(await authorizedOf(tx, ctx.workspaceId, { channel: 'email-test' }), input);
      // A test copy keeps nothing on record, except the choice to send it
      // without the Authorized by line ("Send me a test without it").
      if (authMissing) emit('blast_test', newId(), 'create', { kind: input.kind, auth_missing: true });
      if (!emailConfigured()) throw httpError(409, 'Email isn’t connected — nothing can be sent yet');
      if (!ctx.user?.email) throw httpError(409, 'your sign-in has no email address');
      // From the address the real send would go from.
      const from = await resolveFrom(tx, ctx, input.kind, input.sender_id);
      const left = stillToFill(input.subject, input.body, { from: input.placeholders_from }).length;
      return { to: ctx.user.email, placeholders: left, [SEND]: { ...input, from } };
    },
    // Committed (nothing was written): now the one email, outside the lock.
    after: async (db, ctx, result) => {
      const plan = result[SEND];
      const attachments = await loadAttachments(db, ctx.workspaceId, { ids: plan.attachment_ids || [], userId: ctx.user.id });
      const fill = { first: firstOf({ name: ctx.user.name }), campaign: ctx.workspace.name };
      const foot = await footOf(db, ctx.workspaceId, 'email-test');
      const res = await sendEmail({
        from: plan.from || undefined,
        to: ctx.user.email,
        subject: `[Test] ${fillText(plan.subject, fill)}`,
        ...composeBlast(ctx, { kind: plan.kind, body: plan.body, unsubscribeUrl: null, token: null, links: [], attachments, fill, foot }),
      });
      return { result: { to: ctx.user.email, sent: res.status === 'sent', detail: res.detail || null, placeholders: result.placeholders } };
    },
  },

  // "Send now": send one saved blast to everyone on it not yet reached — the
  // 'queued' rows (saved while email wasn't connected) and the 'failed' rows
  // (the provider turned them down) — through the same two phases as
  // blast.send (the handler asks for them; `after` claims and sends them for
  // a few seconds, the send job the rest).
  // A 'sent' row is never touched, so no one gets it twice however often it
  // runs. Refused (409) while email isn't connected: nothing pretends to send.
  // A newsletter subscriber who unsubscribed since is taken off the send
  // (never emailed), and so is an address that bounced for good or reported
  // spam since; its status and sent time follow blast.send's rule.
  // An A/B send saved while email wasn't connected starts its test here: A
  // and B go out, the rest stay held until the winner job (ext/abtests).
  // Answers { blast, counts: { total, sent, failed, queued } } for the whole
  // send after this run, plus resent: { sent, failed, skipped, suppressed? }
  // for this run (skipped: unsubscribed since; suppressed: can't be emailed
  // since — only when there are any).
  'blast.resend': {
    roles: DESK_ROLES,
    input: z.object({ id: uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const blast = (await tx.query(
        `select id, kind, subject, body, status, provider_note, audience_count, sent_at, from_addr,
                ab_status, ab_subject_b, ab_pct, ab_wait_hours, ab_metric, ab_decide_at, ab_winner, ab_decided_at
         from blasts where id = $1 and workspace_id = $2`,
        [input.id, ctx.workspaceId],
      )).rows[0];
      if (!blast) throw httpError(404, 'send not found');
      if (!emailConfigured()) throw httpError(409, "email isn't connected yet — connect it, then send");
      // Not reached yet: queued, failed, or 'sending' long enough ago that
      // the service never answered (sent again with the same key, so the
      // service drops it if it did go). Each is asked for now.
      const waiting = (await tx.query(
        `update blast_recipients set send_asked_at = coalesce(send_asked_at, now())
         where blast_id = $1 and workspace_id = $2 and ${retryable()}
           and ($3::boolean or ab_group is distinct from 'rest')
         returning id`,
        [blast.id, ctx.workspaceId, restReleased(blast)],
      )).rows;
      const starting = blast.ab_status === 'saved';
      if (waiting.length === 0 && !starting) {
        return { blast: blastOut(blast), counts: await blastCounts(tx, ctx.workspaceId, blast.id), resent: { sent: 0, failed: 0, skipped: 0 } };
      }
      await saveLinks(tx, ctx.workspaceId, blast.id, findLinks(blast.body));
      // A saved A/B send starts its test now: A and B go out below.
      const test = starting ? await startTest(tx, ctx, blast.id) : null;
      // On the log: who was asked for (and a test that starts).
      emit('blast', blast.id, 'update', { asked: waiting.length, ...(test ? { ab: test.status } : {}) });
      const jobId = waiting.length ? await queueSend(tx, ctx, blast.id, 'blast.resend') : null;
      return { blast: blastOut(blast), [SEND]: { blast, test, jobId } };
    },
    after: async (db, ctx, result) => {
      const plan = result[SEND];
      if (!plan) return { result };
      const run = await deliver(db, ctx, plan.blast, { actorId: ctx.user.id, budgetMs: inlineMs() });
      const done = await finishRun(db, ctx, {
        actorId: ctx.user.id, action: 'blast.resend', blastId: plan.blast.id, note: run.note,
        payload: runPayload('blast.resend', run, plan.test ? { ab: plan.test.status } : {}),
        done: !run.more, jobId: plan.jobId, nextAt: run.heldUntil || null,
      });
      return {
        result: {
          blast: blastOut(done.blast), counts: done.counts,
          resent: { sent: run.sent, failed: run.failed, skipped: run.skipped, ...(run.suppressed ? { suppressed: run.suppressed } : {}) },
        },
        lastSeq: done.lastSeq,
      };
    },
  },

  // ── Team: invite volunteers and staff; change roles ──
  'member.invite': {
    roles: MANAGER_ONLY,
    input: z.object({
      email: z.string().email().max(320),
      role: z.enum(['manager', 'treasurer', 'staff', 'volunteer']),
    }),
    handler: async (tx, ctx, input, emit) => {
      const email = input.email.toLowerCase();
      const already = (await tx.query(
        `select 1 from memberships m join users u on u.id = m.user_id
         where m.workspace_id = $1 and u.email = $2`,
        [ctx.workspaceId, email],
      )).rows[0];
      if (already) throw httpError(409, `${email} is already on the team`);
      // A live candidate invite isn't replaced from here: the new link would
      // carry no seat, and the candidate would join with the volunteer app.
      const seat = (await tx.query(
        `select c.name from invites i join candidates c on c.id = i.candidate_id and c.workspace_id = i.workspace_id and c.removed_at is null
         where i.workspace_id = $1 and i.email = $2 and i.accepted_at is null and i.expires_at > now() limit 1`,
        [ctx.workspaceId, email],
      )).rows[0];
      if (seat) throw httpError(409, `${seat.name} has a candidate invite — use Settings → Candidates, or cancel it first`);
      const token = randomBytes(24).toString('hex');
      const id = newId();
      // One live link per email: a new invite ("New link") kills the old one.
      const replaced = (await tx.query(
        `update invites set expires_at = now()
         where workspace_id = $1 and email = $2 and accepted_at is null and expires_at > now()
         returning id`,
        [ctx.workspaceId, email],
      )).rows;
      for (const r of replaced) emit('invite', r.id, 'void', { email, replaced_by: id });
      await tx.query(
        `insert into invites (id, workspace_id, email, role, token_hash, created_by, expires_at)
         values ($1, $2, $3, $4, $5, $6, now() + interval '14 days')`,
        [id, ctx.workspaceId, email, input.role,
         createHash('sha256').update(token).digest('hex'), ctx.user.id],
      );
      const joinUrl = `${ctx.publicUrl || ''}/join/${token}`;
      // The token never enters the event log — only who was invited, as what.
      emit('invite', id, 'create', { email, role: input.role });
      return { invite: { id, email, role: input.role }, joinUrl };
    },
    // The email, after the write has committed: never a send inside the
    // campaign's write (IMPL-RULES 7), as the candidate invite does. The
    // answer still says whether it went.
    after: async (db, ctx, result) => {
      const { email, role } = result.invite;
      const mail = await sendEmail({
        essential: true,
        to: email,
        subject: `Join ${ctx.workspace.name} on base.win`,
        text: `${ctx.user.name} invited you to join ${ctx.workspace.name} as ${role}.\n\nSet your password and get started: ${result.joinUrl}\n\nThis link expires in 14 days.`,
      });
      return { result: { ...result, email: mail.status } };
    },
  },

  // Cancel a pending invite: its link stops working at once.
  'member.cancelInvite': {
    roles: MANAGER_ONLY,
    input: z.object({ id: uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const row = (await tx.query(
        `update invites set expires_at = now()
         where id = $1 and workspace_id = $2 and accepted_at is null and expires_at > now()
         returning id, email`,
        [input.id, ctx.workspaceId],
      )).rows[0];
      if (!row) throw httpError(404, 'invite not found');
      emit('invite', row.id, 'void', { email: row.email });
      return { id: row.id };
    },
  },

  'member.setRole': {
    roles: MANAGER_ONLY,
    input: z.object({ user_id: uuid(), role: z.enum(['manager', 'treasurer', 'staff', 'volunteer']) }),
    handler: async (tx, ctx, input, emit) => {
      if (await isDemoAccount(tx, input.user_id)) throw httpError(409, DEMO_KEEPS);
      if (input.user_id === ctx.user.id && input.role !== 'manager') {
        throw httpError(400, 'you cannot remove your own manager role');
      }
      // A candidate's seat (ext/candidates) is only ever a volunteer's.
      const seat = input.role === 'volunteer' ? null : (await tx.query(
        `select u.name from candidates c join users u on u.id = c.user_id
         where c.workspace_id = $1 and c.user_id = $2 and c.removed_at is null`,
        [ctx.workspaceId, input.user_id],
      )).rows[0];
      if (seat) throw httpError(409, `${seat.name} is a candidate — unlink them under Candidates first`);
      const n = await tx.query(
        'update memberships set role = $3 where user_id = $1 and workspace_id = $2',
        [input.user_id, ctx.workspaceId, input.role],
      );
      if (n.affectedRows === 0) throw httpError(404, 'member not found');
      emit('membership', input.user_id, 'update', { role: input.role });
      return { user_id: input.user_id, role: input.role };
    },
  },

  // Someone who has left the campaign: their membership goes, every session
  // of theirs ends at once (the app signs them out on its next request), and
  // they leave any turfs. What they did stays on the record under their
  // name. A new invite lets them back in with the same account.
  'member.remove': {
    roles: MANAGER_ONLY,
    input: z.object({ user_id: uuid() }),
    handler: async (tx, ctx, input, emit) => {
      if (await isDemoAccount(tx, input.user_id)) throw httpError(409, DEMO_KEEPS);
      if (input.user_id === ctx.user.id) throw httpError(400, 'you cannot remove yourself');
      const n = await tx.query(
        'delete from memberships where user_id = $1 and workspace_id = $2',
        [input.user_id, ctx.workspaceId],
      );
      if (n.affectedRows === 0) throw httpError(404, 'member not found');
      await tx.query('delete from sessions where user_id = $1 and workspace_id = $2', [input.user_id, ctx.workspaceId]);
      await tx.query('delete from turf_members where user_id = $1 and workspace_id = $2', [input.user_id, ctx.workspaceId]);
      emit('membership', input.user_id, 'void', {});
      return { user_id: input.user_id };
    },
  },

  // ── Workspace settings (website link for public pages, cap override, …) ──
  'workspace.update': {
    roles: MANAGER_ONLY,
    input: z.object({
      name: z.string().trim().min(1).max(200).nullish(),
      candidate: z.string().max(200).nullish(),
      website: z.string().max(500).nullish(), // e.g. the Imagine Surrey site
      // Shown on the donate page when card payments aren't connected, e.g.
      // "E-transfer to donate@imaginesurrey.ca" or a cheque mailing address.
      donate_instructions: z.string().max(2000).nullish(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const cur = (await tx.query(
        'select settings from workspaces where id = $1', [ctx.workspaceId],
      )).rows[0];
      const settings = typeof cur.settings === 'string' ? JSON.parse(cur.settings) : (cur.settings || {});
      if (input.website !== undefined && input.website !== null) settings.website = input.website;
      if (input.donate_instructions !== undefined && input.donate_instructions !== null) settings.donateInstructions = input.donate_instructions;
      await tx.query(
        `update workspaces set name = coalesce($2, name), candidate = coalesce($3, candidate), settings = $4
         where id = $1`,
        [ctx.workspaceId, input.name || null, input.candidate ?? null, JSON.stringify(settings)],
      );
      emit('workspace', ctx.workspaceId, 'update', { name: input.name, candidate: input.candidate, website: input.website, donate_instructions: input.donate_instructions });
      return { ok: true };
    },
  },
};

const SOCIALS_SHAPE = z.partialRecord(z.enum(SOCIAL_PLATFORMS), z.string().max(300));
export const personFieldExtensions = {
  // First and last, kept apart as the campaign's lists keep them (ext/names
  // keeps name — the whole — in step).
  first_name: z.string().trim().max(150).nullish(),
  middle_name: z.string().trim().max(150).nullish(),
  last_name: z.string().trim().max(150).nullish(),
  unit: z.string().max(40).nullish(),
  city: z.string().max(120).nullish(),
  postal: z.string().max(20).nullish(),
  lat: z.number().min(-90).max(90).nullish(),
  lng: z.number().min(-180).max(180).nullish(),
  tags: z.array(z.string().trim().min(1).max(40)).max(50).nullish(),
  socials: SOCIALS_SHAPE.nullish(),
};

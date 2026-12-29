// Your circle: what a turf's captain sees of their own crew, and the
// thank-you they write (build plan WP-18; the mockup "Captain: your
// circle": named people, what each did and the blocks they lit, with a
// thank-you the captain writes in their own words).
//
// A circle is a turf's crew, as the turf's captain sees it. Nothing new is
// kept about who is in it: turf_members says that (ext/blocks turf.captain).
//
//   GET /api/circle         for a captain: each turf they captain, its crew
//                           by name, and for the last seven days each one's
//                           doors, conversations and blocks lit. The captain
//                           is not in their own list. Nobody else gets
//                           anything: { circles: [] }.
//   GET /api/circle/thanks  the thank-yous written to me in the last thirty
//                           days, newest first, ten at most
//   circle.thank            a captain thanks one of their crew: their own
//                           words, 280 characters, once a day a person. It
//                           shows on that person's Today. No text, no email:
//                           it costs nothing.
//   circle.seen             I have read mine
//
// A captain already sees their crew by name (GET /blocks/captain). The
// counts are the crew member's own logged work, the same numbers their own
// shift wrap shows them. The words of a thank-you stay in circle_thanks and
// out of the event log.
import { Hono } from 'hono';
import { z } from 'zod';
import { newId } from '../../lib/events.js';
import { httpError } from '../../actions/util.js';
import { now } from '../../lib/clock.js';
import { turfCrews, myTalks, myBlocks } from '../blocks/numbers.js';

export const sql = `
create table if not exists circle_thanks (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  turf_id uuid references turfs(id) on delete set null,
  from_user uuid not null references users(id) on delete cascade,
  to_user uuid not null references users(id) on delete cascade,
  words text not null,
  created_at timestamptz not null default now(),
  seen_at timestamptz
);
create index if not exists circle_thanks_to_idx on circle_thanks (workspace_id, to_user, created_at);
`;

export const DAYS = 7;
export const MAX_WORDS = 280;
export const MAX_CREW = 40;
const THANKS_DAYS = 30;
const THANKS_SHOWN = 10;
const DAY_MS = 86_400_000;
const ANY = ['manager', 'treasurer', 'staff', 'volunteer'];

// The turfs this member captains, each with the rest of its crew.
const circlesOf = async (db, ws, userId) => (await turfCrews(db, ws))
  .filter((t) => t.captain === userId)
  .map((t) => ({ id: t.id, name: t.name, color: t.color || null, members: (t.members || []).filter((m) => m.id !== userId).slice(0, MAX_CREW) }));

export const api = new Hono();
api.get('/circle', async (c) => {
  const db = c.get('db');
  const ctx = c.get('ctx');
  const ws = ctx.workspaceId;
  const circles = await circlesOf(db, ws, ctx.user.id);
  if (!circles.length) return c.json({ circles: [], days: DAYS });
  const to = new Date(now()).toISOString();
  const from = new Date(now() - DAYS * DAY_MS).toISOString();
  const ids = [...new Set(circles.flatMap((x) => x.members.map((m) => m.id)))];
  const did = new Map();
  for (const id of ids) {
    const [talks, blocks] = await Promise.all([myTalks(db, ws, id, from, to), myBlocks(db, ws, id, from, to)]);
    did.set(id, { ...talks, blocks: blocks.length });
  }
  const thanked = new Map((ids.length ? (await db.query(
    `select to_user, max(created_at) as at from circle_thanks
      where workspace_id = $1 and from_user = $2 and to_user = any($3::uuid[]) group by to_user`,
    [ws, ctx.user.id, ids],
  )).rows : []).map((r) => [r.to_user, r.at]));
  return c.json({
    days: DAYS,
    circles: circles.map((x) => ({
      turf: { id: x.id, name: x.name, color: x.color },
      members: x.members.map((m) => ({
        id: m.id, name: m.name, ...did.get(m.id),
        thanked_at: thanked.get(m.id) || null,
        can_thank: !thanked.get(m.id) || now() - new Date(thanked.get(m.id)).getTime() >= DAY_MS,
      })),
    })),
  });
});

api.get('/circle/thanks', async (c) => {
  const db = c.get('db');
  const ctx = c.get('ctx');
  const rows = (await db.query(
    `select k.id, k.words, k.created_at, k.seen_at, u.name as from_name, t.name as turf
       from circle_thanks k join users u on u.id = k.from_user
       left join turfs t on t.id = k.turf_id
      where k.workspace_id = $1 and k.to_user = $2 and k.created_at >= $3::timestamptz
      order by k.created_at desc, k.id limit ${THANKS_SHOWN}`,
    [ctx.workspaceId, ctx.user.id, new Date(now() - THANKS_DAYS * DAY_MS).toISOString()],
  )).rows;
  const thanks = rows.map((r) => ({ id: r.id, words: r.words, from: r.from_name, turf: r.turf || null, at: r.created_at, unseen: !r.seen_at }));
  return c.json({ thanks, unseen: thanks.filter((x) => x.unseen).length });
});

export const actions = {
  'circle.thank': {
    roles: ANY,
    input: z.object({ turf_id: z.uuid(), user_id: z.uuid(), words: z.string().trim().min(1).max(MAX_WORDS) }),
    handler: async (tx, ctx, input, emit) => {
      const circle = (await circlesOf(tx, ctx.workspaceId, ctx.user.id)).find((x) => x.id === input.turf_id);
      if (!circle) throw httpError(403, 'Only a turf’s captain can thank its crew');
      if (!circle.members.some((m) => m.id === input.user_id)) throw httpError(404, 'They are not on this turf');
      const last = (await tx.query(
        'select max(created_at) as at from circle_thanks where workspace_id = $1 and from_user = $2 and to_user = $3',
        [ctx.workspaceId, ctx.user.id, input.user_id],
      )).rows[0]?.at;
      if (last && now() - new Date(last).getTime() < DAY_MS) throw httpError(409, 'You thanked them today already');
      const id = newId();
      await tx.query(
        'insert into circle_thanks (id, workspace_id, turf_id, from_user, to_user, words, created_at) values ($1, $2, $3, $4, $5, $6, $7)',
        [id, ctx.workspaceId, circle.id, ctx.user.id, input.user_id, input.words, new Date(now()).toISOString()],
      );
      // The log says a thank-you was written, to whom; the words stay in the table.
      emit('circle_thanks', id, 'create', { turf_id: circle.id, to_user: input.user_id });
      return { id };
    },
  },
  'circle.seen': {
    roles: ANY,
    input: z.object({}),
    handler: async (tx, ctx) => {
      await tx.query('update circle_thanks set seen_at = now() where workspace_id = $1 and to_user = $2 and seen_at is null', [ctx.workspaceId, ctx.user.id]);
      return { ok: true };
    },
  },
};

export const exportTables = ['circle_thanks'];

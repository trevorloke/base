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
//   GET /api/circle/mine    for a crew member: the circles of the turfs they
//                           are on, once the captain has said where it talks
//   circle.set              a captain names their circle, says where it
//                           talks (the plan's Circle record: name, channel,
//                           captain, members, topics; WhatsApp, text group,
//                           Facebook group or in person, plus Signal and
//                           Telegram) and may paste the group's own invite
//                           link and up to five topics
//
// base.win sends nothing into anyone's group: the captain runs it in their
// own app, and the crew join it there. An invite link is taken only from
// the chosen app's own address (LINK_HOSTS), so a crew member is never sent
// anywhere else, and it stays out of the event log: whoever holds it can
// join the group.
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
create table if not exists circles (
  turf_id uuid primary key references turfs(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  title text not null,
  channel text not null,
  link text,
  topics jsonb not null default '[]'::jsonb,
  set_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists circles_ws_idx on circles (workspace_id);
`;

export const DAYS = 7;
export const MAX_WORDS = 280;
export const MAX_CREW = 40;
export const CHANNELS = ['whatsapp', 'signal', 'telegram', 'facebook', 'text', 'inperson'];
export const MAX_TOPICS = 5;
// Where an invite link may point, by channel. A text group and a circle
// that meets in person have none.
export const LINK_HOSTS = {
  whatsapp: ['chat.whatsapp.com'],
  signal: ['signal.group'],
  telegram: ['t.me'],
  facebook: ['www.facebook.com', 'facebook.com', 'm.facebook.com'],
};
// The link as kept, or null when it isn't one of the channel's own.
export const groupLink = (channel, link) => {
  if (!link) return null;
  let u;
  try { u = new URL(String(link).trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (!(LINK_HOSTS[channel] || []).includes(u.hostname.toLowerCase())) return null;
  if (channel === 'facebook' && !/^\/groups\/[^/]+/.test(u.pathname)) return null;
  // The invite itself: a path, or for Signal the part after the #.
  if ((u.pathname + u.hash).length < 3) return null;
  return u.toString();
};
const groupOf = (r) => (r ? {
  title: r.title, channel: CHANNELS.includes(r.channel) ? r.channel : 'inperson',
  link: groupLink(r.channel, r.link),
  topics: (typeof r.topics === 'string' ? JSON.parse(r.topics) : r.topics) || [],
} : null);
const groupsOf = async (db, ws, turfIds) => new Map((turfIds.length ? (await db.query(
  'select turf_id, title, channel, link, topics from circles where workspace_id = $1 and turf_id = any($2::uuid[])', [ws, turfIds],
)).rows : []).map((r) => [r.turf_id, groupOf(r)]));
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
  const groups = await groupsOf(db, ws, circles.map((x) => x.id));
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
      group: groups.get(x.id) || null,
      members: x.members.map((m) => ({
        id: m.id, name: m.name, ...did.get(m.id),
        thanked_at: thanked.get(m.id) || null,
        can_thank: !thanked.get(m.id) || now() - new Date(thanked.get(m.id)).getTime() >= DAY_MS,
      })),
    })),
  });
});

// The circles I am in as crew: only those whose captain has set one up.
api.get('/circle/mine', async (c) => {
  const db = c.get('db');
  const ctx = c.get('ctx');
  const ws = ctx.workspaceId;
  const turfs = (await turfCrews(db, ws)).filter((t) => t.captain && t.captain !== ctx.user.id && (t.members || []).some((m) => m.id === ctx.user.id));
  const groups = await groupsOf(db, ws, turfs.map((t) => t.id));
  return c.json({
    circles: turfs.filter((t) => groups.get(t.id)).map((t) => ({
      turf: { id: t.id, name: t.name, color: t.color || null },
      captain: t.members.find((m) => m.id === t.captain)?.name || null,
      ...groups.get(t.id),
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
  'circle.set': {
    roles: ANY,
    input: z.object({
      turf_id: z.uuid(),
      title: z.string().trim().min(1).max(60),
      channel: z.enum(CHANNELS),
      link: z.string().trim().max(300).nullish(),
      topics: z.array(z.string().trim().min(1).max(40)).max(MAX_TOPICS).default([]),
    }),
    handler: async (tx, ctx, input, emit) => {
      const circle = (await circlesOf(tx, ctx.workspaceId, ctx.user.id)).find((x) => x.id === input.turf_id);
      if (!circle) throw httpError(403, 'Only a turf’s captain can set up its circle');
      const asked = input.link ? input.link : null;
      const link = groupLink(input.channel, asked);
      if (asked && !LINK_HOSTS[input.channel]) throw httpError(400, 'This kind of circle has no link');
      if (asked && !link) throw httpError(400, 'Paste the invite link from the group itself');
      const topics = [...new Set(input.topics)];
      await tx.query(
        `insert into circles (turf_id, workspace_id, title, channel, link, topics, set_by, updated_at)
         values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
         on conflict (turf_id) do update set title = excluded.title, channel = excluded.channel, link = excluded.link,
           topics = excluded.topics, set_by = excluded.set_by, updated_at = excluded.updated_at`,
        [circle.id, ctx.workspaceId, input.title, input.channel, link, JSON.stringify(topics), ctx.user.id, new Date(now()).toISOString()],
      );
      // The log says the circle was set up and where it talks; the invite link stays in the table.
      emit('circles', circle.id, 'update', { title: input.title, channel: input.channel, topics, has_link: !!link });
      return { title: input.title, channel: input.channel, link, topics };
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

export const exportTables = ['circle_thanks', 'circles'];

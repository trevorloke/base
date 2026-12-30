// The block model (build plan WP-25): the city's blocks, from the city's
// own open data, and which of them the campaign has lit. A block is lit
// once anyone living on it has had a real conversation with the campaign.
// The City screen (WP-09) is drawn from this.
//
//   geojson.js  blocks out of a GeoJSON file (pure)
//   rules.js    what a neighbourhood needs, and the win meter (pure)
//   numbers.js  the counting, in SQL
//
//   blocks.load   a manager loads the city's blocks: the open data file,
//                 optionally a second file of neighbourhood shapes. Loading
//                 again replaces what was there: blocks are the city's
//                 shapes and hold nothing of the campaign's own.
//   blocks.clear  a manager takes them away
//   GET /blocks   the desk: every block with its people, its conversations
//                 and whether it is lit; the neighbourhoods with what each
//                 needs; the win meter; the turfs, each with its crew and
//                 its blocks. ?shapes=0 leaves the corners out.
//
// A block belongs to the turf its middle falls in, and a lit block is shown
// in that turf's colour: the turf's people are its crew (turf.assign).
//
// No conversation is copied onto a block: a conversation is a contact with
// a person, the person has a place, and the place falls on a block. So a
// person who moves, or a block file loaded again, never leaves a count
// behind. The counts are kept a minute per campaign and dropped when a
// conversation is logged or people come in, so a logged conversation lights
// its block on the next read. Screens are told at once that it changed
// (ext/live), so the next read is within a second or two.
import { Hono } from 'hono';
import { z } from 'zod';
import { racesFor } from '@base-win/shared/canvass';
import { newId } from '../../lib/events.js';
import { httpError } from '../../actions/util.js';
import { readSettings } from '../pathtowin/actions.js';
import { winNumber } from '../pathtowin/rules.js';
import { blocksFrom, shapeOf, MAX_BLOCKS } from './geojson.js';
import { pointInPolygon } from '../../lib/geo.js';
import { blockRows, turfCrews, myBlocks, lastShiftOf, myTalks, shiftsOn, placesHeld } from './numbers.js';
import { isoDayIn } from '@base-win/shared/i18n/format.js';
import { now } from '../../lib/clock.js';
import { shareOf, tally, meterOf, ownersOf, mineOf, SCOPES, SCOPE_NAMES, scopeFor, isLit, litAt, playOf, saturdayOf, PLAY_WEEKS } from './rules.js';

export const sql = `
create table if not exists blocks (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  name text not null,
  neighbourhood text not null default '',
  polygon jsonb not null,
  s double precision not null,
  w double precision not null,
  n double precision not null,
  e double precision not null,
  pts text not null,
  source text,
  created_at timestamptz not null default now()
);
create index if not exists blocks_ws_idx on blocks (workspace_id, neighbourhood);
-- The holes cut out of a block that wraps another, each as pts is kept.
alter table blocks add column if not exists holes jsonb not null default '[]'::jsonb;
-- A turf's captain: one of the people it is given to (turf.captain). Taking
-- the turf from them takes this with it, since it is on their row.
alter table turf_members add column if not exists captain boolean not null default false;
-- What the campaign's map covers, once a manager has said (rules.js SCOPES).
create table if not exists map_scopes (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  scope text not null,
  lit_percent int not null default 0 check (lit_percent >= 0 and lit_percent <= 100),
  updated_at timestamptz not null default now()
);
-- The first list of scopes was a check on the column; the action's own list (rules.js SCOPES) is the rule now.
alter table map_scopes drop constraint if exists map_scopes_scope_check;
`;

const KEEP_MS = 60_000;
// workspace id → { at, stale, promise }
const kept = new Map();
export const forget = (ws) => { const k = kept.get(ws); if (k) k.stale = true; };
export const _forgetBlocksForTest = () => kept.clear();
// What this campaign's map covers: what a manager chose, else what its
// kind of election suggests (rules.js scopeFor).
export const scopeOf = async (db, ws) => {
  const row = (await db.query('select scope, lit_percent from map_scopes where workspace_id = $1', [ws])).rows[0];
  const scope = row && SCOPES[row.scope] ? row.scope
    : scopeFor((await db.query('select jurisdiction from workspaces where id = $1', [ws])).rows[0]?.jurisdiction);
  return { scope, unit: SCOPES[scope].unit, group: SCOPES[scope].group, lit_percent: row ? Number(row.lit_percent) : SCOPES[scope].lit_percent, chosen: Boolean(row) };
};
const rowsFor = (db, ws, fresh) => {
  const k = kept.get(ws);
  const age = k ? Date.now() - k.at : Infinity;
  // A count stands until something it counts changes (forget), or a minute.
  // Readers arriving together share the one count under way.
  if (k && !fresh && !k.stale && age < KEEP_MS) return k.promise;
  const next = { at: Date.now(), stale: false, promise: Promise.all([blockRows(db, ws), turfCrews(db, ws), scopeOf(db, ws)])
      .then(([counted, turfs, scope]) => {
        // Each row says whether it is lit, by this campaign's rule.
        const rows = counted.map((r) => ({ ...r, lit: isLit(r, scope.lit_percent) }));
        return { rows, scope, ...ownersOf(rows, turfs, pointInPolygon), at: new Date().toISOString() };
      }),
  };
  next.promise.catch(() => { if (kept.get(ws) === next) kept.delete(ws); });
  kept.set(ws, next);
  return next.promise;
};

const file = z.union([z.record(z.string(), z.any()), z.array(z.any())]);
const field = z.string().trim().max(60).optional();

export const actions = {
  'blocks.load': {
    roles: ['manager'],
    input: z.object({
      geojson: file, name_field: field, neighbourhood_field: field,
      neighbourhoods: file.optional(), neighbourhoods_field: field,
      source: z.string().trim().max(200).optional(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const { unit } = await scopeOf(tx, ctx.workspaceId);
      const { blocks, skipped } = blocksFrom(input.geojson, {
        unit,
        nameField: input.name_field, neighbourhoodField: input.neighbourhood_field,
        neighbourhoods: input.neighbourhoods, neighbourhoodsField: input.neighbourhoods_field,
      });
      if (!blocks.length) throw httpError(400, 'No blocks found in that file. It needs GeoJSON polygons');
      if (blocks.length > MAX_BLOCKS) throw httpError(400, `That file has ${blocks.length} blocks. The most is ${MAX_BLOCKS}`);
      await tx.query('delete from blocks where workspace_id = $1', [ctx.workspaceId]);
      const PER = 200;
      for (let at = 0; at < blocks.length; at += PER) {
        const part = blocks.slice(at, at + PER);
        const vals = [];
        const marks = part.map((b, i) => {
          const sh = shapeOf(b.polygon, b.holes);
          vals.push(newId(), b.name, b.neighbourhood, JSON.stringify(b.polygon), sh.s, sh.w, sh.n, sh.e, sh.pts, JSON.stringify(sh.holes));
          const o = i * 10 + 2;
          return `($${o + 1}, $1, $${o + 2}, $${o + 3}, $${o + 4}::jsonb, $${o + 5}, $${o + 6}, $${o + 7}, $${o + 8}, $${o + 9}, $2, $${o + 10}::jsonb)`;
        });
        await tx.query(
          `insert into blocks (id, workspace_id, name, neighbourhood, polygon, s, w, n, e, pts, source, holes) values ${marks.join(', ')}`,
          [ctx.workspaceId, input.source || null, ...vals],
        );
      }
      const neighbourhoods = new Set(blocks.map((b) => b.neighbourhood).filter(Boolean)).size;
      emit('block', ctx.workspaceId, 'create', { blocks: blocks.length, neighbourhoods, skipped, source: input.source || null });
      return { blocks: blocks.length, neighbourhoods, skipped };
    },
  },
  // A turf's captain: one of the people it is given to, or nobody (null).
  // The desk names them; a turf has at most one.
  'turf.captain': {
    roles: ['manager', 'staff'],
    input: z.object({ turf_id: z.uuid(), user_id: z.uuid().nullable() }),
    handler: async (tx, ctx, input, emit) => {
      const turf = (await tx.query('select id from turfs where id = $1 and workspace_id = $2 and deleted_at is null', [input.turf_id, ctx.workspaceId])).rows[0];
      if (!turf) throw httpError(404, 'turf not found');
      if (input.user_id) {
        const on = (await tx.query('select 1 from turf_members where turf_id = $1 and user_id = $2 and workspace_id = $3', [input.turf_id, input.user_id, ctx.workspaceId])).rows[0];
        if (!on) throw httpError(400, 'Give them the turf first: a captain is one of its crew');
      }
      await tx.query('update turf_members set captain = false where turf_id = $1 and workspace_id = $2 and captain = true', [input.turf_id, ctx.workspaceId]);
      if (input.user_id) await tx.query('update turf_members set captain = true where turf_id = $1 and user_id = $2 and workspace_id = $3', [input.turf_id, input.user_id, ctx.workspaceId]);
      emit('turf', input.turf_id, 'update', { captain: input.user_id });
      return { turf_id: input.turf_id, user_id: input.user_id };
    },
  },

  // What the map covers, and when a unit lights. A manager's call: it
  // changes what every count on the screen means.
  'blocks.scope': {
    roles: ['manager'],
    input: z.object({ scope: z.enum(SCOPE_NAMES), lit_percent: z.number().int().min(0).max(100).optional() }),
    handler: async (tx, ctx, input, emit) => {
      const before = await scopeOf(tx, ctx.workspaceId);
      // A new scope starts at its own rule; the same scope keeps the campaign's.
      const pct = input.lit_percent ?? (before.scope === input.scope ? before.lit_percent : SCOPES[input.scope].lit_percent);
      await tx.query(
        `insert into map_scopes (workspace_id, scope, lit_percent) values ($1, $2, $3)
         on conflict (workspace_id) do update set scope = excluded.scope, lit_percent = excluded.lit_percent, updated_at = now()`,
        [ctx.workspaceId, input.scope, pct],
      );
      emit('block', ctx.workspaceId, 'update', { scope: input.scope, lit_percent: pct });
      return { scope: input.scope, unit: SCOPES[input.scope].unit, group: SCOPES[input.scope].group, lit_percent: pct, chosen: true };
    },
  },
  'blocks.clear': {
    roles: ['manager'],
    input: z.object({}),
    handler: async (tx, ctx, _input, emit) => {
      const gone = (await tx.query('select count(*)::int as n from blocks where workspace_id = $1', [ctx.workspaceId])).rows[0].n;
      await tx.query('delete from blocks where workspace_id = $1', [ctx.workspaceId]);
      emit('block', ctx.workspaceId, 'update', { blocks: 0, removed: gone });
      return { blocks: gone };
    },
  },
};

// The first race the campaign has set a number for (shared/canvass.js
// SLATES, in order): its supporters needed is what the blocks are for.
const raceOf = async (db, ws) => {
  const saved = await readSettings(db, ws);
  const { jurisdiction } = (await db.query('select jurisdiction from workspaces where id = $1', [ws])).rows[0] || {};
  for (const s of racesFor(jurisdiction)) {
    const win = winNumber(saved.races[s.code] || null);
    if (win) return { code: s.code, label: s.label, supporters_needed: win.supporters };
  }
  return null;
};

// The city in numbers, with no shapes: for readers on the server that want
// the same count the City screen shows (Ask base.win's city tool).
export const cityNumbers = async (db, ws) => {
  const [{ rows, scope }, race] = await Promise.all([rowsFor(db, ws, false), raceOf(db, ws)]);
  const people = rows.reduce((x, r) => x + r.people, 0);
  const neighbourhoods = tally(rows, race ? shareOf(race.supporters_needed, people) : null);
  return { blocks: rows.length, lit: rows.filter((r) => r.lit).length, people_on_blocks: people, scope: scope.scope, unit: scope.unit, group: scope.group, race, meter: meterOf(neighbourhoods), neighbourhoods };
};

export const api = new Hono();
api.get('/blocks', async (c) => {
  const db = c.get('db');
  const ws = c.get('ctx').workspaceId;
  const [{ rows, owners, turfs, scope, at }, race] = await Promise.all([rowsFor(db, ws, c.req.query('fresh') === '1'), raceOf(db, ws)]);
  const people = rows.reduce((a, r) => a + r.people, 0);
  const neighbourhoods = tally(rows, race ? shareOf(race.supporters_needed, people) : null);
  const shapes = c.req.query('shapes') !== '0';
  return c.json({
    // lit_at: how many of its people must be reached for it to light (1 under the block's rule).
    blocks: rows.map(({ polygon, ...r }) => ({ ...r, lit_at: litAt(r.people, scope.lit_percent), turf_id: owners.get(r.id) || null, ...(shapes ? { polygon } : {}) })),
    scope,
    turfs,
    neighbourhoods, people, lit: rows.filter((r) => r.lit).length,
    race, meter: meterOf(neighbourhoods), computed_at: at,
  });
});

// A member's own blocks: the ones they have had a conversation on, and how
// the neighbourhoods they worked in are doing. For anyone signed in: it
// carries block names and counts only, no person and no win number.
api.get('/blocks/mine', async (c) => {
  const db = c.get('db');
  const ctx = c.get('ctx');
  const ws = ctx.workspaceId;
  const { rows, scope } = await rowsFor(db, ws, false);
  // One person's conversations light blocks, not ridings: nothing to show on a province's map.
  if (!rows.length || scope.unit !== 'block') return c.json({ loaded: false, blocks: [], lit: 0, first: 0, neighbourhoods: [] });
  return c.json({ loaded: true, ...mineOf(rows, await myBlocks(db, ws, ctx.user.id)) });
});

// A captain's own turfs (turf.captain), for their Today: each turf's crew by
// name, how many of its blocks are lit, and the blocks with people on file
// that are still dark, by the block's name, so the captain knows where to
// send the crew next. Counts and block names only: no person on a block,
// and nothing that comes from the win number. Empty for anyone who is not a
// captain, and on a map of ridings.
const DARK_SHOWN = 12;
api.get('/blocks/captain', async (c) => {
  const db = c.get('db');
  const ctx = c.get('ctx');
  const { rows, owners, turfs, scope } = await rowsFor(db, ctx.workspaceId, false);
  const mine = scope.unit === 'block' ? turfs.filter((t) => t.captain === ctx.user.id) : [];
  // What the crew's own share links brought in (site_actions.referrer_id,
  // ext/socials): one number a turf, the captain's own link included.
  const brought = new Map();
  for (const t of mine) {
    brought.set(t.id, (await db.query(
      `select count(distinct a.person_id)::int as n
         from site_actions a
         join persons p on p.id = a.referrer_id and p.workspace_id = a.workspace_id and p.deleted_at is null
         join users u on lower(u.email) = lower(p.email)
        where a.workspace_id = $1 and a.person_id is not null and u.id = any($2::uuid[])`,
      [ctx.workspaceId, t.members.map((m) => m.id)],
    )).rows[0].n);
  }
  return c.json({
    turfs: mine.map((t) => {
      const dark = rows.filter((r) => owners.get(r.id) === t.id && r.people > 0 && !r.lit).map((r) => r.name);
      return { id: t.id, name: t.name, color: t.color, crew: t.crew, blocks: t.blocks, lit: t.lit, brought: brought.get(t.id) || 0, dark: dark.slice(0, DARK_SHOWN), dark_more: Math.max(0, dark.length - DARK_SHOWN) };
    }),
  });
});

// Crew colours on a member's own map: the lit blocks of the turfs they are
// on, each with its outline and its turf's colour. Outlines only: no count,
// no person, nothing about a dark block or another crew's turf. Empty on a
// map of ridings, and capped so a phone never draws a whole city.
const LIT_SHOWN = 600;
api.get('/blocks/lit', async (c) => {
  const db = c.get('db');
  const ctx = c.get('ctx');
  const { rows, owners, turfs, scope } = await rowsFor(db, ctx.workspaceId, false);
  if (scope.unit !== 'block') return c.json({ blocks: [] });
  const mine = new Map(turfs.filter((t) => t.members.some((m) => m.id === ctx.user.id)).map((t) => [t.id, t.color]));
  const blocks = rows.filter((r) => r.lit && mine.has(owners.get(r.id))).slice(0, LIT_SHOWN)
    .map((r) => ({ id: r.id, polygon: r.polygon, turf_id: owners.get(r.id), color: mine.get(owners.get(r.id)) || null }));
  return c.json({ blocks });
});

// The shift wrap: the shift a member just finished, with what they logged
// on it and the blocks they talked on and lit. From half an hour before it
// began to an hour after it ended, since people start early and log late.
// Works before any blocks are loaded: then it is doors and conversations.
const EARLY_MS = 30 * 60_000;
const LATE_MS = 60 * 60_000;
api.get('/blocks/wrap', async (c) => {
  const db = c.get('db');
  const ctx = c.get('ctx');
  const ws = ctx.workspaceId;
  const shift = await lastShiftOf(db, ws, ctx.user.email);
  if (!shift) return c.json({ shift: null });
  const from = new Date(new Date(shift.starts_at).getTime() - EARLY_MS).toISOString();
  const to = new Date(new Date(shift.ends_at).getTime() + LATE_MS).toISOString();
  const [talks, { rows, scope }] = await Promise.all([myTalks(db, ws, ctx.user.id, from, to), rowsFor(db, ws, false)]);
  const mine = rows.length && scope.unit === 'block' ? mineOf(rows, await myBlocks(db, ws, ctx.user.id, from, to)) : null;
  return c.json({
    shift: { id: shift.id, title: shift.title, starts_at: shift.starts_at, ends_at: shift.ends_at },
    ...talks, loaded: rows.length > 0 && scope.unit === 'block', blocks: mine?.lit ?? 0, first: mine?.first ?? 0,
  });
});

// Play Saturday, for the desk: what the coming Saturday's shifts could
// light (rules.js playOf). Only on a map of blocks; a map of ridings or
// wards has no turfs to walk.
const DAY_MS = 86_400_000;
api.get('/blocks/saturday', async (c) => {
  const db = c.get('db');
  const ctx = c.get('ctx');
  const ws = ctx.workspaceId;
  const tz = ctx.workspace?.settings?.tz || 'America/Vancouver';
  const at = now();
  const day = saturdayOf(Array.from({ length: 7 }, (_, i) => isoDayIn(tz, new Date(at + i * DAY_MS))));
  const [{ rows, owners, scope }, race] = await Promise.all([rowsFor(db, ws, c.req.query('fresh') === '1'), raceOf(db, ws)]);
  if (scope.unit !== 'block' || !rows.length) return c.json({ day, available: false, shifts: [] });
  const from = new Date(at - PLAY_WEEKS * 7 * DAY_MS);
  const [shifts, places] = await Promise.all([shiftsOn(db, ws, tz, day), placesHeld(db, ws, from.toISOString(), new Date(at).toISOString())]);
  const people = rows.reduce((a, r) => a + r.people, 0);
  const lately = rows.filter((r) => r.lit && r.first_at && new Date(r.first_at).getTime() >= from.getTime()).length;
  return c.json({
    day, available: true, shifts,
    ...playOf({
      rows, owners, share: race ? shareOf(race.supporters_needed, people) : null,
      shifts: shifts.map((s) => ({ id: s.id, people: s.people, turfs: s.turfs.map((t) => t.id) })),
      history: { blocks: lately, places, weeks: PLAY_WEEKS },
    }),
  });
});

// A logged conversation, an import, the sample, a person moved or removed:
// the next read counts again.
const MOVES = /^(import\.|sample\.)/;
export const hooks = {
  events: async (_tx, meta, events) => {
    if (MOVES.test(String(meta.action || '')) || events.some((e) => ['contact', 'person', 'block', 'turf'].includes(e.entityType))) forget(meta.workspaceId);
  },
};

// A city's file of blocks is far bigger than a form.
export const bodyMax = { '/api/actions/blocks.load': 16 * 1024 * 1024 };
export const deskOnlyReads = ['/blocks', '/blocks/saturday'];
export const exportTables = ['blocks', 'map_scopes'];

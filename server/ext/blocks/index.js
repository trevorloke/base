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
// its block on the next read (at most one recount every 10 seconds).
import { Hono } from 'hono';
import { z } from 'zod';
import { SLATES } from '@base-win/shared/canvass';
import { newId } from '../../lib/events.js';
import { httpError } from '../../actions/util.js';
import { readSettings } from '../pathtowin/actions.js';
import { winNumber } from '../pathtowin/rules.js';
import { blocksFrom, shapeOf, MAX_BLOCKS } from './geojson.js';
import { pointInPolygon } from '../../lib/geo.js';
import { blockRows, turfCrews, myBlocks, lastShiftOf, myTalks } from './numbers.js';
import { shareOf, tally, meterOf, ownersOf, mineOf } from './rules.js';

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
`;

const KEEP_MS = 60_000;
const RECOUNT_MS = 10_000;
// workspace id → { at, stale, promise }
const kept = new Map();
export const forget = (ws) => { const k = kept.get(ws); if (k) k.stale = true; };
export const _forgetBlocksForTest = () => kept.clear();
const rowsFor = (db, ws, fresh) => {
  const k = kept.get(ws);
  const age = k ? Date.now() - k.at : Infinity;
  if (k && !fresh && (age < RECOUNT_MS || (!k.stale && age < KEEP_MS))) return k.promise;
  const next = { at: Date.now(), stale: false, promise: Promise.all([blockRows(db, ws), turfCrews(db, ws)])
      .then(([rows, turfs]) => ({ rows, ...ownersOf(rows, turfs, pointInPolygon), at: new Date().toISOString() })),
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
      const { blocks, skipped } = blocksFrom(input.geojson, {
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
          const sh = shapeOf(b.polygon);
          vals.push(newId(), b.name, b.neighbourhood, JSON.stringify(b.polygon), sh.s, sh.w, sh.n, sh.e, sh.pts);
          const o = i * 9 + 2;
          return `($${o + 1}, $1, $${o + 2}, $${o + 3}, $${o + 4}::jsonb, $${o + 5}, $${o + 6}, $${o + 7}, $${o + 8}, $${o + 9}, $2)`;
        });
        await tx.query(
          `insert into blocks (id, workspace_id, name, neighbourhood, polygon, s, w, n, e, pts, source) values ${marks.join(', ')}`,
          [ctx.workspaceId, input.source || null, ...vals],
        );
      }
      const neighbourhoods = new Set(blocks.map((b) => b.neighbourhood).filter(Boolean)).size;
      emit('block', ctx.workspaceId, 'create', { blocks: blocks.length, neighbourhoods, skipped, source: input.source || null });
      return { blocks: blocks.length, neighbourhoods, skipped };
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
  for (const s of SLATES) {
    const win = winNumber(saved.races[s.code] || null);
    if (win) return { code: s.code, label: s.label, supporters_needed: win.supporters };
  }
  return null;
};

// The city in numbers, with no shapes: for readers on the server that want
// the same count the City screen shows (Ask base.win's city tool).
export const cityNumbers = async (db, ws) => {
  const [{ rows }, race] = await Promise.all([rowsFor(db, ws, false), raceOf(db, ws)]);
  const people = rows.reduce((x, r) => x + r.people, 0);
  const neighbourhoods = tally(rows, race ? shareOf(race.supporters_needed, people) : null);
  return { blocks: rows.length, lit: rows.filter((r) => r.talked > 0).length, people_on_blocks: people, race, meter: meterOf(neighbourhoods), neighbourhoods };
};

export const api = new Hono();
api.get('/blocks', async (c) => {
  const db = c.get('db');
  const ws = c.get('ctx').workspaceId;
  const [{ rows, owners, turfs, at }, race] = await Promise.all([rowsFor(db, ws, c.req.query('fresh') === '1'), raceOf(db, ws)]);
  const people = rows.reduce((a, r) => a + r.people, 0);
  const neighbourhoods = tally(rows, race ? shareOf(race.supporters_needed, people) : null);
  const shapes = c.req.query('shapes') !== '0';
  return c.json({
    blocks: rows.map(({ polygon, ...r }) => ({ ...r, lit: r.talked > 0, turf_id: owners.get(r.id) || null, ...(shapes ? { polygon } : {}) })),
    turfs,
    neighbourhoods, people, lit: rows.filter((r) => r.talked > 0).length,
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
  const { rows } = await rowsFor(db, ws, false);
  if (!rows.length) return c.json({ loaded: false, blocks: [], lit: 0, first: 0, neighbourhoods: [] });
  return c.json({ loaded: true, ...mineOf(rows, await myBlocks(db, ws, ctx.user.id)) });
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
  const [talks, { rows }] = await Promise.all([myTalks(db, ws, ctx.user.id, from, to), rowsFor(db, ws, false)]);
  const mine = rows.length ? mineOf(rows, await myBlocks(db, ws, ctx.user.id, from, to)) : null;
  return c.json({
    shift: { id: shift.id, title: shift.title, starts_at: shift.starts_at, ends_at: shift.ends_at },
    ...talks, loaded: rows.length > 0, blocks: mine?.lit ?? 0, first: mine?.first ?? 0,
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
export const deskOnlyReads = ['/blocks'];
export const exportTables = ['blocks'];

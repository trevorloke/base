// The Echo (build plan WP-26): what a member logged, done. Someone at a
// door asks for a lawn sign; the volunteer logs the request; days later the
// sign crew puts it up. The Echo tells that volunteer it happened.
//
//   GET /echo     anyone: the requests I logged that someone else has since
//                 done, newest first, and how many I have not seen yet
//   echo.seen     I have read them
//
// The first kind is a sign: I logged it as requested (the event log knows
// who did), and it now stands installed, put up by someone other than me.
// Nothing new is stored about a request: the Echo is read off the event
// log and the sign itself. The only thing kept is when each member last
// looked (echo_seen), so a line is news once.
//
// It says the address the member wrote down themselves, and nothing else
// about anyone. Ninety days back, twenty lines at most.
import { Hono } from 'hono';
import { z } from 'zod';

export const sql = `
create table if not exists echo_seen (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
`;

const DAYS = 90;
const MOST = 20;

// → [{ id, kind: 'sign', sign, address, done_at }], newest first
export const echoesFor = async (db, ws, userId) => {
  const mine = (await db.query(
    `select entity_id as id from events
      where workspace_id = $1 and entity_type = 'sign' and op = 'create' and actor_id = $2
        and payload->>'status' = 'requested' and server_ts > now() - make_interval(days => ${DAYS})`,
    [ws, userId],
  )).rows.map((r) => r.id);
  if (!mine.length) return [];
  const ups = (await db.query(
    `select entity_id as id, actor_id, server_ts from events
      where workspace_id = $1 and entity_type = 'sign' and op = 'update'
        and payload->>'status' = 'installed' and entity_id = any($2::uuid[])
      order by seq`,
    [ws, mine],
  )).rows;
  // The first time each went up, and who put it up.
  const up = new Map();
  for (const u of ups) if (!up.has(u.id)) up.set(u.id, u);
  const done = [...up.values()].filter((u) => u.actor_id !== userId);
  if (!done.length) return [];
  const signs = (await db.query(
    `select s.id, s.kind, coalesce(nullif(s.address, ''), p.address) as address
       from signs s
       left join persons p on p.id = s.person_id and p.workspace_id = s.workspace_id and p.deleted_at is null
      where s.workspace_id = $1 and s.status = 'installed' and s.id = any($2::uuid[])`,
    [ws, done.map((u) => u.id)],
  )).rows;
  const by = new Map(signs.map((s) => [s.id, s]));
  return done.filter((u) => by.has(u.id))
    .map((u) => ({ id: u.id, kind: 'sign', sign: by.get(u.id).kind, address: by.get(u.id).address || null, done_at: new Date(u.server_ts).toISOString() }))
    .sort((a, b) => b.done_at.localeCompare(a.done_at))
    .slice(0, MOST);
};

export const api = new Hono();
api.get('/echo', async (c) => {
  const db = c.get('db');
  const ctx = c.get('ctx');
  const items = await echoesFor(db, ctx.workspaceId, ctx.user.id);
  const seen = (await db.query('select seen_at from echo_seen where workspace_id = $1 and user_id = $2', [ctx.workspaceId, ctx.user.id])).rows[0]?.seen_at;
  const since = seen ? new Date(seen).getTime() : 0;
  const fresh = items.map((i) => ({ ...i, unseen: new Date(i.done_at).getTime() > since }));
  return c.json({ items: fresh, unseen: fresh.filter((i) => i.unseen).length });
});

export const actions = {
  'echo.seen': {
    roles: ['manager', 'treasurer', 'staff', 'volunteer'],
    input: z.object({}),
    handler: async (tx, ctx, _input, emit) => {
      await tx.query(
        `insert into echo_seen (workspace_id, user_id, seen_at) values ($1, $2, now())
         on conflict (workspace_id, user_id) do update set seen_at = now()`,
        [ctx.workspaceId, ctx.user.id],
      );
      emit('echo', ctx.user.id, 'update', { seen: true });
      return { seen: true };
    },
  },
};

export const exportTables = ['echo_seen'];

// Google Analytics on base.win's own CRM (lib/ga.js): the browser's Google
// client id, kept against the person signed in, so an event the server sends
// later (lib/ga.js mpForUser) joins up with what their browser sent.
//
//   ga_clients   one row a person: the client id their browser last gave.
//                Empty on every server where APP_GA_ID is not set (every
//                client's): the address below is "not found" there.
//
//   POST /ga/client  { client_id }  the _ga cookie's id ("123.456", or the
//       cookie's whole value). The browser sends it only after a yes to
//       Google's cookies (with a no there is no _ga cookie). Not as base.win
//       support from the control centre: that is not the person's own visit.
//   DELETE /ga/client  a no to cookies: the id kept for them goes.
import { Hono } from 'hono';
import { clientIdOf, gaId } from '../../lib/ga.js';
import { demoOn } from '../../lib/demoguard.js';

export const sql = `
create table if not exists ga_clients (
  user_id uuid primary key references users(id) on delete cascade,
  client_id text not null,
  updated_at timestamptz not null default now()
);
`;

export const api = new Hono();

api.post('/ga/client', async (c) => {
  if (!gaId() || demoOn()) return c.json({ error: 'not found' }, 404);
  const ctx = c.get('ctx');
  if (ctx.entry) return c.json({ ok: true, kept: false });
  const body = await c.req.json().catch(() => null);
  const id = clientIdOf(body?.client_id);
  if (!id) return c.json({ error: 'client_id: not a Google client id', field: 'client_id' }, 400);
  await c.get('db').query(
    `insert into ga_clients (user_id, client_id, updated_at) values ($1, $2, now())
     on conflict (user_id) do update set client_id = excluded.client_id, updated_at = now()`,
    [ctx.user.id, id],
  );
  return c.json({ ok: true, kept: true });
});

// A no to cookies later: the id kept for them goes too.
api.delete('/ga/client', async (c) => {
  if (!gaId() || demoOn()) return c.json({ error: 'not found' }, 404);
  await c.get('db').query('delete from ga_clients where user_id = $1', [c.get('ctx').user.id]);
  return c.json({ ok: true });
});

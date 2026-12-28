// Drafts and approvals: nothing a draft says is sent until a named person
// has said yes to exactly those words. The 2027 build plan's guardrail, in
// the API and not only on a screen: "A draft can't leave the Draft and
// Approval table without a named person's yes."
//
//   drafts   kind · title · content · audience · checks · cost_cents ·
//            content_hash · who made it (a person, or an agent and the
//            person it ran for) · status · the decision · the result
//     status   pending → approved | declined | withdrawn
//              approved → sending → sent | failed      (or → pending again
//              when its words change: an approval is for the words seen)
//
//   draft.create    desk: a draft of a registered kind (kinds.js)
//   draft.edit      desk: change a draft that has not gone; an approval it
//                   had is void and it is pending again
//   draft.decide    manager, signed in as themselves: approve or decline,
//                   naming the hash of the words they read. A stale hash is
//                   refused: the draft changed since they read it.
//   draft.withdraw  its maker or a manager: take back one that has not gone
//   draft.send      desk: send an approved draft, once
//   GET /drafts?status=   desk → the list (Decide reads pending)
//   GET /drafts/:id       desk → one, whole
//
// The one gate is claimApproved (store.js). It is the only code that moves
// a draft to "sending", it does so only for a draft that is approved for
// the words it holds now, and a kind's send is called only for a draft it
// has just claimed. server/test/drafts.test.js holds all three.
//
// base.win support, in on a visit, cannot approve: a visit is not the
// campaign's own yes. An agent cannot approve: it has no sign-in at all.
import { Hono } from 'hono';
import { draftKinds } from './kinds.js';
import { listDrafts, loadDraft, shown } from './store.js';

export { actions } from './actions.js';
export { registerDraftKind } from './kinds.js';

export const sql = `
create table if not exists drafts (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null,
  title text not null,
  content jsonb not null,
  audience jsonb not null default '{}',
  person_id uuid,
  checks jsonb not null default '[]',
  cost_cents int not null default 0 check (cost_cents >= 0),
  content_hash text not null,
  maker_kind text not null default 'person' check (maker_kind in ('person', 'agent')),
  made_by uuid references users(id),
  agent text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'declined', 'withdrawn', 'sending', 'sent', 'failed')),
  decided_by uuid references users(id),
  decided_at timestamptz,
  decided_hash text,
  decision_note text,
  sent_at timestamptz,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists drafts_ws_status_idx on drafts (workspace_id, status, created_at);
create index if not exists drafts_person_idx on drafts (person_id) where person_id is not null;
`;

const DESK = ['manager', 'treasurer', 'staff'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = ['pending', 'approved', 'declined', 'withdrawn', 'sending', 'sent', 'failed'];

export const api = new Hono();
api.get('/drafts', async (c) => {
  const ctx = c.get('ctx');
  if (!DESK.includes(ctx.role)) return c.json({ error: 'volunteers cannot view this' }, 403);
  const status = c.req.query('status') || 'pending';
  if (!STATUSES.includes(status)) return c.json({ error: 'not a status' }, 400);
  const rows = await listDrafts(c.get('db'), ctx.workspaceId, status);
  return c.json({ drafts: rows.map(shown), kinds: draftKinds() });
});
api.get('/drafts/:id', async (c) => {
  const ctx = c.get('ctx');
  if (!DESK.includes(ctx.role)) return c.json({ error: 'volunteers cannot view this' }, 403);
  if (!UUID_RE.test(c.req.param('id'))) return c.json({ error: 'not found' }, 404);
  const d = await loadDraft(c.get('db'), ctx.workspaceId, c.req.param('id'));
  if (!d) return c.json({ error: 'not found' }, 404);
  return c.json({ draft: shown(d) });
});

export const deskOnlyReads = ['/drafts', '/drafts/:id'];
export const exportTables = ['drafts'];

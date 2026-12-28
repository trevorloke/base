// The agent runtime: agents draft, people approve (2027 build plan, WP-08).
//
//   agent_runs   every run, whole: agent · who it ran for · model · input ·
//                each tool it asked for and whether it was let · output ·
//                cost · steps · how it ended
//   agent_caps   the campaign's daily cap on what its agents may cost
//
//   registry.js  agents and tools, and each agent's allow list
//   tools.js     the tools: read one person, write a draft. None sends.
//   runtime.js   one run: the loop, the allow list, the limits, the log
//   evals.js     an agent's eval cases, counted as a release is judged
//
//   agent.cap             manager: set the daily cap, in cents
//   GET /agents           manager → the agents here, the cap, what was spent
//   GET /agents/runs      manager → the last runs, without their words
//   GET /agents/runs/:id  manager → one run, whole
//
// No agent is registered and no model is wired yet, so nothing runs on a
// client's server until the first agent ships. An agent has no sign-in and
// no route of its own: it cannot approve or send a draft (ext/drafts), and
// server/test/agents.test.js holds that this folder reaches no sender.
import { Hono } from 'hono';
import { z } from 'zod';
import './tools.js';
import { agents } from './registry.js';
import { dailyCap, spentToday, loadRun } from './runtime.js';

export { registerAgent, registerAgentTool } from './registry.js';
export { runAgent } from './runtime.js';
export { runEvals } from './evals.js';
// After drafts: the draft tool writes its table.
export const after = ['drafts'];

export const sql = `
create table if not exists agent_runs (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  agent text not null,
  for_user uuid references users(id),
  model text not null,
  input jsonb not null default '{}',
  person_id uuid,
  output text,
  tools_used jsonb not null default '[]',
  cost_cents int not null default 0 check (cost_cents >= 0),
  steps int not null default 0,
  status text not null default 'running' check (status in ('running', 'done', 'stopped', 'failed')),
  stop_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists agent_runs_ws_idx on agent_runs (workspace_id, created_at desc);
create index if not exists agent_runs_person_idx on agent_runs (person_id) where person_id is not null;
create table if not exists agent_caps (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  daily_cents int not null check (daily_cents >= 0),
  updated_at timestamptz not null default now()
);
`;

export const actions = {
  'agent.cap': {
    roles: ['manager'],
    input: z.object({ daily_cents: z.number().int().min(0).max(1_000_000) }),
    handler: async (tx, ctx, input, emit) => {
      await tx.query(
        `insert into agent_caps (workspace_id, daily_cents) values ($1, $2)
         on conflict (workspace_id) do update set daily_cents = excluded.daily_cents, updated_at = now()`,
        [ctx.workspaceId, input.daily_cents],
      );
      emit('agent_cap', ctx.workspaceId, 'update', { daily_cents: input.daily_cents });
      return { daily_cents: input.daily_cents };
    },
  },
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const managerOnly = (c) => (c.get('ctx').role === 'manager' ? null : c.json({ error: 'managers only' }, 403));

export const api = new Hono();
api.get('/agents', async (c) => {
  const no = managerOnly(c); if (no) return no;
  const ws = c.get('ctx').workspaceId;
  return c.json({ agents: agents(), daily_cents: await dailyCap(c.get('db'), ws), spent_cents: await spentToday(c.get('db'), ws) });
});
api.get('/agents/runs', async (c) => {
  const no = managerOnly(c); if (no) return no;
  const rows = (await c.get('db').query(
    `select r.id, r.agent, r.model, r.status, r.stop_reason, r.cost_cents, r.steps, r.tools_used, r.created_at, r.finished_at, u.name as for_name
       from agent_runs r left join users u on u.id = r.for_user
      where r.workspace_id = $1 order by r.created_at desc limit 100`, [c.get('ctx').workspaceId],
  )).rows;
  return c.json({ runs: rows });
});
api.get('/agents/runs/:id', async (c) => {
  const no = managerOnly(c); if (no) return no;
  if (!UUID_RE.test(c.req.param('id'))) return c.json({ error: 'not found' }, 404);
  const run = await loadRun(c.get('db'), c.get('ctx').workspaceId, c.req.param('id'));
  return run ? c.json({ run }) : c.json({ error: 'not found' }, 404);
});

export const deskOnlyReads = ['/agents', '/agents/runs', '/agents/runs/:id'];
export const exportTables = ['agent_runs', 'agent_caps'];

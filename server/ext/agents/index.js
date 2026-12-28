// The agent runtime: agents draft, people approve (2027 build plan, WP-08).
//
//   agent_runs   every run, whole: agent · who it ran for · model · input ·
//                each tool it asked for and whether it was let · output ·
//                what base.win was billed (cost_cents) and what the
//                campaign pays, three times that (charge_cents) · steps ·
//                how it ended
//   agent_caps   the campaign's own choices: whether its agents are on
//                (off until a manager turns them on: they cost money),
//                and the daily cap on what it pays for them, the
//                opponents its agents never write about and its AI
//                disclosure line (rules.js)
//
//   registry.js  agents and tools, and each agent's allow list
//   tools.js     the tools: read one person, write a draft. None sends.
//   runtime.js   one run: the loop, the allow list, the limits, the log
//   evals.js     an agent's eval cases, counted as a release is judged
//
//   claude.js    Claude as the model (ANTHROPIC_API_KEY)
//
//   agent.start           desk: run one agent now, for the person who asked
//   agent.switch          manager: turn the campaign's agents on or off
//   agent.cap             manager: set the daily cap, in cents
//   GET /agents           manager → the agents here, the cap, what was spent
//   GET /agents/runs      manager → the last runs, without their words
//   GET /agents/runs/:id  manager → one run, whole
//
// Nothing runs on a server that has no ANTHROPIC_API_KEY. An agent has no
// sign-in and no route of its own: it cannot approve or send a draft
// (ext/drafts), and server/test/agents.test.js holds that this folder
// reaches no sender. base.win support, in on a visit, cannot start a run:
// a run spends the campaign's money.
import { Hono } from 'hono';
import { z } from 'zod';
import './tools.js';
import { httpError } from '../../actions/util.js';
import { agentOf, agents } from './registry.js';
import { agentsOn, dailyCap, spentToday, loadRun, runAgent, AGENTS_OFF, DEFAULT_DAILY_CENTS } from './runtime.js';
import { claudeModel, claudeReady } from './claude.js';
import { rulesOf, cleanOpponents, MAX_OPPONENTS } from './rules.js';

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
  charge_cents int not null default 0 check (charge_cents >= 0),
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
  agents_on boolean not null default false,
  opponents jsonb not null default '[]'::jsonb,
  disclosure text,
  updated_at timestamptz not null default now()
);
`;

const DESK = ['manager', 'treasurer', 'staff'];
// A run, without its words: what the list and a start's answer carry.
// What the campaign pays (charge_cents), never what base.win was billed:
// that figure stays in the table for base.win's own accounts.
const brief = (r) => ({
  id: r.id, agent: r.agent, model: r.model, status: r.status, stop_reason: r.stop_reason, charge_cents: r.charge_cents, steps: r.steps,
  tools_used: r.tools_used, created_at: r.created_at, finished_at: r.finished_at,
});

export const actions = {
  'agent.start': {
    roles: DESK,
    input: z.object({ agent: z.string().max(60), person_id: z.uuid().nullish() }),
    // The write is nothing: it checks, and the run happens after, outside
    // the campaign's lock. The run keeps its own record (runtime.js).
    handler: async (tx, ctx, input) => {
      if (ctx.entry) throw httpError(403, 'base.win support can’t start an agent: someone at the campaign does');
      const agent = agentOf(input.agent);
      if (!agent) throw httpError(404, 'no such agent');
      if (!claudeReady()) throw httpError(409, 'AI isn’t connected on this server');
      if (!await agentsOn(tx, ctx.workspaceId)) throw httpError(409, AGENTS_OFF);
      if (agent.needsPerson) {
        if (!input.person_id) throw httpError(400, 'Say who it is for');
        const p = (await tx.query('select 1 from persons where id = $1 and workspace_id = $2 and deleted_at is null', [input.person_id, ctx.workspaceId])).rows[0];
        if (!p) throw httpError(404, 'person not found');
      }
      if (await spentToday(tx, ctx.workspaceId) >= await dailyCap(tx, ctx.workspaceId)) throw httpError(409, 'The campaign’s agents have reached today’s cap');
      return { agent: agent.name, person_id: input.person_id || null };
    },
    after: async (db, ctx, started) => {
      const run = await runAgent(db, {
        workspaceId: ctx.workspaceId, userId: ctx.user.id, agent: started.agent,
        input: { campaign: ctx.workspace.name, from: ctx.user.name, ...(started.person_id ? { person_id: started.person_id } : {}) },
        model: claudeModel(),
      });
      return { result: { run: brief(run) } };
    },
  },

  // Agents cost the campaign money, so they are off until one of its own
  // managers turns them on. Not base.win support on a visit.
  'agent.switch': {
    roles: ['manager'],
    input: z.object({ on: z.boolean() }),
    handler: async (tx, ctx, input, emit) => {
      if (ctx.entry) throw httpError(403, 'base.win support can’t turn agents on: a manager of the campaign does');
      await tx.query(
        `insert into agent_caps (workspace_id, daily_cents, agents_on) values ($1, $2, $3)
         on conflict (workspace_id) do update set agents_on = excluded.agents_on, updated_at = now()`,
        [ctx.workspaceId, DEFAULT_DAILY_CENTS, input.on],
      );
      emit('agent_cap', ctx.workspaceId, 'update', { agents_on: input.on });
      return { on: input.on, daily_cents: await dailyCap(tx, ctx.workspaceId) };
    },
  },
  // What the campaign's agents never write about, and the line that says AI helped.
  'agent.rules': {
    roles: ['manager'],
    input: z.object({
      opponents: z.array(z.string().max(80)).max(MAX_OPPONENTS).optional(),
      disclosure: z.string().trim().min(3).max(120).optional(),
    }),
    handler: async (tx, ctx, input, emit) => {
      const cur = await rulesOf(tx, ctx.workspaceId);
      const next = { opponents: input.opponents ? cleanOpponents(input.opponents) : cur.opponents, disclosure: input.disclosure ?? cur.disclosure };
      await tx.query(
        `insert into agent_caps (workspace_id, daily_cents, opponents, disclosure) values ($1, $2, $3::jsonb, $4)
         on conflict (workspace_id) do update set opponents = excluded.opponents, disclosure = excluded.disclosure, updated_at = now()`,
        [ctx.workspaceId, DEFAULT_DAILY_CENTS, JSON.stringify(next.opponents), next.disclosure],
      );
      // The log says the rules changed and how many names, never the names.
      emit('agent_cap', ctx.workspaceId, 'update', { opponents: next.opponents.length, disclosure: next.disclosure });
      return next;
    },
  },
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
  const db = c.get('db');
  return c.json({ agents: agents(), on: await agentsOn(db, ws), connected: claudeReady(), daily_cents: await dailyCap(db, ws), spent_cents: await spentToday(db, ws), ...await rulesOf(db, ws) });
});
// The desk's one question before it shows a button that starts an agent.
api.get('/agents/ready', async (c) => c.json({ ready: claudeReady() && await agentsOn(c.get('db'), c.get('ctx').workspaceId) }));
api.get('/agents/runs', async (c) => {
  const no = managerOnly(c); if (no) return no;
  const rows = (await c.get('db').query(
    `select r.id, r.agent, r.model, r.status, r.stop_reason, r.charge_cents, r.steps, r.tools_used, r.created_at, r.finished_at, u.name as for_name
       from agent_runs r left join users u on u.id = r.for_user
      where r.workspace_id = $1 order by r.created_at desc limit 100`, [c.get('ctx').workspaceId],
  )).rows;
  return c.json({ runs: rows });
});
api.get('/agents/runs/:id', async (c) => {
  const no = managerOnly(c); if (no) return no;
  if (!UUID_RE.test(c.req.param('id'))) return c.json({ error: 'not found' }, 404);
  const run = await loadRun(c.get('db'), c.get('ctx').workspaceId, c.req.param('id'));
  if (!run) return c.json({ error: 'not found' }, 404);
  const { cost_cents: _ours, ...theirs } = run;
  return c.json({ run: theirs });
});

export const deskOnlyReads = ['/agents', '/agents/ready', '/agents/runs', '/agents/runs/:id'];
// base.win's own cost stays base.win's: the campaign's export carries what it pays.
export const exportTables = [{ table: 'agent_runs', omit: ['cost_cents'] }, 'agent_caps'];

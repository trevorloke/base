// One run of one agent. The loop is small on purpose:
//
//   ask the model → it names tools to use, or it is done
//   each tool: on this agent's allow list? its input fits? then run it,
//              and hand the model what came back, as data
//   stop at: done · the agent's step limit · the agent's cost limit ·
//            the campaign's daily cap · a model that fails
//   and not at all while the campaign's agents are off: the model is
//   never asked, and the run is kept as stopped
//
// What holds, whatever the model says:
//   · A tool that is not on the agent's list is refused, and the refusal
//     is in the run's log. So is a tool nobody registered.
//   · The agent's instructions are the ones it was registered with. The
//     run's input and every tool's result reach the model as data.
//   · Every run is kept whole (agent_runs): what was asked, each tool and
//     whether it was let, what came back, the model, the cost. The audit
//     log (events) says a run happened, by what and what the campaign pays.
//   · Cost is counted after each answer, so a run can pass a limit by one
//     answer's cost, never more.
//   · Two figures, kept apart: cost_cents is what base.win is billed for
//     the run; charge_cents is what the campaign pays for it, three times
//     that (AI_MARKUP). The campaign's daily cap counts what it pays. An
//     agent's own limit (maxCostCents) is on base.win's cost.
//
// The model is handed in:
//   model = { name, start?() → { next }, next({ instructions, input, turns, tools }) →
//             { calls: [{ tool, input }], output, costCents, failed? } }
//   start, when a model has one, is called once a run: what it returns
//   holds that run's own conversation. failed: the model answered but the
//   run cannot go on (it declined, it ran out of room); its cost counts.
// claude.js is the model clients' servers use; the tests script one.
import { z } from 'zod';
import { newId, runAction } from '../../lib/events.js';
import { agentOf, agentTool } from './registry.js';

export const DEFAULT_DAILY_CENTS = 500;
// What a campaign pays for AI: this many times what base.win is billed.
export const AI_MARKUP = 3;
export const chargeOf = (costCents) => Math.max(0, Math.trunc(Number(costCents) || 0)) * AI_MARKUP;
const MAX_BYTES = 20_000;
const clip = (v) => {
  const s = JSON.stringify(v ?? null);
  return Buffer.byteLength(s, 'utf8') <= MAX_BYTES ? v : { clipped: true, start: s.slice(0, 2000) };
};

export const AGENTS_OFF = 'Agents are off for this campaign. A manager can turn them on';
// Off until a manager of the campaign turns them on (agent.switch).
export const agentsOn = async (q, ws) => Boolean((await q.query('select agents_on from agent_caps where workspace_id = $1', [ws])).rows[0]?.agents_on);
export const dailyCap = async (q, ws) => {
  const r = (await q.query('select daily_cents from agent_caps where workspace_id = $1', [ws])).rows[0];
  return r ? r.daily_cents : DEFAULT_DAILY_CENTS;
};
// What the campaign's agents cost it in the last 24 hours: the charge, not base.win's cost.
export const spentToday = async (q, ws) => (await q.query(
  `select coalesce(sum(charge_cents), 0)::int as n from agent_runs where workspace_id = $1 and created_at > now() - interval '24 hours'`, [ws],
)).rows[0].n;

const save = (db, ws, id, r) => db.query(
  `update agent_runs set status = $3, stop_reason = $4, output = $5, tools_used = $6::jsonb, cost_cents = $7, charge_cents = $9, steps = $8, updated_at = now(),
          finished_at = case when $3 = 'running' then null else now() end
    where id = $1 and workspace_id = $2`,
  [id, ws, r.status, r.stopReason, r.output, JSON.stringify(r.toolsUsed), r.costCents, r.steps, chargeOf(r.costCents)],
);

export const loadRun = async (q, ws, id) => (await q.query(
  `select r.*, u.name as for_name from agent_runs r left join users u on u.id = r.for_user where r.id = $1 and r.workspace_id = $2`, [id, ws],
)).rows[0] || null;

export const runAgent = async (db, { workspaceId, userId, agent: name, input = {}, model }) => {
  const agent = agentOf(name);
  if (!agent) throw new Error(`no such agent: ${name}`);
  if ((typeof model?.next !== 'function' && typeof model?.start !== 'function') || !model.name) throw new Error('a run needs a model with a name');
  const id = newId();
  const ctx = Object.freeze({ workspaceId, userId, agent: agent.name, runId: id });
  const personId = typeof input?.person_id === 'string' ? input.person_id : null;
  await db.query(
    `insert into agent_runs (id, workspace_id, agent, for_user, model, input, person_id) values ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [id, workspaceId, agent.name, userId, model.name, JSON.stringify(clip(input)), personId],
  );
  const r = { status: 'running', stopReason: null, output: null, toolsUsed: [], costCents: 0, steps: 0 };
  const tools = agent.tools.map((t) => ({ name: t, about: agentTool(t).about, schema: z.toJSONSchema(agentTool(t).input) }));
  let session;
  const turns = [];
  const stop = (status, why) => { r.status = status; r.stopReason = why; };

  if (!await agentsOn(db, workspaceId)) stop('stopped', 'agents are off');
  while (r.status === 'running') {
    if (r.steps >= agent.maxSteps) { stop('stopped', 'step limit'); break; }
    if (r.costCents >= agent.maxCostCents && r.steps > 0) { stop('stopped', 'run cost limit'); break; }
    // This run's own cost is already in the sum: it is saved after each answer.
    if (await spentToday(db, workspaceId) >= await dailyCap(db, workspaceId)) { stop('stopped', 'daily cap'); break; }
    let answer;
    try {
      session ??= typeof model.start === 'function' ? model.start() : model;
      answer = await session.next({ instructions: agent.instructions, input, turns, tools });
    } catch (e) {
      stop('failed', `model: ${String(e?.message || e).slice(0, 200)}`);
      break;
    }
    r.steps += 1;
    const cost = answer?.costCents;
    if (!Number.isInteger(cost) || cost < 0) { stop('failed', 'model gave no cost'); break; }
    r.costCents += cost;
    if (answer.failed) { stop('failed', `model: ${String(answer.failed).slice(0, 200)}`); break; }
    const calls = Array.isArray(answer.calls) ? answer.calls : [];
    if (!calls.length) {
      r.output = typeof answer.output === 'string' ? answer.output.slice(0, MAX_BYTES) : null;
      stop('done', null);
      break;
    }
    const results = [];
    for (const call of calls) {
      const toolName = String(call?.tool ?? '').slice(0, 80);
      const t0 = Date.now();
      const note = (ok, extra) => {
        r.toolsUsed.push({ tool: toolName, ok, ...extra, ms: Date.now() - t0 });
        results.push({ tool: toolName, ok, ...(ok ? { data: extra.data } : { error: extra.refused || extra.error }) });
      };
      if (!agent.tools.includes(toolName)) { note(false, { refused: 'not on this agent’s list' }); continue; }
      const tool = agentTool(toolName);
      const parsed = tool.input.safeParse(call.input ?? {});
      if (!parsed.success) { note(false, { refused: 'input does not fit the tool' }); continue; }
      try {
        const data = clip(await tool.run(db, ctx, parsed.data));
        r.toolsUsed.push({ tool: toolName, ok: true, ms: Date.now() - t0 });
        results.push({ tool: toolName, ok: true, data });
      } catch (e) {
        note(false, { error: String(e?.message || e).slice(0, 200) });
      }
    }
    turns.push({ calls: calls.map((c) => ({ tool: String(c?.tool ?? ''), input: c?.input ?? {} })), results });
    await save(db, workspaceId, id, r);
  }

  // The end of the run and its line in the audit log, together.
  await runAction(db, { workspaceId, actorId: userId, action: 'agent.run' }, async (tx, emit) => {
    await save(tx, workspaceId, id, r);
    emit('agent_run', id, 'create', {
      agent: agent.name, model: model.name, status: r.status, stop_reason: r.stopReason, charge_cents: chargeOf(r.costCents), steps: r.steps,
      tools: r.toolsUsed.map((t) => ({ tool: t.tool, ok: t.ok, ...(t.refused ? { refused: t.refused } : {}) })),
    });
  });
  return loadRun(db, workspaceId, id);
};

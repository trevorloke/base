// What a campaign pays for the outside services base.win bills on by use
// (lib/usage.js counts them; ext/agents keeps each agent run), and its own
// switches for them (lib/services.js).
//
//   GET /usage?days=30   managers: service by service, units and what the
//                        campaign pays; its switches, each with what a unit
//                        costs it. base.win's own cost is never sent.
//   service.switch       a manager turns one service on or off. Never
//                        base.win support on a visit: it is the campaign's
//                        money.
//
// Amounts are sent to a campaign that has switches (it began under "off
// until you turn it on", so it was shown the cost), and otherwise only on
// a server where base.win has set BASE_USAGE_BILLED=on: a campaign that was
// never told about usage charges would read a dollar figure as a bill.
// Until then it sees counts alone. (Agents are the exception: a manager
// turns them on having seen the cost.) Every price is an estimate until
// base.win sets its real ones (BASE_USAGE_PRICES), and is sent marked so.
import { Hono } from 'hono';
import { z } from 'zod';
import { httpError } from '../../actions/util.js';
import { USAGE_SQL, USAGE_MARKUP, usageOf, priceOf, SERVICES } from '../../lib/usage.js';
import { SWITCH_SQL, SWITCHES, SWITCH_OF, startsOff, startOff, switchesOf, loadSwitches } from '../../lib/services.js';

export const sql = USAGE_SQL + SWITCH_SQL;
export const usageBilled = () => String(process.env.BASE_USAGE_BILLED || '').trim().toLowerCase() === 'on';
const pricesAreOwn = () => { try { return Boolean(JSON.parse(process.env.BASE_USAGE_PRICES || 'null')); } catch { return false; } };

// A new campaign's services start off (lib/services.js startsOff).
export const hooks = {
  workspaceCreated: async (tx, { workspaceId }) => { if (startsOff()) await startOff(tx, workspaceId); },
};

export const actions = {
  'service.switch': {
    roles: ['manager'],
    input: z.object({ service: z.enum(SWITCHES), on: z.boolean() }),
    handler: async (tx, ctx, input, emit) => {
      if (ctx.entry) throw httpError(403, 'base.win support can’t turn a paid service on: a manager of the campaign does');
      await tx.query(
        `insert into service_switches (workspace_id, service, is_on, decided_by) values ($1, $2, $3, $4)
         on conflict (workspace_id, service) do update set is_on = excluded.is_on, decided_by = excluded.decided_by, updated_at = now()`,
        [ctx.workspaceId, input.service, input.on, ctx.user.id],
      );
      emit('service_switch', ctx.workspaceId, 'update', { service: input.service, on: input.on });
      return { service: input.service, on: input.on };
    },
    // Committed: what the senders go by is read again before the answer.
    after: async (db, ctx, result) => { await loadSwitches(db); return { result }; },
  },
};

// What one unit costs the campaign, in millionths of a dollar, for each
// metered service a switch covers.
const unitPrices = (sw) => Object.entries(SWITCH_OF).filter(([, s]) => s === sw)
  .map(([service]) => ({ service, unit: SERVICES[service].unit, charge_micros: priceOf(service) * USAGE_MARKUP }));

export const api = new Hono();
api.get('/usage', async (c) => {
  if (c.get('ctx').role !== 'manager') return c.json({ error: 'managers only' }, 403);
  const days = Math.min(366, Math.max(1, Math.floor(Number(c.req.query('days')) || 30)));
  const db = c.get('db');
  const ws = c.get('ctx').workspaceId;
  const switches = await switchesOf(db, ws);
  const priced = usageBilled() || Boolean(switches);
  const rows = (await usageOf(db, ws, { days })).map(({ charge_cents: cents, ...r }) => (priced ? { ...r, charge_cents: cents } : r));
  // Agents: each run already carries what the campaign pays (ext/agents).
  const ai = (await db.query(
    `select count(*)::int as runs, coalesce(sum(charge_cents), 0)::int as cents from agent_runs
      where workspace_id = $1 and created_at > now() - make_interval(days => $2::int)`, [ws, days],
  )).rows[0];
  if (ai.runs) rows.push({ service: 'agents', kind: '', unit: 'run', units: ai.runs, charge_cents: ai.cents });
  return c.json({
    days, priced, estimate: !pricesAreOwn(), rows,
    ...(priced ? { total_cents: rows.reduce((n, r) => n + r.charge_cents, 0) } : {}),
    ...(switches ? { switches: switches.map((s) => ({ ...s, prices: unitPrices(s.service) })) } : {}),
  });
});

export const deskOnlyReads = ['/usage'];
// The campaign's export carries what it pays, not base.win's cost.
export const exportTables = [{ table: 'service_usage', omit: ['cost_micros'] }, 'service_switches'];

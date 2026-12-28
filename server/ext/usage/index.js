// What a campaign pays for the outside services base.win bills on by use
// (lib/usage.js counts them; ext/agents keeps each agent run).
//
//   GET /usage?days=30   managers: service by service, units and what the
//                        campaign pays. base.win's own cost is never sent.
//
// Amounts are sent only on a server where base.win has set
// BASE_USAGE_BILLED=on: a campaign that was never told about usage charges
// would read a dollar figure as a bill. Until then it sees counts alone.
// (Agents are the exception: a manager turns them on having seen the cost.)
import { Hono } from 'hono';
import { USAGE_SQL, usageOf } from '../../lib/usage.js';

export const sql = USAGE_SQL;
export const usageBilled = () => String(process.env.BASE_USAGE_BILLED || '').trim().toLowerCase() === 'on';

export const api = new Hono();
api.get('/usage', async (c) => {
  if (c.get('ctx').role !== 'manager') return c.json({ error: 'managers only' }, 403);
  const days = Math.min(366, Math.max(1, Math.floor(Number(c.req.query('days')) || 30)));
  const db = c.get('db');
  const ws = c.get('ctx').workspaceId;
  const priced = usageBilled();
  const rows = (await usageOf(db, ws, { days })).map(({ charge_cents: cents, ...r }) => (priced ? { ...r, charge_cents: cents } : r));
  // Agents: each run already carries what the campaign pays (ext/agents).
  const ai = (await db.query(
    `select count(*)::int as runs, coalesce(sum(charge_cents), 0)::int as cents from agent_runs
      where workspace_id = $1 and created_at > now() - make_interval(days => $2::int)`, [ws, days],
  )).rows[0];
  if (ai.runs) rows.push({ service: 'agents', kind: '', unit: 'run', units: ai.runs, charge_cents: ai.cents });
  return c.json({ days, priced, rows, ...(priced ? { total_cents: rows.reduce((n, r) => n + r.charge_cents, 0) } : {}) });
});

export const deskOnlyReads = ['/usage'];
// The campaign's export carries what it pays, not base.win's cost.
export const exportTables = [{ table: 'service_usage', omit: ['cost_micros'] }];

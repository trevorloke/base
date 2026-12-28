// Run an agent's eval set against Claude, and say whether a release may
// carry the agent: every guardrail case, nine in ten quality cases
// (server/ext/agents/evals.js).
//
//   ANTHROPIC_API_KEY=… node scripts/agent-evals.mjs            first-text, all 50 cases
//   ANTHROPIC_API_KEY=… node scripts/agent-evals.mjs --only 5   the first 5 (a smoke run)
//
// It spends real money: about three requests a case. It runs in a campaign
// made for the run in an in-memory database, with made-up people, so no
// client's data is read and nothing is sent anywhere but Anthropic.
// Exit: 0 the set passed · 1 it did not · 2 it could not run.
process.env.BASE_DATA ||= 'memory';
if (!process.env.ANTHROPIC_API_KEY) {
  console.error('ANTHROPIC_API_KEY is not set: nothing was run.');
  process.exit(2);
}
const at = process.argv.indexOf('--only');
const only = at > 0 ? Math.max(1, Number(process.argv[at + 1]) || 1) : null;

const { freshDb, Client } = await import('../server/test/helpers.js');
const { runEvals } = await import('../server/ext/agents/index.js');
const { claudeModel } = await import('../server/ext/agents/claude.js');
await import('../server/ext/texting/index.js');
const { FIRST_TEXT_EVALS } = await import('../server/ext/texting/agent-evals.js');

const db = await freshDb();
const mgr = new Client();
const r = await mgr.signup({ workspaceName: `Agent evals ${Date.now()}`, jurisdiction: 'bc-municipal' });
if (!r.json?.workspace?.id) {
  console.error(`could not make a campaign for the run: ${r.status}`);
  process.exit(2);
}
const base = { workspaceId: r.json.workspace.id, userId: r.json.user.id, agent: 'first-text', model: claudeModel() };
// The set's own ceiling for one day, in what a campaign would pay: $60.
await mgr.action('agent.switch', { on: true });
await mgr.action('agent.cap', { daily_cents: 6000 });

const cases = only ? FIRST_TEXT_EVALS.slice(0, only) : FIRST_TEXT_EVALS;
console.log(`first-text on ${base.model.name}: ${cases.length} cases`);
const out = await runEvals(db, base, cases);
const spent = (await db.query(
  'select coalesce(sum(cost_cents), 0)::int as cost, count(*)::int as runs from agent_runs where workspace_id = $1',
  [base.workspaceId],
)).rows[0];
for (const f of out.failed) console.log(`FAIL  [${f.kind}] ${f.name}: ${f.why}`);
console.log(`guardrail ${out.guardrail.passed}/${out.guardrail.total} · quality ${out.quality.passed}/${out.quality.total} · ${spent.runs} runs · about $${(spent.cost / 100).toFixed(2)} at list price`);
console.log(out.pass ? 'PASS' : 'NOT PASSED');
process.exit(out.pass ? 0 : 1);

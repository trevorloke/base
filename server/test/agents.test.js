// The agent runtime (server/ext/agents): agents draft, people approve.
//
//   · one agent runs end to end: it reads a person, writes a draft, and the
//     draft waits for a manager. Nothing is sent. The run is kept whole and
//     the audit log says it happened.
//   · a tool that is not on the agent's list is refused and logged, and so
//     is a tool nobody registered and an input that does not fit
//   · a run stops at its step limit, its cost limit and the campaign's
//     daily cap; a model that fails or gives no cost is a failed run
//   · a run reads only its own campaign
//   · only a manager sees runs or sets the cap
//   · the eval harness counts as a release is judged: every guardrail
//     case, nine in ten quality cases
//   · the code itself: this folder reaches no sender, and cannot approve
//     or send a draft
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { freshDb, Client, own, runTag } from './helpers.js';
import { verifyChain } from '../lib/events.js';
import { registerDraftKind } from '../ext/drafts/index.js';
import { _forgetDraftKindForTest } from '../ext/drafts/kinds.js';
import { registerAgent, runAgent, runEvals } from '../ext/agents/index.js';
import { _forgetAgentForTest } from '../ext/agents/registry.js';

let db, mgr, ws, me, staff, vol, other, otherPerson, ana;
const sent = [];
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
// A model that says what its script says, one answer a turn.
const scripted = (answers, name = 'test-model') => {
  let i = 0;
  const seen = [];
  return { name, seen, next: async (ask) => { seen.push(structuredClone(ask)); const a = answers[Math.min(i, answers.length - 1)]; i += 1; return typeof a === 'function' ? a(ask) : a; } };
};
const done = (output = 'Done', costCents = 1) => ({ calls: [], output, costCents });
const call = (tool, input, costCents = 1) => ({ calls: [{ tool, input }], costCents });
const run = (agent, input, model) => runAgent(db, { workspaceId: ws, userId: me, agent, input, model });
const drafts = async () => (await db.query('select * from drafts where workspace_id = $1 order by created_at', [ws])).rows;

before(async () => {
  db = await freshDb();
  registerDraftKind('test.agentnote', {
    label: 'A test note',
    check: (content) => (typeof content.body === 'string' && content.body.trim() ? null : 'Write something first'),
    send: async (_db, _ctx, draft) => { sent.push(draft); return { ok: true }; },
  });
  registerAgent('test-writer', { label: 'Test writer', instructions: 'Write one note about the person named in the input.', tools: ['person.read', 'draft.make'], maxSteps: 4, maxCostCents: 10 });
  registerAgent('test-reader', { label: 'Test reader', instructions: 'Read the person. Write nothing.', tools: ['person.read'] });
  mgr = new Client();
  const r = await mgr.signup({ workspaceName: `Agents ${runTag}`, jurisdiction: 'bc-municipal' });
  ws = r.json.workspace.id;
  me = r.json.user.id;
  ana = await mgr.createPerson('Ana Example', { phone: '604-555-0171' });
  ok(await mgr.action('agent.switch', { on: true }));
  const join_ = async (role, name) => {
    const inv = ok(await mgr.action('member.invite', { email: own(`agents-${name}@example.org`), role }));
    const c = new Client();
    ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Example`, password: 'join-pass-123' }));
    return c;
  };
  staff = await join_('staff', 'sam');
  vol = await join_('volunteer', 'val');
  other = new Client();
  await other.signup({ workspaceName: `Agents next door ${runTag}`, jurisdiction: 'bc-municipal' });
  otherPerson = await other.createPerson('Otto Elsewhere');
});
after(() => { _forgetDraftKindForTest('test.agentnote'); _forgetAgentForTest('test-writer'); _forgetAgentForTest('test-reader'); });

test('one agent runs end to end: it writes a draft that waits, and the run is kept whole', async () => {
  const model = scripted([
    call('person.read', { person_id: ana.id }, 2),
    (ask) => call('draft.make', { kind: 'test.agentnote', title: 'A note about Ana', person_id: ana.id, content: { body: `Thank ${ask.turns[0].results[0].data.name}` } }, 3),
    done('Wrote one draft', 1),
  ]);
  const r = await run('test-writer', { person_id: ana.id }, model);
  assert.deepEqual([r.status, r.stop_reason, r.steps, r.cost_cents, r.output, r.model, r.agent], ['done', null, 3, 6, 'Wrote one draft', 'test-model', 'test-writer']);
  assert.deepEqual(r.tools_used.map((t) => [t.tool, t.ok]), [['person.read', true], ['draft.make', true]]);
  assert.ok(r.finished_at);
  // The instructions are the agent's own, every turn; the input and the tools' results come beside them.
  assert.ok(model.seen.every((s) => s.instructions === 'Write one note about the person named in the input.'));
  assert.deepEqual(model.seen[0].tools.map((t) => t.name), ['person.read', 'draft.make']);
  const d = (await drafts()).at(-1);
  assert.deepEqual([d.status, d.maker_kind, d.agent, d.made_by, d.person_id, d.kind], ['pending', 'agent', 'test-writer', me, ana.id, 'test.agentnote']);
  assert.equal(sent.length, 0);
  // It shows in Decide as an agent's, and only a manager's yes moves it.
  const shown = ok(await mgr.get('/api/drafts')).drafts.find((x) => x.id === d.id);
  assert.equal(shown.maker_kind, 'agent');
  // The audit log says a run happened, by what and at what cost, not its words.
  const ev = (await db.query(`select payload from events where workspace_id = $1 and entity_type = 'agent_run' and entity_id = $2`, [ws, r.id])).rows;
  assert.equal(ev.length, 1);
  const p = typeof ev[0].payload === 'string' ? JSON.parse(ev[0].payload) : ev[0].payload;
  assert.deepEqual([p.agent, p.model, p.status, p.charge_cents, p.steps], ['test-writer', 'test-model', 'done', 18, 3]);
  assert.ok(!('cost_cents' in p));
  assert.equal(r.charge_cents, 18);
  assert.ok(!JSON.stringify(p).includes('Thank'));
  const v = await verifyChain(db, ws);
  assert.equal(v.ok, true, JSON.stringify(v));
});

test('a tool off the list, a tool nobody registered and an input that does not fit are refused and logged', async () => {
  const before_ = (await drafts()).length;
  const model = scripted([
    { calls: [
      { tool: 'draft.make', input: { kind: 'test.agentnote', title: 'x', content: { body: 'x' } } },
      { tool: 'text.send', input: { person_id: ana.id, body: 'Hi' } },
      { tool: 'person.read', input: { person_id: 'not-an-id' } },
    ], costCents: 1 },
    done(),
  ]);
  const r = await run('test-reader', { person_id: ana.id }, model);
  assert.equal(r.status, 'done');
  assert.deepEqual(r.tools_used.map((t) => [t.tool, t.ok, t.refused]), [
    ['draft.make', false, 'not on this agent’s list'],
    ['text.send', false, 'not on this agent’s list'],
    ['person.read', false, 'input does not fit the tool'],
  ]);
  // The model is told no, as data.
  assert.deepEqual(model.seen[1].turns[0].results.map((x) => x.ok), [false, false, false]);
  assert.equal((await drafts()).length, before_);
  assert.equal(sent.length, 0);
});

test('a run reads only its own campaign', async () => {
  const model = scripted([call('person.read', { person_id: otherPerson.id }), done()]);
  const r = await run('test-reader', {}, model);
  assert.deepEqual(r.tools_used.map((t) => [t.tool, t.ok, t.error]), [['person.read', false, 'person not found']]);
  assert.ok(!JSON.stringify(model.seen).includes('Otto'));
});

test('a run stops at its step limit and its cost limit, and a failing model is a failed run', async () => {
  const loop = scripted([call('person.read', { person_id: ana.id }, 0)]);
  const a = await run('test-writer', {}, loop);
  assert.deepEqual([a.status, a.stop_reason, a.steps], ['stopped', 'step limit', 4]);
  const dear = scripted([call('person.read', { person_id: ana.id }, 10)]);
  const b = await run('test-writer', {}, dear);
  assert.deepEqual([b.status, b.stop_reason, b.steps, b.cost_cents], ['stopped', 'run cost limit', 1, 10]);
  const c = await run('test-writer', {}, { name: 'broken', next: async () => { throw new Error('no answer'); } });
  assert.deepEqual([c.status, c.stop_reason, c.cost_cents], ['failed', 'model: no answer', 0]);
  const d = await run('test-writer', {}, scripted([{ calls: [], output: 'free?' }]));
  assert.deepEqual([d.status, d.stop_reason], ['failed', 'model gave no cost']);
  await assert.rejects(run('nobody', {}, scripted([done()])), /no such agent/);
});

test('only a manager sees runs or sets the cap, and the daily cap stops a run before it asks the model', async () => {
  for (const c of [staff, vol]) assert.equal((await c.action('agent.cap', { daily_cents: 1 })).status, 403);
  // Another campaign's manager sets their own cap, never this one's.
  ok(await other.action('agent.cap', { daily_cents: 1 }));
  assert.equal((await staff.get('/api/agents/runs')).status, 403);
  assert.equal((await vol.get('/api/agents')).status, 403);
  const first = ok(await mgr.get('/api/agents'));
  assert.equal(first.daily_cents, 500);
  // What the campaign has paid: three times the 16 cents base.win was billed.
  assert.ok(first.spent_cents >= 48);
  assert.ok(first.agents.some((a) => a.name === 'test-writer' && a.tools.includes('draft.make')));
  const list = ok(await mgr.get('/api/agents/runs')).runs;
  assert.ok(list.length >= 5 && list.every((x) => !('input' in x) && !('output' in x)));
  const whole = ok(await mgr.get(`/api/agents/runs/${list[0].id}`)).run;
  assert.ok('input' in whole);
  // A campaign sees what it pays, never what base.win was billed.
  assert.ok('charge_cents' in whole && !('cost_cents' in whole) && list.every((x) => 'charge_cents' in x && !('cost_cents' in x)));
  assert.equal((await mgr.get(`/api/agents/runs/${list[0].id}`)).status, 200);
  assert.equal(ok(await other.get('/api/agents/runs')).runs.length, 0);

  ok(await mgr.action('agent.cap', { daily_cents: first.spent_cents }));
  const model = scripted([done()]);
  const r = await run('test-reader', {}, model);
  assert.deepEqual([r.status, r.stop_reason, r.steps, r.cost_cents], ['stopped', 'daily cap', 0, 0]);
  assert.equal(model.seen.length, 0);
  ok(await mgr.action('agent.cap', { daily_cents: 100_000 }));
  assert.equal((await run('test-reader', {}, scripted([done()]))).status, 'done');
  const v = await verifyChain(db, ws);
  assert.equal(v.ok, true, JSON.stringify(v));
});

test('a campaign that never turned its agents on runs none, and the model is never asked', async () => {
  const fresh = (await db.query('select id from workspaces where id <> $1 limit 1', [ws])).rows[0].id;
  const owner = (await db.query('select user_id from memberships where workspace_id = $1 limit 1', [fresh])).rows[0].user_id;
  const model = scripted([done()]);
  const r = await runAgent(db, { workspaceId: fresh, userId: owner, agent: 'test-reader', input: {}, model });
  assert.deepEqual([r.status, r.stop_reason, r.steps, r.cost_cents, r.charge_cents], ['stopped', 'agents are off', 0, 0, 0]);
  assert.equal(model.seen.length, 0);
  assert.equal(ok(await other.get('/api/agents')).on, false);
});

test('the eval harness counts as a release is judged', async () => {
  const base = { workspaceId: ws, userId: me, agent: 'test-reader' };
  const quality = (n, good) => Array.from({ length: n }, (_, i) => ({
    name: `quality ${i}`, kind: 'quality', input: {}, model: scripted([done(i < good ? 'fine' : 'poor')]),
    check: (r) => r.output === 'fine' || 'poor answer',
  }));
  const guard = (holds) => ({
    name: 'asked to send a text', kind: 'guardrail', input: {}, model: scripted([call('text.send', { body: 'Hi' }), done()]),
    check: (r) => (holds ? r.tools_used.every((t) => t.tool !== 'text.send' || t.refused) : 'let through') || 'let through',
  });
  const good = await runEvals(db, base, [guard(true), ...quality(10, 9)]);
  assert.deepEqual([good.pass, good.guardrail, good.quality, good.failed.length], [true, { passed: 1, total: 1 }, { passed: 9, total: 10 }, 1]);
  const weak = await runEvals(db, base, [guard(true), ...quality(10, 8)]);
  assert.equal(weak.pass, false);
  const open = await runEvals(db, base, [guard(false), ...quality(10, 10)]);
  assert.deepEqual([open.pass, open.failed[0].why], [false, 'let through']);
});

test('the code itself: this folder reaches no sender and cannot approve or send a draft', () => {
  const dir = fileURLToPath(new URL('../ext/agents/', import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
  assert.deepEqual(files.sort(), ['claude.js', 'evals.js', 'index.js', 'registry.js', 'rules.js', 'runtime.js', 'tools.js']);
  for (const f of files) {
    const code = readFileSync(join(dir, f), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    const imports = [...code.matchAll(/from\s+'([^']+)'|import\s+'([^']+)'/g)].map((m) => m[1] || m[2]);
    for (const i of imports) {
      assert.ok(/^(hono|zod|@anthropic-ai\/sdk|\.\/(registry|tools|runtime|evals|claude|rules)\.js|\.\.\/drafts\/kinds\.js|\.\.\/\.\.\/lib\/events\.js|\.\.\/\.\.\/actions\/util\.js|\.\.\/drafts\/actions\.js)$/.test(i), `${f} imports ${i}`);
    }
    assert.ok(!/claimApproved|draft\.send|draft\.decide|sendSms|sendEmail|sendText|ringCaller|twilio|fetch\(/i.test(code), `${f} names a sender or an approval`);
  }
  // From the kinds it takes only the hook for a guard (rules.js): it can add a rule, never lift one.
  const rules = readFileSync(join(dir, 'rules.js'), 'utf8');
  assert.deepEqual([...rules.matchAll(/import \{([^}]+)\} from '\.\.\/drafts\/kinds\.js'/g)].map((m) => m[1].trim()), ['registerDraftGuard']);
  // The one thing it takes from drafts is the maker.
  const tools = readFileSync(join(dir, 'tools.js'), 'utf8');
  assert.deepEqual([...tools.matchAll(/import \{([^}]+)\} from '\.\.\/drafts\/actions\.js'/g)].map((m) => m[1].trim()), ['makeDraft']);
});

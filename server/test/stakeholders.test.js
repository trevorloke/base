// The stakeholder map (server/ext/stakeholders): organizations by level,
// who leads each, when the campaign was last in touch and what comes next.
//
//   · the desk adds, changes, touches and removes; a volunteer can't read
//     or change the map
//   · a lead is one of the campaign's own desk team
//   · one organization appears once; a removed one can be added again
//   · quiet = never touched, or not in 30 days
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own, runTag } from './helpers.js';
import { daysSince, isQuiet, LEVELS, QUIET_DAYS } from '../ext/stakeholders/index.js';

const ok = (r) => { assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };

test('quiet is never touched, or thirty days without a touch', () => {
  assert.equal(daysSince(null, '2026-12-29'), null);
  assert.equal(daysSince('2026-12-29', '2026-12-29'), 0);
  assert.equal(daysSince('2026-11-30', '2026-12-29'), 29);
  assert.equal(isQuiet(null, '2026-12-29'), true);
  assert.equal(isQuiet('2026-11-30', '2026-12-29'), false);
  assert.equal(isQuiet('2026-11-29', '2026-12-29'), true);
  assert.equal(QUIET_DAYS, 30);
  assert.deepEqual(LEVELS, ['champion', 'ally', 'engaged', 'watching']);
});

test('the desk keeps the map; a volunteer cannot see or change it', async () => {
  const db = await freshDb();
  const mgr = new Client();
  const signed = ok(await mgr.signup({ workspaceName: `Stakeholders ${runTag}`, jurisdiction: 'bc-municipal' }));
  const ws = signed.workspace.id;
  const join = async (name, role) => {
    const inv = ok(await mgr.action('member.invite', { email: own(`stake-${name}@example.org`), role }));
    const c = new Client();
    const me = ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Example`, password: 'join-pass-123' }));
    return { c, id: me.user.id };
  };
  const staff = await join('Sam', 'staff');
  const vol = await join('Val', 'volunteer');

  const empty = ok(await mgr.get('/api/stakeholders'));
  assert.deepEqual(empty.stakeholders, []);
  assert.deepEqual(empty.counts, { champion: 0, ally: 0, engaged: 0, watching: 0 });
  assert.deepEqual(empty.team.map((m) => m.id).sort(), [signed.user.id, staff.id].sort());

  // Staff add two; one has a lead and a next step.
  const a = ok(await staff.c.action('stakeholder.save', { organization: 'Riverside Residents Association', tag: 'Residents', level: 'ally', lead_user: staff.id, next_step: 'Ask for ten minutes at their January meeting' })).id;
  const b = ok(await staff.c.action('stakeholder.save', { organization: 'Local 123', level: 'watching' })).id;

  // The same organization twice, in any capitals, is refused.
  assert.equal((await mgr.action('stakeholder.save', { organization: 'local 123', level: 'ally' })).status, 409);
  // A lead has to be on the desk team: a volunteer isn't.
  assert.equal((await mgr.action('stakeholder.save', { organization: 'Board of Trade', level: 'engaged', lead_user: vol.id })).status, 400);
  // A level outside the four is refused.
  assert.equal((await mgr.action('stakeholder.save', { organization: 'Board of Trade', level: 'friend' })).status, 400);

  let map = ok(await mgr.get('/api/stakeholders'));
  assert.deepEqual(map.stakeholders.map((s) => s.organization), ['Local 123', 'Riverside Residents Association']);
  assert.deepEqual(map.counts, { champion: 0, ally: 1, engaged: 0, watching: 1 });
  const ra = map.stakeholders.find((s) => s.id === a);
  assert.deepEqual(ra.lead, { id: staff.id, name: 'Sam Example' });
  assert.equal(ra.tag, 'Residents');
  assert.equal(ra.last_touch, null);
  assert.equal(ra.quiet, true);
  assert.equal(map.quiet, 2);
  assert.equal(map.no_lead, 1);

  // In touch today: no longer quiet, and the next step moves in the same step.
  const touched = ok(await staff.c.action('stakeholder.touch', { id: a, next_step: 'Send the housing one-pager' }));
  assert.equal(touched.last_touch, map.today);
  // A touch that says nothing about the next step leaves it alone.
  ok(await mgr.action('stakeholder.save', { id: b, organization: 'Local 123', level: 'engaged', next_step: 'Call the president' }));
  ok(await mgr.action('stakeholder.touch', { id: b }));
  map = ok(await mgr.get('/api/stakeholders'));
  const after = Object.fromEntries(map.stakeholders.map((s) => [s.id, s]));
  assert.equal(after[a].quiet, false);
  assert.equal(after[a].days, 0);
  assert.equal(after[a].next_step, 'Send the housing one-pager');
  assert.equal(after[b].level, 'engaged');
  assert.equal(after[b].next_step, 'Call the president');
  assert.equal(after[b].last_touch, map.today);
  assert.equal(map.quiet, 0);

  // Thirty-one days on, with no touch, both are quiet again.
  await db.query("update stakeholders set last_touch = last_touch - 31 where workspace_id = $1", [ws]);
  map = ok(await mgr.get('/api/stakeholders'));
  assert.equal(map.quiet, 2);
  assert.equal(map.stakeholders[0].days, 31);

  // A volunteer gets nothing and changes nothing.
  assert.equal((await vol.c.get('/api/stakeholders')).status, 403);
  assert.equal((await vol.c.action('stakeholder.save', { organization: 'Mine', level: 'ally' })).status, 403);
  assert.equal((await vol.c.action('stakeholder.touch', { id: a })).status, 403);
  assert.equal((await vol.c.action('stakeholder.remove', { id: a })).status, 403);

  // Removed: off the map, kept in the table, and the name is free again.
  ok(await mgr.action('stakeholder.remove', { id: b }));
  assert.equal((await mgr.action('stakeholder.touch', { id: b })).status, 404);
  assert.deepEqual(ok(await mgr.get('/api/stakeholders')).stakeholders.map((s) => s.id), [a]);
  assert.equal(Number((await db.query('select count(*)::int as n from stakeholders where workspace_id = $1', [ws])).rows[0].n), 2);
  ok(await mgr.action('stakeholder.save', { organization: 'Local 123', level: 'champion' }));

  // Another campaign sees none of it and can't touch it.
  const other = new Client();
  ok(await other.signup({ workspaceName: `Other ${runTag}`, jurisdiction: 'bc-municipal' }));
  assert.deepEqual(ok(await other.get('/api/stakeholders')).stakeholders, []);
  assert.equal((await other.action('stakeholder.touch', { id: a })).status, 404);

  // The log has each change.
  const ops = (await db.query("select op from events where workspace_id = $1 and entity_type = 'stakeholders' order by seq", [ws])).rows.map((r) => r.op);
  assert.deepEqual(ops, ['create', 'create', 'update', 'update', 'update', 'void', 'create']);
});

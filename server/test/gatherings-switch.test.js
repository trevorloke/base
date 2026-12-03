// Events and tickets ship off (ext/gatherings, EVENTS spec 4.17): while the
// switch is off every route and action answers 404, for a manager too,
// except the switch's own read; only a manager turns it on; base.win
// support may turn it off but never on; and its jobs write nothing (a job
// only asks again for the next day).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb, Client, own } from './helpers.js';
import { ACTIONS } from '../actions/index.js';
import { runDueJobs, enqueueJob } from '../lib/jobs.js';

let db, mgr, ws, staff, treasurer, vol;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const join = async (role, name) => {
  const inv = ok(await mgr.action('member.invite', { email: own(`gs-${name}@example.org`), role }));
  const c = new Client();
  ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Example`, password: 'join-pass-123' }));
  return c;
};
const future = (h) => new Date(Date.now() + h * 3600000).toISOString();

before(async () => {
  db = await freshDb();
  mgr = new Client();
  ws = (await mgr.signup({ workspaceName: 'Events off', jurisdiction: 'bc-municipal' })).json.workspace.id;
  staff = await join('staff', 'Sam');
  treasurer = await join('treasurer', 'Tia');
  vol = await join('volunteer', 'Vi');
});

const EVENT_ACTIONS = Object.keys(ACTIONS).filter((n) => /^(gathering|ticket)\./.test(n));
const inputFor = (name, id) => ({
  'gathering.create': { title: 'Town hall', starts_at: future(48) },
  'gathering.edit': { id },
  'gathering.publish': { id, on: true },
  'gathering.cancel': { id },
  'gathering.remove': { id },
  'gathering.crew': { id, shift_ids: [] },
  'ticket.type.save': { gathering_id: id, name: 'General' },
  'ticket.type.stop': { id },
  'ticket.order.free': { gathering_id: id, name: 'A Guest' },
  'ticket.attendee.set': { ticket_id: id, name: 'B Guest' },
  'ticket.cancel': { ticket_id: id },
  'ticket.order.cancel': { order_id: id },
  'ticket.tellAll': { gathering_id: id },
  // The door (Part B).
  'ticket.checkin': { gathering_id: id, ticket_id: id, client_id: 'off-test-0001' },
  'ticket.checkin.undo': { client_id: 'off-test-0001' },
  'ticket.walkin': { gathering_id: id, name: 'A Walker' },
  'ticket.walkinNote': { gathering_id: id, name: 'A Walker', client_id: 'off-test-0002' },
  'ticket.person.take': { ticket_id: id },
  'ticket.order.send': { order_id: id },
  'gathering.walkin.resolve': { id },
  'gathering.conflict.seen': { id },
  // Money (Part C).
  'ticket.order.refund': { order_id: id },
  'ticket.order.record': { gathering_id: id, person_id: id, lines: [{ type_id: id, units: 1 }], method: 'cheque', paid_on: '2026-01-02' },
  // The gala set (Part D).
  'gathering.table.save': { gathering_id: id, name: 'Table 1', seats: 8 },
  'gathering.tables.add': { gathering_id: id, count: 2, seats: 8 },
  'gathering.table.remove': { id },
  'ticket.seat': { gathering_id: id, table_id: null, order_id: id },
  'gathering.seating.auto': { gathering_id: id },
  'gathering.waitlist.offer': { gathering_id: id },
  'gathering.waitlist.remove': { id },
  'ticket.promo.save': { gathering_id: id, code: 'EARLY', percent_off: 10 },
  'ticket.promo.stop': { id },
  'ticket.addon.save': { gathering_id: id, name: 'Parking' },
  'ticket.addon.stop': { id },
  'gathering.host.set': { gathering_id: id, person_id: null },
  'gathering.host.send': { gathering_id: id },
  'gathering.followup': { gathering_id: id, thanks: 'Thank you' },
}[name]);

test('off by default: every route and action is not found, for a manager too; the switch reads off', async () => {
  assert.ok(EVENT_ACTIONS.length >= 13, EVENT_ACTIONS.join(' '));
  const sw = ok(await mgr.get('/api/gatherings/switch'));
  assert.deepEqual([sw.on, sw.paid, sw.can_set], [false, false, true]);
  const id = randomUUID();
  for (const path of ['/api/gatherings', `/api/gatherings/${id}`, `/api/gatherings/${id}/attendees`, `/api/gatherings/${id}/attendees.csv`, `/api/gatherings/shift/${id}`,
    `/api/gatherings/${id}/door`, `/api/gatherings/${id}/find?q=ann`, `/api/gatherings/${id}/money`, `/api/gatherings/${id}/contributions.csv`,
    `/api/gatherings/${id}/seating`, `/api/gatherings/${id}/waitlist`, `/api/gatherings/${id}/dashboard`]) {
    assert.equal((await mgr.get(path)).status, 404, path);
  }
  for (const name of EVENT_ACTIONS) {
    const r = await mgr.action(name, inputFor(name, id));
    assert.equal(r.status, 404, `${name}: ${JSON.stringify(r.json)}`);
  }
  assert.equal(Number((await db.query('select count(*)::int as n from gatherings where workspace_id = $1', [ws])).rows[0].n), 0);
  assert.equal(Number((await db.query('select count(*)::int as n from shifts where workspace_id = $1', [ws])).rows[0].n), 0, 'gathering.create made no shift');
  // The permissions screen is as it was: no Events area anywhere.
  const perms = ok(await mgr.get('/api/admin/permissions'));
  assert.ok(!perms.areas.some((a) => a.key === 'events'));
  assert.ok(!perms.members.some((m) => m.areas.includes('events')));
  assert.ok(!Object.values(perms.roles).some((r) => r.base.includes('events')));
});

test('only a manager turns it on: staff, a treasurer and a volunteer are refused; the switch is in History', async () => {
  for (const c of [staff, treasurer, vol]) assert.equal((await c.action('workspace.gatherings', { on: true })).status, 403);
  // A desk member reads the switch; a volunteer does not.
  assert.equal(ok(await staff.get('/api/gatherings/switch')).can_set, false);
  assert.equal((await vol.get('/api/gatherings/switch')).status, 403);
  ok(await mgr.action('workspace.gatherings', { on: true }));
  assert.equal(ok(await mgr.get('/api/gatherings/switch')).on, true);
  const ev = (await db.query("select payload from events where workspace_id = $1 and action = 'workspace.gatherings'", [ws])).rows;
  assert.deepEqual(ev.map((e) => e.payload), [{ gatherings: true }]);
  assert.deepEqual(ok(await mgr.get('/api/gatherings')), { upcoming: [], past: [] });
  ok(await mgr.action('workspace.gatherings', { on: false }));
  assert.equal((await mgr.get('/api/gatherings')).status, 404);
});

test('base.win support may turn it off for a campaign, never on', async () => {
  const visit = { entry: { nonce: 'n' }, role: 'manager', workspaceId: ws, user: { id: randomUUID() } };
  const run = (on) => ACTIONS['workspace.gatherings'].handler(db, visit, { on }, () => {});
  await assert.rejects(() => run(true), (e) => e.status === 403 && /manager turns this on/i.test(e.message));
  ok(await mgr.action('workspace.gatherings', { on: true }));
  assert.deepEqual(await run(false), { on: false });
  assert.equal(ok(await mgr.get('/api/gatherings/switch')).on, false);
});

test('jobs: while off a run writes nothing and queues nothing; turned off, needs past their day are cleared; on again, the clearing is queued', async () => {
  ok(await mgr.action('workspace.gatherings', { on: true }));
  const made = ok(await mgr.action('gathering.create', { title: 'Supper', starts_at: future(50), ends_at: future(52), type: 'gala' })).gathering;
  ok(await mgr.action('ticket.order.free', { gathering_id: made.id, name: 'Nell Example', needs: 'No nuts' })).order_id;
  const later = ok(await mgr.action('gathering.create', { title: 'Later supper', starts_at: future(80), ends_at: future(82), type: 'gala' })).gathering;
  ok(await mgr.action('ticket.order.free', { gathering_id: later.id, name: 'Ned Example', needs: 'No dairy' })).order_id;
  // …and the supper has been and gone (kept a day after it).
  await db.query(`update shifts set starts_at = now() - interval '50 hours', ends_at = now() - interval '48 hours' where id = $1`, [made.shift_id]);
  await db.query('update gatherings set needs_keep_days = 1 where id = $1', [made.id]);
  ok(await mgr.action('workspace.gatherings', { on: false }));
  assert.deepEqual((await db.query('select needs from tickets where gathering_id = $1', [made.id])).rows.map((x) => x.needs), [null], 'past its day: cleared as it was turned off');
  assert.deepEqual((await db.query('select needs from tickets where gathering_id = $1', [later.id])).rows.map((x) => x.needs), ['No dairy'], 'not yet due: kept');
  const jobsBefore = Number((await db.query('select count(*)::int as n from jobs where workspace_id = $1', [ws])).rows[0].n);
  await enqueueJob(db, { workspaceId: ws, kind: 'gathering.forgetNeeds', payload: { gathering_id: later.id }, key: 'gs-forget-1' });
  const r = await runDueJobs(db, { workspaceId: ws });
  assert.equal(r.failed, 0);
  assert.deepEqual((await db.query('select needs from tickets where gathering_id = $1', [later.id])).rows.map((x) => x.needs), ['No dairy'], 'kept while off');
  assert.equal(Number((await db.query('select count(*)::int as n from jobs where workspace_id = $1', [ws])).rows[0].n), jobsBefore + 1, 'nothing queued while off');
  // On again: the clearing queued for its day; once due, the job clears them.
  ok(await mgr.action('workspace.gatherings', { on: true }));
  const queued = (await db.query(`select run_at from jobs where workspace_id = $1 and kind = 'gathering.forgetNeeds' and status = 'pending' and payload->>'gathering_id' = $2`, [ws, later.id])).rows;
  assert.equal(queued.length, 1);
  await db.query(`update shifts set starts_at = now() - interval '50 hours', ends_at = now() - interval '48 hours' where id = $1`, [later.shift_id]);
  await db.query('update gatherings set needs_keep_days = 1 where id = $1', [later.id]);
  await enqueueJob(db, { workspaceId: ws, kind: 'gathering.forgetNeeds', payload: { gathering_id: later.id }, key: 'gs-forget-2' });
  assert.equal((await runDueJobs(db, { workspaceId: ws })).failed, 0);
  assert.deepEqual((await db.query('select needs from tickets where gathering_id = $1', [later.id])).rows.map((x) => x.needs), [null], 'cleared once on and due');
});

test('the Events area: in Permissions, with staff and treasurers by default, never volunteers', async () => {
  const me = (c) => c.get('/api/auth/me').then((r) => r.json);
  assert.ok((await me(staff)).areas.includes('events'));
  assert.ok((await me(treasurer)).areas.includes('events'));
  assert.ok(!(await me(vol)).areas.includes('events'));
});

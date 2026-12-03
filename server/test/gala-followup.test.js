// After the event, and the evening before (ext/gatherings/followup.js,
// schedule/tell.js, ladders, timeline, the dashboard; EVENTS spec 4.19).
// An event with nobody checked in is never closed (nobody can say who
// came); with a check-in, three hours after it ends the unused places are
// marked "Didn't come"; the desk's follow-up sends a thank-you to those who
// came and its other note to those who didn't, once, never before the end;
// ladders start on booked, came, didn't come and bought; each person's
// History shows them; the dashboard counts, money only for money roles;
// with text reminders on, the evening-before reminder goes by text too,
// through the texting rules.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { campaign, member } from './site-helpers.js';
import { runDueJobs } from '../lib/jobs.js';
import { _setClockForTest } from '../ext/texting/rules.js';
import { randomUUID } from 'node:crypto';
import { ticketWords } from '../ext/schedule/tell.js';

let db, mgr, ws, staff, g, came, missed, ladderIn, ladderOut, ladderBooked;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const one = async (sql, params) => (await rows(sql, params))[0];
const soon = (h) => new Date(Date.now() + h * 3600000).toISOString();
const jobs = async () => { for (let i = 0; i < 8; i += 1) { const r = await runDueJobs(db, { workspaceId: ws }); if (!r.ran) break; } };

const ENV = ['RESEND_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'TWILIO_API_BASE'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const realFetch = globalThis.fetch;
const emails = [];
const texts = [];

before(async () => {
  ({ db, mgr, ws } = await campaign('Gala follow-up'));
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, { RESEND_API_KEY: 'test-key' });
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith('https://api.resend.com/')) { emails.push(JSON.parse(init.body)); return new Response('{"id":"x"}', { status: 200 }); }
    if (u.startsWith('https://api.twilio.com/')) {
      texts.push(Object.fromEntries(new URLSearchParams(String(init.body))));
      return new Response(JSON.stringify({ sid: `SM${texts.length}`, status: 'queued' }), { status: 201 });
    }
    return realFetch(url, init);
  };
  staff = await member(mgr, 'staff', 'Sid Staff');
  ok(await mgr.action('workspace.gatherings', { on: true }));
  const ladder = async (name, kind) => {
    const l = ok(await mgr.action('ladder.create', { name, trigger: { kind }, steps: [{ kind: 'tag', tag: name }] })).ladder;
    ok(await mgr.action('ladder.setActive', { id: l.id, active: true }));
    return l;
  };
  ladderBooked = await ladder('ev-booked', 'event_registered');
  ladderIn = await ladder('ev-came', 'event_attended');
  ladderOut = await ladder('ev-missed', 'event_no_show');
  g = ok(await mgr.action('gathering.create', { title: 'Town hall night', type: 'town_hall', starts_at: soon(2), ends_at: soon(4), capacity: 50 })).gathering;
  came = await mgr.createPerson('Cora Came', { email: 'cora.came@example.org' });
  missed = await mgr.createPerson('Mick Missed', { email: 'mick.missed@example.org' });
});
after(() => {
  globalThis.fetch = realFetch;
  _setClockForTest(null);
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

const runsOf = (ladderId) => rows('select person_id from ladder_runs where workspace_id = $1 and ladder_id = $2', [ws, ladderId]);

test('booked: a ladder on “Booked a place at an event” starts', async () => {
  ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: came.id }));
  ok(await mgr.action('ticket.order.free', { gathering_id: g.id, person_id: missed.id, units: 2 }));
  const booked = (await runsOf(ladderBooked.id)).map((r) => r.person_id).sort();
  assert.deepEqual(booked, [came.id, missed.id].sort());
});

test('the follow-up waits for the end; nobody checked in: nobody is marked', async () => {
  const early = await mgr.action('gathering.followup', { gathering_id: g.id, thanks: 'Thank you!' });
  assert.equal(early.status, 409);
  const quiet = ok(await mgr.action('gathering.create', { title: 'Quiet coffee', type: 'other', starts_at: soon(1), ends_at: soon(2) })).gathering;
  ok(await mgr.action('ticket.order.free', { gathering_id: quiet.id, person_id: came.id }));
  await db.query(`update shifts s set starts_at = now() - interval '6 hours', ends_at = now() - interval '5 hours' from gatherings g where g.id = $1 and s.id = g.shift_id`, [quiet.id]);
  const r = await mgr.action('gathering.followup', { gathering_id: quiet.id, missed: 'Sorry we missed you' });
  assert.equal(r.status, 409, 'nobody to send it to: no one was marked');
  assert.ok((await rows('select status from tickets where gathering_id = $1', [quiet.id])).every((t) => t.status === 'issued'));
});

test('a check-in: came; three hours after the end the rest are marked “Didn’t come”', async () => {
  const cora = await one('select id from tickets where gathering_id = $1 and person_id = $2', [g.id, came.id]);
  ok(await staff.client.action('ticket.checkin', { gathering_id: g.id, ticket_id: cora.id, client_id: randomUUID() }));
  assert.deepEqual((await runsOf(ladderIn.id)).map((r) => r.person_id), [came.id]);
  const job = await one(`select run_at from jobs where workspace_id = $1 and kind = 'gathering.close'`, [ws]);
  assert.ok(job, 'the close is queued');
  // The event ends; three hours on, the job runs.
  await db.query(`update shifts s set starts_at = now() - interval '6 hours', ends_at = now() - interval '4 hours' from gatherings g where g.id = $1 and s.id = g.shift_id`, [g.id]);
  await db.query(`update jobs set run_at = now() where workspace_id = $1 and kind = 'gathering.close'`, [ws]);
  await jobs();
  const seats = await rows('select status, person_id from tickets where gathering_id = $1 order by created_at', [g.id]);
  assert.deepEqual(seats.map((t) => t.status).sort(), ['checked_in', 'no_show', 'no_show']);
  assert.ok((await one('select closed_at from gatherings where id = $1', [g.id])).closed_at);
  assert.deepEqual((await runsOf(ladderOut.id)).map((r) => r.person_id), [missed.id], 'the guest’s bare place starts nobody');
});

test('the follow-up: a thank-you to those who came, the other note to those who didn’t, once — only to people who said yes to email', async () => {
  emails.length = 0;
  // Cora is on the newsletter list; Mick left it. Until the financial agent
  // / lawyer confirms (CASL, spec question 7), the follow-up asks for a yes.
  await db.query(`insert into subscriptions (id, workspace_id, email, name, status) values ($1, $2, 'cora.came@example.org', 'Cora Came', 'subscribed')`, [randomUUID(), ws]);
  await db.query(`insert into subscriptions (id, workspace_id, email, name, status, unsubscribed_at) values ($1, $2, 'mick.missed@example.org', 'Mick Missed', 'unsubscribed', now())`, [randomUUID(), ws]);
  const r = ok(await staff.client.action('gathering.followup', { gathering_id: g.id, thanks: 'Thank you for coming out tonight.', missed: 'We missed you — the next one is soon.' }));
  // The counts are the people it reaches: Mick left the list, so the
  // “sorry we missed you” note reaches nobody, and the desk is told so.
  assert.deepEqual([r.thanked, r.missed, r.held], [1, 0, 1]);
  await jobs();
  const toCora = emails.find((e) => e.to[0] === 'cora.came@example.org');
  assert.equal(toCora.subject, 'Thank you: Town hall night');
  assert.match(toCora.text, /Thank you for coming out tonight\./);
  assert.ok(!emails.some((e) => e.to[0] === 'mick.missed@example.org'), 'not to someone who left the list');
  assert.equal(emails.length, 1);
  const words = ticketWords({ say: 'missed', shift: { title: 'Town hall night', starts_at: new Date() }, note: 'We missed you — the next one is soon.', workspaceName: 'Gala follow-up' });
  assert.equal(words.subject, 'Sorry we missed you: Town hall night');
  assert.match(words.email, /We missed you/);
  assert.equal((await mgr.action('gathering.followup', { gathering_id: g.id, thanks: 'Again' })).status, 409, 'once');
});

test('History shows the event on each person; the dashboard counts, money for money roles only', async () => {
  const tl = ok(await mgr.get(`/api/persons/${came.id}/timeline`)).entries.filter((e) => e.kind.startsWith('event_') && e.title.includes('Town hall'));
  assert.deepEqual(tl.map((e) => e.kind).sort(), ['event_booked', 'event_came']);
  assert.match(tl.find((e) => e.kind === 'event_came').title, /Came · Town hall night/);
  const mick = ok(await mgr.get(`/api/persons/${missed.id}/timeline`)).entries.filter((e) => e.kind.startsWith('event_'));
  assert.ok(mick.some((e) => e.kind === 'event_missed'));
  const d = ok(await mgr.get(`/api/gatherings/${g.id}/dashboard`));
  assert.deepEqual([d.places, d.came, d.missed, d.left], [3, 1, 2, 49], 'a place not used no longer holds room');
  assert.equal(d.checkins.reduce((n, b) => n + b.n, 0), 1);
  assert.ok(d.money, 'a manager sees money');
  ok(await mgr.action('permission.member.set', { user_id: staff.id, grant: [], deny: ['money'] }));
  const s = ok(await staff.client.get(`/api/gatherings/${g.id}/dashboard`));
  assert.equal(s.money, undefined);
  assert.ok(s.kinds.every((k) => k.cents === undefined));
  ok(await mgr.action('workspace.gatherings', { on: false }));
  assert.equal((await mgr.get(`/api/gatherings/${g.id}/dashboard`)).status, 404);
  assert.ok(!ok(await mgr.get(`/api/persons/${came.id}/timeline`)).entries.some((e) => e.kind.startsWith('event_')), 'off: not in History');
  ok(await mgr.action('workspace.gatherings', { on: true }));
});

test('text reminders: the evening before, by text too, through the texting rules', async () => {
  Object.assign(process.env, { TWILIO_ACCOUNT_SID: 'ACgalafollowup', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM: '+16045550100' });
  _setClockForTest(() => new Date('2030-05-06T22:00:00Z'));
  try {
    const t = ok(await mgr.action('gathering.create', { title: 'Supper club', type: 'other', starts_at: '2030-05-07T18:00:00-07:00', ends_at: '2030-05-07T20:00:00-07:00', text_reminders: true })).gathering;
    const tex = await mgr.createPerson('Tess Texter', { email: 'tess.texter@example.org', phone: '604-555-0161' });
    const stop = await mgr.createPerson('Sol Stopped', { email: 'sol.stopped@example.org', phone: '604-555-0162' });
    await db.query(`insert into texting_optouts (id, workspace_id, phone) values ($1, $2, '+16045550162')`, [randomUUID(), ws]).catch(() => {});
    ok(await mgr.action('ticket.order.free', { gathering_id: t.id, person_id: tex.id }));
    ok(await mgr.action('ticket.order.free', { gathering_id: t.id, person_id: stop.id }));
    ok(await mgr.action('shift.reminders', { on: true }));
    _setClockForTest(() => new Date('2030-05-07T01:00:05Z'));
    texts.length = 0;
    await db.query(`update jobs set run_at = now() where workspace_id = $1 and key = 'schedule.remind:2030-05-06'`, [ws]);
    await jobs();
    const toTess = texts.filter((x) => x.To === '+16045550161');
    assert.equal(toTess.length, 1);
    assert.match(toTess[0].Body, /Tomorrow: Supper club/);
    assert.match(toTess[0].Body, /STOP/);
    assert.equal(texts.filter((x) => x.To === '+16045550162').length, 0, 'a number that replied STOP is never texted');
    // Text reminders off: email only.
    const n = ok(await mgr.action('gathering.create', { title: 'Book club', type: 'other', starts_at: '2030-05-08T18:00:00-07:00', ends_at: '2030-05-08T20:00:00-07:00' })).gathering;
    ok(await mgr.action('ticket.order.free', { gathering_id: n.id, person_id: tex.id }));
    _setClockForTest(() => new Date('2030-05-08T01:00:05Z'));
    texts.length = 0;
    await db.query(`update jobs set run_at = now() where workspace_id = $1 and key = 'schedule.remind:2030-05-07'`, [ws]);
    await jobs();
    assert.equal(texts.filter((x) => x.To === '+16045550161').length, 0);
  } finally { _setClockForTest(null); }
});

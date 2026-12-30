// Live (server/ext/live): one stream that tells every screen what changed.
//
//   · a conversation logged by a volunteer reaches the desk's stream at
//     once as the topic `blocks`, and the very next read of the map has the
//     block lit (the plan's bar: within 2 seconds)
//   · the stream carries topic names only: no person, no number
//   · a burst is one message at once and one more after, not one a write
//   · a volunteer's stream never hears the desk's topics
//   · past five streams a person, the oldest is told to stop
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own, runTag } from './helpers.js';
import { app } from '../index.js';
import { readSSE } from './gotv-helpers.js';
import { _forgetBlocksForTest } from '../ext/blocks/index.js';
import { topicsOf, GAP_MS, PER_USER, VOLUNTEER_TOPICS, liveStreams } from '../ext/live/index.js';

const ok = (r) => { assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const open = (client) => app.request('/api/live', { headers: { cookie: client.cookie } });
const heard = (events) => events.filter((e) => e.event === 'changed').flatMap((e) => e.data);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('what a write touches, from its events', () => {
  assert.deepEqual(topicsOf('contact.log', [{ entityType: 'contact', op: 'create', payload: {} }]), ['blocks']);
  assert.deepEqual(topicsOf('person.update', [{ entityType: 'person', op: 'update', payload: { email: 'x' } }]), [], 'an email changes no block');
  assert.deepEqual(topicsOf('person.update', [{ entityType: 'person', op: 'update', payload: { lat: 49 } }]), ['blocks']);
  assert.deepEqual(topicsOf('person.create', [{ entityType: 'person', op: 'create', payload: {} }]), ['blocks']);
  assert.deepEqual(topicsOf('import.run', []), ['blocks']);
  assert.deepEqual(topicsOf('draft.decide', [{ entityType: 'draft', op: 'update', payload: {} }]), ['decide']);
  assert.deepEqual(topicsOf('crew.ask', [{ entityType: 'shift_ask', op: 'create', payload: {} }]), ['crews']);
  assert.deepEqual(topicsOf('team.create', [{ entityType: 'team', op: 'create', payload: {} }]), []);
  assert.ok(!VOLUNTEER_TOPICS.includes('decide') && !VOLUNTEER_TOPICS.includes('stakeholders'));
});

test('a logged conversation reaches the desk at once, and the next read has the block lit', async () => {
  await freshDb();
  _forgetBlocksForTest();
  const mgr = new Client();
  ok(await mgr.signup({ workspaceName: `Live ${runTag}`, jurisdiction: 'bc-municipal' }));
  const inv = ok(await mgr.action('member.invite', { email: own('live-vee@example.org'), role: 'volunteer' }));
  const vol = new Client();
  ok(await vol.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Vee Example', password: 'join-pass-123' }));
  const LAT = 49.2; const LNG = -123.1; const D = 0.001;
  const square = (i) => ({ type: 'Feature', properties: { name: `B${i}`, hood: 'East' },
    geometry: { type: 'Polygon', coordinates: [[[LNG + i * D, LAT], [LNG + (i + 1) * D, LAT], [LNG + (i + 1) * D, LAT + D], [LNG + i * D, LAT + D], [LNG + i * D, LAT]]] } });
  ok(await mgr.action('blocks.load', { geojson: { type: 'FeatureCollection', features: [0, 1, 2, 3].map(square) } }));
  const people = [];
  for (let i = 0; i < 4; i += 1) people.push(ok(await mgr.action('person.create', { name: `Resident ${i}`, lat: LAT + D / 2, lng: LNG + i * D + D / 2 })).person);
  // The desk has the map open: a count is kept.
  assert.equal(ok(await mgr.get('/api/blocks')).lit, 0);
  await pause(GAP_MS + 100); // the set-up's own changes are past

  const desk = await open(mgr);
  assert.equal(desk.status, 200);
  assert.match(desk.headers.get('content-type'), /text\/event-stream/);
  const read = readSSE(desk, (ev) => heard(ev).includes('blocks'), 4000);
  await pause(100);
  const t0 = Date.now();
  ok(await vol.action('contact.log', { person_id: people[0].id, channel: 'door', outcome: 'contacted' }));
  const events = await read;
  const took = Date.now() - t0;
  assert.ok(heard(events).includes('blocks'), JSON.stringify(events));
  assert.ok(took < 2000, `told in ${took} ms`);
  // Names only: nothing of the person or the conversation.
  const told = JSON.stringify(events.filter((e) => e.event === 'changed'));
  assert.ok(!told.includes(people[0].id) && !/Resident|door|contacted/.test(told), told);
  // The plain read (no ?fresh=1), as the screen makes it, has the block lit.
  const map = ok(await mgr.get('/api/blocks'));
  assert.equal(map.lit, 1);
  assert.ok(Date.now() - t0 < 2000, 'lit within two seconds');

  // A burst of three: one message at once, one more after the gap, not three.
  await pause(GAP_MS + 100);
  const desk2 = await open(mgr);
  const burst = readSSE(desk2, () => false, GAP_MS + 1500);
  await pause(100);
  for (const p of people.slice(1)) ok(await vol.action('contact.log', { person_id: p.id, channel: 'door', outcome: 'contacted' }));
  const got = (await burst).filter((e) => e.event === 'changed');
  assert.equal(got.length, 2, JSON.stringify(got));
  assert.equal(ok(await mgr.get('/api/blocks')).lit, 4);
});

test('a volunteer’s stream never hears the desk’s topics; a sixth stream ends the first', async () => {
  await freshDb();
  const mgr = new Client();
  const ws = ok(await mgr.signup({ workspaceName: `Live topics ${runTag}`, jurisdiction: 'bc-municipal' })).workspace.id;
  const inv = ok(await mgr.action('member.invite', { email: own('live-val@example.org'), role: 'volunteer' }));
  const vol = new Client();
  ok(await vol.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Val Example', password: 'join-pass-123' }));
  await pause(GAP_MS + 100);

  const [d, v] = [await open(mgr), await open(vol)];
  const readD = readSSE(d, (ev) => heard(ev).includes('stakeholders'), 3000);
  const readV = readSSE(v, () => false, 1500);
  await pause(100);
  ok(await mgr.action('stakeholder.save', { organization: 'Riverside Residents Association', level: 'ally' }));
  assert.ok(heard(await readD).includes('stakeholders'));
  assert.deepEqual(heard(await readV), []);

  // Another campaign's stream hears nothing of this one.
  const other = new Client();
  ok(await other.signup({ workspaceName: `Live other ${runTag}`, jurisdiction: 'bc-municipal' }));
  await pause(GAP_MS + 100);
  const o = await open(other);
  const readO = readSSE(o, () => false, 1200);
  await pause(100);
  ok(await mgr.action('stakeholder.save', { organization: 'Local 123', level: 'watching' }));
  assert.deepEqual(heard(await readO), []);

  // Signed out: no stream.
  assert.equal((await app.request('/api/live')).status, 401);

  // A sixth stream for one person: the first is told to stop, then closed.
  const streams = [];
  for (let i = 0; i < PER_USER; i += 1) streams.push(await open(mgr));
  const first = readSSE(streams[0], (ev) => ev.some((e) => e.event === 'closed'), 3000);
  await pause(100);
  assert.equal(liveStreams(ws), PER_USER);
  const sixth = await open(mgr);
  const ended = await first;
  assert.ok(ended.some((e) => e.event === 'bye') && ended.some((e) => e.event === 'closed'), JSON.stringify(ended));
  await pause(100);
  assert.equal(liveStreams(ws), PER_USER);
  for (const s of [...streams.slice(1), sixth]) s.body.cancel().catch(() => {});
});

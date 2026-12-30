// Your circle (server/ext/circle): a captain's crew and what each did, and
// the thank-you a captain writes.
//
//   · only a turf's captain gets a circle; the captain is not in it
//   · each crew member's week: doors, conversations, blocks lit
//   · a thank-you reaches that person's own list, once a day a person, and
//     only from their captain; its words are not in the event log
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own, runTag } from './helpers.js';
import { _forgetBlocksForTest } from '../ext/blocks/index.js';
import { groupLink } from '../ext/circle/index.js';

const ok = (r) => { assert.ok(r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };

test('a captain sees their crew’s week and thanks one of them', async () => {
  const db = await freshDb();
  _forgetBlocksForTest();
  const mgr = new Client();
  const ws = ok(await mgr.signup({ workspaceName: `Circle ${runTag}`, jurisdiction: 'bc-municipal' })).workspace.id;
  const join = async (name) => {
    const inv = ok(await mgr.action('member.invite', { email: own(`circle-${name}@example.org`), role: 'volunteer' }));
    const c = new Client();
    const me = ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Example`, password: 'join-pass-123' }));
    return { c, id: me.user.id };
  };
  const ana = await join('Ana');
  const mei = await join('Mei');
  const sol = await join('Sol');
  const LAT = 49.2; const LNG = -123.1; const D = 0.001;
  ok(await mgr.action('blocks.load', { geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'B1', hood: 'East' },
    geometry: { type: 'Polygon', coordinates: [[[LNG, LAT], [LNG + D, LAT], [LNG + D, LAT + D], [LNG, LAT + D], [LNG, LAT]]] } }] } }));
  const turf = ok(await mgr.action('turf.create', { name: 'East side', polygon: [[LAT - D, LNG - D], [LAT - D, LNG + 2 * D], [LAT + 2 * D, LNG + 2 * D], [LAT + 2 * D, LNG - D]] })).turf;
  for (const m of [ana, mei]) ok(await mgr.action('turf.assign', { turf_id: turf.id, user_id: m.id }));

  // No captain yet: nobody has a circle.
  assert.deepEqual(ok(await ana.c.get('/api/circle')).circles, []);
  ok(await mgr.action('turf.captain', { turf_id: turf.id, user_id: ana.id }));

  // Mei knocks two doors and reaches one person, who lives on B1.
  const p1 = ok(await mgr.action('person.create', { name: 'Resident One', lat: LAT + D / 2, lng: LNG + D / 2 })).person;
  const p2 = ok(await mgr.action('person.create', { name: 'Resident Two', lat: LAT + D / 3, lng: LNG + D / 3 })).person;
  ok(await mei.c.action('contact.log', { person_id: p1.id, channel: 'door', outcome: 'contacted' }));
  ok(await mei.c.action('contact.log', { person_id: p2.id, channel: 'door', outcome: 'no_answer' }));

  const circle = ok(await ana.c.get('/api/circle'));
  assert.equal(circle.days, 7);
  assert.deepEqual(circle.circles.map((x) => [x.turf.name, x.members.map((m) => [m.name, m.doors, m.conversations, m.blocks, m.can_thank])]),
    [['East side', [['Mei Example', 2, 1, 1, true]]]], 'the captain is not in their own circle');
  // Crew who are not the captain, and the desk, get no circle.
  for (const c of [mei.c, sol.c, mgr]) assert.deepEqual(ok(await c.get('/api/circle')).circles, []);

  // Only the captain thanks, only their own crew, and not themselves.
  const words = 'Mei, two doors on a wet night. Thank you.';
  assert.equal((await mei.c.action('circle.thank', { turf_id: turf.id, user_id: ana.id, words })).status, 403);
  assert.equal((await ana.c.action('circle.thank', { turf_id: turf.id, user_id: sol.id, words })).status, 404);
  assert.equal((await ana.c.action('circle.thank', { turf_id: turf.id, user_id: ana.id, words })).status, 404);
  assert.equal((await ana.c.action('circle.thank', { turf_id: turf.id, user_id: mei.id, words: 'x'.repeat(281) })).status, 400);
  ok(await ana.c.action('circle.thank', { turf_id: turf.id, user_id: mei.id, words }));
  assert.equal((await ana.c.action('circle.thank', { turf_id: turf.id, user_id: mei.id, words })).status, 409, 'once a day a person');
  assert.equal(ok(await ana.c.get('/api/circle')).circles[0].members[0].can_thank, false);

  // Mei reads it, once as news.
  const got = ok(await mei.c.get('/api/circle/thanks'));
  assert.deepEqual([got.unseen, got.thanks.map((x) => [x.words, x.from, x.turf, x.unseen])], [1, [[words, 'Ana Example', 'East side', true]]]);
  assert.equal(ok(await sol.c.get('/api/circle/thanks')).thanks.length, 0);
  ok(await mei.c.action('circle.seen', {}));
  assert.equal(ok(await mei.c.get('/api/circle/thanks')).unseen, 0);

  // The log knows a thank-you was written, not what it said.
  const logged = (await db.query(`select payload from events where workspace_id = $1 and entity_type = 'circle_thanks'`, [ws])).rows;
  assert.equal(logged.length, 1);
  assert.ok(!JSON.stringify(logged[0]).includes('wet night'));
});

test('an invite link is taken only from the chosen app’s own address', () => {
  assert.equal(groupLink('whatsapp', 'https://chat.whatsapp.com/AbCdEf123'), 'https://chat.whatsapp.com/AbCdEf123');
  assert.equal(groupLink('signal', 'https://signal.group/#CjQKIabc'), 'https://signal.group/#CjQKIabc');
  assert.equal(groupLink('telegram', 'https://t.me/+AbCdEf'), 'https://t.me/+AbCdEf');
  assert.equal(groupLink('facebook', 'https://www.facebook.com/groups/eastside'), 'https://www.facebook.com/groups/eastside');
  for (const [channel, link] of [
    ['whatsapp', 'http://chat.whatsapp.com/AbCdEf123'], // not https
    ['whatsapp', 'https://chat.whatsapp.com.evil.example/AbCdEf123'],
    ['whatsapp', 'https://evil.example/chat.whatsapp.com/AbC'],
    ['whatsapp', 'https://user@chat.whatsapp.com/AbC'],
    ['whatsapp', 'https://chat.whatsapp.com/'],
    ['signal', 'https://signal.group/'],
    ['whatsapp', 'https://t.me/+AbCdEf'], // another app's link
    ['facebook', 'https://www.facebook.com/some.person'], // a profile, not a group
    ['text', 'https://chat.whatsapp.com/AbCdEf123'],
    ['inperson', 'https://t.me/+AbCdEf'],
    ['whatsapp', 'javascript:alert(1)'],
    ['whatsapp', 'not a link'],
  ]) assert.equal(groupLink(channel, link), null, `${channel} ${link}`);
});

test('a captain says where their circle talks; only their crew see it', async () => {
  const db = await freshDb();
  _forgetBlocksForTest();
  const mgr = new Client();
  const ws = ok(await mgr.signup({ workspaceName: `Circle group ${runTag}`, jurisdiction: 'bc-municipal' })).workspace.id;
  const join = async (name) => {
    const inv = ok(await mgr.action('member.invite', { email: own(`group-${name}@example.org`), role: 'volunteer' }));
    const c = new Client();
    const me = ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Example`, password: 'join-pass-123' }));
    return { c, id: me.user.id };
  };
  const ana = await join('Ana');
  const mei = await join('Mei');
  const sol = await join('Sol');
  const LAT = 49.2; const LNG = -123.1; const D = 0.001;
  const turf = ok(await mgr.action('turf.create', { name: 'East side', polygon: [[LAT - D, LNG - D], [LAT - D, LNG + 2 * D], [LAT + 2 * D, LNG + 2 * D], [LAT + 2 * D, LNG - D]] })).turf;
  for (const m of [ana, mei]) ok(await mgr.action('turf.assign', { turf_id: turf.id, user_id: m.id }));
  ok(await mgr.action('turf.captain', { turf_id: turf.id, user_id: ana.id }));

  // Nothing set up: the captain's circle has no group, and the crew see none.
  assert.equal(ok(await ana.c.get('/api/circle')).circles[0].group, null);
  assert.deepEqual(ok(await mei.c.get('/api/circle/mine')).circles, []);

  // Only the captain sets it up; the link has to be the app's own.
  const link = 'https://chat.whatsapp.com/SecretInvite123';
  const set = { turf_id: turf.id, title: 'East side walkers', channel: 'whatsapp', link, topics: ['Saturday walks', 'Lawn signs', 'Saturday walks'] };
  assert.equal((await mei.c.action('circle.set', set)).status, 403);
  assert.equal((await mgr.action('circle.set', set)).status, 403);
  assert.equal((await ana.c.action('circle.set', { ...set, link: 'https://evil.example/join' })).status, 400);
  assert.equal((await ana.c.action('circle.set', { ...set, channel: 'inperson' })).status, 400, 'a circle that meets in person has no link');
  assert.equal((await ana.c.action('circle.set', { ...set, topics: ['a', 'b', 'c', 'd', 'e', 'f'] })).status, 400);
  const saved = ok(await ana.c.action('circle.set', set));
  assert.deepEqual([saved.title, saved.channel, saved.link, saved.topics], ['East side walkers', 'whatsapp', link, ['Saturday walks', 'Lawn signs']]);

  assert.deepEqual(ok(await ana.c.get('/api/circle')).circles[0].group, { title: 'East side walkers', channel: 'whatsapp', link, topics: ['Saturday walks', 'Lawn signs'] });
  // Mei, on the turf, sees it with her captain's name. Sol, not on it, and the captain herself, see none here.
  assert.deepEqual(ok(await mei.c.get('/api/circle/mine')).circles, [{
    turf: { id: turf.id, name: 'East side', color: turf.color || null }, captain: 'Ana Example',
    title: 'East side walkers', channel: 'whatsapp', link, topics: ['Saturday walks', 'Lawn signs'],
  }]);
  for (const c of [sol.c, ana.c, mgr]) assert.deepEqual(ok(await c.get('/api/circle/mine')).circles, []);

  // Changing it replaces it: a circle that now meets in person keeps no link.
  ok(await ana.c.action('circle.set', { turf_id: turf.id, title: 'East side walkers', channel: 'inperson', topics: [] }));
  const now = ok(await mei.c.get('/api/circle/mine')).circles[0];
  assert.deepEqual([now.channel, now.link, now.topics], ['inperson', null, []]);

  // A new captain: the circle is the turf's, so it carries on, and the old captain is crew.
  ok(await ana.c.action('circle.set', set));
  ok(await mgr.action('turf.captain', { turf_id: turf.id, user_id: mei.id }));
  assert.equal((await ana.c.action('circle.set', set)).status, 403);
  assert.equal(ok(await ana.c.get('/api/circle/mine')).circles[0].captain, 'Mei Example');

  // The log says a circle was set up, never its invite link.
  const logged = (await db.query(`select payload from events where workspace_id = $1 and entity_type = 'circles'`, [ws])).rows;
  assert.equal(logged.length, 3);
  assert.ok(!JSON.stringify(logged).includes('SecretInvite123'));
});

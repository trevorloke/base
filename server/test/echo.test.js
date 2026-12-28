// The Echo (server/ext/echo, build plan WP-26): a member hears when a
// request they logged is done by someone else.
//
//   · a sign a volunteer logged as requested, put up by the sign crew,
//     shows on that volunteer's Echo with the address they wrote down
//   · not on anyone else's; not a sign they put up themselves; not one
//     still waiting
//   · a line is news once: echo.seen marks them read
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, own, runTag } from './helpers.js';
import { verifyChain } from '../lib/events.js';

const ok = (r) => { assert.equal(r.status, 200, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };

test('a sign a volunteer asked for goes up, and they hear of it once', async () => {
  const db = await freshDb();
  const mgr = new Client();
  const ws = (await mgr.signup({ workspaceName: `Echo ${runTag}`, jurisdiction: 'bc-municipal' })).json.workspace.id;
  const invite = async (role, name) => {
    const inv = ok(await mgr.action('member.invite', { email: own(`echo-${name}@example.org`), role }));
    const c = new Client();
    ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Example`, password: 'join-pass-123' }));
    return c;
  };
  const vi = await invite('volunteer', 'Vi');
  const wes = await invite('volunteer', 'Wes');

  assert.deepEqual(ok(await vi.get('/api/echo')), { items: [], unseen: 0 });

  // Vi logs three requests and puts one sign up herself on the spot.
  const idOf = (r) => ok(r).sign?.id ?? ok(r).id;
  const a = idOf(await vi.action('sign.place', { address: '12 Echo St', kind: 'lawn' }));
  const b = idOf(await vi.action('sign.place', { address: '14 Echo St', kind: 'large' }));
  const c = idOf(await vi.action('sign.place', { address: '16 Echo St', kind: 'lawn' }));
  const own1 = idOf(await vi.action('sign.place', { address: '18 Echo St', kind: 'lawn', status: 'installed' }));
  assert.ok(a && b && c && own1);
  assert.equal(ok(await vi.get('/api/echo')).items.length, 0, 'nothing is up yet');

  // The crew (Wes) puts up the first; Vi puts up the second herself; the third waits.
  ok(await wes.action('sign.update', { id: a, status: 'installed' }));
  ok(await vi.action('sign.update', { id: b, status: 'installed' }));

  let e = ok(await vi.get('/api/echo'));
  assert.deepEqual(e.items.map((i) => [i.id, i.kind, i.sign, i.address, i.unseen]), [[a, 'sign', 'lawn', '12 Echo St', true]]);
  assert.equal(e.unseen, 1);
  assert.deepEqual(ok(await wes.get('/api/echo')), { items: [], unseen: 0 }, 'the one who put it up is not told');
  assert.deepEqual(ok(await mgr.get('/api/echo')), { items: [], unseen: 0 });

  // Read once, it stays on the list and stops being news.
  assert.equal(ok(await vi.action('echo.seen', {})).seen, true);
  e = ok(await vi.get('/api/echo'));
  assert.deepEqual([e.items.length, e.items[0].unseen, e.unseen], [1, false, 0]);

  // The third goes up later: news again, newest first.
  await new Promise((r) => setTimeout(r, 15));
  ok(await mgr.action('sign.update', { id: c, status: 'installed' }));
  e = ok(await vi.get('/api/echo'));
  assert.deepEqual(e.items.map((i) => [i.address, i.unseen]), [['16 Echo St', true], ['12 Echo St', false]]);
  assert.equal(e.unseen, 1);

  // Taken down again, it is no longer an echo.
  ok(await mgr.action('sign.update', { id: c, status: 'removed' }));
  assert.deepEqual(ok(await vi.get('/api/echo')).items.map((i) => i.address), ['12 Echo St']);
  assert.equal((await verifyChain(db, ws)).ok, true);
});

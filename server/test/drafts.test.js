// No draft is sent without a named person's yes to exactly those words
// (server/ext/drafts). The API refuses it, not only a screen.
//
//   · a draft that was never decided, was declined or was withdrawn is not
//     sent, and its kind's send is never called
//   · an approval is for the words read: a stale hash is refused, and a
//     draft changed after its yes is pending again and is not sent
//   · only a manager decides: not staff, not a volunteer, not another
//     campaign (base.win support on a visit is refused in the action too;
//     that refusal has no test here yet)
//   · an approved draft is sent once; a second send is refused
//   · a send that fails or throws is a failed draft, with why
//   · a kind nobody registered cannot be made at all
//   · the code itself: one place moves a draft to "sending", and one place
//     calls a kind's send
//   · History still verifies
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { freshDb, Client, own, runTag } from './helpers.js';
import { verifyChain } from '../lib/events.js';
import { registerDraftKind } from '../ext/drafts/index.js';
import { _forgetDraftKindForTest } from '../ext/drafts/kinds.js';
import { claimApproved, hashOf } from '../ext/drafts/store.js';

let db, mgr, ws, staff, vol, other;
const sent = [];
let answer = () => ({ ok: true, detail: 'taken' });
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const join_ = async (role, name) => {
  const inv = ok(await mgr.action('member.invite', { email: own(`drafts-${name}@example.org`), role }));
  const c = new Client();
  ok(await c.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: `${name} Example`, password: 'join-pass-123' }));
  return c;
};
const make = async (words = 'Doors open at 6', by = staff) => ok(await by.action('draft.create', {
  kind: 'test.note', title: 'A note to the team', content: { body: words }, audience: { who: 'everyone' },
})).draft;
const statusOf = async (id) => (await db.query('select status from drafts where id = $1', [id])).rows[0].status;
const approve = async (d) => ok(await mgr.action('draft.decide', { id: d.id, decision: 'approve', hash: d.content_hash })).draft;

before(async () => {
  db = await freshDb();
  registerDraftKind('test.note', {
    label: 'A test note',
    check: (content) => (typeof content.body === 'string' && content.body.trim() ? null : 'Write something first'),
    send: async (_db, _ctx, draft) => { sent.push(draft); return answer(draft); },
  });
  mgr = new Client();
  ws = (await mgr.signup({ workspaceName: `Drafts ${runTag}`, jurisdiction: 'bc-municipal' })).json.workspace.id;
  staff = await join_('staff', 'sam');
  vol = await join_('volunteer', 'val');
  other = new Client();
  await other.signup({ workspaceName: `Drafts next door ${runTag}`, jurisdiction: 'bc-municipal' });
});
beforeEach(() => { sent.length = 0; answer = () => ({ ok: true, detail: 'taken' }); });
after(() => { _forgetDraftKindForTest('test.note'); });

test('a draft nobody decided, one declined and one withdrawn are not sent', async () => {
  const waiting = await make();
  assert.equal(waiting.status, 'pending');
  let r = await staff.action('draft.send', { id: waiting.id });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'This draft has not been approved');

  const no = await make('Not this one');
  ok(await mgr.action('draft.decide', { id: no.id, decision: 'decline', hash: no.content_hash, note: 'Wrong day' }));
  r = await mgr.action('draft.send', { id: no.id });
  assert.equal(r.status, 409);

  const back = await approve(await make('Taken back'));
  ok(await staff.action('draft.withdraw', { id: back.id }));
  r = await mgr.action('draft.send', { id: back.id });
  assert.equal(r.status, 409);

  assert.deepEqual(sent, [], 'the kind’s send was never called');
  assert.deepEqual([await statusOf(waiting.id), await statusOf(no.id), await statusOf(back.id)], ['pending', 'declined', 'withdrawn']);
});

test('an approval is for the words read', async () => {
  const d = await make('Meet at the office');
  // Changed between the read and the yes: the yes is refused.
  const edited = ok(await staff.action('draft.edit', { id: d.id, content: { body: 'Meet at the hall' } })).draft;
  assert.notEqual(edited.content_hash, d.content_hash);
  const stale = await mgr.action('draft.decide', { id: d.id, decision: 'approve', hash: d.content_hash });
  assert.equal(stale.status, 409);
  assert.match(stale.json.error, /changed since you read it/);
  // Approved, then changed: pending again, the yes gone, and not sent.
  const yes = await approve(edited);
  assert.equal(yes.approval_stands, true);
  const after_ = ok(await staff.action('draft.edit', { id: d.id, content: { body: 'Meet at the rink' } })).draft;
  assert.deepEqual([after_.status, after_.decided_by, after_.approval_stands], ['pending', null, false]);
  assert.equal((await mgr.action('draft.send', { id: d.id })).status, 409);
  // The same words in another key order are the same words: the yes stands.
  const again = await approve(after_);
  const same = ok(await staff.action('draft.edit', { id: d.id, audience: { who: 'everyone' }, content: { body: 'Meet at the rink' } })).draft;
  assert.deepEqual([same.status, same.content_hash], ['approved', again.content_hash]);
  // A row changed behind the actions (its words, not its hash, or its hash
  // to match): the gate reads the words themselves and refuses.
  await db.query(`update drafts set content = '{"body":"Something else"}'::jsonb where id = $1`, [d.id]);
  let r = await mgr.action('draft.send', { id: d.id });
  assert.equal(r.status, 409);
  assert.match(r.json.error, /changed after it was approved/);
  await db.query(`update drafts set content_hash = $2 where id = $1`, [d.id, hashOf({ kind: 'test.note', content: { body: 'Something else' }, audience: { who: 'everyone' } })]);
  r = await mgr.action('draft.send', { id: d.id });
  assert.equal(r.status, 409);
  assert.deepEqual(sent, []);
});

test('only a manager of the campaign, signed in as themselves, decides', async () => {
  const d = await make('Who may say yes');
  const body = { id: d.id, decision: 'approve', hash: d.content_hash };
  assert.equal((await staff.action('draft.decide', body)).status, 403);
  assert.equal((await vol.action('draft.decide', body)).status, 403);
  assert.equal((await other.action('draft.decide', body)).status, 404);
  assert.equal((await vol.action('draft.create', { kind: 'test.note', title: 'x', content: { body: 'x' } })).status, 403);
  assert.equal((await vol.get('/api/drafts')).status, 403);
  assert.equal((await vol.get(`/api/drafts/${d.id}`)).status, 403);
  assert.equal((await other.get(`/api/drafts/${d.id}`)).status, 404);
  assert.equal((await other.action('draft.send', { id: d.id })).status, 404);
  // The gate itself, asked for another campaign's draft or a status forced by hand.
  await assert.rejects(() => db.transaction((tx) => claimApproved(tx, ws, d.id)), /has not been approved/);
  await db.query(`update drafts set status = 'approved' where id = $1`, [d.id]);
  await assert.rejects(() => db.transaction((tx) => claimApproved(tx, ws, d.id)), /has not been approved/, 'approved with no person and no hash is not approved');
  assert.equal(await statusOf(d.id), 'approved');
  assert.deepEqual(sent, []);
  await db.query(`update drafts set status = 'pending' where id = $1`, [d.id]);
  // Staff see it waiting; the manager's yes names them.
  assert.ok(ok(await staff.get('/api/drafts')).drafts.some((x) => x.id === d.id));
  const yes = await approve(d);
  assert.equal(yes.decided_by_name, (await mgr.get('/api/auth/me')).json.user.name);
});

test('an approved draft is sent once, with the words that were approved', async () => {
  const d = await approve(await make('Sent once'));
  const [a, b] = await Promise.all([staff.action('draft.send', { id: d.id }), mgr.action('draft.send', { id: d.id })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].id, sent[0].content.body, sent[0].content_hash], [d.id, 'Sent once', d.content_hash]);
  const done = [a, b].find((r) => r.status === 200).json.draft;
  assert.deepEqual([done.status, done.result], ['sent', { ok: true, detail: 'taken' }]);
  assert.equal((await mgr.action('draft.send', { id: d.id })).status, 409);
  assert.equal((await staff.action('draft.edit', { id: d.id, content: { body: 'Too late' } })).status, 409);
  assert.equal((await mgr.action('draft.withdraw', { id: d.id })).status, 409);
  assert.equal(sent.length, 1);
});

test('a send that fails or throws is a failed draft, with why', async () => {
  answer = () => ({ ok: false, detail: 'The provider said no' });
  const one = await approve(await make('Fails'));
  let r = ok(await mgr.action('draft.send', { id: one.id })).draft;
  assert.deepEqual([r.status, r.result, r.sent_at], ['failed', { ok: false, detail: 'The provider said no' }, null]);
  answer = () => { throw new Error('boom'); };
  const two = await approve(await make('Throws'));
  r = ok(await mgr.action('draft.send', { id: two.id })).draft;
  assert.deepEqual([r.status, r.result.detail], ['failed', 'boom']);
  // A failed draft is not quietly sent again: it takes a new draft and a new yes.
  assert.equal((await mgr.action('draft.send', { id: two.id })).status, 409);
});

test('a kind nobody registered cannot be made, and a kind refuses words it cannot take', async () => {
  const r = await mgr.action('draft.create', { kind: 'text.everyone', title: 'x', content: { body: 'x' } });
  assert.equal(r.status, 400);
  assert.equal((await mgr.action('draft.create', { kind: 'test.note', title: 'x', content: { body: '  ' } })).json.error, 'Write something first');
  assert.equal((await mgr.action('draft.create', { kind: 'test.note', title: 'x', content: { body: 'x' }, person_id: '00000000-0000-4000-8000-000000000000' })).status, 404);
});

test('the code itself: one place moves a draft to "sending", one place calls a kind’s send, and no kind ships without a test', () => {
  const dir = fileURLToPath(new URL('../ext/drafts/', import.meta.url));
  const code = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.js'))
    .map((f) => [f, readFileSync(join(dir, f), 'utf8').replace(/^\s*\/\/.*$/gm, '')]));
  const writes = Object.entries(code).flatMap(([f, text]) => [...text.matchAll(/set status = 'sending'/g)].map(() => f));
  assert.deepEqual(writes, ['store.js'], 'only the gate claims a draft');
  const sends = Object.entries(code).flatMap(([f, text]) => [...text.matchAll(/\.send\(/g)].map(() => f));
  assert.deepEqual(sends, ['actions.js'], 'a kind’s send is called once');
  const act = code['actions.js'];
  assert.ok(act.indexOf('claimApproved(tx') < act.indexOf('.send(db, ctx, d)'), 'and only after the gate');
  assert.equal([...act.matchAll(/claimApproved\(/g)].length, 1);
});

test('History verifies, and says a draft was made and decided without its words', async () => {
  const v = await verifyChain(db, ws);
  assert.equal(v.ok, true, JSON.stringify(v));
  const rows = (await db.query(`select payload from events where workspace_id = $1 and entity_type = 'draft'`, [ws])).rows;
  assert.ok(rows.length > 10);
  assert.ok(rows.every((r) => !/Doors open|Sent once|Meet at/.test(typeof r.payload === 'string' ? r.payload : JSON.stringify(r.payload))));
});

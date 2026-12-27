// The nightly check of the books (lib/bookcheck.js, ext/bookcheck; build
// plan WP-03): every campaign's event log replayed by itself once a day,
// the answer kept, and a changed past entry raises the alert — on a
// manager's Today, on Data, and in /api/health's "books" for the control
// centre.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client } from './helpers.js';
import { checkBooks, lastCheck, booksState, dueNow, KEEP, DAY_MS } from '../lib/bookcheck.js';

const tag = Math.random().toString(36).slice(2, 8);
let db, mgr, ws, other, otherWs, vol;
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${JSON.stringify(r.json)}`); return r.json; };
const mine = (rows) => rows.find((r) => r.workspaceId === ws);

before(async () => {
  db = await freshDb();
  mgr = new Client();
  ws = (await mgr.signup({ workspaceName: `Books ${tag}`, email: `bk-mgr+${tag}@example.org`, jurisdiction: 'bc-municipal' })).json.workspace.id;
  await mgr.createPerson('Ann Example', { email: 'ann.books@example.org' });
  await mgr.createPerson('Bo Example', { email: 'bo.books@example.org' });
  other = new Client();
  otherWs = (await other.signup({ workspaceName: `Other books ${tag}`, email: `bk-other+${tag}@example.org`, jurisdiction: 'bc-municipal' })).json.workspace.id;
  await other.createPerson('Cy Example', { email: 'cy.books@example.org' });
  const inv = ok(await mgr.action('member.invite', { email: `bk-vol+${tag}@example.org`, role: 'volunteer' }));
  vol = new Client();
  ok(await vol.post('/api/auth/join', { token: inv.joinUrl.split('/join/')[1], name: 'Vik Example', password: 'books-pass-2026' }));
});

test('before any check, nothing is said', async () => {
  assert.equal(await lastCheck(db, ws), null);
  assert.equal(ok(await mgr.get('/api/audit/nightly')).last, null);
  assert.equal(await dueNow(db), true);
});

test('a night with nothing changed: every campaign checks out, and the answer is kept', async () => {
  const r = await checkBooks(db);
  assert.equal(mine(r).ok, true);
  assert.ok(mine(r).checked > 2, JSON.stringify(mine(r)));
  const last = await lastCheck(db, ws);
  assert.equal(last.ok, true);
  assert.equal(last.entries, mine(r).checked);
  assert.equal(last.brokenAt, null);
  assert.equal(await booksState(db), 'ok');
  // Not due again until a day has passed.
  assert.equal(await dueNow(db), false);
  assert.equal(await dueNow(db, { now: new Date(Date.now() + DAY_MS) }), true);
  const seen = ok(await mgr.get('/api/audit/nightly')).last;
  assert.equal(seen.ok, true);
  const brief = ok(await mgr.get('/api/brief'));
  assert.ok(!(brief.serverWarnings || []).some((w) => /books/.test(w)));
});

test('a volunteer can’t read the nightly answer', async () => {
  assert.equal((await vol.get('/api/audit/nightly')).status, 403);
});

test('changing a past entry breaks the chain and raises the alert', async () => {
  await db.query(
    `update events set payload = jsonb_set(payload, '{name}', '"Someone Else"') where workspace_id = $1 and seq = 2`,
    [ws],
  );
  const logged = [];
  const was = console.error;
  console.error = (m) => logged.push(String(m));
  let r;
  try { r = await checkBooks(db); } finally { console.error = was; }
  assert.equal(mine(r).ok, false);
  assert.equal(mine(r).brokenAt, 2);
  assert.ok(logged.some((m) => /ALERT/.test(m) && /entry 2/.test(m)), logged.join('\n'));
  // Only the changed campaign is broken; the other still checks out.
  assert.equal(r.find((x) => x.workspaceId === otherWs).ok, true);
  const last = await lastCheck(db, ws);
  assert.equal(last.ok, false);
  assert.equal(last.brokenAt, 2);
  assert.equal(last.reason, 'payload');
  // The server says broken to the control centre.
  assert.equal(await booksState(db), 'broken');
  // A manager's Today says so; the other campaign's manager is told nothing.
  const brief = ok(await mgr.get('/api/brief'));
  assert.ok((brief.serverWarnings || []).some((w) => /check of the books failed at entry 2/.test(w)), JSON.stringify(brief.serverWarnings));
  const theirs = ok(await other.get('/api/brief'));
  assert.ok(!(theirs.serverWarnings || []).some((w) => /books/.test(w)));
  // Data → Check the records reads it.
  assert.equal(ok(await mgr.get('/api/audit/nightly')).last.ok, false);
  // The on-demand check agrees.
  assert.equal(ok(await mgr.get('/api/audit/verify')).ok, false);
});

test('each campaign keeps a month of answers, no more', async () => {
  const start = Date.now() + DAY_MS;
  for (let i = 0; i < KEEP + 3; i += 1) {
    const was = console.error;
    console.error = () => {};
    try { await checkBooks(db, { now: new Date(start + i * DAY_MS) }); } finally { console.error = was; }
  }
  const { rows } = await db.query('select count(*)::int as n from book_checks where workspace_id = $1', [ws]);
  assert.equal(rows[0].n, KEEP);
});

// Render's ids (RENDER_ID_RE in config.mjs): a short prefix, a dash, letters
// and numbers, and at most one short suffix after a second dash, as Render's
// dashboard shows a database's id (dpg-…-a). render-api.mjs builds each
// request's path from an id that passes, so an id holds lowercase letters,
// numbers and dashes and nothing else: never a slash, dot, percent sign,
// space or capital, and never a second suffix or an empty one.
// Over the stand-in for Render (fake-render.mjs): a database whose id has a
// suffix is listed, read, checked, connected, closed and made like any
// other; the control centre's own service may have one too; and an id that
// isn't one never reaches the wire.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseEnv } from './helpers.mjs';

baseEnv();
const { cfg, RENDER_ID_RE } = await import('../config.mjs');
// The stand-in and the client are loaded only by the tests that use them,
// so the pattern's own tests run whatever those two files call things.
let stand = null;
const standIn = async () => {
  stand ||= { ...(await import('./fake-render.mjs')), ...(await import('../render-api.mjs')) };
  stand.renderEnv();
  return stand;
};

// Made up, in Render's shapes: a service, a workspace, a database with its
// suffix, and the shortest and longest of each part.
const GOOD = ['srv-abc123', 'tea-abc123', 'dpg-d1234567890abcdefgh-a', 'exs-blueprint0000000001', 'red-abc123',
  'ab-abc123', 'abcd-abc123', `srv-${'a'.repeat(40)}`, 'dpg-abc123-a', 'dpg-abc123-1', 'dpg-abc123-a1b2', `dpg-${'0'.repeat(40)}-abcd`];
// Never an id: anything but lowercase letters, numbers and dashes, a second
// suffix, an empty one, one too long, and the wrong lengths.
const BAD = [
  'dpg-abc123-a-b', 'dpg-abc123-', 'srv-abc/123', 'SRV-abc123', 'srv-abc123?x', '../x', 'dpg-abc123-abcde',
  // A slash.
  'dpg-abc123-a/b', 'dpg-abc123-a/', 'dpg-abc123/-a', 'dpg-abc123-a/../owners', '/dpg-abc123-a', 'dpg-abc123-/',
  // A dot.
  'srv-abc.123', 'dpg-abc123-a.b', 'dpg-abc123-.', 'dpg-abc123-..', 'dpg-abc123.-a', 'dpg-abc123-a.', '..', '.',
  // A percent sign.
  'srv-abc%2f123', 'dpg-abc123-%2f', 'dpg-abc123-%2e', 'dpg-abc123-a%2F', 'dpg-abc123-%', 'srv-abc123%00',
  // Upper case.
  'srv-ABC123', 'srv-abC123', 'dpg-abc123-A', 'dpg-abc123-aB', 'DPG-abc123-a', 'Dpg-abc123-a',
  // A second suffix, an empty one, one longer than four.
  'dpg-abc123-a-', 'dpg-abc123-a-b-c', 'dpg-abc123-ab-cd', 'dpg-abc123--', 'dpg-abc123--a', 'dpg-abc123-a1b2c',
  // Spaces, line ends, and an id with more on the next line.
  'dpg-abc123-a ', ' dpg-abc123-a', 'dpg-abc 123-a', 'dpg-abc123- a', 'dpg-abc123-\ta', 'dpg-abc123-a\n', 'dpg-abc123-a\r\n',
  'srv-abc123\n../owners', '../owners\nsrv-abc123', 'dpg-abc123-a\u2028x',
  // Other marks a path or a query would read.
  'dpg-abc123-a?x=1', 'dpg-abc123-a#x', 'dpg-abc123-a&x', 'dpg-abc123-a=', 'dpg-abc123-a@x', 'dpg-abc123-a:1', 'dpg-abc123-a;x',
  'dpg-abc123-a+b', 'dpg-abc123-a_b', 'dpg-abc123-a~', 'dpg-abc123-a\\b', 'dpg-abc123-a\u0000', 'dpg-abc123-a*',
  // Letters that only look like ours.
  'dpg-abc123-\u00e1', 'dpg-abc123-\uff41', 'dpg-abc123-a\u200b', 'dpg-\u0430bc123-a', 'dpg-abc123-\u{1d41a}', 'dpg-abc123-\u2010a',
  // The wrong lengths; no prefix, or one that isn't.
  '', 'srv-abc12', 'dpg-abc12-a', `srv-${'a'.repeat(41)}`, `dpg-${'a'.repeat(41)}-a`, 's-abc123', 'abcde-abc123', 'sr1-abc123',
  '-abc123', 'abc123', 'srv--abc123', 'srv_abc123', 'srv-',
];
const last = (w) => w.calls[w.calls.length - 1];

// Campaign "a" as the control centre keeps it, at its address in the stand-in.
const rowsFor = (w, { IDS } = stand) => {
  const url = w.service('base-win-a').serviceDetails.url;
  return {
    campaign: { name: 'a', display: 'Example A', kind: 'client', archived_at: null, values: { city: 'Exampleton', province: 'BC', rules: 'bc-municipal', tz: 'America/Vancouver', races: ['council'], bounds: '50.6,-120.5|50.8,-120.2' } },
    envRow: { campaign: 'a', env: 'production', server_url: url, instance: 'AAAAAAAAAAAAAAAAAAAAAA', render_service: IDS.a, render_db: IDS.aDb },
    health: { answering: true, own_origin: url, env_reported: 'production' },
  };
};

test('an id: a short prefix, letters and numbers, and at most one short suffix', () => {
  for (const id of GOOD) {
    // Asked twice: the same answer each time.
    assert.equal(RENDER_ID_RE.test(id), true, id);
    assert.equal(RENDER_ID_RE.test(id), true, id);
    assert.match(id, /^[a-z0-9-]+$/);
    assert.equal(encodeURIComponent(id), id, `${id} goes into a path as it is`);
  }
  for (const id of BAD) {
    assert.equal(RENDER_ID_RE.test(id), false, JSON.stringify(id));
    assert.equal(RENDER_ID_RE.test(id), false, JSON.stringify(id));
  }
});

test('no other character passes, wherever it stands', () => {
  // Every character but a lowercase letter, a number or a dash, in each
  // place an id has: before it, in its prefix, in its main part, around and
  // in its suffix, and after it.
  const ours = /^[a-z0-9-]$/;
  const places = (c) => [
    `${c}dpg-abc123-a`, `d${c}pg-abc123-a`, `dpg${c}-abc123-a`, `dpg-${c}abc123-a`, `dpg-abc${c}123-a`, `dpg-abc123${c}-a`,
    `dpg-abc123-${c}a`, `dpg-abc123-${c}`, `dpg-abc123-a${c}`, `dpg-abc123-a${c}b`, `srv-abc123${c}`, `srv-abc123-${c}`,
  ];
  const passed = [];
  let tried = 0;
  const each = (c) => {
    if (ours.test(c)) return;
    for (const id of places(c)) {
      tried += 1;
      if (RENDER_ID_RE.test(id)) passed.push(id);
    }
  };
  for (let code = 0; code <= 0xffff; code += 1) each(String.fromCharCode(code));
  for (const c of ['\u{1d41a}', '\u{1f600}', '\u{e0061}', '\u{10000}']) each(c);
  // A count and the first few, never the whole list: a loose pattern lets hundreds of thousands through.
  assert.equal(passed.length, 0, `${passed.length} passed, among them ${JSON.stringify(passed.slice(0, 5))}`);
  assert.ok(tried > 780_000, `${tried} tried`);
});

test('over our own characters: one suffix at most, never empty, never longer than four', () => {
  // Every ending up to seven characters long, made of a letter, a number
  // and a dash, after dpg-abc123.
  const tails = [''];
  for (let n = 0; n < 7; n += 1) for (const t of tails.filter((x) => x.length === n)) for (const c of ['a', '0', '-']) tails.push(t + c);
  let suffixed = 0;
  for (const tail of tails) {
    const id = `dpg-abc123${tail}`;
    if (!RENDER_ID_RE.test(id)) continue;
    const parts = id.split('-');
    assert.ok(parts.length <= 3, `${id}: a second suffix`);
    assert.ok(parts.every((p) => p.length > 0), `${id}: an empty part`);
    if (parts.length === 3) {
      suffixed += 1;
      assert.ok(parts[2].length <= 4, `${id}: a suffix longer than four`);
    }
  }
  assert.equal(tails.length, 3280);
  assert.ok(suffixed > 0, 'and some with a suffix do pass');
});

test('the control centre’s own id may carry a suffix; one that isn’t an id counts as none', async () => {
  const before = process.env.RENDER_SERVICE_ID;
  try {
    for (const id of ['srv-d1234567890abcdefgh-a', 'srv-abc123', 'srv-abc123-a1b2']) {
      process.env.RENDER_SERVICE_ID = id;
      assert.equal(cfg().ownService, id);
    }
    // Trimmed first, as before, so only those with nothing to trim are
    // asked here. (A setting can't hold a NUL either: it ends there.)
    process.env.RENDER_SERVICE_ID = ' srv-d1234567890abcdefgh-a\n';
    assert.equal(cfg().ownService, 'srv-d1234567890abcdefgh-a');
    for (const id of BAD.filter((x) => x.trim() === x && !x.includes('\u0000'))) {
      process.env.RENDER_SERVICE_ID = id;
      assert.equal(cfg().ownService, '', JSON.stringify(id));
    }
  } finally {
    if (before === undefined) delete process.env.RENDER_SERVICE_ID; else process.env.RENDER_SERVICE_ID = before;
  }
});

test('over the stand-in, the control centre’s own suffixed id is read, and is still never a target', async () => {
  const { fakeWorld, renderEnv, makeRender, IDS, OWNER } = await standIn();
  try {
    const own = `${IDS.platform}-a`;
    const w = fakeWorld();
    w.service('base-platform').id = own;
    process.env.RENDER_SERVICE_ID = own;
    const c = makeRender({ send: w.send, cacheMs: 0 });
    const me = await c.self();
    assert.deepEqual([me.ok, me.id, me.ownerId], [true, own, OWNER]);
    assert.equal(last(w).path, `/services/${own}`);
    const { campaign, envRow, health } = rowsFor(w);
    assert.equal((await c.target(campaign, envRow, health)).ok, true, 'a campaign’s service is a target');
    assert.equal((await c.target(campaign, { ...envRow, render_service: own }, health)).code, 'own', 'the control centre’s own is not');
    assert.deepEqual(w.forbidden, []);
  } finally { renderEnv(); }
});

test('a database whose id has a suffix: listed, read, and as expected in Check Render’s answers', async () => {
  const { fakeWorld, makeRender, IDS } = await standIn();
  const stagingDb = `${IDS.stagingDb}-a`;
  const w = fakeWorld();
  w.database('base-win-staging-db').id = stagingDb;
  const c = makeRender({ send: w.send, cacheMs: 0 });

  const dbs = await c.databases();
  assert.equal(dbs.ok, true);
  assert.deepEqual(dbs.list.filter((d) => d.name === 'base-win-staging-db').map((d) => d.id), [stagingDb], 'kept, suffix and all');

  const one = await c.database(stagingDb);
  assert.deepEqual([one.ok, one.id, one.name], [true, stagingDb, 'base-win-staging-db']);
  assert.deepEqual([last(w).method, last(w).path], ['GET', `/postgres/${stagingDb}`]);

  // Check Render’s answers, with the sample connected by these ids.
  const lines = await c.check({ service: IDS.staging, database: stagingDb });
  for (const call of ['databases', 'database']) assert.equal(lines.find((l) => l.call === call)?.ok, true, `${call}: ${JSON.stringify(lines)}`);
  const make = await c.checkMake({ service: IDS.staging, database: stagingDb });
  const line = make.lines.find((l) => l.call === 'make-database');
  assert.deepEqual([line?.ok, line?.fields], [true, []], JSON.stringify(make.lines));
  assert.ok(w.calls.some((x) => x.method === 'GET' && x.path === `/postgres/${stagingDb}`));
  assert.deepEqual(w.forbidden, []);
});

test('a database whose id has a suffix: Connect finds it, and closing it sends its id as it is', async () => {
  const { fakeWorld, makeRender, IDS } = await standIn();
  const aDb = `${IDS.aDb}-a`;
  const w = fakeWorld();
  w.database('base-win-a-db').id = aDb;
  const c = makeRender({ send: w.send, cacheMs: 0 });
  const { campaign, envRow, health } = rowsFor(w);

  const found = await c.candidate(campaign, { ...envRow, render_service: null, render_db: null }, health);
  assert.equal(found.ok, true, JSON.stringify(found));
  assert.deepEqual([found.service.id, found.database?.id], [IDS.a, aDb], 'the service and its database');

  const got = await c.target(campaign, { ...envRow, render_db: aDb }, health, { database: true });
  assert.equal(got.ok, true, JSON.stringify(got));
  assert.deepEqual([got.target.kind, got.target.id], ['database', aDb]);
  assert.deepEqual(await c.closeDatabase(got.target), { ok: true });
  assert.deepEqual([last(w).method, last(w).path], ['PATCH', `/postgres/${aDb}`]);
  assert.equal((await c.database(aDb)).open, false);
  assert.deepEqual(w.forbidden, []);
});

test('making: a database Render names with a suffix is kept by that id, and the service is wired to it', async () => {
  const { fakeWorld, makeRender, OWNER } = await standIn();
  const w = fakeWorld();
  // Here Render gives each database it makes an id with a suffix, the way
  // its dashboard shows them; `suffix` is what it adds.
  let suffix = '-a';
  const send = async (method, path, body) => {
    const res = await w.send(method, path, body);
    if (method !== 'POST' || path !== '/postgres' || res.status !== 201) return res;
    const d = w.databases.find((x) => x.id === res.json.id);
    d.id = `${d.id}${suffix}`;
    return { ...res, json: { ...res.json, id: d.id } };
  };
  const c = makeRender({ send, cacheMs: 0 });
  const { campaign } = rowsFor(w);
  const gate = { shapes: c.makeShapes, owner: OWNER };

  const x = { ...campaign, name: 'x', display: 'Example X' };
  const since = new Date().toISOString();
  const t = await c.makeTarget(x, { campaign: 'x', env: 'production' }, gate);
  assert.equal(t.ok, true, JSON.stringify(t));
  const db = await c.makeDatabase(t.target);
  assert.equal(db.ok, true, JSON.stringify(db));
  assert.match(db.id, /^dpg-[a-z0-9]+-a$/);
  assert.equal(w.database('base-win-x-db').id, db.id);
  const svc = await c.makeService(t.target, { database: db.id, since });
  assert.equal(svc.ok, true, JSON.stringify(svc));
  assert.deepEqual(w.connectionReads, [db.id]);
  assert.ok(w.calls.some((r) => r.method === 'GET' && r.path === `/postgres/${db.id}/connection-info`));
  assert.equal(w.service('base-win-x').id, svc.id);

  // Render answers with a second suffix: not an id, so nothing is kept,
  // and it may well have been made.
  suffix = '-a-b';
  const y = { ...campaign, name: 'y', display: 'Example Y' };
  const ty = await c.makeTarget(y, { campaign: 'y', env: 'production' }, gate);
  assert.equal(ty.ok, true);
  const odd = await c.makeDatabase(ty.target);
  assert.deepEqual([odd.ok, odd.problem, odd.unsure, odd.field], [false, 'unexpected-answer', true, 'id']);
  assert.deepEqual(w.forbidden, []);
});

test('an id that isn’t one never reaches the wire, and is left out of what Render lists', async () => {
  const { fakeWorld, makeRender, IDS, OWNER } = await standIn();
  const w = fakeWorld();
  const c = makeRender({ send: w.send, cacheMs: 0 });
  const { campaign, envRow, health } = rowsFor(w);
  // Look-alikes too: an array or an object that turns into an id as text.
  const odd = [...BAD, null, undefined, 42, ['dpg-abc123-a'], { toString: () => 'dpg-abc123-a' }];

  let before = w.calls.length;
  for (const id of odd) {
    for (const read of [c.service, c.lastDeploy, c.domains, c.database]) assert.equal((await read(id)).ok, false, String(id));
    assert.equal((await c.isSet(id, 'NODE_ENV')).ok, false, String(id));
    assert.equal((await c.target(campaign, { ...envRow, render_service: id }, health)).code, 'changed', String(id));
  }
  assert.equal(w.calls.length, before, 'nothing was sent');

  const t = await c.makeTarget({ ...campaign, name: 'x', display: 'Example X' }, { campaign: 'x', env: 'production' }, { shapes: c.makeShapes, owner: OWNER });
  assert.equal(t.ok, true);
  before = w.calls.length;
  for (const id of odd) assert.equal((await c.makeService(t.target, { database: id, since: new Date(0).toISOString() })).problem, 'not-allowed', String(id));
  assert.equal(w.calls.length, before, 'nothing was sent');

  // A database's id for a change, and the sample's ids for the checks: each
  // sends exactly what no id at all sends (the reads that need none).
  const sends = async (id) => {
    const from = w.calls.length;
    assert.equal((await c.target(campaign, { ...envRow, render_db: id }, health, { database: true })).code, 'database', String(id));
    await c.check({ service: id, database: id });
    await c.checkMake({ service: id, database: id });
    return w.calls.slice(from).map((r) => `${r.method} ${r.path}`);
  };
  const none = await sends(null);
  assert.ok(none.length > 0 && none.every((line) => line.startsWith('GET ')), JSON.stringify(none));
  for (const id of odd) assert.deepEqual(await sends(id), none, String(id));

  // In Render's own lists: an entry whose id isn't one is left out.
  const known = w.databases.length;
  for (const [i, id] of BAD.entries()) w.databases.push({ ...w.database('base-win-b-db'), id, name: `base-win-odd${i}-db` });
  const dbs = await c.databases();
  assert.equal(dbs.ok, true);
  assert.equal(w.databases.length, known + BAD.length);
  assert.deepEqual(dbs.list.filter((d) => d.name.startsWith('base-win-odd')), [], 'none of them is read');
  assert.ok(dbs.list.some((d) => d.id === IDS.bDb), 'the others still are');
  assert.deepEqual(w.forbidden, []);
});

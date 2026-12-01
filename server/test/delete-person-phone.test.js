// Phones and a deleted person (web/src/offline.js, peopleDeleted.js,
// components/OfflineCache.js) against the real server, in process, with a
// stand-in localStorage and a signal we switch off:
//   · a knock, a tag and a sign saved with no signal for someone a manager
//     then deletes are dropped when the phone is back, never sent again,
//     never kept as "refused", and counted so the screen can say so;
//   · a "new person" made on the phone and still queued is not brought back;
//   · the first answer after a delete drops the phone's kept copies (the
//     doors, a walk list), and leaves a letter being written and the scale.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client } from './helpers.js';
import { app } from '../index.js';

const tag = Math.random().toString(36).slice(2, 8);
let mgr; let vol; let ob; let api; let NS;
const net = { cookie: '' };
const store = new Map();
const nav = { onLine: true };
const realFetch = globalThis.fetch;
const installBrowser = () => {
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    key: (i) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  };
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
  globalThis.fetch = async (url, init = {}) => {
    if (!String(url).startsWith('/')) return realFetch(url, init);
    if (nav.onLine === false) throw new TypeError('fetch failed');
    return app.request(url, { ...init, headers: { ...(init.headers || {}), cookie: net.cookie } });
  };
};
const ok = (r, msg = '') => { assert.equal(r.status, 200, `${msg} ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const del = async (p) => {
  const pre = ok(await mgr.get(`/api/people/delete/preview?person=${p.id}`));
  return ok(await mgr.action('person.delete', { person: p.id, token: pre.token, typed: p.name }));
};

before(async () => {
  await freshDb();
  mgr = new Client();
  assert.equal((await mgr.signup({ workspaceName: 'Phone Delete', email: `phone.mgr+${tag}@example.org` })).status, 201);
  const inv = await mgr.action('member.invite', { email: `phone.vol+${tag}@example.org`, role: 'volunteer' });
  vol = new Client();
  ok(await vol.post('/api/auth/join', { token: inv.json.joinUrl.split('/join/')[1], name: 'Phone Volunteer', password: 'knock-knock-2026' }));
  ok(await mgr.action('workspace.deletePeople', { on: true }));
  installBrowser();
  net.cookie = vol.cookie;
  ({ NS } = await import('../../web/src/base.js'));
  ob = await import('../../web/src/offline.js');
  api = await import('../../web/src/api.js');
});

test('saved with no signal for someone since deleted: dropped when the phone is back, counted, and nothing comes back', async () => {
  const gone = await mgr.createPerson('Gone Example', { address: '7 Gone St', lat: 49.13, lng: -122.85 });
  const stays = await mgr.createPerson('Stays Example', { address: '9 Stay St', lat: 49.13, lng: -122.85 });
  nav.onLine = false;
  await ob.logContact({ person_id: gone.id, channel: 'door', outcome: 'no_answer' }, { who: 'Gone Example' });
  await ob.queueAction('sign.place', { person_id: gone.id, kind: 'lawn', lat: 49.13, lng: -122.85 }, { who: 'Gone Example' });
  await ob.logContact({ person_id: stays.id, channel: 'door', outcome: 'no_answer' }, { who: 'Stays Example' });
  // Someone added on the phone itself, never yet sent — and the same id deleted meanwhile
  // (it reached the server from this phone's earlier try, then a manager deleted it).
  const made = await ob.queueAction('person.addAtDoor', { housemate_id: stays.id, name: 'Phone Made' }, { who: 'Phone Made' });
  ok(await mgr.action('person.create', { id: made.client_id, name: 'Phone Made', address: '11 Phone St' }));
  assert.equal(ob.pendingCount(), 4);
  await del(gone);
  await del({ id: made.client_id, name: 'Phone Made' });

  nav.onLine = true;
  const r = await ob.flushOutbox();
  assert.equal(r.sent, 1, 'the knock for someone still on file went');
  assert.equal(r.left, 0);
  assert.equal(ob.unsentCount(), 0, 'nothing is kept as refused');
  assert.equal(ob.droppedForDeleted(), 3, 'a knock, a sign and a new person: said once, with no name');
  assert.equal(ob.droppedForDeleted(), 0);
  assert.equal(ok(await mgr.get(`/api/persons/${stays.id}`)).contacts.length, 1);
  for (const id of [gone.id, made.client_id]) assert.equal((await mgr.get(`/api/persons/${id}`)).status, 410);
  assert.equal(ok(await mgr.get('/api/persons?q=Phone+Made')).persons.length, 0);
  assert.equal(ok(await mgr.get('/api/signs')).signs.length, 0);
});

test('the first answer after a delete drops the phone’s kept copies; a letter being written and the scale stay', async () => {
  const scope = 'ws-1:user-1:';
  const entry = (data) => JSON.stringify({ at: Date.now(), data });
  store.delete(`${NS}people-deleted:v1`);
  store.set(`${NS}copy:v1:${scope}doors`, entry({ persons: [{ name: 'Gone Example' }] }));
  store.set(`${NS}copy:v1:${scope}q:volunteer:persons`, entry({ persons: [{ name: 'Gone Example' }] }));
  store.set(`${NS}field:v1:${scope}walk:t1`, entry({ doors: [{ name: 'Gone Example' }] }));
  store.set(`${NS}copy:v1:${scope}letters:draft-1`, entry({ body: 'Dear editor' }));
  store.set(`${NS}copy:v1:${scope}scale`, entry({ scale: [] }));
  await api.apiGet('/brief');
  const left = [...store.keys()].filter((k) => k.includes(':v1:ws-1')).sort();
  assert.deepEqual(left, [`${NS}copy:v1:${scope}letters:draft-1`, `${NS}copy:v1:${scope}scale`]);
  const stamp = store.get(`${NS}people-deleted:v1`);
  assert.ok(stamp && !Number.isNaN(Date.parse(stamp)));
  assert.ok(![...store.values()].some((v) => v.includes('Gone Example')), 'no copy on the phone still names them');
  // The same stamp again changes nothing: a copy kept since is not dropped twice.
  store.set(`${NS}copy:v1:${scope}doors`, entry({ persons: [] }));
  await api.apiGet('/brief');
  assert.ok(store.has(`${NS}copy:v1:${scope}doors`));
  // A later delete: dropped again.
  const p = await mgr.createPerson('Later Example');
  await new Promise((r) => { setTimeout(r, 5); });
  await del(p);
  await api.apiGet('/brief');
  assert.equal(store.has(`${NS}copy:v1:${scope}doors`), false);
  assert.notEqual(store.get(`${NS}people-deleted:v1`), stamp);
});

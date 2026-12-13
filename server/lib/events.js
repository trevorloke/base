// The write spine. Every mutation in the product goes through runAction():
// one transaction in which the handler's table writes, the event-log append,
// and the hash chain advance commit together or not at all. The events table
// IS the audit trail — there is no dual write to drift.
import { createHash, randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { runHooks } from './hooks.js';
import { demoOn } from './demoguard.js';
import { sampleBefore, holdSample } from './democaps.js';

// Whether this code runs inside a write's transaction (lib/outside.js
// refuses a call to another service from there).
const writing = new AsyncLocalStorage();
export const inWrite = () => writing.getStore() === true;
// Work a write starts but is no part of: a timer set inside a write, and
// whatever that timer starts, would otherwise still answer "inside a write"
// long after it committed. The job runner runs each job through here
// (lib/jobs.js), whoever woke it.
export const outOfWrite = (fn) => writing.run(false, fn);

// Canonical JSON: object keys sorted recursively, so the same payload always
// hashes the same regardless of construction order.
export const canonical = (v) => {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort()
      .map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  }
  return JSON.stringify(v ?? null);
};

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

export const chainHash = (prevHash, seq, action, entityType, entityId, op, actorId, payloadHash) =>
  sha256([prevHash, seq, action, entityType, entityId, op, actorId || '', payloadHash].join('|'));

// Run one action transactionally. `emit` collects events; they are appended
// with sequence numbers and chained hashes just before commit, under a row
// lock on the workspace so the per-workspace sequence is gapless and ordered.
const EVENT_BATCH = 100;

// After commit: features that tell others what changed (the live GOTV feed,
// ext/voted/live.js) register here. Each fn gets { workspaceId, action,
// actorId, events } once the transaction has committed, outside it; its
// errors are logged and never reach the write that already succeeded.
const committed = [];
export const onCommitted = (fn) => { committed.push(fn); };
const tellCommitted = (info) => {
  for (const fn of committed) {
    try {
      const r = fn(info);
      if (r && typeof r.catch === 'function') r.catch((e) => console.error(`after commit (${info.action}): ${e.message}`));
    } catch (e) { console.error(`after commit (${info.action}): ${e.message}`); }
  }
};

// The campaign lock could not be had in time (lockTimeoutMs): 503, so a
// phone's outbox keeps the write and tries again.
const BUSY = 'Busy — will try again';

// entry: the nonce of base.win support's visit this write is made in
// (ext/operator): added to every event's payload, so History can say so.
export const runAction = async (db, { workspaceId, actorId, action, clientTs, lockTimeoutMs, entry }, handler) => {
  let told = null;
  const out = await writing.run(true, () => db.transaction(async (tx) => {
    // A write that must never wait long for the campaign's lock (a mark on
    // a voting day) gives up after lockTimeoutMs instead of pinning a pool
    // connection while it queues.
    if (lockTimeoutMs) await tx.query(`set local lock_timeout = ${Math.max(1, Math.trunc(Number(lockTimeoutMs)))}`);
    let row;
    try {
      row = (await tx.query(
        'select event_seq, last_event_hash from workspaces where id = $1 for update',
        [workspaceId],
      )).rows[0];
    } catch (e) {
      if (lockTimeoutMs && (e.code === '55P03' || /lock timeout/i.test(e.message))) {
        const busy = new Error(BUSY); busy.status = 503; throw busy;
      }
      throw e;
    }
    const ws = row;
    if (!ws) throw new Error('workspace not found');
    // On the demo, where every visitor has a sample of their own, a sample
    // holds only so many people and so many changes (lib/democaps.js), at
    // every door. Everywhere else this is one test, and nothing is asked.
    const held = demoOn() ? await sampleBefore(tx, workspaceId) : null;

    const pending = [];
    const emit = (entityType, entityId, op, payload) =>
      pending.push({ entityType, entityId, op, payload });

    const result = await handler(tx, emit);
    // Feature modules see this write's events before they are chained (a
    // ladder enrolling a new subscriber, say); what they emit joins them.
    if (pending.length) await runHooks('events', tx, { workspaceId, actorId, action, emit }, [...pending]);
    // Past a limit: thrown here, so the whole change is undone.
    if (held) await holdSample(tx, workspaceId, held, { seq: Number(ws.event_seq), adding: pending.length });

    let seq = Number(ws.event_seq);
    let prev = ws.last_event_hash;
    const rows = [];
    for (const ev of pending) {
      seq += 1;
      // Normalize exactly as it will be stored (drops undefined, etc.) so the
      // hash we compute is the hash a verifier recomputes from the row.
      const payload = JSON.parse(JSON.stringify(entry ? { ...(ev.payload ?? {}), entry } : (ev.payload ?? {})));
      const payloadHash = sha256(canonical(payload));
      const hash = chainHash(prev, seq, action, ev.entityType, ev.entityId, ev.op, actorId, payloadHash);
      rows.push([seq, ev.entityType, ev.entityId, ev.op, JSON.stringify(payload), payloadHash, hash]);
      prev = hash;
    }
    // Written in batches, not one round trip each: an import of 1,000 people
    // with five profile fields is 6,000 events (a hosted database is a
    // network hop away). The chain is computed above, in order, either way.
    for (let i = 0; i < rows.length; i += EVENT_BATCH) {
      const part = rows.slice(i, i + EVENT_BATCH);
      const col = (k) => part.map((r) => r[k]);
      await tx.query(
        `insert into events (workspace_id, seq, action, entity_type, entity_id, op, payload, actor_id, client_ts, payload_hash, hash)
         select $1, e.seq, $2, e.entity_type, e.entity_id, e.op, e.payload::jsonb, $3, $4, e.payload_hash, e.hash
           from unnest($5::bigint[], $6::text[], $7::uuid[], $8::text[], $9::text[], $10::text[], $11::text[])
             as e(seq, entity_type, entity_id, op, payload, payload_hash, hash)`,
        [workspaceId, action, actorId || null, clientTs || null,
         col(0), col(1), col(2), col(3), col(4), col(5), col(6)],
      );
    }
    await tx.query(
      'update workspaces set event_seq = $2, last_event_hash = $3 where id = $1',
      [workspaceId, seq, prev],
    );
    if (committed.length && pending.length) told = { workspaceId, action, actorId: actorId || null, events: pending.map((e, i) => ({ ...e, seq: seq - pending.length + 1 + i })) };
    return { result, lastSeq: seq };
  }));
  if (told) tellCommitted(told);
  return out;
};

// Replay the chain and verify every link. Streams by cursor batches so a
// long log never loads at once. Returns { ok, checked, erased, brokenAt? }.
//
// An entry whose details a manager's delete removed (erased_at, erase_id:
// ext/deletepeople) is checked by its link only: the link covers the hash
// of what was there, which stays. So that nobody can hide a changed entry
// by marking it erased, each one must belong to a delete the log itself
// recorded later (an 'erasure' entry, checked like any other, that names
// the delete and says how many entries it blanked): reason 'erased' if not.
export const verifyChain = async (db, workspaceId) => {
  let prev = '';
  let cursor = 0;
  let checked = 0;
  let erased = 0;
  const blanked = new Map(); // erase id → { n, last }
  const recorded = new Map(); // erase id → { entries, seq }
  for (;;) {
    const { rows } = await db.query(
      `select seq, action, entity_type, entity_id, op, actor_id, payload, payload_hash, hash, erased_at, erase_id
       from events where workspace_id = $1 and seq > $2 order by seq limit 500`,
      [workspaceId, cursor],
    );
    if (rows.length === 0) break;
    for (const r of rows) {
      const seq = Number(r.seq);
      if (seq !== checked + 1) return { ok: false, checked, erased, brokenAt: seq, reason: 'gap' };
      let payloadHash = r.payload_hash;
      if (r.erased_at || r.erase_id) {
        if (!r.erase_id || canonical(r.payload) !== '{"erased":true}') return { ok: false, checked, erased, brokenAt: seq, reason: 'erased' };
        const b = blanked.get(r.erase_id) || { n: 0, first: seq, last: seq };
        b.n += 1; b.last = seq;
        blanked.set(r.erase_id, b);
        erased += 1;
      } else {
        payloadHash = sha256(canonical(r.payload));
        if (payloadHash !== r.payload_hash) return { ok: false, checked, erased, brokenAt: seq, reason: 'payload' };
        if (r.entity_type === 'erasure' && r.op === 'create' && r.action === 'person.delete') {
          recorded.set(r.entity_id, { entries: Number(r.payload?.entries), seq });
        }
      }
      const expect = chainHash(prev, seq, r.action, r.entity_type, r.entity_id, r.op, r.actor_id, payloadHash);
      if (expect !== r.hash) return { ok: false, checked, erased, brokenAt: seq, reason: 'chain' };
      prev = r.hash;
      checked = seq;
      cursor = seq;
    }
  }
  for (const [id, b] of blanked) {
    const rec = recorded.get(id);
    if (!rec || rec.entries !== b.n || rec.seq < b.last) return { ok: false, checked, erased, brokenAt: b.first, reason: 'erased' };
  }
  return { ok: true, checked, erased };
};

export const newId = () => randomUUID();

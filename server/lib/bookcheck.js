// The nightly check of the books (build plan WP-03): every campaign's event
// log replayed link by link (lib/events.js verifyChain), once a day, by
// itself, with the answer kept. Data → Verify the records still checks on
// demand; this is the check nobody has to remember to press.
//
// A check that fails is an alert, said in four places at once:
//   - the server's log, one loud line (Render → Logs);
//   - a manager's Today (ext/bookcheck brief hook);
//   - Data → Check the records, under the button;
//   - /api/health "books", asked at the server's own address only, so the
//     control centre (ops.base.win) shows a chip on the campaign.
// What it keeps is counts and a sequence number: nothing about people.
//
//   checkBooks(db, { now? })      every campaign's books, now → [{ workspaceId, ok, … }]
//   lastCheck(db, workspaceId)    the newest kept answer, or null
//   booksState(db)                'ok' | 'broken' | null (nothing checked yet)
//   startBookCheck(db, opts)      on start: hourly, it checks when the newest
//   stopBookCheck()               answer is a day old (or there is none)
//
// Hourly-and-a-day-old rather than a fixed clock time: a restart never
// skips a night, and a server that sleeps through 3 am still checks when it
// wakes. On the demo (every visitor's made-up sample) it never runs.
import { verifyChain } from './events.js';
import { demoOn } from './demoguard.js';

export const BOOKCHECK_SQL = `
create table if not exists book_checks (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  checked_at timestamptz not null default now(),
  ok boolean not null,
  entries bigint not null default 0,
  erased bigint not null default 0,
  broken_at bigint,
  reason text,
  primary key (workspace_id, checked_at)
);
`;

// How many answers each campaign keeps: a month of nights.
export const KEEP = 31;
export const DAY_MS = 24 * 60 * 60 * 1000;
const EVERY_MS = 60 * 60 * 1000;
const FIRST_MS = 2 * 60 * 1000;

const shape = (r) => (r ? {
  checkedAt: r.checked_at instanceof Date ? r.checked_at.toISOString() : r.checked_at,
  ok: r.ok,
  entries: Number(r.entries),
  erased: Number(r.erased),
  brokenAt: r.broken_at == null ? null : Number(r.broken_at),
  reason: r.reason || null,
} : null);

export const lastCheck = async (db, workspaceId) => shape((await db.query(
  `select checked_at, ok, entries, erased, broken_at, reason from book_checks
   where workspace_id = $1 order by checked_at desc limit 1`,
  [workspaceId],
)).rows[0]);

// Every workspace's newest answer: broken if any is, ok if all are, null
// when none has been checked yet.
export const booksState = async (db) => {
  const { rows } = await db.query(
    `select distinct on (workspace_id) ok from book_checks order by workspace_id, checked_at desc`,
  );
  if (!rows.length) return null;
  return rows.every((r) => r.ok) ? 'ok' : 'broken';
};

let running = false;
export const checkBooks = async (db, { now = new Date() } = {}) => {
  if (running) return [];
  running = true;
  try {
    const out = [];
    const { rows } = await db.query('select id, name from workspaces order by created_at');
    for (const w of rows) {
      let v;
      try {
        v = await verifyChain(db, w.id);
      } catch (e) {
        // A check that couldn't finish (the database went away) keeps no
        // answer: it isn't a broken chain, and the next hour tries again.
        console.error(`books: ${w.name}: the check couldn’t finish (${e.message})`);
        continue;
      }
      await db.query(
        `insert into book_checks (workspace_id, checked_at, ok, entries, erased, broken_at, reason)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [w.id, now, v.ok, v.checked || 0, v.erased || 0, v.ok ? null : v.brokenAt ?? null, v.ok ? null : v.reason || null],
      );
      await db.query(
        `delete from book_checks where workspace_id = $1 and checked_at < (
           select checked_at from book_checks where workspace_id = $1 order by checked_at desc offset $2 limit 1)`,
        [w.id, KEEP - 1],
      );
      if (!v.ok) {
        console.error(`books: ALERT — ${w.name}’s books don’t check out: entry ${v.brokenAt} (${v.reason}). `
          + 'Something changed the event log after it was written. Nothing has been repaired; see ROLLBACK.md, “The books don’t check out”.');
      }
      out.push({ workspaceId: w.id, ...v });
    }
    return out;
  } finally {
    running = false;
  }
};

// Whether the newest answer of any workspace is a day old, or missing.
export const dueNow = async (db, { now = new Date() } = {}) => {
  const { rows } = await db.query(
    `select count(*)::int as n from workspaces w
     where not exists (select 1 from book_checks b where b.workspace_id = w.id and b.checked_at > $1)`,
    [new Date(now.getTime() - DAY_MS + 5 * 60 * 1000)],
  );
  return rows[0].n > 0;
};

let timer = null;
let first = null;
const tick = (db) => dueNow(db)
  .then((due) => (due ? checkBooks(db) : null))
  .then((r) => { if (r && r.length) console.log(`books: ${r.filter((x) => x.ok).length} of ${r.length} check out`); })
  .catch((e) => console.error(`books: ${e.message}`));

export const startBookCheck = (db, { everyMs = EVERY_MS, firstMs = FIRST_MS } = {}) => {
  if (demoOn() || timer) return;
  first = setTimeout(() => tick(db), firstMs);
  first.unref?.();
  timer = setInterval(() => tick(db), everyMs);
  timer.unref?.();
};
export const stopBookCheck = () => {
  if (first) clearTimeout(first);
  if (timer) clearInterval(timer);
  first = null;
  timer = null;
};

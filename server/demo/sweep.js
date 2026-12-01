// The demo's sweep (DEMO.md 3.4): deletes every visitor's sample whose time
// is up. At the start, every ten minutes after, and whenever a visitor
// starts a sample. Only on the demo, in the mode where every visitor has a
// sample of their own: anywhere else sweep() looks at nothing and
// startSweep() starts nothing.
//
// A sample goes when any of these holds:
//   · it ended: 24 hours after its visitor started it (expires_at, written
//     once at the start and never moved);
//   · it failed while being made;
//   · it has been "being made" for more than ten minutes (the server
//     stopped in the middle);
//   · it waited in the pool for six hours and nobody took it.
// What goes with it: the campaign and everything in it, its two accounts
// and their sign-ins (server/demo/sandbox.js remove). What stays: one more
// in the day's counts.
import { now } from '../lib/clock.js';
import { demoOn } from '../lib/demoguard.js';
import { demoCaps } from '../lib/democaps.js';
import { remove, refillPool } from './sandbox.js';
import { demoSchema } from './schema.js';

const MAKING_MINUTES = 10;
// → { ended, failed, stuck, recycled }: how many went, and why.
export const sweep = async (db, log = console.log) => {
  const out = { ended: 0, failed: 0, stuck: 0, recycled: 0 };
  if (!demoOn()) return out;
  await demoSchema(db);
  const at = now();
  const due = (await db.query(
    `select workspace_id,
            case when expires_at <= $1 then 'ended'
                 when state = 'failed' then 'failed'
                 when state = 'making' then 'stuck'
                 else 'recycled' end as why
       from demo_sandboxes
      where expires_at <= $1 or state = 'failed'
         or (state = 'making' and made_at < $2)
         or (state = 'pooled' and made_at < $3)
      order by made_at`,
    [new Date(at), new Date(at - MAKING_MINUTES * 60_000), new Date(at - demoCaps().pooledHours * 3_600_000)],
  )).rows;
  for (const r of due) {
    try {
      if (await remove(db, r.workspace_id, r.why === 'ended' ? 'ended' : r.why === 'recycled' ? 'recycled' : 'error')) out[r.why] += 1;
    } catch (e) { log(`demo: deleting a sample that ended failed: ${String(e?.message || e).split('\n')[0].slice(0, 200)}`); }
  }
  if (due.length) log(`demo: swept ${JSON.stringify(out)}`);
  return out;
};

// One per process. `every` is for the tests: (fn, ms) → a stop function.
const everyDefault = (fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return () => clearInterval(t); };
let sweeping = null;
export const startSweep = (db, log = console.log, { every = everyDefault } = {}) => {
  if (!demoOn()) return null;
  if (sweeping) return sweeping;
  const fn = () => sweep(db, log).then(() => refillPool(db, log)).catch((e) => { log(`demo: the sweep failed: ${e.message}`); return null; });
  const stop = every(fn, MAKING_MINUTES * 60_000);
  sweeping = { fn, first: fn(), stop: () => { if (typeof stop === 'function') stop(); sweeping = null; } };
  return sweeping;
};

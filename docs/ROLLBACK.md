# Rollback: undoing a release

Start at the top and stop at the first step that fixes it. Promote prints a
short card with the previous production commit filled in after every
release (the run's summary, job **after**).

## 1. Roll the code back in Render (a few minutes)

- Render → the service → **Events** → find the deploy of the previous
  production commit → **Rollback**. Render redeploys the earlier image. It
  is not new code, so it needs no staging soak.
- Do it for each service that misbehaves: `base-win` for Imagine Surrey,
  `base-platform` if ops.base.win misbehaves, and later each client service.
- `base-win-hq` once sign-ups have opened: first do *If the release must
  be rolled back* in [SELF-SERVE.md](SELF-SERVE.md). A paid sign-up can
  be under way, and the build before sign-ups has no sign-up desk.
- The demo is the one exception. Before rolling `base-win-demo` back to a
  release from before the one that reads `BASE_ENV=demo`, or promoting a
  revert of that release (step 2), set its `BASE_ENV` back to `staging`.
  The older code reads `demo` as production, so the demo's sign-in and its
  sample would turn off ([PROMOTE.md](PROMOTE.md), *The demo's name*).
- Afterwards, look at the service's **Settings → Auto-Deploy**. If Render
  turned it off, leave it off until the fixed release is promoted, then
  turn it back on.
- The `production` branch still points at the bad commit. That is fine:
  the next Promote moves forward past it. Nothing is ever rewritten.

If a client is in its last 72 hours before a vote and you cannot be
reached within 2 hours, the on-call person may do this step. You are told
at once.

## 2. Fix forward

- `git revert` the bad merge on a branch. In the same pull request, add
  `docs/releases/<yyyy-mm-dd>-fix.md`, named for the day you will Promote
  it, with the revert as a fix (`-fix-2.md` if that day already has one). Open the pull request, wait for CI, merge
  it.
- Staging deploys it; the walk-through and the check pass on it. Wait at
  least 1 hour.
- Promote with `soak_hours` `1` and a reason ([PROMOTE.md](PROMOTE.md),
  *An urgent fix*).

## 3. Staging

Revert on `main`. Staging is never rolled back in Render (except in the
one rehearsal in PROMOTE.md), so that its record of what ran when stays the
one the gate reads.

## The books don’t check out

The server replays every campaign's event log once a day
(`server/lib/bookcheck.js`). When an entry changed after it was written,
four places say so at once: the server's log (`books: ALERT`), the
campaign managers' Today, *Data → Check the records*, and a **Books don’t
check out** chip on the campaign in ops.base.win.

This is not something a rollback fixes, and nothing repairs it by itself.

- Don't roll back, restore or delete anything until the cause is known.
  The broken entry is the evidence.
- Note the entry number and the reason (`payload`, `chain`, `gap` or
  `erased`) from the log line, and who had database access since the last
  night that checked out.
- Tell the campaign's managers what is known and what isn't, the same day.
- If the cause is a bad release (a migration that rewrote rows), fix
  forward as in step 2, then compare the broken entries with last night's
  backup before anyone decides what the record should say.

## Why rolling the code back is safe for the data

- A release only adds to the database. Start-up SQL may add tables and
  columns; it never drops or rewrites, except the statements agreed in
  `server/test/release-safety.js` (`ALLOWED_AT_START`), which
  `release-safety.test.js` checks.
- So the previous version runs against the newer database and ignores what
  it does not know.
- One exception, paid event tickets (EVENTS spec D1): their release widens
  the payment tables' kind check to allow `ticket`, and an older version
  cannot read a ticket's checkout or payment. Before rolling back past this
  release on any workspace where `ticketsPaid` was ever on, turn it off and
  wait about 40 minutes for open ticket checkouts to expire, and for any
  ticket refund still on its way to finish (the event's Money tab shows
  none waiting): an older version reads a refund reason it doesn't know,
  such as a second payment for one order, as an over-limit refund. Ticket payments
  already recorded stay in the database untouched; the older version leaves
  them alone. Where paid tickets were never turned on there are no such rows
  and nothing to wait for.

## Coming with the feature switches (GATE G3, from W2)

Two faster steps go before step 1 once switches exist:
- one feature misbehaving for one campaign: ops.base.win → the campaign →
  Features → Turn off (or the campaign's Settings → New features);
- one feature everywhere: an emergency-off setting on each production
  service in Render (named in GATE G3 when it is built).

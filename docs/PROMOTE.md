# Promote: the checklist

How a release reaches clients. Nothing reaches a client until it has run on
staging for a full day and you have started Promote (since Dec 2, 2026
starting it is the approval: `"approval": "start"` in `release-gate.json`;
nothing waits for a reviewer). The rules are in
`release-gate.json`; the gate that applies them is
`scripts/release-gate.mjs`; Promote is `.github/workflows/promote.yml`.
Undoing a release is in [ROLLBACK.md](ROLLBACK.md).

## What Promote moves: four environments

| Environment | Deploys from | Address | Who it is for |
|---|---|---|---|
| **Staging** (`base-win-staging`) | `main`, every push | `https://staging.base.win` | us: where a release soaks before Promote. `BASE_ENV=staging`, with the *Staging* badge |
| **Demo** (`base-win-demo`) | `production` | `https://demo.base.win` | the public: the sample campaign the front page shows. `BASE_ENV=demo`, no badge |
| **Production** (`base-win`, and one `base-win-<name>` per client) | `production` | `https://<client>.base.win` | each client's own campaign. `BASE_ENV=production` |
| **Production**, base.win's own (`base-win-hq`) | `production` | `https://hq.base.win` | base.win's own CRM, run like a client's. `BASE_ENV=production` |
| **Admin** (`base-platform`) | `production` | `https://ops.base.win` | base.win support: the control centre |

Promote moves the `production` branch, and three of the four deploy from
it: every client, the demo and the control centre change together, a few
minutes after Promote starts. Staging does not move: it already runs the
commit. The demo holds only the made-up sample, so a promote can never
show a visitor a client's data; what it does show them is the new release,
at the same moment clients get it. The map of all four is GOING-LIVE.md,
section 0.

## Once, before the first Promote (about 5 minutes)

1. **Make the `production` environment.** It must exist, with the `main`
   branch rule below: Promote refuses without it. A required reviewer is
   optional since Dec 2, 2026 (`"approval": "start"`); to have GitHub wait
   for you again, add yourself as below and set `"approval": "reviewer"`.
   GitHub → `trevorloke/base` → **Settings** → **Environments** →
   **New environment** → name it `production` → **Configure environment**.
   Tick **Required reviewers**, add yourself, and leave **Prevent
   self-review** unticked (you start Promote and approve it yourself).
   Under **Deployment branches and tags**, choose **Selected branches and
   tags** → **Add deployment branch or tag rule** → `main` (so only
   Promote run from `main` can reach this step). **Save protection rules**.
   Until this exists, Promote refuses with these same words.
2. **Only you start a real Promote.** Builder sessions act on GitHub with
   your identity, so GitHub cannot tell them from you. With no reviewer,
   starting Promote without `dry_run` sends the release straight to
   production after the checks. A builder runs Promote only with `dry_run`
   ticked, unless you have told it to release. Promote itself runs only
   for the accounts in the repository variable `RELEASE_ACTORS` (comma or
   space separated, capitals ignored; when it is unset, the repository
   owner): anyone else's run, re-run or dry run stops at its first step,
   **Who may release**. If the repository moves to an organisation, the
   owner is the organisation, so with the variable unset no one can
   release until it names you. That step is a check inside the workflow,
   not a GitHub setting: what holds it is the `production` environment
   accepting runs only from `main` (step 1) and the rules on the
   `production` branch. A second reviewer (the
   contract developer) can be added later with `"approval": "reviewer"` and
   "Prevent self-review" on.
3. **Staging's own address.** Render → `base-win-staging` → **Environment**:
   set `BASE_PUBLIC_URL` to `https://staging.base.win`, and remove the same
   setting under its older name if it is there. Until then the staging check prints it as one
   `OWNER` line. It holds nothing up.

## The demo's name (once, after the first Promote that carries it)

`base-win-demo` deploys from `production`, so it runs the release clients
run. Its own name, `BASE_ENV=demo`, is read only by the release that added
it. On the release before, `demo` is not a name: the server is treated as
production, and the sample campaign and the demo's sign-in turn off. So
the demo keeps `BASE_ENV=staging` until that release is promoted, and the
order is:

1. Promote, as every week. Open `https://demo.base.win/api/health`: its
   `commit` is the new one, and `env` still reads `staging`.
2. Render → `base-win-demo` → **Environment**: change `BASE_ENV` from
   `staging` to `demo`, and save. Render deploys it again by itself.
3. Change the same line in `render.yaml` (the `base-win-demo` block:
   `BASE_ENV`, `value: demo`), in a pull request. Until this merges, a
   Blueprint sync would write `staging` back; that is safe (both names hold
   the sample), and the badge would show again.
4. Confirm: `https://demo.base.win/api/health` says `"env":"demo"`, and
   `https://demo.base.win/api/auth/demo` still signs you in as the sample
   campaign's manager, with no *Staging* badge beside the campaign's name.

Never change it before the promote: on the older release it turns the
sample and the demo's sign-in off. If it was changed too early, change it
back to `staging`; nothing is lost, the sample is still in the demo's
database.

The same in reverse: if `base-win-demo` is ever rolled back in Render to a
release from before this one ([ROLLBACK.md](ROLLBACK.md)), set its
`BASE_ENV` back to `staging` first.

## What Promote checks

Promote works out one commit, by default **the one staging runs now**
(not main's newest), and refuses unless all of these hold:

| Check | What it means | Can you override it? |
|---|---|---|
| On main | The commit is on `main` | No |
| Fast-forward | `production` can move straight to it; nothing on production is ever rewritten | No |
| Tests | Check `base-win` passed on it | No |
| Staging runs it | staging.base.win reports that exact commit, healthy | No |
| 24 hours on staging | It has been live on staging at least 24 hours, with no other commit in between | Shorter with `soak_hours` (never below 1) and a reason |
| Walk-through | The browser walk of the live staging site passed on it (status `staging-suite`) | No |
| Staging check | The staging check passed on it (status `staging-check`) | Only findings a visitor or a setting can cause (`accept: check-findings`), with a reason. Code findings: never |
| Risk classes | A `risk:data` change goes out Monday to Wednesday | `accept: class` with a reason: on another day the Window allows (the report then says a data change is shipping outside Monday to Wednesday), two such changes, or no timing in the PR. A change reverted later in the same release does not count; a `risk:data` label set by hand is removed from its PR |
| Release note | A new `docs/releases/<date>.md` is in the release, and its date is today in Vancouver (the day Promote runs) | No. A release that slips renames its note (below) |
| Window | Not after 12:00 on Friday, a weekend, or Dec 19 to Jan 4 | `accept: when` with a reason |
| Your approval | `"approval": "start"` (since Dec 2, 2026): starting Promote is the approval, and the `production` environment must exist. `"reviewer"`: GitHub waits for a required reviewer | No |

Shown in the report but not required yet: the browser test jobs (required
from W3, once they have been green three nights running), new features
shipping off (W2) and the demo (W7). Each joins by a one-line change to
`require` in `release-gate.json`, in a pull request.

A commit that differs from staging's only in documents (`*.md`, `docs/`,
but not `docs/releases/`) keeps the time on staging running.

## The release note

`docs/releases/<yyyy-mm-dd>.md`, **named for the day it is promoted to
production**, in Vancouver (an urgent fix: `<yyyy-mm-dd>-fix.md`, the same
rule, fixes only, in the fix's own pull request; a second urgent fix that
day: `<yyyy-mm-dd>-fix-2.md`). That date is what clients read as the day
of the release (the line at the foot of every screen, What changed,
`/api/health`'s `release`), so it is never a planned day: Promote refuses a
new note dated any other day than the day it runs, and that refusal cannot
be accepted. Name the note for the day you will press Promote; if that day
moves, rename the note ("When a release slips", below). It starts with a
`json` block; the rest is the longer words, kept in the note. Its heading
names the same day ("Release of Monday, December 7, 2026").

````md
```json
{
  "release": "2026-12-07",
  "items": [
    { "kind": "fix", "text": "Path to win shows its numbers again." },
    { "kind": "change", "text": "Subscribers shows people who left a list." }
  ],
  "next": [ { "text": "STOP and other opt-out words in 17 languages are honoured." } ],
  "ok": "The Subscribers change was announced by note on Nov 30"
}
```

Longer words …
````

Each `text` is one line of 90 characters or fewer. `kind` is `fix`, `new`
(names its `feature`) or `change`. `ok` is your written OK for an exception,
or `null`. The note merges as the last merge before Wednesday 15:00.

**Where the items come from.** A pull request that a client or a tester
would notice adds one small file, `shared/whatsnew-next/<branch>.json`: a
list of items in the shape above (the folder's README has the rule). Staging
lists these under "Upcoming changes"; a client's server never shows them.
On Wednesday:

```
node scripts/whatsnew-build.mjs --cut 2026-12-11
```

(the date: the day you will Promote) writes `docs/releases/2026-12-11.md`
from those files (fixes, then new, then
changes), deletes them, rebuilds `shared/whatsnew.json`, and lists the
merges since the last note that brought no file, so nothing ships unsaid.
Then trim the words, add `showFrom`, `next` and `ok`, write the longer words
under the block, and run `node scripts/whatsnew-build.mjs` once more.
`npm test` fails while `shared/whatsnew.json` is stale. Nothing but notes
sits in `docs/releases/`: Promote reads every file there as one.

**The line at the foot of every page** names the version, which is the
newest note's file name with the short commit: `Version 2026-12-07
(754770c)`. An urgent fix reads `2026-12-08 fix`. The tag Promote makes
(`release-<day of Promote>`) is the same day as the note. A client's server always
says the newest note it holds. So does the demo, whose line reads as a
client's does (set up as `demo`, or following the `production` branch under
staging's name as it does today): after Promote it runs what every client
runs, and shows nothing unreleased. Staging says "Not
yet released" while it holds a file in `shared/whatsnew-next/`, and a build
that is not released says since when that place has run it ("On staging
since Dec 1, 2026", the day where the reader is). A client's server reads
"Released Dec 7, 2026": the note's date, which is the day it reached them.
Staging holding a note whose day has not come yet reads "Not yet released"
and names no day; on or after that day staging claims nothing either way
(whether Promote has run is not known there). No line and no What changed
page ever shows a day still to come: where the place is not released, a
note dated after today reads "Not yet released" on What changed; a
released place holding one (which the gate does not allow) names no day
for it at all, on the line or on What changed.

The public website (`https://base.win`, `apps/front`) carries none of this:
no version, no commit, no date and no What changed page. The line is for
the app, the control centre and staging only, and `npm test` fails if the
website's files name any of it (`server/test/front-no-version.test.js`).

## Every week

**Wednesday, before 15:00 (Vancouver):**
- [ ] The release note is the last merge before the cut-off, named for the
      day you will Promote it.
- [ ] After 15:00 nothing but documents merges to `main` until this week's
      Promote has run, so staging keeps running this week's commit.

**The day you Promote, before you press anything (about 30 minutes):**
- [ ] Open staging.base.win and look at each item in the release note.
- [ ] The issue list: no open `staging-check` or `staging-suite` issue you
      have not read.
- [ ] Imagine Surrey: at most 2 visible items this week through February,
      besides fixes.

**The day you Promote (on a Friday, before 12:00):**
- [ ] Actions → **Promote to production** → **Run workflow**, with `ref`
      blank and `dry_run` **ticked**. A dry run promotes nothing.
- [ ] Read the report in the run's summary. Every line is ✓, or you know
      why not and have written a reason.
- [ ] Run Promote again, `ref` blank, `dry_run` **unticked**. Nothing waits
      for you: it checks everything again on the same commit, moves
      production, and tags it `release-<date>`. Start it before 12:00, or
      start Promote with `accept: when` and a reason: the second check
      refuses after Friday noon. The note must be named for today: if
      the day moved, see "When a release slips".
- [ ] (Only with `"approval": "reviewer"`) Approve: the yellow **Review
      deployments** button → tick `production` → **Approve and deploy**.
      Not approving after all? **Review deployments** → **Reject**. A run
      left waiting holds the next Promote behind it.
- [ ] 30 minutes later: Imagine Surrey's desk and
      `https://imaginesurrey.base.win/api/health` (its `commit` is the new
      one). Nothing red.
- [ ] The demo moved with it: `https://demo.base.win/api/health` shows the
      same `commit`, and base.win's front page still opens the demo signed
      in.
- [ ] base.win's own CRM moved with it: `https://hq.base.win/api/health`
      shows the same `commit`.

**Never:**
- Promote after Friday noon, on a weekend, or from Dec 19 to Jan 4, except
  an urgent fix with a written reason.
- Promote a `risk:data` change on a Thursday or Friday without `accept: class`
  and a reason.
- Let a builder session start Promote without `dry_run`, unless you told it
  to release.
- Promote with a soak below 1 hour. Promote refuses it.

## An urgent fix (any day)

1. The fix merges with a test that failed first, and CI passes. The same
   pull request adds `docs/releases/<yyyy-mm-dd>-fix.md`, named for the day
   you will Promote it (fixes only;
   `-fix-2.md` for a second one that day). With the fix's own file in
   `shared/whatsnew-next/`, `node scripts/whatsnew-build.mjs --cut
   <yyyy-mm-dd>-fix --only <its name>` writes it and leaves the week's
   other files on the list. Promote needs a release note it
   has not shipped, and a note merged later is new code to staging: it
   would start the hour again.
2. Staging picks it up; the walk-through and the check pass. Wait at least
   1 hour.
3. Promote with `soak_hours` `1`, `accept` `when` if it is outside hours,
   and a reason, for example "Path to win blank for managers since this
   morning's release". The reason is public: no client names.

A `risk:data` change still waiting for its Tuesday holds every Promote
from Thursday to Sunday, an urgent fix too, unless you take it along with
`accept: class` and a reason (Thursday, or Friday before 12:00; never on a
weekend or from Dec 19 to Jan 4). Otherwise revert it in the fix's pull
request (it goes again through the next Tuesday lane), or use
[ROLLBACK.md](ROLLBACK.md) step 1.

**When `main` already holds the week's note.** The week's note merges on
Wednesday, named for the day you plan to Promote it, so an urgent fix
promoted before that day carries it too. The fix's commit holds the
week's changes as well, and they ship with it, so Promote refuses: every new note must
be named for today, and its refusal asks you to rename the week's note to
today. Do that in the fix's pull request (rename the file, its `"release"`
and its heading, then `node scripts/whatsnew-build.mjs`): the week's
release then goes out with the fix, on the day it really reaches clients.
The planned Promote later that week then has no new note and is not run.
If the week's changes must not go out yet, revert them and the week's
note in the fix's pull request instead (they go again with a new note,
named for the day they really ship).

There is no separate hotfix switch: an urgent fix is `soak_hours: 1` plus
a reason. The reason is kept in the release tag and the run's summary.

## When a release slips

A note is named for the day it reaches production, so a release that does
not go out on the day its note names needs its note renamed before it can
go. For example, the note says Monday `2026-12-07` and Promote waits until
Tuesday:

1. On a branch, rename `docs/releases/2026-12-07.md` to `2026-12-08.md`,
   set its `"release"` to `"2026-12-08"` and its heading to Tuesday, and run
   `node scripts/whatsnew-build.mjs`. Nothing else changes: no test or
   other file names a real note. Merge it.
2. That merge is a new commit for staging. `docs/releases/` and
   `shared/whatsnew.json` are not documents for the soak (the notes are
   compiled into the app), so the 24 hours on staging start again from it,
   and the walk-through and the staging check must pass on it (the
   walk-through runs by itself on the merge; the check: Actions → Staging
   check → Run workflow).
3. Then either:
   - Promote the same day with `soak_hours` `1` (at least an hour after
     staging runs the rename) and a reason, for example "The release
     slipped from Monday; only its note was renamed to today". The code
     under it has had its time on staging; the gate cannot tell that a
     commit changed only a note's name, so you say so; or
   - name the note for a day at least 24 hours after the rename merges
     (for example rename it on Tuesday morning to Wednesday's date), and
     Promote on that day with no override. Until then staging reads "Not
     yet released".

Never Promote a note dated another day: Promote refuses it, and no
`accept` turns that off. A note that production already holds under an
older name (renamed later to the day it really shipped) is not a new note:
Promote recognises it by its items and does not hold the release up for
it.

## When Promote refuses

The report says why, in one line per check, and what to do. The usual ones:

- **"On staging for 3 h 05 m; needs 24 h"**: wait until the time it names,
  or set `soak_hours` (at least 1) with a reason.
- **"The staging check found code 0 · content 1 …"**: a visitor's typing or
  a sample count. Read the issue; if it is that, `accept: check-findings`
  with a reason.
- **"Staging runs <x>, not <y>"**: something merged after the commit you
  named. Leave `ref` blank to promote what staging runs.
- **"GitHub has no production environment yet"**: step 1 above.
- **"The staging walk-through failed: Staging did not deploy …"**: Render
  was slow. The catch-up walks it again within 15 minutes; or Actions →
  Staging suite → Run workflow.
- **"No new release note since production"**: the release note is missing
  from the release itself (for an urgent fix, its `-fix.md`).
- **"docs/releases/2026-12-07.md is dated 2026-12-07, but this release
  reaches production today, 2026-12-08"**: the release slipped. Rename the
  note as the refusal says ("When a release slips", above).

## The first runs (W1), recorded here

Done once before the gate is trusted (GATE.md 8.3):

1. A dry run against today's staging; the report is right line by line.
2. The refusals on purpose: within 1 hour of a merge without an override;
   `ref` set to main's tip while staging still builds; `accept: ci`.
3. The first real Promote through the gate.
4. A rehearsed rollback on staging: Render → base-win-staging → Rollback to
   the previous deploy; the watcher records the older commit and the gate
   refuses the newer one; then redeploy the latest. Staging only, never a
   client.

History:
- (none yet)

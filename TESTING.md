# Testing base.win

Everything below works from a fresh install. Start with **Run it on your
computer** — five minutes, no accounts needed — then deploy when you want your
team on it.

---

## 1 · Run it on your computer

Needs [Node.js 22](https://nodejs.org), and git signed in to a GitHub
account that can read the repository (the clone works the same whether the
repository is public or private).

```sh
git clone https://github.com/trevorloke/base.git
cd base
npm install
npm run build
BASE_BRAND=imagine-surrey npm start     # → http://localhost:3200
```

This guide walks through Imagine Surrey's own set-up, so the server is
started with its brand line. Started with plain `npm start`, the server is
any other campaign's: no sample data, ten profile fields, no membership
form, nobody on the rating scale, training called *Training* (*Another
campaign*, at the end of this section).

1. Open **http://localhost:3200/signup** and set up base.win for Imagine
   Surrey: your name, email and password. You become its manager (the
   workspace is *Imagine Surrey*, **BC — Municipal**). Setup works once:
   after that `/signup` says it's already set up, and everyone else joins
   by invite from **Settings → Members**. (To start over, delete `data/`.)
2. On **Today**, press **Load sample data**: 52 Surrey voters across Newton,
   Whalley, Guildford, Fleetwood, Cloverdale, and South Surrey — with ratings,
   signs, donors, a shift, and a Newton turf.
   **Clear sample data** removes it all later (your own records stay).

Your data lives in `data/`. Stop with Ctrl-C; it's still there next
time. Delete the folder to start over.

### Another campaign

Stop the server, delete `data/` and start it with plain `npm start`. Sign
up as *Kamloops Forward*. Then check that nothing of Imagine Surrey's is
there:

- **Today** has no *Load sample data* card.
- **People → More → Profile fields** lists ten fields, and *Add the
  standard fields* adds none. There is no Campus and no Interests.
- **People → More** has no *Enter a membership form*, and a donor's
  profile says *Donor*, never *Star*.
- **Rating scale** (your initials → *Rating scale*) lists only *Not sure*
  under *Voting for?*.
- The fifth tab is **Training**, at `/training`. `/imagineu` is not an
  address here: the app goes back to Today.
- **Website** opens on a finished generic site in the Base look. Theme
  offers one look. *Add a section* has no *Become a member*.
- `/star.png` and `/site-assets/imagine-surrey/logo.webp` answer 404.
- The map opens wide with *Ask base.win to set your map area* until
  `BASE_GEO_BOUNDS` is set.

The same is checked by machine, on every change:

- `npm run build && npm run test:bundle` searches the built app, the files
  served as written and every file name for the words in
  `server/test/neutral-words/` (one word or phrase a line). It ends 1 on
  the first find and says where. No list is excused: a word found is a
  failure.
- `server/test/neutral-boot.test.js` (in `npm test`) starts another
  campaign's server with the control centre's own settings and searches
  what it answers (the same reads the dump below makes) for the same words.
- `server/test/neutral-*.test.js` test each part as another campaign and
  then as Imagine Surrey. A new one follows `neutral-membership.test.js`:
  import the helper, set `BASE_BRAND` to `base`, call `forgetBrand()`,
  and put the brand back at the end.

The rest of `npm test`, and every `e2e-*.mjs` script, runs as Imagine
Surrey's own server (the helper and each script set the brand), so they
test Imagine Surrey as it is deployed.

### The browser suites, the way CI runs them

`scripts/e2e-suites.mjs` is one table of every `e2e-*.mjs`: the servers
each one's header says to start, their ports, and the settings a mode needs
(`BASE_PATH`, `BASE_JOBS_EVERY_MS`, `BIG=1`, `SITE_HOSTS`,
`BASE_SITE_DOMAIN`, …). It starts those servers, runs the suite, stops
them, and ends with the failing suites and their FAIL lines:

```sh
npm run build
node scripts/e2e-suites.mjs list                         # every suite, its servers' ports
node scripts/e2e-suites.mjs show e2e-units:big           # the commands, to type by hand (the hold first)
node scripts/e2e-suites.mjs needs                        # the system tools the suites need, and which are missing here
node scripts/e2e-suites.mjs run e2e-core e2e-units       # a name runs all its variants
node scripts/e2e-suites.mjs run --tier smoke             # what CI's browser-smoke runs
node scripts/e2e-suites.mjs run e2e-home --ports 6620-6639   # on ports another run is not using
node scripts/e2e-suites.mjs run --tier smoke --budget 36 # stop at 36 minutes, still listing the failures
```

Screenshots and a log for each suite go to `$E2E_SHOTS` (or `<tmp>/base-e2e`).
The servers, helpers (the stand-in webhook receiver for `e2e-ladders:hooks`)
and suites it starts get only the table's settings: a `BASE_PATH`,
`DATABASE_URL` or provider key exported in your shell does not reach them.
CI runs the smoke set on every pull request (`browser-smoke` in
`.github/workflows/ci.yml`) and every suite nightly on `main`
(`.github/workflows/browser-full.yml`, which writes the commit status
`browser-full` and opens one issue when it fails). Every suite gets its
browser from `scripts/e2e-browser.mjs`: Playwright is the pinned
`playwright-core` devDependency (or the local one in `/opt/node-tools`), and
the browser is `E2E_CHROMIUM` if set, the local Chromium in
`/opt/pw-browsers`, or the one `npx playwright-core install chromium webkit`
put in place. A new suite goes in the table; `npm test` fails until it does.

What a suite needs from the machine besides Node, the build and the browser
is in the table too (`needs`, and `TOOLS` beside it): `pdftotext`
(`poppler-utils`; `e2e-units` reads the printed walking list with it), a
system font that draws Chinese (`fonts-noto-cjk`; `e2e-site-translate`), and
the older commit `e2e-offline` and `e2e-basepath` build the app from
(`scripts/e2e-older-build.mjs`; a clone without it needs `git fetch
--unshallow`). The runner looks for them before the first suite starts and
says what is missing and how to install it; the two workflows install the
packages, and `npm test` fails when a suite runs a program the table does
not name. The older app is kept in `node_modules/.cache/base-win-upgrade`
and built again when its commit or `package-lock.json` changes (it is built
with today's packages). Those two suites serve it from `web/dist` for a
while: this build is put back when the suite ends or is stopped, and, for a
suite stopped dead, by the runner before the next suite starts.

Nothing a suite starts reaches outside the machine. Every server, helper
and suite the runner starts has `scripts/e2e-no-outside.mjs` loaded, so a
name that is not this machine's is "not found" (to a DNS resolver of the
caller's own too), and the browser resolves this machine's names only
(`E2E_NO_OUTSIDE` in `scripts/e2e-browser.mjs`). A proxy your shell names
(`HTTPS_PROXY` with `NODE_USE_ENV_PROXY=1`) is taken out as well: it is on
this machine, and would fetch from outside for them. A server with no key
still asks services that need none (the B.C. address service places a
person saved with an address and no pin); where those answered, a suite
counted five doors on a map that has four everywhere else. After each
suite the runner says which outside hosts were asked for and refused. A
suite that needs an answer points the server at a stand-in on this machine
(`BC_GEOCODER_URL`, `STRIPE_API_BASE`, …) or turns the lookup off
(`GEOCODER=off GEOCODE_ON_SAVE=off`).

A suite run by hand (`node e2e-x.mjs`) is held the same way: the launcher
every suite gets its browser from loads the same file into the suite as it
starts, and the servers the suite starts and its browser follow. A server
you start yourself from a header's line is not the suite's to hold: type
the first line `node scripts/e2e-suites.mjs show <suite>` prints (`export
NODE_OPTIONS="$NODE_OPTIONS --import=$PWD/scripts/e2e-no-outside.mjs"`)
in that shell first, or run the suite through the runner. A suite refuses
to start in a shell that hands Node's own requests to a proxy
(`NODE_USE_ENV_PROXY`, `--use-env-proxy`), and says so. The walk of the
real staging (`scripts/staging-walk.mjs`) is not a suite and is not held.

**Proving a change leaves Imagine Surrey as it was.** Take a dump before
and after, on the same side of midnight in Vancouver (07:00 UTC), and
compare:

```sh
scripts/preset-dump.sh /tmp/before 4190        # on the old code
scripts/preset-dump.sh /tmp/after 4190         # on the new code
diff -r /tmp/before/norm /tmp/after/norm
node scripts/preset-screens.mjs /tmp/screens-before 4191   # the same for ten screens
```

The dump is what a server started with Imagine Surrey's production
settings answers: its reads and pages, signed in and signed out, plus its
sample, one membership, its icons and its website's pictures.
`e2e-map.mjs` passes on a busy machine too; if it ever fails there, run it
once more on a quiet one before reading anything into it.

> Testing on your phone on the same Wi-Fi: open `http://<your-computer's-IP>:3200`.
> Location ("Locate me") and "Add to Home Screen" need **https** — use the
> deployed version for those.

---

## 2 · Deploy for the team (Render)

The repo's `render.yaml` is a Blueprint for the four environments
(GOING-LIVE.md, section 0): **base-win-staging** from `main`, the one
shared staging at `https://staging.base.win`, internal, where every push to
`main` is tried; **base-win-demo** from `production`, the public demo at
`https://demo.base.win`; **base-win** from
`production`, Imagine Surrey's production at
`https://imaginesurrey.base.win` (one such service per client); and
**base-platform**, the control centre (admin) at `https://ops.base.win`,
from `production` too. Each has its own managed Postgres
database (what Render keeps as backups depends on the plan: GOING-LIVE.md,
*Getting data back*). Every setting below, and where its key comes from:
INTEGRATIONS.md.

1. Render → **Blueprints**: see whether this repository is listed, which
   branch it follows and whether Auto Sync is on (GOING-LIVE.md section 0,
   *Before a Blueprint sync*). If it is listed, a change to `render.yaml`
   is applied by a sync: by itself at the merge when Auto Sync is on,
   otherwise with the Blueprint → **Manual Sync**; either way after the
   name check there. A sync applies the whole file. If none is listed, the
   services were made by hand: do not make a new Blueprint over them
   without that name check. `render.yaml` holds `base-win-staging` +
   `base-win-staging-db`, `base-win-demo` + `base-win-demo-db`, `base-win` +
   `base-win-db` and `base-platform` +
   `base-platform-db` (paid plans — check Render’s current pricing).
2. In the `base-win` service → **Environment**, set:

| Variable | What for | Needed to test? |
|---|---|---|
| `BASE_PUBLIC_URL` | your address, e.g. `https://imaginesurrey.base.win` — used in invite and unsubscribe links | **yes** |
| `BASE_ORG_NAME`, `BASE_JURISDICTION`, `BASE_TZ`, `BASE_CITY`, `BASE_SLATES` | the campaign this deployment runs for (README → *One deployment per client*) | set them before the first sign-in |
| `BASE_ENV` | `staging` on the test environment: a *Staging* badge on every screen. `demo` on the public demo: the same sample and the same rules, and *Demo · made-up data* on every screen, never the *Staging* badge (`docs/PROMOTE.md`, *The demo's name*). `production` on a client's | **yes**, on staging and the demo |
| `RESEND_API_KEY`, `MAIL_FROM` | real email (invites, newsletters, press, shift alerts) | optional — without it, sends are saved as *queued* and invite links are shown to copy |
| `RESEND_WEBHOOK_SECRET` | bounces, spam complaints and "delivered" back from Resend (INTEGRATIONS.md; SendGrid: `MAIL_PROVIDER`, `SENDGRID_API_KEY`, `SENDGRID_WEBHOOK_PUBLIC_KEY`) | optional — without it a send says *sent* and a dead address is tried again next time |
| `MAILCHIMP_API_KEY` | *Send to Mailchimp* on a list, unsubscribes kept in step both ways (INTEGRATIONS.md; `MAILCHIMP_AUDIENCE_ID` for an account with several audiences, `MAILCHIMP_WEBHOOK_SECRET` to check its webhook's signature) | optional — without it the button is not there |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | SMS shift alerts; texting and calling from the app through the campaign's number | optional — without it, Calls opens the phone's own Messages and dialer |
| `GOOGLE_MAPS_SERVER_KEY` | Google Maps tiles (with `GOOGLE_MAPS_TILES=on`) and, with `ADDRESS_SUGGEST=google`, Google's address suggestions; pins always come from the B.C. service | optional — the free BC geocoder and OpenStreetMap tiles work without it |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_TOKEN_KEY` | Sign in with Google, and the one Google connection Gmail, Drive and Calendar use (INTEGRATIONS.md); in tests a stand-in Google (`server/test/fake-google.js`, pointed at with `GOOGLE_ACCOUNTS_BASE` and `GOOGLE_OAUTH_BASE`) — never real Google | optional — without them no Google button shows, and passwords work as always |
| `GMAIL_DAILY_MAX` | emails a person may send from their own Gmail in 24 hours (INTEGRATIONS.md, *Gmail*); in tests Gmail is the stand-in Google too (`GMAIL_API_BASE`) | optional — 100 |
| `GOOGLE_PICKER_KEY`, `GOOGLE_CLOUD_PROJECT_NUMBER` | Google Drive and Sheets, on top of the Google client (INTEGRATIONS.md); in tests the same stand-in Google answers Drive and Sheets (`server/test/fake-google-drive.js`, pointed at with `GOOGLE_DRIVE_API_BASE` and `GOOGLE_SHEETS_API_BASE`) | optional — without them no Drive button shows; Download CSV works as always |
| `BASE_TWO_STEP_KEY` | seals everyone's two-step sign-in key (INTEGRATIONS.md) | optional to test — without it a key kept in the database is used, and Settings → Services says so |

Servers set up before 2026-12 may still have older names for these; they
keep working, and Settings → Services lists any to rename (GOING-LIVE.md,
section 10).

The whole order of things, from deploy to the public link, is in
[GOING-LIVE.md](GOING-LIVE.md).

Staging is where a change is tried; the demo (`https://demo.base.win`) is
what the public sees, on the release clients run. Both are open to anyone
through the same door (`/api/auth/demo`), so on both the email, texting and
payment keys are test keys or unset, never a client's, and neither ever
holds a real list
(GOING-LIVE.md, section 0). Import only made-up files on staging, and
nothing on the demo. Where a check below is run with `BASE_PATH`
(under a client's path, `/imaginesurrey` or `/x`), it covers the door
(`apps/door`), an option nobody uses today: every service runs at its
address's root.

### Staging's sample

Everyone and everything in staging's sample is made up
(`server/lib/samplecast.js`); only the street map is real. The demo
(`BASE_ENV=demo`) holds the same sample, made the same way in its own
database, when the release that carries it is promoted: what is said of
staging below is true of the demo too, on its own service (`base-win-demo`).

- **Where the dots go.** Each person's dot is on their street's centreline,
  in the roadway, not on a lot. The 20 street pieces come from the City of
  Vancouver's open data (*Public streets*, under the Open Government
  Licence – Vancouver), kept as numbers in `samplecast.js`. The same lookup
  checked that no number from 9900 to 9999 is on any of the 20 streets in
  the City's address list. Burnaby's list (where Charles, Kitchener and
  Graveley run on) is still not checked: its open data and the B.C. Address
  Geocoder could not be reached; a web search found Burnaby numbers on
  those streets only from the 3700s to the 7000s. To look them up
  again: `NODE_USE_ENV_PROXY=1 node scripts/sample-streets.mjs` (drop
  `NODE_USE_ENV_PROXY=1` when you have no proxy). It prints the pieces and
  the check; copy the pieces in, then raise `SAMPLE_VERSION`. It reads the
  City's blocks written as a range too (*1500-1600 E 10TH AV*);
  `server/test/sample-streets.test.js` checks that, with no network.

- **It makes itself again.** A release that raises `SAMPLE_VERSION`
  (`server/lib/samplecampaign.js`) drops the old sample at staging's next
  start and makes the new one. Raise it whenever what the sample holds
  changes; `server/test/samplecampaign.test.js` fails until you do
  (*the sample changed: raise SAMPLE_VERSION*), and the walk test fails when
  what a new campaign starts with changes.
- **Its shifts stay ahead.** The sample's five shifts are 1 to 5 days
  ahead when it is made. At every start and every hour after, staging moves
  each of the five that is over to its own day and hour in the coming days
  (one a visitor called off is made again), so the Shifts screen and the
  daily check always have five. A visitor's own shifts are left alone. Only
  on staging's sample server: never on a client's.
- **How long it takes.** 320 people: about 7 seconds in memory on a
  laptop. On Render's database: not timed yet. Time the first one (the
  server's log says *sample: made* when it is done) and write it here.
  Meanwhile the demo shows *The demo is being refreshed* and tries again
  every 10 seconds; a visitor is signed back in when it is done.
- **When it won't.** Staging drops nothing unless its database holds one
  campaign whose first manager is the demo account. If its log says *this
  database's first campaign is not the demo account's*, or *could not be
  made in 3 tries*, set `BASE_SAMPLE_RESET` in Render (base-win-staging
  → Environment) to a new word of your own (GOING-LIVE.md, section 0).
- **Your own account on staging.** The sign-in page sends everyone into the
  demo. Open `/login?stay=1` to sign in with your own email and password.
- **The daily check.** GitHub → Actions → *Staging check* walks staging
  every day, and by hand with **Run workflow**. It fails, and opens one
  issue, when it finds a real name, phone, email or link, an old sample,
  a sample person's dot more than 5 m off their street, or a live email or
  texting key. By hand, against any address:
  `node scripts/staging-check.mjs https://staging.base.win`.
  *Demo check* is the same walk of `https://demo.base.win`, every day, run
  from the `production` branch the demo deploys from; it opens its own
  issue. Promote waits on the staging check, and not yet on the demo's.
- **The demo on your computer.** As below with `BASE_ENV=demo`: the same
  sample and the same sign-in, with no *Staging* badge. `node --test
  server/test/demo-env.test.js` checks the sample and the sign-in on demo and
  that both stay off on production; `node scripts/e2e-suites.mjs run
  e2e-demo-env` looks at the screens in a browser.
- **The demo's next form: a private sample for every visitor.** Off
  everywhere until `DEMO_SANDBOXES=on` is set on the demo's own service, on
  a database that started empty or holds only the demo's one shared sample;
  the first lane is the lock and nothing a visitor sees. With it on, the
  server refuses to start if any email, texting, payments, Google or map
  key is set (Google's map is the one exception, below), or if its
  database holds a campaign that is not a visitor's sample, other than
  the demo's own shared sample. Switched on from today's demo, the shared
  sample (known by the record the sample's own start writes, that record
  naming the demo as the environment that last started it, its manager
  the account that record names, and no other campaign in the database
  but visitors' samples, never by its name) is left in the database
  untouched: nothing is deleted at the start, and no visitor is ever
  shown it or served from it (an old sign-in to it answers as a sample
  that ended). The demo starts once as `BASE_ENV=demo` without the switch
  first, so the record names it; a database whose sample staging last
  started is refused. base.win's framed door then lands on the chooser:
  `node --test server/test/demo-switch.test.js`. Once started it calls no
  outside service but that map. On a client's server and on staging the
  setting does nothing. The tests:
  `node --test server/test/demo-lock.test.js
  server/test/demo-guard.test.js server/test/demo-scope.test.js
  server/test/demo-caps.test.js server/test/demo-unchanged.test.js` (the
  last compares what a client's server and staging say about themselves
  with what `main` said before, kept in `server/test/demo-snapshot.json`),
  and `node scripts/e2e-suites.mjs run e2e-demo-sandbox` in a browser, part
  of the smoke set because this mode never runs on staging. To try it:
  `BASE_ENV=demo DEMO_SANDBOXES=on BASE_BRAND=base BASE_DATA=memory npm
  start`; `/api/health` then says `"demo":{"sandboxes":true,"locked":true,…}`.
- **The demo's map is Google's.** In that mode the demo takes exactly two
  settings from the outside, together or not at all:
  `GOOGLE_MAPS_SERVER_KEY` (a key with the Map Tiles API enabled) and
  `GOOGLE_MAPS_TILES=on`. The Map then draws the map a client's server draws
  (Google Map Tiles through base.win's own `/tiles`, signed in to a sample),
  opening on Hybrid, with the sample's made-up people over it. One of the
  two without the other stops the start in one line, and so does any other
  key. The key stays on the server; address suggestions, address lookups,
  translation, the file picker and Google sign-in stay off, and the server
  still calls nothing else. A day's map is limited (in memory, the day in
  UTC): `DEMO_MAP_TILES_PER_DAY` (10,000, everyone together),
  `DEMO_MAP_TILES_PER_SAMPLE_DAY` (1,500) and `DEMO_MAP_SESSIONS_PER_DAY`
  (20). Past them the tiles answer 503 until the next day and the Map shows
  the sample's own streets on paper, which it always draws underneath.
  `/api/health` then says `"map":"google"` under `demo` (`"sample"`
  without the two settings), and nothing of the key. The tests: `node
  --test server/test/demo-map.test.js` (with Google stood in for), and
  `demo-lock`, `demo-guard` and `demo-web` above.
- **A visitor's own sample.** With that mode on, `POST /api/demo/sandbox`
  with `{"kind":"political","place":"vancouver"}` (what "Open my sample"
  sends) makes a made-up campaign for that browser and signs it in as its
  manager. It is deleted 24 hours after that click, never later.
  `POST /api/demo/as` changes to the sample's volunteer and back,
  `POST /api/demo/end` deletes it at once, and `GET /api/demo/choices` lists
  the kinds and the eleven cities. Five cities are built: Vancouver
  (staging's streets), New York, London, Paris and Berlin (real
  neighbourhoods and streets from OpenStreetMap, kept as numbers in
  `server/demo/places/streets/`; made-up people, opponents and halls;
  house numbers in a range none of those streets has; every pin on a
  street's centreline; local clock and money). Tokyo, Mumbai and Cape Town
  are written but wait for their street maps (`node scripts/demo-streets.mjs
  tokyo mumbai cape-town`, run by hand where OpenStreetMap's Overpass
  answers); until then they and Brisbane, Auckland and Rio de Janeiro say
  "coming soon". Every kind works in every built city: the kind brings its
  people's tags, scale words, shifts, events and petitions, the city its
  streets, people, meeting corners, halls and money. The tests: `node
  --test server/test/demo-places1.test.js server/test/demo-places2.test.js
  server/test/money-currency.test.js`. Four kinds are built: a political campaign (staging's
  sample, exactly), a union (an organizing drive: workers, members, house
  calls and a card signing night; no Donations or Signs), a non-profit or
  advocacy group (supporters, donors, a petition canvass and a petition on
  its website; no Signs) and a community organization (neighbours, a park
  clean-up, a neighbourhood meeting and a petition; no Signs). A charity
  and a business are "coming soon". Each is checked by `node --test
  server/test/demo-kinds.test.js`: made at full size in a few seconds,
  data on every screen it shows, and nothing political in a union's. Sign-up is closed there, and so is everything
  `server/demo/off.js` lists: uploads and imports, invites and joining,
  signing in with a password, and a website address of the sample's own.
  Settings, each with a default:
  `DEMO_POOL` (samples made ahead, 2; 0 for none), `DEMO_SAMPLE_PEOPLE`
  (people in a new sample, 200), `DEMO_STATS_KEY` (32 or more characters;
  with it, `GET /api/demo/stats` gives base.win's control centre the day's
  counts, and without it nobody can read them), and the limits in
  `server/lib/democaps.js`. The tests: `node --test
  server/test/demo-sandbox.test.js server/test/demo-isolation.test.js
  server/test/demo-expiry.test.js server/test/demo-two-at-once.test.js
  server/test/demo-closed.test.js`.
  The isolation test asks every address the server answers, as one visitor
  and as nobody, for another visitor's sample, and the expiry test reads the
  database's own list of tables, so a new address or a new table is checked
  the day it is added. `node scripts/bench-demo-make.mjs` times the making.
- **On your computer.** The same server as staging, in memory:
  `BASE_ENV=staging BASE_BRAND=base BASE_SAMPLE=vancouver
  BASE_DEMO_EMAIL=demo@base.win BASE_ORG_NAME="Sample Campaign"
  BASE_DATA=memory npm start`, then open `http://localhost:3200/` (the
  sample takes a few seconds). `node --test
  server/test/staging-walk.test.js` reads every screen's data the way the
  daily check does, with render.yaml's own staging settings.

For Twilio, set the number's incoming messages webhook to
`https://<your address>/api/public/twilio/sms` (HTTP POST). Calls through the
campaign also need `BASE_PUBLIC_URL`; `TWILIO_VOICE=off` keeps texting
and turns calling off.

Any Docker host works too: `docker build -t base-win .` then run with
either `DATABASE_URL=postgres://…` or a volume at `/data`.

#### The made-up names, searched

Each name in `samplecast.js` was web-searched once as an exact phrase in
quotes (surnames also with *British Columbia OR Canada*). None matched a
real person or organization in B.C. or Canada, so none was replaced. A
search can't prove that no private person has one of these names; when a
name is added, search it the same way and add it here.

| Searched 2026-11-27 | What came up |
|---|---|
| Tamsin Avendrel, Odell Brindlemoor, Mireille Castramont | nothing (other people with the first names only) |
| Lantern Quay Electors, Juniper Bridge Alliance, Foghorn Civic League | nothing (an unrelated Juniper Networks programme; a U.S. Toastmasters club) |
| Alderquist, Ashquill, Birchlander, Brambleholt, Calderwyn, Copperwend, Dapplewyn, Dunmarrow, Elmsreach, Fennimoor, Garrowmere, Ivorstone, Jessamoor, Kestrelby, Larkhollow, Nettlewick, Orrinsdale, Pellamoor, Quillhaven, Rookmantle, Sablecourt, Thistlewade, Umberfell, Vantermoor, Wrenfallow, Yarrowgate, Zellamere | nothing (only look-alikes, such as other companies' names one letter off) |
| Embermoss | an item in a video-game mod (*Ember Moss*): no person or organization |
| Hollowmere | a made-up place on a story-writing wiki |
| Marrowfield | a made-up town in a game; a U.S. band *Marrowfields* |

| Searched 2026-11-29 (kept for later, not seeded) | What came up |
|---|---|
| Imogen Starrowby, Rafael Pendlemere | nothing (other people with the first names only) |
| The Tarnwhistle Ledger, Tarnwhistle College | nothing |
| Radio Kelpline 88.8 | nothing (stations with the call letters KELP, by other names) |
| Amalgamated Kite Menders, Local 000 | nothing |
| Thimble & Kettle Supply Co. | nothing (other sellers with *Thimble* in the name) |
| Larkspur Hollow Elementary | nothing (several U.S. schools named *Larkspur Elementary*) |
| Tidepool Fellowship Hall | nothing |
| Marigold Room (Vancouver) | nothing by that name in Vancouver |

---

## 3 · What to test, by role

Invite real people from **Settings → Members** (tap your initials, top right — managers
only). Each invite is a one-time link — emailed if email is connected,
otherwise copy and text it.

Every screen has one yellow button: that's the main job. Everything else is
one tap away under **More**.

### Manager (you)
- **Two apps.** Sign in at `/login` and you land in the **admin** at
  `/admin/` (the header reads *base.win*, your campaign under it): every screen below. Your
  account menu has *Field app ↗* — open it and you see exactly what a
  volunteer sees (Today · Map · Calls · Shifts · ImagineU, which another
  campaign reads as Training), with *Admin ↗*
  to come back. A volunteer who opens `/admin/` is told it isn't theirs.
- **Today → Dashboard → In the field** — tap a dot: who, the outcome, who
  logged it and when, with *Profile* and *On the map* links; tap a person's
  initials for their day and *Only their contacts*; tap a turf for its name.
- **Today → Dashboard** — with the sample loaded: the figures (contacts,
  doors, calls & texts, people reached, support, canvassers, out now), each
  with today's and all-time numbers; *Today · 7 days · 30 days · All time*
  changes everything at once. **Interactions over time**: hover a day for
  its breakdown, *Grouped* lays the outcomes side by side, *Table* shows the
  numbers. **In the field**: tap a volunteer in the list — the map goes to
  them, their contacts stay, their trail shows (today); *out now* and a
  green ring mean they're sharing their location this minute. **By team**
  is each team's contacts (make teams under *Settings → Teams* to see it fill).
  Have a volunteer turn on *Share my location while I'm out* on their map
  (below) and watch them appear within a minute.
- **Today** — three big numbers (doors this week · support · raised); tap
  *Support* for the breakdown by candidate. **Needs you** lists what's waiting:
  gifts over the limit, shifts short of people,
  signs to put up.
- **Lists** (Today → More → Lists, or People → *Save as a list* once a
  filter is on) — every list by name at once, then each one's numbers as
  they're counted (*19 people · 17 can be reached*) and **Email · Text ·
  Call · Walk**, each with how many it reaches. A saved filter counts who
  matches as you pick (how many can be emailed, texted, called), with more
  under *More rules*: gave, membership, shifts, a survey answer, another
  list, added since; a hand-picked list takes people by name. A list's
  page has its five numbers, *Email · Text · Call · Walk this list*,
  *Download CSV* and *Save these people as they are now* (a hand-picked
  copy of who is on it this moment).
- **Outreach** is two modules, **Email** and **Texting** (old links —
  /outreach/newsletter, /eblast, /press, /texts — land in them).
- **Outreach → Email → Write an email** — *To*: the newsletter's
  subscribers, or pick a list; write, Send: everyone with an address who
  may be emailed; the footer's *Unsubscribe* tags that address
  do-not-email, and takes it off the newsletter — an address that was
  never on it shows up under **More → Subscribers** as unsubscribed, so
  a record imported or added later with it gets no list email either.
  **Outreach → Texting** — the Inbox, phone banks, texting
  one by one and texting settings, one tap each; *Write a text*: choose a
  list, write a text that names the campaign (the counter shows
  the 1000-character limit with "Reply STOP to opt out" counted), Send: one
  text each through the campaign number; at night it waits and says when
  texting opens; replies land in the Inbox.
- **Reports** (Today → More → Reports) — the campaign in numbers, *CSV* on
  every table, and the exports: any table as a spreadsheet.
- **Path to win** (Today → More → Path to win) — tap *Set the win number*:
  election day (unless *GOTV & voting days* has one), then each race —
  *I know the votes needed*, or *Work it out* from eligible voters, turnout %
  and share needed % — and, if you like, how many of your supporters will
  vote; the line under each race shows votes → supporters as you type. Save:
  each race says found of needed, still to find, needed a week beside found
  a week (the last 4 weeks) and *Behind: N more supporters a week*. *Week by
  week* draws each race's line over the new supporters (*Table* for the
  numbers). *Where to work next* ranks the turfs (map and list; *How the
  score works* says why) — tap one and the map opens on it. Staff see it all
  without *Change the numbers*; volunteers never see it.
- **Outreach → Email → Write an email** (to the subscribers) — the message takes Markdown: tap **B**,
  **H**, **• List**, **Link**, **Picture** (a photo goes in from your phone)
  then
  **Preview** to see the email as it will look. **Attach a file** takes a
  PDF or a picture (5 MB each, five at most) and lists it by name with ✕;
  **Send me a test** emails you a copy with everything in it and nothing
  tracked. Without email connected, a newsletter is
  *Saved — not sent*; connect email (Resend) and tap *Send now*. A send
  that partly fails says *Sent to 1 of 2 — 1 failed* with *Try again*. A
  big list says *Sending · 40 of 340* and counts up while it goes out in the
  background (door knocks aren't kept waiting). If the server stops
  mid-send, the send is still listed and the rest go out by themselves
  within a few minutes of the restart; the few it isn't sure about say *We
  don't know if 3 got it*, and *Try again* sends those with the same keys
  (Resend drops a repeat).
- **Two subject lines** (50+ subscribers) — Write newsletter → *Try two
  subject lines*: A and B each go to a small group; after the wait the better
  one (by opens, or by clicks when the message has a link) goes to everyone
  else by itself, and *Last sent* shows the whole list's *All 60: opened ·
  clicked*. While writing, the plan sits under the settings (*A to 12, B to
  12, winner to 36 after 1 hour*). A tie sends A and
  says *Tie — sent A*. Opens run high (Apple Mail opens by itself); clicks
  from mail scanners aren't counted.
- **Outreach → Ladders** (automatic emails, texts & follow-ups) — email steps go
  only to people who said yes to email (the newsletter); everyone else shows
  *Email skipped — didn't ask for email*.
  *+ First name* / *+ Campaign* fill in. The email's unsubscribe link asks
  first; once someone unsubscribes, **Email → More → Subscribers** can't
  add them back — only they can, by signing up again.
  *Starts when* now also takes what someone did on the website (a kind —
  *Signed a petition* — or one petition), *Booked a shift*, *Came to a
  shift*, *Didn't show up for a shift*, *Gave (any gift)*, *Became a member*
  and *Answered a survey*. *Add a goal* (*Came to a shift*, *Gave*, *Became a
  member*, *Voted*): book someone on a "Booked a shift" ladder, check them in
  on the shift — they're off it at once, *Reached the goal*. *+ Text*: it
  must name the campaign (*+ Campaign*), goes only inside the texting hours
  (*Waiting for texting hours*), never to anyone who replied STOP or asked
  to stop in a reply (*No thanks, stop* — skipped, *asked to stop in a
  reply*, until they text START), and "Reply STOP to opt out" is added;
  replies land in the Inbox.
  *Other steps* → *+ Send to a web address*: an `https://` address another
  tool gave (a Zapier catch hook, a Slack incoming webhook) and a label
  (*Zapier*). `http://` and an address inside a private network
  (`https://192.168.1.20/…`) are refused in the step. *More details* →
  *Send a test* sends the address one message about a made-up person (Sam
  Example) and says what it answered, in place (*Sent · 200*); *Show
  secret* is the campaign's signing secret, and *Make a new secret* →
  *Yes* replaces it at once. Tag someone on a "Got a tag" ladder with the
  step: the other tool gets one message (their email only if they said
  yes to email), and their log on the ladder says *Zapier: Sent · 200* —
  or, with the address down, *Didn't go (500) — trying again* (after a
  minute, then five), then *Failed · 500 after 3 tries*, and the ladder
  carries on. Someone marked do-not-contact is
  never sent: their row says *not sent to Zapier (do not contact)*. Nor
  is a sample person: tag one from *Load sample data* and their row says
  *not sent to Zapier (sample person)*. On staging and on the demo
  nothing is sent to a web address at all: the step and *Send a test* say
  *Staging: not sent* or *Demo: not sent*, so the steps here that expect
  an answer from the other tool are for your own computer. An
  address that answers with a redirect is handed the message once
  (*Answered with a redirect (302) — not followed*); one that gives no
  answer three times running is left alone for five minutes, and whoever
  reaches the step meanwhile waits for them to end with no try used up
  (*Waiting — the web address isn't answering*). Take someone off while
  the address is being called: their row still says *Taken off*
  (INTEGRATIONS.md, *Connect anything*).
  Settings → Services → *Going out* leads here.
- **Follow-ups (speed to lead)** — every new volunteer (the website's form,
  the door's or Mainstreeting's *Wants to volunteer*, the membership form's
  *I'd like to volunteer*), every website message and every RSVP from
  someone new goes to one named organizer: whoever brought them in or knows
  them (My people), else someone on the turf their pin is in (a captain
  first), else a manager. It's at the top of that organizer's Today —
  *Follow up · 1*, what they did, *23 h left* (red once it's overdue). Tap
  it: what they said, *Call* / *Text*, and how it went — *Talked*, a rating,
  *Left a message*, *No answer*. Logging it closes it. Ladders → Follow-ups
  shows every open one by organizer (*Who has them*), the time to first
  contact over 30 days, and *Hand to…* someone else.
- **Email & texting** (the *Connect* links on Shifts, Receipts and Ladders,
  or Today → More) — whether email and texting are connected, and the
  Imagine Surrey website address the public pages link back to.
- **Calendars** — a shift's page, GOTV's voting days and Donations' filing
  dates have a quiet *Add to calendar*: Google, Outlook, or *Apple & others*
  (a file link that needs no sign-in; with no signal the choices say *Needs
  signal*). After *Count me in* it sits under *You’re on this shift*. Your
  profile → *Your shifts in your calendar* → *Get my calendar link*: an
  iPhone shows *Add to iPhone or Mac · Email me the link · Copy link*, an
  Android phone *Email me the link · Copy link*, a computer *Add to Google ·
  Copy link* (a Mac also *Add to iPhone or Mac*); *More* → *Make a new
  link* ends the old one. Shifts → *Put my shifts in my calendar* opens it.
  A shift email (Notify, the week's notice, the evening-before reminder)
  arrives with a calendar file of that person's own shifts and the line
  *Add to your calendar: open the attached file.*; the text is unchanged.
  On the website, after a sign-up (with or without JavaScript): *Add it to
  your calendar: Google · Outlook · Apple & others*; the Events list links *Get our events in your
  calendar* (`<site>/events.ics`). Browser: `e2e-calendar.mjs` (it starts
  its own server and a stand-in email sender: `PORT=5160 node
  e2e-calendar.mjs` after the web build). Server tests:
  `server/test/ics.test.js` (the file format, UTC times, the B.C. clock —
  run it under any Node and TZ, the digest it prints is the same),
  `server/test/calendar.test.js` (a person's calendar link, Make a new link,
  Email me the link, the one-item files, the website's events) and
  `server/test/schedule-tell.test.js` (the emails' files).
  **The group calendar**: *Calendar* (Today's row, or the search) — on the
  desk a manager taps *Add to the calendar*, fills in what, the day, the
  times (the campaign's) or *All day*, and *Who sees it*; *Edit* and
  *Remove* on each item; *Every shift* adds the shift board's. A volunteer
  sees the items for everyone and their teams, a candidate also the
  candidates' and their own; each entry's *Add to Google Calendar* opens
  Google with it filled in. Type 8 pm to 1 am: the form says *Ends the next
  day*, and the item is listed on its first day as *8 pm–1 am next day*.
  Delete a team that has an item: the item says *For <team> (removed)*,
  and *Edit* shows that choice and saves. Server tests:
  `server/test/calendar-group.test.js` (who sees what by role, seat and
  team; the form's refusals; the campaign's clock and another time zone;
  all-day items; past midnight; a deleted team and a removed seat; Path to
  win's election day; the data export's notes by who sees the item; the
  calendar link's items, Make a new link, a member taken off). Browser:
  section 8 of `e2e-calendar.mjs`.
  `server/test/gcal.test.js`: *Shifts in Google Calendar* against the
  stand-in Google's Calendar (`fake-google.js`, `GOOGLE_CALENDAR_API_BASE`)
  — the switch, the first link made by connecting, the content (the
  calendar link's, UTC, ids Google accepts), every write that moves a
  shift, Google's refusals, the bounds, stopping, and clean-up before GSI
  revokes. `server/test/addressbook.test.js`: *Find people I know* — the
  contacts files in `samples/contacts-google.csv` and
  `samples/contacts-outlook.csv` (made-up people), the check (matches
  only, the desk only, nothing kept) and the link. Browser:
  `e2e-gca.mjs` (it starts base.win and the stand-in Google itself:
  `PORT=5330 node e2e-gca.mjs` after the web build) — Your profile's
  *Your shifts in Google Calendar* card in each state, its switch in
  Settings → Services → Google, then My people → *Find people I know*
  with the Google fixture, and Data → Import's contacts hint.
- **ImagineU** (the tab) → *Edit* → *+ Add a course* (*Canvassing 101*),
  then *+ Add a module*: words to open with, then under *More materials*
  *+ Video* (paste a YouTube link), *+ Document* (upload a PDF), *+ Audio*;
  ↑ ↓ to reorder. The module's row says what it holds (*Note · Video ·
  Document*). Set *Who sees it* to *Public* and open the link ImagineU
  shows — a page anyone can open, its materials too. *Done editing*; open
  the module, *Mark this module done*: the course reads *1 of N modules
  done*; *Progress* shows each member's count and, tapped, which modules. A
  volunteer sees the courses, not *Edit*.
- **Phone banks** (People → More → Phone banks, or Today → More — in the admin) → *New
  phone bank*: a name; *Who to call* **From a list** (a list's *Call* opens
  it picked: *14 of 19 on it can be called*) or **Pick people** (*Undecided*;
  the count updates as you filter); a script, *Make the bank*. A bank from
  a list says so: take someone off the list and the bank says *1 left the
  list or can't be called now*; **Add who joined since** brings newcomers
  in. Calls on the list itself (*call them yourself*) goes on past its
  first 300. On the bank: *Hand out* three
  numbers to a volunteer (or a team — split evenly), watch *Callers* fill;
  *Take back* unfinished ones; *Close*. While the bank is open, deleting
  its list is refused (*The phone bank “…” calls this list — close it
  first*). On the volunteer's phone, Calls
  says *Your call lists 1*; tapping through opens the bank on the Calls
  card with the script; each call they log crosses a number off, *Skip*
  (on the bank page) crosses one off without a call.
- **Settings → Members** — invite a volunteer and a staff member; change a role; remove one (their phone is signed out at once).
- **Settings → Teams** — make a team, put two people on it, name a lead; on the map, add the whole team to a turf.
- **Passes** (Turfs → *Pass: none ›*) — **Start a pass**: a name, *What
  for* (Persuasion · Get out the vote · Lit drop · Find out who's who), *Who*
  (All doors · Not rated yet · Undecided or not rated · Yes (1–2) · Everyone
  but opposed), *List to walk* (a list's *Walk* opens the form with it
  picked: only doors with someone on it are walked) and *Tries* (2). Every
  turf's *doors left* changes the moment
  it starts: doors knocked before are back on the lists, doors outside the
  universe leave them. The pass's card counts *doors knocked · talked · yes*
  as the team works; **End this pass** (asks in place) puts every knocked
  door back to done, and starting another pass ends the open one.
- **Settings → Permissions** — untick Donations for Staff and watch a staffer's Donations tab go; tick Outreach for one volunteer and watch them get it. Under **Volunteers' map** pick *Only their turfs*: a volunteer's map now shows just the doors inside the turfs they walk (no turf: *No turf yet*), and *Every door* brings the rest back.
- **Two-step sign-in** — account menu → **Your profile** → *Turn on
  two-step sign-in*: scan the QR code with an authenticator app (Google
  Authenticator, 1Password, Authy…), type its code, keep the ten recovery
  codes (*Copy the codes* or *Download*). Sign out and in: after the
  password it asks for the code; a wrong one is said, the right one opens
  the desk, and a recovery code works once (*9 recovery codes left*).
  **Settings → Members → Require two-step sign-in for managers, treasurers and staff**: a
  staffer's next tap shows the set-up and nothing else until it's on — so
  does a volunteer's once given an area under Permissions; a volunteer with
  no area still signs in with a password. *Reset two-step* on someone's
  row signs them out and clears theirs. Twenty wrong codes in a row (over
  as many sign-ins as it takes) lock the codes from that person's app: the
  sign-in says so, managers get an email and a line on Today, their row
  says *Two-step locked*, and a recovery code signs in and unlocks it.
- **Forgot password** — Sign in → *Forgot your password?* → your email →
  *a link is on its way*. The email's link opens *Choose a new password*
  (the address loses its `#t=` at once); save, and you're in, signed out on
  every other device; the old password fails; with two-step on it asks the
  code next. With no sender (or no `BASE_PUBLIC_URL`) Forgot says to ask
  a manager, who taps *Password link* on the person's row in Settings →
  Members: the link with Copy, or *Emailed* when email is set up (no
  *Password link* at all without `BASE_PUBLIC_URL`).
  `server/test/password-reset.test.js` covers the server (limits, links that
  end, the log); `node e2e-reset.mjs` (PORT, SHOTS; the stand-in sender
  on PORT+1, its controls on PORT+4) walks it in a browser under a client's
  path.
- **base.win support from the control centre** — on ops.base.win, **Open
  desk** on a campaign: a new tab on its own Render address, Today with
  *You’re in as base.win support · until …* across the top; the address has
  no `#t=`. Settings → Members shows the *base.win support* chip and the
  switch greyed out for support. A manager turning **base.win may sign in
  here** off signs support out on its next tap, and the next Open says it's
  turned off. Managers' Today says *base.win support signed in*; a person's
  History says *(via base.win)* after what support did.
  `server/test/entry.test.js` (the token, against the vector shared with the
  control centre, `entry-vector.json`), `operator-entry.test.js` (entry,
  the switch, what a visit may not do, the tags, Today, `/api/team`) and
  `health.test.js` (the health fields) cover the server; `node
  e2e-entry.mjs` (PORT, SHOTS; a second server at PORT+2 with
  `BASE_PATH=/x`, A's controls on PORT+1) walks it in a browser with tokens
  signed by `server/test/entry-sign.js`. The control centre's own tests:
  `npm run test:platform` and `e2e-ops.mjs` (`apps/platform/README.md`).
  Its Render pages (only with `RENDER_API_KEY` set) run against a stand-in
  for Render, `apps/platform/test/fake-render.mjs`: `render-api`,
  `render-routes`, `isolation` and `render-structural`. `nokey.test.mjs`
  checks that without the key five pages are the same bytes as before and
  every `/render` address is Not found. `render-make.test.mjs` is stage 2,
  **Make it in Render**: nothing of it exists until *Check Render’s
  answers* (with the sample connected) has seen every word the creating
  calls send, and whatever Render does there is never a second database
  or service under a campaign's name. `e2e-ops.mjs` runs first without
  the key, then with it, then stage 2: new campaign "d" made in Render,
  Carry on after Render never answers, and its server (port 5609)
  answering once its first build is live.
- **Sign in with Google** (once the Google client is set; INTEGRATIONS.md) —
  *Sign in with Google* sits under *Sign in*. Pressed before linking, it
  says the Google account isn’t linked. Sign in with your password, then
  **Your profile → Google → Link Google account**: Google asks which
  account, and the card says *Linked to …*. Sign out and use the Google
  button: a manager lands on the desk, a volunteer in the field app, and
  with two-step on it asks for the code first. On an invite, tick *Also sign
  in with Google next time* before *Join*. **Settings → Services → Google**:
  the redirect address (*Copy*), *Team can sign in with Google* (off hides
  the button; passwords still work), *Only Google accounts at* a domain
  (your own link must be at it first), and under *More*, *Disconnect every
  Google account*. **Settings → Members** marks who signs in with Google and
  offers *Unlink Google*. `e2e-google-signin.mjs` runs all of this against
  a stand-in Google (it starts its own servers on PORT to PORT+4, PORT default 5300). It also
  builds a stand-in feature screen with the shared *Connect Google* piece
  on it (`server/test/google-connect-host.jsx`, served at
  `/admin/e2e-google-connect` by the suite's server only) and drives
  Connect, *Connected as … · Disconnect*, *Reconnect* and the paused line,
  the way Gmail, Drive and Calendar will use it.
- **Gmail** — on a person's page (desk), *Email* opens *Email Jane
  Example* once you've connected Gmail on Your profile; before that it
  opens your mail app and presets *Reached by: Email*. Someone tagged
  do-not-email (or Do-Not-Contact, any case) gets a chip and no Email.
  `e2e-gmail.mjs` drives all of it against the stand-in Google (ports
  5240–5243): Services → Gmail, Connect Gmail, *Send me a test*, a send
  in History, *Not sure it went* and *Send again*, *Connect again* with
  the draft kept, the paused and blocked words, Disconnect, staff denied
  Outreach and a volunteer seeing no Gmail, and the round trip under
  `BASE_PATH`. `server/test/gmail.test.js`
  runs every send against the stand-in Google's Gmail route
  (`GMAIL_API_BASE`): the message as written (From, To, an encoded subject,
  no unsubscribe line, no pixel), a replay sending nothing, one bare
  address, the reach rule, each answer Gmail gives (no answer, a stale
  token, the token endpoint silent, limits, the API off, a wrong client),
  the settle job, the cap across campaigns, roles and areas, disconnecting,
  *Reached by: Email* logged by hand, and `email_why` for the desk only.
  `reach.test.js`, `timeline.test.js`, `connections.test.js` and
  `privacy.test.js` hold the rest.
- **Google Drive and Sheets** — `server/test/drive.test.js`
  runs the switches, who may use Drive, the Picker's narrowed token and
  *Send to Google Sheets* against the stand-in Google: three parts as three
  jobs, one Sheet, exact RAW ranges, Google not answering, asking to wait,
  a full Drive, someone leaving mid-export. `server/test/drive-batch8.test.js`
  holds where batch 8 meets it: a quick report as a fourth source (A–Z
  pages with the raw number and the Do not contact column, its id set read
  once a job; Largest first, the walking list and a Donations-denied staffer
  refused), a People filter of moved people, people and lists paged A–Z,
  letters and the media lists never a table Sheets can send, and the
  source check widened on an older database. `server/test/export-rows.test.js`
  pins a list's, a report's and the people table's CSV byte for byte.
  `server/test/drive-files.test.js` reads a picked Sheet's tabs and a tab
  as CSV (whole-row pages, a blank gap, a quoted title), a stalled or
  silent download ended by its limits, a Doc attached as PDF, a too-big
  file offered as a link, "anyone with the link" opened and closed.
  `e2e-drive.mjs` (PORT 5320; the stand-in Google, with a stand-in Picker
  loader at `/picker.js`, on PORT+1) drives the screens as a manager, a
  staffer and a volunteer at 1440x900 and 390x844: the Services panel,
  import from a two-tab Sheet and an .xlsx, the compose's Drive files and
  a link instead, Send to Google Sheets with its progress and Open, too big,
  a failed export tried again, a staffer choosing the campaign folder, Sent
  to Google Drive with Make private again, and no signal.
- **Command bar** — on the desk press **Ctrl+K** (⌘K on a Mac), or *Search*
  under the name: *don* + Enter opens Donations, *gift* opens Log a gift
  with its form, a name or a phone (*604 555 0142*) finds the person; ↑ ↓
  move, Esc closes. A staffer without Donations isn't offered it.
- **Rating scale** (your initials → *Rating scale*) — change the words on 1
  (e.g. *Definitely*; up to 30 letters, a long one wraps on the buttons),
  rename a candidate, **Add** one, move it with ↑ ↓,
  **Take off** one (*Take Locke off the list? Yes · No*). The preview shows
  the buttons as volunteers will see them; **Save**. Locke now sits under
  *Off the list* with how many people have that rating and *Put back*;
  people already rated Locke read *4 · Locke (off the list)* on People,
  profiles and the *Voting for…* filter, and still count on Today. Staff,
  treasurers and volunteers have no Rating scale (typing `/rating-scale`
  lands on Today). Type a new name over a candidate people were rated for:
  the row says *3 people rated McCallum will read Bains — someone new?*;
  **Add them instead** keeps McCallum and adds Bains. A row renamed to
  someone off the list, to a step's words (*Undecided*) or to a name already
  on the list says why under it, and Save refuses it. With 12 on the list
  *Put back* is off (*12 at most on the list — take one off first*). Filter
  People → *Opposed*, add a candidate, rate someone for them, reload: the
  same Opposed link (and the Call list carried from it) still finds them.
- **Pick lists and Private** (`server/test/fields-lists.test.js`): Faith,
  Dwelling type and Campus on a new campaign; loose choice words and their
  SQL twin; "Christian – *"; never put back; Private through every path
  (volunteers, the CSV, the backup and event log, tags, sends, CallHub,
  phone banks, passes, copies); the upgrade job; Turn into a list (stop,
  start again, a value another write holds — that one needs a Postgres with
  two connections: `DATABASE_URL=… PG_POOL_MAX=4`, or `npm run test:pg`,
  which runs this file on a throwaway one); the membership form's
  Campus; a move's Undo into "as written". `npm run test:pg -- --twice
  [files…]` runs each file a second time against the same database, so an
  upgrade job that touches an existing campaign shows up; many files set
  up the first campaign or a fixed email and fail a second run for that
  reason alone, so compare with the commit before. **Speed**:
  `DATABASE_URL=… PG_POOL_MAX=4 node scripts/bench-fieldlist.mjs` against a
  Postgres. On a local Postgres 16 (17 November 2026, 300,000 values):
  GET …/words 0.4 s; the whole conversion 0.5 min, the slowest chunk
  0.39 s; a profile save on another field mid-run 0.11 s; 300,000
  different words refused in 1.2 s; GET /fields's grouping about 4 % slower
  than before (the middle of five tries each; the machine was shared, so a
  single run swings by more than that).
- **Pick lists in the browser** (`SHOTS=… [PORT=5450] node
  e2e-picklists.mjs`; it starts its own in-memory server, with the
  conversion slowed on PORT+1 so Stop can be pressed): Faith's buttons and
  the Christian row, Dwelling type's select, Campus, the kept copy's "Needs
  signal", the People filter's "Christian (any)", Profile fields' Private
  and Show as, Turn into a list end to end (the bar, Stop and its confirm,
  again after a Stop, a reload of the words keeping what's typed), the
  import waiting while a field converts, the import's word mapping (and no
  room for "as written"), the private download tick, a list picked by
  Faith (a phone bank and a pass refused in place), the membership form's
  Campus — at 1440 and 390. The tick turning People's Google Sheets off is
  in `e2e-drive.mjs`, where Sheets is set up.
- **People → More → Profile fields** → **Add a field**: a name, a type (Text ·
  Yes/No · Pick one · Number · Date), its choices, and *Volunteers can see
  this* (off by default). Tap a field to rename it, add a choice or *Move
  up*; once something is filled in its type can only become Text — a Text
  field's stays Text (the screen says so). A new choice can always be fixed
  or removed with ✕. **Take off** keeps everything filled in (still in *Export all
  data*); *Taken off → Bring back* restores it. The sample adds *Language at
  home*, *Strata council member* and *Union local*.
- **Live GOTV (server)** — `server/test/gotv-clock.test.js` (each voting
  place's close from the voter guide, the override, a release, a mark's own
  day and the work window, on the moved clock), `gotv-scrutineer.test.js`
  (the hold on every route, live sending after the CEO's yes, the
  manager's own actions, posts, the look-up and its limits, same-bytes
  answers, undo, practice, turf scope, the sign-in code) and
  `gotv-live.test.js` (the SSE feed read raw: scope, practice, merges,
  `mode` and `guide` events, three streams a person, no pool connection
  held; `BASE_GOTV_PING_MS` shortens the heartbeat). Its last test needs
  a real Postgres: `GOTV_REAL_PG=1 DATABASE_URL=postgres://… node --test
  server/test/gotv-live.test.js` (a held campaign lock makes a mark answer
  503 *Busy — will try again* after `BASE_GOTV_LOCK_MS`, 5 s by
  default). The load test, `DATABASE_URL=postgres://… PORT=5507 node
  scripts/load-gotv.mjs` (`LOAD_PEOPLE`, `LOAD_MINUTES`), seeds 300,000
  people and prints its numbers against the pass lines. Measured on a
  4-core builder box with Postgres 16, the server and the load generator
  on the same machine (PG_POOL_MAX 10, 300,000 people, 5 minutes, 600
  streams, 14,582 marks): mark to stream p95 991 ms, max 1.7 s, no change
  lost of 1.49 million expected deliveries; event-loop delay p99 18 ms;
  the guide correction reached all 600 streams within 5 s. Not met there:
  vote.mark p95 790 ms, /voted/changes 1.9 s, walk list 1.9 s, /brief
  4.3 s, summary 392 ms, guide refetch 566 ms, server RSS growth 1 GB,
  and the pool had a waiter for up to 40 s at a time. The campaign's one
  write lock is the limit: about 68 writes a second (marks and knocks)
  each wait 25 ms on average for it, holding a pool connection while they
  wait, so reads queue behind them. A second run with PG_POOL_MAX 30 was
  worse (more waiters on the same lock, and the box was shared with
  another full test suite). Measure on the real Render plan before a
  voting day; see GOTV.md's owner items 8 and 9.
- **Live GOTV (screens)** — `server/test/gotv-screens.test.js` (the desk's
  Settings and Ready list, closing times as the campaign's wall time, every
  voting place listed, *Practice run done*, the stream only for someone
  with a list, the code session's `scope`), and `e2e-gotv-live.mjs`
  (`flock -o …/browser.lock node e2e-gotv-live.mjs`; its own server on
  5500 with a file database, restarted with the clock moved): practice for
  a ticked canvasser only, the scrutineer's one-primary Today, a sign-in
  code (two GETs leave it usable; its session gets 403 on people), names
  held until a release then matched, the CEO's yes and live sending, a
  name saved offline and matched with its written time, a look-up delayed
  10 s turned into a note at 4 s, Undo of a name written hours ago, To
  check resolved with Find, turf B never seeing turf A, the stream cut and
  polling catching up, Calls skipping a person marked elsewhere (the open
  card says *Voted — skip*), two tabs (the one holding the stream goes
  hidden and the other takes it over), 300 names at 180 ms a key (about 20
  minutes; `GOTV_NAMES=40` for a quicker run) with no 429 and one look-up a
  name, the guide's *Closed today* reaching an open phone, a runner's
  look-up refused at a closed place running again at an open one, the held
  line under a person's Voted, a 19:58 name matched after midnight and
  back to match after Undo, an off-duty runner's 201 names all matchable
  with no place picker until one is matched, staff read-only, and Off.
  A browser's own zone data may predate B.C.'s permanent UTC-7, so closing
  times on screen come from the server as wall times.
- **GOTV** (Today → Go to → *Get out the vote*) — set *Election day* to
  today (or add today as an advance-voting day) under *Settings* and **Save
  days**: it reads *On by itself today*; or switch *On*. Every volunteer's walk list, door card
  and Calls card now has a 48px *Voted ✓*; mark one person yourself from a
  door card. Today opens with the GOTV card (*1 of N supporters have voted ·
  … to go*, *Call who hasn't voted*, *Map: who hasn't voted*); write a GOTV
  script under Scripts → *Get out the vote* and the Script line on a door
  reads *GOTV script*; *Ask the office* offers *Needs a ride to vote*. The
  row on Today reads *GOTV · 1 of N supporters voted* and
  the screen behind it counts by band and by turf (*Walk list* opens the
  turf). Then **People → Import** a file with a *Voted* column (1/0, yes/no
  or a date): it maps to *Voted (1/0 or a date)* and marks the people in it;
  a 0 never un-marks anyone, and the import's line says *adds voted*. Switch
  it off (and *Turn on by itself* off, on a voting day) and the buttons go;
  the marks stay.
- **Shifts → New shift → More → More options → More details → Turfs** (the
  long form) — tap one or more turfs
  (*Anyone who counts themselves in gets these walk lists*), then *Create
  shift*. The shift reads *Walk list: Newton block* (or *Walk lists: …*)
  with *Change turfs*; the list row reads *Saturday canvass · Newton block*
  and the week board shows a small turf chip. Add someone who has no app
  sign-in: their row says *No app sign-in — add them to the turf on the
  map*. A turf the desk gave someone by hand on the Map stays when they
  leave the shift.

- **Addresses that find their place** — Map → **+ Door**: the form opens at
  once; type *13450 104* and pick the door it offers: the address fills in,
  *✓ Pinned on the map*, and the map goes there (tap the map to move the
  pin). Type a full address without picking and **Add door**: it's found
  when it's saved; one nobody knows says so (tap the map instead). With no
  signal, tap the map for the pin. **People → Add person** and **Add a sign**
  take the same box. On a profile, **Edit** (top right) opens the details on
  the name; change one thing and **Save** — only that changes; a new address
  picked moves the pin with it, one typed is found after the save.

- **Email that hears back** (needs `RESEND_WEBHOOK_SECRET` and the webhook
  at Resend) — send a newsletter to a few addresses of your own and one
  that doesn't exist: in a minute or two **Outreach → Email → More → Past
  sends** says *Delivered 3 of 4 · 1 bounced*, **Subscribers** marks that
  address *can't be emailed*, and the next send counts one fewer. Mark one
  as spam from a mailbox whose provider reports it (Resend says Gmail
  doesn't): that address is unsubscribed too. `node e2e-mail.mjs` (PORT,
  SHOTS) runs the *Sending domain* panel, Check and a send's delivery line
  in a browser against a stand-in sender.
- **Mailchimp** (optional — `MAILCHIMP_API_KEY`; INTEGRATIONS.md) —
  Settings → Services: **Check** names the audience and says Mailchimp isn't
  sending unsubscribes here yet; **Connect**, copy the signing secret it
  shows once into `MAILCHIMP_WEBHOOK_SECRET`, and **Check** passes. The row
  then asks before the first pull — *Audience ‘…’ · N people here
  unsubscribed there* — check the audience is the campaign's, and tap
  **Turn their email off here** (*Not now* turns nobody off). On a
  list of your own team's addresses: **Send to Mailchimp** says how many go
  (only the newsletter's subscribers unless you tick *Everyone…*), then
  *In Mailchimp · 3 addresses · tag “base.win: …”* — look for the tag in
  Mailchimp. Unsubscribe one address there: in a moment it is off the
  newsletter here, and **Sync again** takes it out of the tag. Unsubscribe
  another here: Mailchimp has it unsubscribed. It has not been run against
  a real Mailchimp account yet — this is that test. `node e2e-mailchimp.mjs`
  (PORT, SHOTS) runs all of it in a browser against a stand-in Mailchimp.
- **Unsubscribes with the campaign's website** — on a client's base.win with
  the two settings set: Settings → Services → *The website — unsubscribes*
  → **Check** says *The website answers and takes this key*. Unsubscribe a
  test address here: in a minute it is off on the website. Unsubscribe
  another on the website: it is off the newsletter here, and the desk's Add
  answers *only they can rejoin*. Turn the website off for a moment and
  unsubscribe here: the row says *1 waiting* and why; **Send again**
  delivers it. It has not been run against the real website yet — this is
  that test. `node --test server/test/website-consent.test.js` covers both
  ways against a stand-in website; `node e2e-consent.mjs` (PORT, SHOTS)
  walks the row in a browser on a laptop and a phone.
- **Settings → Services** (managers) — every outside service: what it's
  for, *Set up* / *Not set up* (naming the settings missing) / *Using the
  free default*. **Check** on each makes one real call: Email says whether
  the sender took the key, the domain is verified, it has a DMARC record
  and bounces come back (its *Sending domain* panel lists the DNS records,
  each *In* or *Not found yet*, with **Add domain** and **Check again**);
  Texting whether
  the number is on the Twilio account and its replies come here; Address
  lookup, the map background, the public address and the database answer
  too. *Coming in* lists the address to give Twilio; *Going out* names the
  way out to any other tool (a ladder's *Send to a web address* step) and
  opens Ladders. Staff can't open it.
- **Phone dialer (CallHub)** (optional — `CALLHUB_API_KEY`; INTEGRATIONS.md)
  — Settings → Services: **Check** says the key works but CallHub isn't
  sending results here yet; **Connect**, then **Check** passes. On a list
  of your own team's numbers (tag one *do-not-call* first): **Send to
  CallHub** says how many numbers go and how many are left out, then
  *Sending · 3 of 9*, then *Sent*. In CallHub, call from the phonebook it
  made and save a result: the call is on that person's history, and the
  list says *1 result back*; *What each result counts as* opens the table.
  Turn a row to *Do not call*: it asks first, naming the result; **Yes**
  tags those people, and putting the row back (it asks too) takes the tag
  off again — and, a few seconds later, the numbers off CallHub's `base.win`
  do-not-call list (on a list sent meanwhile, too: *1 list sent since
  follows too*).
  It has not been run against a real CallHub account yet — this is that
  test. `node e2e-callhub.mjs` (PORT, SHOTS) runs all of it in a browser
  against a stand-in CallHub.
- **Website keys** (Settings → Services) — **Make a key**: it's shown once
  to copy. Send a person in with it as the website would (INTEGRATIONS.md
  has a `curl` line): a new person appears, tagged with the source; with
  `"newsletter": true` they're on the list; with `"volunteer": true` a
  *Wants to volunteer* request waits under Today → *Needs you*. Send the
  same again with the same `Idempotency-Key`: still one person. The key's row
  says when it was last used; **Revoke** and the next send is refused (401).

- **The field's cuts** — People → Filter → **More filters**: *Last knocked*
  (Never · not in 7, 14 or 30 days), *Last outcome* (No answer, Left lit,
  Refused…), a *Turf*, *Postal code starts with*. Each narrows the list and
  shows as a chip you can take off; **Save as a list** carries them, and the
  saved list (and a blast or Calls from it) keeps them. Once the website
  has people, *Did on the website* is there too (*Signed a petition*, one
  petition by name, *Offered to volunteer*, *Anything*…) — a volunteer's
  Calls never offers the money forms. Below them, the desk's own: *Gave*
  (this year · before, not this year · never · at least $X in one year),
  *Membership*, *Shifts* (came to or missed one), *Survey answer*, *Lists*
  (on another list or not) and *Added since*. The count is the real
  number, however many; **Save these people as they are now**, beside
  *Save as a list*, keeps exactly who matches this moment.

- **Scripts** — Today → More → **Scripts**: write what to say at the door
  and on the phone; **+ First name**, **+ Your name**, **+ Campaign** fill in
  for whoever's in front of the canvasser, and the preview reads it for a
  made-up voter. **Save**; empty takes it away. A volunteer sees **Script**
  above the rating buttons on the walk list, the door card and Calls (with
  no signal too).

- **Phone banks: call backs** — Phone banks → **New phone bank**: *No
  answer: call again* (after 1–24 hours, or Never) *up to* 2–5 calls. A
  caller's **No answer** says *back on your list 6:30 p.m.*, the number leaves
  their list until then, and the bank line counts it (*1 to call back*).
  **Call back…** → *In an hour · This evening · Tomorrow morning* does the
  same at that time. The bank's page shows *call back Thu 6:00 p.m. · 1 try*.

- **The website** — open **/site/** (the campaign's own domain once
  `SITE_HOSTS` points there): the first look makes the site from the
  brand's seed (Imagine Surrey's pages as imaginesurrey.ca has them).
  Sign the SkyTrain petition or the newsletter there: the person is in
  People with *Website: petition* and *Signed: …*, matched to whoever is
  already on file by email (or name and phone, or name and postal code),
  and a ticked box puts them on the newsletter list with the words they
  saw. A shift's **Edit** → **Show on the website** lists it on the site's
  events and volunteer openings, where anyone can sign up (room is checked
  when the shift has a limit; a shift with a kind is listed once — an Event
  with the events, any other kind with the openings). Their
  `/preferences` link turns email and texts off or on in base.win itself.
  Server tests: `server/test/site-*.test.js`; in a browser:
  `e2e-site-server.mjs`.
  **On its own domain** (`BASE_SITE_DOMAIN`, SITE.md):
  `server/test/site-domain.test.js` (also through Postgres:
  `npm run test:pg -- server/test/site-domain.test.js`) — the site at `/`
  naming the domain (canonical, `og:url`, `og:image`, sitemap, robots),
  `www.` sent on to it, nothing of the desk there, `/site` sent on with the
  preview and forms left where they are (a link in another alphabet goes
  on still encoded), a domain where the app answers never taken, the
  present website's old addresses and its own links, the links base.win
  hands out and the unsubscribe sync saying its settings come off. In a
  browser, the server started with `BASE_SITE_DOMAIN=campaign.example`
  (no `SITE_HOSTS`) and the suite run with `DOMAIN=campaign.example`: the
  browser reaches the domain at this machine, so every request carries it as
  the Host (`e2e-site-server.mjs`, its head says how). `e2e-site-render.mjs`
  ends with the page drawn for that Host.

- **Letters and Media's lists** — `server/test/letters.test.js`: a letter
  from New to Published, the desk's suggestion beside the writer's text,
  Keep mine, agreement only on the newest writer draft, sends always
  recorded and flagged while an exclusive paper has it (same newsroom
  not), Not published back to Ready, who may read and act (another
  writer's letter is 404, a volunteer granted Media 403 on the queue, staff
  denied Media still write), no words in the log, no sign-off in the
  export, the 30-day purge and Today's counts.
  `server/test/letters-checks.test.js`: the campaign's share of an agreed
  letter (a rewrite taken in full ≥ 0.9, Keep mine 0, never on the log),
  repeats of the talking points or a release of the last 60 days shown to
  the writer, other writers' shared runs to the desk only (same newsroom
  first), and the reply email (once an hour, with the link and none of the
  letter; not when turned off or bounced). `server/test/letters-shared.test.js`:
  shared/letters.js — counting (Punjabi, Chinese), the change-by-change
  round trip, the share, the 8-word / 20-character runs and the mailto: link.
  `server/test/media-lists.test.js`: outlets (rename carries contacts,
  name taken 409, checked), the three lists, Copy emails, a release to one
  list, the merge's union and the migration run twice.
  In a browser: `node e2e-letters.mjs` (PORT 5480, SHOTS; the stand-in
  sender on PORT+1) — an outlet and a contact on two lists, Copy emails and
  a release's *Only:*; a volunteer's letter written with its route blocked
  (kept through a reload, sent once back, the paper removed meanwhile →
  *Pick a paper again*), a refused letter's *Copy text* and *Back to
  draft*, a suggestion taken change by change, *Keep mine*, *This is my
  final text* with the campaign's share, *Send it* (the mail link and the
  clipboard, a paper greyed while another still has it, a form paper), the
  talking points and another writer's shared words, sign-out with an
  unsent letter, and a volunteer granted Media (no queue, no Copy emails).
- **Media and From addresses** — Settings → Services → Email → *From
  addresses*: add an address at MAIL_FROM's domain (another domain is
  refused) and make it the press default; a release then goes from it.
  Tag two people `media` and one `influencer` (or add them through
  `media.contact.add`): a release to Media reaches the two, to Both all
  three, never anyone tagged do-not-email or do-not-contact. Its footer
  says "Don’t want press releases? Unsubscribe"; that link takes the
  reporter off the media list only (no do-not-email, still on the
  newsletter) and their History says *Left the media list*. A volunteer
  granted Media sends releases but sees no email or phone. Server tests:
  `server/test/media.test.js` (contacts, sends to each kind, Media without
  Outreach, the press opt-out, the A/B winner and its wait, a merge) and
  `server/test/senders.test.js` (the From list, who picks, Try again and the
  winner keep the From, invites and ladders stay on MAIL_FROM). In a
  browser: `node e2e-media.mjs` (PORT, SHOTS; the stand-in sender on
  PORT+1) — contacts, Write a release, a release's page with an open, Try
  again and Copy links, a volunteer granted Media, and an A/B release in
  its wait ("Waits for the winner", no Try again), and the desk contacts
  table from 1000 to 1440 px wide with long names, outlets and phones (no
  sideways scroll, no word running into the next column); `e2e-mail.mjs` runs
  *From addresses* and Outreach → Email's From line.

Email templates: `server/test/templates.test.js` — save, update, copy,
remove and restore (the stale-edit check on a real round trip, the name
clash, the 200 limit), a template's use fixed and checked on the stored
row, every role × Email/Media read and write, hiding a ready-made one, the
log never holding a body, the ready-made templates' own checks (no facts,
each refused until filled), [first name] and [campaign] filled per
subscriber, person, A/B winner and test (a name typed as a link or in bold
stays words), what stops a send and what only asks, the footer lines
escaped in both parts (and as before with none set), Use again.
`e2e-templates.mjs` (ports 5400–5402, `PORT`/`SHOTS` optional) drives it on
screen as a manager, staff and a volunteer granted Media, at 1440 and 390:
Start from, the one line under the Message, Link on a `[link: …]`
placeholder and "Link to…", + First name, the confirm's "Still has [sic]",
the mail as sent ("Hi Sam", "Hi friend", "Hi John", a name typed as a link
only words), "No mailing address yet" and the Preview footer, Save as
template and Update twice, the Templates page (a stale save in a second tab,
copy, Remove → Undo, Hide → Show), Use again, the command bar, Media's
release templates, a pick reading a template's current words, and no signal
(an unread pick says "Needs signal" at once and never lands later over
what was typed; Use again with no signal loads the past email when signal
comes back, or asks if words were typed meanwhile).

- **Candidates** (Settings → Candidates) — a manager adds and invites
  candidates; each joins as a volunteer with a seat; their phone opens on
  Your day (Met someone, their booked shift, their week, Your race); the
  admin, `/api/candidates`, Path to win and the desk's ties stay closed to
  them, with People granted to the Candidates column too. Call time: New
  phone bank → *Who calls* → a candidate (only the desk with Donations);
  their Today leads with *Start call time →*; on `/call-time` a pledge over
  the room is refused in words, a pledge, *No answer* and an answer made
  offline all land, and an offline answer refused as already called drops
  off the *All done* count; the treasurer sees *Pledges from call time*
  under Needs you and *Gift in ✓* once the gift is logged; another
  candidate gets 404; a removed candidate's call time stays closed, with no
  *Reopen*.
  Server tests: `server/test/candidates.test.js` (also `banks.test.js`,
  `admin.test.js` and `twostep-grants.test.js`); in a browser:
  `e2e-candidates.mjs` (PORT, SHOTS; ports 5170–5179 in its header).

- **The campaign's brand** (Settings → Brand) — a manager's
  saved brand is what every page wears: the app's page signed in or out,
  the installed app's name and icons, the unsubscribe, receipt and lesson
  pages, a newsletter's links and the logo over it, and a new website
  until it has its own look. Server tests: `server/test/brand-save.test.js`
  (saving, the pictures and their limits, who may),
  `server/test/brand.test.js` (the page, the manifest, the public pages,
  emails), `server/test/brand-look.test.js` (any colour reads) and
  `server/test/site-follow.test.js` (the website and the brand),
  `server/test/brand-notes.test.js` (what the screen warns about: how much
  of a logo can be seen on a ground). In a browser: `e2e-brand.mjs` (the
  screen itself — SVG logos kept as PNGs, the warning, the sample, Save,
  the signed-out sign-in page, icons and manifest, and back; unsaved
  changes found again after leaving by a link, and not offered to the next
  manager to sign in on the same tab; an SVG that can't be made a
  picture refused in plain words; Imagine
  Surrey's keeps its wordmark and its website's own look) and `e2e-look.mjs`
  (five saved brands × three sidebars read on real screens for contrast,
  one primary and no sideways scroll). `e2e-site-admin.mjs` ends with the
  website following the brand, going back to the look it had, and starting
  its own look from the brand's.

- **Website (the admin)** — **Website** in the desk's menu (managers, or
  whoever a manager grants the Website area). **Overview**: live or not,
  where it is (**View site**), this week's sign-ups. **Pages → New page →
  An issue**, a name, **Make the page**: the builder opens on the page with
  the preview beside it and the headline's sample words selected; type —
  the preview changes before *Saved*. Tap a paragraph or a point in the
  preview: its box opens with the cursor in it. **Publish** with a sample
  box left: it's refused and that box opens. **+ Add a section** (a gallery
  with a search box): Events shows in the preview at once; **Undo** /
  **Redo** (or Ctrl+Z / Shift+Ctrl+Z) take it away and back. Make a petition
  in another tab, add a *Petition or pledge* and pick it: "Updating
  preview…", then it shows. Drag a section by its handle (or tap the handle,
  then *Move here*; or ⋯ → *Move up*), ⋯ → *Hide from the page*, ⋯ →
  *Delete* then **Undo**. **Preview** opens the draft in a new tab. On a
  phone, **Preview** is full screen and a tap opens that section in a sheet.
  From **Website**, *Edit the home page* → tap the headline → type →
  **Publish** (4 taps). The page is at `/site/<its address>`. **Pictures**:
  add a *Picture* section and upload a photo — three sizes are stored; tap
  the picture to choose the spot to keep in view (the preview follows);
  **Publish** is refused until it's described (or ticked *Decorative*). A
  page whose older picture has no words still publishes, and the toast asks
  for it. **News** → *New post*: the short summary fills itself from the
  words, the post as it will look sits beside (on a phone, *See it*). **Theme**: make the brand colour light (white text
  on it gets too hard to read) — *Save the look* is blocked until **Fix it**.
  **Petitions and pledges**: signatures against the goal, *See who signed*.
  A volunteer opening `/admin/website` is told it isn't theirs. Tests:
  `server/test/site-builder.test.js`, `server/test/site-website.test.js`,
  `server/test/site-editor.test.js` (starters, sample words, the preview's
  browser path drawing every kind exactly as the server does),
  `server/test/site-pictures.test.js` (sizes, focus, descriptions, srcset);
  in a browser: `e2e-site-admin.mjs`.

- **The app in another language** (Settings → Languages; Your profile):
  base.win ships drafted words (`shared/i18n/locales/<code>/`, written with
  `node scripts/i18n-draft.mjs <code> <draft.json>`); a manager reads
  Français beside the English, ticks that they were read, **Approve these
  words**, **Switch on for members**; then Your profile → Language →
  Français, and Passkeys reads "Clés d’accès". A word whose English or
  translation changes later is English again until approved again. Only
  the screens already behind `t()` change. Tests:
  `server/test/langreview.test.js`; in a browser, `e2e-app-language.mjs`.

- **Languages** (Website → Languages): with no key it says to add one;
  with it, Settings → Services → **Check translation**; **Turn on** ਪੰਜਾਬੀ
  (its estimate) and 中文, fill Authorized by, approve the words the law
  needs in each, **Translate now** — all three *On*. A volunteer given only
  "Website translations" (Admin → Permissions) sees only Languages and
  **Suggest**s; the page changes once a manager presses **Looks right**.
  **Add a language** lists every other language (find one by its name,
  in English or its own script); turn on العربية and its pages read right
  to left. Tests: `server/test/site-lang-all.test.js` (any language, right
  to left, older pages at a prefix),
  `server/test/site-words.test.js` (and `site-lang.test.js`; its
  clock limits for a /pa page, cold under 150 ms and warm under 10 ms, are
  asked only on a quiet machine with `TIMING=1`); in a
  browser, `e2e-site-translate.mjs` (it runs its own server on PORT, the
  stand-in Google on PORT+1 and Stripe on PORT+2; it needs a CJK font —
  `apt-get install -y fonts-noto-cjk` — and stops saying so without one).

- **Google fonts** (Website → Theme → **Change fonts**, a manager): pick the
  Fraunces / Inter pairing and **Save the look** — the site's headings are
  Fraunces; under **Any Google font** search a family, **Get … and use it**,
  save — the site loads it from its own address. Body text lists only fonts
  checked for reading. Tests: `server/test/site-fonts.test.js` (with
  `server/test/fake-google-fonts.js`; the font file under `/pa` and `/zh` in
  `site-lang.test.js`); in a browser, `e2e-site-fonts.mjs` (its own server on
  PORT, 5490; the stand-in Google Fonts on PORT+1 and Translation on PORT+2;
  every pairing's real first visit on a phone ≤ 150 KB; no request leaves the
  machine).

- **Other websites** (Website → Other websites, a manager): **New website**
  "Doug Didn’t Example" at a domain; its overview is a draft with the
  checklist — Go live says what's missing; publish its home from the
  checklist's link and fill Settings → Organization → Authorized by; Go
  live. On its domain: its name, "Authorized by …", "A website by …" and
  the privacy line under the form; sign there with `?utm_source=flyer` and
  the overview counts 1 from "flyer"; People with `web=site:` finds them.
  Take it offline ("Coming soon"), delete it ("This website has closed",
  410, even at /login). Staff with Website see no Go live and no ⋯. On a
  phone, scroll a draft's overview to the end and open ⋯: Delete is clear
  of the tabs, and so is "Delete this website?". Tests:
  `server/test/site-microsites.test.js`; in a browser, with Chromium
  sending dougdidnt.test here: `e2e-microsites.mjs`.

### Volunteer (on a phone)
- Open the invite link → set a password → lands on the **Map**. Tabs:
  **Today · Map · Calls · Shifts**.
- **Today → Start canvassing** opens your walk list (doors in walking order:
  odd side up, even side back). Tap a door → **1 · 2 · 3 · 4** (each says what
  it means). **4** asks *Voting for?* — McCallum · Locke · Annis · van Vliet ·
  Randhawa · Not sure (or the list your manager set; *Not sure* is always
  last). A toast confirms; *Change* fixes a mis-tap.
- **Try again** (while a manager has a pass open) — Today says which pass
  is on (*Newton block · Persuasion · October · 38 doors left*). *No answer*
  keeps the door on the list with an amber *Try again · 1 of 2* chip and the
  count holds (*38 doors left · 1 to try again*); *Next door* goes to doors
  not knocked yet first, then the ones to try again. **Show → Try again**
  lists only those. A second *No answer* (or a talk, *Refused*, *Moved*, *No
  access*) finishes the door. With no signal the same chips show from the
  phone's copy, and an offline *No answer* reads *Try again*, never done.
- **Mainstreeting** (Today → *Mainstreeting*) — say where you are (*Newton
  bus loop*), *Start*; fill in someone you met (first and last name, phone,
  a rating, *Wants to volunteer*), *Save · next person*: the form clears,
  the place stays, *Met here today* counts them. Turn wifi off and save
  another: *Not sent yet*, and it goes once the signal is back. On their
  profile the history reads *Mainstreeting*.
- **ImagineU** (the fifth tab) — the campaign's courses; open a module,
  read, watch and listen to its materials, *Mark this module done*; each
  course shows how many of its modules you've done. A manager can see what
  you've done.
- **Calls → Your call lists** — the phone banks with numbers handed to you;
  one opens on the Calls card with its script; each call you log crosses a
  number off, and *All done* says so.
- **Fix details** — on a door card (under *More*) or a Calls card, tap *Fix
  details*: correct the name, add a phone, add an email, *Save*. It saves
  with no signal too and sends later. An email already on file shows as *On
  file* — only the office can change it.
- **Map → Show → Share my location while I'm out** — off until you turn it
  on; the phone asks for location once. While it's on, your manager's
  dashboard shows where you are, about once a minute (a green ring, *out
  now*); turn it off when you're done and you're off the map at once. It
  stays on across screens until you turn it off or sign out.
- **My people** (a quiet row on Today, *My people · 6*, and on Calls) — the
  people you know. **Add someone**: a name, a phone or an email, how you know
  them, and an optional note under *More details* (it shows on the row:
  *Neighbour · Book club*). Someone already on the list with that name and
  phone is linked, not added twice, and so is someone you added before with
  that name and email. Anyone else is new and *Brought in by* you. An email
  never links you to someone, so you can't tell whose email it is; if
  someone already has that email (or name), the desk sees *May be the same
  person as …* on both profiles. With no signal an add or a rating is saved
  on the phone (the row says *Offline*; the line turns to *✓ Added …* once
  sent); *Remove* needs signal. Tap a person → *Phone · Text · In
  person* (Phone and Text are the Calls card; In person is a talk away from
  their door) → one tap on 1–4 logs it (*✓ In person · Rated 1 · Strong
  yes*). The sample volunteer *Priya Nair* (invite `priya.nair@example.org`)
  already knows six people, and still does after *Clear sample data* →
  *Load sample data* (her own record is used again, never doubled).
- A long candidate name, or one off the list, never pushes the address or
  names aside: on the walk list and the door card's tabs the chip ends in …
  (its full words on long-press), and two people at a door who don't fit
  side by side go on two lines.
- **More** on a door: note, Call / Text (the phone's own dialer; with Twilio
  connected, the person's card on Calls), request a lawn / large sign or
  billboard (with Undo), add a person at the door.
- **Left lit** (a lit drop) — on the walk list the row under the rating
  buttons reads *No answer · Left lit · Refused · Moved · No access*. Hang
  the piece and tap *Left lit*: the door closes for everyone there, the toast
  says *Left lit*, no rating is asked and the next door opens; the door's
  *More* reads *Left lit ·* and the time. With no signal the toast says *Left
  lit · Saved offline* and it sends once when the signal is back. On the
  map's door card *Left lit* is there at the door, gone after *Call* or
  *How you reached them → Phone call*. Today's *More* then says *You 1 ·
  Team 1 door lit this week*; the profile's History says *Left lit*, never
  *Talked*.
- **Ask the office** (under *More* on a walk-list door and on the map's door
  card) — pick *Call them back · Wants to volunteer · Has a question ·
  Something else*, type what they said, *Send*: *Sent to the office*, and the
  button reads *Asked the office · 2:10 pm*. With no signal it says *Ask the
  office · Saved offline*, the strip's sheet lists *Ask the office · Wants to
  volunteer · Jasmine Wong · 2:10 pm*, and it sends once when the signal is back.
- **Calls** — one person at a time: Call or Text, then rate; *No answer*,
  *Left message* (on a call: a voicemail left — in a phone bank the number
  is done, not called back), *Refused*, *Skip*.
- **Texts** (Twilio connected) — Calls → Text: the message is filled in; edit
  it, *Send*, then *Next →*. Whoever you texted leaves the list until they
  reply; then they come back first, with their reply on the card and a blank
  reply box. Someone another volunteer (or the desk) is texting says
  *Already texting with the campaign*. New replies show as *New replies · N*
  (a count on the Calls tab, a row on Today) → **Inbox**; answer from there.
  A reply like "No thanks, stop" is flagged with *Opt out this number*.
  With no signal Send stays off (*Texts send with signal*). A profile's Call
  and Text open the same card. **Call** rings your own phone first (enter it
  once): answer, press 1, and you're connected — they see the campaign's
  number. With no signal, Call is your phone's own dialler (*No signal —
  this calls from your own number*).
- **Shifts** — the list, a day a heading; each row says what, the hours and
  where. *Count me in* is on the row (a shift at the same time as one of
  yours asks *Count me in anyway?* first); open the shift for *Can't make
  it*. A place with a pin opens a map; a Mainstreet shift you are on has
  *Start mainstreeting*, which opens Mainstreeting at its place. Under
  *You're on this shift*: *The whole time · Change my hours* — *From 4:30*,
  *Until 6*, **Save my hours**: the line and your row read *4:30–6 pm*
  (with no signal, *Not sent yet* until it's back). A drop-in shift reads
  *Drop in · 4–8 pm*, and its page *Tell us when you'll come*.
  `PORT=5153 SHOTS=/tmp/shifthours node e2e-shifthours.mjs` walks this, the
  offline cases and the desk's side (the roster, *Hours → Save hours* on a
  person, the check-in board, the website's *Drop in*).
- **Voted ✓** (once your manager turns Election day on) — on an open door of
  your walk list, the map's door card or a Calls card, one tap says this
  person has voted: the toast reads *Voted · Harjit* with *Change* (a
  take-back), the panel *✓ Voted · 9:12 a.m.* and the door's row *✓ Voted*.
  With airplane mode on the tap says *Voted · Saved offline* and the row
  *Voted · Not sent*; back online it sends once (the strip's sheet lists it
  as *Voted · Harjit · 2:14 pm* until then). With Election day off there is
  no button.
- **Signs** (from Today when there are signs to put up) — *Put up ✓*.
- **Offline**: turn on airplane mode, rate three doors (they say *Saved
  offline*), *Count me in* on a shift (*Take back* undoes it before it
  sends), add someone to *My people*, turn it off — they send once, never
  twice, and the strip says *5 sent*. The strip's *saved on this phone* chip
  lists what's waiting. Reload with no signal: the campaign's own rating
  buttons still show, and Today, Calls, Shifts and any profile you opened
  read from the phone (never with money or anyone else's email).
- Confirm a volunteer **never sees money or the supporter list**: no Donations,
  People or Outreach; typing those addresses lands back on Today. (The
  server enforces this too: their browser never receives other people's
  emails or donor tags.)
- **Today → More → All time** — under the week's calls and texts, e.g. *All
  time: 3 doors · 2 talks · 2 supporters found*: every door you've knocked
  (a door knocked twice is one), the talks, and the people you rated a yes.
  It's there with no signal too.
- **Shifts → a shift with turfs** — it says *Walk list: Newton block — Count
  me in puts it on your phone*. Tap **Count me in**: Today's *Start
  canvassing* opens Newton block and *Your next shift* reads *… · Newton
  block*. With no signal it waits on the phone (*Not sent yet*) and the turf
  arrives once it sends. *Can't make it* takes that walk list back off
  Today; a turf the desk gave you by hand stays.

### Staff
- **People** — search; **Filter** by rating, tag (media, VIP…), or volunteer
  role (incl. *Building captain*); open a profile; add tags, roles,
  social handles. **More → Call list / Text list** opens Calls with the same
  filter; **More → Inbox** has every text conversation.
- **A profile → Details → Socials** — **+ Add**, paste
  `https://www.instagram.com/lin.example/?hl=en`: the line reads
  *@lin.example* and opens the profile. Paste `@lin`: *Which network is
  @lin on?* with a row of networks — tap **X**. Paste a post
  (`instagram.com/p/…`): *That’s a link to a post, not a profile*. Tap
  *Followers?*, type `12k`, **Save**: *12,000 followers*, and the head says
  *12k followers*. **More details** says when it was typed. × asks *Remove
  @lin? Yes · No*; removing the handle takes its count. **People → Filter**:
  *Has* · *Any social*; *Following* · *1,000+ followers* finds them, with a
  Followers column; each network is under *More filters* → *Social*.
- **Outreach → Sharing** — **New post to share**: a title, the words (the
  counter counts the *Authorized by* line and says *Under 280 fits X*), the
  page (Home, a published page or an open petition), a picture under *More
  details*; **Save post**. As a volunteer, Today shows *Share · 1 post*;
  **Share** shows *Your link* and the post: **Copy words** copies the words
  and the post's link (`/r/…?k=…`); **Share** opens the phone's share sheet.
  Open that link in a private window, go to the home page, back to the
  petition, sign: the desk's row reads *1 sign-up · 1 sharer*, Top sharers
  names the volunteer, and their *Share* reads *1 person brought in*. Close
  the petition: the row says *Page not live* and the post leaves *Share*.
  (`e2e-sharing.mjs`.)
- **A profile → History** — everything with them on one list, newest first:
  knocks and calls (*CallHub* beside a call a dialer logged), texts, emails
  (*Sent · Opened · Clicked a link*, and *Bounced* or *Marked as spam* once
  the email service reports them), website forms, gifts, memberships,
  shifts, answers, signs, voted, *Unsubscribed from email*, *Replied STOP*.
  The chips narrow it (*Doors & calls · Messages · Website · Money ·
  Shifts*); a gift on the books or an answer opens its section here, a
  shift or a text its own screen (a voided or refunded gift, or an answer
  with no signal, is plain words: nothing here to open); *Load more* brings
  the next 50. Staff denied Donations see no Money chip; a slow or failed
  read says *Loading…* or *Unavailable — Try again*, never an empty history.
- **Shifts → Week** — next week (**›**). **+** on Monday: tap *Burma
  Shave*; *Pick on the map*, tap a corner, *Use this place*; *Weekdays*;
  **Add 5 shifts** — five cards under *Early*, 6:30–8:30 am, named for the
  corner, nothing typed, and no number on them (*More → We need* sets a
  target by tap: then *0 of 4*). **+** on Saturday: *Canvass*, a turf,
  *2–5 pm* as well: a morning and an afternoon canvass, each with its turf
  chip (the turf is the place, said once). Tap a card: another day and
  **Save** moves it (or drag the card to another day — *Undo*); with
  someone on it the week says who has the old time, with **Tell them**
  (close the sheet that opens — ✕, Escape or Back — and you are still on
  the week). *Another time* opens on the usual hours (that chip goes off);
  *Starts* and *Ends* step a quarter hour either way — *6:45–8:15 am*, or
  an Event at 8 pm for *6 h*, *Ends − 15 min* four times: *1:00 am next
  day · 5 h*, its card *8 pm–1 am*. A shift the long form made at 11 pm
  opens its sheet on *11 pm* and its own length, both chosen; tap another
  length by mistake and its own can be tapped again. Tap a name in the strip of people: it stays in
  hand (*Tap each shift to put … on it*, then under the name what each tap
  did — no toast over the next card) while you tap card after card;
  **Done** puts it down. A long name on a card keeps its initial
  (*Kristo… E.*). Someone who filled in the website's volunteer form is there,
  marked *Asked*. *Every week for 4 weeks* makes a repeating slot:
  its card offers *This one · This and the following*. **More**: *Tell
  everyone on this week's shifts* shows the count first, then *Details* a
  person a row; *Remind people the evening before* is a switch (a
  manager's); *Copy to next week* asks *With the same people?*. Go a week
  further: an empty week offers **Copy last week**. On a phone it is one
  day at a time, the sheets come up from the bottom, and **People** opens
  the list as a sheet; **Back** closes a sheet, not the week. Lose the
  signal with a sheet open: the sheet keeps every choice and waits (*No
  signal — your choices stay*). A point nothing could name reads *Pinned
  place* — on its card, its own page (with *Name it*) and the website (*See
  the map*), never its coordinates; its Mainstreeting asks *Where are
  you?*. With more than 500 shifts ahead the List ends in **Show later
  shifts**.
  `PORT=4900 SHOTS=/tmp/schedule node e2e-schedule.mjs` runs all of it in a
  browser — a desk at 1440×900 and 1280×800, a laptop on Toronto time, a
  phone, and a volunteer's phone (its own server, a stand-in address
  service and texting provider) — checking that no key is pressed in the
  add sheet or while people are placed.
- **Shifts** — the long form (**New shift → More → More options**: what,
  when, where; role, end, instructions, link, turfs and *Limit sign-ups to*
  under *More details*),
  **Add volunteer** (type two letters: a drivers' shift lists *Has this role:
  Driver* first, then everyone A–Z, 8 at a time by **Show more**, with *+ Add
  new person* at the foot; `e2e-search.mjs`), then **Notify everyone** (email + text). Without email/text connected the
  button says *Save — nothing sends*; once connected, *Notify again* reaches
  them. Nothing on any screen claims to be sent unless it was.
  **Edit** under the title opens the shift filled in; move its time or
  place and it says *It moved — 1 person booked has the old time or place*
  with **Let them know** (the same Notify). Room for fewer people than are
  booked is refused. **Call off** asks once (and says who booked won't be
  told); the shift leaves every list, and the walk lists it put on phones
  come back off — never a turf given by hand.
- **Shifts → a shift → Crew** (the crew board) — make a shift that carries
  two turfs. *Add people* on the left lists your volunteers who aren't on it
  (someone on an overlapping shift says *Busy then: …*; someone who asked to
  volunteer at a door says so). Drag a name onto a turf: they're booked and
  that turf is the one walk list on their phone; drag them onto another
  turf, *No walk list* (a driver) or *Not placed yet* (every walk list, as
  before). No mouse? Tap a name, then *Add here* / *Move here* on a column
  (Enter and Escape work too). ⋯ on a card: *Team lead*, *Driver*, and on
  the day *Here* / *No-show* — someone *Here* keeps their spot, so a full
  shift stays full. *Split the rest evenly* places everyone not placed yet.
  Drag a card back to the left to take them off the shift — *Undo* puts
  them back as they were: where, their job, *Confirmed* or *Here*. Without
  Map & turfs, *Undo* is there only for someone not placed on a turf or on
  *No walk list*.
- **Shifts → Volunteers** — everyone who volunteers: *Asked to volunteer*
  (still waiting), *New*, *Active*, *Lapsed* (nothing for 30 days), by role
  or name. Open one: *Call*, *Text*, how many shifts they've done, and
  **Put on a shift** — the next weeks' shifts with their spots (*Busy then*
  when it clashes); a tap books them and their *Wants to volunteer* request
  is marked done.
- **Deleting a person** (off until you turn it on) — Settings → Members:
  tick *Managers may delete people*. Open someone's profile, scroll to the
  end: *Delete this person…*. The sheet says what goes, what is kept, what
  is not reached and "This cannot be undone", and asks for their name; the
  button stays off until it is typed. Afterwards the old link says "This
  person was deleted." and Data → *Verify the records* says how many
  entries had details removed. Try a donor: the sheet refuses and names
  their money records. People → *Tick people…* → tick a few → *Delete the
  people ticked…*: people with money records are left out, people the
  campaign has its own records about need their own tick, and it asks for
  the count and your password. A list has *Delete the people on this
  list…*; Data lists each import with what it created. An import made
  from a file starts its line with the file's name (import
  `samples/surrey-import-test.csv` and look); a paste, and an import from
  before names were kept, has the day and who only. Sign in as staff:
  no button anywhere. Tests: `server/test/delete-person.test.js`,
  `server/test/delete-person-edges.test.js` (a shared address, an earlier
  address, a block against a form and at CallHub, History of a row removed
  earlier), `server/test/delete-person-isolation.test.js` (nothing about a deleted
  person in any table, any GET route for any role, the export, the feed or
  search; and the guard for new columns),
  `server/test/import-source.test.js` (an import keeps its file's name, its
  tag, its mapped fields and whether a row carried a voter number, from the
  first part of the file; nobody else's part changes them; a check keeps
  nothing; nothing said about the file can stop the rows coming in;
  History's entries about a person name the import, a Voted mark from the
  file included; a merge moves who an import made to the kept record); in
  a browser: `e2e-delete-person.mjs`.
- **People → More → Duplicates** — add two people with the same email (or
  the same name and phone): they show side by side with why. *Keep this
  one* asks once; *Merge* leaves one record with both histories (open the
  other's old link: *Merged — open their record*). *Not the same* keeps a
  pair away.
- **Donations → Stewardship** — log two gifts; both are under *To thank*.
  *Called* on one: it leaves; *Letter* on the other — To thank is empty.
  *Next step…* on a donor sets a step and date; *Done* clears it.
- **Signs** — tap *To put up* / *Up* / *Taken down* to filter; **Add a sign**
  (it needs an address); a request that never went up can be *Cancelled*.
- **Map → filter button** — *Strong yes (1)* and *Lean yes (2)* sit beside
  *Yes (1–2)*; under *Voting for*, one choice per opponent (*Voting Locke*).
  **Signs**: *Up* and *Requested* both on shows every flag (a request is a
  pale flag); turn *Requested* off and only signs up stay; turn a kind off
  (*Billboard*) and its flags go. The choice stays on that browser.
- **Map → filter button → Map** — the map opens on *Clean* (quiet streets,
  no shop icons or house numbers); *Muted* greys the standard streets (the
  doors keep their colours), *Dark* is for night; it stays on that browser.
  With Google as the map (a `GOOGLE_MAPS_SERVER_KEY` set, `GOOGLE_MAPS_TILES`
  `on`), the list is *Streets · Satellite · Hybrid · Terrain*: no *Muted* or
  *Dark* over Google's map, and a saved one draws *Streets*.
- **Map, zooming in** — from the whole city to a street: every door is a
  dot in its rating's colour (grey: not asked yet), no number bubbles; a
  door with a sign gets a little flag, and close in a household's size is
  on its dot; at street zoom the dots become pins. Tap a dot to open that
  door. With your whole voter file loaded (more than 5,000 people placed),
  the map opens on your list as a picture — shaded squares, darker where
  more people live, coloured as far as they've been rated — with a key and
  *Each square is a block — zoom in for doors* under the count, and **Show**
  counts what is on screen (*300,049 people*); from zoom 14 every door is a
  dot (*1,211 doors*), and a tap on one opens it. Zooming never empties the
  map: what was drawn stays until the next answer is in. **Whole list** goes
  back; over open water — and as soon as the list's last squares leave the
  screen — it says *Nobody on file here · Back to your list*. (Pick one
  rating, such as *Strong yes (1)*, over streets where nobody has it: *0
  doors*, and no such note.)
  (`node e2e-map.mjs` runs a big list in miniature through all of this in a
  browser, and through the next four; `ONLY=tiles,check node e2e-map.mjs`
  runs parts of it.)
- **Google Maps, the server's part** (`node --test server/test/gtiles.test.js
  server/test/places.test.js server/test/gusage.test.js
  server/test/maps-links.test.js`, against stand-in Google and B.C.
  services, never the real ones): a key alone keeps the free map and
  `GOOGLE_MAPS_TILES=on` makes Google the map; tiles carry Google's own cache
  header and the service worker never keeps them; a slow Google tile is a
  504 with no pause; `GOOGLE_TILES_DAILY_MAX` stops tiles until midnight;
  Google's address rows only with `ADDRESS_SUGGEST=google` and the logo, a
  pick placed by B.C. within 4 s, one Google call for 50 asks after a
  refusal; today's counts survive a restart; Directions links never carry
  an origin. With a real key, also record one tile's `Cache-Control` and
  how many tiles a phone walking a turf for an hour used (Settings →
  Services → Map background shows today's count). A client's key is on its
  production only; staging is public, so there only base.win's own key,
  with `GOOGLE_TILES_DAILY_MAX` set (GOING-LIVE.md, section 0).
- **Google Maps, the screens** (`node e2e-gmaps.mjs`: base.win on :5340, a
  stand-in B.C. service on :5341 and a stand-in Google on :5342; every real
  Google and B.C. address is blocked) — with the key and `GOOGLE_MAPS_TILES=on`, Show → Map is
  *Streets · Satellite · Hybrid · Terrain*, the phone keeps no Google tiles, and with
  no signal the map says *No signal — the street map is back when you are.
  Your doors are all here.*; New door offers the campaign's doors and then
  B.C.'s, never Google's. With `ADDRESS_SUGGEST=google`, Google's rows come
  with Google's logo under the list; a pick says *Loading…* and then
  *Pinned on the map*, and one B.C. can't place asks for a tap on the map.
  *Directions* (the phone's Google Maps) sits in a door card's and a
  walk-list door's More, on a shift (in place of *Map ↗*) and on a sign,
  with or without Google; the *Maps by Google* line ends the Show sheet
  and Your profile. On a phone: a door's More → *Directions* opens Google
  Maps walking to the door; a sign's *Directions* opens it driving.
- **Map, Google Maps refusing** (a service with `GOOGLE_MAPS_SERVER_KEY`
  set; on staging that is base.win's own key, never a client's) — a
  key with billing off, or block `/tiles/` in the browser's network tools
  and reload: the map turns to the free map and says *Google Maps isn’t
  loading — showing the free map*; a manager's *Why?* beside it opens the
  Map check, whose top line is *Street map service — Not working · Google
  Maps* with the plain words, *Google said* and the Recipe B step. Staff and
  volunteers see no *Why?*. (`ONLY=google node e2e-map.mjs` runs this
  against a stand-in Google; `GOOGLE_PORT`, `GPORT` pick its ports.)
- **Map, a street map that shows no streets** — with no CARTO key the map
  opens on *Standard* from OpenStreetMap and nothing is asked of CARTO
  (Show → Map has no *Clean*). With `BASE_TILE_CARTO_KEY` set and CARTO
  sending "API KEY REQUIRED" instead of streets, a line says *The street map
  wasn’t showing streets — switched to Muted*; a manager's *Why?* opens the
  Map check, whose top line is *Clean · CARTO — sends a notice, not streets*
  with the picture this phone got under it. (`node e2e-maplive.mjs` runs
  this with a notice stand-in — one PNG for every tile — and a good one, a
  picture per tile, on its own servers at :5410–:5414; `ONLY=` picks steps.
  The other map suites' stand-ins are a picture per tile too, since the same
  picture everywhere is now a notice.)
- **More room for the map** — on a desk the Map has no margins or frame
  (its canvas 1208 × 900 at 1440 × 900, the menu with its words); field
  Today has the map window under *Start canvassing* for anyone with a walk
  list with doors left: open the first time, the turf's doors from
  `/api/map/doors?mine=1` only, the row folds it (and reloading keeps it
  folded, with no Leaflet asked for), *Open the map* goes to the Map on that
  turf, and a swipe on it scrolls the page. Offline it keeps the doors and
  says *No signal*; the doors unreadable, or its chunk failing to load, it
  says *Unavailable — Try again* in the box and the rest of Today stays.
  (`ONLY=stage2 node e2e-maplive.mjs`, and `ONLY=basepath2` under
  `BASE_PATH`; the desk band's steps run once Today carries it: they say
  SKIP before HOME's desk Today is there, and fail if it is there without
  the band, or with `REQUIRE_BAND=1`.) The window asks for no street tiles
  until it knows where it looks, so no city-wide tiles are thrown away.
- **Map, the street map not loading** — block `basemaps.cartocdn.com` in
  the browser's network tools and reload: within a moment a line says *The
  street map wasn’t loading — switched to Muted* and the streets are there.
  Block `tile.openstreetmap.org` too and move the map: it goes back to
  *Clean* by itself and *The street map isn’t loading · Try again* stays
  under the count; unblock CARTO, tap it, the streets load and the line
  goes. Weak signal: on a phone that has looked at a turf, block both hosts
  and pan away — *The street map isn’t loading · Try again*, and no switch
  (the other doesn't answer either); tap it, pan back, and the turf's
  streets are still there, and in airplane mode too (and the look is still
  *Clean*). (Hosts that never answer, rather than refuse, are said the same
  way, six seconds after the map last moved over blank streets, or zoomed
  in over the blurred streets of the zoom before — and the line goes by
  itself back over the streets the phone kept, or a second after slow tiles
  have come after all.)
- **Map, many turfs** — outlines and names show at once however many turfs
  there are; tap one and its sheet opens with *Loading…* where *64 doors
  left* then appears.
- **Map, reopened with no signal** — as a volunteer on a phone, open the map
  on your turf with signal, then go into airplane mode and reopen the app:
  your doors are there, *No signal — showing the doors already loaded* sits
  above *My turf* and the zoom buttons (each still a tap away), and there is
  no *Unavailable — Try again* on *My turf*. A manager's whole voter file
  keeps no doors on the phone: there *Unavailable — Try again* says it
  alone, and once it answers again the doors it draws carry no line about
  kept ones.
- **Map → filter button → Map check** (managers) — one sheet: on file, on
  the map, not on map (and why), the placing run, outside your area, turfs,
  the street map and its tiles, this page against the server, the map's
  size. Whatever is wrong is flagged, and comes first; send a screenshot of
  it with any report that the map looks empty (on a phone it fits one
  screen).
- **Map on an older or odder screen** — a phone held sideways: nothing to
  scroll past the map. A laptop: the Show sheet scrolls inside the map to
  its last line.
- **A tab left open across a deploy** — its next answer from the server says
  so: *A new version is ready · Reload* under the nav, and the next link you
  tap loads the new page. It never shows an empty map or a blank screen
  (`node e2e-deploy.mjs`: two builds take turns on one server).
- **Map → filter button → Draw turf** — tap the corners, name it, assign a
  canvasser.
- **A profile → More details** — tap Yes/No or a choice, type the rest,
  **Save** → *✓ Saved*. **People → Filter → More filters** → e.g. *Language
  at home: Punjabi*; *More → Call list* keeps it. Volunteers see only the
  fields marked for them, read-only. Follow *Same address* to the next
  person: nothing you typed or saved goes with you.
- **Who knows whom** — **People → More → Most connected**: the sample's
  *Priya Nair* is first (*knows 6 · 1 supporter*). Open *Jasmine Wong*
  (undecided): under the rating, *Ask Priya Nair — they know each other*.
  **Knows** lists who someone knows; **+ Someone they know** → search (a
  count, A–Z with the surname in bold, more as you scroll, *Already linked*
  on whoever is linked; `e2e-search.mjs`) → *how
  do they know each other?* links them both ways; *Remove? Yes · No* takes
  it off. *Sofia Petrova → Knows* says *Brought in by Priya Nair*. Someone
  tagged *do-not-contact* gets no nudge and is never the one suggested. A
  long note (a link) wraps in Knows. The sample's *Priya Nair ↔ Sofia
  Petrova* and *Gurpreet ↔ Navdeep Sandhu* are close ties: Priya's profile
  opens with *Knows Sofia Petrova Friend · Close …* under her chips (a
  do-not-contact housemate never shows on that line); *Close* in Knows
  toggles in place; *Make a list* opens *Priya Nair’s circle* with as many
  people as she knows; People → Filter → *Knows a supporter* counts what the
  server counts; a staff member denied Donations has no *Knows a donor*; the
  desk's Calls card says *Knows …*. Priya, at a walk-list door with no
  signal: More → *I know them* → *Friend* shows *You know them · Friend* at
  once and sends once when the signal is back, then says *Added to My
  people*; one the server refuses says *Not saved* and keeps saying it
  after it is dismissed from the outbox; a profile with long Surrey names, a "4 · Randhawa" tie and a
  housemate keeps its key line to two lines at 390 (`e2e-relationships.mjs`; her
  browser never gets a key, Most connected or Knows answer). Server tests:
  `server/test/relationships.test.js` (close, `relationship.update`, the key
  read, `knows=` for each role and area, Most connected's *brought in*, a
  merge, housemates), `server/test/ties-rank.test.js` (which ties come
  first) and `server/test/audience-scale.test.js` (`knows=` through indexes
  among 300,000 people).
- **Moved: a new address or Address unknown** — `server/test/moves.test.js`
  (`person.move` to a new address: the pin drops and the address is placed
  after the save, a housemate's pin copied, a desk pick's pin kept, the old
  city when none is typed, the same address refused however it is spaced or
  capitalised; Address unknown: off the walk list and the map, the old
  address kept on the move, the Map check not counting it; the door's four
  fields voided and put back by Undo, Home phone kept; a replay of the
  phone's id; who may — a volunteer in their turf, not outside it or with no
  pin, not when denied People, anyone when granted it; a volunteer's made-up
  pin dropped and the new door's people hidden, a pin at a door on file kept;
  who lives there, A–Z by last name and in the mover's city only, and
  `GET /api/moves/door`; the profile's read, with no where-from, where-to or
  who for a volunteer; Undo, newest first and only while the address is
  what the move left; a real new address clearing Address unknown, an
  import not; People's `moved=open|unknown`, `movedCounts` and
  `movedOpenIds` agreeing; Today's count for the desk only; the hash chain),
  `server/test/data.test.js` (re-importing the same list after a move makes
  no second person and keeps the new address or Address unknown, counted in
  `moved_kept`; the sample's three movers), `server/test/duplicates.test.js`
  (a merge into Address unknown keeps it), `server/test/cuts.test.js`
  (`moved=` and a saved list) and `server/test/moves-scale.test.js`
  (300,000 people, 2,000 Moved taps: the count and People's first page each
  well under 300 ms, from `contacts_moved_idx`; `MOVES_PEOPLE` for a
  smaller file); `server/test/offline-outbox.test.js` (a Moved tap and its
  new address with no signal: the knock first, the move sent once however
  many replays, its outbox words and "Moving — sends soon"). In the browser,
  `e2e-moved.mjs` (starts its own server; run it once more with
  `BASE_PATH=/imaginesurrey`): the walk list's door holding open with the
  panel, a door on file picked, who lives there, Moved out folding back
  with one yellow button, Moved too, Later, the door card, no signal (the
  outbox line, the chip, Loading… and Unavailable — Try again), the desk's
  Where to? with Someone on file and Undo, Address unknown, People's chips
  and counts, the import check's line, and a volunteer outside their turf.
- **Finding a person, and A–Z** — `server/test/search.test.js` (each way in:
  *kevin smith*, *smith kevin*, *Smith, Kevin*, *kev smi*, *jose*/*josé*,
  *berg*, *gill*, *d'souza*, *anne*, *jean luc*, a phone with and without
  its area code, a house number, an email's start on the desk only; not
  found: *ena*, *der*, *luc*, *society*; pages with no repeats or gaps; past
  a lowered cap; `role=`, `not=`, `list=`; the fold the same in the server
  and the browser; each way's index), `server/test/az.test.js` (every list
  of people in last-name order, the browser's `azSort` agreeing; parts of
  People meeting with no overlap or gap; over a real Postgres —
  `DATABASE_URL=postgres://…/scratch node --test server/test/az.test.js` —
  it runs again in a database collated en_US, libc's where the server has
  it, else ICU's with spaces and hyphens skipped, and must agree there too;
  PGlite and `test:pg` skip that part and say so), `server/test/people-search.test.js`
  (People's box, online and offline), `server/test/search-scale.test.js`
  (300,000 made-up people in PGlite: no search reads the table end to end;
  `SEARCH_PEOPLE` for a smaller file). The speed check is
  `node scripts/bench-search.mjs postgres://…/search_bench` on a scratch
  Postgres (it refuses any database whose name doesn't say bench or
  scratch). On a local Postgres 16, 300,000 made-up people (one surname on
  8%, a second on 6% and the middle name of 3% more), warm, median of five,
  cap 5,000:

  | Term | Before (ms) | After, page 1 | After, page 5 | Plan |
  |---|---:|---:|---:|---|
  | `smith` | 10 (finds no Smith) | 21 | 26 | exact, 2,020 |
  | `kevin smith` | 789 | 20 | — | exact, 24 |
  | `smith kevin` | 847 (finds no one) | 23 | — | exact, 24 |
  | `si` | 4 | 29 | 35 | more than 5,000 |
  | `ka` | 3 | 30 | 35 | more than 5,000 |
  | `zzq` | 762 | 3 | — | none |
  | `jose` | 770 | 27 | 27 | exact, 1,448 |
  | `555 01` | 4 | 21 | 26 | exact, 2,431 |
  | `ksmith` | 395 | 4 | — | exact, 28 |
  | `145` | 3 | 23 | 32 | exact, 3,386 |
  | `14520 72` | 1,094 | 3 | — | exact, 4 |
  | `singh` (8% of the file) | 8 | 9 | 9 | more than 5,000 |
  | `kaur` (6%, and 3% as a middle name) | 2 | 17 | 22 | more than 5,000 |
  | `kevin singh` | 467 | 25 | 25 | exact, 284 |
  | `singh kaur` | 776 | 22 | 22 | more than 5,000 |

  No single run of a new search took longer than 39 ms (budget: median 50,
  none over 150), so the cap shipped is 5,000. "Before" is the
  relationship editor’s old ask (any part of the name,
  address, phone, email or a handle, 12 by first name). People's count for
  *smith* went from 572 to 319 ms (it no longer unpacks empty socials), and
  its box finds *smith kevin* (24 people, 338 ms; before, none). The eight
  new indexes took 0.05–0.6 s each to build on that file (the A–Z one 0.6 s
  and 22 MB, the rest 0.1–5.7 MB); importing 50,000 rows took 40.6 s with
  them and 40.9 s without.
- **Quick reports (server)** — `server/test/quick-reports.test.js`: the
  menu of seven in order and who may pull each (a staff member denied
  Donations gets no Donors or Members; Map alone gets the walking list; a
  volunteer, even granted Data, gets none); Donors for each period (a
  voided gift is no gift, an imported one counts, *Lapsed* is Stewardship’s
  lapsed people, *This year* is People’s `gave=year`), totals, tiers, A–Z
  (*Van Sample* under V) and Largest first; *Do not contact* in reach.js’s
  words (the Phone or Email shows the reason on screen; the CSV keeps the
  number with the reason beside it); Interested in being a candidate (the
  paper form’s tick; a renamed field answers *Unavailable*, never a broken
  file); Members (ending in 60 days, a voided term ignored); Signs in
  walking order; Moved equal to People’s `moved=open`; keyset pages with no
  gap or overlap across one surname; 5,101 volunteers all in the CSV, the
  id set read once, and its chips only the roles someone holds; the walking list (the walk list’s own doors and order,
  names apart, no phone, email or tags on any person, Still to knock, the
  scale’s words and its live candidates, 1,500 doors and `more`, a turf
  round the city refused before anyone in it is read, the CSV’s Street
  with its capitals); the streamed CSV (BOM, CRLF, formulas, an empty last
  page, a failure part way errors the download); and the plans (no pass
  over persons). `server/test/reports.test.js`: the gifts, members and
  donations downloads need Donations. The speed check is
  `node --expose-gc scripts/bench-quick.mjs postgres://…/quick_bench` on a
  scratch Postgres. On a local Postgres 16, 300,000 made-up people (20,000
  donors, 2,000 interested in running, 3,000 volunteers, ~2,300 current
  members, 2,000 signs, 2,000 Moved marks), warm, median of five:

  | Read | Median (ms) | Slowest (ms) | Budget (ms) |
  |---|---:|---:|---|
  | Donors count (10,000 this year) | 29 | 32 | 150 / 400 |
  | Interested in being a candidate count | 22 | 23 | 150 / 400 |
  | Volunteers count (one pass over persons for the tag) | 48 | 55 | 150 / 400 |
  | Members count | 7 | 8 | 150 / 400 |
  | Signs count | 2 | 2 | 150 / 400 |
  | Moved count | 10 | 11 | 150 / 400 |
  | Volunteers count, one role | 4 | 5 | 150 / 400 |
  | Donors, a page of 2,000 with its total | 140 | 181 | 300 / 800 |
  | Interested in being a candidate, 2,000 | 162 | 223 | 300 / 800 |
  | Volunteers, 2,000 (the id set, A–Z, and one page) | 92 | 188 | 300 / 800 |
  | Members, 2,000 | 40 | 48 | 300 / 800 |
  | Signs, 2,000 | 170 | 209 | 300 / 800 |
  | Moved, 2,000 | 128 | 258 | 300 / 800 |
  | Donors, largest first, 2,000 | 161 | 209 | 300 / 800 |
  | Walking list, one turf (330 doors) | 30 | 38 | 300 |
  | Walking list, a turf round the city (the 409; the walk list never read) | 25 | 36 | 100 |

  The Donors CSV of 20,000 rows streamed in 1.5 s, and the heap grew by
  22 MB while it ran (budget 50).
- **Buildings (server)** — `server/test/buildings-shared.test.js`
  (`shared/buildings.js`: every way a unit is written inside an address and
  the ambiguous ones never split; one spelling of a street; floors and unit
  order; 3 numbered or lettered units make a building, 2 with no main door
  are a house with Suite A and Suite B, and suite words never count; the same address 1 km
  away is another, a 0.0003° re-geocode is not; one unit written two ways is
  one row, done only when both doors are; *Next unit* is the walk list's
  *Next door* rule, order for order). `server/test/geo.test.js`: a tower's
  units walk floor by floor, written four ways, and plain addresses parse as
  before. `server/test/buildings.test.js`: a 120-unit tower from a person and
  from a dot, the house next door left out; a pass that leaves out half the
  tower keeps all 120 units (off this round, not counted); a volunteer kept
  to their turfs gets it only inside one (404 *Not on your turfs*); deleted
  or moved away is 404 *gone*; over 3,000 people around one point is *too
  big to list*; the walk list's door shaping byte for byte as it was; and
  the busy map's dots count units per address (a tower half written
  "1203-13450 …" counts whole, five houses on one rough geocode don't make a
  building). The speed check is `node scripts/bench-buildings.mjs <base
  tree> [people]`: it runs PGlite's Postgres server on port 5522, fills
  300,000 made-up people (110 towers of 200–700, 900 walk-ups and townhouse
  complexes, houses), and times the tree before buildings (a `git archive`
  of it, with its own workspace packages linked to its own folders) and this
  one by turns, 30 reads each, warm:

  | Read | Before (median / p95 ms) | Now (median / p95 ms) | Budget |
  |---|---:|---:|---|
  | The building read, biggest tower (465 units, 698 people) | — | 35 / 58 | p95 ≤ 300 |
  | Busy-map dots over City Centre (895 spots, 118 buildings) | 224 / 309 | 211 / 292 | ≤ 10% slower |
  | Walk list, a turf with three towers (484 doors) | 36 / 59 | 37 / 85 | ≤ 10% slower |
- **Buildings (screens)** — `e2e-highrise.mjs`: three servers, `PORT=5520`,
  `PORT=5523 BASE_MAP_ALL=100 BASE_MAP_VIEW=100` (the busy view) and
  `BASE_PATH=/imaginesurrey PORT=5521` (`BP=/imaginesurrey ONLY=1,3,4`).
  A 210-unit tower (half its rows written "1203-13450 104 Ave", unit 1203
  both ways), another 60 m away, 60 townhouses, a house with a suite and a
  4-unit conversion: at z17–z19, light and dark, desk and phone, each tower
  is one square and the house with a suite (a blank row and "B") is one pin
  with *+ Suite B* under it, its card's door switch reading Main and Suite B
  (shots `09-house-*`); the busy view's square dot
  opens the sheet and a plain spot still opens its door; the sheet ("Building
  · 210 units" under the address, "210 left", only Floor 2 open, 1203 one row, ?building= and no
  address, a reload); Next unit · 201 → No answer → Next unit · 202 → ‹ "209
  left"; unit 1203 written two ways is one stop with all three of its
  people (Next unit · 1204 after one knock, "208 left"); the phone's Back from a unit to the sheet to
  the map, Escape from a unit's card to its sheet, a square opened with
  Enter; townhouses in one list; the GOTV filter's "Showing: … · 10 of 210";
  the walk list's one "Building · 210 units" block with rows "Unit 201",
  "Unit 202"… floor by floor (the address not repeated) and a GOTV pass's "Not on this round" (a
  floor with nobody on the round says so, not "done");
  offline from the kept walk list and the knock synced after; a volunteer
  without the turf gets no square and a 404; the anchor merged away says
  "This building isn't here any more". `RED=1` runs steps 1, 3 and 7 against
  a tree without buildings, where they fail.
- **Buildings and suites (screens)** — `e2e-units.mjs`, twice:
  `BASE_BRAND=imagine-surrey BASE_OPEN_SIGNUP=1 BASE_DATA=memory PORT=5524`
  (`BASE=http://127.0.0.1:5524 node e2e-units.mjs`), then a server that
  treats the list as a big one, `BASE_MAP_ALL=20 BASE_MAP_VIEW=20
  BASE_MAP_DOTS=200 PORT=5525` (`BIG=1`). A manager imports a made-up list
  through the import page: 10388 134 St (Ana Example) and "10388 134 St
  Bsmt" (Ben Example), 10400 134 St one lot north with a "Bsmt" unit, 10420
  134 St with a Coach house and an Upper suite, a duplex A-/B-10500 134 St,
  13450 and 13450A 104 Ave, a 6-unit low-rise written "Ste 101 13520 104
  Ave" and a 24-unit mid-rise written "#201-13600 104 Ave". At 1440 and
  390, light and dark: 10388 is one pin (*+ Basement suite* under it from
  zoom 19), 10420 one pin (*+ 2 suites*), the duplex one house (Suite A,
  Suite B), the low-rise and mid-rise squares "6" and "24" with *Building*
  under them, 13450A and 13450 two pins, and no tag covers its neighbour;
  the house's card (*Doors at this house*, Main pressed, *Basement suite ·
  Not knocked*, the header *Ana Example / 10388 134 St*); No answer at Main
  → the one yellow button *Next: Basement suite* → *Basement suite · 10388
  134 St*, Ben; the volunteer's walk list (10388 one block, Main *Try
  again* and Basement suite *Not knocked*; *Building · 24 units* with rows
  *Unit 201*…, the address not repeated; Next door *Unit 201 · 13600 104
  Ave*, and *Skip → Basement suite · 10388 134 St* at the main door);
  Refused at the basement suite with no signal (Done there, Main still Try
  again), then back online the turf reads 1 done and 1 to try again of 41
  doors and Today's doors read 2; the printed walking list, its CSV (Number
  13600, Unit *Unit 201*; Number 10388, Unit *Basement suite*) and its PDF
  (read with `pdftotext`); Ben's profile (*Also at this house: Main (1
  person)*) and People search ("13600 104", "10388 134"); the volunteer, on
  *My turf*, opens the mid-rise (24 units, Next unit moves on); one yellow
  button, 56 px door switch buttons and walk rows, no sideways scroll, words
  in the aria-labels, Enter on the house's pin. `BIG=1`: from a People search
  to Ben's card, the door switch is there with Basement suite pressed; the
  busy view's dots carry `h` (2, 3, 2) and `u` (6, 24); a tap on 10388's dot
  opens the house on Main; then *Next: Basement suite*. `RED=1` runs steps
  1, 2, 4 and 6 on a tree without this work: the new checks fail and each of
  those steps also checks the old screens (two pins at 10388, a card with
  one door, "10388 134 St Bsmt" on a line of its own, the suite printed as
  an address), exit 1; exit 2 if an old-screen check fails too (the red not
  proven). Before/after pictures for the owner:
  `ROOT=<checkout> WHEN=before|after PORT=5495 OUT=<dir> node
  scripts/units-before-after.mjs` (in each checkout, after `npm run build`).
- **Door parts beside a held import, and at scale** —
  `server/test/doors-held.test.js`: an import's open transaction holds 700
  people's rows (a second connection) while the door sweeper runs; the
  sweep — every campaign, one campaign, or the ids a write touched —
  fills every other row, leaves the held ones for its next pass and never
  waits on a lock (a third connection watches); and an import writing the
  rows the sweep is locking, from the end back, finishes with it: no
  deadlock, no lock timeout. PGlite has one connection, so `npm run
  test:pg` runs this file (and `fields-lists.test.js`) on a throwaway
  Postgres it starts from the one on this machine (`scripts/pg-server.mjs`:
  a temp folder, 127.0.0.1 only, removed at the end; `PG_BIN` names its
  folder, `PG_THROWAWAY_PORT` its port). With no Postgres on the machine
  the tests skip and say so. With *skip locked* taken out of
  `server/lib/doors.js` all three fail (lock timeout; deadlock detected).
  `server/test/pg-server.test.js`: PGlite's server takes a message bigger
  than one 64 KB read (it crashed with *RuntimeError: unreachable* on one,
  and a sweep batch of more than about 750 rows is one).
  **Speed**: `node scripts/bench-doors.mjs throwaway|pglite|embedded|postgres://127.0.0.1/doors_bench [people]`
  fills 300,000 made-up people with no parts yet (as every list is at the
  first start after the deploy that added them: houses, basement suites,
  units in front of the address, in the Unit column and after a #, a
  letter, 2% with no address), builds the three persons indexes
  `doorSchemaSql` makes on the full table, sweeps, sweeps again, then
  builds the indexes once more on the filled list. On 30 November 2026, a
  4-core box with 15 GB shared with other work, one run each (the
  throwaway Postgres twice):

  | | Postgres 16 (throwaway) | PGlite's server (test:pg) | Built-in, in memory |
  |---|---:|---:|---:|
  | 300,000 people in (every other persons index in place) | 25–29 s | 40 s | 41 s |
  | `persons_ws_door_idx`, no parts yet | 0.10–0.15 s, 2.1 MB | 0.26 s | 0.19 s |
  | `persons_ws_door_civic_prefix_idx`, no parts yet | 0.04–0.07 s, 0 MB | 0.09 s | 0.08 s |
  | `persons_door_stale_v1_idx`, every row stale | 0.10–0.14 s, 2.0 MB | 0.18 s | 0.17 s |
  | The three at the first start after the deploy | **0.24–0.36 s** | 0.53 s | 0.44 s |
  | First sweep, all 300,000 (150 transactions of 2,000) | **38–42 s** (7,100–7,800 a second) | 52 s | 52 s |
  | A sweep with nothing stale | 0.12–0.14 s | 0.00 s | 0.00 s |
  | The three again, parts filled | 0.62–0.94 s (2.8, 2.4, 0 MB) | 1.50 s | 1.15 s |

  So at the first start after the deploy the indexes hold writes to persons
  for under half a second (the start's DDL, before the database answers
  anyone); the sweep then runs in the background for about 40 s on a
  300,000 list, one short transaction at a time, during which a door can
  count the old way (`server/lib/doors.js`: the numbers settle once the
  sweep is done). The hosted database is not this box: expect the same
  order, not the same seconds.
- **Quick reports (screens)** — `PORT=5460 SHOTS=/tmp/qr node
  e2e-quickreports.mjs`, and again with `BASE_PATH=/imaginesurrey PORT=5461`.
  Reports opens on Quick reports (counts from *Loading…* to numbers;
  *Field, by turf →* still one plain link; the old numbers under *More*, read
  only when opened; the turfs' own counts untouched); Donors (chips in the
  address, Largest first, Print the one primary, the CSV with its BOM, *Do
  not call* in a Phone cell, *Make it a list* on This year and Lapsed only,
  the phone stack); Interested in being a candidate (rows, *Make it a list*,
  *Unavailable* after a rename, with Download CSV turned off too); Volunteers
  (Everyone and the roles in use) and Signs (each phone block led by the
  address) with no bare label; the walking list (the chooser, *1 door · 1
  person*, the sheet's head, heads and tick boxes in the scale's words, the *If Opposed* line, the
  script filled, streets with capitals, no phone, email or two-letter code,
  Still to knock and Every door, Script Off, print media, PDFs of the sheet
  and of Donors); Print from a turf's walk list at the desk and none in the
  field app; staff denied Donations, Map-only staff through the command bar,
  a volunteer; no signal; one primary, no sideways scroll and 48 px targets
  on every screen at both sizes. `server/test/commandbar.test.js`: an entry
  needing several areas, and the three report entries per role.
- **Desk with no signal** — with wifi, open Today, People, a profile,
  Shifts, Signs, Donations and the Inbox. Turn wifi off and reload: each shows
  what it had and the strip says *No signal · from 2:14 pm*. Search People —
  it searches what this tab kept. A profile never opened says *No signal —
  this profile loads when you're back online*. On a profile, add a note and
  tap a rating, add a tag, remove one: *Saved on this device — sends when
  you're back online*, and History shows *Not sent yet*; a note typed on its
  own goes out when you leave the profile. *More details* shows what it had,
  read-only (*Changing these needs signal*); Knows and its nudge show from the
  kept copy, with *+ Someone they know* and *Remove* off (*Adding and removing
  need signal*). *Add person*, *Log a gift*, *Add a sign*, *New shift*, *Edit
  details*, *Get invite link*, *Clear sample data* and Profile
  fields changes say they need signal. Rating scale, Team and a shift never
  opened say *No signal — this loads…* with no time in the strip. A People or
  Calls filter on a profile field never opened with signal says *No signal —
  the list loads when you're back online*, never the whole list. Wifi back:
  each is sent once.
  - **Two tabs**: with no signal, rate someone in one tab and tag someone in
    another, close the first, reconnect: both are sent once.
  - **Wifi with no internet** (router up, uplink down): reload and you're
    still signed in, the strip saying *No answer · from 2:14 pm*; it clears
    by itself. **Server down** (502 during a deploy) in a new tab: People says
    *No answer — check your signal*, never *0 people*.
  - **Sign out**: a note still typed on a profile or door card is sent first,
    as yours; nothing stays, the next person on that computer sees none of
    it, and another open tab goes to Sign in.
- **Requests from the doors** — after a volunteer taps *Ask the office*,
  Today's *Needs you* says *1 request from the doors*; it opens the list (who,
  what it's about, what they said, *asked by Priya · Sat 2:10 pm*). *Call*,
  *Profile*, or *Done ✓* → what you did (optional) → *Done*: *✓ Done*. With
  none left: *Nothing waiting from the doors.* The *Done* pill shows who did
  each and when, with *Reopen*. A volunteer never sees what was said or who
  asked.
- **Reports → Field, by turf** (staff and managers) — pick *This week*,
  *Last 7 days*, *30 days* or *All*: by turf, the doors, how many were
  knocked (with the share and a bar), talked, yes, no answer, refused, moved,
  no access, who canvassed and the last knock; by canvasser, doors, talks,
  yes, days out and when they were last out; and a small table by day. A
  door knocked twice counts once; calls and texts never count. **Download
  CSV** gives the turfs, then the canvassers. Reload with wifi off: the last
  range you loaded shows, the strip saying *No signal · from 9:02 am*.

### Treasurer
- **Donations** — **Log a gift**; log enough to one donor to cross the annual
  limit (sample: *Arjun Mehta* is already over). Donor tiers on profiles:
  star ($1K+/yr or $100+/mo), superstar ($3K+/yr or $250+/mo). Add two
  people with one name and postal code and log $1,000 to each: the second
  says *Maybe $570.30 over* under Needs you; *Not the same person* → *Yes*
  clears it.
- **Donations → More → Receipts** — every gift gets a numbered receipt
  (`2026-0001`, no gaps) the moment it's logged, marked paid, or paid by card;
  open a gift on Donations to see *Receipt 2026-0007 · Sent*. Without email
  connected each one says *Not sent — email isn't connected* (or *No email on
  file*) — tap it, then **Print**. With email connected it goes to the donor
  once by itself a minute after the gift (the toast says *receipt emails in a
  minute*; Undo before then and nothing is sent); *Send again* resends;
  **Email 3 receipts** (the yellow button) sends the *Not sent* ones with an
  email, never one already *Sending*. A donor with no street address: Log
  a gift asks for it under *More details*; left blank, the receipt says
  **Needs address**, shows under **Donations → Needs you** (type it right there)
  and its email waits until the address is saved. Voiding a gift marks its
  receipt **VOID** (the number is kept); if the receipt was already emailed,
  Donations asks *Receipt already emailed — send a void notice?* Set the
  financial agent, the minimum gift and the footer under **More →
  Settings** (the campaign's dates under *More details*); **More →
  Disclosure** picks a period (this campaign, or a calendar year) and
  downloads contributors over $100 for a spreadsheet, with an *Over limit*
  column. Sample gifts are never in it.
- **Donations → More → Import donations** (a manager or the treasurer) — make
  a small spreadsheet of made-up gifts with another tool's own headings
  (*Transaction ID, Donor, Donor Email, Amount, Date Received, Payment
  Method, Receipt #*), two of them to one donor on file adding up past the
  limit, one from someone not on file. The columns match themselves;
  **Check** saves nothing and says the gifts, the donors found, the gifts
  to settle and who it takes over the limit; **Import** puts them on the
  books. On Donations they wear *Imported* — open one: *Imported — no
  receipt from base.win · their receipt …* — the later of the two is under
  **Needs you** as *Over limit*, and **More → Receipts** has no new number.
  The gift with no donor on file is there too (*1 imported gift needs a
  donor*): tap it, then pick the record, *Find them on file*, or *Add as a
  new person*. Import the same file again: *Nothing new*. Log one of a
  new file's gifts at the desk first (same donor, amount and day): its
  check says *1 row looks like a gift already typed in here*, and ticking
  *Leave it out* takes it off the gifts and the total at once. Add a
  *Payment Status* column (*Completed*, *Refunded*, *On hold*): *Which come
  in* opens with *On hold* to say, and the check leaves the refunded and
  on-hold rows out by their status. Leave a waiting gift out on the pile:
  Donations → More now says *1 imported gift left out*, which opens the
  pile's *Left out* list with **Bring back**. Back on the import screen,
  **Take back** (for a day) voids the lot.
- **Donations → More → Filing dates** — type *Disclosure statement due* and
  a date three weeks out, **Save dates**: Donations counts the days down
  under the big number, and Today lists it under *Coming up*. Nothing is
  there until you type it.
- **People → More → Enter a membership form** (Imagine Surrey's set-up
  only; another campaign has no such link) — type a paper form for a
  made-up person: a birth date 25 years ago (*the $5 youth rate applies*),
  *Canadian citizen*, a union local, a campus, *I'd like to volunteer*, *A
  sign → Window*, two languages and *Other: Tamil*, two interests, *1 year*,
  *Give once → Superstar Club*, *Cheque*, *Signed*. *Save the form* says
  what was done — a youth membership for a year, $1,429.70 to each slate, a
  window sign to put up — and *Office use: entered in base.win by you*. On
  their profile every box is a field (Tamil under *Other language*); they're
  tagged member and volunteer, on Signs and in the volunteer requests.
  *Enter another form*, type the same email: *Already on file?* →
  *That's them*; *4 years*, $20, *Cash*, *Signed*: the new term starts when
  the first ends, and *Check:* says what to look at. Pick *Credit card*: a
  note to black out the card number — there’s no box for it. **Data →
  Take data out → Members** lists every member, paper and website.
- **Online giving** (staging, Stripe in test mode — INTEGRATIONS.md): give
  on the website with Stripe's test card `4242 4242 4242 4242`. The gift
  shows on **Donations** marked *online* with its receipt, under *Online
  giving · test mode* as *Paid*; a monthly gift puts the donor under
  *Monthly donors*. Try to give more than the year's limit at once: the form
  refuses it in plain words. Log a big gift at the desk for someone, then
  give online as them: the form still goes to Stripe (it never tells a
  stranger what someone gave), and when the payment lands it is refunded
  and *Needs you* says so. Refund a payment from
  Stripe's dashboard: **Needs you** says the gift is void (*Got it* clears
  it). `node e2e-payments.mjs` (PORT, SHOTS) runs all of it in a browser
  against a stand-in Stripe.
- **Today → More → Verify the records** replays the tamper-evident log;
  **Export all data** downloads everything.
- **Donations and People with no signal** read only in the same browser tab
  (money and donor lists are never kept past the tab): close the tab, reopen
  with no signal, and Donations says *No signal*. Make a volunteer a treasurer
  while their app is open: Today's money stays in their tab; make them a
  volunteer again and, after a reload, nothing a treasurer saw is kept.

### Import your own lists
**People → More → Import & export → Import people** (or People → More → Import). A list with a *Voter ID* column fills each person's voter number (a profile's *More details*), and the same number in a later file finds the same person however the name is spelled. A later list that numbers the same people afresh is asked about in the check (*N rows match someone on file with another voter number*): they stay the people on file unless you say to take the file's numbers or to add them as new people (the arrow keys move between the answers; each one checks again with the question left in place). A CSV or an **Excel workbook (.xlsx)** both work — save a sheet from Excel or Google Sheets as .xlsx and choose it: its first sheet comes in, columns matched. Try `samples/surrey-import-test.csv` first —
fictional people at *public building* addresses (City Hall, rec centres). The
check step should report **9 new, 1 merged** (Jordan Lee appears twice with
the same email) and **1 refused** (the row with no name); Robin Kaur's rating
"7" isn't on the scale, so she comes in unrated and the check step says so.
Ratings import as codes, words or candidate names in any case (*definitely*,
*Locke*, *4b*). A list rated its own way (a 1–5, *Strong*, *Weak*) gets
**What each rating means on your scale** under the columns once a column
is matched to *Rating*: every value the column holds, most common first,
with a pick for what it is here — a 5 on the list can be a 1, a 1 can be a
candidate, and *Leave unrated* drops it; the check and the preview use your
picks. A column named like a profile field (any case, any script —
*语言*, *ਭਾਸ਼ਾ*) fills it; a bad cell (e.g. *Klingon* for *Language at home*, or
*1 2 3* for a Number) is refused by row number. A field taken off before you
tap Import is skipped; the row still comes in. The campaign's own list maps
by itself: House Number + Street Name become one address, Latitude and
Longitude a pin, Volunteer and Donor (1/0) the tags, Home Phone, Province,
House/Building Notes, Access Type, Dwelling Type, Interaction Status/Date,
Organizer, Email/SMS Opt-In, Sign, Support (1–5) and Voted the standard
profile fields of the same names. Tags like *Vol: Door Knocker* show under
**Volunteer roles** (Doorknocking guessed); set *Vol: GOTV* to Driver, import,
and the person's profile lists both roles. Import again: no role twice.
Give a row *Interaction Status* Not Home and *Interaction Date* 10/04/2026:
**Past conversations** reads it as Not home; imported, their history shows a
not-home knock on Oct 4 *From an imported list*. Set **Signs** → *Yes* to
*A lawn sign to put up*: it's on the Signs list at their address.
A First Name of *Lee Ann*: the import offers *Lee · Ann* (ticked); imported,
Lee Ann's profile has First Lee, Middle Ann. **People → Add person**: type
*Mary Anne* and Tab — First Mary, Middle Anne, with Undo; *Mary-Anne* stays
whole. **From a past election**, year 2022, a row rated 1 with Voted yes:
imported, they're tagged *Strong support 2022* and *Voted 2022*, unrated and
not marked voted.
- **A profile → More details** — *Language* taps on and off (any that
  apply: Punjabi and Hindi both on); *Notes* is a box for a long note, its
  lines kept; *Voter eligibility* is Eligible or Ineligible. Save; People →
  Filter → Language → Punjabi finds them; Data → Export → People has the
  three columns (*Punjabi; Hindi*). Their volunteer roles offer *Candidate
  aide*, *Social media team* and *Photography / videography*. A Sign (Yes/No) column shows ticked as *Sign 2022*: they
get that tag, and their Sign profile field stays empty.
Then the addresses are looked up with the BC Address Geocoder (needs
internet) — by themselves: an import that leaves addresses without a pin
starts placing them, and the import page shows it going (**Place on map** is
there where it didn't start: no background jobs, or lookups turned off). It
runs on the server: you can close the page and it keeps going. The map says
*Placing addresses · 12,400 of 150,000* where *Not on map* was, and the new
doors appear as it goes (tap it for **Stop**, or come back to Import). Everyone at one address is one lookup, and an address already
on the map is copied without a lookup. If the geocoder stops answering, the
run pauses with the reason and tries again by itself (after 15 minutes, then
less and less often) — the map says *Placing addresses paused*, and tapping
it says when the next try is; **Try now** does it at once. (A minute past
that time and still paused, it says the try *was due* at that time: it
didn't run — **Try now**.) Addresses it
can't find end up under **Not on map** for a pin by hand. Someone with no
address at all is never put on the map; the Map check counts them.

A full voter list (hundreds of thousands of people) takes a few hours. Set
`BC_GEOCODER_KEY` (a free key from the BC government's API gateway) for
higher limits, and `GEOCODE_CONCURRENCY` (default 6) to ask more at once.

Google no longer places pins (its terms don't let its pins be kept, shared
or drawn on the free map): `GEOCODER=google` and `GEOCODER_FALLBACK=google`
are ignored, and the B.C. service places everyone. An address that service
can't place gets a pin by hand.

For your real voters list: map its columns on the second step; re-importing
the same file never creates duplicates.

---

**Time-zone rules.** B.C. stays on UTC-7 all year from March 2026. base.win
needs a Node 22 new enough to know that, or every time after Nov 1, 2026
shows an hour off. It checks at startup: an out-of-date server logs a
warning, shows a banner on the manager's Today, and reports
`"tzdataCurrent": false` on `/api/health`. Fix it by redeploying with a
newer Node 22 image (the Dockerfile uses `node:22-alpine`, which pulls the
latest).

### Events and tickets

Off until a manager turns it on (Team → Settings → Events). Then, on a
phone where you can:

1. Events → a new event (a town hall is quickest), give it an address under
   *Its address*, *List it on the website's events*, then *Open its page on
   the website*. The page shows when and where and a booking form.
2. Book two places with your own email. The page says *You’re booked*; the
   email has a link to your places, each place's QR code and 6-character
   code, and a calendar file. Open the link: both QR codes, *Name this
   guest*, *This one can’t come*. Each *Open this place* page shows one code.
3. On the event's desk page press *Open the door* (on a phone). Type one
   code: *Checked in*. Type it again: *already in*. Turn on flight mode and
   type the other: *Kept on this phone*. Turn flight mode off: the count on
   the desk page goes up by one, not two.
4. *Scan a code* and hold the second phone's QR in the square (where the
   browser has no camera access it says to type the code). *Someone without
   a place* adds a walk-in and checks them in.
5. A house party: its address is not on the website's page until someone
   has booked (it is on their places page and email).

6. The gala set (a supper with *Take a waiting list once it’s full* and
   *Seat guests at tables* ticked): fill
   it, then join the waiting list from the page on a phone; give up one place
   on the desk and the email with *Claim my places* arrives. On the
   *Seating* tab add tables, pick a table for one party, *Seat everyone
   else*, then print *Name badges*. The buyer's page shows the table and
   *Add to my calendar*. A house party's *Host*: *Email the host their link*, open it
   on a phone, *Add a guest*. *Dashboard* counts the places.

Browser: `e2e-events.mjs` (the desk, RSVPs), `e2e-events-door.mjs` (the
page, the email, the door on a phone, offline) and `e2e-events-gala.mjs`
(the waiting list, seating, badges, the calendar link, the host, the
dashboard, on phones). Staging's and the demo's
sample have a made-up gala and a town hall under way.

---

## 4 · Known limits in this build

- **Google from the installed app — device check not done yet.** The field
  app installed on a phone’s home screen shows *Open base.win in your
  browser to use Google.* instead of every Google button: Google’s page may
  open there in a separate browser whose sign-in isn’t the app’s, and
  Google refuses sign-in inside other apps’ built-in browsers. Before
  telling volunteers, on one iPhone (Safari, and installed) and one Android
  phone (Chrome, and installed), against staging with a real Google client:
  Sign in with Google, the Join tick box, Link, and one Connect — pass means
  the app opens signed in (or linked) without a second sign-in; also open an
  invite inside a social app’s browser and note what Google shows. Record
  the result here. Until the installed runs pass, the line stays
  (`googleHere()` in `web/src/components/google.js`).
  *Result: not yet run.*

- Map tiles come from OpenStreetMap (and CARTO for the *Clean* look, only
  with the campaign's free CARTO key), both free and neither for heavy use; choose a provider the
  campaign has an agreement with before election week: Google Maps
  (`GOOGLE_MAPS_TILES=1` and a `GOOGLE_MAPS_SERVER_KEY` with the Map Tiles
  API enabled), Stadia Maps (`BASE_TILE_PROVIDER=stadia`) or any
  `{z}/{x}/{y}` provider (`BASE_TILE_URL`) —
  GOING-LIVE.md, section 5. The browser tests run where neither host can be
  reached, on stand-in tiles: nothing here has checked the real street map.
  If it stops loading, the map says so.
- Offline covers **field work** (knocks, new people and doors, pins, sign
  requests, shift sign-ups, *My people*) and **reading the desk**; on a
  profile, ratings, notes and tags save offline. Gifts, imports, outreach
  and other edits need signal. Receipts aren't kept offline.
- The BC municipal contribution limit is seeded at Elections BC's 2026
  figure, **$1,429.70** per contributor for the calendar year — one limit
  shared by an elector organization and its endorsed candidates (2022:
  $1,250; 2023–2025 gifts are checked against $1,250, the lower, until
  those years' figures are added). Confirm with Elections BC before filing.
- Without Twilio, calls and texts use the phone's own dialer and messages
  (no auto-dialer).
- Contribution receipts: the wording (including the *not tax-deductible*
  line), what a receipt must show, the minimum gift that gets one and the
  $100 disclosure amount are all settings — **the financial agent must
  confirm receipt contents and thresholds with Elections BC** before
  receipts go to donors or the disclosure is filed. The same goes for the
  disclosure's **period**: unset, *This campaign* is the current calendar
  year — confirm the election period with Elections BC and set it under
  Receipts → Settings → More details.

### Texting and calls — confirm with counsel

Built conservatively; the campaign should confirm these rules with counsel
(CRTC rules, the Voter Contact Registry) before texting or calling voters:

- Every text is one person tapping *Send* for one person — no bulk or
  scheduled sends, no auto-dialer.
- The first text to someone names the campaign and ends "Reply STOP to opt
  out".
- STOP, STOPALL, UNSUBSCRIBE, CANCEL, END or QUIT (punctuation and emoji
  ignored — "STOP 🙏"; clear requests such as "Please stop texting me" too)
  opts that number out at once and for good (tagged *do-not-text*); START or
  UNSTOP opts it back in, and takes off only the tag its STOP put on — a
  *do-not-text* the desk set by hand stays. A reply that only has a stop
  word in it ("No thanks, stop") is flagged in the thread; *Opt out this
  number* (any role in the thread) is the same opt-out.
- One campaign conversation per number: while someone's conversation with a
  number had a text in the last 7 days, nobody else sends another
  introduction, and replies stay in the conversation the voter last replied
  in.
- Quiet hours: texts and calls go out only 9 am–9 pm Monday to Friday and
  10 am–6 pm on weekends (the CRTC's telemarketing hours), Surrey time, by
  default — **confirm both with counsel**; managers change them under
  **Inbox → More → Texting settings**. The server refuses anything outside
  them, shift notices included (*Text not sent — quiet hours*). Shift
  notices are never texted to an opted-out or do-not-text number.
- Calls show the campaign's number, never the caller's own.
- Someone tagged *do-not-call* is never put in a phone bank, never rung
  through the campaign's number and never sent to CallHub's dialer — and
  their profile, Follow-ups (Today's card and the desk's list), Requests
  from the doors, My people, a door's card, a walk list, a shift's crew
  board and the Volunteers roster offer no Call to tap — nor for anyone
  tagged *do-not-contact*, where the card says *Do not contact* instead;
  the People list, a shift's sign-ups and Stewardship show the number
  without a link, with *Do not call* (or *Do not contact*) beside it on
  the sign-ups and in Stewardship. A CallHub result that reads "do not
  call" tags them. The CRTC expects a
  campaign to keep and honour its own do-not-call list — **confirm what a
  dialer needs with counsel** before a calling night.

## The front page (HOME)

- **Unit**: `server/test/home.test.js` — Today's win number (`brief.goal`):
  the same supporters, days and clock as Path to win and a candidate's Your
  race; GOTV's election day first; the first set race in the race list; who
  gets it; a failure leaves `goal.unavailable`; at most three queries, none
  over persons; a desk reloading Today counts nothing over the list, and a
  write shows at once. `server/test/commandbar.test.js` — Path to win,
  Activity, Mainstreeting; Phone banks and Turfs gated by People and Map;
  `quickFor` (Go to: at most six, QUICK's order, by areas, never a tab;
  "Your letters" takes the last tile for a writer; the search finds it).
  `server/test/dashframe.test.js` — Activity's map frame: walk lists first,
  one door at Kelowna does not pull 50 in Newton wide, yesterday's position
  is ignored, "today" is the campaign's day, nothing opens on the city.
- **Browser**: `node e2e-home.mjs` (starts its own servers on :5420, :5422
  with email set, and :5421 under `BASE_PATH`; `ONLY=root,email,basepath`) —
  the band under the numbers, folding, no doors read; Supporters and its
  breakdown; Needs you's Connect email and a writer's replies; Go to and
  the search; More; ≤ 150 words; Activity (its pills, tiles, chart, the map
  as a wide band with the people under it, a zoom kept when the window gets
  shorter, Unavailable / Try again on a failed read, No signal);
  Check the records on Import & export; staff, staff denied Data or
  Map, a treasurer denied Outreach, a volunteer's field Today.

## The base.win website's chat (front-chat)

The **Ask a question** button on base.win's own front page, answered by
Google Gemini from the website's words. Off unless `FRONT_CHAT=on`,
`GEMINI_API_KEY` and `GEMINI_MODEL` are all set on the demo's service
(INTEGRATIONS.md, *The base.win website's chat*); off, the page shows no
button.

- **Unit**: `server/test/front-chat.test.js` — the grounding in git matches
  the page (`node scripts/front-chat-grounding.mjs --check`); the same
  system instruction on every request; the switch, key, model and
  environment each turn it off (not found); the website's addresses only;
  question length, turns, per-address and daily caps and the output-token
  budget (an IPv6 address by its /64); streaming relay, finish reasons,
  blocked answers, the ceiling reached with no words, and SDK errors with a
  stand-in client; the real SDK's request and stream with a stand-in fetch,
  and its timeout part way through an answer (counted at the ceiling);
  nothing a visitor writes in the log.
- **Browser**: `node e2e-front.mjs` (section 8; a stand-in for the chat's
  server) — off: no button; on: the button clear of the cookie choice at
  1440 and 720, and under 720 (390, 360, 320) shown only once the choice
  is made and not over the first screen's buttons; at each, it covers none of the page's links or buttons; open,
  ask, answer and close by keyboard; links in answers only to base.win's
  own addresses; a refused or blocked question, and an answer with no
  words; the focus ring in the panel at 3:1 in light and dark; a click on
  the panel's blank space keeps it open; 320 wide and reduced motion. `CHAT_SHOTS=<dir>` saves pictures of the
  button and a conversation.
- **By hand, once it is on**: open https://base.win, wait a moment for the
  button, ask "What does it cost?" and "Who are your clients?" (it should
  say it doesn't know and offer a call or go@base.win).

## The voter guide (VG)

Server: `server/test/voteguide.test.js` (actions, checklist, import against
a fake address service, the public pages in every state, the cache's
expiry, the embed, the field read) and `server/test/voteguide-shared.test.js`
(states, closed for one day, nearest, words in any zone, the import's
reader, the QR's longest link) and `server/test/tzrule.test.js`.
The clock moves only in tests: `BASE_CLOCK_SHIFT_MS` (milliseconds) is
read when `NODE_ENV=test`, under `node --test`, or with `BASE_E2E=1`
(a browser suite's server), and ignored anywhere else — the server says
so when it starts.

Browser: `e2e-voteguide.mjs` starts its own server (5510, or `BASE_PATH=/imaginesurrey
PORT=5511`) on a file-backed database and restarts it with the clock moved to walk
the guide from not out to over; a fake address service on 5513 and a framing page
on 5514. `e2e-voted.mjs` checks GOTV's "The voter guide has other days" line;
`e2e-site-render.mjs` draws the module in every state. Load, by hand:
`node scripts/bench-voteguide.mjs` (`SECONDS=10` for a quick look): its server runs
in a child process over the Postgres wire protocol (`DATABASE_URL`, else PGlite's
socket server on 5514) and counts the database's queries — page draws per
address, the guide's rev reads a minute (`BENCH_KINDS=1` lists the commonest).

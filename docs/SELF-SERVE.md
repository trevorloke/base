# Self-serve sign-up: how it works

For the owner who runs sign-ups, and for a developer who changes them.
Someone fills in the form at `https://base.win/start`, pays the one-time
setup fee on the payment page, and is given their own server and
workspace.

Four sections are written for the owner: **Before you open sign-ups**,
**The top of the Sign-ups page**, **If the release must be rolled back**,
and **A new customer's own address**. The rest says which code does what,
which settings turn it on, what moves a sign-up from one state to the
next, and what is kept where. Settings are named here, never given a
value.

Everything ships off. Nothing below happens on a server until its
settings say so. The control centre's sign-ups start as Off with every
limit at 0, and "Add addresses by themselves" starts off.

## Before you open sign-ups

Do these in order. Every change on the Sign-ups page takes a code from
your app, typed for that change.

1. **Settings on `base-win-hq`** (Render → `base-win-hq` → Environment).
   A paid sign-up needs all five:
   - `START_DESK`: turns the sign-up desk on.
   - `START_STRIPE_KEY`: base.win's own key for the payment page. A test
     key is enough for Preview. Open needs a live key.
   - `BASE_FORM_ORIGINS`: the pages that may send the form.
   - `BASE_TWO_STEP_KEY`: seals each new customer's first link.
   - `BASE_PLATFORM_PUBKEY`: the control centre's public key, copied
     from **base.win’s key**.

   One more is your choice: `START_NOTIFY_TO` (who is told of each
   sign-up, and of the waiting list). Set up HQ's email too. Without it
   nobody is emailed: a new customer gets each link on the progress page
   only, in the browser they paid in.
2. **The check that a person sent the form.** In Cloudflare, under
   Turnstile, add a widget for `base.win`, the site the form is on (not
   `hq.base.win`). On `base-win-hq`, put the widget's site key in
   `START_TURNSTILE_SITE_KEY` and its secret key in
   `START_TURNSTILE_SECRET`, then Save and deploy: both, or neither.
   With only one of them there is no check. Set both before Open. Most
   of the desk's other limits count by network address, and limits by
   network address do not stop someone with many addresses. With the
   check on, a form is taken only when Cloudflare says a person sent it.
3. **Settings on `base-platform`.** `PLATFORM_SIGNING_KEY` and
   `OPS_SECRET` (Render makes both), and `RENDER_API_KEY` (no ready
   server can be made without it). `CLOUDFLARE_DNS_TOKEN` and
   `CLOUDFLARE_ZONE_ID` are your choice: with both, the control centre
   can make each new customer's DNS record.
4. **HQ's card says the key matches.** On Campaigns, HQ's card has its
   Render address saved and shows no warning. Open HQ's page:
   **base.win sign-in** says **Ready**. If it says **Key in Render is
   wrong**, copy **base.win’s key** into `BASE_PLATFORM_PUBKEY` on
   `base-win-hq` again, then Save and deploy. With a wrong key, HQ
   refuses every call from the control centre.
5. **HQ's desk answers.** On **Sign-ups**, the box **HQ’s sign-up desk**
   says "Answering", and under it **Stripe: test key** or **Stripe: live
   key**, "Turnstile: on" (step 2) and "Email: on". A warning line in
   that box says what is wrong: do what it says.
6. **How HQ reads visitors' addresses.** After the release, read that
   box again. If it has a line that begins "HQ may be counting visitors
   by the wrong address", set `BASE_TRUSTED_PROXIES` on `base-win-hq` to
   the number the line gives, then Save and deploy. Do it before Open.
   The line goes once HQ's next answer has the two numbers the same.
   HQ counts each visitor's tries at the form, and each visitor's unpaid
   payment pages, by the visitor's address. Read from the wrong place,
   those limits fall on everyone at once, or on nobody. If `hq.base.win`
   has a proxy of its own in front of Render, the line says to add it to
   the number: set one more than the line gives. The line then stays,
   still giving the lower number, and that is expected.
7. **One ready server.** On **Render**, press **Make a ready server**
   (it can be pressed once **Check Render’s answers** has passed with
   Sample (staging) connected). On **Sign-ups**, wait until **Ready
   servers** shows it as **Ready**.
8. **Preview, with 1 a day and 1 in all.** On **Sign-ups**, choose
   **Preview: today’s link only**, set **New sign-ups a day** to 1 and
   **Self-serve organizations in all** to 1, and press **Save**. Preview
   is refused while `OPS_SECRET` is not set.
9. **A test sign-up.** Copy **Today’s preview link**, open it, and sign
   up as a customer would: fill in the form, pay, set the password, sign
   in. The link changes at midnight, Vancouver time.
   - The page still says "Sign-ups open soon": the desk is off, HQ has
     never heard from the control centre or last heard over 10 minutes
     ago, the link is not today's, or `BASE_FORM_ORIGINS` does not name
     the page.
   - The button says "Join the waiting list", not "Continue to payment":
     something a paid sign-up needs is missing. No ready server, a limit
     reached, every place held, sales paused, no payment key,
     `BASE_TWO_STEP_KEY` not set, or HQ last heard from the control
     centre over 2 minutes ago.
   - The top of the **Sign-ups** page says which of these it is, and
     what to do (see **The top of the Sign-ups page**).
   - With a test key the payment is a test, so the sign-up is held. On
     **Sign-ups**, under **Held for review at HQ**, press **Approve**.
     With a live key the card is really charged.
   - Under **Sign-ups given a server**, its card goes from "Given a
     server" to "Set up" to "Link sent". Then connect its address (see
     **A new customer's own address**) and wait for "Connected".
10. **Open.** The switch to Open needs one thing: HQ's desk has said, in
   the last 2 minutes, that its Stripe key is live. The box **HQ’s
   sign-up desk** then says **Stripe: live key**. Anything else and the
   page says "Nothing was changed". To take a paid sign-up once open,
   you also need a ready server that says **Ready**, and limits above
   what is already used: the test organization counts in **In all**
   until it is archived, and in **In the last day** for 24 hours. Choose
   **Open to anyone**, set the two limits (at most 10 a day and 25 in
   all), and press **Save**.
11. **Look at each new sign-up's name.** Once sign-ups are open, look at
    the name on each new card under **Sign-ups given a server**, and at
    its organization's name. The desk holds a paid sign-up for you when
    its name reads as a government, an election office, a bank, a
    sign-in page or a well-known company (**Held for review at HQ**).
    Some look-alike names pass with no hold, so the look is yours.

## The top of the Sign-ups page

In Preview or Open, when a new sign-up would not get a place, the top of
the **Sign-ups** page says so, with why and what to do
(`signup-claim.mjs` `waitlistWhy`, `pages/signups.mjs`). While Off the
top has no such line: the box **Now** says "Sign-ups are off."

- **"Nobody can sign up now: … The form at base.win/start says
  “Sign-ups open soon”."** The form shows no form. The reasons: HQ's
  sign-up desk is off; HQ has never taken what the control centre tells
  it; HQ still goes by Off, the last thing it took; no page is allowed
  to send HQ the form; Preview has no link today; or HQ hasn’t taken
  what the control centre told it in the last 10 minutes.
- After that last reason, one more line: **"After 10 minutes without
  word from this control centre, HQ’s desk keeps nothing sent from the
  form. While HQ’s server is up, it also closes the payment pages still
  open, a few a minute, as people visit the sign-up pages. A payment
  that still lands is kept as a paid sign-up."**
- **"Only someone with today’s preview link can sign up yet: …"** Open
  was chosen a moment ago, and HQ still goes by Preview.
- **"New sign-ups are going on the waitlist: … Nobody on the waitlist is
  charged. The waitlist holds 2,000 and takes 500 new in a day; past
  either, HQ keeps nothing from someone new."** The form's button says
  "Join the waiting list". The reasons: sales are paused; a limit is 0
  or reached; 6 sign-ups were given a server in the last hour; no ready
  server answered as ready; HQ still goes by none; every place open now
  is taken by a sign-up that has paid at HQ and has no link yet (paid,
  held for review, or being set up); HQ
  has no Stripe key, or a test key while Open; HQ can’t seal the first
  sign-in link; or HQ hasn’t taken what the control centre told it, or
  hasn’t answered it, in the last 2 minutes. Either of those says what
  comes 10 minutes after the last thing HQ took: nobody can sign up at
  all. While nobody can sign up, the line begins "Once somebody can,
  new sign-ups would go on the waitlist".
- **"New sign-ups may be going on the waitlist: every place open now is
  taken if each payment page open at HQ still holds one. …"** An unpaid
  payment page holds a place for its first 10 minutes, and HQ's count of
  them does not say how long each has been open. So the page says "may".
- **"HQ didn’t take the last thing this control centre told it …"**
  Nothing is wrong for a new sign-up yet. The line says what comes if
  the next tries fail too: the waitlist 2 minutes after the last thing
  HQ took, and nobody able to sign up 10 minutes after it.

An HQ on a release from before these numbers says nothing of how the
control centre's call reached it, and the page can tell. For such an HQ
the lines leave out the 10 minutes and what the waitlist holds, never
say nobody can sign up for that reason, and count a sign-up on its
payment page among those that take a place: that desk has no such end,
and holds a place for as long as a payment page is open.

The box **HQ’s sign-up desk** says "Answering" or "Not answering", then
"Stripe:", "Turnstile:" and "Email:", then what HQ holds: "At HQ: … paid,
without their link yet · … held for review · … with a problem · … on the
waitlist". Its warning lines name the setting to set on `base-win-hq`:
`BASE_TWO_STEP_KEY`, `BASE_FORM_ORIGINS`, or `BASE_TRUSTED_PROXIES`.

Under the cards, when a card offers **New link**, one line says how a
new link reaches the person who signed up. With "Email: on", HQ emails
each new link, and the progress page shows it too unless that page
handed over a link before while HQ could email: then the email is the
only way. With "Email: off", a new link is not emailed and shows only
on the progress page, in the browser they paid in. For an HQ on a
release from before this one the line says so: it emails only a
sign-up's first link, so a new link shows only on the progress page.
The same words come back after the press.

## If the release must be rolled back

For when HQ's release has to be taken back after sign-ups have opened.
HQ is rolled back as any service is (`docs/ROLLBACK.md`, step 1). Do the
steps here first, in order.

**What HQ is like afterwards.** The release before the first one with
sign-ups has no sign-up desk at all. While HQ runs a release that old:

- The form says "Sign-ups open soon". A progress page cannot reach the
  desk, and says so.
- The control centre's calls to the desk are refused, and the box
  **HQ’s sign-up desk** says so. No sign-up is given a server, and no
  link is taken from the control centre or handed to anyone.
- An **Approve** or **Refuse** pressed meanwhile is kept by the control
  centre, and sent once HQ has a desk again.
- Do not press **New link**. The customer's server makes a new link and
  the earlier one stops working, and HQ cannot take the new one.
- Every sign-up stays in HQ's database as it was. Nothing there is
  removed on its usual times until HQ runs a release with the desk
  again.

1. **Off first.** On **Sign-ups**, choose **Off** and press **Save**,
   while HQ is still on this release. In the box **Now**, wait until
   **HQ was told** says "Off" with no "but HQ didn’t take it" after it.
   That comes within 15 seconds; after a try HQ did not take, the next
   is a minute later. From then the form says "Sign-ups open soon" and
   takes nothing. Count the 31 minutes of step 2 from then.
2. **Leave both running, and wait 31 minutes.** While Off, the control
   centre tells HQ "off" once a minute, and each time HQ closes up to 5
   of the payment pages still open, the oldest first. No payment page
   stays open at Stripe longer than 31 minutes, closed by HQ or not. A
   payment that lands before its page is closed is kept as a paid
   sign-up: the box **HQ’s sign-up desk** counts it under "paid, without
   their link yet" or "held for review". While the first of those
   numbers is not 0, the box also says "Someone has paid and is waiting
   at HQ. No server is given while sign-ups are off or sales are
   paused."
3. **Let the set-ups under way finish.** A sign-up already given a
   server goes on being set up while Off. Under **Sign-ups given a
   server**, wait until no card says "Given a server: setting it up" or
   "Set up: sending the link to HQ". A card that stays there says what
   it waits on: count it in step 5.
4. **Find every payment.** In Stripe, list the payments since sign-ups
   opened whose payment page was for "base.win setup". Each page's line
   says "One-time setup of `<name>`.base.win", so it names the address.
   Find each one here by that address:
   - a card under **Sign-ups given a server**, or under **Held for
     review at HQ**;
   - with no card, a notice sent to `START_NOTIFY_TO`, where that is
     set, with the subject "Sign-up paid: `<name>`.base.win". It has
     paid and was given no server.

   The numbers in HQ's box carry no names, and they overlap the cards.
   A sign-up being set up is counted under "paid, without their link
   yet" and has a card. One whose set-up stopped is counted under "with
   a problem" and has a card. One you refused has a payment too, which
   you refunded. Note any payment you cannot find.
5. **Decide for each one that has paid and has no link.** That is each
   one counted under "paid, without their link yet", "held for review"
   or "with a problem", and each payment you could not find. While HQ
   runs a release with no desk, none of them can be given a server or a
   link. Either refund it in Stripe, or keep its payment and set it up
   once HQ runs a release with the desk again: its row waits in HQ's
   database. Nothing tells the person which it is. The control centre
   holds no email address; Stripe's payment has the one they gave.
6. **Only now roll HQ back** (`docs/ROLLBACK.md`, step 1).
7. **Look at Stripe once more,** 31 minutes or more after HQ took "Off"
   in step 1, for a payment that came late. Treat it as in steps 4
   and 5.

If the control centre itself stops before step 1: HQ offers the waiting
list from 2 minutes after the last thing it took, and shows "Sign-ups
open soon" from 10 minutes after it. From then HQ closes the payment
pages still open by itself: one pass a minute, up to 5 pages a pass,
while anyone visits the sign-up pages. An HQ server that has just
started makes no pass in its first minute, so a control centre that is
back is heard first. A payment that still lands is kept as a paid
sign-up. Do steps 4 and 5 once the control centre is back.

What this does not cover: once HQ runs a release from before this one,
none of the above happens by itself. No payment page is closed, and no
late payment is noticed. That is why Off comes before the rollback, and
why Stripe is looked at twice.

## The four parts

| Part | Where it runs | Code | What it does |
|---|---|---|---|
| **The form** | `https://base.win/start` (static pages) | `apps/front/start/index.html`, `apps/front/start/status/index.html` | Shows the form and the progress page. Asks the sign-up desk across sites, with no cookie either way |
| **The sign-up desk** | base.win's own server, `hq.base.win` (`base-win-hq`) | `server/ext/start/` | Checks the form, holds the chosen address, opens the payment page, asks Stripe what became of it, keeps the applicant's details, and hands over the first sign-in link |
| **The control centre** | `ops.base.win` (`base-platform`) | `apps/platform/pool.mjs`, `signup-runner.mjs`, `signup-claim.mjs`, `signup-routes.mjs`, `signup-address.mjs`, `sign.mjs`, `signed-post.mjs`, `dns-api.mjs` | Makes ready servers ahead of time, gives one to each paid sign-up, sends its set-up, connects its own address when that is turned on, and watches until that address answers |
| **The new server** | a ready server, then `https://<name>.base.win` | `server/routes/bootstrap.js`, `server/lib/adopted.js`, `server/lib/setup.js`, `server/lib/kindstart.js` | Takes one signed set-up: its address, name and place, the workspace, the first manager, and a link to choose a password |

Who calls whom:

- The form calls the desk (`/start/api/*`). Nothing else.
- The control centre calls the desk (`/start/api/ops/*`) and the ready
  server (`/api/ops/bootstrap`), each call signed.
- The desk never calls the control centre, and no server ever does. The
  desk learns what to offer from what the control centre last told it.
- With "Add addresses by themselves" on, the control centre also asks
  Cloudflare and Render, for a new sign-up's own address and nothing
  else.

```
 base.win/start       the desk (HQ)          control centre       a ready server
      |                    |                       |                    |
      |- GET  config ----->|<- POST ops/state -----|  every 15 s        |
      |- POST signup ----->|                       |                    |
      |<- payment page ----|                       |                    |
      |    ... pays ...    |                       |                    |
      |- GET  status ----->|  asks Stripe          |                    |
      |                    |<- POST ops/paid ------|                    |
      |                    |-- the paid sign-up -->|  claim: rows only  |
      |                    |                       |- POST bootstrap -->|
      |                    |                       |<- the link --------|
      |                    |<- POST ops/report ----|  (claimed, link)   |
      |- POST link ------->|                       |                    |
      |<- the link, once --|                       |- GET /api/health ->|
      |                    |<- POST ops/report ----|  (live)            |
```

## From the form to live

1. **A ready server exists.** An operator presses **Make a ready
   server** on the control centre's Render page, with a code typed for
   it (`pool.mjs` `startPoolMake`). It is a `campaigns` row of kind
   `pool`, named `pool-` and six letters or digits, made by Make it in
   Render's own steps. Its settings are `poolSettings()` in
   `render-guard.mjs`: production, base.win's brand and key, and
   `BOOTSTRAP_FROM`. It holds no address, place, time zone or name.
2. **The control centre says the desk may sell.** Every 15 seconds the
   runner (`signup-runner.mjs`) works out how many sign-ups can be taken
   now and posts it to the desk at `/start/api/ops/state`: the mode,
   the number, whether sales are paused, in Preview a hash of today's
   code, every campaign name already in use, and any approval or refusal
   pressed on the Sign-ups page. With "Add addresses by themselves" on,
   the names that already have a DNS record under base.win go with the
   names in use. While Off it tells the desk only "off", at most once a
   minute. When the number is none, sales are paused or the mode is off,
   the desk closes the payment pages still open, up to 5 a call, the
   oldest first (`ops.js` `closeOpenPages`); a payment that landed first
   is kept as paid.
3. **The form asks what is on offer.** `GET /start/api/config`. Unless
   the answer has `open: true`, the page keeps showing "Sign-ups open
   soon".
4. **The form is sent.** `POST /start/api/signup`. The desk checks every
   field (`rules.js` `checkSignup`), turns the form away if this network
   address is over its tries, asks whether a person sent it where that
   check is on, and, where a place is on offer, checks the address is
   free (no sign-up holds it, the control centre does not list it, DNS
   has no record for it). Only then is the try counted. An address
   base.win keeps for itself is refused with "That address is reserved.
   Try another." (`rules.js` `slugProblem`): a name on its lists
   (`RESERVED`), one that starts like a ready server's name or
   base.win's own (`RESERVED_STARTS`), or one whose first or last word
   names one of base.win's own servers or pages (`RESERVED_WORDS`), read
   also with its numbers as the letters they stand for. Then the place
   is taken in one locked step
   (`store.js` `takePlace`): one sign-up at a time, the desk looks again
   at what it offers, at how many payment pages were opened in the last
   hour, at how many unpaid ones this network address has open, and at
   the address, and saves the row as `checkout`. Only then is a payment
   page opened (`stripe.js` `openCheckout`). The answer carries the
   sign-up's id and two tokens, `t` and `k`. The browser keeps them; the
   desk keeps only their SHA-256. With no place free the row goes on
   the waiting list instead, with nothing charged; **Limits, caps and
   the breaker** has what the list takes.
5. **The applicant pays.** Stripe hosts the payment page and sends the
   browser back to `/start/status/`. No webhook is used. The desk asks
   Stripe itself: when the progress page polls (`routes.js`, at most
   once in 5 seconds per sign-up), and when the control centre asks for
   paid sign-ups (`ops.js` `sweep`, for a page nobody has asked about
   for a minute).
6. **Paid, or held.** A paid row becomes `paid`, or `review` when
   `rules.js` `reviewWhy` says a person looks first: the card's risk is
   anything but normal, the payment was a test, the address or the
   organization's name reads as one of `REVIEW_WORDS` (`reviewHits`
   says how a name is read), or a word of the organization's name mixes
   two alphabets.
7. **A ready server is claimed.** The runner posts
   `/start/api/ops/paid`; the desk hands out the oldest paid sign-ups as
   `claiming`. A name that cannot be a campaign's short name here, or
   that the DNS client keeps for base.win so its own address could never
   be made (`signup-claim.mjs` `nameFree`, `DNS_KEPT`), is given no
   server: it goes back to the desk as a problem, "name taken". For at
   most one a round, `signup-claim.mjs` `claim()` gives it the oldest
   ready server, in one transaction, in the control centre's own
   database: a new client campaign named for the chosen address takes
   the ready server's Render address, Render's two ids and its pinned
   instance; the ready server's row is archived; a `selfserve` row is
   written. Render is not asked anything. The place just given is no
   longer free: in the same round the desk is told the lower number,
   and the sign-up's set-up waits until the desk has taken a number
   worked out after the claim. Its card says "waiting until HQ has
   taken the new number of places".
8. **The server is set up.** The runner posts the signed set-up to the
   server's Render address, `POST /api/ops/bootstrap`
   (`routes/bootstrap.js`, v2). The server saves its address, name and
   place, makes the workspace and its first manager, and answers with a
   link to choose a password. The link works once, for 7 days.
9. **The link goes to the desk.** The runner posts
   `/start/api/ops/report` with `state: claimed` and the link. The desk
   seals it (`store.js` `seal`), and emails it to the applicant when
   this server can send email (`mail.js` `sendReady`). The same link
   reported again hands nothing over again and sends nothing. A
   different link
   (**New link**) takes its place and is emailed too: that email's
   subject is "A new link for your base.win workspace", and it says the
   new link replaces the earlier one. The control centre keeps no link.
10. **The applicant sets a password.** The progress page shows **Set
    your password**. Pressing it posts `/start/api/link` with `id`, `t`
    and `k`; only the browser that signed up holds `k`. The desk hands
    each link over once. Where it emails links too, the page then
    removes its notes of the sign-up from the browser (**What is kept
    where** has what stays). Opened again, the page says "Your link to
    set a password was handed over in this browser. If you still need
    it, use the link we emailed you." Where the desk cannot email, the
    page keeps its notes, and a new link shows there.
11. **Its own address.** `<name>.base.win` is connected by a press
    (**Add its address** on the new campaign's Render page) or, when an
    operator has turned it on, by itself. Both are in **A new customer's
    own address**, below.
12. **Live.** The runner asks `https://<name>.base.win/api/health` once
    a minute. When it answers from the same instance, the runner posts
    `state: live`, and the progress page shows **Sign in**.

Until step 12, the first link opens the workspace at the server's Render
address when `signup_settings.temp_link` is true (the default), and at
`<name>.base.win` when it is false.

**After a restart of the control centre.** A sign-up's details are held
in the runner's memory only. For each sign-up it is part-way through,
the runner asks the desk where it stands, six a round, in the same call
that asks for paid sign-ups (`want`). One the desk still waits on comes
back with its details, and its set-up carries on. One whose link the
desk already holds is done, with no second set-up. An older HQ cannot
answer that. Its card then says "Its details are gone since this control
centre restarted, and HQ as it runs now can’t send them again, so its
set-up can’t go on yet. You can refund it in Stripe’s dashboard, or wait
for HQ’s next release: HQ then sends them again, and its set-up can go
on."

**A set-up that stopped.** The desk is told `problem`. If the desk does
not take that, it is told again a minute on, whatever the mode, until it
has it or answers that it takes no problem for that sign-up now.

## A new customer's own address

A new customer's server first answers at a temporary address: its Render
address. Its own address, `<name>.base.win`, needs two things:

- a DNS record in Cloudflare: a CNAME named `<name>`, pointing at that
  server's own Render address, set to **DNS only**;
- the address added to that server's own service in Render, which then
  checks it and makes its certificate.

There are two ways to do both. Until the address is connected, the
customer signs in and works at the temporary address, as long as **Send
the first link to the server’s Render address until its own address is
connected** is ticked on the Sign-ups page. It ships ticked.

### By a press: Add its address

On the new campaign's Render page, press **Add its address**. The next
page says what will happen and asks for a code from your app.

- With `CLOUDFLARE_DNS_TOKEN` and `CLOUDFLARE_ZONE_ID` both set on
  `base-platform`, the press first asks Render to add the address
  (`render-routes.mjs`). Only once Render's own list for that service
  shows the address does it make the DNS record (`dns-api.mjs`
  `ensureCname`). If Render refuses the address, no record is made. If
  the same record is there already, it carries on. If the name has any
  other record, no record is made or changed: Render has the address,
  and the log says "Render has the address. Its DNS record wasn’t made:
  the name already has a DNS record that points somewhere else".
- Without them, the press asks Render to add the address, and you add
  the DNS record in Cloudflare by hand. The sign-up's card on the
  Sign-ups page gives the line to add: the name, CNAME, and the server's
  Render address.

Once Render lists the address, the same button says **Check the address
again**. Like every Render change, it is two lines on **Log**: first
what Render was asked (with the two Cloudflare settings: "Asked Render
to add `<name>.base.win`, then make its DNS record in Cloudflare"), then
what became of it. One change runs at a time on a campaign, 6 an hour on
a campaign and 30 a day in all.

### By itself: "Add addresses by themselves"

It ships off, and a start of the control centre never turns it on. An
operator turns it on: on **Sign-ups**, in the box **Now**, the line "Add
addresses by themselves" has a code field and the button **Turn it on**.
The same place has **Turn it off**. Each is on **Log**.

It can be turned on only where it can work: `CLOUDFLARE_DNS_TOKEN` and
`CLOUDFLARE_ZONE_ID` both set, and `RENDER_API_KEY` set. Otherwise the
line says "Cloudflare isn’t set up here" or "Render isn’t connected
here", and each address is added by hand.

**What it does, step by step** (`signup-address.mjs`, and step 7 of a
round in `signup-runner.mjs`). For one sign-up, once its link has been
sent:

1. It checks the control centre's own rows. The campaign is a self-serve
   one, not archived. Its link went out and its address is not connected
   yet. Its server was given in the last 24 hours. Its address is
   exactly its own name at base.win, and not a name base.win keeps for
   itself.
2. It checks the hour's limit, before anything is asked of anyone.
3. It reads the campaign's service from Render and checks it is this
   campaign's, the way every Render change does.
4. It looks whether Render already lists the address on that service.
   If not, it writes "Asked Render to add the sign-up’s address" on the
   log and asks Render to add it, then reads Render's list again. If
   Render refuses the address, no DNS record is made and the address
   needs you.
5. Only once Render's list shows the address, it writes "Asked
   Cloudflare for a sign-up’s DNS record" on the log, then makes the
   record, only when nothing is at that name. If the same record is
   there already, it carries on.
6. It asks Render to check the address, again and again, until Render
   has confirmed it.
7. The runner's watch (step 12 above) sees `<name>.base.win` answer from
   the customer's own server. The card says "Connected", and HQ is told
   it is live.

On the sign-up's card, the line **Address** says where this has got to:
"Connecting: adding its address in Render, then making its DNS record",
then "Connecting: DNS record made, Render checking", then "Connecting:
Render has confirmed it, waiting for it to answer", then "Connected".

While it is on and sign-ups are in Preview or Open, the control centre
also reads which names have a DNS record under base.win, and tells HQ
those names are taken.

Turned off part-way, nothing more is asked of Cloudflare or Render: the
switch and the two Cloudflare settings are read again right before every
call out.

**Its limits.**

| What | Number | Where |
|---|---|---|
| Sign-ups worked on in one round | 6. A round is every 15 seconds. The address step comes last in the round, and takes no new sign-up once 20 seconds have gone by or once one try has failed | `ADDRESS_A_ROUND`, `ADDRESS_ROUND_MS` in `signup-runner.mjs` |
| Sign-ups whose address is begun in one hour | 6. A seventh waits a minute, then is looked at again. A sign-up's own later tries and Render's checks are not counted. It is counted from the log, so it holds across a restart | `ADDS_AN_HOUR`, `FULL_S` in `signup-address.mjs` |
| Between two steps on one sign-up | at least 30 seconds, and one step at a time | `EVERY_S`, `HELD_S` |
| Tries that fail, for one sign-up | 10 in all. The tenth needs you. A try that goes through never sets the count back | `ADDRESS_TRIES` |
| Waits between failed tries | 30 seconds, 30 seconds, then 1, 2, 5, 10, 10, 15 and 15 minutes: about an hour in all | `ADDRESS_WAITS_S` |
| Render asked to check an address it lists | every 30 seconds for the first 30 minutes, then every 5 minutes | `addressStep` in `signup-runner.mjs` |
| How long it goes on | 24 hours from when the server was given. After that it needs you | `FRESH_SQL` |
| The names with a DNS record, read again | every 10 minutes; a minute after a read that failed | `ZONE_MS` |

A try fails when Cloudflare did not answer or refused, when Render did
not answer or was asked too often just then, when Render's list does not
show the address yet, when Render could not confirm the service, or when
Render no longer lists the address. A check by Render that did not go
through is tried again on its time and is not counted.

**When an address "needs you".** The sign-up's card says "Link sent: its
own address isn’t connected", and under it "Address: Needs you:" with
the reason. It comes to that:

- at once, when Render refuses the address ("Render refused the address,
  so no DNS record was made for it"), when the name already has a DNS
  record that points somewhere else, or when it is a name base.win keeps
  for itself;
- after the tenth failed try;
- 24 hours after the server was given, with the address not added, or
  added but not confirmed by Render.

Sales are **not** paused for it, and HQ is not told of a problem. The
customer has their link and their server, and keeps working at the
temporary address, as above. The log has one line: "A sign-up’s address
needs a person". The address is still watched: once a person has
connected it, the card says "Connected" here too.

A sign-up given its server more than 24 hours before this was turned on
is never begun. Its card keeps the line that says how to add its address
by hand.

**Try the address again.** The card has this button, with a code field.
It puts the sign-up back to waiting for its address, from its first try
and with a new 24 hours. It can be pressed once for a sign-up, and only
while "Add addresses by themselves" is on. After that the address is
added by hand: press **Add its address** on the campaign's Render page.

**What it never does.** It never changes or deletes a record that is
already there. Cloudflare can be asked three things and no more: two
reads, and one new record (`DNS_CALLS` in `dns-api.mjs`). The one record
it can make is a CNAME for a campaign's own name, pointing at that
campaign's own Render address, DNS only, only where nothing is at the
name, and only for an address Render lists on that campaign's own
service.

**If a customer's server is ever deleted.** Nothing here removes a DNS
record, and **Archive** only puts the campaign away on the control
centre's own page. The campaign's page says so beside **Archive**:
"Before you delete a campaign’s server in Render, remove its address
there and delete its DNS record." So remove the address in Render, and
delete that customer's record in Cloudflare by hand: the CNAME named for
them. Until you do, the record stays.

## Switches, by name

### On base.win's own server (`base-win-hq`)

Read by `server/ext/start/`. On every other server the desk's tables are
made and stay empty.

| Setting | What it does | Unset |
|---|---|---|
| `START_DESK` | `on` turns the desk on (`store.js` `deskOn`). Read at every request. Never on the demo, whatever it says | Every address under `/start/api` answers 404, the control centre's calls too |
| `START_STRIPE_KEY` | base.win's own key for the payment page (`stripe.js`): a key that may make Checkout Sessions and read PaymentIntents and Charges. Never a campaign's payment key | `keyMode()` is null: a sign-up goes on the waitlist and nothing is charged. A test key takes payments in Preview only; Open needs a live key. On staging only a test key is used: any other is held, and reads as no key (`lib/sandbox.js`) |
| `START_TURNSTILE_SITE_KEY`, `START_TURNSTILE_SECRET` | Both set: the form shows the check that a person sent it, and the desk verifies it (`outside.js`). A form with no answer from that check, or one it does not confirm, is not taken | Either missing: no box on the form, and nothing is asked |
| `START_NOTIFY_TO` | Who is told when a sign-up is paid, held for review, set up or stopped (`mail.js` `tellOwner`): at most five addresses. The notice has the address, the organization's name, its kind and its state, and nothing of the applicant's. The same addresses hear of the waiting list: once it holds more than 10, and once it is full (`tellOwnerOfList`), one notice of each kind a day at most | Nobody is told |
| `BASE_TRUSTED_PROXIES` | How many proxies stand in front of this server: a visitor's address is read that many entries from the end of the list the proxies add (`lib/guard.js` `trustedProxies`, `clientIp`). The desk counts tries at the form and unpaid payment pages by that address. The desk tells the control centre how many entries its own call came with and how many are trusted; the Sign-ups page warns when the two differ | 1 |
| `BASE_FORM_ORIGINS` | The pages that may send the form and read the answer (`ext/site/forms.js` `formOrigins`). Each origin is named exactly: never `*`, never with credentials | No page can read an answer, a post gets 403, and the gate says waitlist |
| `BASE_TWO_STEP_KEY` | Seals the first sign-in link (`store.js` `seal`). The first value seals; any value opens | A sign-up goes on the waitlist. A `claimed` report gets 503 |
| `BASE_PLATFORM_PUBKEY` | Checks the control centre's signed calls | Every call to `/start/api/ops/*` gets 401 |
| `BASE_OWN_URL`, or Render's `RENDER_EXTERNAL_URL` | This server's own address, the audience a token must name (`lib/entry.js` `ownOrigin`) | Every signed call gets 401 |

Emails go only where `lib/notify.js` `emailConfigured()` is true.
`STRIPE_API_BASE` stands in for Stripe in tests.

### On a ready server, and the new server it becomes

| Setting | What it does | Unset |
|---|---|---|
| `BOOTSTRAP_FROM` | `platform`, with `BASE_PLATFORM_PUBKEY` set, makes `lib/setup.js` `bootstrapMode()` say `signed`: the first set-up is taken only when signed by base.win. `/api/health` says so in `bootstrap`, to a caller at the server's own address | A call with `X-Base-Token` gets 404. The address then takes the first sign-up worker's set-up (`apps/signup-worker`) only where `BOOTSTRAP_SECRET` is set, and is 404 otherwise |
| `BASE_PLATFORM_PUBKEY` | base.win's public key: checks the set-up's token, and keeps first-run sign-up closed (`setupOpen`) | Not a ready server |
| `BASE_PUBLIC_URL`, `BASE_ORG_NAME`, `BASE_TZ`, `BASE_CITY`, `BASE_PROVINCE`, `BASE_JURISDICTION` | A ready server is made without them. The set-up saves them in the server's own database and the process takes them at once (`lib/adopted.js`). A value set in Render always wins | Unset in Render: taken from `server_settings` at the set-up, at every start, and every minute on a ready server (`keepAdopting`) |

### On the control centre (`base-platform`)

Sign-ups are switched in the database, not in a setting: the one row of
`signup_settings`, changed on the **Sign-ups** page (`/signups`). Every
change there takes a code typed for it and is on **Log**.

| Switch | What it does | As it ships |
|---|---|---|
| `signup_settings.mode` | `off`, `preview` (only someone with today's link) or `open`. Open is refused unless the desk said, in the last 2 minutes, that its Stripe key is live (`OPEN_NEEDS_MS`) | `off`: the desk is told only "off", at most once a minute. It is still asked once a minute, for no paid sign-up (a limit of 0): the desk looks at its unpaid payment pages then, so a late payment is noticed. No server is claimed |
| `signup_settings.per_day`, `total` | New sign-ups a day (0 to 10), and self-serve organizations in all (0 to 25) | 0 and 0 |
| `signup_settings.temp_link` | Whether the first link opens at the server's Render address until its own address is connected | true |
| `signup_settings.auto_address` | "Add addresses by themselves": whether a new sign-up's own address is added with no press. Changed only by **Turn it on** and **Turn it off**, each with a code | false. At each start, an "on" that the log has nobody choosing is turned off (`db.sql`) |
| `signup_settings.breaker_at`, `resumed_at` | Sales paused, and the last **Resume sales** | Not paused |
| `PLATFORM_SIGNING_KEY` | Signs every call (`sign.mjs`). The first value signs | No call can be signed: the page says so |
| `OPS_SECRET` | Keys today's preview code (`signup-claim.mjs` `previewCode`) | Too short (`SETUP_CODE_MIN`): Preview is refused |
| HQ's Render address, saved on HQ's card | Where the desk is called | The runner's calls stop at `no-address` |
| `RENDER_API_KEY` | Needed to make a ready server, for **Add its address**, and for "Add addresses by themselves". The runner never has the Render client | No Render page: ready servers cannot be made, and "Add addresses by themselves" cannot be turned on |
| `CLOUDFLARE_DNS_TOKEN`, `CLOUDFLARE_ZONE_ID` | Both set: **Add its address** also makes the DNS record, and "Add addresses by themselves" can be turned on. `cfg()` never returns the token; only `dns-api.mjs` reads it | Nothing is asked of Cloudflare; each record is added by hand |
| `OPS_ALLOW_LOCAL`, `OPS_DNS_API` | Tests only | |

`signup_settings` also has `keep` and `refill`. No code reads them.

`base.win/start` has no settings. Its pages name the desk's address,
`https://hq.base.win/start/api`, in their own script.

## Signed calls: the token

`server/lib/platformtoken.js` says the format and checks it;
`apps/platform/sign.mjs` makes it. One token is for one request, lasts a
minute and works once.

```
token = prefix + P + "." + S
P     = base64url of the payload as compact JSON: the ten keys below, in order
S     = base64url Ed25519 signature over the ASCII of prefix + P
```

| Prefix | For |
|---|---|
| `bw-boot.v1.` | a ready server's first set-up (`POST /api/ops/bootstrap`) |
| `bw-ops.v1.` | the control centre's calls to the desk (`/start/api/ops/*`) |

The token travels in the `X-Base-Token` header, never in
`Authorization`.

| Key | What |
|---|---|
| `v` | 1 |
| `kid` | which key signed it: the first 8 hex of SHA-256 of the public key |
| `aud` | the receiving server's own origin |
| `iat` | when it was made, in unix seconds |
| `exp` | `iat` + 60 (`LIFE_S`) |
| `nonce` | 16 random bytes as 22 base64url characters |
| `m` | the method, in capitals |
| `p` | the path, without the query |
| `q` | the raw query without its `?`, or `""` |
| `b` | base64url SHA-256 of the exact body bytes |

The control centre signs with the first value of
`PLATFORM_SIGNING_KEY`. The receiver checks with
`BASE_PLATFORM_PUBKEY`, which may hold two keys while the key is being
changed.

What `verifyPlatformToken` checks, in order: the token's length; the
prefix the route takes; the token's shape; that the payload is compact
JSON with exactly the ten keys in order; that `kid` names a key this
server holds; the signature; then `aud`, the method, the path, the query
and the body hash against the request as it came; the times (a life of
at most `LIFE_MAX` seconds, and `SKEW` seconds either side of the
clock); and the nonce's shape. Then `useNonce` saves the nonce in
`platform_nonces`: the first use is true, any later one false. A route
answers every failure the same way, with 401. On the set-up route each
one also counts toward 20 tries from one address in 15 minutes, then
429.

**The test vector.** `server/test/platform-token-vector.json` holds a
signing key made up for tests, its public key and `kid`, and three cases
(`boot`, `ops`, `ops-get`): each with its request, clock, nonce, payload
and token. Two tests hold the two sides to it byte for byte:

- `server/test/platform-token.test.js`: the server's check takes each
  token, and refuses each single change with its own reason.
- `apps/platform/test/sign.test.mjs`: the control centre's signer makes
  each token exactly. It reads the vector as a file and imports nothing
  of the server's.

`server/test/platform-token-sign.js` is the tests' own signer, which
made the file. It shares no code with the server's check.

Change nothing in the format without changing the vector.

How a call goes out (`signed-post.mjs` `signedCall`): https only, to a
public address checked when the connection is made, no redirect
followed, 20 seconds in all (`TIMEOUT_MS`), and a JSON answer of at most
64 KB (`MAX_ANSWER`). The token and the body are never logged.

## The states of a sign-up

### At the desk: `start_signups.state`

| State | Meaning | Holds the address |
|---|---|---|
| `waitlist` | On the waiting list: signed up while no place was free. Nothing was charged, and no phone number is kept | no |
| `checkout` | Sent to the payment page. It holds a place for its first 10 minutes (`HOLD_MS`) | yes |
| `paid` | Paid; waiting for a server | yes |
| `review` | Paid, and held for a person to look at (`review_why` says why) | yes |
| `claiming` | Handed to the control centre | yes |
| `claimed` | Its server is set up; the link is here, sealed | yes |
| `live` | `<name>.base.win` answers | yes |
| `problem` | Setting up stopped; a person looks at it | yes |
| `expired` | The payment page expired unpaid | no |
| `cancelled` | The payment page was closed unpaid: the applicant left it, or the desk closed it. Stripe says it is closed | no |
| `refused` | The owner said no. Any link the desk held for it is dropped | no |

One sign-up at a time holds an address: the unique index
`start_signups_slug_held`.

What moves it:

| From | To | What does it |
|---|---|---|
| (new) | `waitlist` | `POST /start/api/signup` while the gate says waitlist, or when 60 payment pages were opened in the last hour (`PAGES_HOUR_MAX`). The same email again takes the place of its earlier row. Nothing is kept once the list holds 2,000 rows (`WAITLIST_MAX`), or has taken 500 new rows in the last day (`LIST_DAY_MAX`) |
| (new) | `checkout` | `POST /start/api/signup`: the row, in one locked step (`store.js` `takePlace`), then the payment page. Nothing is kept when this network address already has two unpaid payment pages open (`OPEN_PAGES_MAX`) |
| `checkout` | `paid` or `review` | `store.js` `refresh`: Stripe says the page is complete and paid |
| `checkout` | `expired` | `refresh`: Stripe says expired; or no payment page was ever opened and a minute has passed; or Stripe has no record of the page 45 minutes or more after it was made (`STUCK_MS`) |
| `checkout` | `cancelled` | `closeCheckout`, once Stripe says the page is closed: `POST /start/api/cancel`; the same browser signing up again with its earlier sign-up still unpaid; the control centre saying off, paused or no place (`ops.js` `closeOpenPages`, up to 5 a call); or the desk hearing nothing from the control centre for over 10 minutes (`store.js` `closeWhenQuiet`, one pass a minute, up to 5 a pass). A payment that went through anyway becomes `paid` |
| `review` | `paid` or `refused` | `approve` or `refuse` in `POST /start/api/ops/state` (pressed on the Sign-ups page). One in both lists is refused |
| `problem` | `refused` | `refuse` in `POST /start/api/ops/state`. The desk takes it; no button on the Sign-ups page sends it yet |
| `paid` | `claiming` | `POST /start/api/ops/paid` hands it out. It is handed out again until it is reported |
| `paid`, `claiming`, `claimed`, `live`, `problem` | `claimed` | `POST /start/api/ops/report` with a link. One already live stays `live` and gets the new link |
| `claiming`, `claimed`, `live`, `problem` | `live` | report `live` |
| `paid`, `claiming`, `claimed`, `problem` | `problem` | report `problem` |

A report from any other state gets 409 (`ops.js` `FROM`).

The progress page shows four steps (`words.js` `steps`): Payment
received, Your own server, Your workspace is set up, and the address
connected. `routes.js` `stepOf` counts them from `paid_at`, `claimed_at`
and `live_at`.

### What the desk offers: the gate

`store.js` `gate()` answers each new sign-up from `start_state`, the one
row the control centre's last `ops/state` call wrote:

| Mode | When |
|---|---|
| `closed` | The desk is off; the control centre has never said; it said `off`; what it said is over 10 minutes old (`STATE_GONE_MS`); or it said `preview` and this is not today's code |
| `waitlist` | `preview` or `open`, but something a paid sign-up needs is missing: what was said is over 2 minutes old (`STATE_FRESH_MS`), sales are paused, no place is free, no payment key (or a test key while open), no page may send the form, or nothing to seal the link with |
| `preview` | `preview`, with its code, and a live or test key |
| `open` | `open`, with a live key |

A place is free while `capacity` is more than the sign-ups in `paid`,
`review` or `claiming`, and those in `checkout` whose payment page was
made in the last 10 minutes (`holdingCount`, `HOLD_MS`). After that the
place can go to someone else; the page stays open, and a payment made on
it later is still taken as paid.

Closed for over 10 minutes of quiet, the desk also closes the payment
pages still open, whatever it was last told (`closeWhenQuiet`). The next
`ops/state` call opens it again at once.

### On the control centre: `selfserve.state`

A row is written only when a ready server is claimed.

| State | Meaning |
|---|---|
| `claimed` | Given a server; its set-up is due |
| `bootstrapped` | Set up; the link is being sent to the desk |
| `reported` | The desk has the link; waiting for its own address |
| `live` | Its own address answers from its server, and the desk knows |
| `needs_person` | Its set-up stopped. Or, with `address_problem` set, its set-up is done and its link sent, and only its address needs a person |

| From | To | What does it |
|---|---|---|
| (none) | `claimed` | `signup-claim.mjs` `claim()` |
| `claimed` | `bootstrapped` | The server answered the set-up with a link |
| `bootstrapped` | `reported` | The desk took the `claimed` report. Or the server says its first manager has already set a password: the link reached them, and nothing is sent |
| `reported`, or `needs_person` for its address | `live` | `<name>.base.win/api/health` answers with the pinned instance (`live_at`), and the desk took the `live` report |
| `claimed`, `bootstrapped` | `needs_person` | The server refused the set-up (400 or 409); or a set-up or a report failed more times than `BACKOFF_S` has waits. The desk is told `problem` |
| `reported` | `needs_person`, with `address_problem` | "Add addresses by themselves" could not add its address. The desk is told nothing |
| `needs_person` for its set-up | `claimed` | **Try again** on the Sign-ups page: from its first try |
| `needs_person` for its address | `reported` | **Try the address again** on the Sign-ups page: once for a sign-up |

**New link** on the Sign-ups page sends the same set-up again, with the
same request id, for a sign-up that is `reported` or `live`, or whose
address alone needs a person. It works only while this process still
holds the sign-up's details. The new link goes to the desk. Where the
desk can send email it emails the link, and that is the only way it
reaches someone whose progress page has already handed a link over.
Where the desk cannot email, the link shows on the progress page, in
the browser that paid. The line under the cards says which it is.

### A ready server's row

`pool.mjs` `poolRow` says one of `making`, `waiting`, `ready`, `failed`
or `given`. A ready server is given out only while its health check,
asked afresh at its own Render address, passes every line of
`signup-claim.mjs` `notReady`: it answers as production from the address
saved, on the instance first pinned there; its database works; no
organization is made there; nobody can sign up there; it says
`bootstrap: signed`; and base.win's sign-in is ready with this key.

## Limits, caps and the breaker

On the control centre:

| What | Number | Where |
|---|---|---|
| New sign-ups a day | at most 10 | `LIMITS.perDay`, and `per_day`'s check in `db.sql` |
| Self-serve organizations in all (not archived) | at most 25 | `LIMITS.total`, and `total`'s check in `db.sql` |
| Sign-ups an hour | 6 | `LIMITS.anHour` |
| How many may be taken now | the least of: ready servers, what is left of the day, of the total and of the hour. 0 while off or paused | `capacityOf` |
| The runner's round | every 15 seconds | `EVERY_MS` |
| The runner's lease | 60 seconds, held again before each step, so two processes never both run it | `signup_settings.lease_by`, `lease_until` |
| Claims a round | 1 | `pull` in `signup-runner.mjs` |
| Paid sign-ups asked for a round | 5; none while Off | `pull` |
| Sign-ups given before, asked about in a round | 6, the ones asked longest ago first | `WANT_A_ROUND` |
| Set-ups a round | 3. One that waits (for its details, or for the desk to take the new number of places) takes none of the three | `SET_UPS_A_ROUND`, `setUpDue` |
| A set-up that stopped, told to the desk again | a minute after a try the desk did not take, 3 a round | `retell` |
| Addresses watched a round | 6, each once a minute | `watch` |
| Waits between tries of a set-up or a report | 30 s, then 1, 2, 5 and 10 minutes; after that it needs a person | `BACKOFF_S` |
| Ready servers waiting at once | 5 | `POOL_MAX` |
| Ready servers made in 24 hours | 3, counted apart from Make it in Render's two campaigns a day | `POOL_MAKES_A_DAY` |
| Medians on the Sign-ups page | shown from 3 sign-ups | `medians` in `pages/signups.mjs` |

The limits on "Add addresses by themselves" are in **A new customer's
own address**, above.

**The breaker.** When two set-ups come to need a person within 24 hours
(counted since the last resume), `breaker()` in `signup-runner.mjs` sets
`signup_settings.breaker_at` and writes `signup.breaker` on the log.
While it is set, capacity is 0 and the desk is told `breaker: true`, so
a new sign-up goes on the waitlist, and the desk closes the payment
pages still open. Sign-ups already claimed carry on.
**Resume sales** on the Sign-ups page clears it and sets `resumed_at`.
An address that needs a person is not counted, and never pauses sales.

At the desk:

| What | Number | Where |
|---|---|---|
| The setup fee | `FEE` (`cents: 1900`, `currency: 'usd'`), by card, once | `rules.js`, `stripe.js` `checkoutParams` |
| A payment page stays open | 31 minutes | `PAGE_OPEN_S` |
| An unpaid payment page holds a place | its first 10 minutes | `HOLD_MS` in `store.js` |
| Unpaid payment pages open from one network address | 2. A third sign-up from it is told "Two sign-ups from your network are already waiting for payment." and nothing is kept | `OPEN_PAGES_MAX` |
| Payment pages opened in an hour, from everyone together | 60. Over it, a new sign-up goes on the waiting list | `PAGES_HOUR_MAX` |
| New rows on the waiting list in a day, from everyone together | 500. Over it, nothing is kept: "The waiting list is full for today. Please try again tomorrow." | `LIST_DAY_MAX` |
| The waiting list | 2,000 rows, one for an email address, with no phone number. Full, nothing more is kept, and the person is told so. The owner is told once it holds more than 10, and once it is full. Nothing emails the people on the list, and they are told that | `WAITLIST_MAX`, `WAITLIST_TELL` |
| A payment page Stripe has no record of | counted as expired 45 minutes after it was made | `STUCK_MS` |
| Open payment pages closed when the control centre says off, paused or no place | up to 5 a call, the oldest first | `CLOSE_AT_ONCE` in `ops.js` |
| The desk without word from the control centre | the waiting list after 2 minutes; closed after 10. Then the open payment pages are closed too: one pass a minute, up to 5 a pass, while requests reach the sign-up pages, and none in the first minute after this server starts | `STATE_FRESH_MS`, `STATE_GONE_MS`, `QUIET_PASS_MS`, `QUIET_CALLS_MAX` |
| A first link handed to the browser | once. Another is given only when a new link arrives | `routes.js` `/start/api/link` |
| A form post | JSON of at most 8 KB | `BODY_MAX` |
| A control-centre call | JSON of at most 64 KB | `OPS_BODY_MAX` |
| Requests from one network address | config 60 a minute; check-name 30; status 120; link 10; cancel 10; anything posted to signup 30 in 10 minutes | `ROUTES` in `routes.js` |
| Sign-ups from one network address | 5 in 10 minutes and 20 a day. Only a form that passed every check is counted | `TRIES` |
| Stripe asked about one payment page | at most once in 5 seconds from the progress page; up to 10 pages a sweep | `RECHECK_MS`, `SWEEP` |
| What the control centre may say | capacity 0 to 25; up to 1000 names taken; up to 20 approvals and 20 refusals a call; up to 5 paid sign-ups a call, and up to 6 sign-ups asked about | `stateInput`, `paidInput`, `WANT_MAX` in `ops.js` |
| A link in a report | at most 7 days ahead, and an hour for the two clocks | `LINK_AHEAD_MAX_MS` |

On the new server (`routes/bootstrap.js`): a set-up body of at most 16 KB
(`RAW_MAX`), and a link that lasts `LINK_DAYS` (7).

## What is kept where, and for how long

**In the applicant's browser.** `localStorage` `bw-start` (the id, `t`
and `k`), and in the tab's `sessionStorage` `bw-signup` (the id and `t`)
and `bw-preview` (a preview code). The pages take a token or a preview
code out of the address as soon as they load. The progress page removes
its notes of a sign-up once they have no more use: when the link has
been handed over and the desk emails links too, and when the sign-up was
refused, expired or was cancelled. What it leaves in `bw-start` holds no
id, token or key: only what to say if the page is opened again (that the
link was handed over, with the workspace's address; or the desk's last
words). Where the desk cannot email, the notes stay, since the page is
then the only way to a later link.

**At the desk, in base.win's own server's database** (`sql.js`):

- `start_signups`, one row per sign-up: `name`, `email`, `phone`; the
  organization (`kind`, `org_name`, `office`, `election_date`, `country`,
  `region`, `city`, `tz`, `jurisdiction`, `first_use`); `slug`; the User
  Agreement as accepted (`terms_version`, `terms_at`); `status_hash` and
  `claim_hash`, the SHA-256 of `t` and `k`; the payment page's id
  (`stripe_session`), `livemode`, `risk`, `review_why`; `link_sealed`,
  `link_expires_at`, `link_read_at`; `temp_origin`, `live_origin`;
  `problem`; and its times. No card details are kept here. A row on the
  waiting list has no phone number, and there is one row for an email
  address: the same email again takes the place of its earlier row and
  keeps that row's first day.
- `from_hash`, on a row whose payment page is open: a scrambled mark of
  the network address it came from (`store.js` `fromHash`), there only
  to count how many unpaid pages one address has open. It is removed
  once the desk sees the page is no longer open, and the purge removes
  any left 45 minutes after the page was made. The address itself is
  never saved:
  the server holds it in memory only, to count requests and sign-up
  tries over the last day (`routes.js` `ROUTES`, `TRIES`).
- `start_state`, one row: what the control centre last said (`mode`,
  `capacity`, `breaker`, `preview_hash`, `taken`, `said_at`), and when
  the desk last closed open payment pages by itself (`quiet_pass_at`).
- `platform_nonces`: each signed call's nonce, its kind and when its
  token ran out.

The purge (`store.js` `purge`) runs at most once an hour, from whichever
request comes first (`purgeSoon`):

| What | When |
|---|---|
| `phone` blanked | 30 days after the organization is live. In every other state, 30 days after the sign-up last changed: so one that expired, was cancelled or refused, or stopped part-way and never moved again, keeps none. One handed out for set-up and never reported: 30 days after it was paid. On the waiting list: never kept |
| `link_sealed` blanked | an hour after it was read; or a day after live. A new link given once live: a day after it was made |
| `from_hash` blanked | when its payment page is no longer open; here, any that was missed, and any on a page made 45 minutes ago or more (`STUCK_MS`) |
| `waitlist` rows deleted | after 180 days, counted from the email's first day on the list |
| `expired` and `cancelled` rows deleted | after 30 days |

The purge deletes no row in any other state. A nonce is cleared a day
after its token ran out, at most once an hour (`useNonce`).

`apps/front/privacy.html`, under "Signing up for a workspace", says the
same to the applicant: what is kept, no phone number on the waiting
list, the scrambled mark while a payment page is open, Cloudflare
running the check that a person sent the form and seeing the network
address, the phone number removed after 30 days, a cancelled or expired
sign-up deleted after 30 days, and a place on the waiting list after
180. Change one with the other.

`start_signups` is listed in `server/ext/deletepeople/registry.js`: an
applicant is never a person on file in a campaign.

**On the control centre, in `base-platform-db`** (`db.sql`). Ids, times
and states only. No person's name, email or phone is in any table or on
any page.

- `campaigns`: the ready server's row (kind `pool`, `pool_plan`), then
  the new client's row with `selfserve` true.
- `environments`: the Render address, Render's two ids and the pinned
  instance, which move from the ready server's row to the client's.
- `selfserve`: `signup_id` (the desk's id), `campaign`, `pool`, `kind`,
  `state`, `tries`, `next_try_at`, `problem`, when the desk took its
  problem (`problem_told_at`), and its times. For its own
  address: `address_step`, `address_tries`, `address_at`,
  `address_next_at`, `address_problem` (one word from a short list) and
  `address_again_at`. Never a record, a host or an answer of Cloudflare's
  or Render's.
- `signup_settings`: the one row above.
- `signup_actions`: each approve or refuse, and when it was sent.
- `checks`: each health answer, with `bootstrap`. Deleted after 7 days
  (`poller.mjs` `SWEEP_SQL`).
- **Log**: a `signup.*` line for each step and each change (`words.mjs`).
  It names the address chosen, the sign-up's id and the ready server. A
  `signup.address` line has the name, the step and what became of it,
  and never a token, a record or a host. No line of the log is ever
  changed or removed.

In the runner's memory only, and gone at a restart: each paid sign-up's
row from the desk, for its set-up call, kept at most 8 days
(`DETAILS_MS`) and at most 60 at once, and asked of the desk again after
a restart; the desk's last answer, and the last thing it took; what the
desk said of a sign-up it sent no details for (one of its state names);
the list held for review, which has the address, the organization's
name, its kind and why; and, with "Add addresses by themselves" on, the
names that have a DNS record under base.win.

**On the new server, in its own database** (`server/db/schema.js`):

- `server_settings`: the six settings by name, each with its value, the
  set-up that saved it and when.
- `bootstrap_runs`: each set-up by its `request_id`, with the steps it
  has done, so the same call again carries on where it stopped.
- `platform_nonces`, as at the desk.
- The workspace itself: its first manager (`users`, with no password
  until the link is used), and what they signed up for in the
  workspace's `settings.signedUp` (the address, plan, kind, office,
  place, election day, the User Agreement accepted, `first_use` and the
  request id).

**With Stripe.** The payment page is asked for with the applicant's
email, the sign-up's id and the address chosen (`checkoutParams`).

**With Cloudflare, where the check that a person sent the form is on.**
The applicant's browser loads the check from Cloudflare, which sees its
network address. The desk then sends Cloudflare the check's answer with
that address (`outside.js` `personSaid`). The desk saves nothing of it.

**In Cloudflare.** One CNAME record for each address the control centre
added: the name, and the server's Render address it points at.

## What a new workspace starts with

`routes/bootstrap.js` marks each step in `bootstrap_runs.steps`, in the
same write as the step's work:

1. `settings`: the six settings saved and taken (`lib/adopted.js`).
2. `workspace`, `created`: the workspace and its first manager, as
   first-run sign-up makes them (`lib/setup.js`). On a production server
   two-step sign-in is required from the start (`twoStepByDefault`).
3. `signup`: what they signed up for, on the workspace's settings and
   its log.
4. `pathtowin`: the election day, for a candidate, a slate or a
   nomination.
5. `site`: the website every new campaign starts with.
6. `kind`: for an organization or a fundraising campaign,
   `lib/kindstart.js` runs three of a manager's own actions: the rating
   scale's words for that kind, no receipt for a gift, and the profile
   field "Interested in being a candidate" taken off. One that fails is
   marked skipped and the set-up goes on. The app is told one plain
   slate, `General` (`kindSlates`).
7. `link`: the link to choose a password. Earlier unused ones end.

The same `request_id` again skips what is done and makes a new link.
Once the first manager has chosen a password, a repeat changes nothing
and gets 409.

**Rules.** `rules.js` `jurisdictionOf`: `bc-municipal` for an election
campaign in B.C., and `none` for everyone else. `none` has no row in
`cap_rules`, so no limit is checked for it (`lib/org.js`).

**The first screen.** The Reset screen says "Choose your password" for
an account that has never had one (`routes/auth.js` `/reset/check`
answers `first: true`). On Today, Getting started follows the kind and
the first choices given on the form (`routes/api.js`): five steps at
most, with what is done ticked, shown until every step is done or the
campaign is 30 days old.

## The control centre's structural rules

`apps/platform/test/render-structural.test.mjs` reads the control
centre's own source and fails when its shape changes. A Render key
cannot be narrowed to some services or to "no delete"
(`apps/platform/README.md`, *Before the key*). The limits on what the
control centre asks are this code's own, so these tests pin them: a
change to the shape is a changed test, in the same pull request, for a
reviewer to see.

| Rule | The test's name | What it holds |
|---|---|---|
| S1 | "one file per API names its host, builds the key’s header and reads the key; cfg() has neither key" | Only `render-api.mjs` names Render's API host and reads the Render key. Only `dns-api.mjs` names Cloudflare's API host and reads its token. Neither names the other's. No other file builds an `Authorization` header: the sign-ups' token goes in `X-Base-Token` |
| S3 | "Render is asked only from inside a request (and by the one path S8 pins): not by the poller, the database, the log, the checklist or a page" | Only `server.mjs` imports the Render client, and uses it only inside `makeApp`. `sign.mjs`, `signed-post.mjs`, `signup-runner.mjs`, `signup-claim.mjs`, `signup-routes.mjs` and `signup-address.mjs` never import it. The runner starts once, outside `makeApp`, handed the database and the one thing S8 pins |
| S4, for ready servers | "a ready server is made only by a press with a code: its start line first, and nothing runs on its own" | `startPoolMake` is called from one route, after the code is checked. `pool.mjs` holds no timer. The runner and the claim never touch it; the Sign-ups page takes only `poolRow` |
| S5 | "the settings that may be read or written are exactly these: no secret, nothing of staging’s" | `READABLE` and `WRITABLE` are exactly these lists. A self-serve campaign needs what its ready server needed (`neededFor`), so no setting shows as missing |
| S8 | "with no press, only a new sign-up’s own address reaches Cloudflare or Render: one record ensured, one address added or checked" | `signup-address.mjs` is made once, inside `makeApp`, and handed to the runner as `add`, `check` and `labels` and nothing else. Every call out goes through `ask()`, which reads the switch and the Cloudflare settings again first. The campaign, the turn and the hour's limit are checked before anything is asked. Render is asked first, and the record is made only once Render's list shows the address. Each change is on the log before it is asked for. Nothing at a start turns the switch on, and one route changes it |
| S9 | "Cloudflare can be asked exactly these, and only Add its address and a sign-up’s own address make a record" | `DNS_CALLS` is exactly three calls: two reads and one new record. The record is a CNAME, DNS only, built in one place. `ensureCname` is called from two places, once each: `render-routes.mjs`, inside a change's `run()`, and `signup-address.mjs`. The runner, the claim, the Sign-ups page's routes and the poller never have the client |

Beside them:

- `apps/platform/test/structural.test.mjs`, "settings are read in
  config.mjs only, and only its own": every setting the control centre
  reads is on one list.
- `apps/platform/test/leak.test.mjs`, "a sign-up leaks nothing: not the
  person, not its links, not a token sent, nor any secret above": a
  whole sign-up is run against stand-ins, and no body, header, output
  line or table row holds the person's details, a link or a token.

## Tests

Each file's header says what it holds. One file: `node --test <file>`.

| Part | Tests |
|---|---|
| The form | `server/test/front-pages.test.js` |
| The token | `server/test/platform-token.test.js`, `apps/platform/test/sign.test.mjs`, `apps/platform/test/signed-post.test.mjs` |
| The desk | `server/test/start-desk.test.js` (the form's side), `server/test/start-ops.test.js` (the control centre's calls and the emails) |
| The new server | `server/test/ops-bootstrap.test.js`, `adopted.test.js`, `adopted-boot.test.js`, `setup.test.js`, `kind-start.test.js`, `first-minutes.test.js` |
| The control centre | `apps/platform/test/pool.test.mjs`, `signup-claim.test.mjs`, `signup-runner.test.mjs`, `signup-routes.test.mjs`, `signup-address.test.mjs`, `dns-api.test.mjs`, `render-dns.test.mjs`, and the three in the section above. `test/fake-signup.mjs` stands in for the desk and a ready server (`fake-signup.test.mjs` holds its lists to the desk's own), and `test/verify-platform.mjs` checks each token by the receiving side's rules. `signup-claim.test.mjs` reads `server/ext/start/store.js` and fails when a number the Sign-ups page names differs from the desk's |

Everything at once:

- `npm test`: `server/test/*.test.js`. `npm run test:pg` runs it over
  Postgres.
- `npm run test:platform`: `apps/platform/test/*.test.mjs`.
  `npm run test:platform:pg` runs it over Postgres.

The whole sign-up, with every part real: `e2e-signup.mjs` (after `npm run
build`: `node e2e-signup.mjs`, or `node scripts/e2e-suites.mjs run
e2e-signup`). In a browser it walks **Before you open sign-ups**, steps 7
to 9, and then what a customer does: the form as it is in
`apps/front/start`, HQ's desk, the control centre with its runner, and a
ready server, each the real code, from "Sign-ups open soon" to a manager
signed in at `<name>.base.win`. Only Stripe, DNS and the public address
are stand-ins. It runs with the browser smoke suites on every pull
request, so a commit whose sign-up is broken never has the green CI that
Promote's gate asks for.

These tests reach nothing outside the machine. Stripe, DNS, Turnstile,
the email sender, Render, Cloudflare, the desk and a ready server are
each a stand-in.

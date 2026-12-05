# base.win sign-up service

A Cloudflare Worker that answers `https://base.win/api/*` behind the
`/start/` page (apps/front/start): it checks the form, records the User
Agreement, takes the $19 setup fee through Stripe Checkout, then sets up
the campaign on Render step by step, and emails the sign-in link.
Everything else on base.win stays the static site.

| Route | What it does |
|---|---|
| `GET /api/config` | `{ open, turnstile_site_key }`: the form shows only when `open` is true |
| `GET /api/check-name?slug=x` | whether `x.base.win` is free (reserved names, other sign-ups); closed while the form is. `POST /api/signup` also checks DNS |
| `POST /api/signup` | checks the form and Turnstile, records the agreement, answers a Stripe Checkout link |
| `POST /api/stripe-webhook` | Stripe's signed word that a sign-up is paid |
| `GET /api/status?id=…&t=…` | progress for `/start/status/` |
| `POST /api/ops/resume?id=…` | with `Authorization: Bearer <OPS_TOKEN>`: approve a queued sign-up, or restart a stopped one |

A cron trigger moves each paid sign-up forward every minute: a Render
Postgres database, a Render web service from `RENDER_SERVICE_TEMPLATE`,
the deploy, the `name.base.win` record in Cloudflare and the custom
domain on Render, the campaign itself (the app's `POST /api/ops/bootstrap`),
the domain check, then the email. Every step is safe to repeat.

## Off until it is switched on

- **The form** stays closed (`/api/config` says `open: false`, and
  `/api/signup` answers 503) until `SIGNUP_OPEN = "true"` *and* the D1
  database, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
  `TURNSTILE_SECRET`, `TURNSTILE_SITE_KEY`, `RESEND_API_KEY` and
  `OPS_EMAIL` are all set.
- **Servers** are made only with `AUTO_PROVISION = "true"`. As shipped
  (`"false"`), a paid sign-up waits in `queued_for_review` and the ops
  inbox is emailed; a person approves it with `/api/ops/resume`.
- **`MAX_DEDICATED`** (20) caps how many dedicated servers it makes.
  Sign-ups past the cap, and Organization plans, wait for a person.
- A step that fails 5 times, or a wait that runs too long, stops
  (`needs_attention`): the ops inbox gets the reason, the customer a
  "finishing by hand within one business day" email.
- The worker's copy of the one-time setup secret is cleared as soon as
  the campaign is made, and the sign-in link once it is emailed. The same
  value stays in the new service's environment on Render
  (`BOOTSTRAP_SECRET`), where it does nothing once the campaign exists:
  the app answers 409, and while the secret is set its first-run sign-up
  stays closed, so only this service can make the campaign. Unpaid
  sign-ups expire after 24 hours.
- One pass at a time works on a sign-up (`lease_until`), so the cron, an
  approval and the payment webhook never make a server twice.
- Paid after it expired: the payment is noted and the ops inbox emailed;
  `/api/ops/resume` approves it while the address is still free.
- **Google Analytics** hears of the paid setup fee as a `purchase`
  (Measurement Protocol, `src/analytics.js`) only when `GA_MEASUREMENT_ID`
  (a var, public) and `GA_API_SECRET` (a secret) are both set, and only
  for a sign-up whose browser said yes to cookies: the `/start/` form then
  sends Analytics' id for that browser (`ga_client_id`, from the `_ga`
  cookie; anything but `digits.digits` is dropped) and for that visit
  (`ga_session_id`, from the `_ga_<stream>` cookie; digits only), which
  are kept only while both settings are set. The event carries those ids
  (the session's with `engagement_time_msec`, so the sale joins the visit
  and its ad), the amount and currency Stripe took and the Checkout
  session id as `transaction_id`, nothing that names the person. It is
  sent once, when the webhook first marks the sign-up paid, never holds up
  or fails the webhook, and the secret is never logged. A database made
  before the `ga_client_id` or `ga_session_id` column: run the
  `ALTER TABLE` lines in `schema.sql`; until then sign-ups still work,
  without the ids.

## Deploy

1. **Database.** `wrangler d1 create basewin-signups`, put the id it
   prints in `wrangler.toml` (`database_id`), then
   `wrangler d1 execute basewin-signups --file=schema.sql --remote`.
2. **Turnstile.** A widget for base.win: its site key as
   `TURNSTILE_SITE_KEY` in `wrangler.toml` (public; the form reads it from
   `/api/config`), its secret as `TURNSTILE_SECRET`.
3. **Stripe**, an account in base.win's own name (the setup fee is
   base.win's revenue, not political giving): `STRIPE_SECRET_KEY`. A
   webhook to `https://base.win/api/stripe-webhook` for
   `checkout.session.completed` and
   `checkout.session.async_payment_succeeded`; its signing secret as
   `STRIPE_WEBHOOK_SECRET`. Optional price ids for plans billed at
   sign-up (`PRICE_STARTER` and the rest); without them only the $19 is
   charged.
4. **Render.** `RENDER_API_KEY` and the workspace id as
   `RENDER_OWNER_ID`. `RENDER_SERVICE_TEMPLATE` is the JSON for a new
   client's web service (repo, `production` branch, runtime, plan, region,
   build and start commands, env vars, `BASE_BRAND=base` as GOING-LIVE.md
   §6 says), with `{{DATABASE_URL}}`, `{{HOST}}`, `{{SLUG}}`,
   `{{BOOTSTRAP_SECRET}}`, `{{CAMPAIGN_NAME}}` and `{{ADMIN_EMAIL}}` where
   each value goes. Give it at least `BOOTSTRAP_SECRET={{BOOTSTRAP_SECRET}}`
   and `BASE_PUBLIC_URL=https://{{HOST}}`. Render's API can't make
   free-tier services, so use the paid plan clients use.
5. **Cloudflare DNS.** A token with DNS edit on base.win (`CF_API_TOKEN`)
   and the zone id (`CF_ZONE_ID`). Keep `CF_PROXIED = "false"` so Render
   can issue the certificate.
6. **Email.** Resend with base.win verified as a sending domain:
   `RESEND_API_KEY`. Another provider: change `sendEmail` in `src/lib.js`.
7. **Ops token.** 32 or more random characters as `OPS_TOKEN`. Then
   `wrangler deploy`.

Secrets go in with `wrangler secret put NAME`, never in `wrangler.toml`.

To open the form: set `SIGNUP_OPEN = "true"` and deploy again.

## Test

`node test/run.mjs` runs the whole flow with every outside service faked:
the switches, the form's checks, the webhook's signature, provisioning to
live, a missing bootstrap endpoint, an address Render gave that isn't
`onrender.com`, a DNS name already pointing elsewhere, the cap, the ops
token and the Analytics purchase. No install needed; CI runs it on every change.

End to end: with Stripe in test mode and `AUTO_PROVISION = "true"`, sign
up once with a test card; check the email, the sign-in link and
`https://name.base.win`; then delete that test service and database in
Render before switching to live keys.

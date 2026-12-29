// The sign-up desk's two tables (ext/start). Made on every server at start-up
// and safe to run again; they stay empty everywhere the desk is off, which is
// every server but base.win's own (hq.base.win, START_DESK=on).
//
//   start_signups  one per sign-up at base.win/start: who is signing up
//                  (name, email, phone), the organization (its kind, name,
//                  place, time zone and the rules it gets), the address it
//                  chose (slug, as <slug>.base.win), the User Agreement as
//                  accepted, and what has happened since:
//                    checkout   sent to the payment page; the address is held
//                    paid       paid; waiting for its server
//                    review     paid, and held for the owner to look at first
//                               (review_why says why)
//                    claiming   the control centre is giving it a ready server
//                    claimed    its server is set up; the first sign-in link is
//                               here, sealed
//                    live       <slug>.base.win answers
//                    expired    the payment page expired unpaid
//                    cancelled  the applicant left the payment page, and the
//                               payment processor said it is closed
//                    waitlist   signed up while no server was free: nothing
//                               was charged, no address is held and no
//                               phone number is kept; one row for an email
//                               address, and only so many in all (store.js)
//                    refused    the owner said no (the payment is refunded by
//                               hand)
//                    problem    setting up stopped; a person looks at it,
//                               and the control centre may end it (refused)
//                  The two tokens the applicant's browser holds are kept only
//                  as their sha256: status_hash (t, to read the progress) and
//                  claim_hash (k, to take the sign-in link). The link itself
//                  is sealed (link_sealed, store.js) and blanked soon after
//                  it is read. from_hash marks where an unpaid payment page
//                  was asked from, as a keyed hash (store.js fromHash), never
//                  the address itself: only so that one address can't hold
//                  many pages open, and blanked once its page is closed.
//                  Rows are purged on a schedule (store.js purge).
//   start_state    one row (id 1): what the control centre last said about
//                  the desk — off, preview or open; how many sign-ups it can
//                  take now; whether sales are paused after failures
//                  (breaker); the preview code's sha256; the names already
//                  in use; and when it said it (said_at). Never said: the
//                  desk stays closed. quiet_pass_at: when the desk last
//                  closed open payment pages because the control centre had
//                  gone quiet (store.js closeWhenQuiet), so that it does so
//                  once a minute at the most.
//
// start_signups_slug_held: one sign-up at a time holds an address, from the
// payment page until it is live (or stuck as a problem). An expired,
// cancelled, refused or waitlist row holds nothing.
export const sql = `
create table if not exists start_signups (
  id text primary key,
  state text not null check (state in ('checkout', 'paid', 'review', 'claiming', 'claimed', 'live', 'expired', 'cancelled', 'waitlist', 'refused', 'problem')),
  slug text not null,
  kind text not null,
  org_name text not null,
  office text,
  election_date date,
  country text not null,
  region text,
  city text not null,
  tz text not null,
  jurisdiction text not null,
  name text not null,
  email text not null,
  phone text,
  first_use jsonb not null default '[]',
  terms_version text not null,
  terms_at timestamptz not null,
  status_hash text not null,
  claim_hash text not null,
  preview boolean not null default false,
  stripe_session text,
  stripe_checked_at timestamptz,
  livemode boolean,
  risk text,
  review_why text,
  paid_at timestamptz,
  link_sealed text,
  link_expires_at timestamptz,
  link_read_at timestamptz,
  temp_origin text,
  live_origin text,
  problem text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  claimed_at timestamptz,
  live_at timestamptz
);
create unique index if not exists start_signups_slug_held on start_signups (slug)
  where state in ('checkout', 'paid', 'review', 'claiming', 'claimed', 'live', 'problem');
create index if not exists start_signups_state_created on start_signups (state, created_at);
create index if not exists start_signups_email on start_signups (lower(email));
alter table start_signups add column if not exists from_hash text;
-- The level of an election campaign (rules.js LEVELS), where the form asked.
alter table start_signups add column if not exists level text;
-- A municipal seat elected by ward, where the form's box was ticked.
alter table start_signups add column if not exists ward boolean not null default false;
create index if not exists start_signups_from_open on start_signups (from_hash) where state = 'checkout';
create table if not exists start_state (
  id int primary key check (id = 1),
  mode text not null default 'off',
  capacity int not null default 0,
  breaker boolean not null default false,
  preview_hash text,
  taken jsonb not null default '[]',
  said_at timestamptz
);
alter table start_state add column if not exists quiet_pass_at timestamptz;
`;

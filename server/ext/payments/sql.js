// Online payments' tables. Idempotent; run at boot after the core schema
// (and after ext/membership, whose gift_pledges a monthly gift keeps).
//
//   stripe_checkouts  one per checkout a form asked for (checkout.js
//                     prepareCheckout): who, what (a gift once or monthly,
//                     or membership dues), how much, which slate, the
//                     declaration as made, the request Stripe is sent
//                     (request; the same again on a retry, so Stripe answers
//                     with the same page; tries: how many times it was made
//                     afresh after Stripe said no), and — once Stripe
//                     answers — its session; a monthly one also its
//                     subscription and the pledge it keeps. status: open ·
//                     paid · active (a monthly gift running) · cancelled ·
//                     expired · failed (Stripe said no; a retry opens it
//                     again).
//   stripe_payments   one per payment that landed (a one-time checkout, or
//                     one month's invoice) and the gift it became. status:
//                     paid · over_limit (it would have gone over the
//                     contribution limit: no gift, the refund is on its way)
//                     · refunded · partly_refunded · refund_failed ·
//                     disputed · dispute_lost · no_donor. acknowledged_at:
//                     a treasurer's "Got it" on one that needed them.
//                     dispute_cents: what a lost dispute took back (Stripe's
//                     dispute can be for part of the payment; null on a row
//                     from before it was kept: all of it). mode: test or
//                     live, as its checkout was made (apply.js
//                     insertPayment). refunded_at, dispute_lost_at: when
//                     base.win first recorded money going back, set once and
//                     never moved (updated_at moves with every later write,
//                     a treasurer's "Got it" too). All three are empty on a
//                     row from before they were kept; an empty mode is never
//                     read as live: it is the checkout's while that is
//                     there, and not known after (processed.js).
//   stripe_events     each Stripe event id, recorded in the same transaction
//                     as what it did — a delivery Stripe repeats does nothing.
//   stripe_held       a refund or a dispute that came before its payment was
//                     recorded (Stripe sends events in no set order): which
//                     checkout, the payment intent / charge / invoice it
//                     names, what to do, and when Stripe says it happened.
//                     Done — and gone from here — in the same write that
//                     records the payment.
//
// No card numbers, ever: Stripe's hosted page takes the card; we keep its
// ids (session, payment intent, invoice, charge, subscription).
//
// persons_same_donor_idx: a donor's other records by first and last name
// (and postal code), compared as ext/duplicates compares them — whenever a
// gift is logged under the limit (limits.js likelySameDonors) and for People
// → Duplicates' donors. Made here, after ext/names adds the name columns.
import { sameText, samePostal } from '../duplicates/same.js';

// A payment recorded before its mode was kept takes the mode of the checkout
// it still has. Run at every start and safe to repeat: a row that has a mode
// is never touched, so a second run changes nothing. A row whose checkout is
// gone stays empty (not known), and updated_at is left alone, so nothing
// comes back into a treasurer's Needs you.
export const FILL_MODE = `update stripe_payments sp set mode = co.mode
  from stripe_checkouts co
 where sp.mode is null and sp.checkout_id is not null
   and co.id = sp.checkout_id and co.workspace_id = sp.workspace_id`;

export const sql = `
create table if not exists stripe_checkouts (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  person_id uuid references persons(id) on delete set null,
  kind text not null check (kind in ('donation', 'membership')),
  cadence text not null check (cadence in ('once', 'monthly')),
  amount_cents int not null check (amount_cents > 0),
  slate text,
  term_years smallint check (term_years in (1, 4)),
  birth_date date,
  citizenship text check (citizenship in ('citizen', 'pr')),
  declaration jsonb not null,
  metadata jsonb not null default '{}',
  mode text not null check (mode in ('live', 'test')),
  session_id text unique,
  subscription_id text,
  customer_id text,
  pledge_id uuid,
  membership_id uuid,
  status text not null default 'open' check (status in ('open', 'paid', 'active', 'cancelled', 'expired', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
alter table stripe_checkouts add column if not exists request jsonb;
alter table stripe_checkouts add column if not exists tries int not null default 0;
create index if not exists stripe_checkouts_ws_idx on stripe_checkouts (workspace_id, created_at desc);
create index if not exists stripe_checkouts_sub_idx on stripe_checkouts (subscription_id) where subscription_id is not null;
create index if not exists stripe_checkouts_pledge_idx on stripe_checkouts (workspace_id, pledge_id) where pledge_id is not null;

create table if not exists stripe_payments (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  checkout_id uuid references stripe_checkouts(id) on delete set null,
  person_id uuid references persons(id) on delete set null,
  gift_id uuid,
  kind text not null check (kind in ('donation', 'membership')),
  cadence text not null check (cadence in ('once', 'monthly')),
  slate text,
  amount_cents int not null check (amount_cents >= 0),
  currency text not null default 'cad',
  paid_at timestamptz not null,
  paid_on date not null,
  session_id text,
  invoice_id text,
  subscription_id text,
  payment_intent text,
  charge_id text,
  email text,
  status text not null check (status in ('paid', 'over_limit', 'refunded', 'partly_refunded', 'refund_failed', 'disputed', 'dispute_lost', 'no_donor')),
  over_limit boolean not null default false,
  refunded_cents int not null default 0,
  refund_id text,
  refund_error text,
  dispute_id text,
  dispute_reason text,
  dispute_due_by timestamptz,
  donor_emailed_at timestamptz,
  donor_email_note text,
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table stripe_payments add column if not exists dispute_cents int;
create unique index if not exists stripe_payments_session_idx on stripe_payments (workspace_id, session_id) where session_id is not null and invoice_id is null;
create unique index if not exists stripe_payments_invoice_idx on stripe_payments (workspace_id, invoice_id) where invoice_id is not null;
create index if not exists stripe_payments_ws_idx on stripe_payments (workspace_id, paid_at desc);
create index if not exists stripe_payments_pi_idx on stripe_payments (payment_intent) where payment_intent is not null;
create index if not exists stripe_payments_charge_idx on stripe_payments (charge_id) where charge_id is not null;
create index if not exists stripe_payments_gift_idx on stripe_payments (workspace_id, gift_id) where gift_id is not null;

create table if not exists stripe_events (
  id text primary key,
  workspace_id uuid references workspaces(id) on delete cascade,
  type text not null,
  received_at timestamptz not null default now()
);

create table if not exists stripe_held (
  event_id text primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  checkout_id uuid not null references stripe_checkouts(id) on delete cascade,
  kind text not null check (kind in ('refund', 'dispute')),
  payment_intent text,
  charge_id text,
  invoice_id text,
  plan jsonb not null,
  happened_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists stripe_held_ws_idx on stripe_held (workspace_id);

-- Paid event tickets (ext/gatherings, EVENTS spec Part C). A ticket checkout
-- names its event and order, what part of the price is the contribution
-- (above the tickets' fair market value) and the line items asked for; its
-- payment names the order, the contribution it carried, and which refund is
-- due when one is (refund_reason: over_limit, desk, sold_out,
-- event_cancelled — refunds.js settleRefund). All nullable: a gift's or
-- dues' rows leave them empty.
alter table stripe_checkouts add column if not exists gathering_id uuid;
alter table stripe_checkouts add column if not exists order_id uuid;
alter table stripe_checkouts add column if not exists contribution_cents int;
alter table stripe_checkouts add column if not exists fmv_cents int;
alter table stripe_checkouts add column if not exists line_items jsonb;
alter table stripe_payments add column if not exists order_id uuid;
alter table stripe_payments add column if not exists contribution_cents int;
alter table stripe_payments add column if not exists refund_reason text;
create index if not exists stripe_checkouts_order_idx on stripe_checkouts (workspace_id, order_id) where order_id is not null;
create index if not exists stripe_payments_order_idx on stripe_payments (workspace_id, order_id) where order_id is not null;

-- EVENTS spec D1: 'ticket' is a kind of checkout and of payment. The new
-- check is a strict superset of the old one (every row stays valid), named
-- so it is made once. ROLLBACK HAZARD (docs/ROLLBACK.md): an older build
-- reads a ticket's payment as a gift; before rolling back past this on a
-- campaign where paid tickets were ever on, turn them off and wait about 40
-- minutes for open ticket checkouts to expire.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'stripe_checkouts_kind_ok') then
    alter table stripe_checkouts drop constraint if exists stripe_checkouts_kind_check;
    alter table stripe_checkouts add constraint stripe_checkouts_kind_ok check (kind in ('donation', 'membership', 'ticket'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'stripe_payments_kind_ok') then
    alter table stripe_payments drop constraint if exists stripe_payments_kind_check;
    alter table stripe_payments add constraint stripe_payments_kind_ok check (kind in ('donation', 'membership', 'ticket'));
  end if;
end $$;

-- What a month's processed total reads from each payment (processed.js):
-- test or live, and when money first went back. All nullable, so a row
-- written by an older build, or put in directly, is still valid.
alter table stripe_payments add column if not exists mode text check (mode in ('live', 'test'));
alter table stripe_payments add column if not exists refunded_at timestamptz;
alter table stripe_payments add column if not exists dispute_lost_at timestamptz;
${FILL_MODE};

-- An earlier draft of this index read a postal code by its spaces only
-- (never shipped): made again the way same.js reads it now.
do $$
begin
  if exists (select 1 from pg_indexes where indexname = 'persons_same_donor_idx' and indexdef not like '%A-Za-z0-9%') then
    drop index persons_same_donor_idx;
  end if;
end $$;
create index if not exists persons_same_donor_idx
  on persons (workspace_id, (${sameText('last_name')}), (${sameText('first_name')}), (${samePostal('postal')}))
  where deleted_at is null;
`;

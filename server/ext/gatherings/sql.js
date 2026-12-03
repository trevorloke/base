// What events and tickets add to the database (EVENTS spec, section 5, Part
// A). Every table is new and every column on an older table is added in
// place and nullable: nothing here rewrites a row or changes a CHECK.
//
// This file runs after payments, schedule and site (index.js `after`,
// honoured by ext.js): it adds columns to shifts and shift_notices.
//
// gatherings        one event page, always exactly one shift (shift_id):
//                   title, time, place, public and capacity stay on the
//                   shift. type: what kind of event (gala, fundraiser,
//                   town_hall, rally, house_party, training, kickoff,
//                   online, other) — it only sets defaults. mode: 'rsvp'
//                   (one free ticket type, with up to max_guests guests) or
//                   'tickets' (one or more types). slug: its website
//                   address, unique in the campaign among live events.
//                   summary, description: the page's words. image_id: a
//                   site picture. online_url: the link for an online event,
//                   sent only to people with a ticket.
//                   address_after_booking: the place is shown only to
//                   people with a ticket (a house party). ask_needs: ask
//                   for dietary and access needs; needs_keep_days: days
//                   after the event until those are cleared.
//                   guests_due_at: until when a buyer may name their
//                   guests. published_at: on the website. cancelled_at,
//                   cancel_note: called off, and what the guests were
//                   told. closed_at: done with (a later part). deleted_at:
//                   taken off (only with no tickets in use).
// ticket_types      what can be booked: name, price_cents (0 = free; this
//                   part takes free only), quantity (null: only the event's
//                   capacity limits it), seats_per (a table or sponsorship
//                   when above 1: one unit is that many tickets), the sales
//                   window, max_per_order (units), walk_in (the type a walk-in
//                   at the door gets: one per event, free), perks (words on
//                   the page), sort, stopped_at (stopped, never deleted).
// ticket_orders     one booking: the buyer (person_id, null for a guest the
//                   desk typed in by name), code_hash (the order's own link,
//                   stored only hashed), status, total_cents and method
//                   ('free' until paid tickets), source ('website', 'desk',
//                   'walk-in', 'rsvp': made from an existing shift booking),
//                   site_action_id (the website form), held_until (paid
//                   holds, a later part), client_key (a desk retry).
// tickets           one seat: its type and order; person_id when it is a
//                   person on file (the buyer's own seat, or a booking
//                   converted from the shift); assignment_id (the shift
//                   booking it came from); attendee_name / _email / _phone
//                   (a guest named by the buyer or the desk — never made
//                   into a person); needs (dietary or access, at most 300
//                   characters, cleared after the event); price_cents at
//                   the moment of sale; short_code (6 characters, unique in
//                   the event, typed at the door) and code_hash (the
//                   ticket's own link, hashed); status; held_until;
//                   checked_in_at; reminded_at (the evening-before
//                   reminder was claimed: set once, so it goes once).
// shifts.gathering_id     a crew shift working that event.
// shift_notices.ticket_id a notice about a ticket rather than a shift
//                   booking (schedule/tell.js): the ticket of the person
//                   told.
//
// Part B, the door:
// ticket_checkins   append-only: one row per tap at the door (door.js).
//                   by_user_id: who tapped; client_id: the phone's own id
//                   for the tap (a replay from a phone with no signal is
//                   the same row); client_at: when it was tapped (never
//                   later than now); at: the time it counts from (client_at,
//                   capped). undoes: this row takes back that one (an undo
//                   names only its own tap). conflict: the ticket was
//                   cancelled, refunded or released when it was tapped —
//                   nobody was let in, and the desk is shown it
//                   (conflict_seen_at: the desk has dealt with it).
//                   already: someone had let this ticket in before; the
//                   tap stands too, so if the first is taken back it still
//                   counts.
// gathering_walkins someone let in at the door with no signal, or with no
//                   ticket the phone could find: the name and a note as
//                   typed, for the desk to match (resolved_at, ticket_id:
//                   the ticket made for them, or none when it was the
//                   same person twice).
//
// Part C, paid tickets (EVENTS spec 4.5; off behind settings.ticketsPaid):
// gatherings.slate        whose books the contributions go to (set to the
//                         default slate when the first paid type is saved;
//                         fixed once a paid order exists).
// ticket_types.fmv_cents  fair market value of one ticket, and fmv_note how
//                         it was worked out: typed by the treasurer or a
//                         manager before a paid type can be sold (0 allowed).
// ticket_orders.fmv_cents, contribution_cents  the order's fair-value part
//                         and the part above it (the contribution); total =
//                         both. checkout_id, payment_id: its Stripe checkout
//                         and payment (ext/payments). gift_id: the gift the
//                         contribution became. flag: what the treasurer
//                         must look at (amount_differs, partly_refunded,
//                         disputed, dispute_lost, over_limit). paid_on: a
//                         payment the desk recorded (cheque, e-transfer, cash).
// tickets.fmv_cents       the fair value at the moment of sale (price_cents
//                         is kept the same way).
//
// Part D, the gala set (EVENTS spec 4.19; all behind the same switch):
// gatherings.seating      a table plan: a table or sponsorship (seats_per
//                         above 1) takes a free table of its size when it is
//                         booked, and the desk seats the rest.
// gatherings.waitlist     once full, the page takes names for a waiting list;
//                         offer_hours: how long an offered place is held.
// gatherings.text_reminders  the evening-before reminder goes by text too
//                         (the texting rules: STOP, do-not-text, quiet hours).
// gathering_hosts         a house party's host (a supporter on file), one
//                         per event, and their own link to its guest list
//                         (/h/<code>), kept only hashed. Deleting the person
//                         deletes the row: the event stays, with no host.
// gatherings.followed_up_at  the thank-you and the "sorry we missed you"
//                         went out (gathering.followup).
// gathering_tables        a table: its name or number, its seats, sort;
//                         deleted_at (taken off: its guests unseated).
// tickets.table_id        where a place sits (null: not seated yet).
// ticket_waitlist         someone waiting for room: the person, how many
//                         places of which kind; status waiting → offered
//                         (places held for them as an order, order_id, until
//                         offered_until; code_hash: their claim link,
//                         hashed) → claimed, or expired, or left.
// ticket_promos           a code for money off (percent_off, or
//                         amount_off_cents per ticket), or a member code
//                         (members: unlocks a kind's member price for a
//                         current member); type_id: one kind only;
//                         max_uses and used (counted when places are held,
//                         given back when they're let go); a window;
//                         stopped_at. Paid tickets only.
// ticket_types.member_price_cents  a kind's price for members (with the
//                         member code).
// ticket_addons           something extra bought with places (parking, an
//                         extra dinner): price and fair value per one,
//                         quantity; free ones need no paid switch.
// ticket_order_addons     what an order took of each, at its price then.
// ticket_orders.promo_id  the code used. cal_hash: the order's own calendar
//                         link (/t/<code>.ics), hashed.
export const sql = `
create table if not exists gatherings (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  shift_id uuid not null references shifts(id) on delete cascade,
  type text not null default 'other' check (type in ('gala', 'fundraiser', 'town_hall', 'rally', 'house_party', 'training', 'kickoff', 'online', 'other')),
  mode text not null default 'rsvp' check (mode in ('rsvp', 'tickets')),
  slug text,
  summary text,
  description text,
  image_id uuid,
  online_url text,
  address_after_booking boolean not null default false,
  max_guests int not null default 0 check (max_guests between 0 and 20),
  ask_needs boolean not null default false,
  needs_keep_days int not null default 30 check (needs_keep_days between 1 and 365),
  guests_due_at timestamptz,
  published_at timestamptz,
  cancelled_at timestamptz,
  cancel_note text,
  closed_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create unique index if not exists gatherings_shift_uq on gatherings (shift_id) where deleted_at is null;
create unique index if not exists gatherings_slug_uq on gatherings (workspace_id, slug) where deleted_at is null and slug is not null;
create index if not exists gatherings_ws_idx on gatherings (workspace_id) where deleted_at is null;

create table if not exists ticket_types (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  gathering_id uuid not null references gatherings(id) on delete cascade,
  name text not null,
  price_cents int not null default 0 check (price_cents = 0 or price_cents >= 100),
  quantity int check (quantity is null or quantity >= 0),
  seats_per int not null default 1 check (seats_per between 1 and 20),
  sales_start_at timestamptz,
  sales_end_at timestamptz,
  max_per_order int not null default 10 check (max_per_order between 1 and 100),
  walk_in boolean not null default false,
  perks text,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  stopped_at timestamptz
);
create index if not exists ticket_types_gathering_idx on ticket_types (workspace_id, gathering_id);

create table if not exists ticket_orders (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  gathering_id uuid not null references gatherings(id) on delete cascade,
  person_id uuid references persons(id) on delete set null,
  code_hash text,
  status text not null default 'free' check (status in ('held', 'paid', 'free', 'cancelled', 'refunded', 'partly_refunded', 'over_limit', 'released')),
  total_cents int not null default 0,
  method text not null default 'free',
  source text not null default 'desk' check (source in ('website', 'desk', 'walk-in', 'rsvp')),
  site_action_id uuid,
  held_until timestamptz,
  client_key text,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists ticket_orders_code_uq on ticket_orders (code_hash);
create unique index if not exists ticket_orders_key_uq on ticket_orders (workspace_id, client_key) where client_key is not null;
create index if not exists ticket_orders_gathering_idx on ticket_orders (workspace_id, gathering_id);
create index if not exists ticket_orders_person_idx on ticket_orders (workspace_id, person_id) where person_id is not null;

create table if not exists tickets (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  order_id uuid not null references ticket_orders(id) on delete cascade,
  gathering_id uuid not null references gatherings(id) on delete cascade,
  type_id uuid not null references ticket_types(id),
  person_id uuid references persons(id) on delete set null,
  assignment_id uuid,
  attendee_name text,
  attendee_email text,
  attendee_phone text,
  needs text check (needs is null or length(needs) <= 300),
  price_cents int not null default 0,
  short_code text,
  code_hash text,
  status text not null default 'issued' check (status in ('held', 'issued', 'checked_in', 'cancelled', 'refunded', 'released', 'no_show')),
  held_until timestamptz,
  checked_in_at timestamptz,
  reminded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists tickets_short_uq on tickets (workspace_id, gathering_id, short_code);
create unique index if not exists tickets_code_uq on tickets (code_hash);
create index if not exists tickets_order_idx on tickets (order_id);
create index if not exists tickets_gathering_idx on tickets (workspace_id, gathering_id, status);
create index if not exists tickets_person_idx on tickets (workspace_id, person_id) where person_id is not null;

alter table shifts add column if not exists gathering_id uuid;
create index if not exists shifts_gathering_idx on shifts (workspace_id, gathering_id) where gathering_id is not null;
alter table shift_notices add column if not exists ticket_id uuid;

create table if not exists ticket_checkins (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  ticket_id uuid not null references tickets(id) on delete cascade,
  gathering_id uuid not null references gatherings(id) on delete cascade,
  by_user_id uuid references users(id),
  client_id text,
  client_at timestamptz,
  at timestamptz not null default now(),
  undoes uuid,
  conflict text,
  conflict_seen_at timestamptz,
  already boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists ticket_checkins_client_uq on ticket_checkins (workspace_id, client_id) where client_id is not null;
create index if not exists ticket_checkins_ticket_idx on ticket_checkins (workspace_id, ticket_id);
create index if not exists ticket_checkins_gathering_idx on ticket_checkins (workspace_id, gathering_id, at);

create table if not exists gathering_walkins (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  gathering_id uuid not null references gatherings(id) on delete cascade,
  name text not null,
  note text,
  by_user_id uuid references users(id),
  client_id text,
  client_at timestamptz,
  resolved_at timestamptz,
  ticket_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists gathering_walkins_client_uq on gathering_walkins (workspace_id, client_id) where client_id is not null;

-- Part C, paid tickets (behind settings.ticketsPaid as well).
alter table gatherings add column if not exists slate text;
alter table ticket_types add column if not exists fmv_cents int check (fmv_cents is null or fmv_cents >= 0);
alter table ticket_types add column if not exists fmv_note text;
alter table ticket_orders add column if not exists fmv_cents int;
alter table ticket_orders add column if not exists contribution_cents int;
alter table ticket_orders add column if not exists checkout_id uuid;
alter table ticket_orders add column if not exists payment_id uuid;
alter table ticket_orders add column if not exists gift_id uuid;
alter table ticket_orders add column if not exists flag text;
alter table ticket_orders add column if not exists paid_on date;
alter table tickets add column if not exists fmv_cents int;
create index if not exists ticket_orders_checkout_idx on ticket_orders (workspace_id, checkout_id) where checkout_id is not null;
create index if not exists gathering_walkins_gathering_idx on gathering_walkins (workspace_id, gathering_id) where resolved_at is null;

-- Part D, the gala set (behind the same switch).
alter table gatherings add column if not exists seating boolean not null default false;
alter table gatherings add column if not exists waitlist boolean not null default false;
alter table gatherings add column if not exists offer_hours int not null default 24 check (offer_hours between 1 and 168);
alter table gatherings add column if not exists text_reminders boolean not null default false;
alter table gatherings add column if not exists followed_up_at timestamptz;
create table if not exists gathering_hosts (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  gathering_id uuid not null references gatherings(id) on delete cascade,
  person_id uuid not null references persons(id) on delete cascade,
  code_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists gathering_hosts_one_uq on gathering_hosts (gathering_id);
create unique index if not exists gathering_hosts_code_uq on gathering_hosts (code_hash) where code_hash is not null;

create table if not exists gathering_tables (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  gathering_id uuid not null references gatherings(id) on delete cascade,
  name text not null,
  seats int not null default 8 check (seats between 1 and 40),
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists gathering_tables_idx on gathering_tables (workspace_id, gathering_id) where deleted_at is null;
alter table tickets add column if not exists table_id uuid;
create index if not exists tickets_table_idx on tickets (workspace_id, table_id) where table_id is not null;

create table if not exists ticket_waitlist (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  gathering_id uuid not null references gatherings(id) on delete cascade,
  type_id uuid not null references ticket_types(id),
  person_id uuid references persons(id) on delete cascade,
  units int not null default 1 check (units between 1 and 20),
  status text not null default 'waiting' check (status in ('waiting', 'offered', 'claimed', 'expired', 'left')),
  order_id uuid,
  code_hash text,
  offered_until timestamptz,
  offered_at timestamptz,
  site_action_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ticket_waitlist_idx on ticket_waitlist (workspace_id, gathering_id, status, created_at);
create unique index if not exists ticket_waitlist_code_uq on ticket_waitlist (code_hash) where code_hash is not null;
create index if not exists ticket_waitlist_person_idx on ticket_waitlist (workspace_id, person_id);
create unique index if not exists ticket_waitlist_one_uq on ticket_waitlist (workspace_id, gathering_id, person_id) where status in ('waiting', 'offered');

create table if not exists ticket_promos (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  gathering_id uuid not null references gatherings(id) on delete cascade,
  code text not null check (code ~ '^[A-Za-z0-9-]{3,30}$'),
  percent_off int check (percent_off is null or percent_off between 1 and 100),
  amount_off_cents int check (amount_off_cents is null or amount_off_cents >= 1),
  members boolean not null default false,
  type_id uuid,
  max_uses int check (max_uses is null or max_uses >= 1),
  used int not null default 0,
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  stopped_at timestamptz
);
create unique index if not exists ticket_promos_code_uq on ticket_promos (workspace_id, gathering_id, upper(code)) where stopped_at is null;
alter table ticket_types add column if not exists member_price_cents int check (member_price_cents is null or member_price_cents = 0 or member_price_cents >= 100);

create table if not exists ticket_addons (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  gathering_id uuid not null references gatherings(id) on delete cascade,
  name text not null,
  price_cents int not null default 0 check (price_cents = 0 or price_cents >= 100),
  fmv_cents int check (fmv_cents is null or fmv_cents >= 0),
  fmv_note text,
  quantity int check (quantity is null or quantity >= 0),
  max_per_order int not null default 4 check (max_per_order between 1 and 50),
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  stopped_at timestamptz
);
create index if not exists ticket_addons_idx on ticket_addons (workspace_id, gathering_id);
create table if not exists ticket_order_addons (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  order_id uuid not null references ticket_orders(id) on delete cascade,
  addon_id uuid not null references ticket_addons(id),
  gathering_id uuid not null references gatherings(id) on delete cascade,
  qty int not null check (qty between 1 and 50),
  price_cents int not null default 0,
  fmv_cents int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ticket_order_addons_idx on ticket_order_addons (workspace_id, order_id);
create index if not exists ticket_order_addons_addon_idx on ticket_order_addons (workspace_id, addon_id);
alter table ticket_orders add column if not exists promo_id uuid;
alter table ticket_orders add column if not exists cal_hash text;
create unique index if not exists ticket_orders_cal_uq on ticket_orders (cal_hash) where cal_hash is not null;
-- A refund Stripe said no to for good is a new attempt when it is asked
-- for again (payments/refunds.js): its idempotency key names the attempt,
-- or Stripe would replay the refusal it gave the old key for a day.
alter table stripe_payments add column if not exists refund_attempt int not null default 0;
`;

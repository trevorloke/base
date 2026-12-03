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
`;

-- The control centre's own database (base-platform-db). Run at every start;
-- every statement is idempotent. It holds no people, no client database
-- address and no Render key. With a Render key set on the service, it keeps
-- Render's ids for each campaign's service and database and one row per
-- change asked for there: ids, names and states, never a setting's value
-- and never anything Render answered.

-- The one operator. Password: scrypt (server/lib/auth.js hashPassword).
-- Authenticator key: AES-256-GCM, key = HKDF(OPS_SECRET, info 'base.win/ops-totp/v1').
-- setup_code_hash: HMAC-SHA256(HKDF(OPS_SECRET, 'base.win/ops-setup/v1'), OPS_SETUP_CODE) at setup.
create table if not exists operators (
  id uuid primary key,
  email text not null,
  name text not null,
  password_hash text not null,
  totp_sealed text not null,
  totp_last_step bigint,
  recovery jsonb not null default '[]',
  recovery_salt text not null,
  setup_code_hash text not null,
  fails int not null default 0,          -- wrong codes after a right password
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists operators_one on operators ((true));
-- Every setup makes a new device epoch (as do a recovery-code sign-in and the
-- wrong-code lock): the known-browser marks are signed over it, so each of
-- those forgets every browser, whatever setup code comes back later.
alter table operators add column if not exists device_epoch text;
update operators set device_epoch = md5(random()::text || clock_timestamp()::text) where device_epoch is null;

-- Setup in progress: a ticket per browser, ten minutes, its hash in a cookie.
create table if not exists operator_setup (
  token_hash text primary key,
  email text, name text, password_hash text,
  totp_sealed text, recovery jsonb, recovery_salt text,
  setup_code_hash text not null,         -- the code current when the ticket was made
  expires_at timestamptz not null
);

-- Tries per setup code (30 in all, then a new code is needed).
create table if not exists setup_tries (
  code_hash text primary key,            -- the same HMAC as setup_code_hash
  n int not null default 0
);

create table if not exists ops_sessions (
  token_hash text primary key,
  operator_id uuid not null references operators(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  code_at timestamptz not null,          -- the last right code (sign-in or step-up)
  expires_at timestamptz not null        -- created_at + 12 h
);

create table if not exists campaigns (
  name text primary key check (name ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  display text not null,
  kind text not null default 'client' check (kind in ('client', 'sample', 'hq', 'pool')),
  values jsonb not null default '{}',    -- the wizard's campaign values (city, province, rules, tz, races); no secrets
  created_at timestamptz not null default now(),
  archived_at timestamptz
);

-- A client and HQ have 'production'; the sample has 'staging'. Pinned identity.
create table if not exists environments (
  campaign text not null references campaigns(name),
  env text not null check (env in ('production', 'staging')),
  server_url text,                       -- the Render address the owner pasted, normalized origin
  instance text,                         -- pinned from the first health that matched server_url
  instance_at timestamptz,
  primary key (campaign, env)
);
create unique index if not exists environments_server_uq on environments (server_url) where server_url is not null;
create unique index if not exists environments_instance_uq on environments (instance) where instance is not null;

-- base.win's one shared sample (staging), listed at the top.
insert into campaigns (name, display, kind) values ('sample', 'Sample (staging)', 'sample') on conflict (name) do nothing;
insert into environments (campaign, env) values ('sample', 'staging') on conflict (campaign, env) do nothing;

-- base.win HQ (hq.base.win): base.win's own CRM, the company's contacts and
-- people. It runs the same product from the production branch, so it is
-- checked like a client, but it is not a campaign: one row, made here, on
-- its own card. A database made before held only 'client' and 'sample', and
-- create table won't change a rule that is already there, so the rule is
-- widened once here (afterwards it already names 'hq').
do $$
declare
  old_rule record;
begin
  for old_rule in select conname from pg_constraint
      where conrelid = 'campaigns'::regclass and contype = 'c'
        and pg_get_constraintdef(oid) like '%kind%' and pg_get_constraintdef(oid) not like '%''hq''%' loop
    execute format('alter table campaigns drop constraint %I', old_rule.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'campaigns'::regclass and conname = 'campaigns_kind_check') then
    alter table campaigns add constraint campaigns_kind_check check (kind in ('client', 'sample', 'hq'));
  end if;
end $$;
-- Before HQ had its own place, the only way to add it was as a client, and
-- its short name could only be hq (its address is hq.base.win). Such a row
-- is HQ: it becomes HQ in place, keeping its address, pinned server, checks,
-- ticks and log. It can't be archived any more, so it is brought back if it
-- was. hq is kept for base.win now, so no other client can have the name.
update campaigns set kind = 'hq', archived_at = null where name = 'hq' and kind = 'client';
insert into campaigns (name, display, kind) values ('hq', 'base.win HQ', 'hq') on conflict (name) do nothing;
insert into environments (campaign, env) values ('hq', 'production') on conflict (campaign, env) do nothing;
-- Only ever one HQ.
create unique index if not exists campaigns_one_hq on campaigns ((true)) where kind = 'hq';

-- Ready servers (pool.mjs): a server and its own database, made in Render
-- ahead of time, each waiting for the next person who signs up. Each is a
-- row of its own kind, never on the campaigns list. A database made before
-- names only the three kinds above, and create table won't change a rule
-- that is already there, so the rule is widened once here, the same way as
-- for HQ (afterwards it already names 'pool').
do $$
declare
  old_rule record;
begin
  for old_rule in select conname from pg_constraint
      where conrelid = 'campaigns'::regclass and contype = 'c'
        and pg_get_constraintdef(oid) like '%kind%' and pg_get_constraintdef(oid) not like '%''pool''%' loop
    execute format('alter table campaigns drop constraint %I', old_rule.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'campaigns'::regclass and conname = 'campaigns_kind_check') then
    alter table campaigns add constraint campaigns_kind_check check (kind in ('client', 'sample', 'hq', 'pool'));
  end if;
end $$;
-- A ready server's size: small or standard. Empty on every other row.
alter table campaigns add column if not exists pool_plan text check (pool_plan in ('small', 'standard'));

-- via: 'server' is the Render address saved for it; 'public' is a client's
-- own address, https://<name>.base.win.
create table if not exists checks (
  id bigserial primary key,
  campaign text not null,
  env text not null,
  via text not null check (via in ('server', 'public')),
  at timestamptz not null default now(),
  answering boolean not null,
  status int, ms int,
  database text, commit text, build text,
  tz_current boolean,
  env_reported text,
  own_origin text,
  instance text,
  address text,
  entry text,
  platform_kids jsonb,
  setup_open boolean,
  problem text                           -- error name only, never a body
);
create index if not exists checks_recent on checks (campaign, env, via, at desc);
-- Whether the campaign's workspace exists (health campaignMade). setup_open
-- is false on any server holding the control centre's key, made or not.
alter table checks add column if not exists campaign_made boolean;
-- Where the campaign keeps its data (health store): 'postgres', or 'embedded'
-- for the built-in database, which is not a real one. Null from a server
-- too old to say.
alter table checks add column if not exists store text;
-- Whether the campaign requires two-step sign-in for managers, treasurers
-- and staff (health twoStepRequired). Null from a server too old to say.
alter table checks add column if not exists two_step_required boolean;
-- A database made when the second check was kept under via 'door' (first
-- through the door, later at the client's own address): via was
-- 'server' or 'door', and each check kept whether the door's key was set.
-- Those checks are kept and named 'public', the second check's name now;
-- this runs once (afterwards the rule already names 'public').
do $$
begin
  if exists (select 1 from pg_constraint
      where conrelid = 'checks'::regclass and conname = 'checks_via_check'
        and pg_get_constraintdef(oid) not like '%''public''%') then
    alter table checks drop constraint checks_via_check;
    update checks set via = 'public' where via = 'door';
    alter table checks add constraint checks_via_check check (via in ('server', 'public'));
  end if;
end $$;
alter table checks drop column if exists door_key;

create table if not exists checklist (
  campaign text not null references campaigns(name),
  item text not null,
  done_at timestamptz,
  done_by text check (done_by in ('auto', 'you')),
  primary key (campaign, item)
);
-- The tick for "its own address answers" was kept as 'address' by an
-- earlier control centre; it is 'public' now. Kept, under its new name.
update checklist c set item = 'public' where item = 'address'
  and not exists (select 1 from checklist d where d.campaign = c.campaign and d.item = 'public');

-- The operator log: append-only, chained with server/lib/events.js canonical()
-- and chainHash(prev, seq, action, 'campaign', campaign || '', 'create',
-- operator_id, sha256(canonical(payload))).
create table if not exists ops_chain (id int primary key check (id = 1), seq bigint not null, last_hash text not null);
insert into ops_chain (id, seq, last_hash) values (1, 0, '') on conflict (id) do nothing;
create table if not exists ops_log (
  seq bigint primary key,
  at timestamptz not null default now(),
  operator_id uuid,
  action text not null,
  campaign text,
  payload jsonb not null,
  payload_hash text not null,
  hash text not null
);

-- Render's ids for a campaign's service and database (ids only; cleared with the pin when the address changes).
alter table environments add column if not exists render_service text;
alter table environments add column if not exists render_db text;
create unique index if not exists environments_render_service_uq on environments (render_service) where render_service is not null;
create unique index if not exists environments_render_db_uq on environments (render_db) where render_db is not null;
-- One row per Render change asked for: the page shown, the one change at a
-- time per campaign, and the limits on how many (so they hold across a restart).
create table if not exists render_jobs (
  id text primary key,                   -- 128 random bits; the confirm page's hidden field
  campaign text not null references campaigns(name),
  env text not null,
  what text not null,                    -- link | deploy | restart | key | domain | close-db
  target text,                           -- Render's id for the service or database
  detail jsonb not null default '{}',    -- label, setting (a NAME) and which step has no answer; never a value
  state text not null check (state in ('asked', 'running', 'done', 'failed', 'unknown')),
  asked_in text not null,                -- sha256(session token hash + job id): compares only, opens nothing
  asked_at timestamptz not null default now(),
  began_at timestamptz, ended_at timestamptz,
  problem text                           -- a problem's word or a status; never a body
);
create unique index if not exists render_jobs_one_running on render_jobs (campaign) where state = 'running';
create index if not exists render_jobs_recent on render_jobs (campaign, asked_at desc);

-- ── Self-serve sign-up (signup-runner.mjs, the Sign-ups page) ──
-- Someone signs up and pays at base.win/start (HQ's sign-up desk), and
-- the runner gives them a ready server: ids, times and states only. A
-- person's name, email and phone stay at HQ; the runner holds them in
-- memory only, for the one set-up call.
-- A campaign made that way, from a ready server. False on every other row.
alter table campaigns add column if not exists selfserve boolean default false;
-- How the server says its first set-up may come (health bootstrap:
-- 'signed', 'secret' or 'off'): a ready server is given out only while it
-- says 'signed'. Null from a release too old to say, or asked anywhere but
-- its own address.
alter table checks add column if not exists bootstrap text;
-- The nightly check of the campaign's books (health books): 'ok', or
-- 'broken' when the newest check of its event log failed. Null before the
-- first check, from a release too old to say, or asked anywhere but its
-- own address.
alter table checks add column if not exists books text;

-- The sign-ups' settings: one row. Off and 0 until an operator changes
-- them with a code typed for it.
create table if not exists signup_settings (
  id int primary key check (id = 1),
  mode text not null default 'off' check (mode in ('off', 'preview', 'open')),
  per_day int not null default 0 check (per_day between 0 and 10),
  total int not null default 0 check (total between 0 and 25),
  keep int not null default 0 check (keep between 0 and 5),
  refill boolean not null default false,
  auto_address boolean not null default false,
  temp_link boolean not null default true,
  breaker_at timestamptz,                -- sales paused after two set-ups failed, until an operator resumes
  resumed_at timestamptz,                -- the last resume: failures before it don't pause sales again
  lease_by text,                         -- the process running the sign-ups now: a random word
  lease_until timestamptz,
  said_ok_at timestamptz                 -- HQ's desk last took what this side said
);
insert into signup_settings (id) values (1) on conflict (id) do nothing;
-- "Add addresses by themselves" (signup-address.mjs) is off until an
-- operator turns it on with a code typed for it, as every setting here is.
-- The row was first made holding "on", before there was anything to turn
-- on or a way to choose: so it is off until the log has someone choosing
-- (signup.auto-address), and theirs from then on.
update signup_settings set auto_address = false
  where id = 1 and auto_address and not exists (select 1 from ops_log where action = 'signup.auto-address');

-- One row per sign-up given a ready server.
create table if not exists selfserve (
  signup_id text primary key,            -- HQ's id for the sign-up
  campaign text not null references campaigns(name),
  pool text not null,                    -- the ready server it was given (that row is archived)
  kind text check (kind in ('candidate', 'slate', 'nomination', 'organization', 'fundraising')),
  state text not null check (state in ('claimed', 'bootstrapped', 'reported', 'live', 'needs_person')),
  tries int not null default 0,
  next_try_at timestamptz,
  problem text,                          -- why it needs a person, in a few words; never a body
  paid_at timestamptz,
  claimed_at timestamptz not null default now(),
  bootstrapped_at timestamptz,
  reported_at timestamptz,
  live_at timestamptz,
  failed_at timestamptz                  -- when it last came to need a person
);
-- A sign-up's own address, added by itself (signup-address.mjs): where
-- that has got to, in words and times only. Never a record, a host or an
-- answer of Cloudflare's or Render's.
-- address_step: null until Render lists the address, then 'check' (Render
-- is asked to check it), then 'done' (Render has confirmed it).
alter table selfserve add column if not exists address_step text check (address_step in ('check', 'done'));
-- Tries that didn't get the address listed in Render: 10 at most in all.
alter table selfserve add column if not exists address_tries int not null default 0;
-- When Render first listed the address: its checks are 30 seconds apart
-- for 30 minutes from then, and 5 minutes apart after.
alter table selfserve add column if not exists address_at timestamptz;
-- When its next step is due. A step in hand holds it a few minutes ahead,
-- so no second one starts beside it.
alter table selfserve add column if not exists address_next_at timestamptz;
-- Why its address needs a person (with state 'needs_person'), or what its
-- last try said: one word from a short list (words.mjs has the words for
-- it); never a body.
alter table selfserve add column if not exists address_problem text;
-- When an operator pressed Try the address again: once per sign-up.
alter table selfserve add column if not exists address_again_at timestamptz;
-- When HQ took the word that its set-up stopped (state 'needs_person',
-- no address_problem). Until then the runner tells it again, a minute
-- apart (next_try_at), whatever the mode.
alter table selfserve add column if not exists problem_told_at timestamptz;

-- Approve or refuse a sign-up HQ holds for review: sent with the next
-- state HQ takes.
create table if not exists signup_actions (
  id bigserial primary key,
  signup_id text not null,
  act text not null check (act in ('approve', 'refuse')),
  made_at timestamptz not null default now(),
  sent_at timestamptz
);

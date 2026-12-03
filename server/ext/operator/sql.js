// base.win support (the control centre's way in; see index.js).
//   platform_identity  this server's instance id: made once, never changed,
//                      shown in health. Not a secret. A token names it, so
//                      one meant for another server (or this one before its
//                      database was made again) is refused.
//   operator_entries   each token used (its nonce: a token works once),
//                      kept 8 days for Today's line.
//   operator_links     the account the control centre's operator is here.
//   users.support      an account an entry made: no password, so no sign-in
//                      by password, Google or a reset link.
//   sessions.entry     a sign-in an entry made: its nonce and the key that
//                      opened it (lib/auth.js loadContext ends it when its
//                      visit ends or the key is no longer held).
//   support_visits     each visit base.win support asked for (visits.js):
//                      the reason, a manager's yes or no, until when, when
//                      it started and ended. Kept: the campaign's record.
//   sessions.visit_id  the visit a sign-in belongs to (none while setting
//                      up a campaign with no manager of its own yet).
// Only token hashes elsewhere; nothing here is exported.
// The instance: 16 random bytes as 22 base64url characters, made by the
// database itself so each database gets its own (not a secret: unique is
// all it needs to be). Only the first ever stored counts.
const FRESH = `translate(rtrim(encode(decode(md5(random()::text || clock_timestamp()::text), 'hex'), 'base64'), '='), '+/', '-_')`;

export const sql = `
create table if not exists platform_identity (
  id int primary key check (id = 1),
  instance text not null,
  created_at timestamptz not null default now()
);
insert into platform_identity (id, instance) values (1, ${FRESH}) on conflict (id) do nothing;

create table if not exists operator_entries (
  nonce text primary key,
  operator_id text not null,
  kid text not null,
  workspace_id uuid references workspaces(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  iat timestamptz not null,
  exp timestamptz not null,
  used_at timestamptz not null default now()
);
create index if not exists operator_entries_used_idx on operator_entries (used_at);
create index if not exists operator_entries_ws_idx on operator_entries (workspace_id, used_at desc);

create table if not exists operator_links (
  operator_id text primary key,
  user_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table users add column if not exists support boolean not null default false;
-- A link is only ever to an account an entry made; any other (an older
-- entry's) goes, with any sign-in an entry made for it.
delete from operator_links where user_id in (select id from users where not support);
alter table sessions add column if not exists entry text;
alter table sessions add column if not exists entry_kid text;
delete from sessions where entry is not null and user_id in (select id from users where not support);

create table if not exists support_visits (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  operator_id text not null,
  reason text not null,
  ask_nonce text unique,
  asked_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references users(id) on delete set null,
  approved boolean,
  hours int,
  until timestamptz,
  user_id uuid references users(id) on delete set null,
  started_at timestamptz,
  ended_at timestamptz,
  ended_by uuid references users(id) on delete set null
);
create index if not exists support_visits_ws_idx on support_visits (workspace_id, asked_at desc);
alter table sessions add column if not exists visit_id uuid;
`;

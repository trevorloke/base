// A manager can delete a person: the tables that stay behind. All additive;
// nothing here removes or rewrites a row at start-up.
//
//   erased_persons      the ids of people who were deleted, and nothing
//                       else: a phone's queued write can't bring one back
//   person_erasures     that it happened: who, when, how, counts only
//   contact_blocks      "never again" for an address or number (lib/blocks.js)
//   contact_block_keys  the campaign's key for those fingerprints (never exported)
//   imports             each people import from now on; and, where the
//                       import said, its file: file_name, the tag given to
//                       every row, the fields its columns were mapped to
//                       (mapped) and whether any row carried a voter number
//                       (voter_numbers). Empty on an import from before
//                       these were kept: not known, never a guess
//   import_people       who an import created, and who it only added to
//   events.erased_at    this entry's details were removed on purpose
//   events.erase_id     …by this delete
export const sql = `
create table if not exists erased_persons (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  person_id uuid not null,
  erase_id uuid not null,
  erased_at timestamptz not null default now(),
  primary key (workspace_id, person_id)
);
create table if not exists person_erasures (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  by_user uuid references users(id),
  at timestamptz not null default now(),
  how text not null check (how in ('one', 'list', 'selection', 'import')),
  source_ref uuid,
  people int not null,
  removed jsonb not null default '{}',
  kept jsonb not null default '{}',
  blocks int not null default 0
);
create index if not exists person_erasures_ws_idx on person_erasures (workspace_id, at);
create table if not exists contact_blocks (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  channel text not null check (channel in ('email', 'text', 'call')),
  key_hash text not null,
  reason text not null,
  since timestamptz not null default now(),
  erase_id uuid,
  lifted_at timestamptz,
  unique (workspace_id, channel, key_hash)
);
create table if not exists contact_block_keys (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  salt text not null
);
create table if not exists imports (
  id uuid primary key,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  by_user uuid references users(id),
  started_at timestamptz not null default now(),
  rows int not null default 0,
  created int not null default 0,
  filled int not null default 0
);
create index if not exists imports_ws_idx on imports (workspace_id, started_at);
alter table imports add column if not exists file_name text;
alter table imports add column if not exists tag text;
alter table imports add column if not exists mapped jsonb;
alter table imports add column if not exists voter_numbers boolean;
create table if not exists import_people (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  import_id uuid not null references imports(id) on delete cascade,
  person_id uuid not null,
  what text not null check (what in ('created', 'filled')),
  primary key (import_id, person_id)
);
create index if not exists import_people_person_idx on import_people (person_id);
alter table events add column if not exists erased_at timestamptz;
alter table events add column if not exists erase_id uuid;
create index if not exists events_erased_idx on events (workspace_id, erase_id) where erase_id is not null;
`;

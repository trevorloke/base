// The demo's own tables (DEMO.md 3.4). Made only on the demo, in the mode
// where every visitor has a private sample of their own, after the start
// has found the database to be the demo's (lib/demoguard.js lockDemo). On a
// client's server and on staging demoSchema does nothing: these tables are
// never made there. Each statement only adds (create … if not exists), so
// running it again changes nothing.
//
//   demo_sandboxes   one row for each visitor's sample: which campaign it
//                    is, its two made-up accounts, when a visitor started
//                    it and when it ends (never moved later)
//   demo_counts      counts only, by day: how many samples were shown,
//                    made, ended. Nothing about any one visitor
import { demoOn } from '../lib/demoguard.js';

export const DEMO_SQL = `
create table if not exists demo_sandboxes (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  kind text not null,
  place text not null,
  country text,
  manager_id uuid not null,
  volunteer_id uuid not null,
  made_at timestamptz not null default now(),
  started_at timestamptz,
  expires_at timestamptz,
  state text not null check (state in ('making', 'pooled', 'ready', 'failed'))
);
create index if not exists demo_sandboxes_expiry on demo_sandboxes (expires_at);
create table if not exists demo_counts (
  day date not null,
  kind text not null,
  place text not null,
  country text not null default '',
  what text not null,
  n integer not null default 0,
  primary key (day, kind, place, country, what)
);
`;

const made = new WeakSet();
// → true when the tables are there (made now or before); false off the demo.
export const demoSchema = async (db) => {
  if (!demoOn()) return false;
  if (made.has(db)) return true;
  await db.exec(DEMO_SQL);
  made.add(db);
  return true;
};

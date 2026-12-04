// Website numbers' tables (index.js). Additive only: three new tables and
// one new column on site_settings, nothing else of anyone's touched.
//
//   site_visit_salts   one random salt per campaign per day: the visitor's
//                      mark is sha256(salt, address, browser), so a mark
//                      can't be traced back once the salt is gone. Deleted
//                      the day after next (jobs.js), never exported.
//   site_visit_seen    the day's marks already counted (so a second view the
//                      same day is a view, not a visitor), by website and
//                      scope ('' the whole site, 'p:<page>' one page).
//                      Deleted with the salts, never exported.
//   site_stats_daily   the numbers: per campaign, website (site_key: '' the
//                      main site, a microsite's id, 'ext' the website hosted
//                      elsewhere), day, dimension and key — views, visitors,
//                      forms started, conversions and their amounts. Never a
//                      person, an address, a browser or a mark. Kept 25
//                      months.
//   site_settings.insights   { ga4, gtm, meta_pixel, origins[], weekly_email }
//                      — the campaign's own analytics tags (tags.js), the
//                      other addresses its script may count from, and
//                      whether managers get the Monday email.
//
// dim: total · page · pageid · referrer · source · medium · campaign ·
// device · lang · country · form (key page_id:module_id:kind) · conv
// (the external site's conversions, key the kind).
export const sql = `
create table if not exists site_visit_salts (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  day date not null,
  salt text not null,
  primary key (workspace_id, day)
);

create table if not exists site_visit_seen (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  day date not null,
  site_key text not null,
  scope text not null default '',
  hash text not null,
  primary key (workspace_id, day, site_key, scope, hash)
);

create table if not exists site_stats_daily (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  site_key text not null default '',
  day date not null,
  dim text not null,
  key text not null default '',
  views int not null default 0,
  visitors int not null default 0,
  starts int not null default 0,
  conversions int not null default 0,
  amount_cents bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, site_key, day, dim, key)
);
create index if not exists site_stats_daily_day_idx on site_stats_daily (workspace_id, day);

alter table site_settings add column if not exists insights jsonb not null default '{}';
`;

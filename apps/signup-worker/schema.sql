-- D1 database for base.win sign-ups.  wrangler d1 execute basewin-signups --file=schema.sql --remote
CREATE TABLE IF NOT EXISTS signups (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL,              -- secret in the status-page link
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  org_name TEXT NOT NULL,
  org_type TEXT NOT NULL,
  office TEXT,
  country TEXT,
  region TEXT,
  city TEXT,
  election_date TEXT,
  slug TEXT NOT NULL,
  plan TEXT NOT NULL,
  terms_version TEXT NOT NULL,      -- which User Agreement they accepted
  terms_accepted_at TEXT NOT NULL,
  terms_ip TEXT,
  terms_user_agent TEXT,
  status TEXT NOT NULL,             -- awaiting_payment, paid, provisioning, queued_for_review, needs_attention, live, expired
  stage TEXT,
  stage_started_at TEXT,
  step INTEGER DEFAULT 0,
  attempts INTEGER DEFAULT 0,
  error TEXT,
  stripe_session_id TEXT,
  stripe_customer_id TEXT,
  paid_at TEXT,
  render_pg_id TEXT,
  render_service_id TEXT,
  service_host TEXT,
  bootstrap_secret TEXT,            -- cleared once the campaign is live
  sign_in_url TEXT,                 -- cleared once emailed
  live_at TEXT,
  lease_until TEXT,                 -- one pass at a time: set while a pass works on the row
  ga_client_id TEXT,                -- Google Analytics' id for the browser, sent only after a yes to cookies
  ga_session_id TEXT                -- and for its visit, so the purchase joins that visit
);
-- A database made before lease_until: ALTER TABLE signups ADD COLUMN lease_until TEXT;
-- A database made before ga_client_id: ALTER TABLE signups ADD COLUMN ga_client_id TEXT;
-- A database made before ga_session_id: ALTER TABLE signups ADD COLUMN ga_session_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS signups_slug_active ON signups(slug) WHERE status NOT IN ('expired','cancelled');
CREATE INDEX IF NOT EXISTS signups_status ON signups(status, updated_at);

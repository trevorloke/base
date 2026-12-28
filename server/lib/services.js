// The campaign's own switches for the services billed by use (lib/usage.js
// counts them): texts and calls, email, website translation, and Google's
// map and address lookups. A service costs the campaign money, so on a new
// campaign each one is off until one of its managers turns it on, having
// seen what it costs (Settings → Usage).
//
//   · A campaign has a row per service only if it began under this rule
//     (startsOff: a client's server in production, as two-step sign-in
//     does). A campaign from before has no rows and everything it had stays
//     on. Moving those over is a row written per service, nothing more.
//   · Email the product can't work without (sign-in, security, receipts,
//     an invitation to join) is sent whatever the switch says: the senders
//     never ask about an email marked essential.
//   · The senders ask here at the one place each service leaves the server
//     (serviceOff). They rarely know which campaign they are sending for; a
//     client's server holds one, and that one's switches are the answer.
//     On a server with several campaigns and no campaign named, nothing is
//     held: there is no one switch to read.
//
// What is kept is read again every 5 s or so, and is right at once after a
// change made on this server.
import { getDb } from '../db/client.js';
import { envName } from './envname.js';
import { onDemo } from './demo.js';

// 'text' covers texts and calls: one Twilio number does both.
export const SWITCHES = ['text', 'email', 'translate', 'map'];
// Which switch a metered service answers to (lib/usage.js SERVICES).
export const SWITCH_OF = { text: 'text', call: 'text', number: 'text', email: 'email', translate: 'translate', map: 'map', lookup: 'map' };
export const OFF_WORDS = {
  text: 'Texts and calls are off for this campaign. A manager turns them on in Settings → Usage',
  email: 'Email is off for this campaign. A manager turns it on in Settings → Usage',
  translate: 'Website translation is off for this campaign. A manager turns it on in Settings → Usage',
  map: 'Google’s map and address lookup are off for this campaign. A manager turns them on in Settings → Usage',
};

export const SWITCH_SQL = `
create table if not exists service_switches (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  service text not null,
  is_on boolean not null default false,
  decided_by uuid,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, service)
);
`;

// A new campaign's services start off on a client's server in production.
// Staging, the demo and a developer's machine hold samples, with senders
// that are stand-ins or held (lib/sandbox.js).
export const startsOff = (env = process.env) => envName(env) === 'production' && !onDemo();
export const startOff = async (tx, workspaceId) => {
  for (const s of SWITCHES) {
    await tx.query('insert into service_switches (workspace_id, service, is_on) values ($1, $2, false) on conflict do nothing', [workspaceId, s]);
    kept.rows.set(`${workspaceId}/${s}`, false);
  }
  // Known at once, before the next read: this may be the server's one campaign.
  kept.count += 1;
  kept.only = kept.count === 1 ? workspaceId : null;
  kept.at = 0;
};

// What was last read. A sender can be inside a campaign's write, where a
// read of its own would wait on that same write, so the senders never
// read: they get what is kept, and a fresh read is started for next time.
// A change made here (a new campaign, a manager's switch) is kept at once.
let kept = { at: 0, rows: new Map(), only: null, count: 0 };
let loading = null;
export const forgetSwitches = () => { kept = { at: 0, rows: new Map(), only: null, count: 0 }; };
export const loadSwitches = async (db) => {
  const rows = (await db.query('select workspace_id, service, is_on from service_switches')).rows;
  const ws = (await db.query('select id from workspaces limit 2')).rows;
  kept = { at: Date.now(), rows: new Map(rows.map((r) => [`${r.workspace_id}/${r.service}`, r.is_on === true])), only: ws.length === 1 ? ws[0].id : null, count: ws.length };
};
const refresh = () => {
  if (Date.now() - kept.at < 5000 || loading) return;
  loading = (async () => { try { await loadSwitches(await getDb()); } catch { kept.at = Date.now(); /* no table yet: nothing is off */ } finally { loading = null; } })();
};
const offIn = (service, workspaceId) => {
  const ws = workspaceId || kept.only;
  const sw = SWITCH_OF[service];
  return Boolean(ws && sw) && kept.rows.get(`${ws}/${sw}`) === false;
};
// → null when the service may be used, else the words for why not.
export const serviceOff = (service, { workspaceId = null } = {}) => {
  refresh();
  return offIn(service, workspaceId) ? OFF_WORDS[SWITCH_OF[service]] : null;
};
export const serviceOffNow = (service, workspaceId = null) => Boolean(serviceOff(service, { workspaceId }));

// What a campaign's Usage screen shows: null when it has no switches (a
// campaign from before: everything stays on), else each one's state.
export const switchesOf = async (q, workspaceId) => {
  const rows = (await q.query('select service, is_on from service_switches where workspace_id = $1', [workspaceId])).rows;
  if (!rows.length) return null;
  const by = new Map(rows.map((r) => [r.service, r.is_on === true]));
  return SWITCHES.map((service) => ({ service, on: by.get(service) ?? true }));
};

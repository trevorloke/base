// Ready servers: a server and its own database, made in Render ahead of
// time, each waiting for the next person who signs up (a later release
// gives one to them). Each is a campaigns row of kind 'pool', named pool-
// and six random letters and digits, never on the campaigns list, with its
// size in pool_plan:
//   small     a Starter service and a Basic 256 MB database (about $13 a month)
//   standard  a Starter service and a Basic 1 GB database (about $26 a month)
// Its service is base-win-pool-xxxxxx and its database base-win-pool-xxxxxx-db,
// closed to the internet; its settings are a ready server's only
// (render-guard.mjs poolSettings): nothing about anyone, and no address.
//
// It is made by Make it in Render's own steps (render-make.mjs): the same
// gate, a look before each create, "Asked Render to…" on the log before
// Render is asked, and nothing ever deleted. A press (Make a ready server on
// the Render page, with a code typed for it) runs startPoolMake(), which,
// in one transaction with its own "Asked Render to…" line, refuses unless:
//   the gate is open: Check Render’s answers passed with the sample
//     connected, on this version, in this workspace (a Small one also needs
//     base-platform-db read with its plan);
//   fewer than 5 ready servers are waiting (not archived); and
//   fewer than 3 were made in the last 24 hours. Make it in Render's two
//     campaigns a day are counted apart: neither counts the other.
// Nothing here runs on a timer or at start: only a request calls it.
import { randomBytes } from 'node:crypto';
import { sha256 } from './ops-auth.mjs';
import { appendLog } from './log.mjs';
import { createCampaign, getCampaign, newPoolName, entryState } from './campaigns.mjs';
import { makeNames } from './render-guard.mjs';
import { makeGate, makeState, makeWords, runMake, finished, MAKE_WORDS, WAITS } from './render-make.mjs';
import { platformKeys } from './keys.mjs';
import { NO_KEY_WORDS } from './pages/desk.mjs';

export const POOL_MAX = 5;
export const POOL_MAKES_A_DAY = 3;
export const POOL_PLANS = ['small', 'standard'];
// The campaign part of the press's address: no short name can be this.
export const POOL_PRESS = '_pool';
const POOL_DISPLAY = 'Ready server';
// The line that makes the row: a press (an operator's), or a refill (a
// later release's, nobody's).
const POOL_ACTIONS = { make: 'pool.make', refill: 'pool.refill' };

// Why a press can't go ahead, in one line.
export const POOL_WORDS = {
  gate: 'Ready servers can be made once Check Render’s answers has passed with Sample (staging) connected.',
  workspace: MAKE_WORDS['other-workspace'](),
  'no-key': NO_KEY_WORDS,
  small: 'Small waits until Check Render’s answers reads base-platform-db’s plan as Basic 256 MB.',
  max: `There are ${POOL_MAX} ready servers already: the most at once.`,
  day: `${POOL_MAKES_A_DAY} ready servers were made in the last 24 hours: the most a day. Make the next one tomorrow.`,
  made: 'This ready server is made in Render already. Nothing more to make.',
};
export const POOL_LIMITS = ['max', 'day'];

// How many are waiting, and how many were made in the last 24 hours (each
// ready server a make began on, once however many presses it took).
// except: one ready server left out of both (its own Carry on).
export const poolCounts = async (db, except = null) => (await db.query(`select
    (select count(*)::int from campaigns where kind = 'pool' and archived_at is null and name is distinct from $1::text) as waiting,
    (select count(distinct j.campaign)::int from render_jobs j join campaigns c on c.name = j.campaign
      where c.kind = 'pool' and j.what = 'make' and j.began_at > now() - interval '1 day' and j.campaign is distinct from $1::text) as today`,
[except])).rows[0];

// Why a ready server can't be made now (a key of POOL_WORDS), or null.
// gate: makeGate()'s answer; me: the workspace read now, when there is one.
export const poolRefusal = ({ gate, plan = null, counts, me = null }) => {
  if (!gate?.open || !gate.pool) return 'gate';
  if (me && me.ownerId !== gate.owner) return 'workspace';
  if (!platformKeys().length) return 'no-key';
  if (plan === 'small' && !gate.small) return 'small';
  if (counts.waiting >= POOL_MAX) return 'max';
  if (counts.today >= POOL_MAKES_A_DAY) return 'day';
  return null;
};

// One press. → { ok: true, name, state, stopped } | { ok: false, code, problem? }
//   plan      'small' | 'standard'
//   operatorId, why  a press is an operator's ('make'), after a code typed
//             for it; a refill is nobody's. Anything else is refused.
//   askedBy   the session's token hash, kept hashed with the job's id
export const startPoolMake = async (db, client, { plan, operatorId = null, why = 'make', askedBy = '', fetcher = null, waits = WAITS } = {}) => {
  if (!client || !POOL_PLANS.includes(plan) || !Object.hasOwn(POOL_ACTIONS, why) || (why === 'make') === (operatorId == null)) return { ok: false, code: 'not-allowed' };
  // The workspace Check Render’s answers saw, read before anything is written.
  const me = await client.self({ fresh: true });
  if (!me.ok) return { ok: false, code: 'render', problem: me.problem };
  const job = randomBytes(16).toString('hex');
  const short = job.slice(0, 12);
  let camp = null;
  let gate = null;
  let refusal = null;
  try {
    await db.transaction(async (tx) => {
      // The log's own lock first: two presses at once are counted one after the other.
      await tx.query('select seq from ops_chain where id = 1 for update');
      gate = await makeGate(tx, client);
      refusal = poolRefusal({ gate, plan, counts: await poolCounts(tx), me });
      if (refusal) return;
      let name = newPoolName();
      for (let i = 0; i < 3 && (await getCampaign(tx, name)); i += 1) name = newPoolName();
      const n = makeNames(name);
      await createCampaign(tx, { name, display: POOL_DISPLAY, kind: 'pool', values: {}, operatorId, action: POOL_ACTIONS[why] });
      await tx.query('update campaigns set pool_plan = $2 where name = $1', [name, plan]);
      await tx.query(`insert into render_jobs (id, campaign, env, what, target, detail, state, asked_in, began_at)
        values ($1, $2, 'production', 'make', null, $3, 'running', $4, now())`, [job, name, JSON.stringify({ label: n.service, database: n.database, plan }), sha256(`${askedBy || why}${job}`)]);
      // "Asked Render to…" is on the log, and saved, before Render is asked.
      await appendLog(tx, { operatorId, action: 'render.start', campaign: name, payload: { env: 'production', what: 'pool', job: short, plan, label: n.service, database: n.database } });
      camp = (await tx.query('select * from campaigns where name = $1', [name])).rows[0];
    });
  } catch {
    return { ok: false, code: 'busy' };
  }
  if (refusal) return { ok: false, code: refusal };
  // The steps, each with its own "Asked Render to…" line before Render is asked.
  let out;
  try {
    out = await runMake({ db, client, fetcher, camp, env: 'production', jobId: job, operatorId, gate, waits });
  } catch { out = { state: 'unknown', stopped: { code: 'error' } }; }
  await db.transaction(async (tx) => {
    await tx.query('update render_jobs set state = $2, ended_at = now(), problem = $3, detail = detail || $4::jsonb where id = $1',
      [job, out.state, out.stopped?.code || null, JSON.stringify({ stopped: out.stopped })]);
    await appendLog(tx, {
      operatorId, action: 'render.result', campaign: camp.name,
      payload: { env: 'production', what: 'pool', job: short, plan, ok: out.state === 'done', ...(out.state === 'unknown' ? { unsure: true } : {}), ...(out.stopped?.code ? { problem: out.stopped.code } : {}) },
    });
  });
  client.forget();
  return { ok: true, name: camp.name, state: out.state, stopped: out.stopped };
};

// ── The Render page's Ready servers section (what is saved here; Render isn't asked) ──
const SIZE_WORDS = { small: 'Small', standard: 'Standard' };
// A stop Carry on may well get past: the row still says Making.
const GOING_ON = ['not-ready', 'unsure-database', 'unsure-service', 'busy', 'error'];

// What the newest check of a made ready server says against what a ready
// one says, or null when it is ready: it answers from its own address on
// the server first recognised there, its database works, no organization
// is made there, nobody can sign up there, and base.win's sign-in is set
// up with base.win's key.
export const readyProblem = (envRow, server) => {
  if (!server?.answering) return 'not answering';
  if (server.own_origin !== envRow.server_url || server.env_reported !== 'production') return 'it says it is somewhere else';
  if (server.instance !== envRow.instance) return 'its server changed since it first answered';
  if (server.database !== 'ok') return 'its database isn’t reachable';
  if (server.campaign_made === true) return 'an organization is made there already';
  if (server.campaign_made !== false) return 'it doesn’t say whether an organization is made there';
  if (server.setup_open !== false) return 'anyone can sign up there';
  const entry = entryState(server);
  if (entry === 'old-release') return 'it is on a release from before base.win sign-in';
  if (entry === 'wrong-key') return 'its key for base.win is wrong';
  if (entry !== 'ready') return 'base.win sign-in isn’t set up there';
  return null;
};

// One ready server's row: v from listCampaigns, st from makeState; givenTo:
// who it was given to (a later release fills it in).
// → { name, size, state: 'making' | 'waiting' | 'ready' | 'failed' | 'given', words, carry, madeAt, readyAt, minutes }
export const poolRow = ({ v, st, givenTo = null }) => {
  const c = v.campaign;
  const e = v.envRow;
  const row = { name: c.name, size: SIZE_WORDS[c.pool_plan] || 'Size not saved', madeAt: c.created_at, readyAt: null, minutes: null, carry: false };
  if (givenTo) return { ...row, state: 'given', words: `Given to ${givenTo}` };
  if (!finished(e, st, c)) {
    const stopped = st.last?.detail?.stopped || null;
    const step = !e.render_db || ['not-ready', 'db-failed'].includes(stopped?.code) ? 'the database' : !e.render_service ? 'the service' : 'its address';
    if (st.last?.state === 'running') return { ...row, state: 'making', words: `Making: ${step}.` };
    const said = makeWords(stopped, c.name);
    if (!stopped || GOING_ON.includes(stopped.code)) return { ...row, state: 'making', words: `Making: ${step}.${said ? ` ${said}` : ''}`, carry: true };
    return { ...row, state: 'failed', words: `Failed: ${said}`, carry: true };
  }
  if (!e.instance) {
    const s = v.server;
    if (s?.answering && (s.own_origin !== e.server_url || s.env_reported !== 'production')) return { ...row, state: 'failed', words: 'Failed: it says it is somewhere else' };
    return { ...row, state: 'waiting', words: 'Waiting for its first answer' };
  }
  const problem = readyProblem(e, v.server);
  if (problem) return { ...row, state: 'failed', words: `Failed: ${problem}` };
  const minutes = e.instance_at && c.created_at ? Math.max(0, Math.round((new Date(e.instance_at) - new Date(c.created_at)) / 60_000)) : null;
  return { ...row, state: 'ready', words: 'Ready', readyAt: e.instance_at || null, minutes };
};

// The section: each ready server waiting (oldest first), and whether a
// press would go ahead now. views: the ready servers' rows from
// listCampaigns; me: the workspace read for the page.
export const poolBoard = async (db, client, views, me) => {
  const gate = await makeGate(db, client);
  const counts = await poolCounts(db);
  const rows = [];
  for (const v of [...views].sort((x, y) => new Date(x.campaign.created_at) - new Date(y.campaign.created_at) || x.campaign.name.localeCompare(y.campaign.name))) {
    rows.push(poolRow({ v, st: await makeState(db, v.campaign.name) }));
  }
  const refusal = poolRefusal({ gate, counts, me });
  return { rows, refusal, words: refusal ? POOL_WORDS[refusal] : '', small: Boolean(gate.small), smallWords: POOL_WORDS.small, carry: Boolean(gate.pool) };
};

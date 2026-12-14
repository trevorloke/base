// The sign-up runner: someone who signs up and pays at base.win/start is
// given a ready server by itself, with no call to Render and no person.
// It runs in this process every 15 seconds, and only while it holds the
// lease (signup_settings.lease_by): during a deploy two processes never
// both run it. Each round:
//   1. which ready servers may be given out, each asked afresh at its own
//      Render address (at most once a minute);
//   2. how many sign-ups may be taken now (capacityOf): none while off or
//      paused, and never more than the ready servers, the day's, the
//      total's and the hour's limits allow;
//   3. it tells HQ's sign-up desk (bw-ops.v1.): off, preview (with a hash
//      of today's code) or open, how many, whether sales are paused, the
//      names already taken here, and the owner's approvals and refusals;
//   4. unless off: it asks HQ for the paid sign-ups and claims a ready
//      server for at most one (signup-claim.mjs: rows here only);
//   5. it sets up each claimed one on its server (bw-boot.v1., the same
//      request id every time, so a repeat carries on where it stopped) and
//      tells HQ the one-time link, which is never kept here;
//   6. it watches https://<name>.base.win until it answers from that server.
// A sign-up's details, its person's name, email and phone among them, are
// held in this process's memory only, for its set-up call, and are gone
// after a restart. Two set-ups that fail within a day pause sales until an
// operator resumes them on the Sign-ups page.
import { randomBytes } from 'node:crypto';
import { appendLog } from './log.mjs';
import { checkUrl } from './poller.mjs';
import { signedCall } from './signed-post.mjs';
import { publicAddress, publicHost } from './campaigns.mjs';
import {
  readSettings, readyRows, notReady, takenSoFar, capacityOf, previewCode, previewHash, nameFree, claim, KINDS, SIGNUP_ID_RE,
} from './signup-claim.mjs';

export const EVERY_MS = 15_000;
// A set-up or a report that didn't go through is tried again after 30 s,
// 1, 2, 5 and 10 minutes; after that it needs a person.
export const BACKOFF_S = [30, 60, 120, 300, 600];
const BOOT = 'bw-boot.v1.';
const OPS = 'bw-ops.v1.';
const ELECTIONS = ['candidate', 'slate', 'nomination'];
// The server's own words when its first manager has chosen a password:
// the link reached them, so nothing is left to set up.
const HAS_PASSWORD = 'the first manager has already set a password';
const DETAILS_MS = 8 * 24 * 3600_000;
const HEALTH_MS = 60_000;

// ── What this process holds in memory only ──
// details: HQ's row for each sign-up pulled (for its set-up call), kept 8
// days at most (a link lasts 7); never written anywhere. desk: HQ's last
// answer about its desk. told: what HQ was told last. review: the
// sign-ups HQ holds for the owner to look at (no person's details).
const memory = { details: new Map(), desk: null, told: null, pulled: null, review: [], health: new Map(), watched: new Map() };
export const forgetAll = () => {
  for (const m of [memory.details, memory.health, memory.watched]) m.clear();
  Object.assign(memory, { desk: null, told: null, pulled: null, review: [] });
};
// What the Sign-ups page may show: never a sign-up's details.
export const runnerSaid = () => ({
  desk: memory.desk ? { ...memory.desk } : null,
  told: memory.told ? { ...memory.told } : null,
  pulled: memory.pulled ? { ...memory.pulled } : null,
  review: memory.review.map((r) => ({ ...r })),
});
export const hasDetails = (signupId) => memory.details.has(signupId);
const remember = (row) => {
  const now = Date.now();
  for (const [id, d] of memory.details) if (now - d.at > DETAILS_MS) memory.details.delete(id);
  memory.details.set(row.id, { row, at: now });
  while (memory.details.size > 60) memory.details.delete(memory.details.keys().next().value);
};

// ── HQ's rows, as they come ──
const CONTROL = /[\u0000-\u001f\u007f]/;
const said = (v, max) => (typeof v === 'string' && v.trim() && v.trim().length <= max && !CONTROL.test(v) ? v.trim() : null);
const whenOf = (v) => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? new Date(t) : null;
};
// A paid row good enough to claim for; the server checks the rest of it.
const paidRow = (r) => (r && typeof r === 'object' && SIGNUP_ID_RE.test(String(r.id || '')) && typeof r.slug === 'string'
  && KINDS.includes(r.kind) && said(r.org_name, 120) ? r : null);
// The review list, as the page shows it: no person's details.
const reviewRow = (r) => (r && typeof r === 'object' && SIGNUP_ID_RE.test(String(r.id || '')) ? {
  id: r.id, slug: said(r.slug, 63), org_name: said(r.org_name, 120), kind: KINDS.includes(r.kind) ? r.kind : null,
  why: said(r.review_why, 200), paid_at: whenOf(r.paid_at),
} : null);

// The set-up's body (bootstrap v2), from HQ's row: the address is the
// sign-up's own name at base.win, and an election day goes only with an election.
const day = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
export const setupBody = (r, slug) => ({
  v: 2,
  request_id: r.id,
  host: publicHost(slug),
  plan: 'free',
  kind: r.kind,
  campaign: {
    name: said(r.org_name, 120), office: r.office ?? null, country: r.country, region: r.region ?? null, city: r.city,
    election_date: ELECTIONS.includes(r.kind) ? day(r.election_date) : null,
  },
  admin: { name: r.admin?.name, email: r.admin?.email, phone: r.admin?.phone ?? null },
  terms: { version: r.terms?.version, accepted_at: r.terms?.accepted_at },
  place: { tz: r.tz, province: r.province ?? null, city: r.city, jurisdiction: r.jurisdiction, public_url: `https://${publicHost(slug)}` },
  first_use: Array.isArray(r.first_use) ? r.first_use.filter((u) => typeof u === 'string').slice(0, 3) : [],
});
// The link in the set-up's answer, as HQ takes it, or null.
const linkOf = (json) => {
  const l = json?.link;
  return l && /^[A-Za-z0-9_-]{43,64}$/.test(String(l.token || '')) && whenOf(l.expires_at) ? { token: l.token, expires_at: l.expires_at } : null;
};
// A refusal's words from the server: its own short error, or nothing.
const errorOf = (json) => said(json?.error, 200);
const failWords = (r) => (r.status ? `its server answered ${r.status}` : `no answer from its server (${r.problem || 'error'})`);

// HQ's sign-up desk: the Render address saved on HQ's card.
const hqOrigin = async (q) => (await q.query("select server_url from environments where campaign = 'hq' and env = 'production'")).rows[0]?.server_url || null;
const toHq = async (q, path, body) => {
  const hq = await hqOrigin(q);
  if (!hq) return { ok: false, status: null, json: null, problem: 'no-address' };
  return signedCall(`${hq}/start/api/ops/${path}`, { prefix: OPS, body });
};
// Every name HQ must not sell: each campaign's here, archived or not.
const takenNames = async (q) => (await q.query('select name from campaigns order by name limit 1000')).rows.map((r) => r.name);

const line = (q, action, campaign, payload) => q.transaction((tx) => appendLog(tx, { action, campaign, payload }));
// One sign-up's row with its server's address and instance.
const ROW_SQL = `select s.*, e.server_url, e.instance from selfserve s
  join environments e on e.campaign = s.campaign and e.env = 'production'`;

// ── The steps a sign-up goes through ──
// Two set-ups that came to need a person within a day (since the last
// resume) pause sales.
const breaker = async (db) => {
  const n = (await db.query(`select count(*)::int as n from selfserve s, signup_settings st
    where st.id = 1 and s.failed_at > now() - interval '24 hours' and (st.resumed_at is null or s.failed_at > st.resumed_at)`)).rows[0].n;
  if (n < 2) return false;
  return db.transaction(async (tx) => {
    const r = await tx.query('update signup_settings set breaker_at = now() where id = 1 and breaker_at is null returning id');
    if (!r.rows.length) return false;
    await appendLog(tx, { action: 'signup.breaker', payload: { failed: n } });
    return true;
  });
};
// HQ is told a set-up stopped: the applicant's progress page says so, the
// owner hears of it, and HQ stops handing the sign-up out. HQ's words are
// the problem's own few words (at most 200). A report HQ didn't take is
// made again when HQ next hands the sign-up out (pull).
const tellProblem = async (db, signupId, why) => (await toHq(db, 'report', {
  id: signupId, state: 'problem', problem: String(why || 'its set-up stopped').slice(0, 200),
})).ok;
const needsPerson = async (db, row, why) => {
  const moved = await db.transaction(async (tx) => {
    const r = await tx.query(`update selfserve set state = 'needs_person', problem = $2, failed_at = now(), next_try_at = null
      where signup_id = $1 and state <> 'needs_person' returning signup_id`, [row.signup_id, why]);
    if (!r.rows.length) return false;
    await appendLog(tx, { action: 'signup.failed', campaign: row.campaign, payload: { slug: row.campaign, signup_id: row.signup_id, problem: why } });
    return true;
  });
  if (moved) {
    await breaker(db);
    await tellProblem(db, row.signup_id, why);
  }
  return 'needs-person';
};
const failedTry = async (db, row, why) => {
  const tries = Number(row.tries || 0) + 1;
  if (tries > BACKOFF_S.length) return needsPerson(db, row, why);
  await db.query('update selfserve set tries = $2, next_try_at = now() + $3::int * interval \'1 second\', problem = $4 where signup_id = $1',
    [row.signup_id, tries, BACKOFF_S[tries - 1], why]);
  return 'retry';
};

// Tell HQ the sign-up's server is theirs: the one-time link, its Render
// address while the temporary link is on, and its own address. link null:
// its first manager has chosen a password already, so the link reached
// them, and only HQ could have handed it on: HQ has it, and isn't asked
// again (HQ takes 'claimed' only with a link).
const sendLink = async (db, row, s, link) => {
  if (link) {
    const body = {
      id: row.signup_id, state: 'claimed', link, ...(s.temp_link ? { temp_origin: row.server_url } : {}),
      live_origin: `https://${publicHost(row.campaign)}`,
    };
    const r = await toHq(db, 'report', body);
    if (!r.ok) return failedTry(db, row, 'HQ didn’t take the link');
  }
  await db.transaction(async (tx) => {
    await tx.query(`update selfserve set state = 'reported', reported_at = now(), tries = 0, next_try_at = null, problem = null
      where signup_id = $1 and state = 'bootstrapped'`, [row.signup_id]);
    await appendLog(tx, { action: 'signup.sent', campaign: row.campaign, payload: { slug: row.campaign, signup_id: row.signup_id } });
  });
  return 'reported';
};

// Set one claimed sign-up up on its server, then tell HQ. A row whose set-up
// is done but whose link HQ hasn't taken runs it again (the same request id
// carries on and gives a fresh link).
const setUp = async (db, row, s) => {
  const d = memory.details.get(row.signup_id);
  if (!d) return 'waiting';
  const r = await signedCall(`${row.server_url}/api/ops/bootstrap`, { prefix: BOOT, body: setupBody(d.row, row.campaign) });
  if (r.ok) {
    const link = linkOf(r.json);
    if (!link) return failedTry(db, row, 'its server’s answer had no link');
    let now = row;
    if (row.state === 'claimed') {
      await db.transaction(async (tx) => {
        await tx.query(`update selfserve set state = 'bootstrapped', bootstrapped_at = now(), tries = 0, next_try_at = null, problem = null
          where signup_id = $1 and state = 'claimed'`, [row.signup_id]);
        await appendLog(tx, { action: 'signup.setup', campaign: row.campaign, payload: { slug: row.campaign, signup_id: row.signup_id } });
      });
      now = { ...row, state: 'bootstrapped', tries: 0 };
    }
    return sendLink(db, now, s, link);
  }
  if (r.status === 400 || r.status === 409) {
    const why = errorOf(r.json);
    if (r.status === 409 && why === HAS_PASSWORD && row.state === 'bootstrapped') return sendLink(db, row, s, null);
    return needsPerson(db, row, why || `its server refused the set-up (answer ${r.status})`);
  }
  return failedTry(db, row, failWords(r));
};

// A name HQ sold that can't be a short name here: HQ is told, and the line
// written once HQ has it.
const refuseName = async (db, row) => {
  const r = await toHq(db, 'report', { id: row.id, state: 'problem', problem: 'name taken' });
  if (r.ok) await line(db, 'signup.refused', null, { slug: String(row.slug).slice(0, 63), signup_id: row.id, problem: 'name taken' });
  return r.ok;
};

// ── The runner ──
// fetcher: tests hand in a stand-in for the health checks (as the poller's).
export const makeRunner = ({ db, me = randomBytes(9).toString('base64url'), fetcher, everyMs = EVERY_MS } = {}) => {
  let timer = null;
  let stopped = false;
  // The lease: taken when free, run out or already this process's; a
  // minute long, so it is held again before each step.
  const hold = async () => (await db.query(`update signup_settings set lease_by = $1, lease_until = now() + interval '60 seconds'
      where id = 1 and (lease_by is null or lease_until is null or lease_until < now() or lease_by = $1) returning id`, [me])).rows.length === 1;

  const health = async (url) => {
    const now = Date.now();
    for (const [u, h] of memory.health) if (now - h.at > 10 * HEALTH_MS) memory.health.delete(u);
    const had = memory.health.get(url);
    if (had && now - had.at < HEALTH_MS) return had.check;
    const check = await checkUrl(`${url}/api/health`, { fetcher });
    memory.health.set(url, { at: now, check });
    return check;
  };
  // 1. The ready servers that answered as ready (at most a minute ago).
  const readyNow = async () => {
    const out = [];
    for (const row of await readyRows(db)) if (!notReady(row, await health(row.server_url))) out.push(row);
    return out;
  };

  // 3. What HQ is told. While off, at most once a minute, whether or not
  // HQ took the last one.
  const push = async (s, capacity) => {
    const told = memory.told;
    if (s.mode === 'off' && told?.mode === 'off' && Date.now() - told.at < 60_000) return 'skipped';
    const acts = (await db.query('select id, signup_id, act from signup_actions where sent_at is null order by id limit 40')).rows;
    const pick = (act) => [...new Set(acts.filter((a) => a.act === act).map((a) => a.signup_id))].slice(0, 20);
    const body = {
      mode: s.mode, capacity, breaker: Boolean(s.breaker_at), preview_hash: s.mode === 'preview' ? previewHash(previewCode()) : null,
      taken: await takenNames(db), approve: pick('approve'), refuse: pick('refuse'),
    };
    const r = await toHq(db, 'state', body);
    memory.told = { mode: s.mode, capacity, breaker: body.breaker, at: Date.now(), ok: r.ok, problem: r.ok ? null : (r.problem || `http-${r.status}`) };
    if (!r.ok) return 'failed';
    const sent = acts.filter((a) => (a.act === 'approve' ? body.approve : body.refuse).includes(a.signup_id)).map((a) => a.id);
    if (sent.length) await db.query('update signup_actions set sent_at = now() where id = any($1::bigint[]) and sent_at is null', [sent]);
    await db.query('update signup_settings set said_ok_at = now() where id = 1');
    const desk = r.json.desk && typeof r.json.desk === 'object' ? r.json.desk : {};
    memory.desk = {
      at: Date.now(), stripe: ['live', 'test', 'missing'].includes(desk.stripe) ? desk.stripe : 'missing',
      turnstile: desk.turnstile === true, email: desk.email === true,
      counts: r.json.counts && typeof r.json.counts === 'object' ? Object.fromEntries(Object.entries(r.json.counts).filter(([, n]) => Number.isInteger(n)).slice(0, 10)) : {},
    };
    return 'ok';
  };

  // 4. The paid sign-ups: each one's details kept in memory; a name that
  // can't be a short name here goes back to HQ; at most one claim a round.
  const pull = async (capacity, ready) => {
    const r = await toHq(db, 'paid', { limit: 5 });
    memory.pulled = { at: Date.now(), ok: r.ok, problem: r.ok ? null : (r.problem || `http-${r.status}`) };
    if (!r.ok) return null;
    memory.review = (Array.isArray(r.json.review) ? r.json.review : []).slice(0, 50).map(reviewRow).filter(Boolean);
    const rows = (Array.isArray(r.json.rows) ? r.json.rows : []).slice(0, 5).map(paidRow).filter(Boolean);
    for (const row of rows) remember(row);
    let claimed = null;
    for (const row of rows) {
      const had = (await db.query('select state, problem from selfserve where signup_id = $1', [row.id])).rows[0];
      // Handed out again: one that needs a person, whose problem HQ didn't take yet, is told again.
      if (had) { if (had.state === 'needs_person') await tellProblem(db, row.id, had.problem); continue; }
      if (!(await nameFree(db, row.slug))) { await refuseName(db, row); continue; }
      if (claimed || capacity < 1 || !(await hold())) continue;
      const got = await claim(db, { signupId: row.id, slug: row.slug, orgName: said(row.org_name, 120), kind: row.kind, paidAt: whenOf(row.paid_at), readyNames: ready.map((x) => x.name) });
      if (got.ok) {
        claimed = got.campaign;
        memory.health.delete(got.serverUrl);
      } else if (got.why === 'taken') await refuseName(db, row);
    }
    return claimed;
  };

  // 5. The set-ups that are due, three a round at most.
  const setUpDue = async (s) => {
    const rows = (await db.query(`${ROW_SQL} where s.state in ('claimed', 'bootstrapped') and (s.next_try_at is null or s.next_try_at <= now())
      order by s.claimed_at, s.signup_id limit 3`)).rows;
    const out = [];
    for (const row of rows) {
      if (!(await hold())) break;
      out.push([row.campaign, await setUp(db, row, s)]);
    }
    return out;
  };

  // 6. Each sign-up whose link went out, until its own address answers
  // from its server: six a round at most, each once a minute.
  const watch = async () => {
    const rows = (await db.query(`${ROW_SQL} where s.state = 'reported' order by s.reported_at, s.signup_id`)).rows;
    const out = [];
    for (const row of rows) {
      if (out.length >= 6) break;
      const last = memory.watched.get(row.signup_id) || 0;
      if (Date.now() - last < 60_000) continue;
      if (!(await hold())) break;
      memory.watched.set(row.signup_id, Date.now());
      if (!row.live_at) {
        const h = await checkUrl(`${publicAddress(row.campaign)}/api/health`, { fetcher });
        if (!h.answering || !row.instance || h.instance !== row.instance) { out.push([row.campaign, 'not-yet']); continue; }
        await db.transaction(async (tx) => {
          const r = await tx.query('update selfserve set live_at = now() where signup_id = $1 and live_at is null returning signup_id', [row.signup_id]);
          if (r.rows.length) await appendLog(tx, { action: 'signup.live', campaign: row.campaign, payload: { slug: row.campaign, signup_id: row.signup_id } });
        });
      }
      const r = await toHq(db, 'report', { id: row.signup_id, state: 'live' });
      if (r.ok) await db.query("update selfserve set state = 'live' where signup_id = $1 and state = 'reported'", [row.signup_id]);
      out.push([row.campaign, r.ok ? 'live' : 'connected']);
    }
    return out;
  };

  const round = async () => {
    if (!(await hold())) return { ran: false };
    const s = await readSettings(db);
    const open = s.mode !== 'off' && !s.breaker_at;
    const ready = open ? await readyNow() : [];
    const capacity = capacityOf(s, ready.length, await takenSoFar(db));
    const out = { ran: true, ready: ready.map((x) => x.name), capacity, pushed: null, claimed: null, setUp: [], watched: [] };
    if (!(await hold())) return out;
    out.pushed = await push(s, capacity);
    if (s.mode !== 'off' && (await hold())) out.claimed = await pull(capacity, ready);
    if (await hold()) out.setUp = await setUpDue(s);
    if (await hold()) out.watched = await watch();
    return out;
  };

  const stop = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
  const start = () => {
    const loop = async () => {
      try { await round(); } catch (e) { console.error(`sign-ups: ${e?.name || 'error'}`); }
      if (!stopped) {
        timer = setTimeout(loop, everyMs);
        timer.unref?.();
      }
    };
    timer = setTimeout(loop, everyMs);
    timer.unref?.();
    return stop;
  };
  return { me, round, start, stop };
};

// From server.mjs, once the app is serving.
export const startRunner = (db) => makeRunner({ db }).start();

// New link, from the Sign-ups page: the set-up again with the same request
// id (it carries on and gives a fresh link), then the link to HQ. Only for
// a sign-up whose link went out, and only while this process still holds
// its details. → { ok: true } | { ok: false, why: 'state' | 'forgotten' | 'password' | 'server' | 'hq', problem }
export const newLink = async (db, signupId) => {
  const row = (await db.query(`${ROW_SQL} where s.signup_id = $1`, [signupId])).rows[0];
  if (!row || !['reported', 'live'].includes(row.state)) return { ok: false, why: 'state' };
  const d = memory.details.get(signupId);
  if (!d) return { ok: false, why: 'forgotten' };
  const s = await readSettings(db);
  const r = await signedCall(`${row.server_url}/api/ops/bootstrap`, { prefix: BOOT, body: setupBody(d.row, row.campaign) });
  if (!r.ok) {
    if (r.status === 409 && errorOf(r.json) === HAS_PASSWORD) return { ok: false, why: 'password' };
    return { ok: false, why: 'server', problem: errorOf(r.json) || failWords(r) };
  }
  const link = linkOf(r.json);
  if (!link) return { ok: false, why: 'server', problem: 'its server’s answer had no link' };
  const sent = await toHq(db, 'report', {
    id: signupId, state: 'claimed', link, ...(s.temp_link ? { temp_origin: row.server_url } : {}), live_origin: `https://${publicHost(row.campaign)}`,
  });
  if (!sent.ok) return { ok: false, why: 'hq' };
  // HQ keeps a connected sign-up's own address as where the link opens.
  if (row.state === 'live') await toHq(db, 'report', { id: signupId, state: 'live' });
  return { ok: true };
};

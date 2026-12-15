// The Sign-ups page and its changes: who can sign up at base.win/start and
// how many, approving or refusing a sign-up HQ holds for review, Try again,
// New link and Resume sales. Try again is refused, in words, for a sign-up
// whose details are gone from this process's memory while HQ can't send
// them again: nothing is changed. Each change takes a code from the app typed
// for it (the 10-minute window opens nothing here) and is on the log, and
// so is each change turned away. Nothing here calls Render. Two more
// changes, each with a code and on the log: "Add addresses by themselves"
// on or off, and Try the address again for a sign-up whose address needs
// a person (once per sign-up). The runner does the adding; this file only
// changes rows. The page also says, in Preview or Open, when a new sign-up
// would not get a place and why (signup-claim.mjs waitlistWhy: nobody can
// sign up at all, or new sign-ups go on HQ's waitlist): worked out here
// from what the runner already holds, with nothing asked of HQ.
import { cfg } from './config.mjs';
import { freshAppCode } from './auth-routes.mjs';
import { form } from './web.mjs';
import { appendLog, log } from './log.mjs';
import { listCampaigns } from './campaigns.mjs';
import { poolRow } from './pool.mjs';
import { makeState } from './render-make.mjs';
import { readSettings, takenSoFar, notReady, previewCode, previewLink, waitlistWhy, LIMITS, SIGNUP_ID_RE, SAID_FRESH_MS } from './signup-claim.mjs';
import { runnerSaid, hasDetails, detailsFrom, newLink } from './signup-runner.mjs';
import { signupsPage, newLinkWords, CODE_WORDS, DETAILS_GONE, DETAILS_NOT_KNOWN } from './pages/signups.mjs';

// Open only while HQ's desk has said, this recently, that its Stripe key is live.
export const OPEN_NEEDS_MS = 120_000;
const MODES = ['off', 'preview', 'open'];
const OPEN_WORDS = 'Open needs HQ’s desk to say its Stripe key is live, and it hasn’t in the last 2 minutes. Nothing was changed.';
const LINK_WORDS = {
  state: 'Only a sign-up whose link went out can have a new one.',
  forgotten: 'A new link needs the sign-up’s details, which this control centre keeps in memory only: they are gone since it restarted.',
  password: 'Its first manager has already chosen a password: no new link is needed.',
  hq: 'Its server made a new link, but HQ didn’t take it. Try again in a minute.',
};
// Why a sign-up's address can't be added by itself here, or null when it
// can: base.win's DNS in Cloudflare, and Render connected.
const noAddress = () => (!cfg().dns ? 'no-dns' : !(cfg().render && cfg().ownService) ? 'no-render' : null);
const NO_ADDRESS_WORDS = {
  'no-dns': 'Cloudflare isn’t set up here, so addresses are added by hand. Nothing was changed.',
  'no-render': 'Render isn’t connected here, so addresses are added by hand. Nothing was changed.',
};
const intIn = (v, lo, hi) => (/^\d{1,2}$/.test(String(v ?? '').trim()) && Number(v) >= lo && Number(v) <= hi ? Number(v) : null);
const hostOf = (url) => { try { return new URL(url).host; } catch { return null; } };

export const signupRoutes = (app, ctx) => {
  const { db } = ctx;

  // The ready servers: pool.mjs's own rows, where a ready one also needs
  // its first set-up to come only signed (bootstrap 'signed'), and the
  // ones given to a sign-up in the last 30 days.
  const readyList = async () => {
    const given = new Map((await db.query(`select pool, campaign from selfserve where claimed_at > now() - interval '30 days'`)).rows.map((r) => [r.pool, r.campaign]));
    const out = [];
    for (const v of (await listCampaigns(db, { pools: true })).filter((x) => x.campaign.kind === 'pool')) {
      const givenTo = given.get(v.campaign.name) || null;
      if (v.campaign.archived_at && !givenTo) continue;
      const row = poolRow({ v, st: await makeState(db, v.campaign.name), givenTo });
      const problem = row.state === 'ready' ? notReady(v.envRow, v.server) : null;
      out.push(problem ? { ...row, state: 'failed', words: `Failed: ${problem}` } : row);
    }
    return out.sort((a, b) => (a.state === 'given') - (b.state === 'given') || new Date(a.madeAt) - new Date(b.madeAt));
  };
  const signups = async () => (await db.query(`select s.*, c.display, e.server_url,
      coalesce(s.claimed_at < (select said_ok_at from signup_settings where id = 1), false) as heard,
      (s.address_next_at is not null or s.address_step is not null) as address_begun,
      (greatest(s.claimed_at, coalesce(s.address_again_at, s.claimed_at)) > now() - interval '24 hours') as address_fresh
      from selfserve s
      join campaigns c on c.name = s.campaign left join environments e on e.campaign = s.campaign and e.env = 'production'
      order by s.claimed_at desc limit 50`)).rows.map((r) => ({
    signup_id: r.signup_id, slug: r.campaign, org: r.display, kind: r.kind, state: r.state, problem: r.problem, tries: r.tries, next_try_at: r.next_try_at,
    paid_at: r.paid_at, claimed_at: r.claimed_at, bootstrapped_at: r.bootstrapped_at, reported_at: r.reported_at, live_at: r.live_at,
    host: hostOf(r.server_url), details: hasDetails(r.signup_id), details_from: detailsFrom(r.signup_id), heard: r.heard === true,
    address_step: r.address_step, address_problem: r.address_problem, address_again_at: r.address_again_at,
    address_begun: r.address_begun === true, address_fresh: r.address_fresh === true,
  }));
  const show = async (c, { message = '', code = 200 } = {}) => {
    const s = await readSettings(db);
    const n = await takenSoFar(db);
    const said = runnerSaid();
    const ready = await readyList();
    // Would a new sign-up get a place now? From the count of ready servers
    // the runner's last round told HQ from (so this line and what HQ was
    // told are one sum); before its first round with sign-ups on, the
    // ready servers this page says are Ready. Nothing is asked of HQ.
    const readyCount = said.ready && Date.now() - said.ready.at < SAID_FRESH_MS ? said.ready.n : ready.filter((r) => r.state === 'ready').length;
    const view = {
      s, n, said, preview: s.mode === 'preview' ? previewLink(previewCode()) : null,
      ready, signups: await signups(), message,
      address: { why: noAddress(), on: !noAddress() && s.auto_address === true },
      waitlist: waitlistWhy({ s, n, readyCount, desk: said.desk, told: said.told, took: said.took, code: Boolean(previewCode()) }),
    };
    return c.html(String(signupsPage(view)), code);
  };

  app.get('/signups', (c) => show(c));

  // Every change: a code typed for it first, or nothing happens but a line
  // that says it was turned away.
  const change = (what, run) => async (c) => {
    const f = await form(c);
    const operatorId = c.get('session').operator.id;
    const typed = await freshAppCode(c, ctx, f);
    if (typed !== 'ok') {
      await log(db, { operatorId, action: 'signup.denied', payload: { what, problem: 'code' } });
      return show(c, { message: CODE_WORDS[typed], code: 401 });
    }
    const refuse = async (problem, message, code = 409) => {
      await log(db, { operatorId, action: 'signup.denied', payload: { what, problem } });
      return show(c, { message, code });
    };
    return run(c, f, { operatorId, refuse });
  };
  const done = (c) => c.redirect('/signups', 303);

  // Who can sign up, and how many. Open only while HQ's Stripe key is live.
  app.post('/signups/settings', change('settings', async (c, f, { operatorId, refuse }) => {
    const mode = String(f.mode || '');
    const perDay = intIn(f.per_day, 0, LIMITS.perDay);
    const total = intIn(f.total, 0, LIMITS.total);
    if (!MODES.includes(mode) || perDay == null || total == null) return refuse('values', 'Choose Off, Preview or Open; a day is 0 to 10, and in all 0 to 25. Nothing was changed.', 400);
    const desk = runnerSaid().desk;
    if (mode === 'open' && !(desk && desk.stripe === 'live' && Date.now() - desk.at < OPEN_NEEDS_MS)) return refuse('stripe', OPEN_WORDS);
    if (mode === 'preview' && !previewCode()) return refuse('secret', 'Preview needs OPS_SECRET to be set, to make today’s code. Nothing was changed.');
    const tempLink = f.temp_link === 'on';
    await db.transaction(async (tx) => {
      const before = (await tx.query('select mode, per_day, total, temp_link from signup_settings where id = 1 for update')).rows[0];
      await tx.query('update signup_settings set mode = $1, per_day = $2, total = $3, temp_link = $4 where id = 1', [mode, perDay, total, tempLink]);
      await appendLog(tx, { operatorId, action: 'signup.settings', payload: { before, after: { mode, per_day: perDay, total, temp_link: tempLink } } });
    });
    return done(c);
  }));

  // Approve or refuse a sign-up HQ holds for review: sent with the next state HQ takes.
  for (const act of ['approve', 'refuse']) {
    app.post(`/signups/${act}`, change(act, async (c, f, { operatorId, refuse }) => {
      const id = String(f.id || '');
      const held = runnerSaid().review.find((r) => r.id === id);
      if (!SIGNUP_ID_RE.test(id) || !held) return refuse('state', 'HQ doesn’t hold that sign-up for review any more. Nothing was changed.');
      await db.transaction(async (tx) => {
        await tx.query('insert into signup_actions (signup_id, act) values ($1, $2)', [id, act]);
        await appendLog(tx, { operatorId, action: act === 'approve' ? 'signup.approve' : 'signup.refuse', payload: { signup_id: id, slug: held.slug } });
      });
      return done(c);
    }));
  }

  // Try again: a sign-up that needs a person goes back to its set-up, from
  // its first try. Its set-up needs its details: held here, or sent again
  // by HQ (the runner asks). Where neither can be, it is refused in words
  // and nothing is changed, so no sign-up is left waiting for ever.
  app.post('/signups/retry', change('retry', async (c, f, { operatorId, refuse }) => {
    const id = String(f.id || '');
    const stopped = SIGNUP_ID_RE.test(id) && (await db.query("select 1 from selfserve where signup_id = $1 and state = 'needs_person' and address_problem is null", [id])).rows.length > 0;
    const from = stopped ? detailsFrom(id) : null;
    if (from === 'older') return refuse('details', `${DETAILS_GONE} Nothing was changed.`);
    if (from === 'unknown') return refuse('details', DETAILS_NOT_KNOWN);
    const moved = stopped && await db.transaction(async (tx) => {
      const r = await tx.query(`update selfserve set state = 'claimed', tries = 0, next_try_at = null, problem = null
        where signup_id = $1 and state = 'needs_person' and address_problem is null returning campaign`, [id]);
      if (!r.rows.length) return false;
      await appendLog(tx, { operatorId, action: 'signup.retry', campaign: r.rows[0].campaign, payload: { slug: r.rows[0].campaign, signup_id: id } });
      return true;
    });
    return moved ? done(c) : refuse('state', 'Only a sign-up that needs a person can be tried again. Nothing was changed.');
  }));

  // "Add addresses by themselves", on or off: only where a sign-up's
  // address can be added by itself at all.
  app.post('/signups/auto-address', change('auto-address', async (c, f, { operatorId, refuse }) => {
    const why = noAddress();
    if (why) return refuse('state', NO_ADDRESS_WORDS[why]);
    if (!['on', 'off'].includes(String(f.auto_address || ''))) return refuse('values', 'Choose on or off. Nothing was changed.', 400);
    const on = f.auto_address === 'on';
    const changed = await db.transaction(async (tx) => {
      const r = await tx.query('update signup_settings set auto_address = $1 where id = 1 and auto_address <> $1 returning id', [on]);
      if (!r.rows.length) return false;
      await appendLog(tx, { operatorId, action: 'signup.auto-address', payload: { on } });
      return true;
    });
    return changed ? done(c) : refuse('state', `Adding addresses by themselves is ${on ? 'on' : 'off'} already. Nothing was changed.`);
  }));

  // Try the address again: a sign-up whose address needs a person goes
  // back to waiting for its own address, from its first try and with a
  // new day to be added in. Once per sign-up; after that, by hand.
  app.post('/signups/address-again', change('address-again', async (c, f, { operatorId, refuse }) => {
    const id = String(f.id || '');
    const why = noAddress();
    if (why) return refuse('state', NO_ADDRESS_WORDS[why]);
    if (!(await readSettings(db)).auto_address) return refuse('state', 'Adding addresses by themselves is off. Nothing was changed.');
    const moved = SIGNUP_ID_RE.test(id) && await db.transaction(async (tx) => {
      const r = await tx.query(`update selfserve set state = 'reported', address_problem = null, address_tries = 0, address_step = null,
          address_at = null, address_next_at = null, address_again_at = now()
        where signup_id = $1 and state = 'needs_person' and address_problem is not null and address_again_at is null and live_at is null
        returning campaign`, [id]);
      if (!r.rows.length) return false;
      await appendLog(tx, { operatorId, action: 'signup.address-again', campaign: r.rows[0].campaign, payload: { slug: r.rows[0].campaign, signup_id: id } });
      return true;
    });
    return moved ? done(c) : refuse('state', 'Only a sign-up whose address needs you, and hasn’t been tried again before, can be tried again. Nothing was changed.');
  }));

  // New link: its set-up again (the same request id: it carries on) and the fresh link to HQ.
  app.post('/signups/link', change('link', async (c, f, { operatorId, refuse }) => {
    const id = String(f.id || '');
    const row = SIGNUP_ID_RE.test(id) ? (await db.query('select campaign from selfserve where signup_id = $1', [id])).rows[0] : null;
    if (!row) return refuse('state', LINK_WORDS.state);
    const r = await newLink(db, id);
    await log(db, { operatorId, action: 'signup.link', campaign: row.campaign, payload: { slug: row.campaign, signup_id: id, ok: r.ok, ...(r.ok ? {} : { why: r.why }) } });
    if (r.ok) return show(c, { message: `A new link for ${row.campaign} went to HQ. ${newLinkWords(runnerSaid().desk)}` });
    return show(c, { message: LINK_WORDS[r.why] || `Its server didn’t make a new link: ${r.problem}.`, code: 409 });
  }));

  // Resume sales after the pause.
  app.post('/signups/resume', change('resume', async (c, f, { operatorId, refuse }) => {
    const resumed = await db.transaction(async (tx) => {
      const r = await tx.query('update signup_settings set breaker_at = null, resumed_at = now() where id = 1 and breaker_at is not null returning id');
      if (!r.rows.length) return false;
      await appendLog(tx, { operatorId, action: 'signup.resume', payload: {} });
      return true;
    });
    return resumed ? done(c) : refuse('state', 'Sales aren’t paused. Nothing was changed.');
  }));
};

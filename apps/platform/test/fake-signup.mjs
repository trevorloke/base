// Tests only: stand-ins for the two places the sign-up runner calls, each a
// listener on 127.0.0.1 on a port of its own (OPS_ALLOW_LOCAL=1), that
// checks every token the way the other side does (verify-platform.mjs,
// with the vector's public key, which is the tests' PLATFORM_SIGNING_KEY's):
//   fakeHq()      HQ's sign-up desk: /start/api/ops/state, /paid and
//                 /report, as its contract has them (as HQ answers now,
//                 or as an older HQ did), signed bw-ops.v1. for HQ's own
//                 address, or 401
//   fakeServer()  a ready server's first set-up (bootstrap v2):
//                 /api/ops/bootstrap, signed bw-boot.v1. for its own
//                 address, or 401; a fresh link each time unless a test
//                 queues another answer
// and what a ready server says at /api/health (readyAnswer), and HQ's row
// for a paid sign-up (paid), whose person's details are sentinels.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { verifyPlatform, keysOf } from './verify-platform.mjs';
import { currentKid } from '../keys.mjs';

const V = JSON.parse(readFileSync(new URL('../../../server/test/platform-token-vector.json', import.meta.url), 'utf8'));
const keys = keysOf(V.publicKey);

// Every listener, closed together at the end of a file: after(closeAll).
const servers = [];
export const closeAll = () => Promise.all(servers.splice(0).map((server) => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); })));

// Each request kept with its body; answered by handler(request) → [status, json].
export const listen = async (handler) => {
  const seen = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', () => {
      const got = { method: req.method, path: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
      seen.push(got);
      const [status, json] = handler(got);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  return { origin: `http://127.0.0.1:${server.address().port}`, seen };
};

// HQ's sign-up desk. stripe: what its desk says of its Stripe key; email
// and turnstile: whether it says it can send email (false unless a test
// says so) and checks for a person (true); seal and
// origins: whether it says it can seal the first sign-in link and has a
// page allowed to send the form (undefined: an older HQ, which says
// neither); counts: counts it answers over its own (the sign-ups part-way
// at HQ); rows and review: what /paid answers (rows: as many as the limit
// asked for, 1 when none is given); reportStatus: statuses /report answers
// next; stateStatus: statuses /state answers next. keys: base.win's public
// keys it takes (the vector's by default).
//
// It answers as HQ does now (the contract's additions):
//   /state  desk.hops and desk.proxies (hops, proxies: 1 and 1 unless a
//           test says otherwise). A sign-up it knows that is named in
//           refuse is ended ('refused', and any link it held for it is
//           dropped) while it is held for review or stopped as a problem;
//           one named in approve goes from 'review' to 'paid'. Any other
//           is left as it is.
//   /paid   an optional want (at most 6 ids) is answered with wanted: one
//           { signup_id, state } for each id it knows, with details only
//           while it still waits on a set-up ('claiming', 'problem').
//           known holds what it knows (id → { state, details }): a row it
//           handed out is 'claiming', and each report it took moves it
//           ('claimed', 'live', 'problem'; a link reported again once
//           it is live leaves it 'live'). A test may set known itself.
//           Asking changes nothing in it.
//   /report 'claimed' with a link it doesn't hold for that sign-up is a
//           new link: kept in links ({ id, token, again: whether the
//           sign-up had one before }), which is each link HQ would email
//           where it can. The same link again changes nothing: links
//           stays as it was. A report on a sign-up it knows is taken only
//           from a state the desk takes it from (REPORT_FROM): from any
//           other (refused, say, or 'problem' once live) it is 409, in the
//           desk's words, and nothing moves. A report on an id that is
//           not in known is taken unchecked, where the desk answers 404:
//           tests report on sign-ups they never handed out through it.
// Beyond that it does not check a body as the desk does (its limits on
// capacity, on how many names or ids a list may hold, on how far ahead a
// link may run out): a test of those is the server's own.
// old: true makes it an older HQ: no hops or proxies, no wanted, a body
// with anything but limit in it answered 400, as its strict check does,
// and a refuse that ends only a sign-up held for review.
// calls: every call it took, in order ('state 1', 'paid', 'report claimed').
const ID_RE = /^[A-Za-z0-9_-]{22}$/;
// As server/ext/start/ops.js has them (fake-signup.test.mjs reads that
// file and fails when one differs): the most ids a want may name, the
// states it sends details for, the states a refuse ends, and the states
// each report is taken from.
export const WANT_MAX = 6;
export const WAITS = ['claiming', 'problem'];
export const REFUSE_ENDS = ['review', 'problem'];
export const REPORT_FROM = {
  claimed: ['paid', 'claiming', 'claimed', 'live', 'problem'],
  live: ['claiming', 'claimed', 'live', 'problem'],
  problem: ['paid', 'claiming', 'claimed', 'problem'],
};
export const fakeHq = async ({ keys: taken = keys } = {}) => {
  const hq = {
    stripe: 'test', seal: true, origins: true, counts: {}, rows: [], review: [], reportStatus: [], stateStatus: [], states: [], paid: [], reports: [], bad: [],
    old: false, hops: 1, proxies: 1, known: new Map(), calls: [], email: false, turnstile: true, links: [],
  };
  // The link it holds for each sign-up (id → token).
  const held = new Map();
  const l = await listen((got) => {
    const check = verifyPlatform(got.headers['x-base-token'], { prefix: 'bw-ops.v1.', keys: taken, aud: hq.origin, method: got.method, path: got.path, body: got.body });
    if (!check.ok) { hq.bad.push([got.path, check.why]); return [401, { error: 'not signed by base.win' }]; }
    const body = JSON.parse(got.body);
    if (got.path === '/start/api/ops/state') {
      hq.states.push(body);
      const status = hq.stateStatus.shift() ?? 200;
      hq.calls.push(`state ${body.capacity}${status === 200 ? '' : ' (not taken)'}`);
      if (status !== 200) return [status, { error: 'not now' }];
      const ends = hq.old ? ['review'] : REFUSE_ENDS;
      for (const id of Array.isArray(body.refuse) ? body.refuse : []) {
        const k = hq.known.get(id);
        if (k && ends.includes(k.state)) { k.state = 'refused'; held.delete(id); }
      }
      for (const id of Array.isArray(body.approve) ? body.approve : []) {
        const k = hq.known.get(id);
        if (k?.state === 'review') k.state = 'paid';
      }
      return [200, {
        ok: true,
        desk: { stripe: hq.stripe, turnstile: hq.turnstile, email: hq.email, seal: hq.seal, origins: hq.origins, ...(hq.old ? {} : { hops: hq.hops, proxies: hq.proxies }) },
        counts: { checkout: 0, paid: hq.rows.length, review: hq.review.length, claiming: 0, claimed: 0, waitlist: 0, problem: 0, ...hq.counts },
      }];
    }
    if (got.path === '/start/api/ops/paid') {
      hq.paid.push(body);
      hq.calls.push('paid');
      const extra = Object.keys(body).filter((k) => !(hq.old ? ['limit'] : ['limit', 'want']).includes(k));
      if (extra.length) return [400, { error: `body: unrecognized key ${extra[0]}` }];
      if (body.want !== undefined && !(Array.isArray(body.want) && body.want.length <= WANT_MAX && body.want.every((id) => typeof id === 'string' && ID_RE.test(id)))) return [400, { error: `want: at most ${WANT_MAX} ids` }];
      const rows = hq.rows.slice(0, body.limit ?? 1);
      for (const row of rows) if (row && typeof row === 'object' && ID_RE.test(String(row.id || '')) && !hq.known.has(row.id)) hq.known.set(row.id, { state: 'claiming', details: row });
      if (hq.old) return [200, { rows, review: hq.review }];
      const wanted = [...new Set(body.want ?? [])].filter((id) => hq.known.has(id)).map((id) => {
        const k = hq.known.get(id);
        return { signup_id: id, state: k.state, ...(WAITS.includes(k.state) ? { details: k.details } : {}) };
      });
      return [200, { ok: true, rows, review: hq.review, wanted }];
    }
    if (got.path === '/start/api/ops/report') {
      hq.reports.push(body);
      // As HQ's own check (server/ext/start/ops.js): 'claimed' only with a
      // link, and only with an address for it; a link with nothing else.
      if (body.state === 'claimed' && (!body.link || !(body.temp_origin || body.live_origin))) return [400, { error: 'link: needed when claimed' }];
      if (body.state !== 'claimed' && body.link) return [400, { error: 'link: only when claimed' }];
      const k = hq.known.get(body.id);
      if (k && Object.hasOwn(REPORT_FROM, body.state) && !REPORT_FROM[body.state].includes(k.state)) {
        hq.calls.push(`report ${body.state} (not taken)`);
        return [409, { error: `this sign-up is ${k.state}, so it can't be reported ${body.state}` }];
      }
      const status = hq.reportStatus.shift() ?? 200;
      hq.calls.push(`report ${body.state}${status === 200 ? '' : ' (not taken)'}`);
      if (status !== 200) return [status, { error: 'not now' }];
      if (body.state === 'claimed' && held.get(body.id) !== body.link.token) {
        hq.links.push({ id: body.id, token: body.link.token, again: held.has(body.id) });
        held.set(body.id, body.link.token);
      }
      if (k) k.state = body.state === 'claimed' && k.state === 'live' ? 'live' : body.state;
      return [200, { ok: true }];
    }
    return [404, { error: 'not found' }];
  });
  return Object.assign(hq, l);
};

// A ready server's set-up. answers: what it says next ([status, json]).
export const fakeServer = async ({ keys: taken = keys } = {}) => {
  const s = { calls: [], answers: [], links: [], instance: randomBytes(16).toString('base64url') };
  const l = await listen((got) => {
    if (got.path !== '/api/ops/bootstrap') return [404, { error: 'not found' }];
    const check = verifyPlatform(got.headers['x-base-token'], { prefix: 'bw-boot.v1.', keys: taken, aud: s.origin, method: 'POST', path: '/api/ops/bootstrap', body: got.body });
    if (!check.ok) return [401, { error: 'not signed by base.win' }];
    const body = JSON.parse(got.body);
    s.calls.push(body);
    const next = s.answers.shift();
    if (next) return next;
    const token = randomBytes(32).toString('hex');
    s.links.push(token);
    return [200, {
      ok: true, request_id: body.request_id, resumed: s.calls.length > 1, workspace_id: 'w0000000000000000000001',
      link: { token, expires_at: new Date(Date.now() + 7 * 86400_000).toISOString() }, sign_in_url: `https://${body.host}/reset-password?token=${token}`,
    }];
  });
  return Object.assign(s, l);
};

// What a ready server says at /api/health: its own address, its database
// works, no organization made, nobody can sign up there, base.win's
// sign-in ready, and its first set-up only signed by base.win.
export const readyAnswer = (s, more = {}) => ({
  ok: true, database: 'ok', env: 'production', commit: 'd9130ae', tzdataCurrent: true, ownOrigin: s.origin, instance: s.instance, address: null,
  entry: 'ready', platformKids: [currentKid()], setupOpen: false, campaignMade: false, store: 'postgres', bootstrap: 'signed', ...more,
});

// HQ's row for a paid sign-up, as its contract has it.
export const APPLICANT = { name: 'SENTINEL-APPLICANT-NAME', email: 'sentinel.applicant@example.org', phone: '+1 604 555 0199' };
export const paid = (more = {}) => ({
  id: randomBytes(16).toString('base64url'), slug: 'riverton', kind: 'organization', org_name: 'Riverton Example Society', office: null, election_date: null,
  country: 'CA', region: 'BC', city: 'Riverton', tz: 'America/Vancouver', jurisdiction: 'bc-municipal', province: 'BC', public_url: 'https://riverton.base.win',
  first_use: ['people', 'events'], admin: { ...APPLICANT }, terms: { version: '2026-12', accepted_at: '2026-12-14T04:59:00.000Z' },
  paid_at: '2026-12-14T05:00:00.000Z', livemode: false, ...more,
});

// Tests only: stand-ins for the two places the sign-up runner calls, each a
// listener on 127.0.0.1 on a port of its own (OPS_ALLOW_LOCAL=1), that
// checks every token the way the other side does (verify-platform.mjs,
// with the vector's public key, which is the tests' PLATFORM_SIGNING_KEY's):
//   fakeHq()      HQ's sign-up desk: /start/api/ops/state, /paid and
//                 /report, as its contract has them, signed bw-ops.v1. for
//                 HQ's own address, or 401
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

// HQ's sign-up desk. stripe: what its desk says of its Stripe key; seal and
// origins: whether it says it can seal the first sign-in link and has a
// page allowed to send the form (undefined: an older HQ, which says
// neither); counts: counts it answers over its own (the sign-ups part-way
// at HQ); rows and review: what /paid answers; reportStatus: statuses
// /report answers next. keys: base.win's public keys it takes (the
// vector's by default).
export const fakeHq = async ({ keys: taken = keys } = {}) => {
  const hq = { stripe: 'test', seal: true, origins: true, counts: {}, rows: [], review: [], reportStatus: [], states: [], paid: [], reports: [], bad: [] };
  const l = await listen((got) => {
    const check = verifyPlatform(got.headers['x-base-token'], { prefix: 'bw-ops.v1.', keys: taken, aud: hq.origin, method: got.method, path: got.path, body: got.body });
    if (!check.ok) { hq.bad.push([got.path, check.why]); return [401, { error: 'not signed by base.win' }]; }
    const body = JSON.parse(got.body);
    if (got.path === '/start/api/ops/state') {
      hq.states.push(body);
      return [200, { ok: true, desk: { stripe: hq.stripe, turnstile: true, email: false, seal: hq.seal, origins: hq.origins }, counts: { checkout: 0, paid: hq.rows.length, review: hq.review.length, claiming: 0, claimed: 0, waitlist: 0, problem: 0, ...hq.counts } }];
    }
    if (got.path === '/start/api/ops/paid') { hq.paid.push(body); return [200, { rows: hq.rows, review: hq.review }]; }
    if (got.path === '/start/api/ops/report') {
      hq.reports.push(body);
      // As HQ's own check (server/ext/start/ops.js): 'claimed' only with a
      // link, and only with an address for it; a link with nothing else.
      if (body.state === 'claimed' && (!body.link || !(body.temp_origin || body.live_origin))) return [400, { error: 'link: needed when claimed' }];
      if (body.state !== 'claimed' && body.link) return [400, { error: 'link: only when claimed' }];
      const status = hq.reportStatus.shift() ?? 200;
      return [status, status === 200 ? { ok: true } : { error: 'not now' }];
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

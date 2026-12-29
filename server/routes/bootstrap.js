// POST /api/ops/bootstrap: a new client's first campaign, made by base.win's
// sign-up service (apps/signup-worker) right after it has made this server.
// It calls this server's own onrender.com address with
// Authorization: Bearer <BOOTSTRAP_SECRET>, the value it set here.
//
//   off        BOOTSTRAP_SECRET unset (or under 32 characters), or the demo:
//              404, as if there were no such address. Every server ships so.
//   401        any other token (compared in constant time)
//   400        a body that isn't exactly the shape below
//   409        a campaign exists already: it works once, on an empty database
//   200        { sign_in_url }: the campaign made, its manager with no
//              password yet, and a link to choose one (works once, 7 days)
//
// Body: { host, plan, template, campaign: { name, type, office, country,
// region, city, election_date }, admin: { name, email, phone },
// terms: { version, accepted_at } }. template and campaign.type are one of
// candidate, slate, nomination, organization.
//
// It makes what first-run sign-up makes (lib/setup.js: the workspace, the
// manager, the standard fields), and then, from parts that exist today:
// the website as every campaign's starts (ext/site seeds, the "Authorized
// by" line empty until a manager names the financial agent, so nothing
// shows and sends wait for it as they do everywhere else), the election
// day on the path to win (ext/pathtowin), and the plan, template and the
// User Agreement accepted, on the campaign's settings and its log. The
// password link is Forgot password's own (ext/passwords).
//
// v2, signed: the same address, for a ready server. base.win's control
// centre (ops.base.win) makes ready servers ahead of time, with
// BOOTSTRAP_FROM=platform and its key (BASE_PLATFORM_PUBKEY) but no address,
// place or time zone. When someone pays at base.win/start, it gives them
// one and sends this, signed for this server's own address, this method,
// path and body, once (lib/platformtoken.js: the X-Base-Token header,
// prefix bw-boot.v1.). Any call with that header is a v2 call, and a ready
// server answers v1's secret with 404, whatever it holds.
//
//   off        BOOTSTRAP_FROM isn't platform, or no key, or the demo
//              (lib/setup.js bootstrapMode): 404. Every server ships so
//   413        a body over 16 KB
//   401        not signed by base.win (each one counts with v1's wrong
//              tokens: 20 from one address in 15 minutes, then 429)
//   400        a body that isn't exactly the v2 shape (bootstrapV2Input)
//   409        the server is another sign-up's (its campaign made, or its
//              set-up begun), or the first manager has chosen a password
//   200        { ok, request_id, resumed, workspace_id, link: { token,
//              expires_at }, sign_in_url }
//
// It saves the organization's address, name and place in this server's own
// database and takes them at once, with no restart (lib/adopted.js), then
// makes what v1 makes, and for an organization or a fundraising campaign
// what its kind starts with (lib/kindstart.js: its rating scale's words, no
// receipts, the candidate field taken off; one that fails is left out and
// never stops the set-up). Each step is marked done in bootstrap_runs, in
// the same write as its work, so the same request_id again carries on where
// it stopped and skips what is done, even while the first call still runs;
// the link is made again each time, and the one before stops working. Once
// the first manager has chosen a password, a repeat changes nothing (409):
// it can never take over a live account.
import { Hono } from 'hono';
import { z } from 'zod';
import { createHash, timingSafeEqual } from 'node:crypto';
import { getDb } from '../db/client.js';
import { newId, runAction } from '../lib/events.js';
import { createWorkspace, recordCreated, noWorkspace, SIGNUP_LOCK, SECRET_MIN, bootstrapSecret, bootstrapMode } from '../lib/setup.js';
import { JURISDICTIONS, jurisdiction } from '../lib/org.js';
import { onDemo } from '../lib/demo.js';
import { basePath } from '../lib/mount.js';
import { clientIp, makeLimiter } from '../lib/guard.js';
import { BOOT_PREFIX, verifyPlatformToken, useNonce } from '../lib/platformtoken.js';
import { CONTROL, PROVINCE_CODES, adoptSaved, checkAdoptable, saveAdopted } from '../lib/adopted.js';
import { makeLink, publicBase, resetLink } from '../ext/passwords/reset.js';
import { ensureSite, ensureSiteTx, siteWorkspace } from '../ext/site/store.js';
import { actions as pathToWin } from '../ext/pathtowin/actions.js';
import { CHANGES as KIND_CHANGES, applyKindStart, kindStartOf } from '../lib/kindstart.js';

export const LINK_DAYS = 7;
export const TEMPLATES = ['candidate', 'slate', 'nomination', 'organization'];
// The plans the sign-up service sells (apps/signup-worker/src/config.js).
export const PLANS = ['free', 'starter', 'season_small', 'season_medium', 'season_large', 'season_monthly', 'team', 'organization'];

// The secret (lib/setup.js, where first-run sign-up also reads it).
export { SECRET_MIN, bootstrapSecret };

// Both sides hashed first, so the compare takes the same time whatever was
// sent, its length included.
const sha = (s) => createHash('sha256').update(String(s)).digest();
const tokenMatches = (header, secret) => {
  const m = /^Bearer (.+)$/.exec(String(header || ''));
  return Boolean(m) && timingSafeEqual(sha(m[1]), sha(secret));
};

// Text as the sign-up form takes it: no control characters; '' is none.
const text = (max) => z.string().max(max).refine((s) => !/[\u0000-\u001f\u007f]/.test(s), 'no line breaks or control characters').transform((s) => s.trim());
const optional = (max) => text(max).nullish().transform((s) => s || null);
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const HOST = /^(?=.{4,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export const bootstrapInput = z.object({
  host: z.string().transform((s) => s.trim().toLowerCase()).refine((s) => HOST.test(s), 'host: a name like yourname.base.win'),
  plan: z.enum(PLANS),
  template: z.enum(TEMPLATES),
  campaign: z.object({
    name: text(200).refine((s) => s.length > 0, 'campaign.name'),
    type: z.enum(TEMPLATES),
    office: optional(160),
    country: text(80).refine((s) => s.length > 0, 'campaign.country'),
    region: optional(80),
    city: optional(120),
    election_date: optional(10).refine((s) => s === null || (isDay(s) && s >= '2000-01-01' && s <= '2100-12-31'), 'campaign.election_date: a date like 2027-10-16'),
  }).strict(),
  admin: z.object({
    name: text(200).refine((s) => s.length > 0, 'admin.name'),
    email: z.string().trim().toLowerCase().pipe(z.email().max(320)),
    phone: optional(40),
  }).strict(),
  terms: z.object({
    version: text(40).refine((s) => s.length > 0, 'terms.version'),
    accepted_at: z.iso.datetime({ offset: true }),
  }).strict(),
}).strict().superRefine((b, cx) => {
  if (b.campaign.type !== b.template) cx.addIssue({ code: 'custom', path: ['campaign', 'type'], message: 'campaign.type: the same as template' });
  if (b.template !== 'organization' && !b.campaign.election_date) cx.addIssue({ code: 'custom', path: ['campaign', 'election_date'], message: 'campaign.election_date: needed for an election' });
});

// v2's body, as the control centre builds it from the sign-up:
// { v: 2, request_id, host, plan, kind, campaign: { name, office, country,
// region, city, election_date }, admin: { name, email, phone }, terms:
// { version, accepted_at }, place: { tz, province, city, jurisdiction,
// public_url, map_scope? }, first_use }. An election day for a candidate, a slate or a
// nomination, and none for the others. The place's values are the ones
// this server keeps (lib/adopted.js checkAdoptable), and host is the
// public address's name.
export const KINDS = ['candidate', 'slate', 'nomination', 'organization', 'fundraising'];
const ELECTIONS = ['candidate', 'slate', 'nomination'];
export const FIRST_USE = ['people', 'website', 'events', 'donations', 'volunteers', 'email'];
const plainText = () => z.string().refine((s) => !CONTROL.test(s), 'no line breaks or control characters').transform((s) => s.trim());
const said = (max) => plainText().refine((s) => s.length >= 1 && s.length <= max, `1 to ${max} characters`);
const maybeSaid = (max) => plainText().refine((s) => s.length <= max, `up to ${max} characters`).nullish().transform((s) => s || null);
const kept = (name, words) => z.string().transform((s) => s.trim()).refine((s) => checkAdoptable(name, s), words);

export const bootstrapV2Input = z.object({
  v: z.literal(2),
  request_id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, '8 to 64 letters, digits, - or _'),
  host: z.string().refine((s) => checkAdoptable('BASE_PUBLIC_URL', `https://${s}`), 'a name like yourname.base.win'),
  plan: z.literal('free'),
  kind: z.enum(KINDS),
  campaign: z.object({
    name: said(120),
    office: maybeSaid(120),
    country: z.string().regex(/^[A-Z]{2}$/, 'two capital letters, like CA'),
    region: maybeSaid(80),
    city: said(80),
    election_date: z.string().refine((s) => isDay(s) && s >= '2000-01-01' && s <= '2100-12-31', 'a date like 2027-10-16').nullish().transform((s) => s || null),
  }).strict(),
  admin: z.object({
    name: said(120),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    phone: maybeSaid(40),
  }).strict(),
  terms: z.object({
    version: said(40),
    accepted_at: z.iso.datetime({ offset: true }),
  }).strict(),
  place: z.object({
    tz: kept('BASE_TZ', 'a time zone like America/Vancouver'),
    province: kept('BASE_PROVINCE', `one of ${PROVINCE_CODES.join(' ')}`).nullish().transform((s) => s || null),
    city: kept('BASE_CITY', '1 to 80 characters, no line breaks'),
    jurisdiction: kept('BASE_JURISDICTION', `rules this server knows: ${JURISDICTIONS.join(', ')}`),
    public_url: kept('BASE_PUBLIC_URL', 'an address like https://yourname.base.win'),
    // What the campaign's map starts as, when the sign-up said (a ward seat). Left out, the kind of election decides.
    map_scope: z.enum(['ward']).optional(),
  }).strict(),
  first_use: z.array(z.enum(FIRST_USE)).max(3).optional().transform((a) => [...new Set(a || [])]),
}).strict().superRefine((b, cx) => {
  const election = ELECTIONS.includes(b.kind);
  if (election && !b.campaign.election_date) cx.addIssue({ code: 'custom', path: ['campaign', 'election_date'], message: 'needed for an election' });
  if (!election && b.campaign.election_date) cx.addIssue({ code: 'custom', path: ['campaign', 'election_date'], message: 'only for an election' });
  if (b.place.public_url !== `https://${b.host}`) cx.addIssue({ code: 'custom', path: ['host'], message: 'the name in place.public_url' });
});

// The link: from BASE_PUBLIC_URL, as every password link is; on a server
// not given one yet, from the host the sign-up service named (it holds the
// secret, so its word is trusted).
const signInUrl = (token, host) => (publicBase() ? resetLink(token) : `https://${host}${basePath() ? '/field/reset' : '/reset'}#t=${token}`);

const app = new Hono();
// Wrong tokens: 20 from one address in 15 minutes, then 429.
const triesFrom = makeLimiter({ windowMs: 15 * 60_000, max: 20 });

class Made extends Error {}

// ── v2: a ready server's signed set-up ──
const RAW_MAX = 16 * 1024;
const BOOT_PATH = '/api/ops/bootstrap';
const NOT_SIGNED = 'not signed by base.win';
const HAS_CAMPAIGN = 'this server already has its campaign';
const ANOTHER_RUN = 'this server is already being set up for another sign-up';
const HAS_PASSWORD = 'the first manager has already set a password';

// Each step's mark (bootstrap_runs.steps): written in the same write as the
// step's own work, so a step is either done and marked, or neither.
const stepsOf = (v) => (typeof v === 'string' ? JSON.parse(v) : v) || {};
const stepsNow = async (q, requestId) => stepsOf((await q.query('select steps from bootstrap_runs where request_id = $1', [requestId])).rows[0]?.steps);
const mark = (q, requestId, step, value = true) => q.query(
  'update bootstrap_runs set steps = steps || jsonb_build_object($2::text, $3::jsonb) where request_id = $1',
  [requestId, step, JSON.stringify(value)],
);
// The same call sent again while the first is still running (a retry after
// a timeout): each step's mark is written last in its write, with the run's
// row held, so of two doing one step, the second finds the first's mark and
// its whole write is undone (Done). Each step happens once.
class Done extends Error {}
const markOnce = async (tx, requestId, step) => {
  const now = stepsOf((await tx.query('select steps from bootstrap_runs where request_id = $1 for update', [requestId])).rows[0]?.steps);
  if (now[step]) throw new Done();
  await mark(tx, requestId, step);
};
const once = (p) => p.catch((e) => { if (e instanceof Done) return null; throw e; });
// What the kind starts with (step f) is several changes, each a write of
// its own: steps.kind holds each by name (true: done; { skipped: why }:
// left out), written with the run's row held. false when the change is
// recorded already (the same call running twice), so its write is undone.
const markKind = async (tx, requestId, change, value = true) => {
  const kind = stepsOf((await tx.query('select steps from bootstrap_runs where request_id = $1 for update', [requestId])).rows[0]?.steps).kind || {};
  if (kind[change]) return false;
  await mark(tx, requestId, 'kind', { ...kind, [change]: value });
  return true;
};
// The kind the campaign's sign-up holds (settings.signedUp.kind, step c).
const signedUpKind = async (q, workspaceId) => (await q.query(
  "select settings->'signedUp'->>'kind' as kind from workspaces where id = $1", [workspaceId],
)).rows[0]?.kind ?? null;
// The first manager, as this set-up made them, has no password yet ('none'
// never matches one): only then may a repeat make a new link.
const noPasswordYet = async (q, userId, { lock = false } = {}) => (await q.query(
  `select password_hash from users where id = $1${lock ? ' for update' : ''}`, [userId],
)).rows[0]?.password_hash === 'none';

// What this server keeps in its own database (lib/adopted.js): the place it
// was given and the organization's name. A province only for one in Canada.
const keptValues = (b) => ({
  BASE_PUBLIC_URL: b.place.public_url,
  BASE_ORG_NAME: b.campaign.name,
  BASE_TZ: b.place.tz,
  BASE_CITY: b.place.city,
  ...(b.place.province ? { BASE_PROVINCE: b.place.province } : {}),
  BASE_JURISDICTION: b.place.jurisdiction,
});

const setUp = async (c, db, b) => {
  const requestId = b.request_id;
  // (a) Whose server this is, under first-run sign-up's lock: a campaign
  // made, or another sign-up's set-up begun, and it is not this one's.
  const start = await db.transaction(async (tx) => {
    await tx.query(`select pg_advisory_xact_lock(${SIGNUP_LOCK})`);
    const run = (await tx.query('select steps from bootstrap_runs where request_id = $1', [requestId])).rows[0];
    if (run) return { resumed: true, steps: stepsOf(run.steps) };
    if (!(await noWorkspace(tx))) return { refused: HAS_CAMPAIGN };
    if ((await tx.query('select 1 from bootstrap_runs limit 1')).rows[0]) return { refused: ANOTHER_RUN };
    await tx.query('insert into bootstrap_runs (request_id) values ($1)', [requestId]);
    return { resumed: false, steps: {} };
  });
  if (start.refused) return c.json({ error: start.refused }, 409);
  let { steps } = start;
  // Never over a live account: once the first manager has chosen a
  // password, the same call again changes nothing.
  if (steps.workspace && !(await noPasswordYet(db, steps.workspace.user_id))) return c.json({ error: HAS_PASSWORD }, 409);

  // (b) The address, name and place, kept in this server's own database and
  // taken into this process at once. Render's own settings win.
  if (!steps.settings) {
    await once(db.transaction(async (tx) => {
      await saveAdopted(tx, keptValues(b), requestId);
      await markOnce(tx, requestId, 'settings');
    }));
  }
  await adoptSaved(db);

  // (c) The manager and the campaign, as v1 makes them, now in the time zone
  // and rules just taken: under the same lock, and checked again inside it,
  // so this set-up makes them once and never over a campaign it didn't make.
  let made = steps.workspace;
  if (!made) {
    try {
      made = await db.transaction(async (tx) => {
        await tx.query(`select pg_advisory_xact_lock(${SIGNUP_LOCK})`);
        const now = await stepsNow(tx, requestId);
        if (now.workspace) return now.workspace;
        if (!(await noWorkspace(tx))) throw new Made();
        const userId = newId();
        // No password yet ('none' never matches): the link below chooses one.
        await tx.query('insert into users (id, email, name, password_hash) values ($1, $2, $3, $4)', [userId, b.admin.email, b.admin.name, 'none']);
        const workspaceId = await createWorkspace(tx, { userId, name: b.campaign.name, jurisdiction: jurisdiction() });
        // A ward seat: the map starts as one ward (ext/blocks map_scopes), and a manager can change it there.
        if (b.place.map_scope) {
          await tx.query('insert into map_scopes (workspace_id, scope, lit_percent) values ($1, $2, 0) on conflict (workspace_id) do nothing', [workspaceId, b.place.map_scope]);
        }
        const done = { workspace_id: workspaceId, user_id: userId };
        await mark(tx, requestId, 'workspace', done);
        return done;
      });
    } catch (e) {
      if (e instanceof Made || String(e.message).includes('users_email_key')) return c.json({ error: HAS_CAMPAIGN }, 409);
      throw e;
    }
  }
  const workspaceId = made.workspace_id;
  const userId = made.user_id;
  steps = await stepsNow(db, requestId);
  if (!steps.created) {
    const where = (await db.query('select jurisdiction from workspaces where id = $1', [workspaceId])).rows[0].jurisdiction;
    await once(recordCreated(db, {
      workspaceId, userId, email: b.admin.email, name: b.campaign.name, jurisdiction: where, extra: { via: 'sign-up' },
      also: (tx) => markOnce(tx, requestId, 'created'),
    }));
  }
  // What they signed up for, as v1 keeps it: where v1 needs a template,
  // fundraising counts as an organization; kind keeps what was chosen.
  if (!steps.signup) {
    const signedUp = {
      via: 'base.win/start', host: b.host, plan: b.plan, template: b.kind === 'fundraising' ? 'organization' : b.kind, kind: b.kind,
      office: b.campaign.office, country: b.campaign.country, region: b.campaign.region, city: b.campaign.city,
      election_date: b.campaign.election_date, terms: { version: b.terms.version, accepted_at: b.terms.accepted_at },
      first_use: b.first_use, request_id: requestId,
    };
    await once(runAction(db, { workspaceId, actorId: userId, action: 'workspace.signup' }, async (tx, emit) => {
      await tx.query("update workspaces set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('signedUp', $2::jsonb) where id = $1", [workspaceId, JSON.stringify(signedUp)]);
      emit('workspace', workspaceId, 'update', { signed_up: signedUp });
      await markOnce(tx, requestId, 'signup');
    }));
  }
  // (d) Election day, where the path to win counts the days from.
  if (b.campaign.election_date && !steps.pathtowin) {
    const save = pathToWin['pathtowin.save'];
    await once(runAction(db, { workspaceId, actorId: userId, action: 'pathtowin.save' }, async (tx, emit) => {
      await save.handler(tx, { workspaceId, user: { id: userId } }, { election_day: b.campaign.election_date }, emit);
      await markOnce(tx, requestId, 'pathtowin');
    }));
  }
  // (e) The website every new campaign starts with.
  if (!steps.site) {
    const ws = await siteWorkspace(db, workspaceId);
    await once(runAction(db, { workspaceId, actorId: userId, action: 'site.seed' }, async (tx, emit) => {
      await ensureSiteTx(tx, ws, emit);
      await markOnce(tx, requestId, 'site');
    }));
  }
  // (f) What an organization or a fundraising campaign starts with
  // (lib/kindstart.js), as the manager's own first changes. Each is marked
  // in its own write, so a repeat never makes one twice; one that fails is
  // marked skipped, with why, and the set-up goes on. Nothing for the
  // other kinds, and no mark. Only for the kind the campaign's sign-up
  // holds (step c), which is the one the app reads its slate from
  // (routes/auth.js /me): a repeat that names another kind changes nothing
  // here, so the words, the settings and the slate are always one kind's.
  if (kindStartOf(b.kind)) {
    const settled = (await stepsNow(db, requestId)).kind || {};
    if (KIND_CHANGES.some((ch) => !settled[ch.name]) && (await signedUpKind(db, workspaceId)) === b.kind) {
      const { skipped } = await applyKindStart(db, {
        workspaceId, userId, kind: b.kind, settled, also: (tx, change) => markKind(tx, requestId, change),
      });
      // Why is kept in the run's row, never in the server's log.
      for (const s of skipped) await db.transaction((tx) => markKind(tx, requestId, s.change, { skipped: s.why }));
    }
  }

  // (g) The link to choose a password: the manager's earlier ones that were
  // never used end, and a new one works once, for 7 days. Checked again in
  // the same write, so a password chosen a moment ago is never undone.
  const link = await db.transaction(async (tx) => {
    if (!(await noPasswordYet(tx, userId, { lock: true }))) return null;
    await tx.query('update password_resets set expires_at = now() where user_id = $1 and used_at is null and expires_at > now()', [userId]);
    const fresh = await makeLink(tx, userId, { minutes: LINK_DAYS * 24 * 60 });
    if (!fresh) throw new Error('bootstrap: no password link could be made');
    const until = (await tx.query('select expires_at from password_resets where token_hash = $1', [fresh.hash])).rows[0].expires_at;
    await mark(tx, requestId, 'link', new Date().toISOString());
    await tx.query('update bootstrap_runs set finished_at = now() where request_id = $1', [requestId]);
    return { token: fresh.token, expires_at: new Date(until).toISOString() };
  });
  if (!link) return c.json({ error: HAS_PASSWORD }, 409);
  return c.json({
    ok: true, request_id: requestId, resumed: start.resumed, workspace_id: workspaceId, link,
    // As v1 builds it: from the public address just taken (or Render's own).
    sign_in_url: signInUrl(link.token, b.host),
  });
};

// Signed, then once, then the body: anything not signed by base.win for
// this server, this call and this body, or signed but seen before, is the
// same 401, and counts with v1's wrong tokens.
const signedSetUp = async (c, token) => {
  if (bootstrapMode() !== 'signed') return c.json({ error: 'not found' }, 404);
  const raw = Buffer.from(await c.req.arrayBuffer());
  if (raw.length > RAW_MAX) return c.json({ error: 'request too large' }, 413);
  const ip = clientIp(c);
  const refuse = () => (triesFrom(ip) ? c.json({ error: 'too many tries — wait 15 minutes' }, 429) : c.json({ error: NOT_SIGNED }, 401));
  const checked = verifyPlatformToken(token, {
    prefix: BOOT_PREFIX, method: 'POST', path: BOOT_PATH, query: new URL(c.req.url).search.replace(/^\?/, ''), body: raw,
  });
  if (!checked.ok) return refuse();
  const db = await getDb();
  if (!(await useNonce(db, checked.payload, 'boot'))) return refuse();
  let body = null;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); } catch { /* not JSON: refused below */ }
  const parsed = bootstrapV2Input.safeParse(body);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    return c.json({ error: `${i.path.join('.') || 'body'}: ${i.message}` }, 400);
  }
  return setUp(c, db, parsed.data);
};

app.post('/bootstrap', async (c) => {
  // v2, signed: any call that carries X-Base-Token (above).
  const signed = c.req.header('x-base-token');
  if (signed !== undefined) return signedSetUp(c, signed);
  const secret = bootstrapSecret();
  // A ready server takes only the signed set-up, whatever else it holds.
  if (!secret || onDemo() || bootstrapMode() === 'signed') return c.json({ error: 'not found' }, 404);
  const ip = clientIp(c);
  if (!tokenMatches(c.req.header('authorization'), secret)) {
    if (triesFrom(ip)) return c.json({ error: 'too many tries — wait 15 minutes' }, 429);
    return c.json({ error: 'not signed in' }, 401);
  }
  const parsed = bootstrapInput.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    return c.json({ error: `${i.path.join('.') || 'body'}: ${i.message}` }, 400);
  }
  const b = parsed.data;
  const db = await getDb();
  if (!(await noWorkspace(db))) return c.json({ error: 'this server already has its campaign' }, 409);

  // The manager and the campaign, under first-run sign-up's lock, checked
  // again inside it so two calls at once can't both land.
  const userId = newId();
  const where = jurisdiction();
  let workspaceId;
  try {
    workspaceId = await db.transaction(async (tx) => {
      await tx.query(`select pg_advisory_xact_lock(${SIGNUP_LOCK})`);
      if (!(await noWorkspace(tx))) throw new Made();
      // No password yet ('none' never matches): the link below chooses one.
      await tx.query('insert into users (id, email, name, password_hash) values ($1, $2, $3, $4)', [userId, b.admin.email, b.admin.name, 'none']);
      return createWorkspace(tx, { userId, name: b.campaign.name, jurisdiction: where });
    });
  } catch (e) {
    if (e instanceof Made || String(e.message).includes('users_email_key')) return c.json({ error: 'this server already has its campaign' }, 409);
    throw e;
  }
  await recordCreated(db, { workspaceId, userId, email: b.admin.email, name: b.campaign.name, jurisdiction: where, extra: { via: 'sign-up' } });

  // What they signed up for, and the User Agreement they accepted, on the
  // campaign itself and on its log.
  const signedUp = {
    via: 'base.win/start', host: b.host, plan: b.plan, template: b.template,
    office: b.campaign.office, country: b.campaign.country, region: b.campaign.region, city: b.campaign.city,
    election_date: b.campaign.election_date, terms: { version: b.terms.version, accepted_at: b.terms.accepted_at },
  };
  await runAction(db, { workspaceId, actorId: userId, action: 'workspace.signup' }, async (tx, emit) => {
    await tx.query("update workspaces set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('signedUp', $2::jsonb) where id = $1", [workspaceId, JSON.stringify(signedUp)]);
    emit('workspace', workspaceId, 'update', { signed_up: signedUp });
  });
  // Election day, where the path to win counts the days from.
  if (b.campaign.election_date) {
    const save = pathToWin['pathtowin.save'];
    await runAction(db, { workspaceId, actorId: userId, action: 'pathtowin.save' }, (tx, emit) => save.handler(tx, { workspaceId, user: { id: userId } }, { election_day: b.campaign.election_date }, emit));
  }
  // The website every new campaign starts with.
  await ensureSite(db, await siteWorkspace(db, workspaceId), userId);

  const made = await makeLink(db, userId, { minutes: LINK_DAYS * 24 * 60 });
  return c.json({ sign_in_url: signInUrl(made.token, b.host) });
});

export default app;

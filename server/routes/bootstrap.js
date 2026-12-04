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
import { Hono } from 'hono';
import { z } from 'zod';
import { createHash, timingSafeEqual } from 'node:crypto';
import { getDb } from '../db/client.js';
import { newId, runAction } from '../lib/events.js';
import { createWorkspace, recordCreated, noWorkspace, SIGNUP_LOCK } from '../lib/setup.js';
import { jurisdiction } from '../lib/org.js';
import { onDemo } from '../lib/demo.js';
import { basePath } from '../lib/mount.js';
import { clientIp, makeLimiter } from '../lib/guard.js';
import { makeLink, publicBase, resetLink } from '../ext/passwords/reset.js';
import { ensureSite, siteWorkspace } from '../ext/site/store.js';
import { actions as pathToWin } from '../ext/pathtowin/actions.js';

export const LINK_DAYS = 7;
export const SECRET_MIN = 32;
export const TEMPLATES = ['candidate', 'slate', 'nomination', 'organization'];
// The plans the sign-up service sells (apps/signup-worker/src/config.js).
export const PLANS = ['free', 'starter', 'season_small', 'season_medium', 'season_large', 'season_monthly', 'team', 'organization'];

// The secret, when it is long enough to be one; else off.
export const bootstrapSecret = (env = process.env) => {
  const s = String(env.BOOTSTRAP_SECRET || '').trim();
  return s.length >= SECRET_MIN ? s : null;
};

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

// The link: from BASE_PUBLIC_URL, as every password link is; on a server
// not given one yet, from the host the sign-up service named (it holds the
// secret, so its word is trusted).
const signInUrl = (token, host) => (publicBase() ? resetLink(token) : `https://${host}${basePath() ? '/field/reset' : '/reset'}#t=${token}`);

const app = new Hono();
// Wrong tokens: 20 from one address in 15 minutes, then 429.
const triesFrom = makeLimiter({ windowMs: 15 * 60_000, max: 20 });

class Made extends Error {}

app.post('/bootstrap', async (c) => {
  const secret = bootstrapSecret();
  if (!secret || onDemo()) return c.json({ error: 'not found' }, 404);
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

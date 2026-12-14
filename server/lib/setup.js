// A campaign's first rows: its workspace and its first manager, made by
// first-run sign-up (routes/auth.js /signup) or by base.win support's first
// entry on a fresh server (ext/operator/enter.js). Both run createWorkspace
// inside their own transaction, under the sign-up lock (SIGNUP_LOCK), and
// then recordCreated as its own action.
import { setting } from '@base-win/shared/old-names';
import { newId, runAction } from './events.js';
import { runHooks } from './hooks.js';
import { openSignupForced, timeZone } from './org.js';
import { parseKeys } from './entry.js';
import { envName } from './envname.js';
import { onDemo } from './demo.js';

export const SIGNUP_LOCK = 7240526;

export const noWorkspace = async (db) => !(await db.query('select 1 from workspaces limit 1')).rows[0];
// The sign-up service's setup secret (routes/bootstrap.js): the secret, when
// it is long enough to be one; else off.
export const SECRET_MIN = 32;
export const bootstrapSecret = (env = process.env) => {
  const s = String(env.BOOTSTRAP_SECRET || '').trim();
  return s.length >= SECRET_MIN ? s : null;
};
// How POST /api/ops/bootstrap takes a campaign's first set-up here:
//   signed   a ready server the control centre made ahead of time
//            (BOOTSTRAP_FROM=platform, and its key in BASE_PLATFORM_PUBKEY):
//            only a set-up signed by base.win for this server's own address
//   secret   a server the sign-up service made (BOOTSTRAP_SECRET, 32 or
//            more characters): only with that secret
//   off      neither, or the demo: the address answers "not found"
export const bootstrapMode = (env = process.env) => {
  if (onDemo()) return 'off';
  if (String(setting('BOOTSTRAP_FROM', env) || '').trim() === 'platform' && parseKeys(env.BASE_PLATFORM_PUBKEY).length) return 'signed';
  return bootstrapSecret(env) ? 'secret' : 'off';
};
// POST /api/ops/bootstrap is on, either way, and this isn't the demo.
export const bootstrapOn = (env = process.env) => bootstrapMode(env) !== 'off';

// First-run sign-up: open on a server with no campaign yet — unless it holds
// the control centre's key (BASE_PLATFORM_PUBKEY), whose campaign is set up
// from there, or the sign-up service's setup secret, whose campaign comes
// from POST /api/ops/bootstrap (else a stranger who finds the new server
// first could make its campaign). A ready server (bootstrapMode signed)
// holds the key, so it stays closed too. BASE_OPEN_SIGNUP=1 opens it
// whatever (tests, a rebuild). /api/auth/setup and /api/health say the same.
export const setupOpen = async (db) => openSignupForced() || (!parseKeys().length && !bootstrapOn() && (await noWorkspace(db)));

// URL slug for the workspace's public pages (/p/:slug/…, /n/:slug, /v/:slug).
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'campaign';
const uniqueSlug = async (tx, base) => {
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? base : `${base}-${i + 1}`;
    const taken = (await tx.query('select 1 from workspaces where slug = $1', [candidate])).rows[0];
    if (!taken) return candidate;
  }
  return `${base}-${Math.random().toString(36).slice(2, 6)}`;
};

// Two-step sign-in required for the desk roles (lib/twostep.js requiredFor)
// from the start: a new campaign on a client's server (production) begins
// with it on, so its managers, treasurers and staff set it up at their
// first sign-in. A manager can turn it off in Settings → Members. Not on
// staging, the demo or a developer's machine, whose campaigns are samples
// (the demo's every visitor is one account). A campaign made before this
// keeps what it had: off until a manager turns it on.
export const twoStepByDefault = (env = process.env) => envName(env) === 'production' && !onDemo();
export const newWorkspaceSettings = (env = process.env) => ({
  tz: timeZone(),
  ...(twoStepByDefault(env) ? { twoStepRequired: true } : {}),
});

// The workspace and the user's manager membership (the user exists).
export const createWorkspace = async (tx, { userId, name, jurisdiction, candidate = null }) => {
  const workspaceId = newId();
  await tx.query(
    'insert into workspaces (id, name, slug, candidate, jurisdiction, settings) values ($1, $2, $3, $4, $5, $6)',
    [workspaceId, name, await uniqueSlug(tx, slugify(name)), candidate || null, jurisdiction, JSON.stringify(newWorkspaceSettings())],
  );
  await tx.query('insert into memberships (user_id, workspace_id, role) values ($1, $2, $3)', [userId, workspaceId, 'manager']);
  return workspaceId;
};

// The campaign's first entries: who created it and who holds access, and
// what every campaign starts with (ext/fields: the standard fields).
// entry: base.win support's visit that made it (ext/operator), on each event.
// also(tx): more of the same write (the signed set-up marks its step done
// in it, routes/bootstrap.js, so a repeat never makes these twice).
export const recordCreated = (db, { workspaceId, userId, email, name, jurisdiction, extra = {}, entry, also }) =>
  runAction(db, { workspaceId, actorId: userId, action: 'workspace.create', entry }, async (tx, emit) => {
    emit('workspace', workspaceId, 'create', { name, jurisdiction });
    emit('membership', userId, 'create', { email, role: 'manager', ...extra });
    await runHooks('workspaceCreated', tx, { workspaceId, user: { id: userId } }, { emit });
    if (also) await also(tx);
  });

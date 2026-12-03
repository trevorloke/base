// base.win support's entry, once routes/auth.js /operator has checked the
// token (lib/entry.js): the account, the campaign's yes to this visit
// (visits.js), the replay check, and a sign-in until the visit ends — all
// on the campaign's own log.
//
// A campaign with a manager of its own lets support in only on a visit a
// manager approved. With none approved, the token is not spent and the
// answer is 'ask': the Enter page asks for the reason and comes back with
// it, and the question is put to the campaign's managers (askVisit).
//
// The account: the one linked to this operator before; else an account
// with the operator's email that is already base.win support's (support, or
// linked to an earlier operator id), member or not; else a new "base.win
// support" account with no password. Any other account with that email that
// isn't on the team is never taken over (409 email-taken); nor is a member account of the
// campaign's own making (its own password, maybe two-step): a manager could
// invite the operator's email and join it with a password they chose, then
// share or speak as base.win support (409 email-in-use). An existing member's role and name never change; a
// linked account a manager removed is put back as a manager — the visit a
// manager approved is the campaign's consent, the member row its face.
import { demoOn } from '../../demo/own.js';
import { newId, runAction } from '../../lib/events.js';
import { createSession } from '../../lib/auth.js';
import { onDemo } from '../../lib/demo.js';
import { approvedVisit, ASK_HOURS, hasOwnManager, tellVisitStarted } from './visits.js';
import { orgName, jurisdiction } from '../../lib/org.js';
import { createWorkspace, recordCreated, SIGNUP_LOCK } from '../../lib/setup.js';

export const ENTRY_HOURS = 2;
export const SUPPORT_NAME = 'base.win support';

class Replay extends Error {}
// On the demo there is no campaign for base.win support to enter: every
// one is a visitor's sample (and the demo holds no control-centre key).
const firstWorkspace = async (db) => (demoOn() ? null :
  (await db.query('select id, settings from workspaces order by created_at limit 1')).rows[0] || null);

// → { token, userId, workspaceId, until } or { asked: true }
//   or { refused: 'off' | 'ask' | 'email-taken' | 'email-in-use' | 'entry' }
// reason: what support typed on the Enter page, when asking for a visit.
export const enter = async (db, p, { reason = null } = {}) => {
  if (demoOn()) return { refused: 'off' };
  const email = p.op.email.toLowerCase();
  // Read only, first: the account.
  let ws = await firstWorkspace(db);
  let userId = (await db.query('select user_id from operator_links where operator_id = $1', [p.op.id])).rows[0]?.user_id || null;
  if (!userId) {
    const u = (await db.query(
      `select id, support, exists (select 1 from operator_links l where l.user_id = users.id) as linked
       from users where email = $1`,
      [email],
    )).rows[0];
    if (u) {
      const member = ws && (await db.query('select 1 from memberships where user_id = $1 and workspace_id = $2', [u.id, ws.id])).rows[0];
      const refuse = async (why) => {
        // Never linked. The token is spent here too (a refused token can't
        // be replayed to write the refusal again), and the refusal is on the
        // log once, as the system.
        const spend = (q) => q.query(
          `insert into operator_entries (nonce, operator_id, kid, workspace_id, iat, exp)
           values ($1, $2, $3, $4, to_timestamp($5), to_timestamp($6))
           on conflict (nonce) do nothing returning nonce`,
          [p.nonce, p.op.id, p.kid, ws?.id || null, p.iat, p.exp],
        );
        if (!ws) return (await spend(db)).rows[0] ? { refused: why } : { refused: 'entry' };
        const { result } = await runAction(db, { workspaceId: ws.id, actorId: null, action: 'operator.enter' }, async (tx, emit) => {
          if (!(await spend(tx)).rows[0]) return 'entry';
          emit('workspace', ws.id, 'update', { operator_refused: why });
          return why;
        });
        return { refused: result };
      };
      // base.win support's own account (support, or linked to an earlier
      // operator id) comes back even if a manager removed it: the switch is
      // the consent, and /join won't invite a support address again.
      if (u.support || u.linked) userId = u.id;
      // Someone else's account, maybe.
      else if (!member) return refuse('email-taken');
      // A member account of the campaign's own making.
      else return refuse('email-in-use');
    }
  }

  // A campaign of its own (a manager who isn't support): only on a visit a
  // manager said yes to. The demo's sample has nobody to ask.
  let visit = null;
  if (ws && !onDemo() && await hasOwnManager(db, ws.id)) {
    visit = await approvedVisit(db, ws.id, p.op.id);
    if (!visit) return reason ? askVisit(db, ws, p, reason) : { refused: 'ask' };
  }

  // A fresh server: this entry makes the campaign, under sign-up's lock.
  let made = false;
  if (!ws) {
    const id = userId || newId();
    const name = orgName() || 'Campaign';
    const wsId = await db.transaction(async (tx) => {
      await tx.query(`select pg_advisory_xact_lock(${SIGNUP_LOCK})`);
      if ((await tx.query('select 1 from workspaces limit 1')).rows[0]) return null;
      if (!userId) await insertSupport(tx, id, email);
      return createWorkspace(tx, { userId: id, name, jurisdiction: jurisdiction() });
    });
    // Someone else made it a moment ago: as for any campaign.
    if (!wsId) return enter(db, p);
    // Never the operator's email on the log (the account has it).
    await recordCreated(db, { workspaceId: wsId, userId: id, email: undefined, name, jurisdiction: jurisdiction(), extra: { via: SUPPORT_NAME }, entry: p.nonce });
    userId = id;
    made = true;
    ws = await firstWorkspace(db);
  }

  const until = visit ? new Date(visit.until) : new Date(Date.now() + ENTRY_HOURS * 3600_000);
  let started = null;
  const id = userId || newId();
  try {
    const { result } = await runAction(db, { workspaceId: ws.id, actorId: id, action: 'operator.enter', entry: p.nonce }, async (tx, emit) => {
      // A token works once.
      const fresh = (await tx.query(
        `insert into operator_entries (nonce, operator_id, kid, workspace_id, iat, exp)
         values ($1, $2, $3, $4, to_timestamp($5), to_timestamp($6))
         on conflict (nonce) do nothing returning nonce`,
        [p.nonce, p.op.id, p.kid, ws.id, p.iat, p.exp],
      )).rows[0];
      if (!fresh) throw new Replay();
      if (!userId) await insertSupport(tx, id, email);
      const member = (await tx.query('select role from memberships where user_id = $1 and workspace_id = $2', [id, ws.id])).rows[0];
      if (!member) {
        await tx.query('insert into memberships (user_id, workspace_id, role) values ($1, $2, $3)', [id, ws.id, 'manager']);
        emit('membership', id, 'create', { role: 'manager', via: SUPPORT_NAME, user_id: id });
      }
      // One link per account: under a new operator id (the control centre
      // made again) the old link goes, so the account isn't listed twice.
      await tx.query('delete from operator_links where user_id = $2 and operator_id <> $1', [p.op.id, id]);
      await tx.query(
        `insert into operator_links (operator_id, user_id) values ($1, $2)
         on conflict (operator_id) do update set user_id = excluded.user_id`,
        [p.op.id, id],
      );
      // The visit's first sign-in starts it (on the log; the managers are
      // emailed once it's written). It is still on: checked again here.
      if (visit) {
        const v = (await tx.query(
          `update support_visits set started_at = coalesce(started_at, now()), user_id = $2
            where id = $1 and approved and ended_at is null and until > now()
            returning id, reason, until`,
          [visit.id, id],
        )).rows[0];
        if (!v) throw new Replay();
        if (!visit.started_at) {
          started = v;
          emit('support_visit', visit.id, 'update', { started: true, until: until.toISOString() });
        }
      }
      const token = await createSession(tx, id, ws.id, { expiresAt: until, entry: { nonce: p.nonce, kid: p.kid, visit: visit?.id || null } });
      // Who came in, from where, and until when — never the operator's email
      // (the account has it).
      emit('session', id, 'create', { via: SUPPORT_NAME, operator: p.op.id, entry: p.nonce, until: until.toISOString(), go: p.go, ...(visit ? { visit: visit.id } : {}), ...(made ? { made_campaign: true } : {}) });
      await tx.query('update operator_entries set user_id = $2 where nonce = $1', [p.nonce, id]);
      // Kept 8 days, for Today's line.
      await tx.query("delete from operator_entries where used_at < now() - interval '8 days'");
      return { token, userId: id };
    });
    if (started) await tellVisitStarted(db, { workspaceId: ws.id, visit: started });
    return { ...result, workspaceId: ws.id, until };
  } catch (e) {
    if (e instanceof Replay) return { refused: 'entry' };
    throw e;
  }
};

// No password ('none' never verifies), so no sign-in but this one.
const insertSupport = (tx, id, email) => tx.query(
  'insert into users (id, email, name, password_hash, support) values ($1, $2, $3, $4, true)',
  [id, email, SUPPORT_NAME, 'none'],
);

// Support asks for a visit, with its reason: the token is spent, and the
// question waits ASK_HOURS for a manager (Settings → Members, Today). The
// same operator asking again before an answer changes its reason.
const askVisit = async (db, ws, p, reason) => {
  const { result } = await runAction(db, { workspaceId: ws.id, actorId: null, action: 'support.ask', entry: p.nonce }, async (tx, emit) => {
    const fresh = (await tx.query(
      `insert into operator_entries (nonce, operator_id, kid, workspace_id, iat, exp)
       values ($1, $2, $3, $4, to_timestamp($5), to_timestamp($6))
       on conflict (nonce) do nothing returning nonce`,
      [p.nonce, p.op.id, p.kid, ws.id, p.iat, p.exp],
    )).rows[0];
    if (!fresh) return { refused: 'entry' };
    const open = (await tx.query(
      `select id from support_visits where workspace_id = $1 and operator_id = $2 and decided_at is null
         and asked_at > now() - interval '${ASK_HOURS} hours' order by asked_at desc limit 1`,
      [ws.id, p.op.id],
    )).rows[0];
    if (open) {
      await tx.query('update support_visits set reason = $2, asked_at = now(), ask_nonce = $3 where id = $1', [open.id, reason, p.nonce]);
      emit('support_visit', open.id, 'update', { asked: true, reason, operator: p.op.id });
      return { asked: true, id: open.id };
    }
    const id = newId();
    await tx.query(
      'insert into support_visits (id, workspace_id, operator_id, reason, ask_nonce) values ($1, $2, $3, $4, $5)',
      [id, ws.id, p.op.id, reason, p.nonce],
    );
    // Never the operator's email on the log.
    emit('support_visit', id, 'create', { asked: true, reason, operator: p.op.id });
    return { asked: true, id };
  });
  return result;
};

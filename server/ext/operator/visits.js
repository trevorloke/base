// base.win support's visits: off unless the campaign says yes, one visit at
// a time.
//
// A campaign with a manager of its own is never open to base.win support by
// default. Support asks for a visit and says why (the Enter page, with the
// control centre's token: enter.js); a manager of the campaign says yes, for
// a few hours (support.approve: Settings → Members), or no. The visit's
// sign-in ends when those hours are up, when a manager ends it, or when the
// key that opened it goes. The campaign's managers are emailed when it
// starts. Every step is on the campaign's log, and the visits are listed
// under Settings → Members.
//
// While a visit is on, base.win support invites nobody, changes nobody's
// role or areas, downloads nothing, and sees no Private field (VISIT_DENIED,
// seesPrivate). A campaign with no manager of its own yet (base.win support
// setting it up for its first manager) and the sample campaign on the demo
// and staging need no yes: there is nobody to ask, and nothing of anyone's.
import { emailConfigured, sendEmail } from '../../lib/notify.js';
import { timeZone } from '../../lib/org.js';
import { makeFormat } from '@base-win/shared/i18n/format.js';

export const VISIT_HOURS = 2;
export const VISIT_HOURS_MAX = 12;
// How long a question waits for a manager's answer.
export const ASK_HOURS = 24;
export const REASON_MAX = 500;

const settingsOf = (s) => (typeof s === 'string' ? JSON.parse(s) : s || {});
// The campaign's own choice of how long a visit lasts (Settings → Members).
export const visitHours = (settings) => {
  const h = Number(settingsOf(settings).supportVisitHours);
  return Number.isInteger(h) && h >= 1 && h <= VISIT_HOURS_MAX ? h : VISIT_HOURS;
};

// An account that is base.win support's: one an entry made (users.support).
// A link alone never makes an account support's: an account of the
// campaign's own making stays the campaign's (sql.js, enter.js).
export const SUPPORT_ACCOUNT = (u) => `${u}.support`;

// A manager who is the campaign's own (not base.win support).
export const hasOwnManager = async (db, wsId) => Boolean((await db.query(
  `select 1 from memberships m join users u on u.id = m.user_id
    where m.workspace_id = $1 and m.role = 'manager' and not ${SUPPORT_ACCOUNT('u')} limit 1`,
  [wsId],
)).rows[0]);

// The visit this operator may start now: said yes to, not ended, not over.
export const approvedVisit = async (db, wsId, operatorId) => (await db.query(
  `select id, until, started_at from support_visits
    where workspace_id = $1 and operator_id = $2 and approved and ended_at is null and until > now()
    order by decided_at desc limit 1`,
  [wsId, operatorId],
)).rows[0] || null;

// In as base.win support on a visit a manager said yes to.
export const onVisit = (ctx) => Boolean(ctx?.entry?.visit);
// Private fields (ext/fields "Private") are the campaign's own managers'.
export const seesPrivate = (ctx) => ctx?.role === 'manager' && !onVisit(ctx);

export const NOT_ON_VISIT = 'Not during a base.win support visit. A manager of the campaign can do this.';
// What a visit may not do, on top of OPERATOR_DENIED (index.js): invite
// anyone, change a role or who is on the team, grant or deny areas, take
// people out (a download, a backup, a copy to Drive, Mailchimp or CallHub,
// or carrying on one that stopped), see or try a ladder's signing secret or
// a test send to a web address, or make anything that lets someone else in
// (a Who voted sign-in link, the post it needs, more look-ups, an intake
// key): those outlast the visit. A download from anywhere else is refused
// too (lib/csv.js); a ladder's new web address (ext/ladders) and a Private
// field's settings (ext/fields) are refused where they are made.
export const VISIT_DENIED = [
  /^POST \/api\/actions\/(member\.(invite|setRole|remove)|candidate\.invite)$/,
  /^POST \/api\/actions\/permission\.[a-z]+\.set$/,
  /^POST \/api\/actions\/(drive\.export(\.retry)?|mailchimp\.push|callhub\.(push|resume))$/,
  /^POST \/api\/actions\/ladder\.(testHook|signingSecret|newSigningSecret)$/,
  /^POST \/api\/actions\/(gotv\.(signin\.code|post\.set|find\.allow)|intake\.key\.create)$/,
  /^GET \/api\/export(\/.*)?$/,
  /^GET \/api\/drive\/exports(\/.*)?$/,
  /^GET \/api\/.*\.csv$/,
];
export const deniedOnVisit = (ctx, method, path, query = {}) => onVisit(ctx)
  && (VISIT_DENIED.some((re) => re.test(`${method} ${path}`)) || (method === 'GET' && query.format === 'csv'));

// The campaign's managers (its own, never support), told a visit started.
export const tellVisitStarted = async (db, { workspaceId, visit }) => {
  if (!emailConfigured()) return 0;
  const ws = (await db.query('select name from workspaces where id = $1', [workspaceId])).rows[0];
  if (!ws) return 0;
  const managers = (await db.query(
    `select u.name, u.email from memberships m join users u on u.id = m.user_id
      where m.workspace_id = $1 and m.role = 'manager' and not ${SUPPORT_ACCOUNT('u')}
      order by m.created_at`,
    [workspaceId],
  )).rows;
  const until = new Date(visit.until);
  const f = makeFormat('en');
  const at = `${f.time(until, { tz: timeZone() })} on ${f.date(until, { tz: timeZone(), style: 'short' })}`;
  let sent = 0;
  for (const m of managers) {
    if (!m.email) continue;
    const first = String(m.name || '').trim().split(/\s+/)[0] || 'there';
    const r = await sendEmail({ essential: true,
      to: m.email,
      subject: `base.win support is signed in to ${ws.name}`,
      idempotencyKey: `support-visit-${visit.id}-${String(m.email).toLowerCase()}`,
      text: `Hi ${first},\n\n`
        + `base.win support has just signed in to ${ws.name}, on the visit a manager approved. `
        + `The visit ends by ${at}.\n\n`
        + `The reason they gave: ${visit.reason}\n\n`
        + 'While the visit is on, base.win support can’t invite anyone, change roles or permissions, '
        + 'download or export anything, or see or change private fields. Everything they do is on the campaign’s history.\n\n'
        + 'To end the visit now, open Settings → Members and choose End visit.\n',
    }).catch(() => null);
    if (r) sent += 1;
  }
  return sent;
};

// Website numbers' jobs (lib/jobs.js):
//
//   site.insights.daily    once a campaign day (key site.insights.daily:<day>,
//                          the next three queued ahead by each run while the
//                          numbers are on, as ext/mailchimp's daily pull).
//                          It deletes the feature's own rows and nothing
//                          else (release safety: these are runtime deletes
//                          of rows this feature made, never start-up SQL):
//                            site_visit_seen and site_visit_salts older than
//                            yesterday — the day's marks and salts, so no
//                            mark can be worked out again
//                            site_stats_daily older than 25 months
//                          On a Monday, with the weekly email on, it queues:
//   site.insights.weekly   key site.insights.weekly:<monday>: last week's
//                          numbers to each manager (never on staging or the
//                          demo; lib/notify sendEmail refuses the demo too).
import { enqueueJob } from '../../lib/jobs.js';
import { sendEmail, emailConfigured } from '../../lib/notify.js';
import { onSampleEnv } from '../../lib/envname.js';
import { configuredUrl } from '../../lib/calendar.js';
import { makeFormat } from '../../../shared/i18n/format.js';
import { W } from './words.js';
import { insightsOn, tagsOf } from './switch.js';
import { totalsFor } from './read.js';

const DAILY = 'site.insights.daily';
const WEEKLY = 'site.insights.weekly';
const DAILY_AT = '10:23:00';
const KEEP_MONTHS = 25;

export const addDays = (day, n) => {
  const [y, m, d] = String(day).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const weekdayOf = (day) => new Date(`${String(day).slice(0, 10)}T12:00:00Z`).getUTCDay(); // 0 Sunday … 1 Monday

// The day's run and the next two, each once.
export const queueDaily = async (q, ws, day) => {
  for (let n = 0; n < 3; n += 1) {
    const d = addDays(day, n);
    await enqueueJob(q, { workspaceId: ws, kind: DAILY, runAt: `${d}T${DAILY_AT}Z`, payload: { day: d }, key: `${DAILY}:${d}` });
  }
};

// The feature's own rows a day no longer needs. Also run when a manager
// turns the numbers off (switch.js), for every day.
export const purgeMarks = async (q, ws, day = null) => {
  await q.query(`delete from site_visit_seen where workspace_id = $1 and ($2::date is null or day < ($2::date - 1))`, [ws, day]);
  await q.query(`delete from site_visit_salts where workspace_id = $1 and ($2::date is null or day < ($2::date - 1))`, [ws, day]);
};

const settingsRow = async (db, ws) => (await db.query(
  `select w.name, w.settings, s.insights from workspaces w left join site_settings s on s.workspace_id = w.id where w.id = $1`, [ws],
)).rows[0];

export const runDaily = async (db, job) => {
  const ws = job.workspace_id;
  const day = String(job.payload?.day || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  const row = await settingsRow(db, ws);
  if (!row) return;
  const on = insightsOn(row.settings);
  if (on) await queueDaily(db, ws, addDays(day, 1));
  await purgeMarks(db, ws, day);
  await db.query(`delete from site_stats_daily where workspace_id = $1 and day < ($2::date - interval '${KEEP_MONTHS} months')`, [ws, day]);
  if (on && tagsOf(row.insights).weekly_email && weekdayOf(day) === 1) {
    await enqueueJob(db, { workspaceId: ws, kind: WEEKLY, runAt: `${day}T15:07:00Z`, payload: { monday: day }, key: `${WEEKLY}:${day}` });
  }
};

export const runWeekly = async (db, job) => {
  const ws = job.workspace_id;
  const monday = String(job.payload?.monday || '').slice(0, 10);
  if (onSampleEnv() || !emailConfigured() || !/^\d{4}-\d{2}-\d{2}$/.test(monday)) return;
  const row = await settingsRow(db, ws);
  if (!row || !insightsOn(row.settings) || !tagsOf(row.insights).weekly_email) return;
  const from = addDays(monday, -7); const to = addDays(monday, -1);
  const t = await totalsFor(db, ws, { from, to, money: true });
  const p = await totalsFor(db, ws, { from: addDays(from, -7), to: addDays(to, -7), money: true });
  const f = makeFormat('en');
  const managers = (await db.query(
    `select u.name, u.email from memberships m join users u on u.id = m.user_id
      where m.workspace_id = $1 and m.role = 'manager' and not u.support order by m.created_at`, [ws],
  )).rows;
  const base = configuredUrl() || '';
  for (const m of managers) {
    if (!m.email) continue;
    const first = String(m.name || '').trim().split(/\s+/)[0] || W.there;
    await sendEmail({
      to: m.email,
      subject: W.weeklySubject(row.name),
      idempotencyKey: `insights-weekly-${ws}-${monday}-${String(m.email).toLowerCase()}`,
      text: W.weeklyText({
        first, org: row.name, visitors: f.number(t.visitors), prev: f.number(p.visitors), views: f.number(t.views),
        conversions: f.number(t.conversions), raised: t.raised_cents ? f.money(t.raised_cents) : null, link: `${base}/website/insights`,
      }),
    }).catch(() => null);
  }
};

export const jobs = { [DAILY]: runDaily, [WEEKLY]: runWeekly };

// GET /api/site/insights?from=YYYY-MM-DD&to=YYYY-MM-DD&site=<key>
//   The Website numbers area's (lib/perms.js site_stats: managers and
//   staff by default; a grant or a deny moves it, and Website's own
//   grant counts for it). Amounts only with the Donations area.
//   → { on: false, manager } while the switch is off;
//   → { on: true, today, range, totals, prev, daily, pages, referrers,
//       sources, mediums, campaigns, devices, langs, countries,
//       conversions, conversions_by_source, tickets, funnel, sites,
//       money, settings? } — settings (the tags, the allowed addresses, the
//       Monday email, the script's address) for whoever has Website.
//   The range: at most 400 days, ending no later than the campaign's
//   today; by default the last 7 days. The comparison is always the period
//   of the same length just before.
import { Hono } from 'hono';
import { areasFor } from '../../lib/perms.js';
import { here } from '../../lib/mount.js';
import { configuredUrl } from '../../lib/calendar.js';
import { insightsOn, tagsOf } from './switch.js';
import { today, tzOf } from './count.js';
import { insightsFor, totalsFor, addDays, daysBetween, goodDay, MAX_DAYS } from './read.js';
import { allowedOrigins } from './public.js';
import { W } from './words.js';

export const api = new Hono();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

api.get('/site/insights', async (c) => {
  const ctx = c.get('ctx');
  const db = c.get('db');
  const areas = areasFor(ctx);
  const wsRow = (await db.query('select settings from workspaces where id = $1', [ctx.workspaceId])).rows[0];
  const ws = { id: ctx.workspaceId, settings: typeof wsRow?.settings === 'string' ? JSON.parse(wsRow.settings) : (wsRow?.settings || {}) };
  // Off: the Website's people are told so (a manager may turn it on);
  // the area itself is shown only once it is on.
  if (!insightsOn(ws.settings)) {
    if (!areas.includes('site')) return c.json({ error: W.noArea }, 403);
    return c.json({ on: false, manager: ctx.role === 'manager' });
  }
  if (!areas.includes('site_stats')) return c.json({ error: W.noArea }, 403);
  const tz = tzOf(ws);
  const now = today(ws);
  const to = c.req.query('to') || now;
  const from = c.req.query('from') || addDays(to, -6);
  if (!goodDay(from) || !goodDay(to) || from > to || to > now || daysBetween(from, to) > MAX_DAYS) return c.json({ error: W.badRange }, 400);
  const micro = (await db.query(
    'select id, name, status from microsites where workspace_id = $1 and deleted_at is null order by created_at', [ctx.workspaceId],
  )).rows;
  const siteQ = c.req.query('site');
  const siteKey = siteQ === undefined || siteQ === 'all' ? null
    : siteQ === '' || siteQ === 'main' ? '' : siteQ === 'ext' ? 'ext'
      : UUID.test(siteQ) && micro.some((m) => String(m.id) === siteQ.toLowerCase()) ? siteQ.toLowerCase() : false;
  if (siteKey === false) return c.json({ error: W.notFound }, 404);
  const money = areas.includes('money');
  const out = await insightsFor(db, ctx.workspaceId, { from, to, siteKey, money, tz });
  const origins = await allowedOrigins(db, ctx.workspaceId);
  const sites = [
    { key: 'main' },
    ...micro.map((m) => ({ key: String(m.id), name: m.name, status: m.status })),
    ...(origins.length ? [{ key: 'ext', origins }] : []),
  ];
  let settings;
  if (areas.includes('site')) {
    const row = (await db.query('select insights from site_settings where workspace_id = $1', [ctx.workspaceId])).rows[0];
    settings = { ...tagsOf(row?.insights), script: `${configuredUrl() || `${new URL(c.req.url).origin}${here(c, '')}`}/site-assets/insights.js`, website: origins.filter((o) => !tagsOf(row?.insights).origins.includes(o))[0] || null };
  }
  return c.json({ on: true, today: now, site: siteKey === null ? 'all' : siteKey === '' ? 'main' : siteKey, money, sites, ...out, ...(settings ? { settings } : {}) });
});

// The brief (GET /api/brief → Today): this week against last, for whoever
// has the area, only once there is anything to say.
export const briefSite = async (db, ctx, body) => {
  if (!insightsOn(ctx.workspace?.settings) || !areasFor(ctx).includes('site_stats')) return;
  const ws = { id: ctx.workspaceId, settings: ctx.workspace?.settings || {} };
  const now = today(ws);
  const tz = tzOf(ws);
  const t = await totalsFor(db, ctx.workspaceId, { from: addDays(now, -6), to: now, tz });
  const p = await totalsFor(db, ctx.workspaceId, { from: addDays(now, -13), to: addDays(now, -7), tz });
  if (!t.visitors && !p.visitors && !t.conversions) return;
  body.site = { visitors: t.visitors, prev: p.visitors, views: t.views, conversions: t.conversions };
};

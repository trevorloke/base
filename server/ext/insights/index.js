// Website numbers: what a campaign's websites get once they are online —
// visits, where visitors came from, and what they sent — counted by
// base.win itself, first party, with nothing about a visitor kept (SITE.md
// "Visits and conversions").
//
// Off for every campaign until a manager turns it on (switch.js,
// settings.insights): while off nothing is counted, no tag or banner is on
// any page, and nothing about any campaign changes.
//
//   sql.js      site_visit_salts, site_visit_seen (the day's marks, deleted
//               the day after next), site_stats_daily (the numbers), and
//               site_settings.insights (the tags, the allowed addresses,
//               the Monday email)
//   rules.js    what counts: bots, Do Not Track and Global Privacy Control,
//               prefetches; a referrer's host, utm_*, phone/tablet/desktop,
//               the browser's language, a country only where the host in
//               front says it
//   count.js    counting in memory, added to the day's rows every 60 s and
//               at shutdown (server/index.js)
//   site.js     the pages base.win serves (ext/site/public.js calls it): a
//               view as a page is sent, a form started (POST {site}/api/v)
//   public.js   the campaign's website hosted elsewhere: POST
//               /insights/v1/visit from its allowed origins, with
//               /site-assets/insights.js (shared/site/insights-embed.js)
//   tags.js     the campaign's own Google Analytics 4, Tag Manager and
//               Meta Pixel ids: the hosts in a page's policy; the page
//               loads them only after the visitor accepts the cookie choice
//               (shared/site/tags.js)
//   switch.js   workspace.insights { on } · site.insights.save
//   read.js     the numbers for a range and the one before it; conversions
//               from site_actions, stripe_checkouts and ticket_orders
//   api.js      GET /api/site/insights; the brief's line for Today
//   jobs.js     site.insights.daily (the clean-up) · site.insights.weekly
//               (the Monday email, off unless a manager turns it on)
//
// Elsewhere: lib/perms.js (the Website numbers area, site_stats),
// ext/site/public.js (draw, /api/v, the scripts), ext/site/api.js,
// ext/site/store.js (readSettings' insights), ext/site/render/index.js
// (the tags' data and the island's flag), shared/site/components/form.js.
import { actions } from './switch.js';
import { briefSite } from './api.js';

export { sql } from './sql.js';
export { api } from './api.js';
export { publicRoutes } from './public.js';
export { jobs } from './jobs.js';
export { actions };
// Its SQL adds a column to site_settings.
export const after = ['site'];
export const hooks = { brief: briefSite };
// The numbers are the campaign's; the marks and salts never leave.
export const exportTables = ['site_stats_daily'];

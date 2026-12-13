// The Website area's reads (signed in; the 'site' area — managers, or whoever
// a manager granted it to). Writes are actions (actions.js). See index.js.
import { Hono } from 'hono';
import { areasFor } from '../../lib/perms.js';
import { here } from '../../lib/mount.js';
import { ensureSite, readSettings, pageOut, postOut, campaignOut, SIGNATURES_SQL, envHosts, siteWorkspace, appHosts, usedHosts, themeFromBrand } from './store.js';
import { siteDomain } from './domain.js';
import { brandFor } from '../../lib/brand.js';
import { siteExtras } from './from-preset.js';
import { sign, PREVIEW_TTL } from './tokens.js';
import { paymentsReady } from './payments.js';
import { envName } from '../../lib/envname.js';
import { mountMicrositeReads } from './microsite-reads.js';
import { mountLanguageReads } from './language-reads.js';
import { mountFontReads } from './fonts.js';
import { mountAuthorized } from './authorized-api.js';

export const api = new Hono();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (d) => (d instanceof Date ? d.toISOString() : d ? new Date(d).toISOString() : null);

// "Authorized by …" for every screen (authorized-api.js): read by every
// role, so it is answered before the Website area's guard below.
mountAuthorized(api);

// Everything under /site: the Website area's, or refused — whatever the role.
// The Languages screen's reads are Website translations' (language-reads.js).
const WORDS_PATH = /\/site\/languages(\/|$)/;
// Website numbers answer for their own area (ext/insights/api.js).
const NUMBERS_PATH = /\/site\/insights(\/|$)/;
api.use('/site/*', async (c, next) => {
  if (NUMBERS_PATH.test(c.req.path)) return next();
  const areas = areasFor(c.get('ctx'));
  if (WORDS_PATH.test(c.req.path) ? !areas.includes('site_words') : !areas.includes('site')) return c.json({ error: 'the Website is for managers — ask one under Admin → Permissions' }, 403);
  await next();
});
api.use('/site', async (c, next) => {
  if (!areasFor(c.get('ctx')).includes('site')) return c.json({ error: 'the Website is for managers — ask one under Admin → Permissions' }, 403);
  await next();
});

// The campaign's site, made on first look (its brand's seed).
const opened = async (c) => {
  const ctx = c.get('ctx');
  await ensureSite(c.get('db'), ctx.workspace, ctx.user.id);
  return ctx.workspaceId;
};

// The campaign's other websites (microsite-reads.js).
mountMicrositeReads(api, opened);
// Google fonts (fonts.js).
mountFontReads(api, (c) => opened(c));
// The website in other languages (language-reads.js).
mountLanguageReads(api, opened);

api.get('/site', async (c) => {
  const ws = await opened(c);
  const db = c.get('db');
  const settings = await readSettings(db, ws);
  const pages = (await db.query(
    // The main site's (another website's pages are its own: microsites).
    'select * from site_pages where workspace_id = $1 and deleted_at is null and site_id is null order by nav_order, created_at', [ws],
  )).rows.map((r) => pageOut(r, { full: false }));
  const count = async (sql) => (await db.query(sql, [ws])).rows[0];
  const posts = await count(`select count(*)::int as n, count(*) filter (where status = 'published')::int as live from site_posts where workspace_id = $1 and deleted_at is null`);
  const campaigns = await count(`select count(*)::int as n, count(*) filter (where status = 'open')::int as open from site_campaigns where workspace_id = $1 and deleted_at is null`);
  const actions = await count(`select count(*)::int as n, count(*) filter (where created_at > now() - interval '7 days')::int as week from site_actions where workspace_id = $1 and site_id is null`);
  // Its other websites (Overview's "Other websites · 2 live").
  const sites = await count(`select count(*)::int as n, count(*) filter (where status = 'live')::int as live from microsites where workspace_id = $1 and deleted_at is null`);
  // The week's website actions by kind ({ petition: 12, newsletter: 3 }).
  // The main site's only (site_id null): Other websites counts each its own.
  const byKind = Object.fromEntries((await db.query(
    `select kind, count(*)::int as n from site_actions where workspace_id = $1 and site_id is null and created_at > now() - interval '7 days' group by kind order by kind`, [ws],
  )).rows.map((r) => [r.kind, r.n]));
  // SITE_HOSTS answer for the campaign the site is by default (store.js).
  const hosts = envHosts().length && (await siteWorkspace(db))?.id === ws ? envHosts() : [];
  const campaign = c.get('ctx').workspace;
  return c.json({
    settings,
    // The theme the campaign's brand makes (Settings → Brand): what the site
    // wears while settings.theme.follow is on, and where "Give the website
    // its own look" starts.
    brand_theme: themeFromBrand(brandFor(campaign.settings), settings.theme, campaign.name),
    pages,
    counts: {
      pages: pages.length, published: pages.filter((p) => p.status === 'published').length,
      posts: posts.n, posts_published: posts.live, campaigns: campaigns.n, campaigns_open: campaigns.open,
      actions: actions.n, actions_week: actions.week, actions_week_by_kind: byKind,
      microsites: sites.n, microsites_live: sites.live,
    },
    // Where it can be seen: the app's own address (/site/) until the
    // campaign's domain points here, then that domain too (saved under
    // Website: domains; or the server's SITE_HOSTS: hosts).
    urls: {
      site: here(c, '/site/'),
      // The website's own domain (BASE_SITE_DOMAIN), when this campaign
      // is the site's: where it answers now, and where /site/ sends people.
      domain: siteDomain() && hosts.length ? `https://${siteDomain()}/` : null,
      domains: (settings.domains || []).map((d) => `https://${d}/`),
      hosts: hosts.filter((h) => !(settings.domains || []).includes(h)).map((h) => `https://${h}/`),
      // Where the app itself answers (this request's host, the server's
      // public address and its other addresses, base.win): never a website
      // domain — the screen refuses them, and marks one saved before (the
      // site ignores it).
      app_hosts: [...new Set([c.get('ctx').host, ...appHosts()].filter(Boolean))],
      // Where people used the app, signed in, and why that's no website
      // domain ({ host, why }): the save refuses these too, and the screen
      // as they're typed, in the save's own words (store.js usedHosts).
      used_hosts: await usedHosts(db, c.get('ctx'), settings.domains || []),
    },
    // Online giving (donate and join): set up or not (ext/payments).
    payments: { ready: await paymentsReady(), ...(envName() === 'demo' ? { demo: true } : {}) },
    // The looks Website → Theme offers (Base, and the campaign's own where
    // its set-up brings one), and its own starting words for a new section
    // and for a field's label (none for most campaigns).
    ...siteExtras(),
  });
});

api.get('/site/pages/:id', async (c) => {
  if (!UUID.test(c.req.param('id'))) return c.json({ error: 'not found' }, 404);
  const ws = await opened(c);
  const r = (await c.get('db').query('select * from site_pages where id = $1 and workspace_id = $2 and deleted_at is null', [c.req.param('id'), ws])).rows[0];
  if (!r) return c.json({ error: 'not found' }, 404);
  return c.json({ page: pageOut(r) });
});

api.get('/site/posts', async (c) => {
  const ws = await opened(c);
  const rows = (await c.get('db').query(
    'select * from site_posts where workspace_id = $1 and deleted_at is null order by coalesce(published_at, created_at) desc limit 500', [ws],
  )).rows;
  return c.json({ posts: rows.map((r) => postOut(r, { full: false })) });
});

api.get('/site/posts/:id', async (c) => {
  if (!UUID.test(c.req.param('id'))) return c.json({ error: 'not found' }, 404);
  const ws = await opened(c);
  const r = (await c.get('db').query('select * from site_posts where id = $1 and workspace_id = $2 and deleted_at is null', [c.req.param('id'), ws])).rows[0];
  if (!r) return c.json({ error: 'not found' }, 404);
  return c.json({ post: postOut(r) });
});

api.get('/site/campaigns', async (c) => {
  const ws = await opened(c);
  const rows = (await c.get('db').query(
    `select c.*, ${SIGNATURES_SQL} as signatures from site_campaigns c where c.workspace_id = $1 and c.deleted_at is null order by c.created_at`, [ws],
  )).rows;
  return c.json({ campaigns: rows.map((r) => campaignOut(r, { full: false })) });
});

api.get('/site/campaigns/:id', async (c) => {
  if (!UUID.test(c.req.param('id'))) return c.json({ error: 'not found' }, 404);
  const ws = await opened(c);
  const r = (await c.get('db').query(
    `select c.*, ${SIGNATURES_SQL} as signatures from site_campaigns c where c.id = $1 and c.workspace_id = $2 and c.deleted_at is null`,
    [c.req.param('id'), ws],
  )).rows[0];
  if (!r) return c.json({ error: 'not found' }, 404);
  return c.json({ campaign: campaignOut(r) });
});

// The pictures on file (the site's and Outreach's — one store), newest
// first. Not the brand's (Settings → Brand: its logos, mark and the four app
// icons made from it, tries never saved among them): they'd crowd the list.
api.get('/site/pictures', async (c) => {
  const ws = await opened(c);
  const rows = (await c.get('db').query(
    'select id, content_type, bytes, width, height, name, created_at from media where workspace_id = $1 and brand_kind is null and size_of is null order by created_at desc limit 200', [ws],
  )).rows;
  // Each picture's smaller copies (WA decision 26), so a picture picked
  // again keeps them.
  const copies = rows.length ? (await c.get('db').query(
    'select id, width, size_of from media where workspace_id = $1 and size_of = any($2::uuid[]) order by width', [ws, rows.map((r) => r.id)],
  )).rows : [];
  const sizesOf = (id) => copies.filter((x) => x.size_of === id && x.width).map((x) => ({ url: `/media/${x.id}`, w: x.width }));
  return c.json({ pictures: rows.map((r) => ({ ...r, created_at: iso(r.created_at), url: `/media/${r.id}`, ...(sizesOf(r.id).length ? { sizes: sizesOf(r.id) } : {}) })) });
});

// A link that shows a page's draft for half an hour (the admin's preview
// frame; anyone holding it can look, so it is short-lived and noindex) —
// or, with live: true, the page as it is published.
api.post('/site/preview-token', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const pageId = String(body?.pageId || body?.page_id || '');
  if (!UUID.test(pageId)) return c.json({ error: 'pageId: which page' }, 400);
  const ws = await opened(c);
  const r = (await c.get('db').query(
    `select p.id, m.key from site_pages p left join microsites m on m.id = p.site_id and m.deleted_at is null
      where p.id = $1 and p.workspace_id = $2 and p.deleted_at is null and (p.site_id is null or m.id is not null)`, [pageId, ws],
  )).rows[0];
  if (!r) return c.json({ error: 'not found' }, 404);
  // live: the published page, not the draft (Theme's preview of a look on
  // the site as visitors see it); a page never published has none to show.
  const live = body?.live === true;
  if (live && !(await c.get('db').query("select 1 from site_pages where id = $1 and status = 'published'", [pageId])).rows[0]) return c.json({ error: 'That page isn’t published yet' }, 409);
  const t = await sign('preview', { w: ws, p: pageId, ...(live ? { live: true } : {}) }, PREVIEW_TTL);
  // A page of another website is previewed at that website's address.
  const root = r.key ? `/site/sites/${r.key}` : '/site';
  return c.json({ url: here(c, `${root}/__preview/${pageId}?t=${encodeURIComponent(t)}`), expires_at: new Date(Date.now() + PREVIEW_TTL * 1000).toISOString() });
});

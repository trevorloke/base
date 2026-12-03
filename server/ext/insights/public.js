// The campaign's website hosted elsewhere (its own Next.js site, say):
// its pages load {this server}/site-assets/insights.js (shared/site/
// insights-embed.js), which sends each page view here.
//
//   OPTIONS /insights/v1/visit   the browser's check, for an allowed origin
//   POST    /insights/v1/visit   { e: 'view', path, ref, q }
//                                { e: 'convert', kind }
//                                → 204 (counted or not: Do Not Track,
//                                Global Privacy Control and bots are not)
//
// A conversion is what that website says of itself, so it is kept apart
// (read.js: `reported`), never as a form sent through base.win and never
// as money (an amount it sends is not kept); and at most 5 a minute and 50
// a day from one address.
//
// Only from an allowed origin: the website's address (BASE_WEBSITE_URL,
// as ext/intake/website.js) and the ones a manager added under Website →
// Numbers (site_settings.insights.origins, at most 5). The answer names
// that origin alone (Access-Control-Allow-Origin, Vary: Origin) and sends
// no cookie and reads none. 403 for any other origin, 404 while Website
// numbers are off, 429 past 120 a minute from one address, 413 past 2 KB.
// The body is JSON sent as text/plain, so a page's beacon needs no check
// first; no key, nothing secret: what it can do is count.
import { Hono } from 'hono';
import { setting } from '@base-win/shared/old-names';
import { getDb } from '../../db/client.js';
import { clientIp, makeLimiter } from '../../lib/guard.js';
import { siteWorkspace } from '../site/store.js';
import { URL_ENV } from '../intake/website.js';
import { isBot, optedOut, deviceOf, refHost, utmOf, langOf, countryOf, pageKey, cleanOrigin, CONVERSIONS } from './rules.js';
import { tagsOf } from './switch.js';
import { onFor } from './site.js';
import { countView, countConversion } from './count.js';
import { W } from './words.js';

const MAX_BODY = 2048;
const PATH = '/insights/v1/visit';
// The external site's own pages that are never counted (its admin, a
// supporter's own pages, its API), as the site's own counter skips them.
const UNTRACKED = /^\/(?:admin|me|api)(?:\/|$)/;
const limited = makeLimiter({ windowMs: 60_000, max: 120 });
const convertsMinute = makeLimiter({ windowMs: 60_000, max: 5 });
const convertsDay = makeLimiter({ windowMs: 86_400_000, max: 50 });

export const allowedOrigins = async (db, ws) => {
  const row = (await db.query('select insights from site_settings where workspace_id = $1', [ws])).rows[0];
  const own = cleanOrigin(setting(URL_ENV));
  return [...new Set([...(own ? [own] : []), ...tagsOf(row?.insights).origins])];
};

const cors = (origin) => ({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Cache-Control': 'no-store' });

// The campaign this server is for, and the origin when it is allowed.
const gate = async (c) => {
  const origin = cleanOrigin(c.req.header('origin'));
  const db = await getDb();
  const ws = await siteWorkspace(db, null);
  if (!ws) return { status: 404 };
  const site = { db, ws };
  if (!onFor(site)) return { status: 404, origin };
  if (!origin || !(await allowedOrigins(db, ws.id)).includes(origin)) return { status: 403 };
  return { site, origin };
};

export const publicRoutes = new Hono();

publicRoutes.options(PATH, async (c) => {
  const g = await gate(c);
  if (!g.site) return c.body(null, g.status, { Vary: 'Origin' });
  return c.body(null, 204, {
    ...cors(g.origin),
    'Access-Control-Allow-Methods': 'POST',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  });
});

publicRoutes.post(PATH, async (c) => {
  const g = await gate(c);
  if (!g.site) return c.json({ error: g.status === 403 ? W.origin : W.notFound }, g.status, { Vary: 'Origin' });
  const h = cors(g.origin);
  if (limited(clientIp(c))) return c.json({ error: W.tooMany }, 429, h);
  const raw = await c.req.text().catch(() => '');
  if (raw.length > MAX_BODY) return c.json({ error: W.tooBig }, 413, h);
  let b;
  try { b = JSON.parse(raw); } catch { return c.json({ error: W.badBody }, 400, h); }
  if (!b || typeof b !== 'object') return c.json({ error: W.badBody }, 400, h);
  const head = (k) => c.req.header(k);
  const ua = head('user-agent') || '';
  if (optedOut(head) || isBot(ua)) return c.body(null, 204, h);
  const { site } = g;
  if (b.e === 'view') {
    const page = pageKey(b.path);
    if (!page) return c.json({ error: W.badBody }, 400, h);
    if (UNTRACKED.test(page)) return c.body(null, 204, h);
    let q;
    try { q = new URLSearchParams(String(b.q || '').slice(0, 500)); } catch { q = new URLSearchParams(); }
    await countView(site.db, site.ws, {
      site: 'ext', page, pageId: null, ip: clientIp(c), ua,
      referrer: refHost(b.ref, [new URL(g.origin).hostname]),
      utm: utmOf(q), device: deviceOf(ua), lang: langOf(head('accept-language')), country: countryOf(head),
    });
    return c.body(null, 204, h);
  }
  if (b.e === 'convert' && CONVERSIONS.includes(b.kind)) {
    const ip = clientIp(c);
    if (convertsMinute(ip) || convertsDay(ip)) return c.json({ error: W.tooMany }, 429, h);
    countConversion(site.ws, { kind: b.kind });
    return c.body(null, 204, h);
  }
  return c.json({ error: W.badBody }, 400, h);
});

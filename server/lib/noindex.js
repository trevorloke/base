// Kept out of search: every answer at the app's own addresses (hq.base.win,
// a client's <name>.base.win, demo, staging, any .onrender.com name).
// Only base.win itself and a campaign's own website domain (SITE_HOSTS, a
// domain saved under Website) are for search engines; those answer as
// before, untouched here.
//
// Not a robots.txt Disallow: a crawler that may not fetch a page never sees
// its noindex, and can still list the bare address if someone links to it.
// So robots.txt lets crawlers in, and every answer says noindex.
import { siteHost, domainsKnown, hostOfRequest } from '../ext/site/store.js';
import { isAppHost } from '../ext/site/domain.js';
import { UNSUBSCRIBE } from '../ext/site/public.js';
import { demoOn } from './demo.js';

export const ROBOTS_TAG = 'noindex, nofollow, noarchive';
export const ROBOTS_META = '<meta name="robots" content="noindex, nofollow">';
export const APP_ROBOTS_TXT = '# Every page here carries noindex (the X-Robots-Tag header), so nothing here is listed in search.\n'
  + '# Crawlers are let in so they can see it.\nUser-agent: *\nAllow: /\n';

// The same test the site gate makes (ext/site/store.js siteHost: the host
// without its port or trailing dots, SITE_HOSTS, the saved domains), made
// once and kept for the gate (siteAt), so the two never disagree. The demo
// serves no website at a domain of its own (index.js).
// Before the saved domains have ever loaded (a slow database just after a
// start), an unknown host may be a website's: only one that is surely the
// app's gets noindex, as one noindex seen can drop a website from search.
export const onSiteHost = async (c) => {
  const at = await siteHost(c);
  c.set('siteAt', at);
  if (demoOn()) return false;
  if (at) return true;
  if (domainsKnown()) return false;
  const host = hostOfRequest(c);
  return !(isAppHost(host) || host.endsWith('.onrender.com') || host === 'localhost');
};

// The line goes first in <head>. A page's own robots line (a site page's
// choice, a receipt's) stays: a crawler takes the strictest of them.
// The app's own page has it already (web/index.html).
const withMeta = (html) => (/<head[\s>]/i.test(html) && !html.includes(ROBOTS_META) ? html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}${ROBOTS_META}`) : html);

export const keepOutOfSearch = async (c, next) => {
  const path = c.req.path;
  const site = await onSiteHost(c);
  // At a website's domain only the app's own unsubscribe page (shared
  // there, ext/site/public.js) is kept out: it is no page of the website.
  if (site && !UNSUBSCRIBE.test(path)) return next();
  if (!site && (c.req.method === 'GET' || c.req.method === 'HEAD') && path === '/robots.txt') {
    return c.text(APP_ROBOTS_TXT, 200, { 'X-Robots-Tag': ROBOTS_TAG, 'Cache-Control': 'public, max-age=3600' });
  }
  // No sitemap here: there is nothing here to list.
  if (!site && (c.req.method === 'GET' || c.req.method === 'HEAD') && path === '/sitemap.xml') {
    return c.text('Not found', 404, { 'X-Robots-Tag': ROBOTS_TAG });
  }
  await next();
  let res = c.res;
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (res.body && c.req.method === 'GET' && type.includes('text/html')) {
    const text = await res.text();
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    headers.delete('etag');
    // Hono copies the old answer's headers onto a new one (lib/brand.js
    // brandPages): let go of the old one first.
    c.res = undefined;
    c.res = new Response(withMeta(text), { status: res.status, statusText: res.statusText, headers });
    res = c.res;
  }
  try {
    res.headers.set('X-Robots-Tag', ROBOTS_TAG);
  } catch {
    // An answer whose headers can't be changed (one passed on whole): a copy.
    c.res = undefined;
    c.res = new Response(res.body, res);
    c.res.headers.set('X-Robots-Tag', ROBOTS_TAG);
  }
};

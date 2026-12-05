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

// A new answer in place of the old one, keeping every header the app set
// on it (the security headers, index.js) but the ones that describe the old
// body. On Node, reading the body of an answer made with c.json, c.text or
// c.html rebuilds it from how it was made, and the headers set on it since
// are lost: so its headers are read before its body (headersOf), and go on
// the new answer one by one.
const DROP = new Set(['content-length', 'etag', 'last-modified', 'content-encoding']);
const headersOf = (res) => [...res.headers];
const replaceAnswer = (c, old, body, { status = old.status, type = null, drop = [], pairs = headersOf(old) } = {}) => {
  const keep = pairs.filter(([k]) => !DROP.has(k) && !drop.includes(k) && !(type && k === 'content-type'));
  // Hono copies the old answer's headers onto a new one (lib/brand.js
  // brandPages): let go of the old one first.
  c.res = undefined;
  c.res = new Response(body, { status, statusText: status === old.status ? old.statusText : undefined });
  const h = c.res.headers;
  // A string body brings its own text/plain type: the old one replaces it.
  h.delete('content-type');
  for (const [k, v] of keep) h.append(k, v);
  if (type) h.set('content-type', type);
  h.set('X-Robots-Tag', ROBOTS_TAG);
};

const GET_OR_HEAD = (m) => m === 'GET' || m === 'HEAD';

export const keepOutOfSearch = async (c, next) => {
  const path = c.req.path;
  const site = await onSiteHost(c);
  // At a website's domain only the app's own unsubscribe page (shared
  // there, ext/site/public.js) is kept out: it is no page of the website.
  if (site && !UNSUBSCRIBE.test(path)) return next();
  await next();
  const res = c.res;
  // robots.txt lets crawlers in, so they see the noindex; no sitemap here,
  // as there is nothing here to list. Both take the place of whatever the
  // app answered, with its headers.
  if (!site && GET_OR_HEAD(c.req.method) && path === '/robots.txt') {
    replaceAnswer(c, res, c.req.method === 'HEAD' ? null : APP_ROBOTS_TXT, { status: 200, type: 'text/plain; charset=utf-8', drop: ['cache-control', 'content-security-policy'] });
    c.res.headers.set('Cache-Control', 'public, max-age=3600');
    return;
  }
  if (!site && GET_OR_HEAD(c.req.method) && path === '/sitemap.xml') {
    replaceAnswer(c, res, c.req.method === 'HEAD' ? null : 'Not found', { status: 404, type: 'text/plain; charset=utf-8', drop: ['cache-control', 'content-security-policy'] });
    return;
  }
  const type = (res.headers.get('content-type') || '').toLowerCase();
  // Only a page's body is read (to add the meta line); every other answer
  // keeps its own body.
  if (c.req.method === 'GET' && type.includes('text/html')) {
    const pairs = headersOf(res); // before the body: see replaceAnswer
    if (!res.body) return void res.headers.set('X-Robots-Tag', ROBOTS_TAG);
    const text = await res.text();
    replaceAnswer(c, res, withMeta(text), { pairs });
    return;
  }
  try {
    res.headers.set('X-Robots-Tag', ROBOTS_TAG);
  } catch {
    // An answer whose headers can't be changed (one passed on whole): a copy.
    const pairs = headersOf(res);
    replaceAnswer(c, res, res.body, { pairs });
  }
};

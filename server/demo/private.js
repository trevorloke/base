// On the demo, a sample's public pages are private (DEMO.md 3.6.6): the
// website, the unsubscribe pages, a shared file, a calendar feed, a receipt.
// They answer only to a request that carries the sign-in of a sample, and
// each then shows that sample's own (server/demo/own.js). Anyone else gets
// "Not found": a visitor cannot use a sample to publish anything to anyone.
// The doors other services knock on (delivery reports, payments) are
// closed: nothing is connected on the demo. The map's pictures (/tiles) are
// closed too, unless the demo's map is Google's (lib/demoguard.js
// demoMapOn): they then answer a sample's sign-in only, from base.win's own
// address, as on a client's server. So is everything
// demo/off.js lists (files, invites, signing in with a password, a website
// address of the sample's own), each with its own plain words. Every answer
// asks search engines to keep out.
//
// One step on the request path, after the demo's gate (lib/demogate.js),
// which has already put the caller's sample in scope. On a client's server
// and on staging it is a pure pass-through: the first line hands the
// request on and nothing else here runs (server/test/demo-sandbox.test.js).
// The demo with one shared sample (no DEMO_SANDBOXES) keeps the same rule
// for the campaign's public pages (shared, below).
import { getCookie } from 'hono/cookie';
import { getDb } from '../db/client.js';
import { SESSION_COOKIE, sessionCampaign } from '../lib/auth.js';
import { demoOn, demoMapOn } from '../lib/demoguard.js';
import { envName } from '../lib/envname.js';
import { sandboxId } from '../lib/demoscope.js';
import { offOnDemo } from './off.js';

// The line at the top of every page of a sample's website on the demo. The
// app says the same on every screen (shared/i18n/en/demo.js demo.label).
export const RIBBON = 'Demo · made-up data · a sample website for the base.win demo';
// Pages a client's campaign shows the public.
const PAGES = /^\/(u|bu|lu|media|o|c|brand|cal|learn|learn-files|r|site|site-assets|go)(\/|$)/;
// Doors for other services, and the app's public doors by a campaign's name.
const CLOSED = /^\/(hooks|stripe)(\/|$)|^\/api\/public\//;
const TILES = /^\/tiles(\/|$)/;
const WEBSITE = /^\/site(\/|$)/;

// The app's own page, on the demo: the browser itself is told to ask
// nothing of any other site (no map pictures, no fonts, no calls), so
// nothing leaves the demo from the visitor's side either. A page that set a
// policy of its own (a sample's website) keeps it, less the other sites it
// names: a client's website may show a video from a video site and send a
// gift form to the payments service; a sample's may not (sitePolicy).
export const DEMO_PAGE_POLICY = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' blob:; "
  + "font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; media-src 'self' data: blob:; frame-src 'self'; form-action 'self'; object-src 'none'; base-uri 'self'";
export const pagePolicy = (headers) => {
  if (/^text\/html/i.test(headers.get('Content-Type') || '') && !headers.has('Content-Security-Policy')) headers.set('Content-Security-Policy', DEMO_PAGE_POLICY);
};

// A website page's own policy, with every other site taken out of it: each
// part that named one says 'self' alone.
export const sitePolicy = (headers) => {
  const csp = headers.get('Content-Security-Policy');
  if (!csp || !/https?:/i.test(csp)) return;
  headers.set('Content-Security-Policy', csp.split(';').map((part) => {
    const words = part.trim().split(/\s+/);
    const kept = words.filter((w) => !/^https?:/i.test(w));
    return kept.length > 1 ? kept.join(' ') : `${words[0]} 'self'`;
  }).join('; '));
};

let looked = 0;
export const privateLooked = () => looked;

const ribbon = async (c) => {
  const res = c.res;
  if (!/^text\/html/i.test(res.headers.get('Content-Type') || '') || res.status !== 200) return;
  const html = await res.text();
  const bar = `<div role="note" style="background:#1f2430;color:#fff;font:14px/1.4 system-ui,sans-serif;padding:6px 12px;text-align:center">${RIBBON}</div>`;
  const at = html.search(/<body[^>]*>/i);
  const out = at < 0 ? bar + html : html.replace(/<body[^>]*>/i, (m) => m + bar);
  const headers = new Headers(res.headers);
  headers.delete('Content-Length');
  c.res = undefined;
  c.res = new Response(out, { status: res.status, headers });
};

const guarded = async (c, next) => {
  looked += 1;
  const path = c.req.path;
  // robots.txt is answered before this, as at every app address (lib/noindex.js).
  if (CLOSED.test(path) || (TILES.test(path) && (!demoMapOn() || !sandboxId()))) return c.text('Not found', 404, { 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' });
  const off = await offOnDemo(c);
  if (off) return c.json({ error: off.error }, off.status, { 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' });
  const page = PAGES.test(path);
  if (page && !sandboxId()) return c.text('Not found', 404, { 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' });
  await next();
  if (page && WEBSITE.test(path)) await ribbon(c);
  c.res.headers.set('X-Robots-Tag', 'noindex');
  if (page) sitePolicy(c.res.headers);
  pagePolicy(c.res.headers);
  // A sample's page is its visitor's alone: never kept by anything between.
  if (page) c.res.headers.set('Cache-Control', 'private, no-store');
};

// The demo with its one shared sample (BASE_ENV=demo, DEMO_SANDBOXES not
// on): the same rule for its website and the other public pages of the
// campaign. They answer only a request carrying a sign-in to the sample
// (the demo's own door, /api/auth/demo), and show the same ribbon; anyone
// else gets "Not found", so no form of the sample's website takes anything
// from a passer-by. Staging and a client's server are untouched.
const shared = async (c, next) => {
  if (!PAGES.test(c.req.path)) return next();
  const token = getCookie(c, SESSION_COOKIE);
  const signed = token ? await sessionCampaign(await getDb(), token).catch(() => null) : null;
  if (!signed || (signed.ends_at && new Date(signed.ends_at).getTime() <= Date.now())) {
    return c.text('Not found', 404, { 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' });
  }
  await next();
  if (WEBSITE.test(c.req.path)) await ribbon(c);
  c.res.headers.set('X-Robots-Tag', 'noindex');
  c.res.headers.set('Cache-Control', 'private, no-store');
};

export const demoPrivate = (c, next) => (demoOn() ? guarded(c, next) : envName() === 'demo' ? shared(c, next) : next());

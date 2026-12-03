// The pages base.win serves for the campaign (ext/site/public.js calls
// these): a view is counted on the server as the page is sent, so a page
// with no form still loads no JavaScript; a form started is the island's
// one beacon (POST {site}/api/v, shared/site/components/form.js).
//
// Counted only while Website numbers are on, and only a GET of a page with
// a 200 that a person opened: never a draft's preview, a page that is one
// person's (/t, /k, /r, /h, preferences, unsubscribe), a framed page (the
// voter guide's embed), a prefetch or anything a page loaded, a visitor
// whose browser says Do Not Track or Global Privacy Control, a bot, staging
// or the demo. What is kept is the page's address under the site's root
// (no query), never the address it was asked at.
import { demoOn } from '../../lib/demoguard.js';
import { onSampleEnv } from '../../lib/envname.js';
import { clientIp, makeLimiter } from '../../lib/guard.js';
import { LANG_BY_CODE } from '../../../shared/site/languages.js';
import { siteEnvHosts } from '../site/domain.js';
import { KINDS } from '../site/shape.js';
import { isBot, optedOut, isNavigation, deviceOf, refHost, utmOf, langOf, countryOf, pageKey, PRIVATE_PATH } from './rules.js';
import { insightsOn, tagsOf, anyTag } from './switch.js';
import { countView, countStart } from './count.js';
import { tagIds, withTagHosts } from './tags.js';

const COUNTED = ['page', 'post', 'campaign', 'event'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODULE = /^[A-Za-z0-9_-]{1,64}$/;
const headerOf = (c) => (k) => c.req.header(k);

// Never on base.win's own sample servers: their visitors are base.win's.
const sampleServer = () => demoOn() || onSampleEnv();
export const onFor = (site) => insightsOn(site?.ws?.settings) && !sampleServer();

// The page as it is drawn (public.js draw): whether it counts, and the view.
// d: { kind, own, preview, frame, embed, status, path, pageId }
export const countPage = (c, site, d) => {
  if (!onFor(site)) return false;
  if (c.req.method !== 'GET' || d.status !== 200 || !COUNTED.includes(d.kind)) return false;
  if (d.own || d.preview || d.embed || (d.frame !== null && d.frame !== undefined)) return false;
  const h = headerOf(c);
  const ua = h('user-agent') || '';
  if (optedOut(h) || !isNavigation(h) || isBot(ua)) return false;
  const path = pageKey(d.path);
  if (!path || PRIVATE_PATH.test(path)) return false;
  const prefix = site.lang && site.lang !== 'en' ? LANG_BY_CODE[site.lang]?.path || '' : '';
  let url;
  try { url = new URL(c.req.url); } catch { return false; }
  const own = [url.hostname, ...siteEnvHosts(), ...(site.micro?.domains || [])];
  countView(site.db, site.ws, {
    site: site.micro?.id || '',
    page: `${prefix}${path}`.replace(/(.)\/$/, '$1').slice(0, 200),
    pageId: d.kind === 'page' && UUID.test(String(d.pageId || '')) ? String(d.pageId).toLowerCase() : null,
    ip: clientIp(c),
    ua,
    referrer: refHost(h('referer'), own),
    utm: utmOf(url.searchParams),
    device: deviceOf(ua),
    lang: langOf(h('accept-language')),
    country: countryOf(h),
  }).catch(() => {});
  return true;
};

// POST {site}/api/v { e: 'start', page_id, module_id, kind } — always 204,
// counted or not (the beacon reads no answer).
const starts = makeLimiter({ windowMs: 60_000, max: 60 });
export const startRoute = async (c, site) => {
  const none = () => c.body(null, 204, { 'Cache-Control': 'no-store' });
  if (!onFor(site)) return none();
  const h = headerOf(c);
  if (optedOut(h) || isBot(h('user-agent'))) return none();
  const fetchSite = h('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin') return none();
  if (starts(clientIp(c))) return none();
  const raw = await c.req.text().catch(() => '');
  if (raw.length > 1024) return none();
  let b;
  try { b = JSON.parse(raw); } catch { return none(); }
  if (b?.e !== 'start' || !UUID.test(String(b.page_id || '')) || !MODULE.test(String(b.module_id || '')) || !KINDS.includes(b.kind)) return none();
  // A page of this campaign's, on this website: nothing else is counted.
  const page = (await site.db.query(
    'select 1 from site_pages where id = $1 and workspace_id = $2 and site_id is not distinct from $3::uuid and deleted_at is null',
    [String(b.page_id).toLowerCase(), site.ws.id, site.micro?.id || null],
  )).rows[0];
  if (!page) return none();
  countStart(site.ws, { site: site.micro?.id || '', pageId: String(b.page_id).toLowerCase(), moduleId: b.module_id, kind: b.kind });
  return none();
};

// What a page drawn for visitors carries: whether forms may send their
// "started" beacon, and the campaign's own tags (ids) when any is set. Not
// for a draft's preview, a page that is one person's or a framed page.
// The tags only on a campaign's own domain (site.onDomain: SITE_HOSTS, a
// saved domain, BASE_SITE_DOMAIN, a website's own): never on the app's own
// address (/site/…, /site/sites/<key>/…), whose origin is the app's, with
// its sign-in cookie, and whose cookies other campaigns' addresses share.
export const pageExtras = (site, settings, d) => {
  if (!onFor(site) || d.own || d.preview || d.embed || (d.frame !== null && d.frame !== undefined)) return {};
  const t = tagsOf(settings?.insights);
  return { insights: true, ...(site.onDomain === true && anyTag(t) ? { tags: tagIds(t) } : {}) };
};
// The page's policy, with the tags' hosts when the page carries the tags.
export const cspWithTags = (csp, extras) => (extras?.tags ? withTagHosts(csp, extras.tags) : csp);

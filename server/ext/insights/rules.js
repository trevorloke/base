// The pure rules of what is counted and how (index.js). No database, no
// request object beyond the headers it is handed: each rule is tested on
// its own (server/test/insights-count.test.js).

// Crawlers, link previews, monitors, scripts and headless browsers (the
// same list as the campaign's own Next.js site, apps/web/src/lib/visits.ts).
const BOT_UA = /bot\b|bot\/|crawl|spider|slurp|scrap|archiver|facebookexternalhit|^whatsapp\/|embedly|preview|headless|lighthouse|pagespeed|pingdom|uptime|monitor|curl\/|wget|python|httpclient|http-client|java\/|go-http|node-fetch|undici|axios|okhttp|libwww|phantomjs|puppeteer|playwright|selenium|cypress/i;

// No browser named, one under 8 characters, or one on the list: not a person.
export const isBot = (ua) => {
  const s = String(ua ?? '').trim();
  return s.length < 8 || BOT_UA.test(s);
};

// The visitor asked not to be followed: Do Not Track or Global Privacy
// Control. Then nothing about the visit is counted at all.
export const optedOut = (header) => header('dnt') === '1' || header('sec-gpc') === '1';

// A page a person opened: not a prefetch, not loaded by another page (a
// frame, a script, an image), as far as the browser says. A browser that
// says nothing (an older one) is taken at its word.
export const isNavigation = (header) => {
  if (/prefetch|prerender/i.test(`${header('sec-purpose') || ''} ${header('purpose') || ''} ${header('x-moz') || ''}`)) return false;
  const mode = header('sec-fetch-mode');
  if (mode && mode !== 'navigate') return false;
  const dest = header('sec-fetch-dest');
  if (dest && dest !== 'document') return false;
  return true;
};

// phone · tablet · desktop, from the browser's own words; nothing finer.
export const deviceOf = (ua) => {
  const s = String(ua || '');
  if (/ipad|tablet|kindle|silk|playbook|(android(?!.*mobile))/i.test(s)) return 'tablet';
  if (/mobi|iphone|ipod|android|blackberry|opera mini|iemobile|windows phone/i.test(s)) return 'phone';
  return 'desktop';
};

const MAX_HOST = 253;
// "www.facebook.com" → "facebook.com", lower case.
export const bareHost = (host) => String(host || '').toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
// The referring site's host and nothing else (no path, no query); null for
// none, for anything but http(s), and for the site's own hosts (moving
// between this site's pages is not a referral). Android apps say
// android-app://com.example: kept as the app's name.
export const refHost = (raw, own = []) => {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol === 'android-app:') return bareHost(u.hostname).slice(0, 80) || null;
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = bareHost(u.hostname);
  if (!host || host.length > MAX_HOST || !/^[a-z0-9.-]+$/.test(host)) return null;
  if (own.some((h) => bareHost(h) === host)) return null;
  return host;
};

// A campaign tag as forms keep it (forms.js source: a–z, 0–9 and : _ . -,
// at most 60): anything else is left out, never cut into something new.
export const cleanTag = (v) => {
  const s = String(v ?? '').trim().toLowerCase().slice(0, 60);
  return /^[a-z0-9][a-z0-9:_.-]{0,59}$/.test(s) ? s : null;
};
// utm_source (or the site's own ?source=), utm_medium, utm_campaign.
export const utmOf = (params) => {
  const get = (k) => (typeof params?.get === 'function' ? params.get(k) : params?.[k]);
  return {
    source: cleanTag(get('source')) || cleanTag(get('utm_source')),
    medium: cleanTag(get('utm_medium')),
    campaign: cleanTag(get('utm_campaign')),
  };
};

// The browser's first language, as a tag ("fr-CA", "pa", "zh-Hant-TW" →
// "zh-TW"): language and region only. "?" when it says none.
export const langOf = (accept) => {
  const first = String(accept || '').split(',')[0].split(';')[0].trim();
  const m = /^([a-z]{2,3})(?:-[a-z]{4})?(?:-([a-z]{2}|\d{3}))?\b/i.exec(first);
  if (!m) return '?';
  return m[2] ? `${m[1].toLowerCase()}-${m[2].toUpperCase()}` : m[1].toLowerCase();
};

// The visitor's country only where the host in front already says it
// (Cloudflare's CF-IPCountry): base.win looks nothing up. Two letters or none.
export const countryOf = (header) => {
  const c = String(header('cf-ipcountry') || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(c) && c !== 'XX' && c !== 'T1' ? c : null;
};

// A page's key as stored: its path under the site's root, no query, no
// fragment, at most 200 characters. null for a path that is not plain.
export const pageKey = (path) => {
  const p = String(path ?? '').split(/[?#]/, 1)[0] || '/';
  if (!p.startsWith('/') || p.startsWith('//')) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\s\\\u0000-\u001f\u007f]/.test(p)) return null;
  return p.slice(0, 200);
};

// Paths that are one person's (a booking's /t and /k, a referral link, a
// supporter's own choices): never counted, even if a route drew them.
export const PRIVATE_PATH = /^\/(?:t|k|r|h)\/|^\/(?:preferences|unsubscribe)$|^\/__preview\//;

// The external site's conversions: the kinds its script may report.
export const CONVERSIONS = ['signup', 'volunteer', 'donate', 'contact', 'petition', 'rsvp'];

// The ids the campaign's own analytics tags take (tags.js), checked before
// they are kept: anything else would be put into a page's script.
export const ID_FORMATS = {
  ga4: /^G-[A-Z0-9]{4,12}$/,
  gtm: /^GTM-[A-Z0-9]{4,10}$/,
  meta_pixel: /^\d{8,20}$/,
};

// An https origin, as an allowed address for the script (no path, no
// query); localhost over http for a developer's own machine.
export const cleanOrigin = (v) => {
  let u;
  try { u = new URL(String(v ?? '').trim()); } catch { return null; }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local))) return null;
  if (u.username || u.password) return null;
  return u.origin.toLowerCase();
};

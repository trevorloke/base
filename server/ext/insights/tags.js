// The campaign's own analytics tags on the pages base.win serves for it
// (index.js): Google Analytics 4, Google Tag Manager, the Meta Pixel. Each
// only by its id (switch.js tagsOf), only while Website numbers are on, and
// in the visitor's browser only after they accept the cookie choice
// (shared/site/tags.js): nothing of theirs loads before.
//
// A page that may load them names their hosts in its Content Security
// Policy, and only theirs: script, connect and img. A tag that loads
// another company's script (a Tag Manager container can) is blocked by it;
// SITE.md says so. Only on a campaign's own domain (insights/site.js
// pageExtras): never on the app's own address (/site/…), a draft's preview,
// a page that is one person's (/t, /k), a framed page, a plain page of the
// site's own, staging or the demo.
const GOOGLE_ANALYTICS = {
  script: ['https://www.googletagmanager.com'],
  connect: ['https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.googletagmanager.com'],
  img: ['https://*.google-analytics.com', 'https://www.googletagmanager.com'],
};
const META = {
  script: ['https://connect.facebook.net'],
  connect: ['https://www.facebook.com', 'https://connect.facebook.net'],
  img: ['https://www.facebook.com'],
};
export const tagHosts = (t) => {
  const out = { script: new Set(), connect: new Set(), img: new Set() };
  const put = (h) => { for (const k of Object.keys(out)) for (const x of h[k]) out[k].add(x); };
  if (t?.ga4 || t?.gtm) put(GOOGLE_ANALYTICS);
  if (t?.meta_pixel) put(META);
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v]]));
};

// A page's policy with the tags' hosts added to its script-src,
// connect-src and img-src (nothing else changes).
const DIRECTIVE = { script: 'script-src', connect: 'connect-src', img: 'img-src' };
export const withTagHosts = (csp, t) => {
  const hosts = tagHosts(t);
  return String(csp).split('; ').map((part) => {
    const k = Object.keys(DIRECTIVE).find((x) => part === DIRECTIVE[x] || part.startsWith(`${DIRECTIVE[x]} `));
    return k && hosts[k].length ? `${part} ${hosts[k].join(' ')}` : part;
  }).join('; ');
};

// What the page carries for shared/site/tags.js: the ids and, from the
// renderer, the banner's words in the page's language.
export const tagIds = (t) => ({ ga4: t.ga4 || '', gtm: t.gtm || '', meta_pixel: t.meta_pixel || '' });

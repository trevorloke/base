// The brand the campaign wears. Until a manager saves one (Settings → Brand,
// ext/brand), it is the look it starts from: base.win's own
// (shared/brand.js), or its own when its server has a preset
// (lib/preset.js) — each through the one rule that turns a brand colour
// into every shade on screen (shared/brand-look.js). Once saved, the saved
// brand is the look: BASE_BRAND only chooses what a campaign STARTS from.
//
//   BASE_BRAND   base, or a preset's name. Unset or unknown is base
//                    (lib/preset.js brandKey says the one exception).
//
// The app's page (index.html) leaves marked <html data-brand="…"> (the
// look it started from), with the brand's shades written into it as CSS
// variables (before the stylesheets, so it never paints in another look),
// its logo asked for early, its icons, the browser's bar colours and the
// name under the home-screen icon — and so does the install manifest. A
// saved brand, and a preset's, also rides in the page as window.__BRAND__
// (what script needs: the logos, the sidebar, what training is called, and
// under a preset its own words and where its maps open; web/src/brand.js).
// base.win's shades are the ones app.css already holds, so its page, with
// nothing saved, is the page as built. Signed out, it is the same page:
// sign-in wears the brand.
// (Under a client's path, lib/mount.js then adds the path to every address
// in an attribute; the block has no address in it, and the app puts the
// path in front of the ones in window.__BRAND__ itself.)
//
// Every value that reaches the page is checked here on the way out, whatever
// is stored: colours are six-digit hex, choices come from fixed lists,
// pictures are ids, words are escaped — a saved brand can never put markup,
// script or CSS into a page.
import { APP_NAME, BRANDS } from '@base-win/shared/brand';
import { deriveLook, lookCss, lookChrome, SIDEBARS, CORNERS, headingOf } from '@base-win/shared/brand-look';
import { FONT_BY_VALUE, BUILT_FILES, LATIN, LATIN_EXT } from '@base-win/shared/site/fonts';
import { brandKey, presetFor } from './preset.js';
import { getDb } from '../db/client.js';
import { demoOn, ownCampaign } from '../demo/own.js';
import { gaId, gaHtml, gaCsp } from './ga.js';

// Which brand this server wears: lib/preset.js (kept here for its importers).
export { brandKey };
// A look by its name: base.win's, or the named preset's own. Production
// code only ever asks for this server's (brandKey()).
const lookOf = (key) => (key === 'base' ? BRANDS.base : presetFor(key).brand || null);

// ── A saved brand, read back ──
const HEX = /^#[0-9a-f]{6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PICTURE_TYPES = ['png', 'jpg', 'webp'];
const ICONS = ['i192', 'i512', 'maskable', 'touch'];
const hexOf = (v) => { const s = String(v ?? '').trim().toLowerCase(); return HEX.test(s) ? s : null; };
const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);
const size = (n) => (Number.isInteger(n) && n > 0 && n <= 20000 ? n : null);
// Words people read (under the icon, in the menu): no control or
// direction-changing characters, one line, at most max long.
export const plainWords = (s, max) => (typeof s === 'string'
  ? s.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const picture = (p) => (p && typeof p === 'object' && UUID.test(String(p.id || '').toLowerCase()) && PICTURE_TYPES.includes(p.type)
  ? { id: String(p.id).toLowerCase(), type: p.type, w: size(p.w), h: size(p.h) } : null);
const iconIds = (icons) => (icons && typeof icons === 'object' && ICONS.every((k) => UUID.test(String(icons[k] || '').toLowerCase()))
  ? Object.fromEntries(ICONS.map((k) => [k, String(icons[k]).toLowerCase()])) : null);

// What the shades are worked out from, and with them the browser's bar
// colours, the brand as words (an email's links) and as an edge (a rule on
// white) — each readable on a light ground by the rule.
// sideDark: the sidebar and the phone's top bar are a dark ground in both
// schemes (a dark sidebar, or a brand colour that takes white text) — the
// logo for dark backgrounds goes there; a pale brand colour is a light one.
const derived = (b) => {
  const light = deriveLook(b, 'light');
  const sideDark = light.sidebar !== 'light' && light.side.ink === '#ffffff';
  return { ...b, ...lookChrome(b), sideDark, link: light.accentWords, edge: light.accentEdge, css: lookCss(b) };
};

// A look as the campaign wears it before anything is saved: its own
// pictures (the server's own files, at the same address on the app and the
// website), base.win under the home-screen icon, no email header.
const presets = new Map();
const presetBrand = (key = brandKey()) => {
  if (!presets.has(key)) {
    const p = lookOf(key) || BRANDS.base;
    presets.set(key, derived({
      ...p, saved: false, shortName: APP_NAME, title: APP_NAME, emailHeader: false,
      publicLogo: p.logo, publicLogoDark: p.logoDark, emailLogo: null, logoSize: null, mark: null, siteIcon: null,
    }));
  }
  return presets.get(key);
};

// A brand a manager saved (workspaces.settings.brand, ext/brand): complete in
// itself. Its pictures are the campaign's uploads: at /brand/<id> in the
// app (the service worker keeps them for no signal, sw.js) and at
// /media/<id> on the public pages, the website and in emails (the same
// bytes; /media answers on the campaign's own domain too).
// An added Google font as the brand's heading face (WA): its name, kind and
// the files the desk loads (brand.save writes it from site_fonts).
const KINDS = ['sans-serif', 'serif', 'display', 'handwriting', 'monospace'];
const headingFaceOf = (s) => {
  const hf = s?.headingFace;
  if (!/^g:[a-z0-9-]{1,80}$/.test(String(s?.heading || '')) || !hf || typeof hf !== 'object') return null;
  const family = String(hf.family || '').replace(/[^A-Za-z0-9 -]/g, '').slice(0, 100);
  const files = (Array.isArray(hf.files) ? hf.files : []).slice(0, 4)
    .filter((x) => /^[a-f0-9]{64}$/.test(String(x?.sha)) && /^\d{3,4}( \d{3,4})?$/.test(String(x?.weight)))
    .map((x) => ({ sha: x.sha, weight: String(x.weight), range: String(x.range || '').replace(/[^A-Fa-f0-9U+,\- ]/g, '') }));
  return family && files.length ? { family, kind: KINDS.includes(hf.kind) ? hf.kind : 'sans-serif', files } : null;
};

const savedBrand = (s, key) => {
  const start = lookOf(key) || BRANDS.base;
  const logo = picture(s.logo);
  const logoDark = picture(s.logoDark);
  const mark = picture(s.mark);
  const icons = iconIds(s.icons);
  const app = (p) => (p ? `/brand/${p.id}.${p.type}` : null);
  const pub = (p) => (p ? `/media/${p.id}.${p.type}` : null);
  const shortName = plainWords(s.shortName, 30) || APP_NAME;
  return derived({
    key: lookOf(key) ? key : 'base',
    saved: true,
    color: hexOf(s.color) || start.color,
    second: hexOf(s.second),
    sidebar: oneOf(s.sidebar, SIDEBARS, 'light'),
    corners: oneOf(s.corners, Object.keys(CORNERS), 'soft'),
    heading: headingFaceOf(s) ? s.heading : headingOf({ heading: s.heading }),
    headingFace: headingFaceOf(s),
    learn: plainWords(s.learn, 40) || start.learn,
    shortName,
    // The tab's name: the campaign's, with base.win after it.
    title: shortName === APP_NAME ? APP_NAME : `${shortName} — ${APP_NAME}`,
    emailHeader: s.emailHeader === true,
    logo: app(logo),
    logoDark: app(logoDark),
    logoSize: logo?.w && logo?.h ? { w: logo.w, h: logo.h } : null,
    mark: app(mark),
    publicLogo: pub(logo),
    publicLogoDark: pub(logoDark),
    // Mail apps draw PNG and JPG; many don't draw WebP.
    emailLogo: logo && logo.type !== 'webp' ? pub(logo) : null,
    // No mark: the icons of the look it started from, as its colour and
    // training's name fall back to that look (Imagine Surrey keeps its star).
    icon: icons ? { href: `/brand/${icons.i192}.png`, type: 'image/png' } : start.icon,
    touchIcon: icons ? `/brand/${icons.touch}.png` : start.touchIcon,
    icons: icons ? [
      { src: `/brand/${icons.i192}.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `/brand/${icons.i512}.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: `/brand/${icons.maskable}.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ] : start.icons,
    siteIcon: icons ? { icon: `/media/${icons.i192}.png`, touch: `/media/${icons.touch}.png` } : null,
    sitePlaceholder: start.sitePlaceholder,
    sampleLede: start.sampleLede,
  });
};

// A campaign's brand from its settings: the saved one, or the preset it
// starts from. Worked out once per brand (the shades take a few
// milliseconds), so public pages and emails can ask freely.
const resolved = new Map();
export const brandFor = (settings, key = brandKey()) => {
  const s = settings?.brand;
  if (!s || typeof s !== 'object' || s.v !== 1) return presetBrand(key);
  const id = `${key}|${JSON.stringify(s)}`;
  if (!resolved.has(id)) {
    if (resolved.size >= 50) resolved.clear();
    resolved.set(id, savedBrand(s, key));
  }
  return resolved.get(id);
};
// The preset alone, for code with no campaign's settings at hand (prefer
// brandFor(settings): it is the saved brand when there is one).
export const brand = () => presetBrand();
// What the campaign's training is called (the Learn area): "Training", a
// preset's own word for it, or what a manager set.
export const learnName = (settings) => brandFor(settings).learn;

// ── The campaign's brand, for pages nobody signed in to (the app's page,
// the manifest): the first workspace's, as the sign-in page takes its name.
// One campaign per deployment. Kept for a minute and dropped when a manager
// saves (ext/brand); a database slow to answer gets the brand last seen (or
// the preset) rather than an app that won't open.
const BRAND_TTL_MS = 60_000;
const SLOW_MS = 2_000;
let known = null; // { brand, at }: the copy kept for a minute
let lastSeen = null; // the brand last read, for a database slow to answer
let reading = null;
let generation = 0;
// After a save: the copy goes, and so does a read already under way (it may
// have taken the row before the save), so the next page reads afresh.
export const forgetBrand = () => { known = null; reading = null; generation += 1; };
const readBrand = async () => {
  const db = await getDb();
  const row = (await db.query('select settings from workspaces order by created_at, id limit 1')).rows[0];
  const settings = typeof row?.settings === 'string' ? JSON.parse(row.settings) : (row?.settings || {});
  return brandFor(settings);
};
// On the demo, where every visitor has a sample of their own, there is no
// "this server's campaign": the look is the caller's own sample's, read
// each time and never kept, and with no sign-in it is base.win's own.
const sampleBrand = async () => {
  const row = await ownCampaign(await getDb(), 'settings');
  return brandFor(typeof row?.settings === 'string' ? JSON.parse(row.settings) : (row?.settings || {}));
};
export const campaignBrand = async () => {
  if (demoOn()) return sampleBrand();
  if (known && Date.now() - known.at < BRAND_TTL_MS) return known.brand;
  const fallback = () => lastSeen || presetBrand();
  if (!reading) {
    const gen = generation;
    const read = readBrand().then((b) => {
      if (gen === generation) { known = { brand: b, at: Date.now() }; lastSeen = b; }
      return b;
    });
    reading = read;
    read.catch(() => {}).finally(() => { if (reading === read) reading = null; });
  }
  let timer;
  const slow = new Promise((resolve) => { timer = setTimeout(resolve, SLOW_MS); timer.unref?.(); });
  try {
    return await Promise.race([reading.catch(fallback), slow.then(fallback)]);
  } finally {
    clearTimeout(timer);
  }
};

// ── Into the page ──
const attr = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
// JSON that can sit in a <script>: nothing in it can close the element, start
// a comment, or look like an attribute to lib/mount.js.
const scriptJson = (v) => JSON.stringify(v).replace(/[<>&'\u2028\u2029]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
const BASE_CSS = presetBrand('base').css;

// What script needs of a brand (web/src/brand.js): no address in it but the
// campaign's own pictures, which the app puts its path in front of. Under a
// preset it also carries what is the preset's own, so that none of it lives
// in the built app every campaign shares: its website placeholder, the
// sample's line, the word for its look, the map flag's colour, training's
// old addresses, its example words, its features and where its maps open.
const FEATURES = ['membership', 'sample'];
const has = (v) => (Array.isArray(v) ? v.length > 0 : Boolean(v));
const presetForScript = (b) => {
  const p = presetFor(b.key);
  if (!p.brand) return {};
  return {
    sitePlaceholder: b.sitePlaceholder ?? null, sampleLede: p.sample?.lede ?? null, startWord: p.brand.startWord ?? null, flag: p.brand.mapFlag ?? null,
    learnAliases: p.training.oldPaths, examples: p.examples, features: FEATURES.filter((f) => has(p[f])), map: p.map,
  };
};
const forScript = (b) => ({
  key: b.key, saved: b.saved === true, color: b.color, second: b.second, sidebar: b.sidebar, sideDark: b.sideDark, corners: b.corners, heading: b.heading, ...(b.headingFace ? { headingFace: b.headingFace } : {}),
  learn: b.learn, shortName: b.shortName, logo: b.logo, logoDark: b.logoDark, logoSize: b.logoSize, mark: b.mark,
  ...presetForScript(b),
});

// What goes into the page's head for a brand: its shades (none when they are
// app.css's own), its data (a saved brand's, and a preset's: base.win's own
// look with nothing saved has none), and its logo asked for early — which
// is also how the service worker learns which pictures to keep for no
// signal (sw.js). So is a heading face from outside the app's /fonts/: the
// website's Montserrat (web/public/fonts/fonts.css declares it), and any
// other face base.win ships or the campaign added (WA), declared here.
const MONTSERRAT = '/site-assets/fonts/montserrat-latin.woff2';
const DESK_FACES = new Set(['inter', 'barlow-condensed', 'montserrat', 'system', 'serif']);
const cssName = (s) => String(s).replace(/[^A-Za-z0-9 -]/g, '');
const face = (family, weight, file, range) => `@font-face{font-family:'${cssName(family)}';font-style:normal;font-weight:${weight};font-display:swap;src:url(${file}) format('woff2');unicode-range:${range}}`;
const headingFaceHead = (b) => {
  const f = FONT_BY_VALUE[b.heading];
  if (f && !DESK_FACES.has(b.heading)) {
    const files = BUILT_FILES.filter((x) => x.value === b.heading && x.style === 'normal');
    return `<style data-brand>${files.map((x) => face(x.family, x.weight, `/site-assets/${x.file}`, x.subset === 'latin' ? LATIN : LATIN_EXT)).join('')}</style>`
      + `<link rel="preload" as="font" type="font/woff2" href="/site-assets/${f.files.heading}" crossorigin data-brand />`;
  }
  const hf = b.headingFace;
  if (!f && hf?.files?.length) {
    return `<style data-brand>${hf.files.map((x) => face(hf.family, x.weight, `/api/site/fonts/file/${x.sha}.woff2`, x.range)).join('')}</style>`
      + `<link rel="preload" as="font" type="font/woff2" href="/api/site/fonts/file/${hf.files[0].sha}.woff2" crossorigin data-brand />`;
  }
  return '';
};
const brandHead = (b) => {
  const out = [];
  if (b.css !== BASE_CSS) out.push(`<style id="brand">${b.css}</style>`);
  if (b.saved || presetFor(b.key).brand) out.push(`<script id="brand-data">window.__BRAND__=${scriptJson(forScript(b))}</script>`);
  // On a dark sidebar both logos are on screen whatever the scheme.
  if (b.logo) out.push(`<link rel="preload" as="image" href="${attr(b.logo)}" data-brand${b.logoDark && !b.sideDark ? ' media="(prefers-color-scheme: light)"' : ''} />`);
  if (b.logoDark) out.push(`<link rel="preload" as="image" href="${attr(b.logoDark)}" data-brand${b.sideDark ? '' : ' media="(prefers-color-scheme: dark)"'} />`);
  if (b.heading === 'montserrat') out.push(`<link rel="preload" as="font" type="font/woff2" href="${MONTSERRAT}" crossorigin data-brand />`);
  else out.push(headingFaceHead(b));
  return out.join('');
};

const asBrand = (b) => (b?.css ? b : derived({ ...presetBrand(b?.key || 'base'), ...b }));

// index.html as built → the campaign's: the mark on <html>, the shades, the
// tab's icon and title, the home-screen icon and name, the browser's bar
// colours. b: the campaign's brand (campaignBrand, brandFor) or a preset.
// Each piece goes in by a function, never as a replacement string, which
// would read a name's "$'" or "$`" as "copy the page here".
export const brandHtml = (html, brand = presetBrand()) => {
  const b = asBrand(brand);
  const put = (s, re, piece) => s.replace(re, () => piece);
  let out = html.replace(/<html\b([^>]*)>/i, (m, rest) => `<html${rest.replace(/\sdata-brand="[^"]*"/i, '')} data-brand="${attr(b.key)}">`);
  // Branded once, never twice.
  out = out.replace(/<style id="brand">[^<]*<\/style>/gi, '').replace(/<script id="brand-data">[^<]*<\/script>/gi, '')
    .replace(/<link rel="preload" as="(?:image|font)"[^>]*\sdata-brand[^>]*>/gi, '');
  out = put(out, /<title>[^<]*<\/title>/i, `<title>${attr(b.title || APP_NAME)}</title>`);
  out = put(out, /<meta\s+name="apple-mobile-web-app-title"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="apple-mobile-web-app-title" content="${attr(b.shortName || APP_NAME)}" />`);
  out = put(out, /<link\s+rel="icon"[^>]*>/i, `<link rel="icon" href="${attr(b.icon.href)}" type="${attr(b.icon.type)}" />`);
  out = put(out, /<link\s+rel="apple-touch-icon"[^>]*>/i, `<link rel="apple-touch-icon" href="${attr(b.touchIcon)}" />`);
  out = put(out, /<meta\s+name="theme-color"\s+content="[^"]*"\s+media="\(prefers-color-scheme:\s*light\)"\s*\/?>/i,
    `<meta name="theme-color" content="${attr(b.theme)}" media="(prefers-color-scheme: light)" />`);
  out = put(out, /<meta\s+name="theme-color"\s+content="[^"]*"\s+media="\(prefers-color-scheme:\s*dark\)"\s*\/?>/i,
    `<meta name="theme-color" content="${attr(b.themeDark)}" media="(prefers-color-scheme: dark)" />`);
  // A light top bar wants dark status-bar text on an installed iPhone app.
  out = put(out, /<meta\s+name="apple-mobile-web-app-status-bar-style"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="apple-mobile-web-app-status-bar-style" content="${b.sideDark ? 'black' : 'default'}" />`);
  const head = brandHead(b);
  if (!head) return out;
  // Before the first stylesheet; a page with none, before </head>.
  return /<link\s+rel="stylesheet"/i.test(out) ? out.replace(/<link\s+rel="stylesheet"/i, (m) => `${head}${m}`) : out.replace(/<\/head>/i, (m) => `${head}${m}`);
};

// The install manifest: the bar colours, the icons, and what the installed
// app is called (the name under the icon: base.win unless a manager chose
// the campaign's). Its id, start and scope never change, so an installed
// app stays the same app.
export const brandManifest = (m, brand = presetBrand()) => {
  const b = asBrand(brand);
  return { ...m, name: b.title || APP_NAME, short_name: b.shortName || APP_NAME, theme_color: b.theme, background_color: b.background, icons: b.icons };
};

// Middleware in front of the static files (server/index.js): the app's page
// and the manifest leave in the campaign's brand. Everything else passes as
// it came.
export const brandPages = async (c, next) => {
  await next();
  const res = c.res;
  if (!res?.body || c.req.method !== 'GET') return;
  const type = (res.headers.get('content-type') || '').toLowerCase();
  const isHtml = type.includes('text/html');
  const isManifest = type.includes('manifest+json');
  if (!isHtml && !isManifest) return;
  const text = await res.text();
  let out = text;
  // base.win's own CRM only (APP_GA_ID, lib/ga.js): the Google tag. Unset,
  // as on every client's server, the page is exactly as before.
  const ga = isHtml && text.includes('id="root"') && !demoOn() ? gaId() : null;
  if (isHtml) out = text.includes('id="root"') ? gaHtml(brandHtml(text, await campaignBrand()), ga) : text;
  else { try { out = JSON.stringify(brandManifest(JSON.parse(text), await campaignBrand())); } catch { out = text; } }
  const headers = new Headers(res.headers);
  if (ga && headers.has('Content-Security-Policy')) headers.set('Content-Security-Policy', gaCsp(headers.get('Content-Security-Policy')));
  headers.delete('content-length');
  headers.delete('etag');
  // Hono copies the old answer's headers onto a new one (its length too,
  // which would cut the page short): let go of the old one first.
  c.res = undefined;
  c.res = new Response(out, { status: res.status, statusText: res.statusText, headers });
};

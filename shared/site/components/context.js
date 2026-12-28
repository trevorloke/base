// What every component is handed: the site's settings and the loaders' data
// in one known shape (missing pieces filled, odd ones dropped), where the
// site lives, and the helpers that turn a typed link into a safe one. See
// SITE.md "Rendering" for the shapes accepted.
import { checkTheme } from '../theme.js';
import { MODULE_BY_KIND } from '../catalogue.js';
import { consentName, consentWords } from '../wording.js';
import { authorizedLine } from '../authorized.js';
import { digestWords } from '../legal-words.js';
import { renderMarkdown, blocksOf, drawBlocks } from '../../markdown.js';
import { LANG_BY_CODE, dateLocale, isOther } from '../languages.js';
import { fillWords, layWords, wordsFor, ownWordsFor } from '../ui-words.js';
import { blockText, normSeg } from '../segments.js';
import { arr, obj, str, cleanRef, cleanSource, DEFAULT_TIME_ZONE } from './util.js';
import { absolute, imageFor, linkFor, locFrom, safeUrl } from './links.js';

const links = (list) => arr(list)
  .map((l) => ({ label: str(l?.label).trim(), href: str(l?.href).trim(), bar: l?.bar === true }))
  .filter((l) => l.label && safeUrl(l.href));

const ICON = /^\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/;
const siteIcon = (icon) => {
  const i = obj(icon);
  return ICON.test(str(i.icon)) ? { icon: i.icon, touch: ICON.test(str(i.touch)) ? i.touch : i.icon } : null;
};

export function normalizeSite(site) {
  const s = obj(site);
  const { theme } = checkTheme(s.theme);
  const org0 = obj(s.org);
  const seo0 = obj(s.seo);
  const name = str(org0.name).trim() || str(seo0.title).trim();
  const nav0 = s.nav;
  const ctaRaw = Array.isArray(nav0) ? undefined : obj(nav0).cta;
  const cta = ctaRaw === undefined
    ? { label: 'Donate', href: '/donate' }
    : ctaRaw && str(ctaRaw.label).trim() && safeUrl(ctaRaw.href) ? { label: str(ctaRaw.label).trim(), href: str(ctaRaw.href).trim() } : null;
  const ann = obj(s.announcement);
  const annLink = obj(ann.link);
  const seoImage = obj(seo0.image || seo0.shareImage || seo0.share_image);
  const social = Array.isArray(s.social) ? s.social : arr(obj(s.social).accounts);
  const footer = obj(s.footer);
  // The words beside the consent boxes and the newsletter's button: the
  // server's (site.consent — what it keeps with each yes), else the same
  // words made the same way (shared/site/wording.js).
  const given = obj(s.consent);
  const made = consentWords(consentName(org0, seo0));
  const consent = Object.fromEntries(Object.keys(made).map((k) => [k, str(given[k]).trim() || made[k]]));
  // Another website of the campaign (server/ext/site store.js siteOf): its
  // own name for the header and the title, and the main site it links back
  // to — the organization (org) stays the main site's.
  const own = obj(s.site);
  const par = obj(s.parent);
  const parentUrl = str(par.url).trim();
  const authOrg = {
    agentName: str(org0.agentName || org0.agent_name),
    agentContact: str(org0.agentContact || org0.agent_contact),
    authorizationLine: str(org0.authorizationLine || org0.authorization || org0.authorized_by),
    authorizedFrom: str(org0.authorizedFrom || org0.authorized_from),
  };
  return {
    theme,
    // The campaign's added Google fonts the theme may use (WA).
    fonts: arr(s.fonts).filter((f) => f && typeof f.slug === 'string' && Array.isArray(f.faces)),
    consent,
    site: str(own.name).trim() ? { name: str(own.name).trim(), key: str(own.key).trim() } : null,
    parent: /^https?:\/\/[^\s"'<>\\]+$/i.test(parentUrl) ? { name: str(par.name).trim() || name, url: parentUrl } : null,
    // The site's icon: the campaign's mark as its app icons (server/lib/brand.js
    // siteIcon) — only the campaign's own uploaded PNGs.
    icon: siteIcon(s.icon),
    org: {
      name,
      shortName: str(org0.short_name || org0.shortName).trim() || name,
      email: str(org0.email).trim(),
      phone: str(org0.phone).trim(),
      address: str(org0.address).trim(),
      // "Authorized by …" (shared/site/authorized.js): what it is made of,
      // and its English as every page draws it (the financial agent, else
      // the line as typed). rc.authorizedLine asks the rule per channel.
      authOrg,
      authorization: authorizedLine(authOrg, { channel: 'site' }).en,
      privacy: str(org0.privacy_url || org0.privacyUrl || org0.privacy).trim(),
      platformUrl: str(org0.platform_url || org0.platformUrl).trim(),
      platformLabel: str(org0.platform_label || org0.platformLabel).trim(),
      timeZone: str(org0.time_zone || org0.timeZone).trim(),
    },
    nav: {
      items: links(Array.isArray(nav0) ? nav0 : obj(nav0).items || obj(nav0).links),
      bar: links(Array.isArray(nav0) ? [] : obj(nav0).bar),
      cta,
    },
    footer: {
      acknowledgement: str(footer.acknowledgement || footer.land).trim(),
      links: links(footer.links),
      text: str(footer.text || footer.note).trim(),
      logo: { url: str(obj(footer.logo).url).trim(), alt: str(obj(footer.logo).alt).trim() },
    },
    announcement: {
      on: ann.enabled !== false && Boolean(str(ann.text).trim()),
      text: str(ann.text).trim(),
      link: { label: str(annLink.label || ann.linkLabel || ann.link_label).trim(), href: str(annLink.href || ann.linkHref || ann.link_href).trim() },
    },
    seo: {
      title: str(seo0.title).trim() || name,
      description: str(seo0.description).trim(),
      image: { url: str(seoImage.url).trim(), alt: str(seoImage.alt).trim() },
      noindex: seo0.noindex === true,
    },
    social: social
      .map((a) => ({ name: str(a?.name).trim(), handle: str(a?.handle).trim(), url: str(a?.url).trim(), cta: str(a?.cta).trim(), short: str(a?.short).trim() }))
      .filter((a) => a.name && safeUrl(a.url) && /^https?:/i.test(a.url)),
  };
}

const num = (v, d = 0) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);

export function normalizeData(data) {
  const d = obj(data);
  const pay = obj(d.payments);
  const counts = obj(d.counts);
  return {
    posts: arr(d.posts).filter((p) => p && str(p.slug) && str(p.title)),
    events: arr(d.events).filter((e) => e && e.id != null && str(e.title)),
    shifts: arr(d.shifts || d.events).filter((e) => e && e.id != null && str(e.title)),
    counts: { members: counts.members == null ? null : num(counts.members, null), signatures: obj(counts.signatures) },
    campaigns: obj(d.campaigns),
    // membership: this campaign's website has one (the Join section draws
    // only then); membership_suggested: its usual amounts, in cents.
    membership: d.membership === true,
    payments: {
      ready: pay.ready === true, limit_cents: Math.max(0, Math.round(num(pay.limit_cents))), monthly_max_cents: Math.max(0, Math.round(num(pay.monthly_max_cents))), membership_min_cents: Math.max(0, Math.round(num(pay.membership_min_cents))),
      membership_suggested: arr(pay.membership_suggested).map((n) => Math.round(num(n))).filter((n) => n > 0),
      // The public demo: online giving is never connected there, and the form says so.
      ...(pay.demo === true ? { demo: true } : {}),
    },
    roles: arr(d.roles).map(str).map((r) => r.trim()).filter(Boolean),
    // The voter guide as the server shaped it (ext/voteguide publicGuide).
    guide: d.guide && typeof d.guide === 'object' ? d.guide : null,
  };
}

// ctx.sent: 'newsletter' (?sent=<kind>) or { kind, module_id }.
// ctx.error: 'email' (?error=<field>) or { field, kind, module_id, message }.
const pickSent = (v) => (typeof v === 'string' ? { kind: v, module: '', shift: '' } : v && typeof v === 'object' ? { kind: str(v.kind), module: str(v.module_id || v.module), shift: str(v.shift) } : null);
const pickError = (v) => (typeof v === 'string' ? { field: v, kind: '', module: '', message: '' } : v && typeof v === 'object' ? { field: str(v.field), kind: str(v.kind), module: str(v.module_id || v.module), message: str(v.message || v.error) } : null);

// What a field's error says when the page comes back from a plain form post.
export const ERROR_WORDS = {
  first_name: 'Enter your first name',
  last_name: 'Enter your last name',
  email: 'Enter your email address (or a phone number)',
  phone: 'Enter a phone number with its area code',
  postal_code: 'Enter a postal code like A1A 1A1',
  address: 'Enter your street address',
  city: 'Enter your city',
  birth_date: 'Enter your date of birth',
  citizenship: 'Choose one',
  declaration: 'Tick the box to confirm',
  amount_cents: 'Choose an amount',
  term: 'Choose how long',
  message: 'Write your message',
  comment: 'Keep it under 1,000 characters',
  campaign: 'This one isn’t taking names right now',
  shift_id: 'That opening isn’t available any more',
  consent_email: 'Tick the box to get email from us',
  roles: 'Pick at least one',
  busy: 'Too many tries from here — wait a minute and try again.',
  payments: 'Online payments aren’t working right now — please try again in a few minutes, or get in touch to give another way.',
};
// Errors about a whole form rather than one of its boxes, and the kinds of
// form each is about (null: every form — too many tries from one address
// stops them all). With no module named, they show on every such form.
const FORM_ERRORS = { busy: null, payments: ['join', 'donate'], campaign: ['petition', 'pledge'], shift_id: ['rsvp'] };

export function renderContext({ kind = 'page', site, page, post, campaign, data, ctx } = {}) {
  const c = obj(ctx);
  const loc = locFrom(c);
  const s = normalizeSite(site);
  const d = normalizeData(data);
  const tz = str(c.timeZone).trim() || s.org.timeZone || DEFAULT_TIME_ZONE;
  const sent = pickSent(c.sent);
  const error = pickError(c.error);
  const mods = kind === 'page' ? arr(obj(page).modules) : [];
  // Is this module (an error's, from the address) on this page? A
  // petition's own page has one form, 'campaign'.
  const onPage = (id) => (kind === 'campaign' ? id === 'campaign' : mods.some((m) => m && m.id === id));
  // The page's language (TR): ctx.lang, with ctx.tr.look(english, { check })
  // the server's words for it, ctx.legal the approved legal words and
  // ctx.names the approved renderings of kept names. English: none of it.
  // The website's fixed words: the product's, with the campaign's own laid
  // over them when the server sent any (ctx.words — its membership's rules,
  // say; server/ext/site/from-preset.js). Most campaigns have none.
  const own = Object.fromEntries(Object.entries(obj(c.words)).filter(([, v]) => typeof v === 'string'));
  const words = layWords(own, obj(c.wordsBefore));
  const lang = isOther(c.lang) && c.tr && typeof c.tr.look === 'function' ? c.lang : 'en';
  const tr = lang === 'en' ? null : c.tr;
  const enShown = new Set();
  const legal = obj(c.legal);
  const renderings = Object.entries(obj(c.names)).filter(([n, r]) => str(n).trim() && str(r).trim());
  const reEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const nameRe = renderings.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${renderings.map(([n]) => reEsc(n)).sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}\\p{N}（(])`, 'gu') : null;
  const rendered = Object.fromEntries(renderings);
  // A kept name with an approved rendering reads "Linda Chen（陳美玲）" in
  // Chinese, "Linda Chen (ਲਿੰਡਾ ਚੇਨ)" in Punjabi: the English form first.
  const withNames = (text) => (lang === 'en' || !nameRe ? text : String(text).replace(nameRe, (m) => (lang.startsWith('zh') ? `${m}（${rendered[m]}）` : `${m} (${rendered[m]})`)));
  // Every string of this page shown translated only once checked (a page's
  // or a website's "check first"); the privacy policy drawn in English.
  const checkAll = Boolean(c.checkFirst);
  let english = Boolean(c.englishPage);
  const look = (text, { check = false } = {}) => {
    const t = str(text);
    if (!tr || english || !t.trim()) return { text: t, lang: 'en' };
    const r = tr.look(t, { check: check || checkAll });
    if (r.lang === 'en') { enShown.add(t.trim()); return { text: t, lang: 'en', v: r.v }; }
    return { text: withNames(r.text), lang, v: r.v };
  };
  const rc = {
    kind,
    lang,
    locale: lang === 'en' ? 'en-CA' : dateLocale(lang),
    enShown,
    get englishPage() { return english; },
    setEnglishPage: (v) => { english = Boolean(v); },
    // { text, lang }: the translation, or the English (lang 'en').
    t: look,
    // Its words only.
    tt: (text, o) => look(text, o).text,
    // A fixed word (shared/site/ui-words.js), its slots filled.
    w: (key, slots) => {
      const en = words[key] ?? key;
      if (!tr) return fillWords(en, slots);
      const r = tr.look(en);
      if (r.lang === 'en') { const out = fillWords(en, slots); enShown.add(out.trim()); return out; }
      return fillWords(r.text, slots);
    },
    // A legal line (decision 28): only approved words, else the English.
    legal: (key, slots = {}) => digestWords({ current: arr(legal.current), words: obj(legal.words) }, lang, key, { ...obj(legal.slots), ...slots }),
    // "Authorized by …" for a channel of the page (shared/site/authorized.js):
    // the English, and the approved words in the page's language.
    authorizedLine: (o) => authorizedLine(s.org.authOrg, { lang, legal: { [lang]: { current: arr(legal.current), words: obj(legal.words) } }, slots: obj(legal.slots), ...o }),
    names: withNames,
    // An island's own words in its props: translated on a language page.
    // On an English page only the campaign's own English words the island
    // may ask for — none for most campaigns, whose pages are as they were.
    islandWords: (name) => {
      if (lang !== 'en') return { w: wordsFor(name, (k) => rc.w(k), words) };
      const mine = ownWordsFor(name, own);
      return Object.keys(mine).length ? { own: mine } : {};
    },
    langs: { offered: arr(c.offered).filter(isOther), roots: obj(c.langRoots) },
    loc,
    site: s,
    data: d,
    timeZone: tz,
    preview: Boolean(c.preview),
    // The builder's own frame of a draft (?edit=1): the only place that shows
    // what a section still lacks as a stand-in (a modern hero's "Your picture").
    edit: Boolean(c.preview && c.edit),
    // The voter guide alone for another website's frame, and its filters
    // from the address (?area=, ?day=, ?q=) as the server checked them.
    embed: Boolean(c.embed),
    vgFilter: obj(c.vgFilter),
    // The forms' tracking, only as the server takes it (util.js).
    referral: cleanRef(c.referral),
    source: cleanSource(c.source),
    pageId: kind === 'page' ? str(obj(page).id) : '',
    modules: mods,
    link: (u) => linkFor(loc, u),
    img: (u) => imageFor(loc, u),
    abs: (p) => absolute(loc, p),
    action: (formKind) => `${loc.root}api/forms/${formKind}`,
    hidden: (moduleId, extra = {}) => ({
      page_id: kind === 'page' ? str(obj(page).id) : '', module_id: moduleId, ref: cleanRef(c.referral), source: cleanSource(c.source), ...extra,
      // A translated page's form names the legal words it drew (decision 37).
      ...(lang !== 'en' && legal.id ? { legal_v: `${legal.id}.${str(legal.hash)}` } : {}),
    }),
    sentFor: (formKind, moduleId) => Boolean(sent && sent.kind === formKind && (!sent.module || sent.module === moduleId)),
    // The opening a plain sign-up was for ('' when not named).
    sentItem: () => (sent && sent.kind === 'rsvp' ? sent.shift : ''),
    // After a plain post: the error on the form that was sent (its module,
    // when it is on this page), else on every form it is about — a box of
    // that name, or the kinds FORM_ERRORS names.
    errorFor: (formKind, moduleId, fieldNames) => {
      if (!error || !error.field) return null;
      const mod = error.module && onPage(error.module) ? error.module : '';
      if (mod && mod !== moduleId) return null;
      if (error.kind && error.kind !== formKind) return null;
      if (!mod && !error.kind) {
        if (Object.hasOwn(FORM_ERRORS, error.field)) {
          if (FORM_ERRORS[error.field] && !FORM_ERRORS[error.field].includes(formKind)) return null;
        } else if (!fieldNames.includes(error.field)) return null;
      }
      const message = error.message || (ERROR_WORDS[error.field] ? rc.w(`err.${error.field}`) : rc.w('err.check'));
      return fieldNames.includes(error.field) ? { field: error.field, message } : { field: '', message };
    },
    // Markdown, sanitized (shared/markdown.js), with its site links put
    // under the site's root like every other link.
    // check: shown translated only once a person checked it (check-first).
    markdown: (text, { check = false } = {}) => (tr && !english ? translatedMarkdown(text, check) : renderMarkdown(text)).replace(/<a href="(\/(?!\/)[^"]*)"/g, (m, url) => {
      const to = linkFor(loc, url.replace(/&amp;/g, '&'));
      return to ? `<a href="${to.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"` : m;
    }),
    // The first module of a kind on this page, for "#m-…" links (an open
    // board seat → the membership form).
    anchorFor: (moduleKind) => {
      const m = mods.find((x) => x && !x.hidden && x.kind === moduleKind);
      return m ? `#m-${m.id}` : null;
    },
  };
  // Markdown block by block: each block its translation, or its English
  // with lang="en" on it.
  function translatedMarkdown(text, check = false) {
    const blocks = blocksOf(text).map((b) => {
      if (b.t === 'list') return { ...b, items: b.items.map((i) => { const r = look(normSeg(i.text), { check }); return r.lang === 'en' ? { text: i.text, lang: 'en' } : { text: r.text }; }) };
      if (b.t === 'hr') return b;
      const r = look(normSeg(blockText(b)), { check });
      if (r.lang === 'en') return { ...b, lang: 'en' };
      return b.t === 'h' ? { ...b, text: r.text } : { ...b, lines: r.text.split('\n') };
    });
    return drawBlocks(blocks);
  }
  rc.post = post || null;
  rc.campaign = campaign || null;
  if (tr) translateSite(rc, s, d);
  return rc;
}

// A translated page's settings and live data: labels, the announcement,
// posts' and petitions' titles, events' titles — the same segments the
// server translates (server/ext/site/translate.js liveStrings).
function translateSite(rc, s, d) {
  const tt = (x) => rc.tt(x);
  const label = (l) => ({ ...l, label: tt(l.label) });
  s.nav.items = s.nav.items.map(label);
  s.nav.bar = s.nav.bar.map(label);
  if (s.nav.cta) s.nav.cta = label(s.nav.cta);
  s.footer.links = s.footer.links.map(label);
  s.footer.logo = { ...s.footer.logo, alt: tt(s.footer.logo.alt) };
  s.theme = { ...s.theme, logo: { ...s.theme.logo, alt: tt(s.theme.logo?.alt) } };
  s.announcement = { ...s.announcement, text: tt(s.announcement.text), link: label(s.announcement.link) };
  s.seo = { ...s.seo, title: tt(s.seo.title), description: tt(s.seo.description), image: { ...s.seo.image, alt: tt(s.seo.image.alt) } };
  s.org = { ...s.org, platformLabel: tt(s.org.platformLabel) };
  s.social = s.social.map((a) => ({ ...a, cta: tt(a.cta) }));
  // The consent lines are the approved words only.
  s.consent = Object.fromEntries(['email', 'sms', 'newsletter'].map((k) => [k, rc.legal(k).text]));
  s.consentLang = Object.fromEntries(['email', 'sms', 'newsletter'].map((k) => [k, rc.legal(k).lang]));
  d.posts = d.posts.map((p) => ({ ...p, title: tt(p.title), excerpt: tt(p.excerpt), image: { ...obj(p.image), alt: tt(obj(p.image).alt) } }));
  d.events = d.events.map((e) => ({ ...e, title: tt(e.title) }));
  d.shifts = d.shifts.map((e) => ({ ...e, title: tt(e.title) }));
  d.campaigns = Object.fromEntries(Object.entries(d.campaigns).map(([id, c]) => [id, campaignIn(rc, c)]));
  if (rc.post) rc.post = { ...rc.post, title: tt(rc.post.title), excerpt: tt(rc.post.excerpt), image: { ...obj(rc.post.image), alt: tt(obj(rc.post.image).alt) } };
  if (rc.campaign) rc.campaign = campaignIn(rc, rc.campaign);
}
// A petition or pledge in the page's language: its statement only once a
// person checked it (statement_v names the words drawn).
export function campaignIn(rc, c) {
  const x = obj(c);
  if (!x.title && !x.statement) return x;
  const st = str(x.statement).trim() ? rc.t(x.statement, { check: true }) : null;
  return {
    ...x,
    title: rc.tt(x.title),
    excerpt: rc.tt(x.excerpt),
    statement: st ? st.text : str(x.statement),
    statementLang: st ? st.lang : undefined,
    statementV: st ? st.v : undefined,
  };
}

// The builder's live preview (WA decision 20) draws a changed section in the
// browser from the inputs the server drew the page with (`wa-rc`). Almost
// everything a section can show is already in those inputs — loadData reads
// the same lists for every page — except a petition or pledge made after
// the preview opened: then the preview must be drawn again by the server,
// once the draft is saved. True when any section points at a campaign the
// data doesn't hold. A later field backed by a loader adds its rule here.
export function needsReload(modules, data) {
  const raw = obj(data).campaigns;
  const have = Array.isArray(raw) ? raw : obj(raw);
  const held = (id) => (Array.isArray(have) ? have.some((c) => obj(c).id === id) : Object.prototype.hasOwnProperty.call(have, id));
  return arr(modules).some((m) => (MODULE_BY_KIND[obj(m).kind]?.fields || [])
    .some((f) => f.type === 'campaign' && str(obj(obj(m).props)[f.key]).trim() && !held(str(obj(m).props[f.key]).trim())));
}

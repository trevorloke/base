// Google Analytics in the app — on base.win's own CRM only. The server puts
// Google's tag in the page only where APP_GA_ID is set (server/lib/ga.js);
// everywhere else, every client's campaign included, window.__bwGa is never
// there and each function here does nothing at all.
//
// What Google is told, and what never:
//   - one page view a screen, at an address with no ?query or #hash and
//     every id and token as :id (the page's own cleaner, __bwGa.path); its
//     title is that address, never the page's own;
//   - sign_up, login and a short list of what people do in the CRM, by
//     name only (gaEvent: no free text, nothing about anyone);
//   - only after a yes to Google's cookies: the signed-in person as their
//     permanent account id (user_id), never an email or a name;
//     their email for Google to scramble before it leaves (user_data); and
//     the browser's Google id saved here (POST /api/ga/client) so the
//     server's own events join up. None of it while base.win support is in
//     from the control centre. A no takes all three back.
// The yes or no is this site's own: kept in this browser for hq.base.win
// alone (localStorage, which no other base.win site can write), asked here
// with none (components/CookieChoice.jsx). An answer on base.win's front
// page or a cookie from another *.base.win site never answers for it.
import { at } from './base.js';

const ga = () => (typeof window !== 'undefined' && window.__bwGa && typeof window.gtag === 'function' ? window.__bwGa : null);
export const gaOn = () => Boolean(ga());

export const CHOICE_KEY = 'bw-cookies';
const yesNo = (v) => (v === 'yes' || v === 'no' ? v : null);
const stored = () => { try { return yesNo(window.localStorage.getItem(CHOICE_KEY)); } catch { return undefined; } };
// The answer kept here; in a browser that keeps nothing, the one given on
// this page (the page's own script read it first: __bwGa.said).
export const cookieChoice = () => {
  if (typeof window === 'undefined') return null;
  const s = stored();
  return s === undefined ? yesNo(window.__bwGa?.said) : s;
};
const all = (v) => ({ ad_storage: v, ad_user_data: v, ad_personalization: v, analytics_storage: v });

// The _ga cookie's value → its client id ("GA1.1.123.456" → "123.456").
export const clientIdOf = (v) => /^GA\d+\.\d+\.(\d{1,20}\.\d{1,20})$/.exec(String(v ?? '').trim())?.[1] || null;
const gaCookie = () => {
  const m = /(?:^|;\s*)_ga=([^;]*)/.exec(typeof document === 'undefined' ? '' : document.cookie || '');
  return m ? clientIdOf(decodeURIComponent(m[1])) : null;
};

// ── Who is signed in ──
let who = null; // { id, email } while signed in here
let idSet = null; // the user_id Google has now (only after a yes)
let dataSet = false; // whether Google has their email to scramble (only after a yes)
let sentFor = null; // whose client id was saved on this page
let forgotFor = null; // whose kept client id was let go on this page, after a no
const askServer = (method, body) => fetch(at('/api/ga/client'), {
  method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
}).catch(() => null);

// After a yes: the account id, the email for Google to scramble, and the
// client id saved (Google's script sets _ga a moment after the yes: asked
// again for a while).
const afterYes = (tries = 12) => {
  if (!ga() || !who || cookieChoice() !== 'yes') return;
  if (idSet !== who.id) { window.gtag('set', { user_id: who.id }); idSet = who.id; }
  window.gtag('set', 'user_data', { email: who.email });
  dataSet = true;
  if (sentFor === who.id) return;
  const id = gaCookie();
  if (id) { sentFor = who.id; askServer('POST', { client_id: id }); return; }
  if (tries > 0) setTimeout(() => afterYes(tries - 1), 1000);
};

// /api/auth/me answered with a person (main.jsx).
export const gaSignedIn = (me) => {
  if (!ga()) return;
  if (!me?.user?.id || me.operator) { gaSignedOut(); return; }
  const id = String(me.user.id);
  if (who?.id !== id) sentFor = null;
  who = { id, email: String(me.user.email || '') };
  if (cookieChoice() === 'yes') afterYes();
  else {
    takeBack();
    // A no: any client id kept from an earlier yes goes (once a page).
    if (cookieChoice() === 'no' && forgotFor !== id) { forgotFor = id; askServer('DELETE'); }
  }
};

// No user id and no email at Google (a no, or signed out).
const takeBack = () => {
  if (idSet !== null) { window.gtag('set', { user_id: null }); idSet = null; }
  if (dataSet) { window.gtag('set', 'user_data', {}); dataSet = false; }
};

// Signed out (or out from under them): no user id, no email.
export const gaSignedOut = () => {
  if (!ga() || !who) return;
  takeBack();
  who = null;
  sentFor = null;
};

// ── The yes or no ──
const listeners = new Set();
export const onCookieChoice = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const keep = (v) => { try { window.localStorage.setItem(CHOICE_KEY, v); } catch { /* kept for this page only */ } };
const forgetGoogleCookies = () => {
  for (const c of document.cookie.split(';')) {
    const n = c.split('=')[0].trim();
    if (/^_(?:gcl_|gac_|ga$|ga_)/.test(n)) for (const d of ['', ';domain=base.win', ';domain=.base.win']) document.cookie = `${n}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/${d}`;
  }
};
const apply = (v) => {
  const g = ga();
  g.said = v;
  if (v === 'yes') {
    window.gtag('consent', 'update', all('granted'));
    afterYes();
  } else {
    window.gtag('consent', 'update', all('denied'));
    takeBack();
    forgetGoogleCookies();
    if (who) { sentFor = null; forgotFor = who.id; askServer('DELETE'); }
  }
  for (const fn of listeners) fn(v);
};
export const chooseCookies = (v) => {
  if (!ga() || !yesNo(v)) return;
  keep(v);
  apply(v);
};
// An answer given in another tab of hq.base.win holds in this one at once
// (the browser's storage event; no other site can send it).
export const gaChoiceElsewhere = (e) => {
  const g = ga();
  const v = yesNo(e?.newValue);
  if (!g || e?.key !== CHOICE_KEY || !v || v === g.said) return;
  apply(v);
};
if (ga()) window.addEventListener?.('storage', gaChoiceElsewhere);
// Opened again from the account menu (Shell.jsx).
export const COOKIE_CHOICE_EVENT = 'basewin:cookie-choice';
export const askCookieChoice = () => { if (ga()) window.dispatchEvent(new Event(COOKIE_CHOICE_EVENT)); };

// ── Screens ──
let last = null;
// One page view a screen (components/CookieChoice.jsx GaPages, on each new
// address): the cleaned address, the one before as its referrer.
export const gaPage = (pathname = window.location.pathname) => {
  const g = ga();
  if (!g) return;
  const o = window.location.origin;
  const p = g.path(pathname);
  const here = { page_location: o + p, page_title: p };
  if (last !== null) here.page_referrer = o + last;
  window.gtag('set', here);
  window.gtag('event', 'page_view', here);
  last = p;
};

// ── What people do ──
// The events and the only things they may say: a fixed word (method) or a
// count. Anything else is dropped, so nothing typed or anyone's name goes.
export const GA_EVENTS = Object.freeze([
  'sign_up', 'login', 'contact_created', 'contact_logged', 'list_created', 'email_sent', 'gathering_created',
]);
const WORD = /^[a-z][a-z0-9_]{0,39}$/;
export const gaEvent = (name, params = {}) => {
  if (!ga() || !GA_EVENTS.includes(name)) return;
  const out = {};
  for (const [k, v] of Object.entries(params || {})) {
    if (k === 'method' && WORD.test(String(v))) out.method = String(v);
    else if (k === 'count' && Number.isInteger(v) && v >= 0) out.count = v;
  }
  window.gtag('event', name, out);
};

// The CRM's writes that count (api.js action): one event each, by name.
const BY_ACTION = Object.freeze({
  'person.create': 'contact_created',
  'contact.log': 'contact_logged',
  'list.create': 'list_created',
  'blast.send': 'email_sent',
  'gathering.create': 'gathering_created',
});
export const gaAction = (name) => { if (BY_ACTION[name]) gaEvent(BY_ACTION[name]); };

// The demo, in the app (DEMO.md 3.11): a visitor's own private sample on
// demo.base.win. Everything here is pure or a thin call; the screens are
// pages/DemoStart.jsx (the chooser at /try) and components/DemoBar.jsx
// (the bar at the top of a sample). On a client's server and on staging
// nothing here does anything: me.org.demo has no kind there, and
// /api/demo answers "not found".
//
//   t                the demo's words (shared/i18n/en/demo.js), through t()
//   demoOf(me)       the sample a signed-in visitor holds, or null
//   asVolunteer() / asManager()   the other view of the same sample
//   endSample()      delete it now
//   countSeen(what)  one more in the demo's day counts (fixed words only)
//   timeLeft(endsAt, now)  the bar's "Ends in 23 hours"
//   inviteDue(...)   whether the invitation to book a call is due
//   withoutAreasOff(nav, me)  the nav less the kind's hidden areas
//   versionHidden(v) the version line is never shown on the demo
import english from '@base-win/shared/i18n/en/demo.js';
import { makeT } from '@base-win/shared/i18n/t.js';
import { apiPost, DEMO_ENDED_PATH } from './api.js';
import { at } from './base.js';

export const t = makeT('en', { english });

// The owner's (DEMO.md, decided Dec 1 2026). Not words: the same in every language.
export const BOOK_URL = 'https://calendar.app.google/UmrChmWmgmzM3AAf9';
export const CONTACT = 'go@base.win';
export const TRY_PATH = '/try';
export const ENDED_PATH = DEMO_ENDED_PATH;

// The kind's and the place's names in the visitor's words; a key the app
// has no word for yet shows the server's own label.
export const kindWord = (key, fallback = '') => (t.has(`demo.kind.${key}`) ? t(`demo.kind.${key}`) : String(fallback || key || ''));
export const placeWord = (key, fallback = '') => (t.has(`demo.place.${key}`) ? t(`demo.place.${key}`) : String(fallback || key || ''));

export const demoOf = (me) => {
  const d = me?.org?.demo;
  return d && typeof d.kind === 'string' && d.kind ? d : null;
};

// ── Is this page the demo's? ──
// Set by the chooser (the demo's own doors answered) and by the app's
// frame (a sample is signed in, or the server names itself the demo). The
// version line reads it, so it never shows on the demo, even for the
// moment before /api/version answers.
let onDemo = false;
export const markDemoPage = () => { onDemo = true; };
export const isDemoPage = () => onDemo;
export const _resetDemoPageForTest = () => { onDemo = false; };
// What the server says of itself on a signed-in page (me.org.env, lib/org.js).
export const demoServer = (me) => me?.org?.env === 'demo' || Boolean(demoOf(me));

// The version line (shared/version.js) is the owner's own information:
// the demo shows none of it (owner, Dec 1 2026). The server answers the
// demo with { state: 'hidden' } (server/lib/version.js); an older demo's
// answer that names the demo is hidden too. A client's, staging's and a
// developer's answer are shown as they always were.
export const versionHidden = (v) => onDemo || v?.state === 'hidden' || v?.env === 'demo';

// ── The other view, and the end ──
const go = (start, win = typeof window === 'undefined' ? null : window) => { if (win && typeof start === 'string' && start.startsWith('/')) win.location.assign(at(start)); };
export const switchView = async (who, win) => {
  const r = await apiPost('/demo/as', { who });
  go(r?.start, win);
  return r;
};
export const asVolunteer = (win) => switchView('volunteer', win);
export const asManager = (win) => switchView('manager', win);
export const endSample = () => apiPost('/demo/end', {});

// The day counts (server/routes/demo.js /count): fixed words only, never
// anything typed; a count that fails is nothing.
export const countSeen = (what) => apiPost('/demo/count', { what }).catch(() => null);
// The app's screen for a path: its first part ('/people/12' → 'people'),
// 'home' for the start. The server keeps only its own list of screens.
export const screenOf = (pathname) => {
  const first = String(pathname || '/').split('?')[0].split('/').filter(Boolean)[0] || 'home';
  return /^[a-z0-9-]{1,40}$/.test(first) ? first : 'home';
};

// ── The bar's time left ──
// Whole hours while an hour or more is left, then whole minutes (at least
// one until the end), then "Ended". Rounded down: it never promises more.
export const timeLeft = (endsAt, nowMs = Date.now()) => {
  const end = new Date(endsAt || 0).getTime();
  if (!Number.isFinite(end) || end <= 0) return null;
  const left = end - nowMs;
  if (left <= 0) return { ended: true, text: t('demo.bar.ended') };
  if (left >= 3_600_000) { const n = Math.floor(left / 3_600_000); return { ended: false, hours: n, text: t('demo.bar.endsHours', { n }) }; }
  const n = Math.max(1, Math.floor(left / 60_000));
  return { ended: false, minutes: n, text: t('demo.bar.endsMinutes', { n }) };
};

// ── The invitation to book a call: once a visit ──
// Due once the visitor has looked around: three screens, or two minutes in
// the sample, whichever comes first. Never twice in one visit (the tab's
// own storage: a new visit is a new tab or a new day), and never when it
// was shown or put away already.
export const INVITE_KEY = 'base-win:demo-invite:v1';
export const INVITE_SCREENS = 3;
export const INVITE_AFTER_MS = 120_000;
export const inviteDue = ({ shown = false, screens = 0, since = null, nowMs = Date.now() } = {}) => {
  if (shown) return false;
  if (screens >= INVITE_SCREENS) return true;
  return Number.isFinite(since) && since > 0 && nowMs - since >= INVITE_AFTER_MS;
};
export const inviteShown = (store) => { try { return store?.getItem(INVITE_KEY) === 'shown'; } catch { return false; } };
export const markInviteShown = (store) => { try { store?.setItem(INVITE_KEY, 'shown'); } catch { /* storage blocked: shown once this page life */ } };

// ── The nav ──
// The kind's hidden desk areas (DEMO.md 3.8): hidden, not removed (the
// address still opens). Off the demo the nav is as it was.
export const withoutAreasOff = (nav, me) => {
  const off = demoOf(me)?.areasOff;
  if (!Array.isArray(off) || !off.length) return nav;
  return nav.filter((n) => !n.area || !off.includes(n.area));
};

// ── The chooser's lists ──
// The server's lists (GET /api/demo/choices), in its order, with each
// one's words. What is ready and what is coming soon, said plainly.
export const shapeChoices = (c) => {
  const kinds = (Array.isArray(c?.kinds) ? c.kinds : []).filter((k) => k && typeof k.key === 'string')
    .map((k) => ({ key: k.key, label: kindWord(k.key, k.label), preview: k.preview === true, ready: k.ready === true }));
  const places = (Array.isArray(c?.places) ? c.places : []).filter((p) => p && typeof p.key === 'string')
    .map((p) => ({ key: p.key, label: placeWord(p.key, p.label), ready: p.ready === true }));
  return { kinds, places };
};
const listWords = (items) => items.map((x) => x.label).join(', ');
export const readyLines = ({ kinds, places }) => {
  const k = kinds.filter((x) => x.ready); const p = places.filter((x) => x.ready);
  const kSoon = kinds.length - k.length; const pSoon = places.length - p.length;
  return {
    kinds: [k.length ? t('demo.try.readyNow', { list: listWords(k) }) : '', kSoon ? t('demo.try.kindsSoon', { n: kSoon }) : ''].filter(Boolean).join(' '),
    places: [p.length ? t('demo.try.readyNow', { list: listWords(p) }) : '', pSoon ? t('demo.try.placesSoon', { n: pSoon }) : ''].filter(Boolean).join(' '),
  };
};
// The first ready one of a list, or the one asked for when it is ready.
export const firstReady = (list, want) => {
  const asked = list.find((x) => x.key === want && x.ready);
  return (asked || list.find((x) => x.ready) || null)?.key ?? null;
};
// The picks the visitor last opened, for "Start a new one" (this tab only).
export const PICKS_KEY = 'base-win:demo-picks:v1';
export const keptPicks = (store) => {
  try {
    const p = JSON.parse(store?.getItem(PICKS_KEY) || 'null');
    return p && typeof p.kind === 'string' && typeof p.place === 'string' ? { kind: p.kind, place: p.place } : null;
  } catch { return null; }
};
export const keepPicks = (store, picks) => { try { store?.setItem(PICKS_KEY, JSON.stringify({ kind: picks.kind, place: picks.place })); } catch { /* blocked */ } };

// ── The chooser's parts ──
// The demo's own words (the title, the lead, the made-up-data notice, Book
// a call, "your sample ended") only once the demo's doors answered. On a
// client's server or staging /try says only that there is no demo here.
export const chooserParts = ({ status, ended }) => ({
  demo: status === 'ready',
  ended: status === 'ready' && Boolean(ended),
  loading: status === 'loading',
  none: status === 'none',
  failed: status === 'failed',
});
// A sample open in this browser: the first press of "Open my sample" asks
// in one line, since opening a new one deletes it (DEMO.md 2.1 step 5).
export const openNeedsConfirm = ({ held, ended, confirming }) => Boolean(held) && !ended && !confirming;

// ── Escape and the invitation ──
// Escape puts the invitation away wherever the focus is, but not while
// the visitor is typing, nor when another dialog or screen already took it.
const TYPING = new Set(['TEXTAREA', 'SELECT']);
const NOT_TYPING = new Set(['radio', 'checkbox', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image']);
export const inviteEscape = ({ key, tag = '', type = '', editable = false, inOtherDialog = false, handled = false } = {}) => {
  if (key !== 'Escape' || handled || editable || inOtherDialog) return false;
  const tg = String(tag).toUpperCase();
  if (TYPING.has(tg)) return false;
  if (tg === 'INPUT' && !NOT_TYPING.has(String(type).toLowerCase())) return false;
  return true;
};

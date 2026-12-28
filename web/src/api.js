// Thin fetch layer over the v2 API. Cookie session auth; money is always
// integer cents on the wire and dollars on screen.
import { appLang } from './lang-store.js';
import { NS, OLD_NS, at } from './base.js';
import { sawServerBuild } from './build.js';
import { sawPeopleDeleted, sawLeftOut } from './peopleDeleted.js';
import { CURRENCIES, fmtCurrency } from '@base-win/shared/i18n/money.js';
import { gaAction } from './ga.js';

export class ApiError extends Error {
  constructor(status, message, body = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

// The campaign now requires two-step sign-in for this role and it isn't
// set up (the server says so on any read or write): main.jsx asks
// /auth/me again, and the app shows the set-up before anything else.
export const TWO_STEP_EVENT = 'basewin:two-step-set-up';

// A sample on the demo that has ended answers 410 { demoEnded: true }; only
// the demo says it, so nothing changes anywhere else. Its page goes to the
// chooser once (web/src/demo.js ENDED_PATH), never in a loop.
export const DEMO_ENDED_PATH = '/try?ended=1';
export const demoEnded = (status, body) => status === 410 && body?.demoEnded === true;
let leaving = false;
export const goDemoEnded = (win) => {
  if (leaving || !win?.location) return false;
  const here = `${win.location.pathname || ''}`;
  if (here === at('/try') || here.endsWith('/try')) return false;
  leaving = true;
  win.location.assign(at(DEMO_ENDED_PATH));
  return true;
};
export const _resetDemoEndedForTest = () => { leaving = false; };

async function handle(res) {
  // Which web build the server hands out now: a page from before a deploy
  // learns here that it is the older one (build.js).
  sawServerBuild(res.headers.get('X-Build'));
  // The campaign deleted people since this phone last heard: its kept copies go (peopleDeleted.js).
  sawPeopleDeleted(res.headers.get('X-People-Deleted-At'));
  // A change that named several people went on without the ones since deleted.
  sawLeftOut(res.headers.get('X-Deleted-Left-Out'));
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    // On the demo, a sample past its 24 hours (server/lib/demogate.js): the
    // chooser, which says so and offers a new one.
    if (demoEnded(res.status, body) && typeof window !== 'undefined') goDemoEnded(window);
    if (res.status === 401 && body.two_step === 'set_up' && typeof window !== 'undefined') window.dispatchEvent(new Event(TWO_STEP_EVENT));
    throw new ApiError(res.status, body.error || `request failed (${res.status})`, body);
  }
  return body;
}

// fetch() itself failed — no answer at all. Never the browser's "Failed to
// fetch": with the phone offline nothing left it ("No signal — not sent");
// with signal the answer may have been lost on the way back, so it claims
// neither. Not an ApiError, so screens (and the outbox) still read it as
// "no network".
export class NoSignalError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NoSignalError';
  }
}
// No answer, not a refusal: fetch itself failed, or the server is down
// behind its proxy (502/503 while it restarts or deploys). The outbox keeps
// a tap for later on the same test; screens show their kept copy.
export const noAnswer = (err) => !(err instanceof ApiError) || err.status >= 500 || err.status === 0;

const offlineNow = () => typeof navigator !== 'undefined' && navigator.onLine === false;
export const noSignalWords = (write) => (offlineNow()
  ? (write ? 'No signal — not sent' : 'No signal — this loads when you’re back online')
  : 'No answer — check your signal');
const unreached = (write) => () => { throw new NoSignalError(noSignalWords(write)); };

// signal: a search's own cancel (a newer term replaced it). A cancelled ask
// rethrows its AbortError as it is, so it never reads as "No signal".
export const apiGet = (path, { signal } = {}) =>
  fetch(at(`/api${path}`), { credentials: 'same-origin', signal, ...(appLang() === 'en' ? {} : { headers: { 'X-Base-Lang': appLang() } }) })
    .catch((err) => { if (err?.name === 'AbortError') throw err; return unreached(false)(); })
    .then(handle);

export const apiPost = (path, body) =>
  fetch(at(`/api${path}`), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(appLang() === 'en' ? {} : { 'X-Base-Lang': appLang() }) },
    body: JSON.stringify(body ?? {}),
  }).catch(unreached(true)).then(handle);

// The sign-in this browser remembers (main.jsx keeps it: name, email,
// campaign, role — no voter data), or null. The app opens on it when the
// server can't be reached, so what's kept and saved here stays reachable.
export const ME_KEY = `${NS}me:v1`;
// Sign-out and a lapsed sign-in forget it, and one the older app saved under
// its name (a phone rolled back and forward), so it never opens as them.
export const forgetSavedSignIn = () => {
  for (const k of [ME_KEY, `${OLD_NS}me:v1`]) { try { localStorage.removeItem(k); } catch { /* storage blocked */ } }
};
export const savedSignIn = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(ME_KEY) || 'null');
    return saved?.user?.id && saved?.workspace?.id ? saved : null;
  } catch { return null; }
};

// The only write path: POST /api/actions/:name. A write that counts is an
// event for Google Analytics on base.win's own CRM only (ga.js; nothing elsewhere).
export const action = (name, input) => apiPost(`/actions/${name}`, input).then((r) => { gaAction(name); return r; });

// ── Display helpers ──
// The money's currency: CAD, unless the server names another (me.org.currency,
// which only a demo sample outside Canada carries). The Shell sets it from
// each sign-in; CAD is printed and read exactly as it always was.
let currency = 'CAD';
export const setMoneyCurrency = (code) => { currency = Object.hasOwn(CURRENCIES, String(code)) ? String(code) : 'CAD'; };
export const moneyCurrency = () => currency;
export const fmtMoney = (cents) => (currency !== 'CAD' ? fmtCurrency(cents, currency) :
  '$' + (Number(cents || 0) / 100).toLocaleString('en-CA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }));

export const fmtDate = (d) => String(d ?? '').slice(0, 10);

export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Whole days between today and a YYYY-MM-DD due date (negative = overdue).
export const daysUntil = (due) => {
  const [y, m, day] = fmtDate(due).split('-').map(Number);
  const now = new Date();
  const a = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const b = Date.UTC(y, m - 1, day);
  return Math.round((b - a) / 86400000);
};

export const dollarsToCents = (str) => {
  const n = Number.parseFloat(currency === 'CAD' ? String(str).replace(/[$,\s]/g, '') : String(str).replace(/[$¥₹£€,\s]|^R/g, ''));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
};

export const initials = (name) =>
  String(name || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '?';

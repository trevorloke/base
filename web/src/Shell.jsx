// App chrome. The nav is the handful of things each role actually does:
//   desk (staff, treasurer, manager): Today · Map · People · Shifts · Donations · Signs · Outreach
//   volunteer:                        Today · Map · Calls · Shifts
// A sidebar on desktop, a top bar plus a tab bar on phones (field mode lives
// on /map): never more than five tabs, every label whole at 360px — a desk
// role with more places gets its first four and "More". The campaign leads
// (its logo, or its initials and its name); base.win is the small line under.
// One account menu (the avatar) holds the name, the campaign, Your profile
// (two-step sign-in), Settings (managers), Sign out and the version line
// (components/Fineprint.jsx, also the last thing on every screen). Keyboard: 'n'
// anywhere → log a gift (desk roles); Ctrl+K / ⌘K → the command bar (the
// desk: any screen, anyone, a common job — components/CommandBar.jsx).
// Calls carries a small count of new replies to your texts (volunteers; the
// desk's Today has a "new texts" row).
// Under the nav, a slim strip says when the phone is offline or field work
// is still waiting in the outbox (src/offline.js): a "3 saved on this phone"
// chip ("this device" off a phone) opens the list (refused ones with the
// server's reason, Try again / Dismiss), with a "Send now" button when
// there's signal. While the list is open it says when it sends, not the strip.
import { Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { apiPost, initials, setMoneyCurrency } from './api.js';
import { askCookieChoice, gaOn } from './ga.js';
import { t as cookieWords } from './support-words.js';
import {
  pendingCount, unsentCount, useOutbox, useOutboxAutoFlush, clearOutbox, dismissItem, retryItem, onOutboxSent, setOutboxOwner, NEW_PERSON,
  sendHeldNotes, closeOutbox,
  clockText,
} from './offline.js';
import OfflineSheet from './components/OfflineSheet.jsx';
import { useThisDevice } from './components/queued.js';
import { forgetPhoneCopies, keepOnlyMine } from './components/OfflineCache.js';
import { letterDraftCount, setLetterScope } from './components/letterDrafts.js';
import { useGotvLive } from './components/GotvLive.js';
import { useLive } from './components/Live.js';
import { useVotedMode } from './components/Voted.jsx';
import { gotvNoteCount, clearGotvNotes } from './components/gotvNotes.js';
import { useKeptTime } from './components/KeptCopies.js';
import { useTextingStatus } from './components/TextingStatus.js';
import { useShareLocation } from './components/ShareLocation.js';
import { adminHref, fieldHref, fieldView, mayAdmin } from './mode.js';
import './pages/offline.css';
import CommandBar from './components/CommandBar.jsx';
import NewVersion from './components/NewVersion.jsx';
import ScreenBoundary from './components/ScreenBoundary.jsx';
import { usePageClass } from './layout.js';
import { at } from './base.js';
import OperatorBanner from './components/OperatorBanner.jsx';
import DeletedWrites from './components/DeletedWrites.jsx';
import BrandMark, { HAS_LOGO } from './components/BrandMark.jsx';
import { BRAND } from './brand.js';
import Fineprint from './components/Fineprint.jsx';
import DemoBar from './components/DemoBar.jsx';
import { demoOf, demoServer, markDemoPage, withoutAreasOff, t as demoT } from './demo.js';
import { eventsOn, t as eventsT } from './events-words.js';
import { insightsOn, t as insightsT } from './insights-words.js';
import { t } from './shell-words.js';

// Staff, treasurers and managers. App.jsx guards the desk-only routes with it.
export const isDesk = (me) => Boolean(me?.role) && me.role !== 'volunteer';

const isTyping = (el) =>
  el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);

// Simple line icons for the phone tab bar (24×24, stroke = currentColor).
const ICONS = {
  today: <><path d="M3.5 10.5 12 4l8.5 6.5" /><path d="M5.5 9v11h13V9" /><path d="M10 20v-5.5h4V20" /></>,
  map: <><path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.4" /></>,
  people: <><circle cx="9" cy="8" r="3.2" /><path d="M3 20c.6-3.6 2.9-5.6 6-5.6s5.4 2 6 5.6" /><circle cx="17" cy="9" r="2.4" /><path d="M16.6 14.4c2.3.2 3.9 1.9 4.4 5.1" /></>,
  calls: <path d="M6.5 3.5h3l1.6 4.3-2.1 1.4a10.5 10.5 0 0 0 5.8 5.8l1.4-2.1 4.3 1.6v3a2 2 0 0 1-2.1 2A15.5 15.5 0 0 1 4.5 5.6a2 2 0 0 1 2-2.1z" />,
  shifts: <><rect x="3.5" y="5" width="17" height="15.5" rx="1.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  money: <><circle cx="12" cy="12" r="8.5" /><path d="M14.8 9.2c-.5-.9-1.5-1.4-2.8-1.4-1.6 0-2.8.8-2.8 2s1.2 1.6 2.8 1.9 2.8.8 2.8 2.1-1.2 2.1-2.8 2.1c-1.3 0-2.4-.5-2.9-1.5M12 6v12" /></>,
  signs: <><rect x="4" y="4" width="16" height="10" rx="1" /><path d="M12 14v7M9 21h6" /></>,
  outreach: <><path d="M4 10v4h3l7 4.5v-13L7 10H4z" /><path d="M17 9.5a3.5 3.5 0 0 1 0 5M19.2 7a7 7 0 0 1 0 10" /></>,
  events: <><path d="M4 8.5V6a1.5 1.5 0 0 1 1.5-1.5h13A1.5 1.5 0 0 1 20 6v2.5a2.5 2.5 0 0 0 0 5V18a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18v-4.5a2.5 2.5 0 0 0 0-5z" /><path d="M14 4.5v15" strokeDasharray="1.5 2" /></>,
  media: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" /></>,
  learn: <><path d="M3 9.5 12 5l9 4.5-9 4.5-9-4.5z" /><path d="M6.5 11.5v4.2c0 1.3 2.5 2.8 5.5 2.8s5.5-1.5 5.5-2.8v-4.2" /><path d="M21 9.5v5" /></>,
  website: <><rect x="3" y="4.5" width="18" height="15" rx="1.5" /><path d="M3 8.5h18" /><path d="M6 6.5h.01M8.5 6.5h.01" /><path d="M7 12.5h6M7 15.5h10" /></>,
  more: <><circle cx="5.5" cy="12" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="18.5" cy="12" r="1.4" /></>,
};
const Icon = ({ name }) => (
  <svg className="tab-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {ICONS[name]}
  </svg>
);

// Each desk tab is an area (lib/perms.js); a person sees the tabs of the
// areas they have (me.areas), whatever their role.
const NAV_DESK = [
  { to: '/',         label: 'Today', key: 'common.nav.today',    end: true, icon: 'today' },
  { to: '/map',      label: 'Map', key: 'common.nav.map',      icon: 'map', area: 'map' },
  { to: '/people',   label: 'People', key: 'common.nav.people',   icon: 'people', area: 'people' },
  { to: '/shifts',   label: 'Shifts', key: 'common.nav.shifts',   icon: 'shifts', area: 'shifts' },
  { to: '/money',    label: 'Donations', key: 'common.nav.money', icon: 'money', area: 'money' },
  { to: '/signs',    label: 'Signs', key: 'common.nav.signs',    icon: 'signs', area: 'signs' },
  { to: '/outreach', label: 'Outreach', key: 'common.nav.outreach', icon: 'outreach', area: 'outreach' },
  { to: '/media',    label: 'Media', key: 'common.nav.media',    icon: 'media', area: 'media' },
  // Events (server/ext/gatherings): only once a manager has turned them on.
  { to: '/gatherings', word: () => eventsT('events.nav'), icon: 'events', area: 'events', when: eventsOn },
  { to: '/training', label: BRAND.learn, icon: 'learn', area: 'learn' },
  { to: '/website',  label: 'Website', key: 'common.nav.website',  icon: 'website', area: 'site' },
  // Website translations alone (TR): straight to its one screen.
  // Its words are the search's "Website languages" (commands.js), which this tab stands in for.
  { to: '/website/languages', label: 'Translations', key: 'common.nav.translations', icon: 'website', area: 'site_words', unless: 'site', words: 'website languages translate punjabi chinese language' },
  // Website numbers alone (staff by default, while a manager has it on): straight to its screen.
  { to: '/website/insights', word: () => insightsT('website.insights.nav'), icon: 'website', area: 'site_stats', unless: 'site', when: insightsOn },
];
// The areas a person has: what the server said, else their role's usual ones.
export const areasOf = (me) => (Array.isArray(me?.areas) ? me.areas : (isDesk(me) ? ['people', 'map', 'shifts', 'money', 'signs', 'outreach', 'data', 'media'] : []));
export const hasArea = (me, area) => !area || areasOf(me).includes(area) || (me?.role === 'manager');
// Volunteers request signs at the door card, so Signs isn't a tab for them.
// A tab's label in the app's language, read when the frame is drawn: `key`
// is its word in shared/i18n/en/common.js (the English beside it is what
// other files read), `word` a label another area's words give.
const worded = (n) => ({ ...n, label: n.word ? n.word() : n.key ? t(n.key) : n.label });
const NAV_VOLUNTEER = [
  { to: '/',       label: 'Today', key: 'common.nav.today',  end: true, icon: 'today' },
  { to: '/map',    label: 'Map', key: 'common.nav.map',    icon: 'map' },
  { to: '/calls',  label: 'Calls', key: 'common.nav.calls',  icon: 'calls' },
  { to: '/shifts', label: 'Shifts', key: 'common.nav.shifts', icon: 'shifts' },
  { to: '/training', label: BRAND.learn, icon: 'learn' },
];

// A phone's tab bar holds five. More places than that: the first four, then
// "More" with the rest.
const TAB_MAX = 5;
const onPlace = (path, n) => (n.end ? path === n.to : path === n.to || path.startsWith(`${n.to}/`));

// "More": the rest of a desk role's places, in a sheet above the tab bar. A
// disclosure (button + panel), like the account menu: Tab moves through it,
// Escape or a tap outside closes it, and a new screen closes it too. On one
// of its places, More is the tab you are on.
function MoreTab({ items, badge }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const wrapRef = useRef(null);
  const btnRef = useRef(null);
  const { pathname } = useLocation();
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);
  const here = items.some((n) => onPlace(pathname, n));
  // Named "More places", its label inside a longer name: many screens have a
  // "More" of their own, and that one stays the only button called just "More".
  return (
    <div className="tab-more" ref={wrapRef}
      onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); btnRef.current?.focus(); } }}>
      <button type="button" ref={btnRef} className={`tab-more__btn${here ? ' active' : ''}`} aria-label={t('common.nav.morePlaces')} aria-expanded={open} aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}>
        <span className="tab-iconwrap"><Icon name="more" /></span>
        <span className="tab-label">{t('common.nav.more')}</span>
      </button>
      <div className="tab-more__panel" id={panelId} hidden={!open}>
        {items.map((n) => <NavLink key={n.to} to={n.to} end={n.end}><Icon name={n.icon} />{n.label}{badge(n)}</NavLink>)}
      </div>
    </div>
  );
}

// Everything sent field work can change (ratings, doors left, new people,
// pins, signs, shift spots, the brief).
const FLUSHED_KEYS = [['doors'], ['brief'], ['turfs'], ['turf'], ['person'], ['persons'], ['contacts'], ['signs'], ['shifts'], ['shift'], ['voted'], ['gotv']];

function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// "Ali Hassan · 1 answer not saved — question changed" (the field toasts' words).
const leftOutLine = (who, result) => {
  const n = result?.answers_skipped?.length || 0;
  if (!n) return null;
  const line = t('common.offline.leftOut', { n });
  return who ? t('common.offline.leftOutWho', { who, line }) : line;
};

// kept: the screen shows what this sign-in loaded before ("No signal · from
// 2:14 pm" — components/KeptCopies.js), said here once for every screen.
function OfflineBanner({ online, outbox, onSend, onRetry, nameOf, notice, onDismissNotice, sent = 0, kept = null }) {
  const { pending, refused, flushing, lastError } = outbox;
  const device = useThisDevice();
  const [open, setOpen] = useState(false);
  const chipRef = useRef(null);
  const close = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => chipRef.current?.focus({ preventScroll: true }));
  }, []);
  const items = pending + refused;
  // Everything sent or dismissed: nothing left to list.
  useEffect(() => { if (!items) setOpen(false); }, [items]);
  // "Still offline" is the outbox's retry note (the chip already says it's
  // saved); a lapsed sign-in is worth saying.
  const stuck = lastError && !/still offline/i.test(lastError) ? lastError : null;
  // "4 sent": what was on the phone just reached the server (said for a moment).
  const justSent = online && sent > 0;
  const showKept = Boolean(kept) && (!online || kept.why === 'No answer');
  if (online && items === 0 && !notice && !justSent && !showKept) return null;

  return (
    <div className={`offline-strip${online && !showKept ? '' : ' is-offline'}${online && !pending && refused ? ' is-refused' : ''}${justSent && !pending ? ' is-sent' : ''}`} role="status" aria-live="polite">
      <div className="offline-strip__inner">
        <span className="offline-strip__dot" aria-hidden="true" />
        {showKept && <span className="chip obx-copy offline-strip__kept">{t('common.offline.kept', { why: kept.why, time: clockText(kept.at) })}</span>}
        {!online && !showKept && <span className="offline-strip__text">{items ? t('common.offline.word') : t('common.offline.saves', { device })}</span>}
        {justSent && <span className="offline-strip__text offline-strip__sent">{t('common.offline.sent', { n: sent })}</span>}
        {items > 0 && (
          <button type="button" ref={chipRef} className="offline-strip__chip" aria-haspopup="dialog" aria-expanded={open}
            onClick={() => (open ? close() : setOpen(true))}>
            {pending > 0 && <span>{t('common.offline.saved', { n: pending, device })}</span>}
            {pending > 0 && refused > 0 && <span aria-hidden="true">·</span>}
            {refused > 0 && <span className="is-refused">{t('common.offline.refused', { n: refused })}</span>}
          </button>
        )}
        {!online && pending > 0 && !open && <span className="offline-strip__hint">{t('common.offline.later')}</span>}
        {/* Not yellow: the screen under the strip keeps its one primary button. */}
        {online && pending > 0 && (
          <button type="button" className="btn offline-strip__btn" onClick={onSend} disabled={flushing}>
            {flushing ? t('common.offline.sending') : t('common.offline.sendNow')}
          </button>
        )}
        {stuck && pending > 0 && <span className="offline-strip__error">{stuck}</span>}
        {notice && (
          <span className="offline-strip__error">
            {notice}
            <button type="button" className="btn btn-quiet offline-strip__btn" onClick={onDismissNotice}>
              {t('common.offline.dismiss')}
            </button>
          </span>
        )}
      </div>
      {open && items > 0 && (
        <OfflineSheet outbox={outbox} online={online} nameOf={nameOf} onSend={onSend} onRetry={onRetry}
          onDismiss={dismissItem} onClose={close} />
      )}
    </div>
  );
}

// RequireAuth renders the shell once ['me'] isn't loading. A check that went
// out with no signal is *paused* (not loading, no data, no error), so there
// is no user yet: say so instead of crashing. It resumes by itself when the
// signal comes back — then the app opens, or a dead session goes to login.
function WaitingForSignal() {
  const { pending, refused } = useOutbox();
  const device = useThisDevice();
  return (
    <main className="page offline-gate">
      <span className="eyebrow">{t('common.offline.word')}</span>
      <h1 className="offline-gate__title">{t('common.waiting.title')}</h1>
      <p>{t('common.waiting.body')}</p>
      {pending + refused > 0 && <p className="offline-gate__saved">{t('common.offline.saved', { n: pending + refused, device })}</p>}
    </main>
  );
}

// ── Account menu: avatar → name, campaign, Your profile, Settings (managers), Sign out ──
// A disclosure (button + panel), not a full ARIA menu: Tab moves through it,
// Escape or a tap outside closes it, and a new screen closes it too.
function AccountMenu({ me, mode, signingOut, confirmLeft, onSignOut, onCancelSignOut }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const wrapRef = useRef(null);
  const btnRef = useRef(null);
  const firstRef = useRef(null);
  const stayRef = useRef(null);
  const location = useLocation();

  const close = useCallback((refocus) => {
    setOpen(false);
    onCancelSignOut();
    if (refocus) btnRef.current?.focus();
  }, [onCancelSignOut]);

  useEffect(() => { close(false); }, [location.pathname, close]);
  useEffect(() => {
    if (!open) return undefined;
    firstRef.current?.focus();
    const onDown = (e) => { if (!wrapRef.current?.contains(e.target)) close(false); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open, close]);
  // The "send first?" question only lives while the menu is open.
  useEffect(() => {
    if (confirmLeft?.length) { setOpen(true); stayRef.current?.focus(); }
  }, [confirmLeft]);

  return (
    <div className="acct" ref={wrapRef}
      onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); close(true); } }}>
      <button type="button" ref={btnRef} className="acct-btn" aria-expanded={open} aria-controls={panelId}
        aria-label={t('common.account.name', { name: me.user.name })} onClick={() => (open ? close(false) : setOpen(true))}>
        <span className="avatar" aria-hidden="true">{initials(me.user.name)}</span>
        {/* Name and role beside the avatar in the desktop sidebar (hidden on phones). */}
        <span className="acct-btn__who" aria-hidden="true">
          <span className="acct-btn__name">{me.user.name}</span>
          <span className="acct-btn__role">{me.candidate ? t('common.account.candidate') : me.admin_role ? t('common.account.field', { role: me.admin_role }) : me.role}</span>
        </span>
      </button>
      <div className="acct-panel" id={panelId} hidden={!open}>
        <div className="acct-who">
          <span className="acct-name">{me.user.name}</span>
          <span className="acct-ws">{me.workspace.name}</span>
        </div>
        <NavLink to="/profile" ref={firstRef} className="acct-item">{t('common.account.profile')}</NavLink>
        {mode === 'field' && mayAdmin({ ...me, role: me.admin_role || me.role, areas: me.admin_areas || me.areas }) && (
          <a href={adminHref('/')} className="acct-item">{t('common.account.admin')}</a>
        )}
        {mode === 'admin' && <a href={fieldHref('/')} className="acct-item">{t('common.account.fieldApp')}</a>}
        {mode === 'admin' && me.role === 'manager' && <NavLink to="/settings" className="acct-item">{t('common.account.settings')}</NavLink>}
        {mode === 'admin' && me.role === 'manager' && <NavLink to="/rating-scale" className="acct-item">{t('common.account.scale')}</NavLink>}
        {/* Google Analytics' cookie choice: base.win's own CRM only (ga.js). */}
        {gaOn() && <button type="button" className="acct-item" onClick={() => { close(false); askCookieChoice(); }}>{cookieWords('support.cookies.again')}</button>}
        {confirmLeft?.length ? (
          <div className="acct-confirm" role="group" aria-label={t('common.account.signOut')}>
            <p>{confirmLeft.map((l) => `${l.words}.`).join(' ')} {confirmLeft.length === 1 && confirmLeft[0].unsent
              ? t('common.left.deleteAsk', { n: confirmLeft[0].count }) : t('common.left.anyway')}</p>
            <div className="acct-confirm__row">
              <button type="button" className="btn acct-danger" onClick={() => onSignOut(true)} disabled={signingOut}>
                {signingOut ? t('common.account.signingOut') : t('common.account.signOut')}
              </button>
              <button type="button" ref={stayRef} className="btn btn-quiet" onClick={() => close(true)} disabled={signingOut}>{t('common.account.stay')}</button>
            </div>
          </div>
        ) : (
          <button type="button" className="acct-item"
            onClick={() => onSignOut(false)} disabled={signingOut}>
            {signingOut ? t('common.account.signingOut') : t('common.account.signOut')}
          </button>
        )}
        {/* The version line, here too: the map's screen has no foot. */}
        <div className="acct-fine"><Fineprint as="div" /></div>
      </div>
    </div>
  );
}

export default function Shell({ me: who, mode = 'field' }) {
  if (!who?.user || !who?.workspace) return <WaitingForSignal />;
  return <SignedInShell who={who} mode={mode} />;
}

function SignedInShell({ who, mode }) {
  // What this phone saved belongs to whoever saved it: only their own items
  // are listed and sent while they're signed in (idempotent, so here, before
  // any screen reads the outbox).
  setOutboxOwner(who);
  setLetterScope(who); // a letter typed here is theirs too (components/letterDrafts.js)
  // Phone copies (components/OfflineCache.js) of anyone else who signed in
  // on this phone go, and any this person kept under another role or more
  // than a day ago; the rest stay for the screens (once per sign-in and
  // role, before any screen reads one).
  keepOnlyMine(who);
  // The field app shows everyone a volunteer's screens (mode.js).
  const me = mode === 'field' ? fieldView(who) : who;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // 'page', and 'page--map' on the map: the layout by class, not :has() (layout.js).
  const pageClass = usePageClass();

  const desk = isDesk(me);
  // The admin: the tabs of the areas they have. The field app: a volunteer's five.
  // A volunteer given an area (Website translations, say) keeps Today, where
  // they land, beside its tabs: never a nav without the screen they're on.
  const granted = desk ? [] : NAV_DESK.filter((n) => n.area && areasOf(me).includes(n.area) && !(n.unless && areasOf(me).includes(n.unless)));
  // On the demo, a kind's hidden areas are left out (web/src/demo.js); elsewhere the same list.
  const nav = withoutAreasOff((mode === 'admin'
    ? (desk ? NAV_DESK.filter((n) => hasArea(me, n.area) && !(n.unless && hasArea(me, n.unless))) : granted.length ? [NAV_DESK[0], ...granted] : granted)
    : NAV_VOLUNTEER).filter((n) => !n.when || n.when(who)), who).map(worded);
  // A visitor's sample on the demo: its bar above the nav, and no version line (demo.js).
  const demo = demoOf(who);
  if (demoServer(who)) markDemoPage();
  // Money in the sample's own currency (a demo sample abroad); CAD everywhere else.
  setMoneyCurrency(who?.org?.currency);
  // New replies to your texts: a small count on Calls.
  const unread = Number(useTextingStatus(me).data?.unread) || 0;
  // "Share my location while I'm out" (the map's switch): pings while it's on.
  useShareLocation(me);
  // GOTV's live list (components/GotvLive.js): one stream per browser while
  // GOTV is active for this person.
  useGotvLive(useVotedMode().status, me);
  // What just changed, by name (components/Live.js): the screens showing it read again.
  useLive(me);
  const badge = (n) => (n.to === '/calls' && unread > 0
    ? <span className="tab-badge mono"><span aria-hidden="true">{unread}</span><span className="tab-sr">{` · ${t('common.nav.newReplies', { n: unread })}`}</span></span>
    : null);
  // The phone's tab bar: everything when it fits five, else four and "More".
  const tabs = nav.length > TAB_MAX ? nav.slice(0, TAB_MAX - 1) : nav;
  const more = nav.slice(tabs.length);
  const tabCount = tabs.length + (more.length ? 1 : 0);
  useEffect(() => {
    if (!desk) return undefined;
    const onKey = (e) => {
      if (e.key !== 'n' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target)) return;
      e.preventDefault();
      navigate('/money?new=1');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, desk]);

  // Offline outbox: send queued field work on reconnect / focus / every 30s,
  // then refresh every screen that shows what it changed.
  const online = useOnline();
  const kept = useKeptTime();
  const outbox = useOutbox();
  const outboxRef = useRef(outbox);
  outboxRef.current = outbox;
  const [notice, setNotice] = useState(null);
  // How many items the last send got through ("4 sent"), for a few seconds.
  const [sentNote, setSentNote] = useState(0);
  useEffect(() => {
    if (!sentNote) return undefined;
    const timer = setTimeout(() => setSentNote(0), 4000);
    return () => clearTimeout(timer);
  }, [sentNote]);
  // A knock sent later from the phone whose answer the server left out (its
  // question changed meanwhile): said once, until dismissed.
  const [leftOut, setLeftOut] = useState(null);
  const [signingOut, setSigningOut] = useState(false);
  // The sign-out confirm's lines: [{ count, words }], or null.
  const [confirmLeft, setConfirmLeft] = useState(null);
  const cancelSignOut = useCallback(() => setConfirmLeft(null), []);
  const onFlushed = useCallback((r) => {
    for (const queryKey of FLUSHED_KEYS) queryClient.invalidateQueries({ queryKey });
    // Knocks just went out, so the signal is back: an old "needs signal" note is stale.
    setNotice(null);
    if (r?.sent) setSentNote(r.sent);
  }, [queryClient]);
  // "Sign out needs signal" / "Couldn't sign out — check your signal" are
  // about the signal: they go by themselves once the phone is back online.
  useEffect(() => { if (online) setNotice(null); }, [online]);
  useOutboxAutoFlush(onFlushed);
  const sendNow = async () => {
    const r = await outbox.flush();
    if (r.sent) onFlushed(r);
  };
  const retry = async (cid) => {
    const r = await retryItem(cid);
    if (r.sent) onFlushed(r);
  };
  // A person added offline has just reached the server: keep their pin on
  // the map (the outbox no longer lays it over) until the refetch lands.
  useEffect(() => onOutboxSent(({ name, result }) => {
    const p = NEW_PERSON.includes(name) ? result?.person : null;
    if (!p?.id || p.lat == null || p.lng == null) return;
    queryClient.setQueryData(['doors'], (d) => (d && !d.persons.some((x) => x.id === p.id) ? {
      ...d,
      persons: [...d.persons, {
        id: p.id, name: p.name, phone: p.phone ?? null, email: p.email ?? null, address: p.address ?? null,
        unit: p.unit ?? null, lat: p.lat, lng: p.lng, rating: null, rated_at: null, tags: p.tags || [],
      }],
    } : d));
  }), [queryClient]);
  // The sheet names people from what this phone already loaded, for items
  // that didn't keep a name (a knock logged from a profile, say).
  const nameOf = useCallback((id) => {
    const fromDoors = queryClient.getQueryData(['doors'])?.persons?.find((p) => p.id === id);
    if (fromDoors) return fromDoors.name;
    const profile = queryClient.getQueryData(['person', id])?.person;
    if (profile?.name) return profile.name;
    for (const [, data] of queryClient.getQueriesData({ queryKey: ['persons'] })) {
      const p = data?.persons?.find?.((x) => x.id === id);
      if (p) return p.name;
    }
    for (const [, data] of queryClient.getQueriesData({ queryKey: ['turf'] })) {
      for (const d of data?.doors || []) {
        const p = d.persons?.find((x) => x.id === id);
        if (p) return p.name;
      }
    }
    return '';
  }, [queryClient]);
  // A knock sent from the phone after the tap: an answer the server left out is said here.
  useEffect(() => onOutboxSent(({ name, input, meta, result, later }) => {
    const line = later && name === 'contact.log' ? leftOutLine(meta?.who || nameOf(input?.person_id), result) : null;
    if (line) setLeftOut(line);
  }), [nameOf]);

  // Queued field work is sent under whoever is signed in when it goes out,
  // so it must leave before this person signs out — never with the next one.
  // Any still stuck (or refused): ask in place ("2 not sent yet. Sign out
  // and delete them? · Stay").
  const signOut = async (force) => {
    if (signingOut) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setNotice(t('common.signOut.needsSignal'));
      return;
    }
    setNotice(null);
    setSigningOut(true);
    try {
      // A note typed on an open card (door card, profile) goes first, as theirs.
      await sendHeldNotes();
      // An automatic send may already be running: let it finish, then send the rest.
      for (let i = 0; i < 40 && outboxRef.current.flushing; i += 1) await wait(250);
      if (pendingCount() > 0) {
        const r = await outbox.flush();
        if (r.sent) onFlushed(r);
      }
      const left = unsentCount();
      // One confirm, one line per kind of thing not sent (a feature with
      // its own unsent things adds a line here, never a second dialog).
      const lines = [
        { count: left, words: t('common.left.unsent', { n: left }), unsent: true },
        { count: letterDraftCount(), words: t('common.left.letters', { n: letterDraftCount() }) },
        { count: gotvNoteCount(me), words: t('common.left.names', { n: gotvNoteCount(me) }) },
      ].filter((l) => l.count > 0);
      if (lines.length && !force) {
        setConfirmLeft(lines);
        return;
      }
      await apiPost('/auth/logout');
      closeOutbox(); // the screens closing now save nothing as theirs
      queryClient.clear();
      // What this phone kept for them (doors, calls, shifts, walk lists) goes too.
      forgetPhoneCopies();
      if (left > 0) clearOutbox(); // the next person on this phone must not send them as theirs
      clearGotvNotes(me); // Who voted's names kept on this phone go with them
      setConfirmLeft(null);
      navigate('/login');
    } catch {
      setNotice(t('common.signOut.failed'));
    } finally {
      setSigningOut(false);
    }
  };

  // The map sizes itself to the viewport minus the nav (measured on resize).
  // The strip lives inside the nav, so when the nav's height changes — strip
  // shown, hidden or wrapping — nudge the map (and Leaflet) to re-measure.
  const headerRef = useRef(null);
  useEffect(() => {
    const el = headerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    let last = el.getBoundingClientRect().height;
    const ro = new ResizeObserver(() => {
      const h = el.getBoundingClientRect().height;
      if (h === last) return;
      last = h;
      window.dispatchEvent(new Event('resize'));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <>
      <OperatorBanner me={who} signingOut={signingOut} onSignOut={() => signOut()} />
      <DeletedWrites />
      {demo && <DemoBar me={who} mode={mode} />}
      <header className="nav" ref={headerRef}>
        <div className="nav-inner">
          <NavLink to="/" className={`brand${HAS_LOGO ? ' has-logo' : ''}`} aria-label={`${me.workspace.name} — base.win`}>
            <BrandMark name={me.workspace.name} side />
            <span className="brand-text">
              <span className="brand-org">{me.workspace.name}</span>
              <span className="brand-sub">
                {/* Staging wears its badge beside base.win. The demo says it is the demo, never "Staging" (demo.js
                    demoServer), in base.win's place: one line, as tall as staging's, in the sidebar and on a phone. */}
                {me.org?.env !== 'staging' && demoServer(who)
                  ? <span className="env-badge env-badge--demo">{demoT('demo.label')}</span>
                  : <span className="brand-name">base.win</span>}
                {me.org?.env === 'staging' && <span className="env-badge">Staging</span>}
              </span>
            </span>
          </NavLink>
          {mode === 'admin' && <CommandBar me={me} nav={nav} />}
          <nav className="links" aria-label={t('common.nav.main')}>
            {nav.map((n) => <NavLink key={n.to} to={n.to} end={n.end}><Icon name={n.icon} />{n.label}{badge(n)}</NavLink>)}
          </nav>
          <span className="spacer" />
          <AccountMenu me={me} mode={mode} signingOut={signingOut} confirmLeft={confirmLeft}
            onSignOut={signOut} onCancelSignOut={cancelSignOut} />
        </div>
        <OfflineBanner
          online={online}
          outbox={outbox}
          onSend={sendNow}
          onRetry={retry}
          nameOf={nameOf}
          notice={notice || leftOut}
          onDismissNotice={() => { setNotice(null); setLeftOut(null); }}
          sent={sentNote}
          kept={kept}
        />
        {/* The server has a newer build than this page: "A new version is ready · Reload". */}
        <NewVersion />
      </header>
      <main className={pageClass}>
        {/* A screen that fails to load says so (with Reload); the nav stays. */}
        <ScreenBoundary>
          <Suspense fallback={<p className="muted">{t('common.loading')}</p>}>
            <Outlet context={{ me, nav }} />
          </Suspense>
        </ScreenBoundary>
        {/* Which version this place runs, and what changed: the last thing on
            every screen but the map, which fills its own (the account menu has it too). */}
        {!pageClass.includes('page--map') && <Fineprint />}
      </main>
      <nav className="tabbar" aria-label={t('common.nav.mainMobile')} data-count={tabCount}
        style={{ gridTemplateColumns: `repeat(${tabCount}, minmax(min-content, 1fr))` }}>
        {tabs.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end}>
            <span className="tab-iconwrap"><Icon name={n.icon} />{badge(n)}</span>
            <span className="tab-label">{n.label}</span>
          </NavLink>
        ))}
        {more.length > 0 && <MoreTab items={more} badge={badge} />}
      </nav>
    </>
  );
}

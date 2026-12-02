// The demo's bar (DEMO.md 2.1 step 5, 3.11): a thin line at the top of a
// visitor's sample, above the nav.
//
//   Sample · Political campaign · Vancouver (made up) · [See what volunteers see]
//   · [Change] · [Book a call] · go@base.win · Ends in 23 hours · [Try this]
//
// "See what volunteers see" signs the visitor in as the sample's own
// volunteer and opens the field app; the bar then says "Back to the
// manager's view". "Change" goes back to the chooser (/try). "Book a call"
// opens the owner's booking page in a new tab. The time left counts down
// from the sample's end. "Try this" folds open a few steps for the kind.
// It wraps on a phone and takes one line on a desktop.
//
// Once a visit, after three screens or two minutes, an invitation to book
// a call (DemoInvite below): it takes no focus, a screen reader hears it
// once, Escape or "Not now" puts it away, and it does not slide in when the
// visitor asks for less motion. Only on the demo: Shell.jsx draws this only
// for a sample (web/src/demo.js demoOf).
import { useEffect, useId, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { at } from '../base.js';
import {
  t, BOOK_URL, CONTACT, TRY_PATH, demoOf, asManager, asVolunteer, countSeen, screenOf, timeLeft, kindWord, placeWord, inviteDue, inviteShown,
  markInviteShown, inviteEscape,
} from '../demo.js';
import '../pages/demo.css';

const session = () => { try { return window.sessionStorage; } catch { return null; } };
const SINCE_KEY = 'base-win:demo-since:v1';
const SCREENS_KEY = 'base-win:demo-screens:v1';
const readNum = (k) => { try { return Number(session()?.getItem(k)) || 0; } catch { return 0; } };
const writeNum = (k, n) => { try { session()?.setItem(k, String(n)); } catch { /* blocked */ } };

// The bar's height, for the map's full-window layout (layout.css, map.css
// read --demo-h; 0 everywhere else).
const useHeightVar = (ref) => useEffect(() => {
  const el = ref.current;
  const root = document.documentElement;
  if (!el) return undefined;
  const set = () => root.style.setProperty('--demo-h', `${Math.round(el.getBoundingClientRect().height)}px`);
  set();
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { set(); window.dispatchEvent(new Event('resize')); });
  ro?.observe(el);
  return () => { ro?.disconnect(); root.style.removeProperty('--demo-h'); };
}, [ref]);

// What Escape pressed anywhere on the page means for the invitation (demo.js inviteEscape).
const escapeFor = (e, box) => {
  const el = e.target instanceof Element ? e.target : null;
  const other = el?.closest('[role=dialog], dialog');
  return inviteEscape({
    key: e.key, tag: el?.tagName, type: el?.getAttribute?.('type') || '', editable: Boolean(el?.isContentEditable),
    inOtherDialog: Boolean(other && other !== box), handled: e.defaultPrevented,
  });
};

function DemoInvite({ onClose }) {
  const titleId = useId();
  const bodyId = useId();
  const boxRef = useRef(null);
  // Closed from inside: the focus goes back to the bar's Book a call, so a
  // keyboard or screen-reader visitor keeps their place.
  const close = () => onClose(Boolean(boxRef.current?.contains(document.activeElement)));
  const closeRef = useRef(close);
  closeRef.current = close;
  // Escape puts it away wherever the focus is (it never takes the focus).
  useEffect(() => {
    const onKey = (e) => { if (escapeFor(e, boxRef.current)) closeRef.current(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return (
    <aside ref={boxRef} className="demo-invite" role="dialog" aria-modal="false" aria-labelledby={titleId} aria-describedby={bodyId}>
      <h2 id={titleId} className="demo-invite__title">{t('demo.invite.title')}</h2>
      <p id={bodyId}>{t('demo.invite.body')}</p>
      <div className="demo-invite__row">
        <a className="btn btn-primary" href={BOOK_URL} target="_blank" rel="noopener noreferrer" aria-label={t('demo.bar.bookName')}
          onClick={() => { countSeen('book_call'); close(); }}>{t('demo.invite.book')}</a>
        <button type="button" className="btn btn-quiet" onClick={close}>{t('demo.invite.later')}</button>
      </div>
    </aside>
  );
}

export default function DemoBar({ me }) {
  const d = demoOf(me);
  const barRef = useRef(null);
  const bookRef = useRef(null);
  useHeightVar(barRef);
  const { pathname } = useLocation();
  const [nowMs, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [invite, setInvite] = useState(false);
  // A screen reader hears the invitation once, from this polite line.
  const [said, setSaid] = useState('');

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  // Each screen seen: counted (fixed words only), and towards the invitation.
  useEffect(() => {
    if (!readNum(SINCE_KEY)) writeNum(SINCE_KEY, Date.now());
    writeNum(SCREENS_KEY, readNum(SCREENS_KEY) + 1);
    countSeen(`screen:${screenOf(pathname)}`);
  }, [pathname]);
  useEffect(() => {
    const look = () => {
      if (invite || !inviteDue({ shown: inviteShown(session()), screens: readNum(SCREENS_KEY), since: readNum(SINCE_KEY), nowMs: Date.now() })) return;
      markInviteShown(session());
      setInvite(true);
      setSaid(t('demo.invite.title'));
    };
    look();
    const id = setInterval(look, 10_000);
    return () => clearInterval(id);
  }, [pathname, invite]);

  if (!d) return null;
  const volunteer = me?.role === 'volunteer';
  const left = timeLeft(d.endsAt, nowMs);
  const swap = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try { await (volunteer ? asManager() : asVolunteer()); } catch { setFailed(true); setBusy(false); }
  };
  return (
    <>
      <div className="demo-bar" ref={barRef} role="region" aria-label={t('demo.bar.name')}>
        <span className="demo-bar__what">{t('demo.bar.label', { kind: kindWord(d.kind), place: placeWord(d.place) })}</span>
        <button type="button" className="demo-bar__btn demo-bar__view" onClick={swap} disabled={busy} aria-busy={busy}>
          {busy ? t('demo.bar.switching') : volunteer ? t('demo.bar.asManager') : t('demo.bar.asVolunteer')}
        </button>
        <a className="demo-bar__link" href={at(TRY_PATH)}>{t('demo.bar.change')}</a>
        <a ref={bookRef} className="demo-bar__link demo-bar__book" href={BOOK_URL} target="_blank" rel="noopener noreferrer"
          aria-label={t('demo.bar.bookName')} onClick={() => countSeen('book_call')}>{t('demo.bar.book')}</a>
        <a className="demo-bar__link demo-bar__mail" href={`mailto:${CONTACT}`}>{CONTACT}</a>
        {left && <span className={`demo-bar__left${left.ended ? ' is-ended' : ''}`}>{left.text}</span>}
        {Array.isArray(d.tryThis) && d.tryThis.length > 0 && (
          <details className="demo-bar__try">
            <summary>{t('demo.bar.tryThis')}</summary>
            <ol>{d.tryThis.map((step) => <li key={step}>{step}</li>)}</ol>
          </details>
        )}
        {failed && <span className="demo-bar__failed" role="alert">{t('demo.bar.failed')}</span>}
      </div>
      <p className="demo-sr" aria-live="polite">{said}</p>
      {invite && <DemoInvite onClose={(inside) => { if (inside) bookRef.current?.focus(); setInvite(false); setSaid(''); }} />}
    </>
  );
}

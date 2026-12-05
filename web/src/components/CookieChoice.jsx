// Google Analytics' two pieces on screen (ga.js) — on base.win's own CRM
// only; everywhere else neither is mounted (main.jsx asks gaOn() first).
//   GaPages       one page view for each new screen
//   CookieChoice  the yes or no to Google's cookies, in the front page's
//                 words, until one is given here (hq.base.win's own answer:
//                 one from another base.win site never counts); opened
//                 again from the account menu (Cookie choice)
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { COOKIE_CHOICE_EVENT, chooseCookies, cookieChoice, gaPage, onCookieChoice } from '../ga.js';
import { t } from '../support-words.js';

export function GaPages() {
  const { pathname } = useLocation();
  useEffect(() => { gaPage(); }, [pathname]);
  return null;
}

export function CookieChoice() {
  const [open, setOpen] = useState(() => cookieChoice() === null);
  const yesRef = useRef(null);
  useEffect(() => {
    const again = () => { setOpen(true); setTimeout(() => yesRef.current?.focus(), 0); };
    window.addEventListener(COOKIE_CHOICE_EVENT, again);
    // Answered in another tab: not asked here again.
    const off = onCookieChoice(() => setOpen(false));
    return () => { window.removeEventListener(COOKIE_CHOICE_EVENT, again); off(); };
  }, []);
  if (!open) return null;
  const say = (v) => { chooseCookies(v); setOpen(false); };
  return (
    <div role="region" aria-label={t('support.cookies.region')} className="cookie-choice">
      <p>{t('support.cookies.ask')}</p>
      <div className="cookie-choice__row">
        <button type="button" className="btn" ref={yesRef} onClick={() => say('yes')}>{t('support.cookies.yes')}</button>
        <button type="button" className="btn btn-quiet" onClick={() => say('no')}>{t('support.cookies.no')}</button>
      </div>
    </div>
  );
}

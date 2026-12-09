// The demo's chooser, at /try (DEMO.md 2.1 step 3, 3.11): two questions on
// one screen, then one button.
//   1. What kind of organization? The owner's three, in order: election
//      campaign (picked first), nonprofit or advocacy group, fundraising
//      campaign (server/demo/kinds/index.js).
//   2. Where? The owner's eleven cities, in the owner's order.
//   Open my sample: a private sample, made on the click (never by opening
//   the page), then the manager's desk, on who knows whom (Most connected).
// A kind or a city whose sample is not built yet is shown as "coming soon"
// and cannot be picked; a plain line under each question says which are
// ready. The lists are the server's (GET /api/demo/choices), so no sample's
// data is in the app. Native radio buttons: arrow keys move through each
// group and skip what is coming soon; a screen reader hears the question,
// each choice and whether it is ready. Search engines are told to leave it.
//
// /try?ended=1 (the sample's 24 hours are over: web/src/api.js) says so,
// with "Start a new one", which opens a new sample with the same picks.
// Its words are the demo's (shared/i18n/en/demo.js), through t().
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApiError, apiGet, apiPost } from '../api.js';
import { at } from '../base.js';
import {
  t, BOOK_URL, CONTACT, demoOf, markDemoPage, shapeChoices, readyLines, firstReady, keptPicks, keepPicks, kindWord, placeWord, countSeen,
  chooserParts, openNeedsConfirm,
} from '../demo.js';
import './demo.css';

const session = () => { try { return window.sessionStorage; } catch { return null; } };

// The page is never indexed: the server says so too (X-Robots-Tag). Its
// title is the demo's only once the demo's doors answered; off the demo
// the page keeps the app's own title.
const useNoIndex = () => useEffect(() => {
  const m = document.createElement('meta');
  m.name = 'robots';
  m.content = 'noindex';
  document.head.appendChild(m);
  return () => { m.remove(); };
}, []);
const useDemoTitle = (parts) => useEffect(() => {
  if (!parts.demo) return undefined;
  const was = document.title;
  document.title = parts.ended ? t('demo.try.endedTitle') : t('demo.try.title');
  return () => { document.title = was; };
}, [parts.demo, parts.ended]);

function Choice({ name, item, checked, onPick, noteId }) {
  const soon = !item.ready;
  return (
    <label className={`demo-choice${checked ? ' is-on' : ''}${soon ? ' is-soon' : ''}`} data-key={item.key}>
      <input type="radio" name={name} value={item.key} checked={checked} disabled={soon}
        onChange={() => onPick(item.key)} aria-describedby={item.preview && noteId ? noteId : undefined} />
      <span className="demo-choice__name">{item.label}</span>
      {item.preview && <span className="demo-tag demo-tag--early">{t('demo.try.earlyLook')}</span>}
      {soon && <span className="demo-tag demo-tag--soon">{t('demo.try.comingSoon')}</span>}
    </label>
  );
}

export default function DemoStart() {
  useNoIndex();
  const [params] = useSearchParams();
  const ended = params.get('ended') === '1';
  const [lists, setLists] = useState({ status: 'loading', kinds: [], places: [] });
  const [kind, setKind] = useState(null);
  const [place, setPlace] = useState(null);
  const [held, setHeld] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const openRef = useRef(null);
  const confirmRef = useRef(null);
  const endedRef = useRef(null);
  const ids = { kinds: useId(), places: useId(), early: useId(), status: useId() };
  const parts = chooserParts({ status: lists.status, ended });
  useDemoTitle(parts);
  // The sample ended: the message takes the focus, so a screen reader says it.
  useEffect(() => { if (parts.ended) endedRef.current?.focus(); }, [parts.ended]);
  // Asked to confirm: the focus on "Open a new one", the line read out.
  useEffect(() => { if (confirming) confirmRef.current?.focus(); }, [confirming]);

  const load = useCallback(async () => {
    setLists((l) => ({ ...l, status: 'loading' }));
    try {
      const c = await apiGet('/demo/choices');
      markDemoPage();
      const shaped = shapeChoices(c);
      const kept = keptPicks(session());
      setLists({ status: 'ready', ...shaped });
      setKind((k) => k || firstReady(shaped.kinds, kept?.kind || 'political'));
      setPlace((p) => p || firstReady(shaped.places, kept?.place || 'vancouver'));
    } catch (e) {
      setLists({ status: e instanceof ApiError && e.status === 404 ? 'none' : 'failed', kinds: [], places: [] });
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  // A sample this browser holds: "Back to my sample", and opening another deletes it.
  useEffect(() => {
    if (ended) return;
    apiGet('/auth/me').then((me) => setHeld(demoOf(me)), () => setHeld(null));
  }, [ended]);

  const open = async (k = kind, p = place, sure = false) => {
    if (busy || !k || !p) return;
    if (!sure && openNeedsConfirm({ held, ended, confirming })) { setConfirming(true); return; }
    setConfirming(false);
    setBusy(true);
    setError(null);
    try {
      const r = await apiPost('/demo/sandbox', { kind: k, place: p });
      keepPicks(session(), { kind: k, place: p });
      window.location.assign(at(typeof r?.start === 'string' && r.start.startsWith('/') ? r.start : '/admin/'));
    } catch (e) {
      setError(e instanceof ApiError && e.message ? e.message : t('demo.try.failed'));
      setBusy(false);
      countSeen('error');
    }
  };
  // "Keep mine": the line goes, the focus back on "Open my sample".
  const backToOpen = useRef(false);
  const keepMine = () => { backToOpen.current = true; setConfirming(false); };
  useEffect(() => { if (!confirming && backToOpen.current) { backToOpen.current = false; openRef.current?.focus(); } }, [confirming]);

  const ready = lists.status === 'ready' ? readyLines(lists) : null;
  const picked = { kind: lists.kinds.find((x) => x.key === kind), place: lists.places.find((x) => x.key === place) };
  const canOpen = Boolean(picked.kind?.ready && picked.place?.ready) && !busy;

  return (
    <main className="demo-start">
      <div className="demo-start__card">
        {parts.loading && <p className="muted" role="status">{t('demo.try.loading')}</p>}
        {parts.none && (
          <p role="status">{t('demo.try.noDemo')} <a href={at('/login')}>{t('demo.try.signIn')}</a></p>
        )}
        {parts.failed && (
          <p role="alert">{t('demo.try.loadFailed')} <button type="button" className="btn btn-quiet" onClick={load}>{t('demo.try.again')}</button></p>
        )}

        {parts.demo && (
          <>
            {/* The demo's label, as on every other screen of the demo (Shell.jsx, AuthPage.jsx). */}
            <span className="env-badge env-badge--demo">{t('demo.label')}</span>
            <h1>{t('demo.try.title')}</h1>
            {parts.ended ? (
              <div className="demo-ended">
                <p className="demo-ended__text" ref={endedRef} tabIndex={-1}>{t('demo.try.ended')}</p>
                <button type="button" className="btn btn-primary" disabled={!canOpen} onClick={() => open()}>{t('demo.try.startNew')}</button>
              </div>
            ) : <p className="demo-start__lead">{t('demo.try.lead')}</p>}

            <form className="demo-start__form" onSubmit={(e) => { e.preventDefault(); open(); }} aria-describedby={ids.status}>
              <fieldset className="demo-q" aria-describedby={`${ids.kinds}-ready`}>
                <legend>{t('demo.try.kindQuestion')}</legend>
                <div className="demo-choices demo-choices--kinds">
                  {lists.kinds.map((k) => (
                    <Choice key={k.key} name="kind" item={k} checked={kind === k.key} onPick={setKind} noteId={ids.early} />
                  ))}
                </div>
                <p className="demo-q__ready" id={`${ids.kinds}-ready`}>{ready.kinds}</p>
                {lists.kinds.some((k) => k.preview) && <p className="demo-q__note" id={ids.early}>{t('demo.try.earlyLookNote')}</p>}
              </fieldset>
              <fieldset className="demo-q" aria-describedby={`${ids.places}-ready`}>
                <legend>{t('demo.try.placeQuestion')}</legend>
                <div className="demo-choices demo-choices--places">
                  {lists.places.map((p) => (
                    <Choice key={p.key} name="place" item={p} checked={place === p.key} onPick={setPlace} />
                  ))}
                </div>
                <p className="demo-q__ready" id={`${ids.places}-ready`}>{ready.places}</p>
              </fieldset>
              {held && !ended && (
                <p className="demo-held">
                  {t('demo.try.held')} <a href={at(held.start || '/admin/')}>{t('demo.try.backToMine')}</a>
                </p>
              )}
              <div className="demo-start__go">
                {!confirming && (
                  <button type="submit" ref={openRef} className="btn btn-primary demo-start__open" disabled={!canOpen} aria-busy={busy}>
                    {t('demo.try.open')}
                  </button>
                )}
                {confirming && (
                  <div className="demo-confirm" role="group" aria-labelledby={`${ids.status}-confirm`}>
                    <p id={`${ids.status}-confirm`}>{t('demo.try.confirm')}</p>
                    <button type="button" ref={confirmRef} className="btn btn-primary" onClick={() => open(kind, place, true)}>{t('demo.try.confirmOpen')}</button>
                    <button type="button" className="btn btn-quiet" onClick={keepMine}>{t('demo.try.confirmKeep')}</button>
                  </div>
                )}
                <p className="demo-start__status" id={ids.status} role="status" aria-live="polite">
                  {busy && picked.kind && picked.place ? t('demo.try.opening', { kind: kindWord(picked.kind.key, picked.kind.label), place: placeWord(picked.place.key, picked.place.label) }) : ''}
                </p>
                {error && <p className="demo-start__error" role="alert">{error}</p>}
              </div>
            </form>

            <p className="demo-notice">{t('demo.try.notice')}</p>
            <p className="demo-talk">
              <a className="btn btn-quiet demo-talk__book" href={BOOK_URL} target="_blank" rel="noopener noreferrer"
                aria-label={t('demo.bar.bookName')} onClick={() => countSeen('book_call')}>{t('demo.bar.book')}</a>
              <span>{t('demo.try.talk', { email: <a key="email" href={`mailto:${CONTACT}`}>{CONTACT}</a> })}</span>
            </p>
          </>
        )}
      </div>
    </main>
  );
}

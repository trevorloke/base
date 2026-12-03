// The small line at the foot of every screen: which version this place
// runs, the day it was released, and a link to what changed (FINEPRINT 6.1).
//
//   base.win · Version 2026-12-07 (754770c) · Released Dec 7, 2026 · What changed
//   base.win · Staging · Build 754770c · Not yet released · On staging since Nov 30, 2026 · Upcoming changes
//
// Where: every signed-out screen's foot (AuthPage), the end of every
// signed-in screen (Shell; not the map, which fills the screen; and the
// election-day code's one screen, GotvOnly) and the account menu's last
// row (so it is reachable from the map too).
//
// Its words are FineprintWords.js lineWords; its dates are days where the
// reader is ("since" is the day this place started the build on the
// reader's own calendar, not the UTC day).
//
// Its facts are the server's (GET /api/version: public, no database), asked
// once per page load and never again. The answer is kept on this device
// with the page's own build name, so with no signal the line still says
// what this build is; an answer kept by another build is ignored. Once the
// server has moved on to a newer build than this page (build.js), its
// answer is the newer build's: the line keeps its own until the reload.
// Nothing in it is about people.
//
// On the demo there is no line at all (owner, Dec 1 2026: version
// information is the owner's own): the server answers { state: 'hidden' },
// and a page that knows it is the demo's (web/src/demo.js) shows nothing
// even before that answer. Clients, staging and a developer's machine see
// the line as they always did.
import { useEffect, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { dateWords, dayIn, dayOf, lineOf, parseId } from '@base-win/shared/version';
import { apiGet } from '../api.js';
import { NS } from '../base.js';
import { OWN_BUILD, serverIsNewer } from '../build.js';
import { LINE, lineWords } from './FineprintWords.js';
import { versionHidden } from '../demo.js';
import './fineprint.css';

const KEY = `${NS}version:v1`;
const PLACES = ['production', 'staging', 'demo', 'local'];
const STATES = ['released', 'candidate', 'ahead', 'unknown'];
// Only an answer of the shape the server gives is shown or kept.
const shaped = (v) => {
  // The demo's answer: hidden, and nothing else kept of it.
  if (v && typeof v === 'object' && v.state === 'hidden') return { env: 'demo', state: 'hidden' };
  if (!v || typeof v !== 'object' || !PLACES.includes(v.env) || !STATES.includes(v.state)) return null;
  const r = parseId(v.release?.id);
  const out = {
    env: v.env, state: r ? v.state : 'unknown',
    commit: typeof v.commit === 'string' && /^[0-9a-f]{4,40}$/i.test(v.commit) ? v.commit : null,
    startedAt: dayOf(v.startedAt) ? String(v.startedAt).slice(0, 30) : null,
    release: r ? { id: r.id, date: r.date, fix: r.fix } : null,
  };
  // The unreleased items, for the page that lists them (it draws only their
  // kind and words). Never a released place's: not a client's, not the demo's.
  if (v.env !== 'production' && v.env !== 'demo' && out.state !== 'released' && Array.isArray(v.upcoming)) out.upcoming = v.upcoming.filter((it) => typeof it?.kind === 'string' && typeof it?.text === 'string').map((it) => ({ kind: it.kind, text: it.text.slice(0, 90) }));
  return out;
};
const kept = () => {
  try {
    const k = JSON.parse(localStorage.getItem(KEY) || 'null');
    return k && k.build === OWN_BUILD ? shaped(k.v) : null;
  } catch { return null; }
};

// One answer for the whole page: { v, settled } (settled: the ask is over).
let state = { v: kept(), settled: false };
let asked = false;
const listeners = new Set();
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const ask = async () => {
  let v = null;
  try {
    v = shaped(await apiGet('/version'));
  } catch {
    // No answer: what is kept stays. Once more when the signal is back.
    if (typeof window !== 'undefined') window.addEventListener('online', ask, { once: true });
  }
  if (v && !serverIsNewer()) {
    try { localStorage.setItem(KEY, JSON.stringify({ build: OWN_BUILD, v })); } catch { /* storage full or blocked */ }
    state = { v, settled: true };
  } else state = { ...state, settled: true };
  for (const fn of listeners) fn();
};
export const useVersion = () => {
  useEffect(() => {
    if (asked) return;
    asked = true;
    ask();
  }, []);
  return useSyncExternalStore(subscribe, () => state, () => state);
};

// Today where the reader is: a release candidate says "not yet" until its
// day, and no line ever shows a day still to come.
const today = () => dayIn(new Date().toISOString());
const Day = ({ date }) => <time dateTime={date}>{dateWords(date)}</time>;

// as: the element it is ('p' at the end of a screen, 'span' inside the
// signed-out card's foot, 'div' in the account menu). brandClass: the
// class of the "base.win" part (the signed-out card styles .brand).
export default function Fineprint({ as: Tag = 'p', brandClass = 'fp-brand' }) {
  const { v } = useVersion();
  if (versionHidden(v)) return null;
  // No zone named: the reader's own (this browser's).
  const line = lineOf(v, today());
  const { parts, link } = lineWords(line);
  const cells = [
    <span className={brandClass}>{LINE.brand}</span>,
    ...parts.map((p) => (p.date ? <>{p.text} <Day date={p.date} /></> : p.text)),
    ...(link ? [<Link className="fp-link" to={link.to} aria-label={link.name}>{link.text}</Link>] : []),
  ];
  return (
    <Tag className="fineprint" data-fineprint={line.state}>
      <span className="fp-row">
        {/* The parts keep their order: the index is each one's key. */}
        {cells.map((part, i) => <span className="fp-part" key={i}>{i > 0 && <span className="fp-dot" aria-hidden="true">·</span>}{part}</span>)}
      </span>
    </Tag>
  );
}

// The small line at the foot of every screen: which version this place
// runs, when it was updated, and a link to what changed (FINEPRINT 6.1).
//
//   base.win · Version 2026-12-04 (754770c) · Updated Dec 4, 2026 · What changed
//   base.win · Staging · Build 754770c · Not yet released · On staging since Nov 30, 2026 · Upcoming changes
//
// Where: every signed-out screen's foot (AuthPage), the end of every
// signed-in screen (Shell; not the map, which fills the screen) and the
// account menu's last row (so it is reachable from the map too).
//
// Its facts are the server's (GET /api/version: public, no database), asked
// once per page load and never again. The answer is kept on this device
// with the page's own build name, so with no signal the line still says
// what this build is; an answer kept by another build is ignored. Once the
// server has moved on to a newer build than this page (build.js), its
// answer is the newer build's: the line keeps its own until the reload.
// Nothing in it is about people.
import { useEffect, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { dateWords, dayOf, idLabel, lineOf, parseId } from '@base-win/shared/version';
import { apiGet } from '../api.js';
import { NS } from '../base.js';
import { OWN_BUILD, serverIsNewer } from '../build.js';
import { LINE } from './FineprintWords.js';
import './fineprint.css';

const KEY = `${NS}version:v1`;
const PLACES = ['production', 'staging', 'demo', 'local'];
const STATES = ['released', 'candidate', 'ahead', 'unknown'];
// Only an answer of the shape the server gives is shown or kept.
const shaped = (v) => {
  if (!v || typeof v !== 'object' || !PLACES.includes(v.env) || !STATES.includes(v.state)) return null;
  const r = parseId(v.release?.id);
  const out = {
    env: v.env, state: r ? v.state : 'unknown',
    commit: typeof v.commit === 'string' && /^[0-9a-f]{4,40}$/i.test(v.commit) ? v.commit : null,
    startedAt: dayOf(v.startedAt) ? String(v.startedAt).slice(0, 30) : null,
    release: r ? { id: r.id, date: r.date, fix: r.fix } : null,
  };
  // The unreleased items, for the page that lists them (it draws only their kind and words).
  if (v.env !== 'production' && Array.isArray(v.upcoming)) out.upcoming = v.upcoming.filter((it) => typeof it?.kind === 'string' && typeof it?.text === 'string').map((it) => ({ kind: it.kind, text: it.text.slice(0, 90) }));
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

// Today where the reader is: a release candidate says "not yet" until its day.
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const Day = ({ date }) => <time dateTime={date}>{dateWords(date)}</time>;

// as: the element it is ('p' at the end of a screen, 'span' inside the
// signed-out card's foot, 'div' in the account menu). brandClass: the
// class of the "base.win" part (the signed-out card styles .brand).
export default function Fineprint({ as: Tag = 'p', brandClass = 'fp-brand' }) {
  const { v } = useVersion();
  const line = lineOf(v, today());
  const parts = [<span className={brandClass}>{LINE.brand}</span>];
  if (line.place) parts.push(LINE.place[line.place]);
  if (line.version) parts.push(LINE.version(line.version.label, line.version.commit));
  else if (line.newerThan) parts.push(LINE.buildNewer(line.build, idLabel(line.newerThan)));
  else if (line.build) parts.push(LINE.build(line.build));
  if (line.link?.to === 'next') parts.push(LINE.notYet);
  if (line.when) parts.push(<>{LINE.when[line.when.kind](line.place)} <Day date={line.when.date} /></>);
  if (line.link?.to === 'next') {
    parts.push(<Link className="fp-link" to="/whats-new/next" aria-label={LINE.upcomingName}>{LINE.upcoming}</Link>);
  } else if (line.link) {
    parts.push(<Link className="fp-link" to={`/whats-new/${line.link.id}`} aria-label={LINE.whatChangedIn(idLabel(line.link.id))}>{LINE.whatChanged}</Link>);
  } else if (line.state === 'none') {
    // Nothing known yet (a first open with no signal): the notes are in the build.
    parts.push(<Link className="fp-link" to="/whats-new" aria-label={LINE.whatChangedAll}>{LINE.whatChanged}</Link>);
  }
  return (
    <Tag className="fineprint" data-fineprint={line.state}>
      <span className="fp-row">
        {/* The parts keep their order: the index is each one's key. */}
        {parts.map((part, i) => <span className="fp-part" key={i}>{i > 0 && <span className="fp-dot" aria-hidden="true">·</span>}{part}</span>)}
      </span>
    </Tag>
  );
}

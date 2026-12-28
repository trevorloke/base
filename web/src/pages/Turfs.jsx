// Turfs + walk lists — the canvassing core.
//   /turfs      every turf (volunteers: only the ones assigned to them): a
//               row each, name + doors left; tap one for its walk list.
//   /turfs/:id  THE WALK LIST: turf name, "3 doors left" + a bar, one yellow
//               "Next door". Doors in the server's walk order (street by
//               street, odd side up, even side back — never re-sorted here),
//               one row each; tap a door for the same rating buttons as the
//               map, the outcomes, and "More" (note, call, profile, "Wants a
//               sign?" with Undo on the toast, "+ Person at this door" — a
//               new housemate, name and phone, at the door's address). Like
//               Calls, a tap that settles the door (everyone there rated or
//               answered — always so for one person) closes it and opens the
//               next one; "Change" on the toast reopens it. A note left in
//               the box is sent on its own when the door closes, "Next door"
//               is tapped or the screen is left ("Note saved").
//               Every knock goes through the offline outbox, so a dead zone
//               mid-block loses nothing; the list shows what this phone
//               logged right away. While a door is open and not knocked, the
//               button reads "Skip → <the door after>" (quiet), never the
//               door you're at. Both lists are kept on the phone for a day,
//               so a reload with no signal still opens them ("Offline copy");
//               cachedWalkLists(me) lists those copies for the map and Today.
//               Someone added on this phone (not sent yet) whose pin is in
//               the turf joins the list at once, marked "Not sent yet"; so
//               does a sign request still on the phone.
// Passes (ext/passes): with a pass open the server sends each door's state
// (open · again · done) and this list prefers open doors, then try-again
// ones; the overlay for knocks still on the phone runs the same rule
// (shared/passes.js).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, ApiError } from '../api.js';
import { logContact, pendingKnocks, pendingMoves, pendingPeopleIn, queueAction, undoQueued, useOutbox } from '../offline.js';
import MovePanel from '../components/MovePanel.jsx';
import { queuedChip, queuedSaid, queuedText, thisDevice } from '../components/queued.js';
import { useOnline } from '../components/NoSignal.jsx';
import { AddPersonInline, Directions, signLabel, SignAsk, signCancelOffered, doorTitle } from '../components/DoorCard.jsx';
import RatingButtons, {
  More, OutcomeButtons, OUTCOMES, OUTCOME_LABEL, PersonTabs, RatingChip, focusRating, ratingText, reveal, useScale,
} from '../components/RatingButtons.jsx';
import SurveyQuestions, { answersSaid, answersTail, answersWord, useSurvey } from '../components/SurveyQuestions.jsx';
import { IKnowThem, KnowMeChip } from '../components/RelationshipsBits.jsx';
import { doorState, inPass } from '@base-win/shared/passes';
import { noCalls } from '@base-win/shared/canvass';
import { PassChip, TryAgainChip, WalkShow, overlayPass, waitingTries } from '../components/PassBits.jsx';
import { floorLabel, nextDoor } from '@base-win/shared/buildings';
import { doorKey as sharedDoorKey, doorLine } from '@base-win/shared/units';
import { placesOf, walkBlocks } from './mapView.js';
import { VotedChip, VotedRow, pendingVoted } from '../components/Voted.jsx';
import { usePracticeOverlay, useLiveChip } from '../components/GotvLive.js';
import '../pages/gotv.css';
import WhereToVote from '../components/WhereToVote.jsx';
import { nearOpenPlace, useGuide } from '../components/guide.js';
import { W as guideWords } from '../components/guideWords.js';
import RequestAsk from '../components/RequestAsk.jsx';
import './turfs.css';
import './quick.css'; // the desk's Print beside Map
import ScriptLine, { useScripts } from '../components/ScriptLine.jsx';
import { NS } from '../base.js';
import { t as dt } from '../door-words.js';

const DESK_ROLES = ['manager', 'treasurer', 'staff'];
const TURF_COLORS = ['#2b6cb0', '#7b3fa0', '#b5651d', '#1f7a6d', '#a0306a', '#4c5a8a'];
// The door's outcome row: "No answer" (logged for everyone at the door —
// same name as everywhere else) first, then the selected person's refused /
// moved / no access. One person's own "No answer" sits under More when
// several people share the door. "Left lit" (literature left, nobody
// talked to) is for everyone at the door too, so it sits beside it.
const NOBODY = 'nobody_home';
const LIT_DOOR = 'lit_door';
const DOOR_OUTCOMES = [{ code: NOBODY, label: OUTCOME_LABEL.no_answer }, { code: LIT_DOOR, get label() { return dt('door.walk.leftLit'); } }, ...OUTCOMES.filter((o) => o.code !== 'no_answer')];
// Everything a knock changes: this walk list, turf progress, map pins,
// profiles and lists (ratings), the contact feed, Today.
const KNOCK_KEYS = ['turfs', 'doors', 'person', 'persons', 'contacts', 'brief'];

// A door's key on this list: the one door key (shared/units.js: "Main" and
// blank are one door, the main door and a suite are two); a door with no
// address: its person.
const doorKey = (d) => sharedDoorKey(d, { none: (x) => `person:${x.persons?.[0]?.id ?? ''}` });
const hashIndex = (s, n) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % n; };
const isColor = (c) => typeof c === 'string' && c.length <= 20 && typeof CSS !== 'undefined' && CSS.supports?.('color', c);
// Same fallback as the map, so a turf is the same color on both screens.
const turfColor = (t) => (isColor(t?.color) ? t.color : TURF_COLORS[hashIndex(t?.id || t?.name || '', TURF_COLORS.length)]);
// "Basement suite · 10388 134 St", "Unit 202 · 13450 104 Ave": one way on
// every screen (the door's place comes with the list).
const doorLabel = (d) => (d.address ? doorLine(d, d.place) : dt('door.walk.noAddress'));
const isDnc = (p) => Array.isArray(p.tags) && p.tags.includes('do-not-contact');
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const dialable = (phone) => String(phone || '').replace(/\s*(?:ext\.?|x|#).*$/i, '').replace(/[^\d+]/g, '');
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// ── Offline copy ──
// The walk list and the turf list are kept on this phone, so a reload or a
// restart with no signal still opens them. Keyed by workspace + user (a
// different sign-in on a shared phone never reads them), kept one day, and
// wiped when the app signs out (the ['me'] query is removed by
// queryClient.clear()). forgetFieldCache() is exported for the shell too.
const CACHE_PREFIX = `${NS}field:v1:`;
const CACHE_TTL = 24 * 3600 * 1000;
const cacheKey = (me, name) => (me?.user?.id && me?.workspace?.id ? `${CACHE_PREFIX}${me.workspace.id}:${me.user.id}:${name}` : null);
function readCache(key) {
  if (!key) return undefined;
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null');
    if (!v || !v.data || !(Date.now() - v.at < CACHE_TTL)) {
      if (v) localStorage.removeItem(key);
      return undefined;
    }
    return v;
  } catch { return undefined; }
}
function writeCache(key, data, at) {
  try { localStorage.setItem(key, JSON.stringify({ at, data })); } catch { /* storage full or blocked */ }
}
function dropCache(key) {
  try { if (key) localStorage.removeItem(key); } catch { /* storage blocked */ }
}
// The walk lists kept on this phone for the signed-in user, newest first:
// [{ id, name, at }]. The map (and Today) offer them when there's no signal.
// One kept walk list ({ data, at }), or undefined: the building sheet builds
// a building from it when there's no signal.
export const keptWalkList = (me, id) => readCache(cacheKey(me, `walk:${id}`));
export function cachedWalkLists(me) {
  const base = cacheKey(me, 'walk:');
  if (!base) return [];
  const keys = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(base) && k.length > base.length) keys.push(k);
    }
  } catch { return []; /* storage blocked */ }
  // readCache drops expired copies, so read after the scan, not during it.
  const out = [];
  for (const k of keys) {
    const v = readCache(k);
    if (v) out.push({ id: k.slice(base.length), name: v.data?.turf?.name || dt('door.walk.walkList'), at: v.at });
  }
  return out.sort((a, b) => b.at - a.at);
}

// The list on screen is the phone's copy: "Offline copy" with no signal,
// "Copy on this phone" ("this device" off a phone) when there's signal but
// the server didn't answer.
const copyChip = (q) => (q.fetchStatus === 'paused' || !onlineNow() ? dt('door.walk.copy') : dt('door.walk.copyOn', { device: thisDevice() }));

// navigator.onLine as state (the walk list hides its outbox row offline —
// the shell's strip already says it — and the map's no-signal card).
const onlineNow = () => typeof navigator === 'undefined' || navigator.onLine !== false;
export { useOnline };

export function forgetFieldCache() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) localStorage.removeItem(k);
    }
  } catch { /* storage blocked */ }
}
const watched = new WeakSet();
// Keep a query's data on the phone; forget everything on sign-out.
function usePhoneCopy(queryClient, q, key) {
  useEffect(() => {
    if (watched.has(queryClient)) return;
    watched.add(queryClient);
    queryClient.getQueryCache().subscribe((e) => {
      const k = e.query.queryKey;
      if (e.type === 'removed' && k.length === 1 && k[0] === 'me') forgetFieldCache();
    });
  }, [queryClient]);
  useEffect(() => {
    if (key && q.status === 'success' && q.data && q.dataUpdatedAt) writeCache(key, q.data, q.dataUpdatedAt);
  }, [key, q.status, q.data, q.dataUpdatedAt]);
  const status = q.error?.status;
  useEffect(() => { if (status === 403 || status === 404) dropCache(key); }, [key, status]);
}
// Knocks still in the outbox (e.g. after a reload with no signal) are the
// walk list's per-person overlay: pendingKnocks() in offline.js.

// "3:41 p.m." today, "Oct 18" before that — the canvasser's local clock.
const fmtWhen = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
};

function ProgressBar({ done, total, label = dt('door.walk.doorsDone') }) {
  const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <span
      className="walk-bar" role="progressbar" aria-label={label}
      aria-valuemin={0} aria-valuemax={total} aria-valuenow={Math.min(done, total)}
    >
      <span className="walk-bar__fill" style={{ width: `${pct}%` }} />
    </span>
  );
}

// Keep the docked "Next door" bar and the toast above the phone tab bar.
function useTabbarHeight(ref) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const h = Math.ceil(document.querySelector('.tabbar')?.getBoundingClientRect().height || 0);
      el.style.setProperty('--tabbar-h', `${h}px`);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [ref]);
}

export default function Turfs() {
  const { id } = useParams();
  return id ? <WalkList key={id} id={id} /> : <TurfList />;
}

// ─────────────────────────────────────────────────────────────────────────────
// /turfs
// ─────────────────────────────────────────────────────────────────────────────

function TurfList() {
  const { me } = useOutletContext();
  const desk = DESK_ROLES.includes(me?.role);
  const queryClient = useQueryClient();
  const ck = cacheKey(me, 'turfs');
  const cached = useMemo(() => readCache(ck), [ck]);
  // Always refetch on open: knocks logged from the map's door card don't
  // touch this cache, and progress is the point of the page.
  const q = useQuery({
    queryKey: ['turfs'],
    queryFn: () => apiGet('/turfs'),
    refetchOnMount: 'always',
    initialData: cached?.data,
    initialDataUpdatedAt: cached?.at,
  });
  usePhoneCopy(queryClient, q, ck);
  const turfs = q.data?.turfs ?? [];
  const offlineCopy = Boolean(q.data) && (q.fetchStatus === 'paused' || q.isError || !onlineNow());

  return (
    <div className="turfs-page">
      <header className="page-head turfs-head">
        <h1>{desk ? dt('door.walk.turfs') : dt('door.walk.mine')}</h1>
        {desk && turfs.length > 0 && <Link className="btn turfs-draw" to="/map?draw=1">{dt('door.walk.drawPlus')}</Link>}
      </header>
      <PassChip pass={q.data?.pass} desk={desk} />
      {offlineCopy && <p className="walk-stale"><span className="chip">{copyChip(q)}</span></p>}

      {/* Offline with nothing cached, react-query pauses the fetch: isLoading
          stays false, so test isPending and say why nothing is showing. */}
      {q.isPending && (
        <p className="muted" role="status">{q.fetchStatus === 'paused' ? dt('door.walk.offline') : dt('door.loading')}</p>
      )}
      {q.isError && !q.data && (
        <p className="error" role="alert">{dt('door.walk.turfsFailed')}</p>
      )}

      {q.data && turfs.length === 0 && (
        <div className="turfs-empty">
          {desk ? (
            <>
              <p>{dt('door.walk.none')}</p>
              <Link className="btn btn-primary turfs-act" to="/map?draw=1">{dt('door.walk.draw')}</Link>
            </>
          ) : (
            <p>{dt('door.walk.noneAsk')}</p>
          )}
        </div>
      )}

      {turfs.length > 0 && (
        <ul className="turfs-list">
          {turfs.map((t) => {
            const left = Math.max(0, t.doors - t.doorsDone);
            return (
              <li key={t.id} className="turfs-item" style={{ '--turf': turfColor(t) }}>
                <Link to={`/turfs/${t.id}`} className="turfs-row">
                  <span className="turfs-row__top">
                    <span className="turfs-row__name">{t.name}</span>
                    <span className={`turfs-row__left mono${left === 0 && t.doors ? ' is-done' : ''}`}>
                      {t.doors === 0 ? dt('door.walk.noDoors') : left === 0 ? <>{dt('door.walk.allDone')} <span aria-hidden="true">✓</span></> : t.doorsAgain > 0 ? dt('door.walk.leftAgain', { n: left, count: left, again: t.doorsAgain }) : dt('door.walk.left', { n: left, count: left })}
                    </span>
                  </span>
                  <ProgressBar done={t.doorsDone} total={t.doors} label={dt('door.walk.doorsDoneOf', { name: t.name })} />
                  {desk && t.members.length === 0 && <span className="chip fk-wait turfs-row__flag">{dt('door.walk.noCanvassers')}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// /turfs/:id — the walk list
// ─────────────────────────────────────────────────────────────────────────────

// A door reached only by phone (a call or a text, never a knock): it counts
// as done, but shows a phone in the circle, not a tick. Needs each person's
// door_knocked (boolean) from the server's walk list; while it's missing,
// every done door ticks.
const reachedByPhoneOnly = (door) => {
  const reached = door.persons.filter((p) => p.last_contact_at);
  return reached.length > 0 && reached.every((p) => p.door_knocked === false);
};

function PhoneGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="walk-glyph">
      <path d="M7 3.5h3l1.4 4-2 1.4a11 11 0 0 0 5.7 5.7l1.4-2 4 1.4v3c0 1-.8 1.8-1.8 1.8A16 16 0 0 1 5.2 5.3c0-1 .8-1.8 1.8-1.8z" />
    </svg>
  );
}

function WalkList({ id }) {
  const { me } = useOutletContext();
  useScripts(); // read with the list, so the script is on the phone before the first door
  const desk = DESK_ROLES.includes(me?.role);
  const queryClient = useQueryClient();
  const scale = useScale();
  const outbox = useOutbox();
  const online = useOnline();
  const rootRef = useRef(null);
  const nextRef = useRef(null);
  useTabbarHeight(rootRef);
  const ck = cacheKey(me, `walk:${id}`);
  const cached = useMemo(() => readCache(ck), [ck]);

  const q = useQuery({
    queryKey: ['turf', id],
    queryFn: () => apiGet(`/turfs/${id}/walk`),
    // 403 (not your turf) and 404 won't change on a retry.
    retry: (n, err) => !(err?.status >= 400 && err.status < 500) && n < 1,
    // Losing signal mid-block shouldn't drop the list from memory.
    gcTime: 12 * 3600 * 1000,
    // Knocks from the map's door card or another phone: show them on open.
    refetchOnMount: 'always',
    // The copy kept on the phone: opens with no signal, even after a reload.
    initialData: cached?.data,
    initialDataUpdatedAt: cached?.at,
  });
  usePhoneCopy(queryClient, q, ck);
  // The open pass (ext/passes), as the server's list carries it.
  const pass = q.data?.pass || null;
  const [showPick, setShow] = useState('all'); // the Show pill: all · open · again
  // The pills are a pass's: with none open (the desk ended it) every door shows.
  const show = pass ? showPick : 'all';

  // What this phone logged since the list loaded, by person id:
  // { rating, outcome, at, queued }. Laid over the server's data so the list
  // reacts at once — and keeps showing knocks still waiting in the outbox.
  const [local, setLocal] = useState(() => pendingKnocks());
  const [notes, setNotes] = useState({});      // person id → unsent note
  const [busy, setBusy] = useState({});        // person id | door key → true
  // Back from a profile opened at a door: that door opens again (Door's
  // Profile link left its key on this list's history entry).
  const location = useLocation();
  const backTo = useRef(location.state?.door ? location.state : null);
  const [openKey, setOpenKey] = useState(null); // the expanded door
  // A Moved tap's "Where did … go?" panel: { key, person, cid, queued } —
  // its door holds still (stays open, stays on the list) until it closes.
  const [moving, setMoving] = useState(null);
  const [held, setHeld] = useState(null); // { key, door, index }: the server's door as it was
  const [picked, setPicked] = useState({});    // door key → selected person id
  const [scrollTo, setScrollTo] = useState(null);
  const [focusPanel, setFocusPanel] = useState(null); // reopened by a toast's "Change"
  const [docked, setDocked] = useState(false); // header's Next door scrolled away
  const [infoOpen, setInfoOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState(null); // { text, tone, act }
  // A get-out-the-vote pass: doors whose last supporter was marked voted
  // elsewhere (the live list) fade, then leave after 5 s, with a line.
  const [votedOff, setVotedOff] = useState(() => new Set());
  const [leftNote, setLeftNote] = useState(0);
  const live = useLiveChip();
  const toastTimer = useRef(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const toast = (text, { tone = 'ok', act = null } = {}) => {
    clearTimeout(toastTimer.current);
    if (!alive.current) return;
    setToastMsg({ text, tone, act });
    toastTimer.current = setTimeout(() => setToastMsg(null), act || tone === 'error' ? 4000 : 3000);
  };
  // The Note field got focus: the toast must not sit on what they type.
  const hideToast = () => { clearTimeout(toastTimer.current); setToastMsg(null); };
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['turf', id] });
    for (const key of KNOCK_KEYS) queryClient.invalidateQueries({ queryKey: [key] });
  };

  // Unsent notes, mirrored in a ref: a door closing (or the screen going
  // away) still knows what's in the boxes.
  const notesRef = useRef({});
  const setNote = (pid, v) => {
    notesRef.current = { ...notesRef.current, [pid]: v };
    if (alive.current) setNotes(notesRef.current);
  };

  // The outbox drained (here or from the app shell): refetch, and stop
  // calling anything "not sent yet".
  const prevPending = useRef(outbox.pending);
  const refusedAtStart = useRef(outbox.refused);
  useEffect(() => {
    if (outbox.pending > 0 && prevPending.current === 0) refusedAtStart.current = outbox.refused;
    if (outbox.pending < prevPending.current) {
      refresh();
      if (outbox.pending === 0) {
        // This render's `local` is the latest: the effect runs right after it.
        if (Object.values(local).some((v) => v.queued)) {
          // Something the server refused stays on the phone, unsent: the
          // shell's chip says "1 refused", and nothing here says "Sent".
          if (!outbox.lastError && outbox.refused <= refusedAtStart.current) toast('Sent');
          setLocal((l) => Object.fromEntries(Object.entries(l).map(([k, v]) => [k, { ...v, queued: false }])));
        }
        refusedAtStart.current = outbox.refused;
      }
    }
    prevPending.current = outbox.pending;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outbox.pending]);

  // People added on this phone (not sent yet) whose pin is in this turf: at
  // their housemates' door, or a door of their own at the end of the list.
  const added = useMemo(() => pendingPeopleIn(q.data?.turf?.polygon, outbox.items), [q.data, outbox.items]);
  // Sign requests (and their Undo) still on the phone, laid over each door.
  const waitingSigns = useMemo(() => {
    const pending = outbox.items.filter((i) => i.state === 'pending');
    return {
      placed: pending.filter((i) => i.name === 'sign.place' && !i.undo && i.input?.person_id),
      cancelled: new Set(pending.filter((i) => i.name === 'sign.cancel').map((i) => i.input?.id)),
    };
  }, [outbox.items]);
  // "Voted ✓" taps still on this phone (ext/voted), laid over voted_at.
  const votes = useMemo(() => pendingVoted(outbox.items), [outbox.items]);
  // Practice marks (in memory only while practice runs, components/GotvLive.js).
  const practiced = usePracticeOverlay();
  // Knocks still on this phone that count as tries in the open pass.
  const waiting = useMemo(() => waitingTries(outbox.items, pass), [outbox.items, pass]);
  // Moves still on this phone: "Moving — sends soon" on the person.
  const movesWaiting = useMemo(() => pendingMoves(outbox.items), [outbox.items]);
  const doors = useMemo(() => {
    const list = (q.data?.doors ?? []).map((d) => ({ ...d, persons: [...d.persons] }));
    // A door whose panel is open stays as it was, even if a refetch (the
    // outbox sending) has taken the mover off it meanwhile.
    if (held) {
      const at = list.findIndex((d) => doorKey(d) === held.key);
      if (at < 0) list.splice(Math.min(held.index, list.length), 0, { ...held.door, persons: [...held.door.persons] });
      else for (const p of held.door.persons) if (!list[at].persons.some((x) => x.id === p.id)) list[at].persons.push(p);
    }
    const known = new Set(list.flatMap((d) => d.persons.map((p) => p.id)));
    for (const p of added) {
      if (known.has(p.id)) continue;
      const home = p.address && list.find((d) => d.address && doorKey(d) === sharedDoorKey(p));
      if (home) home.persons.push(p);
      else list.push({ address: p.address, unit: p.unit, lat: p.lat, lng: p.lng, persons: [p], done: false });
    }
    // Each door's place (a house with suites, a building, or a door on its
    // own): as the server worked it out before the round left any door out,
    // or — a list kept by an older version — worked out here.
    return placesOf(list).map((d) => {
      const persons = d.persons.map((p) => {
        const mine = local[p.id];
        const vote = votes[p.id];
        const withVote = vote ? { ...p, voted_at: vote.voted ? vote.at || p.voted_at || new Date().toISOString() : null }
          : practiced.has(p.id) ? { ...p, voted_at: practiced.get(p.id) || null } : p;
        const shown = movesWaiting[p.id] ? { ...withVote, moving: true } : withVote;
        return mine
          ? { ...shown, rating: mine.rating ?? p.rating, last_outcome: mine.outcome, last_contact_at: mine.at, door_knocked: true, queued: mine.queued }
          : shown;
      });
      const ids = new Set(persons.map((p) => p.id));
      const signs = [
        ...(d.signs || []).filter((s) => !waitingSigns.cancelled.has(s.id)),
        ...waitingSigns.placed.filter((i) => ids.has(i.input.person_id))
          .map((i) => ({ id: `pending:${i.cid}`, kind: i.input.kind, status: 'requested', pending: true })),
      ];
      // With a pass: this phone's knocks laid over the server's pass fields,
      // and the door's state from the shared rule — so an offline No answer
      // reads "Try again", not done. Without one: the old rule.
      const laid = pass ? overlayPass({ ...d, persons }, local, pass, q.dataUpdatedAt, waiting) : persons;
      // A get-out-the-vote door where everyone has now voted (a tap still on
      // this phone) is done here; the server leaves it off the next list.
      const state = pass
        ? (inPass({ persons: laid }, pass) ? doorState({ ...d, persons: laid }, pass) : 'done')
        : (d.done || persons.some((p) => local[p.id]) ? 'done' : 'open');
      return {
        ...d,
        key: doorKey(d),
        persons: laid,
        signs,
        state,
        done: state === 'done',
        tries: Math.max(0, ...laid.map((p) => p.pass_tries || 0)),
      };
    }).filter((d) => !votedOff.has(d.key) || d.key === openKey || !d.persons.every((p) => p.voted_at));
  }, [q.data, q.dataUpdatedAt, local, added, waitingSigns, pass, votes, practiced, waiting, held, movesWaiting, votedOff, openKey]);

  // The doors a GOTV pass no longer needs (everyone there voted — marked
  // here or elsewhere): they fade, and after 5 s leave the list. An open
  // door never vanishes under the thumb: it leaves when it's closed.
  const gotvPass = pass?.kind === 'gotv';
  const leaving = useMemo(() => (gotvPass
    ? doors.filter((d) => d.state === 'done' && d.persons.length > 0 && d.persons.every((p) => p.voted_at) && d.key !== openKey).map((d) => d.key)
    : []), [doors, gotvPass, openKey]);
  const leavingKey = leaving.join('|');
  useEffect(() => {
    if (!leaving.length) return undefined;
    const t = setTimeout(() => {
      setVotedOff((g) => new Set([...g, ...leaving]));
      setLeftNote((n) => n + leaving.length);
    }, 5000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leavingKey]);
  useEffect(() => {
    if (!leftNote) return undefined;
    const t = setTimeout(() => setLeftNote(0), 10_000);
    return () => clearTimeout(t);
  }, [leftNote]);

  // The latest list, open door and knocks, for handlers that finish after an
  // await (and for the unmount note flush).
  const doorsRef = useRef(doors);
  const openRef = useRef(openKey);
  const localRef = useRef(local);
  useLayoutEffect(() => { doorsRef.current = doors; openRef.current = openKey; localRef.current = local; });

  const total = doors.length;
  const doneCount = doors.filter((d) => d.done).length;
  const againCount = doors.filter((d) => d.state === 'again').length;
  const openCount = doors.filter((d) => d.state === 'open').length;
  const left = total - doneCount;
  const allDone = total > 0 && left === 0;
  const people = doors.reduce((n, d) => n + d.persons.length, 0);
  const rated = doors.reduce((n, d) => n + d.persons.filter((p) => p.rating).length, 0);
  // The Show pill: which doors the list shows. The open door always shows: a
  // rating that finishes it while a housemate is still to rate, or a toast's
  // "Change", never takes it out from under the canvasser.
  const inShow = (d) => show === 'all' || d.key === openKey || (show === 'open' ? d.state === 'open' : d.state === 'again');
  // Picking a pill shows what it says: an open door it doesn't cover closes
  // (its note goes, as on any close).
  const pickShow = (v) => {
    setShow(v);
    const d = doors.find((x) => x.key === openKey);
    if (d && v !== 'all' && d.state !== v) setOpenKey(null);
  };
  // The next door from `from` round the list (never `from` itself): doors
  // not knocked first, then — with a pass — the ones to try again (the other
  // way round while the list is filtered to Try again: those are the doors
  // being worked). Without a pass every door is open or done, so the order
  // is what it always was.
  // (One rule with the building's Next unit: shared/buildings.js nextDoor.)
  const pickNext = (from, list = doors) => nextDoor(list, from, { prefer: show === 'again' ? 'again' : 'open' });
  const nextIdx = pickNext(-1);
  // Where the button goes: with no door open, the first one not knocked;
  // with one open, the first not-knocked door after it (wrapping round). At
  // an open door nobody has answered yet it says "Skip →" and goes quiet —
  // the rating buttons are the thing to tap there.
  const openIdx = openKey ? doors.findIndex((d) => d.key === openKey) : -1;
  // The open door can leave the list (everyone there voted, in a get-out-
  // the-vote pass): Next door carries on from where it was, not the top.
  const lastOpen = useRef(-1);
  useLayoutEffect(() => { if (openIdx >= 0) lastOpen.current = openIdx; });
  const openLeft = Boolean(openKey) && openIdx < 0 && lastOpen.current >= 0;
  const targetIdx = openIdx >= 0 ? pickNext(openIdx) : openLeft ? pickNext(Math.min(lastOpen.current, doors.length) - 1) : nextIdx;
  const target = targetIdx >= 0 ? doors[targetIdx] : null;
  const skipping = Boolean(target) && openIdx >= 0 && !doors[openIdx].done;

  // Dock the button at the bottom (thumb reach) once the header's copy
  // has scrolled off the top — only one of the two shows at a time.
  const hasNext = Boolean(target);
  useEffect(() => {
    const el = nextRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([e]) => setDocked(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, [hasNext, q.data]);

  // Scroll after the render that opened the next door.
  useEffect(() => {
    if (scrollTo == null) return;
    const el = document.getElementById(`walk-door-${scrollTo}`);
    if (el) {
      el.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
      el.focus({ preventScroll: true });
    }
    setScrollTo(null);
  }, [scrollTo]);

  useEffect(() => {
    const back = backTo.current;
    if (!back || !doors.length) return;
    backTo.current = null;
    const i = doors.findIndex((d) => d.key === back.door);
    if (i < 0) return;
    setOpenKey(back.door);
    if (back.person) setPicked((m) => ({ ...m, [back.door]: back.person }));
    setScrollTo(i);
  }, [doors]);

  const goNext = () => {
    if (!target) return;
    if (!inShow(target)) setShow('all'); // sent to a door the Show pill hides: show them all
    setOpenKey(target.key);
    setScrollTo(targetIdx);
  };

  // A toast's "Change" after the door closed: reopen it, focus its rating.
  useEffect(() => {
    if (focusPanel == null) return;
    focusRating(document.getElementById(`walk-panel-${focusPanel}`));
    setFocusPanel(null);
  }, [focusPanel]);

  const setBusyKey = (key, on) => setBusy((b) => {
    const n = { ...b };
    if (on) n[key] = true; else delete n[key];
    return n;
  });

  // A note on its own (its door closed, Next door, leaving the screen): a
  // "talked" contact carrying just the note — the same as "Save note".
  const sendNote = async (person, text, multi) => {
    try {
      const r = await logContact({ person_id: person.id, channel: 'door', outcome: 'contacted', note: text }, { who: person.name });
      if (!r.queued) refresh();
      if (!alive.current) return;
      setLocal((l) => ({
        ...l,
        [person.id]: { rating: l[person.id]?.rating || null, outcome: 'contacted', at: new Date().toISOString(), queued: r.queued },
      }));
      const who = multi ? `${firstName(person.name)} · ` : '';
      toast(r.queued ? `${who}${queuedText(r, dt('door.note'))}` : `${who}${dt('door.toast.note')}`, { tone: r.queued ? 'queued' : 'ok' });
    } catch (err) {
      if (!alive.current) return;
      if (!notesRef.current[person.id]) setNote(person.id, text);
      toast(dt('door.walk.noteFailed', { error: err.message }), { tone: 'error' });
    }
  };
  const flushNotes = (persons) => {
    const multi = persons.length > 1;
    for (const p of persons) {
      const text = (notesRef.current[p.id] || '').trim();
      if (!text) continue;
      setNote(p.id, '');
      sendNote(p, text, multi);
    }
  };
  // A door closing — collapsed, another door opened, Next door, or a tap
  // that settled it — sends any note still in its box.
  const prevOpen = useRef(null);
  useEffect(() => {
    const prev = prevOpen.current;
    prevOpen.current = openKey;
    if (!prev || prev === openKey) return;
    const door = doorsRef.current.find((d) => d.key === prev);
    if (door) flushNotes(door.persons);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey]);
  // Leaving the screen: the same, for every door.
  useEffect(() => () => {
    for (const d of doorsRef.current) flushNotes(d.persons);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // After a tap that settles a door: close it and open the next door not
  // knocked yet (wrapping round) — the same rhythm as Calls.
  const advanceFrom = (key) => {
    const list = doorsRef.current;
    const at = list.findIndex((d) => d.key === key);
    const i = pickNext(at, list);
    if (i >= 0) { if (!inShow(list[i])) setShow('all'); setOpenKey(list[i].key); setScrollTo(i); return; }
    setOpenKey(null);
  };
  // A "Voted ✓" sent with signal: the list loads again (in a get-out-the-
  // vote pass a door where everyone has voted leaves it), so a note still in
  // the door's boxes goes first.
  const voted = (door) => {
    flushNotes(door.persons);
    refresh();
  };
  const reopen = (key) => {
    setOpenKey(key);
    setFocusPanel(doorsRef.current.findIndex((d) => d.key === key));
  };

  // One knock for one person, through the outbox. Returns { ok, queued }.
  // door: where it was tapped. A rating or an answer that leaves everyone at
  // the door rated or answered closes the door and opens the next one (the
  // toast's "Change" reopens it); a household with someone still to rate
  // stays open. A note in the box goes with the tap (and is cleared at once,
  // so it can't be sent twice).
  // hold: a Moved tap whose panel opens — the door neither closes nor
  // reloads until the panel does (release).
  const log = async (person, outcome, rating = null, { quiet = false, batch = false, door = null, answers = null, visitOf = null, hold = false } = {}) => {
    const note = (notesRef.current[person.id] || '').trim();
    const input = { person_id: person.id, channel: 'door', outcome };
    if (rating) input.rating = rating;
    if (note) { input.note = note; setNote(person.id, ''); }
    if (answers?.length) input.answers = answers; // survey answers (the door's "Questions")
    if (visitOf) input.visit_of = visitOf; // finishes this visit's "Save answers" knock
    setBusyKey(person.id, true);
    try {
      const r = await logContact(input, { who: person.name });
      const before = localRef.current;
      setLocal((l) => ({
        ...l,
        [person.id]: {
          rating: rating || l[person.id]?.rating || null,
          outcome,
          at: new Date().toISOString(),
          queued: r.queued,
        },
      }));
      if (!quiet) {
        const multi = (door?.persons.length || 0) > 1;
        // "Save note" on its own never moves on: they're still at the door.
        const settled = Boolean(door) && (Boolean(rating) || outcome !== 'contacted')
          && door.persons.every((p) => p.id === person.id || p.rating || before[p.id]);
        let act = null;
        if (door) {
          // Append-only: "Change" brings the rating row back; the next tap logs the fix.
          act = settled
            ? { label: 'Change', onClick: () => reopen(door.key) }
            : { label: 'Change', onClick: () => focusRating(document.getElementById(`walk-panel-${doorsRef.current.findIndex((d) => d.key === door.key)}`)) };
          // Only if they're still on this door (they may have opened another meanwhile).
          if (settled && !hold && openRef.current === door.key) advanceFrom(door.key);
        }
        const who = multi ? `${firstName(person.name)} · ` : '';
        const what = rating
          ? dt('door.toast.rated', { rating: ratingText(scale, rating) })
          : outcome === 'contacted' ? dt('door.toast.note') : OUTCOME_LABEL[outcome];
        const said = answers?.length && !rating && !note ? answersSaid(answers, r.result) : `${what}${answersTail(answers, r.result)}`;
        // On the phone: what was saved, then where ("Rated 1 · Strong yes · 3 answers · Saved offline").
        const onPhone = () => queuedSaid(r, rating || outcome !== 'contacted' ? what : note ? dt('door.note') : null,
          answers?.length ? answersWord(answers.length) : null);
        toast(r.queued ? `${who}${onPhone()}` : `${who}${said}`, { tone: r.queued ? 'queued' : 'ok', act });
      }
      if (!r.queued && !batch && !hold) refresh();
      return { ok: true, queued: r.queued, signedOut: r.signedOut, client_id: r.client_id, result: r.result };
    } catch (err) {
      if (note && !notesRef.current[person.id]) setNote(person.id, note);
      toast(dt('door.walk.notSaved', { error: err.message }), { tone: 'error' });
      return { ok: false };
    } finally {
      setBusyKey(person.id, false);
    }
  };

  // Moved: the tap is logged as ever, then "Where did … go?" opens under the
  // outcome row, and the door holds still while it's open.
  const moved = async (door, person, answers = null, visitOf = null) => {
    const raw = (q.data?.doors ?? []).find((d) => doorKey(d) === door.key);
    const r = await log(person, 'moved', null, { door, answers, visitOf, hold: true });
    if (!r.ok) return r;
    if (raw) setHeld({ key: door.key, door: raw, index: (q.data?.doors ?? []).indexOf(raw) });
    setMoving({ key: door.key, person, cid: r.client_id, queued: r.queued });
    return r;
  };
  // The panel closed (Save with nothing to show, Done, Later, or the
  // office's line): settled again from what's on the phone; on to the next
  // door if it is, and the list loads again once if anything went with signal.
  const release = ({ sent, moved: gone = [] }) => {
    const m = moving;
    setMoving(null);
    setHeld(null);
    if (!m) return;
    const door = doorsRef.current.find((d) => d.key === m.key);
    const now = localRef.current;
    // Someone who moved too ("Did anyone else move?") is off this door as well.
    const settled = Boolean(door) && door.persons.every((p) => p.rating || now[p.id] || gone.includes(p.id));
    if (settled && openRef.current === m.key) advanceFrom(m.key);
    if (sent || !m.queued) refresh();
  };

  // Another door opened (or this one closed) with the panel still open: the
  // panel goes with it, and the list loads again.
  useEffect(() => {
    if (!moving || openKey === moving.key) return;
    setMoving(null);
    setHeld(null);
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey]);

  // "No answer" at the door: a no-answer for everyone there, one tap. It
  // settles the door, so on to the next one.
  const nobodyHome = async (door) => {
    setBusyKey(door.key, true);
    let queued = null; // the last queued answer, for its words
    let failed = 0;
    let sent = 0;
    for (const p of door.persons) {
      const r = await log(p, 'no_answer', null, { quiet: true, batch: true });
      if (!r.ok) failed += 1;
      else if (r.queued) queued = r;
      else sent += 1;
    }
    if (sent) refresh(); // once for the door, not once per person
    setBusyKey(door.key, false);
    const change = { label: 'Change', onClick: () => reopen(door.key) };
    if (failed) toast(dt('door.walk.knocksFailed', { n: failed, count: failed }), { tone: 'error' });
    else {
      toast(queued ? queuedSaid(queued, OUTCOME_LABEL.no_answer) : OUTCOME_LABEL.no_answer, { tone: queued ? 'queued' : 'ok', act: change });
      if (openRef.current === door.key) advanceFrom(door.key);
    }
  };

  // "Left lit" at the door: literature left, nobody talked to — a left_lit
  // for everyone there, one tap, no rating asked. It settles the door too.
  const leftLit = async (door) => {
    setBusyKey(door.key, true);
    let queued = null; // the last queued drop, for its words
    let failed = 0;
    let sent = 0;
    for (const p of door.persons) {
      const r = await log(p, 'left_lit', null, { quiet: true, batch: true });
      if (!r.ok) failed += 1;
      else if (r.queued) queued = r;
      else sent += 1;
    }
    if (sent) refresh(); // once for the door, not once per person
    setBusyKey(door.key, false);
    const change = { label: 'Change', onClick: () => reopen(door.key) };
    if (failed) toast(dt('door.walk.knocksFailed', { n: failed, count: failed }), { tone: 'error' });
    else {
      toast(queued ? queuedSaid(queued, dt('door.walk.leftLit')) : dt('door.walk.leftLit'), { tone: queued ? 'queued' : 'ok', act: change });
      if (openRef.current === door.key) advanceFrom(door.key);
    }
  };

  // ── "Wants a sign?" and "+ Person at this door" (the door's More) ──
  // The list's copy is patched at once after a send; the refetch follows.
  const patchWalk = (fn) => {
    queryClient.cancelQueries({ queryKey: ['turf', id] });
    queryClient.setQueryData(['turf', id], (d) => (d?.doors ? { ...d, doors: d.doors.map(fn) } : d));
  };
  const signsChanged = () => { refresh(); queryClient.invalidateQueries({ queryKey: ['signs'] }); };
  const atDoor = (door) => (d) => d.persons.some((p) => door.persons.some((x) => x.id === p.id));
  // Through the outbox, like the map's door card. Undo is on the toast, and
  // only where the server can truly take it back (sign.cancel) — never by
  // filing the request as "taken down": it never went up.
  const askSign = async (door, person, kind) => {
    const label = signLabel(kind) || dt('door.signKind.other');
    const busyKey = `sign:${door.key}`;
    setBusyKey(busyKey, true);
    try {
      const r = await queueAction('sign.place', {
        person_id: person.id, kind, lat: door.lat, lng: door.lng, address: door.address || undefined,
      }, { who: person.name });
      if (r.queued) {
        toast(queuedText(r, label), { tone: 'queued', act: { label: 'Undo', onClick: () => undoQueuedSign(r.client_id, kind, person) } });
        return;
      }
      const sign = r.result?.sign;
      const mine = atDoor(door);
      if (sign?.id) {
        patchWalk((d) => (mine(d)
          ? { ...d, signs: [...(d.signs || []).filter((s) => s.id !== sign.id), { id: sign.id, kind: sign.kind, status: sign.status }] }
          : d));
      }
      const canCancel = sign?.id && await signCancelOffered(queryClient);
      toast(`${label} requested`, { act: canCancel ? { label: 'Undo', onClick: () => undoSign(sign, person) } : null });
      signsChanged();
    } catch (err) {
      toast(dt('door.walk.notSaved', { error: err.message }), { tone: 'error' });
    } finally {
      setBusyKey(busyKey, false);
    }
  };
  const undoSign = async (sign, person) => {
    const label = signLabel(sign.kind) || dt('door.signKind.other');
    const drop = () => patchWalk((d) => ({ ...d, signs: (d.signs || []).filter((s) => s.id !== sign.id) }));
    try {
      const r = await queueAction('sign.cancel', { id: sign.id }, { who: person?.name });
      if (r.queued) { toast(queuedText(r, 'Undo'), { tone: 'queued' }); return; }
      drop();
      toast(`${label} cancelled`);
      signsChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        drop();
        toast(dt('door.toast.alreadyCancelled', { sign: label }));
        signsChanged();
        return;
      }
      toast(dt('door.walk.notUndone', { error: err.message }), { tone: 'error' });
    }
  };
  // Undo on a request still on the phone: take it off the phone, or — if it
  // may already have gone — send its cancel after it.
  const undoQueuedSign = (cid, kind, person) => {
    const label = signLabel(kind) || dt('door.signKind.other');
    const u = undoQueued(cid);
    if (u === 'removed') toast(`${label} cancelled`);
    else if (u === 'queued') toast(queuedText({}, 'Undo'), { tone: 'queued' });
    else if (u?.sent?.sign?.id) undoSign(u.sent.sign, person);
    else toast(dt('door.toast.alreadySent', { sign: label }));
  };
  // A new housemate the server has: on the list at once (one still on the
  // phone is laid over it from the outbox).
  const personAdded = (door, person) => {
    if (!person?.id) return;
    const row = {
      id: person.id, name: person.name, phone: person.phone ?? null, email: null,
      address: person.address ?? door.address ?? null, unit: person.unit ?? door.unit ?? null,
      lat: person.lat ?? door.lat, lng: person.lng ?? door.lng, rating: null, rated_at: null, tags: [],
      last_contact_at: null, last_outcome: null, door_knocked: false,
    };
    const mine = atDoor(door);
    patchWalk((d) => (mine(d) ? { ...d, persons: [...d.persons.filter((p) => p.id !== person.id), row] } : d));
  };

  const sendNow = async () => {
    await outbox.flush();
    refresh();
  };

  // A paused fetch (offline, nothing cached) is pending but not loading.
  const paused = q.isPending && q.fetchStatus === 'paused';
  if (q.isPending && !paused) {
    return <div className="walk" ref={rootRef}><p className="muted">{dt('door.loading')}</p></div>;
  }
  // Not yours any more / deleted: say so even over a list cached earlier.
  const gone = q.error?.status === 403 || q.error?.status === 404;
  if (!q.data || gone) {
    const err = q.error;
    return (
      <div className="walk" ref={rootRef}>
        <Link className="btn btn-quiet walk-back" to="/turfs">{desk ? dt('door.walk.backTurfs') : dt('door.walk.backLists')}</Link>
        <div className="walk-gone" role="alert">
          <p>
            {err?.status === 403
              ? dt('door.walk.notYours')
              : err?.status === 404
                ? dt('door.walk.notFound')
                : paused
                  ? dt('door.walk.openOnce')
                  : dt('door.walk.failed')}
          </p>
          {!gone && !paused && (
            <button type="button" className="btn walk-act" onClick={() => q.refetch()}>{dt('door.walk.again')}</button>
          )}
        </div>
      </div>
    );
  }

  const { turf } = q.data;
  const offlineCopy = q.isError || q.fetchStatus === 'paused' || !online;
  const nextLabel = target && (skipping ? (
    <>
      <span className="walk-next__label">{dt('door.log.skip')}</span>
      <span className="walk-next__addr">→ {doorLabel(target)}</span>
    </>
  ) : (
    <>
      <span className="walk-next__label">{dt('door.walk.next')}</span>
      <span className="walk-next__addr">{doorLabel(target)}</span>
    </>
  ));
  // The panel's Save or Done is the screen's one primary button while it's open.
  const nextCls = `btn walk-next__btn ${skipping || moving ? 'walk-next__btn--skip' : 'btn-primary'}`;
  const nextAria = target ? dt(skipping ? 'door.walk.skipTo' : 'door.walk.nextAria', { door: doorLabel(target) }) : undefined;

  return (
    <div className={`walk${target ? ' has-next' : ''}${openIdx >= 0 ? ' has-open' : ''}`} ref={rootRef} style={{ '--turf': turfColor(turf) }}>
      <div className="walk-nav">
        <Link className="btn btn-quiet walk-back" to="/turfs">{desk ? dt('door.walk.backTurfs') : dt('door.walk.backLists')}</Link>
        <Link className="btn btn-quiet walk-act walk-map" to={`/map?turf=${turf.id}`} aria-label={dt('door.walk.mapAria')}>{dt('door.walk.map')}</Link>
        {/* The desk prints a sheet for a canvasser with no phone (WalkSheet.jsx); never in the field app. */}
        {desk && <Link className="btn btn-quiet walk-act walk-print" to={`/reports/walk?turf=${turf.id}`} aria-label={dt('door.walk.printAria')}>{dt('door.walk.print')}</Link>}
      </div>

      <header className="walk-head">
        <h1 className="walk-title">{turf.name}</h1>
        {/* One phrase everywhere (turf list, map sheet, Today): "3 doors left" + the bar. */}
        {total > 0 && (
          <div className="walk-progress">
            {allDone ? (
              <span className="walk-progress__text walk-progress__done mono" role="status">{dt('door.walk.allDone')} <span aria-hidden="true">✓</span></span>
            ) : (
              <span className="walk-progress__text mono">{pass && againCount > 0 ? dt('door.walk.leftAgain', { n: left, count: <strong key="count">{left}</strong>, again: againCount }) : dt('door.walk.left', { n: left, count: <strong key="count">{left}</strong> })}</span>
            )}
            <ProgressBar done={doneCount} total={total} />
          </div>
        )}
        {pass && total > 0 && <WalkShow value={show} onChange={pickShow} counts={{ open: openCount, again: againCount }} />}
        {target ? (
          <button type="button" ref={nextRef} className={nextCls} aria-label={nextAria} onClick={goNext}>{nextLabel}</button>
        ) : allDone ? (
          <Link className="walk-calls" to="/calls">{dt('door.walk.calls')} <span aria-hidden="true">→</span></Link>
        ) : null}
        {total > 0 && (
          <More id="walk-info" label={turf.notes ? 'Notes' : 'More'} open={infoOpen} onToggle={() => setInfoOpen((o) => !o)}>
            {turf.notes && <p className="walk-notes">{turf.notes}</p>}
            <dl className="walk-stats">
              <div><dt>{dt('door.walk.statLeft')}</dt><dd>{left}</dd></div>
              <div><dt>{dt('door.walk.statPeople')}</dt><dd>{people}</dd></div>
              <div><dt>{dt('door.walk.statRated')}</dt><dd>{rated}</dd></div>
              <div><dt>{dt('door.walk.statPass')}</dt><dd>{pass ? pass.name : dt('door.walk.noPass')}</dd></div>
            </dl>
          </More>
        )}
      </header>

      {/* Offline the shell's strip already says "1 knock saved": no second
          row here, and no "Send now" that can't send. */}
      {online && outbox.pending > 0 && (
        <div className="walk-outbox" role="status">
          <span className="chip fk-wait">{dt('door.walk.pending', { count: outbox.pending })}</span>
          {outbox.lastError && <span className="walk-outbox__err">{outbox.lastError}</span>}
          <button type="button" className="btn walk-act" onClick={sendNow} disabled={outbox.flushing}>
            {outbox.flushing ? dt('door.walk.sending') : dt('door.walk.sendNow')}
          </button>
        </div>
      )}
      {outbox.pending === 0 && outbox.lastError && <p className="error" role="alert">{outbox.lastError}</p>}
      {offlineCopy && <p className="walk-stale"><span className="chip">{copyChip(q)}</span></p>}
      {/* GOTV: is this list live? ("Live", "Updated 3 min ago"); the phone copy's chip says Offline. */}
      {live && !offlineCopy && <p className="walk-stale"><span className={`chip gv-live${live.live ? ' is-live' : ''}`}>{live.text}</span></p>}
      <p className="gv-left" role="status" aria-live="polite">
        {leftNote > 0 ? dt('door.walk.voted', { n: leftNote, count: leftNote }) : ''}
      </p>

      {total === 0 ? (
        <div className="walk-empty">
          <p>{dt('door.walk.empty')}</p>
          {desk ? <Link className="btn walk-act" to={`/map?turf=${turf.id}`}>{dt('door.walk.checkMap')}</Link> : <p className="muted">{dt('door.walk.ask')}</p>}
        </div>
      ) : (
        <ol className="walk-doors">
          {/* A house or a building: its address once, then a row per door
              (Main, Basement suite · Unit 201…), floor by floor (a
              building's rows in a list of its own). Its head stays while
              any of its doors is shown (the Show pill, a GOTV door leaving). */}
          {walkBlocks(doors.map((d, i) => ({ ...d, at: i })).filter(inShow)).flatMap((b) => {
            const row = (d, sub = null) => {
              const i = d.at;
              return (
                <Door
                  key={d.key}
                  sub={sub}
                  door={d}
                  leaving={leaving.includes(d.key)}
                  index={i}
                  isNext={openIdx < 0 && i === targetIdx}
                  open={openKey === d.key}
                  onToggle={() => setOpenKey((k) => (k === d.key ? null : d.key))}
                  selectedId={picked[d.key]}
                  onPick={(pid) => setPicked((m) => ({ ...m, [d.key]: pid }))}
                  busy={busy}
                  notes={notes}
                  setNote={setNote}
                  onNoteFocus={hideToast}
                  onLog={(p, outcome, rating = null, answers = null, visitOf = null) => (outcome === 'moved'
                    ? moved(d, p, answers, visitOf) : log(p, outcome, rating, { door: d, answers, visitOf }))}
                  moving={moving?.key === d.key ? moving : null}
                  onMoveClose={release}
                  desk={desk}
                  onNobodyHome={() => nobodyHome(d)}
                  onLeftLit={() => leftLit(d)}
                  onVoted={() => voted(d)}
                  onSign={(p, kind) => askSign(d, p, kind)}
                  onAdded={(person) => personAdded(d, person)}
                  toast={toast}
                  pass={pass}
                />
              );
            };
            if (b.place === 'door') return [row(b.doors[0])];
            const all = doors.filter((x) => x.group === b.group);
            const leftHere = all.filter((x) => !x.done).length;
            const sub = (d) => row(d, { words: d.unit_words || doorLabel(d), place: b.place, address: b.address });
            if (b.place === 'house') {
              return [
                <li key={`head:${b.key}:${b.doors[0].key}`} className="walk-group walk-group--house">
                  <h2 className="walk-group__addr">{b.address}</h2>
                </li>,
                ...b.doors.map(sub),
              ];
            }
            // A building is one item holding its own list: a floor heading
            // stays at the top only while its building's rows scroll under
            // it, and goes with the building (never over the next house).
            const rows = [];
            let floor;
            for (const d of b.doors) {
              if (b.floors && d.floor !== floor) {
                floor = d.floor;
                rows.push(<li key={`floor:${b.key}:${String(floor)}:${d.key}`} className="walk-floor">{floorLabel(floor)}</li>);
              }
              rows.push(sub(d));
            }
            return [
              <li key={`head:${b.key}:${b.doors[0].key}`} className="walk-block">
                <div className="walk-group walk-group--building">
                  <h2 className="walk-group__addr">{b.address}</h2>
                  <p className="walk-group__line">{dt('door.walk.building')} · {dt('door.walk.units', { n: b.units, count: b.units })} · {leftHere ? dt('door.walk.leftHere', { count: leftHere }) : dt('door.next.unitsDone')}</p>
                </div>
                <ol className="walk-block__doors">{rows}</ol>
              </li>,
            ];
          })}
        </ol>
      )}

      {target && docked && (
        <div className="walk-dock">
          <button type="button" className={nextCls} aria-label={nextAria} onClick={goNext}>{nextLabel}</button>
        </div>
      )}

      {toastMsg && (
        <div className={`toast walk-toast walk-toast--${toastMsg.tone}${docked && target ? ' is-raised' : ''}`} role={toastMsg.tone === 'error' ? 'alert' : 'status'}>
          <span>{toastMsg.text}</span>
          {toastMsg.act && (
            <button
              type="button"
              className="btn walk-toast__btn"
              onClick={() => { const { onClick } = toastMsg.act; setToastMsg(null); clearTimeout(toastTimer.current); onClick(); }}
            >
              {toastMsg.act.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// On a voting day while voting is open: a door within 150 m of an open
// voting place says so in the list (no campaigning near it; VG decision 29).
function NearChip({ door }) {
  const g = useGuide({ side: true }).data;
  if (!nearOpenPlace(g, door)) return null;
  return <span className="chip vi-nearchip">{guideWords('vg.nearChip')}</span>;
}

// The state of a door at a house or in a building, on its own row.
const SUB_STATE = { open: 'door.walk.subOpen', done: 'door.walk.subDone' };

// sub: a door of a house or a building, on a row under its address
// ({ words: "Basement suite" | "Unit 201", place, address }): its words in
// place of the address (said in full to a screen reader), a rule down its
// left in its state's colour, and its state.
function Door({
  door, index, isNext, open, onToggle, selectedId, onPick, busy, notes, setNote, onNoteFocus, onLog, onNobodyHome,
  onLeftLit, onVoted, onSign, onAdded, toast,
  pass, moving = null, onMoveClose, desk = false, leaving = false, sub = null,
}) {
  const [more, setMore] = useState(false);
  const [adding, setAdding] = useState(false);
  const headId = `walk-door-${index}-addr`;
  const panelId = `walk-panel-${index}`;
  const multi = door.persons.length > 1;
  const sel = door.persons.find((p) => p.id === selectedId) || door.persons[0];
  // (A door under its house's or building's address is a step down.)
  const Heading = sub ? 'h3' : 'h2';
  const location = useLocation();
  const navigate = useNavigate();
  // The active survey's questions: answers go with a "talked" tap; a refused tap puts them back.
  const { id: turfId } = useParams();
  const survey = useSurvey({ context: 'door', personId: sel?.id, turfId, lat: door.lat, lng: door.lng });
  // After "Save answers", the next tap on that person finishes the same knock.
  const tap = async (p, outcome, rating = null) => {
    const answers = outcome === 'contacted' ? survey.take() : [];
    const visitOf = survey.visitOf('door');
    const r = await onLog(p, outcome, rating, answers, visitOf);
    if (!r?.ok) { survey.restore(answers); return; }
    survey.logged(r, { channel: 'door', outcome, rating, answers, visitOf });
  };
  const talk = (p, rating = null) => tap(p, 'contacted', rating);
  // Profile: the profile's back link reads `from` ("← Walk list"), and this
  // list's own history entry remembers the door, so coming back opens it again.
  const here = `${location.pathname}${location.search}`;
  const fromHere = { from: { to: here, label: dt('door.walk.walkList') } };
  const markDoor = () => navigate(here, { replace: true, state: { door: door.key, person: sel?.id } });
  const doorBusy = Boolean(busy[door.key]) || door.persons.some((p) => busy[p.id]);
  const queued = door.persons.some((p) => p.queued);
  // Someone added on this phone the server doesn't have yet.
  const added = door.persons.some((p) => p.pending);
  const rated = door.persons.filter((p) => p.rating);
  const phoneOnly = door.done && reachedByPhoneOnly(door);
  const note = notes[sel?.id] || '';
  const dnc = sel && isDnc(sel);
  const last = sel?.last_contact_at
    ? `${OUTCOME_LABEL[sel.last_outcome] || dt('door.walk.knocked')} · ${fmtWhen(sel.last_contact_at)}`
    : dt('door.walk.notYet');
  // Opening a door from its row: bring the whole door (buttons included)
  // into view — clear of the docked Next door bar and the tab bar.
  const toggle = () => {
    const opening = !open;
    onToggle();
    if (!opening) return;
    requestAnimationFrame(() => reveal(document.getElementById(`walk-door-${index}`)));
  };

  return (
    <li
      id={`walk-door-${index}`}
      tabIndex={-1}
      aria-labelledby={headId}
      data-door={door.key}
      className={`walk-door${sub ? ` walk-door--sub walk-door--${door.state || 'open'}` : ''}${door.done ? ' is-done' : ''}${isNext ? ' is-next' : ''}${open ? ' is-open' : ''}${leaving ? ' gv-leaving' : ''}`}
    >
      <Heading className="walk-door__h">
        <button type="button" className="walk-door__head" aria-expanded={open} aria-controls={panelId} onClick={toggle}>
          <span className="walk-check" data-done={door.done ? '' : undefined} data-phone={phoneOnly ? '' : undefined} aria-hidden="true">
            {phoneOnly ? <PhoneGlyph /> : '✓'}
          </span>
          <span className="walk-door__main">
            {sub ? (
              <span className="walk-door__addr walk-door__addr--sub" id={headId}>
                <span className={`walk-door__unit${sub.place === 'building' && /^Unit /.test(sub.words) ? ' mono' : ''}`}>{sub.words}</span>
                <span className="walk-sr"> · {sub.address}</span>
              </span>
            ) : <span className="walk-door__addr" id={headId}>{doorLabel(door)}</span>}
            <span className="walk-door__names">{door.persons.map((p) => p.name).join(' · ')}</span>
          </span>
          {/* One line: a household says "2 rated" (whose is whose is inside). */}
          <span className="walk-door__chips">
            {sub && SUB_STATE[door.state] && <span className={`chip walk-state${door.state === 'done' ? ' chip-ok' : ''}`}>{dt(SUB_STATE[door.state])}</span>}
            {door.state === 'again' && <TryAgainChip tries={door.tries} max={pass.tries} />}
            {(queued || added) && <span className="chip fk-wait">{added ? dt('door.walk.notSent') : queuedChip(true)}</span>}
            {door.persons.some((p) => p.moving) && <span className="chip fk-wait">{dt('door.moving')}</span>}
            {multi
              ? rated.length > 0 && <span className="chip walk-rated">{dt('door.walk.rated', { count: rated.length })}</span>
              : rated.map((p) => <RatingChip key={p.id} code={p.rating} who brief />)}
            <VotedChip persons={door.persons} />
            <NearChip door={door} />
          </span>
          <span className="walk-sr">
            {' — '}{door.done ? (phoneOnly ? dt('door.walk.srCalled') : dt('door.walk.srDone')) : door.state === 'again' ? dt('door.walk.srAgain', { tries: door.tries, max: pass?.tries }) : dt('door.walk.srOpen')}{isNext ? `, ${dt('door.walk.srNext')}` : ''}
          </span>
        </button>
      </Heading>

      {open && sel && (
        <div className="walk-panel" id={panelId}>
          <PersonTabs persons={door.persons} value={sel.id} onPick={onPick} />
          <KnowMeChip person={sel} />
          {dnc && <p className="walk-dnc"><span className="chip chip-danger">{dt('door.dnc')}</span> {dt('door.walk.skipName', { name: firstName(sel.name) })}</p>}
          {!dnc && <ScriptLine context="door" person={sel} />}
          <VotedRow person={sel} source="door" toast={toast} onMarked={onVoted} />
          <RatingButtons key={sel.id} value={sel.rating} disabled={Boolean(busy[sel.id] || busy[door.key])} onPick={(code) => talk(sel, code)} />
          <OutcomeButtons
            items={DOOR_OUTCOMES}
            disabled={doorBusy}
            onPick={(code) => (code === NOBODY ? onNobodyHome() : code === LIT_DOOR ? onLeftLit() : tap(sel, code))}
          />
          {moving && (
            <MovePanel key={moving.cid || moving.person.id} person={moving.person} desk={desk} contactClientId={moving.cid}
              oldDoor={door.persons.filter((p) => !p.pending)} where="door"
              toast={(text, tone) => toast(text, { tone: tone === 'error' ? 'error' : tone === 'queued' ? 'queued' : 'ok' })}
              onClose={onMoveClose} />
          )}
          {!moving && sel.moving && <p className="walk-dnc"><span className="chip fk-wait">{dt('door.moving')}</span> {firstName(sel.name)}</p>}
          <SurveyQuestions key={`questions-${sel.id}`} survey={survey} disabled={Boolean(busy[sel.id] || busy[door.key])} onSave={() => talk(sel)} />
          <More id={`walk-more-${index}`} open={more} onToggle={() => setMore((m) => !m)}>
            <p className="walk-last mono">
              {multi && <strong>{firstName(sel.name)} · </strong>}{last}
              {sel.queued && <span className="chip fk-wait"> {queuedChip()}</span>}
              {sel.pending && <span className="chip fk-wait"> {dt('door.waiting')}</span>}
            </p>
            <div className="field walk-note">
              <label htmlFor={`walk-note-${sel.id}`} className="walk-sr">{dt('door.note')}</label>
              <textarea
                id={`walk-note-${sel.id}`} className="input" rows={2} maxLength={2000}
                value={note} onChange={(e) => setNote(sel.id, e.target.value)}
                onFocus={onNoteFocus}
                placeholder={dt('door.note')}
              />
            </div>
            <div className="walk-panel__links">
              {note.trim() && (
                <button type="button" className="btn walk-act" disabled={Boolean(busy[sel.id])} onClick={() => talk(sel)}>
                  {dt('door.note.save')}
                </button>
              )}
              {multi && (
                <button type="button" className="btn walk-act" disabled={Boolean(busy[sel.id])} onClick={() => tap(sel, 'no_answer')}>
                  {dt('door.walk.noAnswerOnly', { name: firstName(sel.name) })}
                </button>
              )}
              {sel.phone && !noCalls(sel) && <a className="btn walk-act" href={`tel:${dialable(sel.phone)}`}>{dt('door.call')}</a>}
              {!sel.pending && <Link className="btn btn-quiet walk-act" to={`/people/${sel.id}`} state={fromHere} onClick={markDoor}>{dt('door.profile')}</Link>}
              <Directions to={{ lat: door.lat, lng: door.lng, address: door.address, city: sel.city }} words={door.address ? doorTitle(door) : null} mode="walking" className="btn btn-quiet walk-act" />
              <WhereToVote door={door} person={sel} at={door.address ? doorTitle(door) : null} className="btn btn-quiet walk-act" />
              {!sel.pending && <RequestAsk person={sel} toast={(t, o) => toast(t, o)} />}
            </div>
            <IKnowThem key={`know-${sel.id}`} person={sel} />
            <SignAsk
              idPrefix={`walk-${index}`}
              signs={door.signs}
              disabled={Boolean(busy[`sign:${door.key}`])}
              onAsk={(kind) => onSign(sel, kind)}
            />
            {door.address && (adding ? (
              <AddPersonInline
                door={door}
                toast={(text) => toast(text)}
                toastQueued={(text) => toast(text, { tone: 'queued' })}
                onCancel={() => setAdding(false)}
                onDone={(pid, person) => { setAdding(false); onAdded(person); onPick(pid); }}
              />
            ) : (
              <button type="button" className="btn walk-act door-add-btn" onClick={() => setAdding(true)}>
                {dt('door.add.button')}
              </button>
            ))}
          </More>
        </div>
      )}
    </li>
  );
}

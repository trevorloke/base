// Today — the first screen, one job per role.
//   Volunteer: one big yellow button — "Start canvassing" (their walk list, or
//     the map), or "Make calls" once every walk list is done (the "All done"
//     turf line still opens the walk list) — then ONE shift line: "Your next
//     shift" only when they're on it, otherwise the next open shift with
//     "5 spots left" (→ that shift, where they join it). Signs waiting to go
//     up get one row (→ Signs to put up), new replies to their texts another
//     ("2 replies" → the Inbox), and a quiet "My people · 6" (→ the people
//     they know). One line of numbers, theirs first:
//     "You 6 · Team 38 doors this week" (brief field.mine: contacts they
//     logged; field: everyone's). Calls and texts in the same shape, a quiet
//     "Signs" row (always — the sign crew's way to /signs and "Add a sign"),
//     other turfs sit under "More". With no signal, "Start canvassing" opens the walk list kept on
//     this phone (Turfs.jsx's offline copy), else the turf list.
//   Desk: a simple front page, top to bottom (what applies today — the
//     sample, GOTV, getting started, follow-ups — at the top). Three big
//     numbers: Supporters (the scale's 1s and 2s; "of 12,000 needed" when
//     Path to win has a win number and this person may open it — brief.goal;
//     a tap opens the breakdown in place: the win number's lines, then the
//     support picture, opposed by candidate), Doors this week ›, Total
//     raised › (money roles). Under them MAP's map band across the page —
//     the walk lists' outlines, folding away (with the Map area) — and, for
//     managers, "Activity ›" (the old dashboard's screen). Then "Needs you"
//     (gifts over the limit, new volunteers, short shifts, signs to put up,
//     follow-ups, letters, requests from the doors, new texts, people who
//     moved, and "Connect email" for managers while email isn't set up) —
//     name first, the amount on the right, every row a tap to where it's
//     fixed — then Coming up (the next shift, filing dates, Calendar), then Go to: six
//     everyday places one tap each (components/commands.js quickFor) and
//     "All places and people", which opens the search. Under a closed
//     "More": the week's and all-time lines, their walk lists, and "Clear
//     sample data". Getting started shows only the steps not done, and only
//     while the campaign is new. The page is the window's width (layout.js
//     page--wide) so the band runs across it; everything else keeps the
//     1,200 px column (home.css).
//   Candidate (a volunteer with a seat, me.candidate): "Your day" — one
//     button, "Met someone →" (Mainstreeting), then only the rows that have
//     something (their next booked shift, "Your week · 4", "My people · 6"),
//     then Your race (supporters, needed, days left, from Path to win), and
//     canvassing, calls and signs under "More".
//   Both: "Follow up" at the top when someone's been handed to them — a new
//     volunteer, a website message, an RSVP from someone new — with what
//     they did and the 24-hour clock, opening in place to call or text and
//     log how it went (components/FollowupsToday.jsx). The desk's "Needs
//     you" counts every open follow-up and how many are overdue.
// A nearly empty campaign gets a one-click sample dataset (managers); a quiet
// "Sample data is loaded" line stays at the top while it's there. Volunteers
// never see money.
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { allCodes, bandOf, ratingByCode } from '@base-win/shared/scale';
import { hoursOf } from '@base-win/shared/shifthours';
import { ApiError, apiGet, apiPost, fmtMoney, moneyCurrency } from '../api.js';
import { CURRENCIES } from '@base-win/shared/i18n/money.js';
import { ratingWho, useScale } from '../components/RatingButtons.jsx';
import { useFollowupCount } from '../components/LaddersCount.js';
import FollowupsToday from '../components/FollowupsToday.jsx';
import { useTextingStatus } from '../components/TextingStatus.js';
import { NeedsSignal, useOnline } from '../components/NoSignal.jsx';
import { phoneCopy, useKeepCopy } from '../components/OfflineCache.js';
import { useRequestsCount } from '../components/RequestsCount.js';
import { useLettersCount } from '../components/LettersCount.js';
import { hasArea } from '../Shell.jsx';
import { MineAllTime } from '../components/FieldReportBits.jsx';
import { turfNames } from '../components/ShiftTurfs.jsx';
import { clockText, whenText, zoneOf } from '../components/shiftTime.js';
import { fmtIn } from '@base-win/shared/dayparts';
import '../components/operator.css';
import { t as supportT } from '../support-words.js';
import { daysLeft, filingDay, filingSoon } from '../components/FilingWords.js';
import './today.css';
import './candidate.css';
import { at } from '../base.js';
import { NS } from '../base.js';
import { BRAND, hasFeature } from '../brand.js';
import MapWindow from '../components/MapWindow.jsx';
import { useVotedMode } from '../components/Voted.jsx';
import { gotvNoteCount } from '../components/gotvNotes.js';
import './gotv.css';
import { quickFor } from '../components/commands.js';
import { guideNow, guideSoon, useGuide } from '../components/guide.js';
import { guideState } from '@base-win/shared/voteguide';
import './home.css';
import { dayWords, useAuthorized } from '../components/Authorized.jsx';
import SiteRow from '../components/SiteToday.jsx';
import { demoServer, t as demoT } from '../demo.js';
import { eventsOn } from '../events-words.js';
import { liveT } from '../lang-store.js';
import CrewAsks from '../components/CrewAsks.jsx';
import MyBlocks, { ShiftWrap, MyTurf } from '../components/MyBlocks.jsx';
import CaptainAsk from '../components/CaptainAsk.jsx';
import Circle, { Thanks, CrewGroup } from '../components/Circle.jsx';
import Echo from '../components/Echo.jsx';
import todayEnglish from '@base-win/shared/i18n/en/today.js';
import decideEnglish from '@base-win/shared/i18n/en/decide.js';

// Today's words (shared/i18n/en/today.js), through t().
const todayT = liveT(todayEnglish);
const decideT = liveT(decideEnglish);
// A count in bold inside a sentence: the {count} slot.
const B = (v) => <strong key="count" className="mono">{v}</strong>;

const greeting = () => {
  const h = new Date().getHours();
  if (h < 12) return todayT('today.greeting.morning');
  if (h < 18) return todayT('today.greeting.afternoon');
  return todayT('today.greeting.evening');
};

const STEP_ROUTES = { person: '/people?new=1', gift: '/money?new=1' };
// Who may do each getting-started step (server/actions/index.js: person.create
// and gift.log are desk roles).
const STEP_ROLES = {
  person: ['manager', 'treasurer', 'staff'],
  gift: ['manager', 'treasurer', 'staff'],
};
// A campaign made at base.win/start is given the steps for its kind and its
// first choices, done ones too (the brief's activation.whole,
// server/routes/api.js). Where each is done, and the area a person needs to
// do it; inviting is a manager's. An event is made on Events once a manager
// has turned event pages on, and until then on the week's add sheet, where
// Event is one of the kinds to tap (what an event always is: a shift of
// that kind. The long form, /shifts?new=1, asks for no kind).
const START_STEPS = {
  person: { to: STEP_ROUTES.person, area: 'people' },
  import: { to: '/people/import', area: 'people' },
  website: { to: '/website', area: 'site' },
  gift: { to: STEP_ROUTES.gift, area: 'money' },
  team: { to: '/settings', area: 'admin' },
};
const startStep = (key, me) => {
  if (key === 'event') return eventsOn(me) && hasArea(me, 'events') ? { to: '/gatherings?new=1', area: 'events' } : { to: '/shifts?add=1', area: 'shifts' };
  return START_STEPS[key] ?? null;
};
const mayStart = (step, me) => hasArea(me, step.area) && (step.area !== 'admin' || me?.role === 'manager');

const num = (n) => (Number(n) || 0).toLocaleString('en-CA');
const DAY = 86_400_000;
const withinDays = (iso, days) => new Date(iso).getTime() - Date.now() < days * DAY;

// Big-number money: whole dollars, compact past $100k so it fits a phone tile.
// (A demo sample abroad: its own symbol.)
const fmtBigMoney = (cents) => {
  const $ = CURRENCIES[moneyCurrency()].symbol;
  const d = Math.round((Number(cents) || 0) / 100);
  if (d >= 1_000_000) return `${$}${(d / 1_000_000).toFixed(d >= 10_000_000 ? 0 : 1)}M`;
  if (d >= 100_000) return `${$}${Math.round(d / 1000)}k`;
  return `${$}${d.toLocaleString('en-CA')}`;
};

// api.js has no DELETE helper; same error contract as apiGet/apiPost.
const apiDelete = async (path) => {
  const res = await fetch(at(`/api${path}`), { method: 'DELETE', credentials: 'same-origin' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error || `request failed (${res.status})`);
  return body;
};

function useToast() {
  const [msg, setMsg] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Long enough to read: a long message (the sample clear's) stays longer.
  const show = (text) => {
    clearTimeout(timer.current);
    setMsg(text);
    timer.current = setTimeout(() => setMsg(null), Math.min(20000, 6000 + 50 * String(text || '').length));
  };
  const clear = () => { clearTimeout(timer.current); setMsg(null); };
  return { msg, show, clear };
}

const Chevron = () => <span className="today-chev" aria-hidden="true">›</span>;

// ── Sample data (managers, empty campaign) ──
function SampleCard({ onToast }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [already, setAlready] = useState(false);
  const online = useOnline();

  const load = async () => {
    setBusy(true);
    setError(null);
    setAlready(false);
    try {
      const r = await apiPost('/data/sample');
      await queryClient.invalidateQueries();
      onToast(todayT('today.sample.loaded', { people: r.people ?? 0, signs: r.signs ?? 0, gifts: r.gifts ?? 0 }));
    } catch (e) {
      if (e.status === 409) {
        // The server found sample-tagged people. Refresh; if the brief still
        // doesn't say "loaded", offer the clear right here.
        await queryClient.invalidateQueries();
        setAlready(true);
      } else {
        setError(todayT('today.sample.loadFailed', { why: e.message }));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card today-sample" aria-label={todayT('today.sample.aria')}>
      <p className="today-sample-lede">{BRAND.sampleLede}</p>
      <div className="today-actions">
        <button type="button" className="btn btn-primary today-tap" onClick={load} disabled={busy || !online}>
          {busy ? todayT('today.loading') : todayT('today.sample.load')}
        </button>
        <Link to="/people/import" className="btn btn-quiet today-tap">{todayT('today.sample.import')}</Link>
      </div>
      {!online && <NeedsSignal>{todayT('today.needsSignal')}</NeedsSignal>}
      {error && <p className="error" role="alert">{error}</p>}
      {already && (
        <>
          <p className="error" role="alert">{todayT('today.sample.already')}</p>
          <SampleClear onToast={onToast} onCleared={() => setAlready(false)} />
        </>
      )}
    </section>
  );
}

// The quiet line at the top while the sample is in. Clearing it lives under
// "More" (managers).
function SampleLine({ desk }) {
  return <p className="today-sample-line">{desk ? todayT('today.sample.lineDesk') : todayT('today.sample.lineField')}</p>;
}

// "Clear sample data" → "Remove all sample data? · Clear it · Keep it", in place.
function SampleClear({ onToast, onCleared }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const online = useOnline();
  // Keep focus where the hand is: on "Keep it" when the question opens, back
  // on the link when it closes.
  const keepRef = useRef(null);
  const openRef = useRef(null);
  const wasConfirming = useRef(false);
  useEffect(() => {
    if (confirming) keepRef.current?.focus();
    else if (wasConfirming.current) openRef.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  const clear = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await apiDelete('/data/sample');
      await queryClient.invalidateQueries();
      setConfirming(false);
      onCleared?.();
      // The server says exactly what went and what stayed (and why): verbatim.
      const said = typeof r?.message === 'string' && r.message.trim() ? r.message.trim() : null;
      onToast(said || (r.cleared ? todayT('today.sample.clearedPeople', { count: r.cleared }) : todayT('today.sample.cleared')));
    } catch (e) {
      setError(todayT('today.sample.clearFailed', { why: e.message }));
    } finally {
      setBusy(false);
    }
  };

  if (!confirming) {
    return (
      <div className="today-actions today-sample-clear">
        <button type="button" ref={openRef} className="btn today-tap" onClick={() => setConfirming(true)} disabled={!online}>
          {todayT('today.sample.clear')}
        </button>
        {!online && <NeedsSignal>{todayT('today.needsSignal')}</NeedsSignal>}
      </div>
    );
  }
  return (
    <div className="today-confirm" role="group" aria-label={todayT('today.sample.clear')}
      onKeyDown={(e) => { if (e.key === 'Escape' && !busy) setConfirming(false); }}>
      <p>{todayT('today.sample.ask')}</p>
      <div className="today-actions">
        <button type="button" className="btn today-tap today-danger" onClick={clear} disabled={busy || !online}>
          {busy ? todayT('today.sample.clearing') : todayT('today.sample.clearIt')}
        </button>
        <button type="button" ref={keepRef} className="btn btn-quiet today-tap" onClick={() => setConfirming(false)} disabled={busy}>
          {todayT('today.sample.keepIt')}
        </button>
      </div>
      {!online && <NeedsSignal>{todayT('today.needsSignal')}</NeedsSignal>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

// ── Support picture: bands from the doorstep scale ──
const BANDS = [
  { band: 'support', word: 'today.band.support' },
  { band: 'undecided', word: 'today.band.undecided' },
  { band: 'opposed', word: 'today.band.opposed' },
];

// The campaign's scale (its words and "Voting for?" list): every code it
// has, those off the list too, in list order — then any it doesn't know.
function supportPicture(scale, ratings) {
  const counts = { support: 0, undecided: 0, opposed: 0 };
  const variants = [];
  const codes = allCodes(scale);
  for (const code of [...codes, ...Object.keys(ratings || {}).filter((c) => !codes.includes(c))]) {
    const n = Number(ratings?.[code]) || 0;
    const band = bandOf(code);
    if (!band) continue;
    counts[band] += n;
    if (band === 'opposed' && n > 0) variants.push({ code, label: ratingByCode(scale, code)?.label, who: ratingWho(scale, code), n });
  }
  // Opposed, by who they back: biggest first, "Not sure" (plain 4) last.
  variants.sort((a, b) => (a.code === '4') - (b.code === '4') || b.n - a.n);
  const total = counts.support + counts.undecided + counts.opposed;
  const pct = (n) => (total ? Math.round((n / total) * 100) : 0);
  return { counts, variants, total, pct };
}

function SupportBar({ pic, size }) {
  const { counts, total, pct } = pic;
  if (!total) return null;
  const summary = BANDS.map((b) => todayT('today.support.item', { label: todayT(b.word), count: counts[b.band], pct: pct(counts[b.band]) })).join(', ');
  return (
    <span className={`today-bar${size === 'small' ? ' is-small' : ''}`} role="img" aria-label={summary}>
      {BANDS.filter((b) => counts[b.band] > 0).map((b) => (
        <span key={b.band} data-band={b.band} style={{ flex: `${counts[b.band]} 1 0` }} />
      ))}
    </span>
  );
}

// Where supporters stand against the win number (brief.goal, Path to win's
// numbers): above the support picture, for whoever may open Path to win.
function GoalLines({ goal }) {
  if (!goal) return null;
  if (goal.unavailable) return <p className="today-goal">{todayT('today.goal.unavailable')}</p>;
  if (!goal.set) {
    return goal.can_set ? (
      <p className="today-goal">{todayT('today.goal.none', { link: <Link key="link" to="/path-to-win" className="today-goal__set">{todayT('today.goal.setLink')}</Link> })}</p>
    ) : null;
  }
  const days = Number(goal.days_left) || 0;
  return (
    <div className="today-goal">
      <p>
        {todayT('today.goal.line', {
          label: <strong key="label">{todayT('today.goal.label', { label: goal.label })}</strong>,
          supporters: num(goal.supporters),
          needed: num(goal.needed),
          rest: goal.still > 0 ? todayT('today.goal.toGo', { count: num(goal.still) }) : todayT('today.goal.reached'),
        })}
      </p>
      {days > 0 && (
        <p>{goal.still > 0 && goal.per_week_needed != null
          ? todayT('today.goal.daysWeek', { n: days, count: num(days), week: num(goal.per_week_needed) })
          : todayT('today.goal.days', { n: days, count: num(days) })}</p>
      )}
      {goal.others > 0 && <p className="muted">{todayT('today.goal.others', { n: Number(goal.others), count: num(goal.others) })}</p>}
    </div>
  );
}

function SupportDetail({ pic, id, goal, map }) {
  const { counts, variants, total, pct } = pic;
  const showVariants = variants.some((v) => v.code !== '4');
  return (
    <section className="card today-support" id={id} aria-label={todayT('today.support.aria')}>
      <GoalLines goal={goal} />
      {total === 0 ? (
        <p className="today-empty">{todayT('today.support.none')}</p>
      ) : (
        <>
          <SupportBar pic={pic} />
          <ul className="today-legend">
            {BANDS.map((b) => (
              <li key={b.band}>
                <span className="sw" data-band={b.band} aria-hidden="true" />
                {todayT(b.word)} <span className="mono">{num(counts[b.band])}</span>
                <span className="mono pct">{pct(counts[b.band])}%</span>
              </li>
            ))}
          </ul>
          {showVariants && (
            <ul className="today-variants" aria-label={todayT('today.support.variants')}>
              {variants.map((v) => (
                <li key={v.code} title={v.label}>{v.who} <span className="mono">{num(v.n)}</span></li>
              ))}
            </ul>
          )}
        </>
      )}
      <div className="today-support-foot">
        <span className="mono muted">{todayT('today.support.rated', { count: num(total) })}</span>
        <span className="today-support-links">
          {map && <Link to="/map" className="today-more-link">{todayT('today.support.map')} <Chevron /></Link>}
          {goal && <Link to="/path-to-win" className="today-more-link">{todayT('today.support.path')} <Chevron /></Link>}
        </span>
      </div>
    </section>
  );
}

// ── Desk: the three big numbers ──
function Numbers({ b, pic, me }) {
  const [params, setParams] = useSearchParams();
  const open = params.get('support') === '1';
  const detailId = useId();
  const toggle = () => {
    const next = new URLSearchParams(params);
    if (open) next.delete('support'); else next.set('support', '1');
    setParams(next, { replace: true });
  };
  const doors = Number(b.field?.doors) || 0;
  // Supporters: the scale's 1s and 2s (Path to win's rule), against the win
  // number when one is set and this person may see it (brief.goal).
  const supporters = (Number(b.ratings?.['1']) || 0) + (Number(b.ratings?.['2']) || 0);
  const goal = b.goal?.set ? b.goal : null;
  const big = goal || pic.total ? num(goal ? goal.supporters : supporters) : '—';
  const label = goal ? todayT('today.nums.supportersOf', { count: big, needed: num(goal.needed) })
    : pic.total ? todayT('today.nums.supportersAria', { count: big }) : todayT('today.nums.supportersNone');
  return (
    <>
      {/* Same shape as the rows: › goes to a screen, + opens here. */}
      <div className="today-nums">
        {/* A tile goes to its screen only for someone who may open it. */}
        {hasArea(me, 'map') ? (
          <Link to="/map" className="today-num">
            <span className="today-num__n">{num(doors)}</span>
            <span className="today-num__label">{todayT('today.nums.doors')}<span className="today-num__go" aria-hidden="true">›</span></span>
          </Link>
        ) : (
          <div className="today-num today-num--plain">
            <span className="today-num__n">{num(doors)}</span>
            <span className="today-num__label">{todayT('today.nums.doors')}</span>
          </div>
        )}
        <button type="button" className="today-num" aria-expanded={open} aria-controls={detailId} onClick={toggle} aria-label={label}>
          <span className="today-num__n">{big}</span>
          {goal && (
            <>
              <span className="today-progress today-num__bar" aria-hidden="true"><span style={{ width: `${Math.min(100, Math.max(0, Number(goal.pct) || 0))}%` }} /></span>
              <span className="today-num__sub">{todayT('today.nums.ofNeeded', { needed: num(goal.needed) })}</span>
            </>
          )}
          <span className="today-num__label">{todayT('today.nums.supporters')}<span className="today-num__plus" aria-hidden="true" /></span>
        </button>
        {b.money && hasArea(me, 'money') && (
          <Link to="/money" className="today-num" aria-label={todayT('today.nums.raisedAria', { amount: fmtMoney(b.money.totalCents) })}>
            <span className="today-num__n">{fmtBigMoney(b.money.totalCents)}</span>
            <span className="today-num__label">{todayT('today.nums.raised')}<span className="today-num__go" aria-hidden="true">›</span></span>
          </Link>
        )}
      </div>
      {open && <SupportDetail pic={pic} id={detailId} goal={b.goal} map={hasArea(me, 'map')} />}
    </>
  );
}

// ── Desk: Needs you ──
// Every row is a tap to the screen where it's dealt with (no rows that open
// in place). Name first, the amount on the right — as on Money. The only
// reason a gift is flagged is the contribution limit (server/lib/gifts.js),
// so it says so in plain words — the same label as Money.
const overLimit = () => todayT('today.needs.overLimit');
// People who signed up on the public volunteer form (/v/…) carry this tag
// until someone follows up (server/routes/public.js).
const PROSPECT_TAG = 'volunteer-prospect';
const PROSPECT_MAX = 100;

function LinkRow({ to, state, main, chip, chipCls = 'chip', end, title }) {
  return (
    <li className="today-need">
      <Link to={to} state={state} className="today-row" title={title}>
        <span className="today-row__main">{main}</span>
        {chip && <span className={chipCls}>{chip}</span>}
        {end && <span className="today-row__end mono">{end}</span>}
        <Chevron />
      </Link>
    </li>
  );
}

// A screen opened from here says so on its back link ("← Today").
const fromToday = () => ({ from: { to: '/', label: todayT('today.back') } });

// Letters to the editor (ext/letters): always there for a writer, with
// the campaign's replies they haven't read (brief.letters).
function LettersRow({ b }) {
  const n = Number(b.letters?.unseen) || 0;
  return <LinkRow to="/letters" main={n > 0 ? todayT('today.letters.replies', { n, count: B(n) }) : todayT('today.letters.row')} />;
}

// "Where to vote" (VG): the first row while the voter guide is published
// and not over, on a GOTV day or with the first voting day two weeks off.
// Reading it here also keeps the guide on the phone for when signal drops.
function useGuideOut() {
  const g = useGuide({ side: true }).data;
  if (!g || g.status === 'not_out' || !g.times) return null;
  const now = guideNow(g);
  const st = guideState(g.times, now, g.places);
  if (st.state === 'not_out' || st.state === 'over') return null;
  return { g, now };
}
function VoteInfoRow({ b }) {
  const out = useGuideOut();
  if (!out) return null;
  if (!b.voted?.on && !guideSoon(out.g, out.now)) return null;
  return <LinkRow to="/vote-info" state={fromToday()} main={todayT('today.vote.where')} />;
}
// On a voting day the same tap sits in the GOTV card, above the map.
function GotvVoteLink() {
  return useGuideOut() ? <Link to="/vote-info" state={fromToday()} className="btn today-gotv__btn">{todayT('today.vote.where')}</Link> : null;
}

// ── GOTV mode (ext/voted): on by hand, or by itself on an advance-voting day
// and election day. The day's one job, for everyone: the supporters who
// haven't voted yet — call them, or find their doors.
const GOTV_CALLS = '/calls?rating=1,2&voted=no';
function GotvCard({ v }) {
  const mode = useVotedMode();
  const left = Math.max(0, (Number(v.supporters) || 0) - (Number(v.supporters_voted) || 0));
  const pct = v.supporters ? Math.min(100, Math.round((v.supporters_voted / v.supporters) * 100)) : 0;
  const day = v.voting_day === 'election' ? todayT('today.gotv.election') : v.voting_day === 'advance' ? todayT('today.gotv.advance') : todayT('today.gotv.plain');
  // Kept to their own turfs and phone bank, with neither (ext/voted scope).
  const noList = mode?.status?.has_list === false;
  return (
    <section className="today-gotv" aria-label={todayT('today.gotv.aria')}>
      <span className="eyebrow">{todayT('today.gotv.eyebrow', { day })}</span>
      {mode?.practice && <span className="chip gv-practice">{todayT('today.gotv.practice')}</span>}
      {noList && <p className="today-gotv__n">{todayT('today.gotv.noList')}</p>}
      <p className="today-gotv__n">
        {todayT(left > 0 ? 'today.gotv.votedLeft' : 'today.gotv.voted', {
          voted: <strong key="voted" className="mono">{num(v.supporters_voted)}</strong>,
          supporters: num(v.supporters),
          left: <strong key="left" className="mono">{num(left)}</strong>,
        })}
      </p>
      <span className="today-progress today-gotv__bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
      <div className="today-gotv__acts">
        <Link to={GOTV_CALLS} className="btn today-gotv__btn">{todayT('today.gotv.call')} <span aria-hidden="true">→</span></Link>
        <Link to="/map?show=gotv" className="btn today-gotv__btn">{todayT('today.gotv.map')}</Link>
        <GotvVoteLink />
      </div>
    </section>
  );
}

// "5 spots left" — the same words as the Shifts screen.
const spotsLeft = (n) => todayT('today.spots', { n, count: n });

function NeedsYou({ b, me }) {
  // New volunteers from the public form. Under ['persons'], so the People
  // screen's edits (taking the tag off) refresh the count.
  const prospects = useQuery({
    queryKey: ['persons', 'prospects'],
    queryFn: () => apiGet(`/persons?tag=${PROSPECT_TAG}&limit=${PROSPECT_MAX}`),
  });
  const newVols = prospects.data?.persons?.length ?? 0;
  // Drafts waiting for a manager's yes (ext/drafts, the Decide screen).
  // Under ['drafts'], so a decision made there refreshes the count.
  const toDecide = useQuery({
    queryKey: ['drafts', 'pending', 'count'],
    queryFn: () => apiGet('/drafts?status=pending'),
    enabled: me?.role === 'manager',
  }).data?.drafts?.length ?? 0;
  const followups = useFollowupCount(); // ladder follow-ups for staff
  const requests = useRequestsCount(); // asked for at the doors (ext/requests)
  // Letters and op-eds volunteers sent in (ext/letters): the desk's, with Media.
  const letters = useLettersCount(hasArea(me, 'media'));
  // Texts waiting to be read: replies to yours, and numbers that wrote in.
  const newTexts = Number(useTextingStatus(me).data?.unread) || 0;
  // Each row only for someone who may open its screen (the server sends
  // none of these without the area; this keeps an older brief honest too).
  const flagged = hasArea(me, 'money') ? (b.flagged ?? []) : [];
  // Shifts in the next week short of the people they want: by their target
  // (which never turns anyone away), or by their limit on an older shift —
  // the server's list (brief.shortShifts). An older server sends none: then
  // the limit alone, from the next shifts.
  const shortShifts = (b.shortShifts ?? (b.shifts ?? [])
    .filter((s) => s.capacity && (Number(s.filled) || 0) < s.capacity && withinDays(s.starts_at, 7))
    .map((s) => ({ ...s, short: s.capacity - (Number(s.filled) || 0) })))
    .slice(0, 2)
    .filter(() => hasArea(me, 'shifts'));
  const tz = zoneOf(me);
  const signs = hasArea(me, 'signs') ? Number(b.signs?.requested) || 0 : 0;
  const shownFlags = flagged.length > 3 ? flagged.slice(0, 2) : flagged;
  const moreFlags = flagged.length - shownFlags.length;
  // Email not set up: the managers' to-do (Settings → Services). Texting is
  // optional — a campaign that never texts is never asked to.
  // On the demo nothing is ever connected: one plain line instead, never a
  // way to the hosting's settings (demo.js demoServer).
  const emailOff = me?.role === 'manager' && Boolean(b.providers) && !b.providers.email;
  const connectEmail = emailOff && !demoServer(me);
  const demoOff = emailOff && demoServer(me);
  // People who moved, waiting for a new address (ext/moves: People holders).
  const moved = Number(b.moved?.open) || 0;
  // The campaign's replies to letters this person wrote (brief.letters).
  const replies = Number(b.letters?.unseen) || 0;
  // "Authorized by …" (components/Authorized.jsx): amber within 14 days of
  // the date it is needed from, red on and after it, while it is missing or
  // has no way to reach the agent; the automatic sends that went without
  // it, and the test copies someone chose to send without it. Nothing at
  // all while no date is typed.
  const auth = useAuthorized().data;
  const authWarn = auth?.warn || null;
  const autoMissing = authWarn?.level === 'due' ? Number(auth.automaticMissing) || 0 : 0;
  const testsMissing = authWarn?.level === 'due' ? Number(auth.testsMissing) || 0 : 0;
  const empty = !flagged.length && !newVols && !shortShifts.length && !signs && !followups.n && !newTexts && !requests.n && !letters.n
    && !connectEmail && !demoOff && !moved && !replies && !authWarn && !toDecide;

  return (
    <section className="today-section" aria-labelledby="today-needs-h">
      <h2 className="today-h" id="today-needs-h">{todayT('today.needs.title')}</h2>
      {(b.serverWarnings ?? []).map((w) => <p key={w} className="banner today-warning" role="alert">{w}</p>)}
      {empty ? (
        // Don't say "All caught up" before the volunteer count is in.
        prospects.isPending || followups.pending || requests.pending || letters.pending ? <p className="today-empty" aria-hidden="true">&nbsp;</p> : <p className="today-empty">{todayT('today.needs.caught')}</p>
      ) : (
        <ul className="today-rows">
          {shownFlags.map((g) => (
            <LinkRow key={g.id} to={`/money?gift=${encodeURIComponent(g.id)}`} title={g.flag_reason || undefined}
              main={g.donor} chip={overLimit()} chipCls="chip chip-warn" end={fmtMoney(g.amount_cents)} />
          ))}
          {moreFlags > 0 && (
            <LinkRow to="/money" main={todayT('today.needs.moreGifts', { n: moreFlags, count: B(moreFlags) })}
              chip={overLimit()} chipCls="chip chip-warn" />
          )}
          {toDecide > 0 && (
            <LinkRow to="/decide" main={<><strong className="mono">{num(toDecide)}</strong> {decideT('decide.today', { n: toDecide })}</>} />
          )}
          {newVols > 0 && (
            <LinkRow to={`/people?tag=${PROSPECT_TAG}`}
              main={todayT('today.needs.volunteers', { n: newVols, count: B(newVols >= PROSPECT_MAX ? `${PROSPECT_MAX}+` : newVols) })} />
          )}
          {shortShifts.map((s) => (
            <WhenRow key={s.id} to={`/shifts/${s.id}`} title={s.title} when={s.starts_at} tz={tz} warn
              extra={s.need ? todayT(s.short === 1 ? 'today.needs.shortOne' : 'today.needs.short', { filled: Number(s.filled) || 0, need: s.need, short: s.short }) : spotsLeft(s.short)} />
          ))}
          {signs > 0 && (
            <LinkRow to="/signs" main={todayT('today.needs.signs', { n: signs, count: B(signs) })} />
          )}
          {followups.n > 0 && (
            <LinkRow to="/follow-ups" state={fromToday()} main={todayT('today.needs.followups', { n: followups.n, count: B(followups.n) })}
              chip={followups.overdue > 0 ? todayT('today.needs.overdue', { count: followups.overdue }) : null} chipCls="chip chip-danger" />
          )}
          {letters.n > 0 && (
            <LinkRow to="/media/letters" state={fromToday()} main={todayT('today.needs.letters', { n: letters.n, count: B(letters.n) })} />
          )}
          {replies > 0 && (
            <LinkRow to="/letters" main={todayT('today.needs.replies', { n: replies, count: B(num(replies)) })} />
          )}
          {requests.n > 0 && (
            <LinkRow to="/requests" state={fromToday()} main={todayT('today.needs.requests', { n: requests.n, count: B(requests.n) })} />
          )}
          {newTexts > 0 && (
            <LinkRow to="/inbox" state={fromToday()} main={todayT('today.needs.texts', { n: newTexts, count: B(newTexts) })} />
          )}
          {moved > 0 && (
            <LinkRow to="/people?moved=open" main={todayT('today.needs.moved', { n: moved, count: B(num(moved)) })} />
          )}
          {connectEmail && <LinkRow to="/settings/services" main={todayT('today.needs.email')} />}
          {demoOff && <li className="today-need"><span className="today-row today-row--plain"><span className="today-row__main muted">{demoT('demo.services.offShort')}</span></span></li>}
          {authWarn && (
            <LinkRow to="/website/settings#wb-s-agent"
              main={authWarn.gap === 'missing'
                ? todayT('today.needs.authMissing', { day: dayWords(authWarn.from) })
                : todayT('today.needs.authReach', { day: dayWords(authWarn.from) })}
              chip={authWarn.level === 'due' ? (authWarn.gap === 'missing' ? todayT('today.needs.chipMissing') : todayT('today.needs.chipNotComplete')) : todayT('today.needs.chipAdd')}
              chipCls={`chip ${authWarn.level === 'due' ? 'chip-danger' : 'chip-warn'}`} />
          )}
          {autoMissing > 0 && (
            <LinkRow to="/website/settings#wb-s-agent"
              main={todayT('today.needs.autoMissing', { n: autoMissing, count: B(num(autoMissing)), day: dayWords(authWarn.from) })}
              chip={todayT('today.needs.chipMissing')} chipCls="chip chip-danger" />
          )}
          {testsMissing > 0 && (
            <LinkRow to="/website/settings#wb-s-agent"
              main={todayT('today.needs.testsMissing', { n: testsMissing, count: B(num(testsMissing)), day: dayWords(authWarn.from) })}
              chip={todayT('today.needs.chipMissing')} chipCls="chip chip-danger" />
          )}
        </ul>
      )}
      {/* Visits base.win support asked for, waiting for a manager's answer (ext/operator brief.js). */}
      {(b.supportAsks ?? []).length > 0 && (
        <ul className="op-visits" aria-label={supportT('support.today.list')}>
          {b.supportAsks.map((v) => (
            <li key={v.id}><Link to="/settings/members">{supportT('support.today.ask', { reason: v.reason })}</Link></li>
          ))}
        </ul>
      )}
      {/* base.win support's visits this week (ext/operator brief.js), managers only. */}
      {(b.supportVisits ?? []).length > 0 && (
        <ul className="op-visits" aria-label={todayT('today.needs.visits')}>
          {b.supportVisits.map((v) => (
            <li key={v.at}>{todayT('today.needs.visit', { day: fmtIn(v.at, tz, { weekday: 'short' }), time: clockText(v.at, tz) })}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ── Coming up: one line each ──
// Two-line row: a small kicker, the title, the time. `fill` is a short plain
// count on the right ("12 going"); `extra` rides on the time line ("5 spots
// left", amber when `warn`) so a long title keeps the full width. Never a
// bare "3/8". The time is the campaign's (components/shiftTime.js).
function WhenRow({ to, kicker, title, when, tz, fill, extra, warn }) {
  return (
    <li className="today-need">
      <Link to={to} className="today-row">
        <span className="today-row__main">
          {kicker && <span className="today-row__kicker">{kicker}</span>}
          <span className="today-row__title">{title}</span>
          <span className="today-row__when">
            {whenText(when, tz)}
            {extra && <> · <span className={`today-row__extra${warn ? ' is-warn' : ''}`}>{extra}</span></>}
          </span>
        </span>
        {fill && <span className="today-fill mono">{fill}</span>}
        <Chevron />
      </Link>
    </li>
  );
}

// Desk: the campaign's next shift. Short shifts are already in "Needs you",
// so this is just what and when.
function ShiftRow({ shift, tz }) {
  if (!shift) return <LinkRow to="/shifts?add=1" main={<span className="muted">{todayT('today.shift.none')}</span>} chip={todayT('today.shift.plan')} />;
  return <WhenRow to={`/shifts/${shift.id}`} kicker={todayT('today.shift.next')} title={shift.title} when={shift.starts_at} tz={tz} />;
}

// ── Volunteer: which shifts am I on? ──
// GET /api/shifts marks each shift the caller is on (s.mine: their own
// supporter record, matched by login email, holds an active spot) — the same
// query (and key) as the Shifts screen. Only an older server leaves it out;
// then this falls back to finding their own record by email and reading its
// shifts.
const byStart = (a, b) => new Date(a.starts_at) - new Date(b.starts_at);
function useMyNextShift(me) {
  const shiftsQ = useQuery({ queryKey: ['shifts'], queryFn: () => apiGet('/shifts') });
  const rows = shiftsQ.data?.shifts;
  const marked = Array.isArray(rows) && rows.every((s) => typeof s.mine === 'boolean');
  const legacy = shiftsQ.isError || (shiftsQ.isSuccess && !marked);

  const email = String(me?.user?.email || '').trim().toLowerCase();
  const search = useQuery({
    queryKey: ['persons', 'search', email],
    queryFn: () => apiGet(`/persons?q=${encodeURIComponent(email)}&limit=8`),
    enabled: legacy && !!email,
  });
  const self = (search.data?.persons ?? []).find((p) => String(p.email || '').toLowerCase() === email);
  const person = useQuery({
    queryKey: ['person', self?.id],
    queryFn: () => apiGet(`/persons/${self.id}`),
    enabled: legacy && !!self,
  });

  const now = Date.now();
  const upcoming = (s) => new Date(s.starts_at).getTime() >= now;
  if (!legacy) {
    const next = shiftsQ.isSuccess ? (rows.filter((s) => s.mine && upcoming(s)).sort(byStart)[0] ?? null) : null;
    return { ready: shiftsQ.isSuccess, next };
  }
  const ready = !email || search.isError || (search.isSuccess && (!self || !person.isPending));
  const next = (person.data?.shifts ?? [])
    .filter((a) => a.status !== 'declined' && upcoming(a))
    .sort(byStart)[0] ?? null;
  return { ready, next };
}

// One line: the shift they're booked on — or, if none, the next shift that
// still needs people ("5 spots left" → that shift, where "Join" is). Never
// someone else's shift dressed up as theirs.
function VolunteerShiftRow({ shifts, me, turfs }) {
  const { ready, next } = useMyNextShift(me);
  const tz = zoneOf(me);
  if (!ready) return <li className="today-need today-row--wait" aria-hidden="true" />;
  // The shift's walk lists (brief.shiftTurfs): "Saturday canvass · Newton block".
  const names = (s) => turfNames(turfs?.[s.id] || []);
  if (next) {
    // Their own hours when they're doing only part of it (shared/shifthours.js).
    return <WhenRow to={`/shifts/${next.id}`} kicker={todayT('today.shift.yours')} title={next.title} when={hoursOf(next, next).starts_at} tz={tz} extra={names(next) || undefined} />;
  }
  const open = shifts.find((s) => !s.capacity || (Number(s.filled) || 0) < s.capacity);
  if (!open) return <LinkRow to="/shifts" main={<span className="muted">{todayT('today.shift.noOpen')}</span>} />;
  const left = open.capacity ? open.capacity - (Number(open.filled) || 0) : 0;
  return (
    <WhenRow to={`/shifts/${open.id}`} kicker={todayT('today.shift.open')} title={open.title} when={open.starts_at} tz={tz}
      extra={[left ? spotsLeft(left) : null, names(open)].filter(Boolean).join(' · ') || null} />
  );
}

// ── Getting started: only the steps left, only while the campaign is new ──
// (For a campaign made at base.win/start, `me` is given: every step it was
// sent, the done ones marked, each going where startStep says.)
function GettingStarted({ steps, role, navigate, me = null }) {
  return (
    <section className="card today-steps" aria-labelledby="today-steps-h">
      <h2 className="today-h" id="today-steps-h">{todayT('today.steps.title')}</h2>
      <ul className="today-rows">
        {steps.map((s) => {
          const start = me ? startStep(s.key, me) : null;
          const to = me ? start?.to : STEP_ROUTES[s.key];
          const can = me ? !!start && mayStart(start, me) : (STEP_ROLES[s.key] ?? []).includes(role);
          return (
            <li key={s.key} className="today-step">
              <span>{s.label}</span>
              {s.done
                ? <span className="muted today-step-who">{todayT('today.steps.done')} <span aria-hidden="true">✓</span></span>
                : can
                  ? <button type="button" className="btn today-tap" onClick={() => navigate(to)}>{todayT('today.steps.do')}</button>
                  : <span className="muted today-step-who">{todayT('today.steps.manager')}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ── Walk lists (doors left from the shared ['turfs'] cache) ──
function useTurfStats(enabled) {
  const turfsQ = useQuery({ queryKey: ['turfs'], queryFn: () => apiGet('/turfs'), enabled });
  return Object.fromEntries((turfsQ.data?.turfs ?? []).map((t) => [t.id, t]));
}
// Every walk list knocked: each has 0 doors left (and there were doors).
const allTurfsDone = (turfs, statsById) => {
  if (!turfs.length) return false;
  const ds = turfs.map((t) => doorsLeft(statsById[t.id]));
  return ds.every((d) => d && d.left === 0) && ds.some((d) => d.doors > 0);
};
const doorsLeft = (stats) => {
  if (!stats) return null;
  const doors = Number(stats.doors) || 0;
  const done = Math.min(doors, Number(stats.doorsDone) || 0);
  // again: doors to try again in the open pass (ext/passes) — still in "left".
  return { doors, done, left: doors - done, pct: doors ? Math.round((done / doors) * 100) : 0, again: Number(stats.doorsAgain) || 0 };
};
// The map window's row: "North block · 1,204 doors left".
const leftLabel = (d) => {
  if (!d) return null;
  if (d.doors === 0) return todayT('today.turf.noDoors');
  if (d.left === 0) return todayT('today.turf.done');
  const left = todayT('today.turf.left', { n: d.left, count: d.left });
  return d.again > 0 ? todayT('today.turf.again', { left, count: d.again }) : left;
};

function TurfRows({ turfs, statsById }) {
  return (
    <ul className="today-rows">
      {turfs.map((t) => (
        <LinkRow key={t.id} to={`/turfs/${t.id}`} main={t.name} chip={leftLabel(doorsLeft(statsById[t.id]))} />
      ))}
    </ul>
  );
}

// ── No signal: the walk list kept on this phone ──
// Turfs.jsx keeps each walk list it loads (key below, one day, wiped on sign
// out) so /turfs/:id opens with no signal. With the brief offline, Today
// reads those keys to send "Start canvassing" to the most recently loaded
// one — never to an empty map. Read only; Turfs.jsx owns the format.
const FIELD_CACHE = `${NS}field:v1:`;
const FIELD_TTL = 24 * 3600 * 1000;
function cachedWalkList(me) {
  if (!me?.user?.id || !me?.workspace?.id) return null;
  const prefix = `${FIELD_CACHE}${me.workspace.id}:${me.user.id}:walk:`;
  let best = null;
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const v = JSON.parse(localStorage.getItem(k) || 'null');
      if (!v?.data?.turf || !(Date.now() - v.at < FIELD_TTL)) continue;
      if (!best || v.at > best.at) best = { id: k.slice(prefix.length), at: v.at, name: v.data.turf.name };
    }
  } catch { return null; }
  return best;
}

function NoSignalToday({ me }) {
  const field = me.role === 'volunteer';
  const walk = field ? cachedWalkList(me) : null;
  return (
    <div className={`today${field ? ' today--field' : ''}`}>
      <span className="eyebrow">{greeting()}</span>
      <h1>{me.workspace.name}</h1>
      <p className="today-offline" role="status">
        {walk ? todayT('today.offline.walk') : todayT('today.offline.later')}
      </p>
      {field && (
        <section className="today-go" aria-label={todayT('today.canvass.aria')}>
          <Link to={walk ? `/turfs/${walk.id}` : '/turfs'} className="btn btn-primary today-start">
            {todayT('today.canvass.start')} <span aria-hidden="true">→</span>
          </Link>
          {walk?.name && <p className="today-go__meta"><span className="today-go__turf">{walk.name}</span></p>}
        </section>
      )}
    </div>
  );
}

// ── Desk: Go to ──
// The places used every day, one tap each (commands.js QUICK, cut to six by
// this person's areas), and one button that opens the search for every
// other place and every person (the header's command bar, CommandBar.jsx).
function GoTo({ me, nav, b }) {
  const places = quickFor(me, nav ?? [], b);
  return (
    <section className="today-section today-goto" aria-labelledby="today-goto-h">
      <h2 className="today-h" id="today-goto-h">{todayT('today.goto.title')}</h2>
      {places.length > 0 && (
        <ul className="today-goto__grid">
          {places.map((p) => (
            <li key={p.to}>
              <Link to={p.to} className="today-goto__i"><span>{p.label}</span><Chevron /></Link>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn today-goto__search" aria-haspopup="dialog"
        onClick={() => window.dispatchEvent(new Event('base:search'))}>
        {todayT('today.goto.all')}
      </button>
    </section>
  );
}

// Quiet disclosure at the bottom. Its contents aren't rendered until opened.
function More({ children }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className="today-morebox">
      <button type="button" className="today-morebox__toggle disclose" aria-expanded={open} aria-controls={id}
        onClick={() => setOpen((v) => !v)}>
        {todayT('today.more')}
      </button>
      {open && <div className="today-morebox__body" id={id}>{children}</div>}
    </section>
  );
}

// "You 6 · Team 38 doors this week": their own count first, then everyone's
// (the brief's field.mine and field). The noun follows the team number
// (many: its plural when adding an s won't do — "doors lit").
function MineLine({ you, team, what, small }) {
  const t = Number(team) || 0;
  return (
    <p className={`today-mine${small ? ' is-small' : ''}`}>
      <span className="today-mine__pair">{todayT('today.mine.you')} <strong className="today-mine__n">{num(you)}</strong></span>
      <span className="today-mine__dot"> · </span>
      <span className="today-mine__pair">{todayT('today.mine.team')} <strong className="today-mine__n">{num(t)}</strong></span>
      {' '}<span className="today-mine__what">{todayT(`today.mine.${what}`, { n: t })}</span>
    </p>
  );
}

// ── Volunteer Today ──
function VolunteerToday({ b, me }) {
  const myTurfs = b.myTurfs ?? [];
  const statsById = useTurfStats(myTurfs.length > 0);
  // Start where there are doors left; otherwise the first turf; else the map.
  // Every walk list done: the one button turns to the phones.
  const done = allTurfsDone(myTurfs, statsById);
  const firstOpen = myTurfs.find((t) => (doorsLeft(statsById[t.id])?.left ?? 1) > 0) ?? myTurfs[0];
  const d = firstOpen ? doorsLeft(statsById[firstOpen.id]) : null;
  const others = done ? myTurfs : myTurfs.filter((t) => t !== firstOpen);
  const f = b.field ?? {};
  const mine = f.mine ?? {};
  const signs = Number(b.signs?.requested) || 0;
  const replies = Number(useTextingStatus(me).data?.unread) || 0; // replies to their texts
  // GOTV active for them (On, or Practice and they practise), and on duty at a voting place.
  const vm = useVotedMode();
  const duty = vm.on ? vm.status?.on_duty : null;
  const unsentNames = gotvNoteCount(me);

  return (
    <div className="today today--field">
      <span className="eyebrow">{greeting()}</span>
      <h1>{me.workspace.name}</h1>
      {b.sampleLoaded && <SampleLine />}
      {vm.on && b.voted && <GotvCard v={b.voted} />}
      {/* The people they're to reach within the day (speed to lead). */}
      <FollowupsToday me={me} />

      {duty ? (
        <>
          {/* On duty: entering names is the day's one job (the one primary);
              their canvass stays one quiet tap under it. */}
          <section className="today-go" aria-label={todayT('today.duty.aria')}>
            <Link to="/gotv" className="btn btn-primary today-start">{todayT('today.duty.enter')} <span aria-hidden="true">→</span></Link>
            <p className="today-go__meta"><span className="today-go__turf">{duty.place?.name || todayT('today.duty.pick')}</span></p>
          </section>
          {unsentNames > 0 && <ul className="today-rows"><LinkRow to="/gotv" main={todayT('today.duty.unsent', { n: unsentNames, count: unsentNames })} /></ul>}
          {firstOpen && (
            <ul className="today-rows">
              <LinkRow to={`/turfs/${firstOpen.id}`} main={d ? todayT('today.duty.turfDoors', { name: firstOpen.name, n: d.doors, count: d.doors }) : todayT('today.duty.turf', { name: firstOpen.name })} />
            </ul>
          )}
        </>
      ) : done ? (
        <section className="today-go" aria-label={todayT('today.calls.aria')}>
          <Link to="/calls" className="btn btn-primary today-start">
            {todayT('today.calls.make')} <span aria-hidden="true">→</span>
          </Link>
          {/* Still the way back to the walk list: re-check a door, open a profile. */}
          <Link to={myTurfs.length === 1 ? `/turfs/${myTurfs[0].id}` : '/turfs'} className="today-go__meta today-go__link">
            <span className="today-go__turf">{myTurfs.length === 1 ? myTurfs[0].name : todayT('today.lists.count', { count: myTurfs.length })}</span>
            <span className="today-go__done">{todayT('today.lists.done')} <span aria-hidden="true">✓</span></span>
            <Chevron />
          </Link>
        </section>
      ) : (
        <section className="today-go" aria-label={todayT('today.canvass.aria')}>
          <Link to={firstOpen ? `/turfs/${firstOpen.id}` : '/map'} className="btn btn-primary today-start">
            {/* GOTV mode on (b.voted) is the day's job too, pass or not. */}
            {b.pass?.kind === 'gotv' || b.voted?.on ? todayT('today.canvass.gotv') : todayT('today.canvass.start')} <span aria-hidden="true">→</span>
          </Link>
          {firstOpen ? (
            <div className="today-go__meta">
              <span className="today-go__turf">{firstOpen.name}</span>
              {b.pass && <span className="muted"> · {b.pass.name}</span>}
              {d && <span className="mono">{leftLabel(d)}</span>}
              {d && d.doors > 0 && <span className="today-progress" aria-hidden="true"><span style={{ width: `${d.pct}%` }} /></span>}
            </div>
          ) : (
            <p className="today-go__meta muted">{todayT('today.canvass.none')}</p>
          )}
        </section>
      )}
      {/* Names written at a voting place, still on this phone after the
          day's duty: judged by their own day on Who voted. */}
      {!duty && unsentNames > 0 && <ul className="today-rows"><LinkRow to="/gotv" main={todayT('today.duty.unsent', { n: unsentNames, count: unsentNames })} /></ul>}
      {/* Their walk list on a map that folds away (only with doors left). */}
      {firstOpen && !done && <MapWindow me={me} turfId={firstOpen.id} />}

      {/* The desk asked whether they can take a seat on a short shift (ext/crews). */}
      <CrewAsks me={me} />
      {/* What they logged, since done by someone else (ext/echo). */}
      <Thanks />
      <Echo me={me} />
      {/* The shift they just finished: what they logged on it (ext/blocks). */}
      <ShiftWrap />

      <ul className="today-rows today-next">
        <VoteInfoRow b={b} />
        <VolunteerShiftRow shifts={b.shifts ?? []} me={me} turfs={b.shiftTurfs} />
        {/* The group calendar: their shifts, events, voting days and what the campaign adds for them. */}
        <LinkRow to="/calendar" main={todayT('today.row.calendar')} />
        {signs > 0 && (
          <LinkRow to="/signs" main={todayT('today.needs.signs', { n: signs, count: B(signs) })} />
        )}
        {replies > 0 && (
          <LinkRow to="/inbox" state={fromToday()} main={todayT('today.row.replies', { n: replies, count: B(replies) })} />
        )}
        {/* The people they know (brief.myPeople), to reach in person, by call or text. */}
        <LinkRow to="/mainstreet" main={todayT('today.row.mainstreet')} />
        <LinkRow to="/my-people" state={fromToday()}
          main={b.myPeople ? todayT('today.row.myPeopleCount', { count: B(b.myPeople) }) : todayT('today.row.myPeople')} />
        {/* Posts to share with their own link (brief.share, ext/socials). */}
        {Number(b.share?.kits) > 0 && (
          <LinkRow to="/share" state={fromToday()}
            main={todayT('today.row.share', { n: b.share.kits === 1 ? 1 : 2, count: B(b.share.kits) })} />
        )}
        <LettersRow b={b} />
      </ul>

      <MineLine you={mine.doors} team={f.doors} what="door" />

      {/* The blocks they have had a conversation on (ext/blocks), once the city's blocks are loaded. */}
      <MyTurf />
      <CaptainAsk me={me} />
      <Circle />
      <CrewGroup />
      <MyBlocks />

      <More>
        <MineLine you={mine.calls} team={f.calls} what="call" small />
        <MineLine you={mine.texts} team={f.texts} what="text" small />
        {Number(b.inPerson?.week) > 0 && <MineLine you={b.inPerson.mine} team={b.inPerson.week} what="talk" small />}
        {Number(f.lit) > 0 && <MineLine you={mine.lit} team={f.lit} what="lit" small />}
        <MineAllTime all={f.mine_all} />
        {/* Always here, signs waiting or not: the sign crew's way to Add a sign. */}
        <ul className="today-rows">
          <LinkRow to="/signs" main={todayT('today.row.signs')} />
        </ul>
        {others.length > 0 && (
          <>
            <h3 className="today-subh">{done ? todayT('today.lists.yours') : todayT('today.lists.others')}</h3>
            <TurfRows turfs={others} statsById={statsById} />
          </>
        )}
      </More>
    </div>
  );
}

// ── Candidate Today (me.candidate: a volunteer with a seat, ext/candidates) ──
// Their day: what they're booked on, "Met someone" (Mainstreeting), the
// people they know, and how their race stands. A row shows only when it has
// something; the race says Loading… or Unavailable, never a made-up 0.
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const WEEK = 7 * DAY;
// A race's number fits its tile on a phone: 100,000 and up reads "123K" or
// "1.2M" (the whole number is the tile's label and title).
const raceNum = (n) => (Number(n) >= 100_000
  ? Number(n).toLocaleString('en-CA', { notation: 'compact', maximumFractionDigits: 1 })
  : num(n));
// No copy on this phone and no signal to read one: the fetch waits (or,
// opened with no signal, fails).
const waitsForSignal = (q, online) => !q.data && (q.fetchStatus === 'paused' || !online);
function YourRace({ home, offline }) {
  if (offline) return <p className="muted cand-race" role="status">{todayT('today.race.noSignal')}</p>;
  if (home.isPending) return <p className="muted cand-race">{todayT('today.loading')}</p>;
  const race = home.data?.race;
  if (home.isError || race?.unavailable) {
    return (
      <p className="cand-race cand-race__fail" role="status">
        <span className="muted">{todayT('today.race.unavailable')}</span>
        <button type="button" className="btn today-tap" onClick={() => home.refetch()} disabled={home.isFetching}>{todayT('today.again')}</button>
      </p>
    );
  }
  if (!race) return null;
  const tiles = [
    [todayT('today.race.supporters'), race.supporters],
    [todayT('today.race.needed'), race.supporters_needed],
    ...(race.days_left != null ? [[todayT('today.race.days'), race.days_left]] : []),
  ];
  return (
    <section className="cand-race" aria-label={todayT('today.race.aria', { label: race.label })}>
      <p className="cand-race__cap">{todayT('today.race.cap', { label: race.label })}</p>
      <div className="today-nums">
        {tiles.map(([label, n]) => (
          <div key={label} className="today-num">
            <span className="today-num__n" title={num(n)}><span aria-hidden="true">{raceNum(n)}</span><span className="cand-sr">{num(n)}</span></span>
            <span className="today-num__label">{label}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function CandidateToday({ b, me }) {
  // The same copy Call time keeps, so with no signal the day still opens.
  const home = useQuery({ queryKey: ['candidate-home'], queryFn: () => apiGet('/candidate/home'), ...phoneCopy(me, 'calltime-home') });
  useKeepCopy(me, 'calltime-home', home);
  const offline = waitsForSignal(home, useOnline());
  const { ready, next } = useMyNextShift(me);
  const shiftsQ = useQuery({ queryKey: ['shifts'], queryFn: () => apiGet('/shifts') });
  const now = Date.now();
  const week = (shiftsQ.data?.shifts ?? []).filter((s) => s.mine && new Date(s.starts_at).getTime() >= now
    && new Date(s.starts_at).getTime() < now + WEEK).length;
  const tz = zoneOf(me);
  const myTurfs = b.myTurfs ?? [];
  const turfStats = useTurfStats(myTurfs.length > 0);
  const candTurf = allTurfsDone(myTurfs, turfStats) ? null
    : myTurfs.find((t) => (doorsLeft(turfStats[t.id])?.left ?? 1) > 0) ?? null;
  const first = firstName(me.user?.name);
  // Call time (ext/candidates): while there are donors to call, it's the day's one button.
  const ct = home.data?.calltime;
  const calling = Number(ct?.left) > 0;
  // "5 to call · 2 lists": the first list's card counts only its own.
  const lists = (ct?.banks ?? []).filter((x) => Number(x.left) > 0).length;
  const money = (c) => fmtMoney(c).replace(/\.00$/, '');
  return (
    <div className="today today--field today--candidate">
      <span className="eyebrow">{first ? todayT('today.greeting.named', { greeting: greeting(), name: first }) : greeting()}</span>
      <h1>{todayT('today.cand.title')}</h1>
      {b.sampleLoaded && <SampleLine />}
      {b.voted?.on && <GotvCard v={b.voted} />}
      <FollowupsToday me={me} />

      {home.isPending && !offline ? (
        // Not "Met someone" first and call time a moment later: a quick tap
        // would go to the wrong place.
        <section className="today-go" aria-label={todayT('today.cand.loadingAria')}>
          <button type="button" className="btn btn-primary today-start" disabled>{todayT('today.loading')}</button>
        </section>
      ) : calling ? (
        <section className="today-go" aria-label={todayT('today.cand.callTime')}>
          <Link to="/call-time" className="btn btn-primary today-start">
            {todayT('today.cand.start')} <span aria-hidden="true">→</span>
          </Link>
          <p className="today-go__meta cand-go__meta">
            {[todayT('today.cand.toCall', { count: num(ct.left) }),
              lists > 1 ? todayT('today.cand.lists', { count: num(lists) }) : null,
              Number(ct.pledged_week_cents) > 0 ? todayT('today.cand.pledged', { amount: money(ct.pledged_week_cents) }) : null].filter(Boolean).join(' · ')}
          </p>
        </section>
      ) : (
        <section className="today-go" aria-label={todayT('today.cand.met')}>
          <Link to="/mainstreet" className="btn btn-primary today-start">
            {todayT('today.cand.met')} <span aria-hidden="true">→</span>
          </Link>
          {/* No signal: Call time keeps its own list on the phone. */}
          {offline && (
            <p className="today-go__meta"><Link to="/call-time" className="btn today-tap">{todayT('today.cand.callTime')}</Link></p>
          )}
          {/* Call time couldn't be read: said, never silently gone. */}
          {home.isError && !offline && (
            <p className="today-go__meta cand-race__fail" role="status">
              <span className="muted">{todayT('today.cand.callUnavailable')}</span>
              <button type="button" className="btn today-tap" onClick={() => home.refetch()} disabled={home.isFetching}>{todayT('today.again')}</button>
            </p>
          )}
        </section>
      )}
      {candTurf && <MapWindow me={me} turfId={candTurf.id} />}

      <ul className="today-rows today-next">
        <VoteInfoRow b={b} />
        {calling && <LinkRow to="/mainstreet" main={todayT('today.cand.met')} />}
        {!ready && <li className="today-need today-row--wait muted" role="status">{todayT('today.loading')}</li>}
        {ready && next && (
          <WhenRow to={`/shifts/${next.id}`} kicker={todayT('today.shift.yours')} title={next.title} when={hoursOf(next, next).starts_at} tz={tz}
            extra={turfNames(b.shiftTurfs?.[next.id] || []) || undefined} />
        )}
        {week > 0 && (
          <LinkRow to="/shifts" main={todayT('today.cand.week', { count: B(num(week)) })} />
        )}
        {/* The group calendar: their own schedule and what the campaign adds for candidates. */}
        <LinkRow to="/calendar" main={todayT('today.cand.calendar')} />
        {Number(b.myPeople) > 0 && (
          <LinkRow to="/my-people" state={fromToday()}
            main={todayT('today.row.myPeopleCount', { count: B(num(b.myPeople)) })} />
        )}
        {/* Their own link and the posts to share with it (ext/socials), as on a volunteer's day. */}
        {Number(b.share?.kits) > 0 && (
          <LinkRow to="/share" state={fromToday()}
            main={todayT('today.row.share', { n: Number(b.share.kits), count: B(num(b.share.kits)) })} />
        )}
        <LettersRow b={b} />
      </ul>

      <YourRace home={home} offline={offline} />

      <More>
        <ul className="today-rows">
          <LinkRow to={myTurfs.length === 1 ? `/turfs/${myTurfs[0].id}` : myTurfs.length ? '/turfs' : '/map'} main={todayT('today.canvass.start')} />
          <LinkRow to="/calls" main={todayT('today.row.calls')} />
          <LinkRow to="/signs" main={todayT('today.row.signs')} />
        </ul>
      </More>
    </div>
  );
}

// ── Desk Today ──
// Top to bottom: the name; what applies today (the sample, GOTV, getting
// started, follow-ups); three numbers; the walk lists' map across the page
// (MAP's band, with the Map area) and, for managers, "Activity ›" under it;
// Needs you; Coming up; Go to; a closed More. No primary button.
function DeskToday({ b, me, nav, toast }) {
  const navigate = useNavigate();
  const isManager = me?.role === 'manager';
  const myTurfs = b.myTurfs ?? [];
  const peopleTotal = Number(b.people?.total) || 0;
  // Only a campaign whose set-up brings sample people is offered them.
  const offerSample = isManager && !b.sampleLoaded && peopleTotal < 5 && hasFeature(me, 'sample');
  const scale = useScale();
  const pic = supportPicture(scale, b.ratings);
  const statsById = useTurfStats(myTurfs.length > 0);
  const f = b.field ?? {};

  // Only the steps left; the card goes once they're done, or the campaign
  // has five people (it's past the first day by then).
  const stepsLeft = (b.activation?.steps ?? []).filter((s) => !s.done);
  // A campaign made at base.win/start: every step it was sent that this
  // build knows, done or not, for as long as the server says to show them
  // (a list brought in on the first day does not end it).
  const startSteps = b.activation?.whole === true ? (b.activation.steps ?? []).filter((s) => startStep(s.key, me)) : null;
  const showSteps = startSteps
    ? b.activation.show === true && startSteps.some((s) => !s.done)
    : !b.activation?.complete && peopleTotal < 5 && stepsLeft.length > 0;

  return (
    <div className="today today-desk">
      <span className="eyebrow">{greeting()}</span>
      <h1>{me.workspace.name}</h1>

      {offerSample && <SampleCard onToast={toast.show} />}
      {b.sampleLoaded && <SampleLine desk />}
      {b.voted?.on && <GotvCard v={b.voted} />}
      {showSteps && <GettingStarted steps={startSteps ?? stepsLeft} role={me?.role} navigate={navigate} me={startSteps ? me : null} />}
      {/* Their own people to reach within the day, before the numbers. */}
      <FollowupsToday me={me} />

      <Numbers b={b} pic={pic} me={me} />

      {/* MAP's band: the walk lists' outlines, across the page, folding away.
          The rest of the old dashboard (who is out, the chart, the teams) is
          the Activity screen, one tap under it for managers. */}
      {hasArea(me, 'map') && <MapWindow me={me} shape="band" />}
      {isManager && (
        <p className="today-under-band">
          <Link to="/activity" className="today-more-link">{todayT('today.desk.activity')} <Chevron /></Link>
        </p>
      )}

      <CrewAsks me={me} />
      <Thanks />
      <CrewGroup />
      <Echo me={me} />
      <NeedsYou b={b} me={me} />

      {/* Always something under it: the Calendar row, then the next shift and the filing dates. */}
      <section className="today-section" aria-labelledby="today-next-h">
        <h2 className="today-h" id="today-next-h">{todayT('today.coming')}</h2>
        <ul className="today-rows">
          {hasArea(me, 'shifts') && <ShiftRow shift={(b.shifts ?? [])[0]} tz={zoneOf(me)} />}
          {/* The financial agent's filing dates within 30 days (ext/filingdates; money roles):
              what is due, its day under it (as a shift's time is), so a phone shows both whole. */}
          {(b.filing ?? []).map((d) => (
            <LinkRow key={`${d.name}|${d.due_on}`} to="/money"
              main={<><span className="today-row__title">{d.name}</span><span className="today-row__when">{filingDay(d.due_on)}</span></>}
              chip={daysLeft(d.days)} chipCls={filingSoon(d.days) ? 'chip chip-warn' : 'chip'} />
          ))}
          {/* The website's week (brief.site, ext/insights): only once Website numbers are on and theirs, and anything was counted. */}
          {b.site && <SiteRow site={b.site} Row={LinkRow} state={fromToday()} />}
          {/* The group calendar (pages/Calendar.jsx): everything dated, and the items managers add. */}
          <LinkRow to="/calendar" main={todayT('today.row.calendar')} />
        </ul>
      </section>

      <GoTo me={me} nav={nav} b={b} />

      <More>
        <p className="today-fieldline mono">
          {todayT('today.week.lead', { list: [
            todayT('today.week.calls', { n: Number(f.calls) || 0, count: num(f.calls) }),
            todayT('today.week.texts', { n: Number(f.texts) || 0, count: num(f.texts) }),
            Number(b.inPerson?.week) > 0 ? todayT('today.week.inPerson', { count: num(b.inPerson.week) }) : null,
            b.money ? todayT('today.week.raised', { amount: fmtMoney(b.money.weekCents) }) : null,
          ].filter(Boolean).join(' · ') })}
        </p>
        <p className="today-fieldline mono">
          {todayT('today.all.lead', { list: [
            todayT('today.all.people', { count: num(peopleTotal) }),
            b.money ? todayT('today.all.gifts', { n: b.money.gifts === 1 ? 1 : 2, count: num(b.money.gifts) }) : null,
            b.money ? fmtMoney(b.money.totalCents) : null,
          ].filter(Boolean).join(' · ') })}
        </p>
        {myTurfs.length > 0 && (
          <>
            <h3 className="today-subh">{myTurfs.length === 1 ? todayT('today.lists.one') : todayT('today.lists.yours')}</h3>
            <TurfRows turfs={myTurfs} statsById={statsById} />
          </>
        )}
        {b.sampleLoaded && isManager && <SampleClear onToast={toast.show} />}
      </More>
    </div>
  );
}

export default function Today() {
  const { me, nav } = useOutletContext();
  const toast = useToast();
  const brief = useQuery({ queryKey: ['brief'], queryFn: () => apiGet('/brief') });

  // No signal: the query is paused (react-query knew it was offline) or the
  // fetch itself failed (a TypeError, not an ApiError). Either way it refetches
  // by itself once the phone is back online (main.jsx + react-query).
  const noSignal = !brief.data && (
    (brief.isPending && brief.fetchStatus === 'paused')
    || (brief.isError && !(brief.error instanceof ApiError))
  );
  if (noSignal) return <NoSignalToday me={me} />;
  if (brief.isError && !brief.data) {
    return (
      <div className="today">
        <p className="error" role="alert">{todayT('today.failed', { why: brief.error.message })}</p>
        <button type="button" className="btn today-tap" onClick={() => brief.refetch()}>{todayT('today.again')}</button>
      </div>
    );
  }
  // isPending, not isLoading: a query paused offline is pending but not
  // fetching, and brief.data would be undefined below.
  if (brief.isPending) return <p className="muted">{todayT('today.loading')}</p>;
  const b = brief.data;
  const desk = me?.role !== 'volunteer';

  return (
    <>
      {desk ? <DeskToday b={b} me={me} nav={nav} toast={toast} />
        : me?.candidate ? <CandidateToday b={b} me={me} /> : <VolunteerToday b={b} me={me} />}
      {toast.msg && (
        <div className="toast today-toast" role="status">
          <span>{toast.msg}</span>
          <button type="button" className="btn" onClick={toast.clear}>{todayT('today.ok')}</button>
        </div>
      )}
    </>
  );
}

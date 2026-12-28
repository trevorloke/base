// Shifts — volunteer scheduling. Every time on these screens is on the
// campaign's clock (components/shiftTime.js), never the device's.
//   /shifts        the list, a day a heading: each row wears its kind's mark
//                  and says what, the hours and where. A volunteer's own
//                  shifts read "You're on ✓"; an open one has "Count me in"
//                  on the row itself (asked about first when it overlaps a
//                  shift they are on — a warning, never a refusal). Past
//                  shifts fold away under one quiet toggle and load when it
//                  is opened.
//   /shifts?new=1  "More options", the long form: what, when, where. Role,
//                  end time, instructions, link, turfs and "Limit sign-ups
//                  to" sit under "More details". ("New shift" itself is the
//                  week's add sheet — by tap, /shifts?add=1.)
//   /shifts/:id    the shift in plain lines, the spots left, then who's on
//                  it. Desk: one yellow button under the spots — "+ Add
//                  volunteer" while spots are open (people holding the shift's
//                  role float to the top), "Notify everyone" (email + text)
//                  once it's full (then "Notify again"); the other sits quiet
//                  under the roster. Without email/text connected nothing is
//                  sent and nothing sends later — the screen says so. Tap
//                  a person for phone, email, status and remove. Volunteers:
//                  "✓ You're on this shift" in plain green (+ a quiet "Can't
//                  make it" → "Can't make it? Yes · No" when the server offers
//                  shift.leave), or one "Count me in" when it offers shift.join
//                  (else "Ask your organizer to add you"); the roster is a
//                  plain list of names — no contact details, nothing to tap.
//                  A place with a pin opens a map; a Mainstreet shift has
//                  "Start mainstreeting", which opens Mainstreeting with the
//                  shift's place filled in.
//                  While "Notify everyone" asks "Email + text N people?", its
//                  Send is the one yellow button — "Save — nothing sends"
//                  when neither email nor text is connected. The result
//                  counts people, not messages: reached (any message went
//                  out), not reached (it failed), not sent (not connected),
//                  no email or phone on file. "Notify again" only once
//                  someone was actually reached. No signal: Notify and
//                  its Send are off — "Needs signal — nothing sent".
//
// Offline: the list and each shift opened are kept on this phone (with
// "Offline copy" when there's no signal), and "Count me in" / "Can't make
// it" go through the outbox (src/offline.js) — saved here, sent once when
// the signal is back; until then the screen says "Not sent yet", never
// "You're on", with "Take back" on a "Count me in" still waiting.
//
// Turfs (components/ShiftTurfs.jsx, server/ext/shiftturfs): a shift can
// carry the walk lists it is for — picked under the new shift's "More
// details", or "Change turfs" on the shift (desk). A row reads "Saturday
// canvass · Newton block, 72 Ave east"; the shift says "Walk lists: …" and,
// to a volunteer, "Count me in puts them on your phone" (the server puts
// whoever joins on those turfs, and Can't make it takes back only what the
// shift gave). An assignee with no app sign-in can't get them on a phone:
// their row says so.
//
// Desk: "Week · List · Volunteers" under the title. Week (the default) is
// where a week is scheduled (ShiftsBoard.jsx): each day's shifts as a list,
// made, moved and staffed without leaving it. The choice is remembered on
// this device.
// Volunteers is the roster (/shifts/volunteers, Volunteers.jsx).
//
// A shift (desk) also has its crew board (ShiftCrew.jsx) under the spots:
// drag volunteers on, onto its turfs, "No walk list", or back off.
//
// Also exports two small building blocks:
//   <PersonPicker onPick={(person) => …} />   the person search's dropdown (Signs uses it)
//   <FillBar filled={n} capacity={m} />       filled / capacity meter
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PersonPicker } from '../components/PersonPicker.jsx';
import { VOLUNTEER_ROLES, SHIFT_STATUSES, noCalls, noCallsWord } from '@base-win/shared/canvass';
import { dayOf, fromInput, toInput } from '@base-win/shared/dayparts';
import { isPinName, kindOf, pinPoint, placeLabel, shortBy } from '@base-win/shared/shiftkinds';
import { directionsUrl } from '@base-win/shared/maps';
import { apiGet, action } from '../api.js';
import { queueAction, undoQueued, useOutbox } from '../offline.js';
import { phoneCopy, showingCopy, useKeepCopy } from '../components/OfflineCache.js';
import { NeedsSignal, NeedsSignalLine, useOnline } from '../components/NoSignal.jsx';
import ShiftsBoard from './ShiftsBoard.jsx';
import ShiftCrew from './ShiftCrew.jsx';
import { Unavailable } from './ScheduleSheet.jsx';
import { NameIt } from './ScheduleWhere.jsx';
import { KindIcon, cardWords, kindVars } from '../components/ShiftKind.jsx';
import { TurfPicker, turfIsPlace, turfNames, useShiftTurfs } from '../components/ShiftTurfs.jsx';
import { normalizeLink, safeHref } from '../components/shiftLink.js';
import { clockText, dayName, longDay, overlaps, stampText, timeRange, zoneOf } from '../components/shiftTime.js';
import { HoursPicker, canPickHours, hoursWords, ownHours } from '../components/ShiftHours.jsx';
import { hoursOf } from '@base-win/shared/shifthours';
import { NOTIFIED_WORD, NotifyChip, notifySummary, outcomeOf, people } from '../components/NotifyWords.jsx';
import './shifts.css';
import './schedule.css';
import { NS } from '../base.js';
import { shiftEvent } from '@base-win/shared/ics';
import AddToCalendar from '../components/AddToCalendar.jsx';
import ShiftEvent, { DoorLink } from '../components/ShiftEvent.jsx';
import { ex } from '../brand.js';
import { t as st } from '../shifts-words.js';

// The desk's last choice of List or Week, on this device only.
const VIEW_KEY = `${NS}shifts-view`;
const savedView = () => { try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'week'; } catch { return 'week'; } };
const saveView = (v) => { try { localStorage.setItem(VIEW_KEY, v); } catch { /* private window */ } };

// This phone's own "Count me in" / "Can't make it" still waiting to send, by shift.
const waitingSelf = (items, shiftId) => [...items].reverse().find((i) => i.state === 'pending'
  && (i.name === 'shift.join' || i.name === 'shift.leave') && i.input?.shift_id === shiftId) || null;

// This phone's own "Change my hours" still waiting to send, for a shift —
// laid over what was loaded, so the kept copy shows the new hours.
const waitingHours = (items, shiftId) => [...items].reverse().find((i) => i.state === 'pending'
  && i.name === 'shift.hours' && i.input?.shift_id === shiftId) || null;
const asBooking = (item) => (item ? { arrive_at: item.input.from, leave_at: item.input.to } : null);
// The hours a person is on a shift (their own part, or all of it) — what an
// overlap is checked against.
const myHours = (s, booking) => ({ ...s, ...hoursOf(s, booking ?? s) });

const roleLabel = (code) => VOLUNTEER_ROLES.find((r) => r.code === code)?.label ?? code;
// One set of words for a volunteer's spot (select, chip, hints).
const STATUS_WORDS = {
  assigned: 'shifts.status.assigned', confirmed: 'shifts.status.confirmed', declined: 'shifts.status.declined', no_show: 'shifts.status.noShow', completed: 'shifts.status.completed',
};
const statusLabel = (s) => (STATUS_WORDS[s] ? st(STATUS_WORDS[s]) : String(s || '').replace(/_/g, ' '));

// ── Time: the campaign's clock (components/shiftTime.js) ──
const isLive = (s, now) => new Date(s.starts_at) <= now && now < new Date(s.ends_at || s.starts_at);
const isOver = (s, now) => new Date(s.ends_at || s.starts_at) < now;

// On the shift, holding a spot: booked, confirmed, or checked in ("Here").
// The server counts room over the same three (actions/field.js).
const HOLDS_SPOT = ['assigned', 'confirmed', 'completed'];

// "5 spots left", "1 spot left", "Full", or "3 going" when there's no cap.
const spotsLeft = (filled, capacity) => Math.max(0, capacity - (Number(filled) || 0));
const spotsText = (filled, capacity) => {
  const n = Number(filled) || 0;
  if (!capacity) return `${n} going`;
  const left = spotsLeft(n, capacity);
  if (left === 0) return 'Full';
  return `${left} ${left === 1 ? 'spot' : 'spots'} left`;
};
function SpotsBar({ filled, capacity }) {
  if (!capacity) return null;
  const n = Number(filled) || 0;
  const pct = Math.min(100, Math.round((n / capacity) * 100));
  return (
    <span className="ops-row__bar" data-full={n >= capacity ? '' : undefined} aria-hidden="true">
      <span style={{ width: `${pct}%` }} />
    </span>
  );
}

// The server 500s on a malformed uuid in the path, so a hand-typed or
// truncated link is treated as "not found" before it ever hits the API.
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

const ASSIGN_TONE = { assigned: '', confirmed: 'ok', completed: 'ok', declined: 'danger', no_show: 'danger' };

// ── Fill bar: filled / capacity ──
export function FillBar({ filled = 0, capacity }) {
  const n = Number(filled) || 0;
  if (!capacity) {
    return (
      <span className="ops-fill" aria-label={st('shifts.fill.openAria', { count: n })}>
        <span className="ops-fill-num mono">{st('shifts.fill.open', { count: n })}</span>
      </span>
    );
  }
  const pct = Math.min(100, Math.round((n / capacity) * 100));
  const full = n >= capacity;
  return (
    <span className="ops-fill" data-full={full ? '' : undefined} aria-label={st('shifts.fill.aria', { count: n, capacity })}>
      <span className="ops-fill-track" aria-hidden="true">
        <span className="ops-fill-bar" style={{ width: `${pct}%` }} />
      </span>
      <span className="ops-fill-num mono">{n}/{capacity}{full ? ' full' : ''}</span>
    </span>
  );
}

// ── Person picker: the box and dropdown over the person search
// (components/PersonPicker.jsx); kept exported here, where Signs finds it. ──
export { PersonPicker };

// ── "More options": the long form. Three fields, the rest under "More
// details" — a limit on sign-ups among them: nothing asks how many people.
// Times are typed and saved on the campaign's clock. ──
function ShiftForm({ tz, onClose }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [f, setF] = useState({
    title: '', role: '', location: '', starts: '', ends: '', capacity: '', link: '', instructions: '',
  });
  const [turfIds, setTurfIds] = useState([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((cur) => ({ ...cur, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const starts_at = fromInput(f.starts, tz);
    const ends_at = fromInput(f.ends, tz);
    if (!f.title.trim()) { setError(st('shifts.form.needName')); return; }
    if (!starts_at) { setError(st('shifts.form.needStart')); return; }
    if (ends_at && new Date(ends_at) <= new Date(starts_at)) { setMore(true); setError(st('shifts.form.endAfter')); return; }
    let capacity;
    if (f.capacity.trim()) {
      capacity = Number(f.capacity);
      if (!Number.isInteger(capacity) || capacity < 1) { setMore(true); setError(st('shifts.form.badLimit')); return; }
    }
    setBusy(true);
    try {
      const res = await action('shift.create', {
        title: f.title.trim(),
        role: f.role || undefined,
        location: f.location.trim() || undefined,
        starts_at,
        ends_at: ends_at || undefined,
        instructions: f.instructions.trim() || undefined,
        link: normalizeLink(f.link),
        capacity,
      });
      // Its turfs, once it exists. Should that fail, the shift is made: it
      // opens with the picked turfs waiting under "Change turfs".
      let turfError = null;
      if (turfIds.length) {
        try {
          await action('shift.turfs.set', { shift_id: res.shift.id, turf_ids: turfIds });
        } catch (err) {
          turfError = err.message;
        }
        queryClient.invalidateQueries({ queryKey: ['shiftturfs'] });
      }
      queryClient.invalidateQueries({ queryKey: ['shifts'] });
      queryClient.invalidateQueries({ queryKey: ['brief'] });
      navigate(`/shifts/${res.shift.id}`, turfError ? { state: { turfIds, turfError } } : undefined);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form className="card ops-form" onSubmit={submit} aria-label={st('shifts.form.new')}>
      <h2 className="sch-formtitle">{st('shifts.form.options')}</h2>
      <div className="field">
        <label htmlFor="shift-title">{st('shifts.form.what')}</label>
        <input id="shift-title" className="input" required autoFocus placeholder={ex('shift.title', st('shifts.form.whatExample'))}
          value={f.title} onChange={set('title')} />
      </div>
      <div className="field">
        <label htmlFor="shift-starts">{st('shifts.form.when')}</label>
        <input id="shift-starts" className="input mono" type="datetime-local" required
          value={f.starts} onChange={set('starts')} />
      </div>
      <div className="field">
        <label htmlFor="shift-location">{st('shifts.form.where')}</label>
        <input id="shift-location" className="input" placeholder={st('shifts.form.whereExample')}
          value={f.location} onChange={set('location')} />
      </div>

      <button type="button" className="ops-more disclose disclose--inline" aria-expanded={more} aria-controls="shift-more"
        onClick={() => setMore((v) => !v)}>
        {st('shifts.form.more')}
      </button>
      {more && (
        <div id="shift-more" className="ops-more-body">
          <div className="field">
            <label htmlFor="shift-role">{st('shifts.form.role')}</label>
            <select id="shift-role" className="input" value={f.role} onChange={set('role')}>
              <option value="">{st('shifts.form.anyRole')}</option>
              {VOLUNTEER_ROLES.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="shift-ends">{st('shifts.form.ends')}</label>
            <input id="shift-ends" className="input mono" type="datetime-local" min={f.starts || undefined}
              value={f.ends} onChange={set('ends')} />
          </div>
          <div className="field">
            <label htmlFor="shift-instructions">{st('shifts.form.instructions')}</label>
            <textarea id="shift-instructions" className="input" rows={3}
              placeholder={st('shifts.form.instructionsExample')}
              value={f.instructions} onChange={set('instructions')} />
          </div>
          <div className="field">
            <label htmlFor="shift-link">{st('shifts.form.link')}</label>
            {/* type=text + inputMode=url: native type=url would refuse a bare "bit.ly/turf". */}
            <input id="shift-link" className="input" type="text" inputMode="url" autoCapitalize="none"
              autoCorrect="off" spellCheck={false} placeholder={st('shifts.form.linkExample')}
              value={f.link} onChange={set('link')} />
          </div>
          <div className="field">
            <label htmlFor="shift-turfs">{st('shifts.form.turfs')}</label>
            <TurfPicker id="shift-turfs" value={turfIds} onChange={setTurfIds} disabled={busy} />
            <span className="ops-meta">{st('shifts.form.turfsHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="shift-capacity">{st('shifts.form.limit')}</label>
            <input id="shift-capacity" className="input mono" type="number" min="1" step="1" inputMode="numeric"
              placeholder={st('shifts.form.noLimit')} value={f.capacity} onChange={set('capacity')} />
          </div>
        </div>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      <div className="ops-actions">
        <button type="submit" className="btn btn-primary ops-tap" disabled={busy}>{busy ? st('shifts.saving') : st('shifts.form.create')}</button>
        <button type="button" className="btn btn-quiet ops-tap" onClick={onClose}>{st('shifts.cancel')}</button>
      </div>
    </form>
  );
}

const sameMoment = (a, b) => (a ? new Date(a).getTime() : null) === (b ? new Date(b).getTime() : null);

// ── Edit a shift (desk): the same fields, filled in; only what changed is
// sent. Moving it in time or place says so, and offers to tell those booked
// (shift.notify, which emails and texts the shift as it now stands). ──
function EditShiftForm({ shift, booked, tz, onClose, onSaved }) {
  const [f, setF] = useState({
    title: shift.title || '', role: shift.role || '', location: shift.location || '',
    starts: toInput(shift.starts_at, tz), ends: toInput(shift.ends_at, tz),
    capacity: shift.capacity ? String(shift.capacity) : '', link: shift.link || '', instructions: shift.instructions || '',
    public: Boolean(shift.public),
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((cur) => ({ ...cur, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const starts_at = fromInput(f.starts, tz);
    const ends_at = fromInput(f.ends, tz);
    if (!f.title.trim()) { setError(st('shifts.form.needName')); return; }
    if (!starts_at) { setError(st('shifts.form.needStart')); return; }
    if (ends_at && new Date(ends_at) <= new Date(starts_at)) { setError(st('shifts.form.endAfter')); return; }
    let capacity = null;
    if (f.capacity.trim()) {
      capacity = Number(f.capacity);
      if (!Number.isInteger(capacity) || capacity < 1) { setError(st('shifts.form.badLimit')); return; }
    }
    const patch = {};
    if (f.title.trim() !== shift.title) patch.title = f.title.trim();
    if ((f.role || null) !== (shift.role || null)) patch.role = f.role || null;
    if ((f.location.trim() || null) !== (shift.location || null)) patch.location = f.location.trim() || null;
    if (!sameMoment(starts_at, shift.starts_at)) patch.starts_at = starts_at;
    if (!sameMoment(ends_at, shift.ends_at)) patch.ends_at = ends_at;
    if (capacity !== (shift.capacity ?? null)) patch.capacity = capacity;
    if ((normalizeLink(f.link) ?? null) !== (shift.link || null)) patch.link = normalizeLink(f.link) ?? null;
    if ((f.instructions.trim() || null) !== (shift.instructions || null)) patch.instructions = f.instructions.trim() || null;
    // On the website or not is its own switch (ext/site: shift.public).
    const onSite = f.public !== Boolean(shift.public);
    if (!Object.keys(patch).length && !onSite) { onClose(); return; }
    setBusy(true);
    try {
      const saved = Object.keys(patch).length ? await action('shift.update', { id: shift.id, ...patch }) : null;
      if (onSite) await action('shift.public', { id: shift.id, public: f.public });
      const moved = ['starts_at', 'ends_at', 'location'].some((k) => k in patch);
      // An event's shift (server/ext/gatherings) asks "Tell everyone going?"
      // instead: its guests hear through their places, never twice.
      const tellTickets = saved?.ask === 'tellTickets';
      onSaved({ moved: moved && booked > 0 && !tellTickets, tellTickets });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form className="card ops-form" onSubmit={submit} aria-label={st('shifts.form.edit')}>
      <div className="field">
        <label htmlFor="edit-shift-title">{st('shifts.form.what')}</label>
        <input id="edit-shift-title" className="input" required autoFocus value={f.title} onChange={set('title')} />
      </div>
      <div className="field">
        <label htmlFor="edit-shift-starts">{st('shifts.form.when')}</label>
        <input id="edit-shift-starts" className="input mono" type="datetime-local" required value={f.starts} onChange={set('starts')} />
      </div>
      <div className="field">
        <label htmlFor="edit-shift-ends">{st('shifts.form.ends')}</label>
        <input id="edit-shift-ends" className="input mono" type="datetime-local" min={f.starts || undefined}
          value={f.ends} onChange={set('ends')} />
      </div>
      <div className="field">
        <label htmlFor="edit-shift-location">{st('shifts.form.where')}</label>
        <input id="edit-shift-location" className="input" value={f.location} onChange={set('location')} />
      </div>
      <div className="field">
        <label htmlFor="edit-shift-role">{st('shifts.form.role')}</label>
        <select id="edit-shift-role" className="input" value={f.role} onChange={set('role')}>
          <option value="">{st('shifts.form.anyRole')}</option>
          {VOLUNTEER_ROLES.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
        </select>
      </div>
      <div className="field">
        <label htmlFor="edit-shift-instructions">{st('shifts.form.instructions')}</label>
        <textarea id="edit-shift-instructions" className="input" rows={3} value={f.instructions} onChange={set('instructions')} />
      </div>
      <div className="field">
        <label htmlFor="edit-shift-link">{st('shifts.form.link')}</label>
        <input id="edit-shift-link" className="input" type="text" inputMode="url" autoCapitalize="none"
          autoCorrect="off" spellCheck={false} value={f.link} onChange={set('link')} />
      </div>
      <div className="field">
        <label htmlFor="edit-shift-capacity">{st('shifts.form.limit')}</label>
        <input id="edit-shift-capacity" className="input mono" type="number" min={Math.max(1, booked)} step="1" inputMode="numeric"
          placeholder={st('shifts.form.noLimit')} value={f.capacity} onChange={set('capacity')} />
        {booked > 0 && <span className="ops-meta">{st('shifts.form.booked', { people: people(booked) })}</span>}
      </div>
      <label className="ops-check">
        <input type="checkbox" checked={f.public} onChange={(e) => setF((cur) => ({ ...cur, public: e.target.checked }))} />
        <span><b>{st('shifts.form.public')}</b><span className="ops-meta">{st('shifts.form.publicHint')}</span></span>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ops-actions">
        <button type="submit" className="btn btn-primary ops-tap" disabled={busy}>{busy ? st('shifts.saving') : st('shifts.form.save')}</button>
        <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={onClose}>{st('shifts.cancel')}</button>
      </div>
    </form>
  );
}

// ── Which shifts am I on? (volunteers) ──
// The server marks each shift the caller is on (s.mine: their own supporter
// record, matched by login email, holds an active spot). Only an older
// server leaves it out; then — and only then — this falls back to finding
// the caller's own record by email and reading its shifts.
function useLegacyMyShifts(me, enabled) {
  const email = String(me?.user?.email || '').trim().toLowerCase();
  const search = useQuery({
    queryKey: ['persons', 'search', email],
    queryFn: () => apiGet(`/persons?q=${encodeURIComponent(email)}&limit=8`),
    enabled: enabled && !!email,
  });
  const self = (search.data?.persons ?? []).find((p) => String(p.email || '').toLowerCase() === email);
  const person = useQuery({
    queryKey: ['person', self?.id],
    queryFn: () => apiGet(`/persons/${self.id}`),
    enabled: enabled && !!self,
  });
  return useMemo(() => {
    const mine = new Map();
    for (const a of person.data?.shifts ?? []) if (a.status !== 'declined') mine.set(a.id, a.status);
    return mine;
  }, [person.data]);
}

// ── List ──
// How a shift stands for people: "5 spots left" / "Full" against a limit;
// "3 of 4 — one more" against its target (which never turns anyone away);
// else who is going — "3 going", "Nobody yet". No number unless one was set.
const nobody = () => st('shifts.room.nobody');
const roomText = (s, filled = s.filled) => {
  const n = Number(filled) || 0;
  if (s.capacity) return spotsText(n, s.capacity);
  const short = shortBy({ ...s, filled: n });
  if (short) return st(short === 1 ? 'shifts.room.shortOne' : 'shifts.room.short', { count: n, need: s.need, short });
  return n ? st('shifts.room.going', { count: n }) : nobody();
};

// A shift on the list: its kind's mark, what it is, the hours and where
// (`day`: the day too, for a row not under a day's heading). The row opens
// the shift; `onJoin` puts a volunteer's "Count me in" on the row itself,
// and `clash` — a shift of theirs at the same time — is asked about first.
function ShiftRow({ s, tz, now, past = false, mine = false, waiting = false, own = null, turfs, day = false, onJoin = null, busy = false, clash = null, asking = false, onAsk, error = null }) {
  const full = !!s.capacity && Number(s.filled) >= s.capacity;
  const names = turfNames(turfs);
  const words = cardWords(s);
  // A turf that is the place is said once, beside the name.
  const place = words.place && !turfIsPlace(words.place, turfs) ? words.place : null;
  const span = timeRange(s.starts_at, s.ends_at, tz);
  const hours = isLive(s, now) && s.ends_at ? st('shifts.row.now', { time: clockText(s.ends_at, tz) }) : s.drop_in ? st('shifts.row.dropIn', { hours: span }) : span;
  const join = !past && !mine && !waiting && !full && onJoin;
  // Nobody on it and no number set: the row has nothing to count.
  const bare = !s.capacity && !s.need && !(Number(s.filled) > 0);
  const state = waiting ? <span className="chip obx-chip ops-chip-lg">{st('shifts.row.waiting')}</span>
    : mine ? <span className="chip chip-ok ops-chip-lg">{own ? st('shifts.row.onHours', { hours: own }) : st('shifts.row.on')}</span>
      : join || bare ? null : <span className={`chip ops-chip-lg${full ? ' chip-ok' : ''}`}>{roomText(s)}</span>;
  return (
    <li className="ops-item sch-vrow" style={kindVars(words.kind)} data-tone={past ? 'past' : undefined} data-shift={s.id} data-kind={words.kind.code}>
      <div className="sch-vrow__line">
        <Link to={`/shifts/${s.id}`} className="ops-row">
          <span className="sch-vrow__kind" title={words.kind.label}><KindIcon kind={words.kind} /></span>
          <span className="ops-row__main">
            <span className="ops-row__name">{words.title}{names && <span className="st-row-turfs"> · {names}</span>}</span>
            {/* One run of words, the dots in it real: "6:30–8:30 am · King George Blvd & 88 Ave". */}
            <span className="ops-row__sub sch-vrow__sub">
              {[day ? `${dayName(s.starts_at, tz)} · ${hours}` : hours, place, join && (s.capacity || shortBy(s) > 0) ? roomText(s) : null].filter(Boolean).join(' · ')}
            </span>
          </span>
          {state && <span className="ops-row__end">{state}</span>}
        </Link>
        {join && (
          <button type="button" className="btn ops-tap sch-vrow__join" disabled={busy} aria-label={st('shifts.row.joinAria', { title: s.title, day: dayName(s.starts_at, tz), hours })}
            onClick={() => (clash ? onAsk(true) : onJoin())}>
            {busy ? st('shifts.saving') : st('shifts.row.join')}
          </button>
        )}
      </div>
      {join && asking && clash && (
        <div className="ops-confirm sch-vrow__ask" role="group" aria-label={st('shifts.clash.aria')}>
          <span>{st('shifts.clash.ask', { title: clash.title, hours: timeRange(clash.starts_at, clash.ends_at, tz) })}</span>
          <button type="button" className="btn ops-solid ops-tap" disabled={busy} onClick={onJoin}>{st('shifts.yes')}</button>
          <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={() => onAsk(false)}>{st('shifts.no')}</button>
        </div>
      )}
      {error && <p className="error sch-vrow__error" role="alert">{error}</p>}
      {!past && <SpotsBar filled={s.filled} capacity={s.capacity} />}
    </li>
  );
}

// Past shifts: today's that are over come with the list; the days before
// load when the toggle is opened (GET /shifts?past=1, newest first, a page
// at a time) — never kept on the phone.
function PastShifts({ earlier, tz, now, isMine, byShift }) {
  const [open, setOpen] = useState(false);
  const first = useQuery({ queryKey: ['shifts', 'past'], queryFn: () => apiGet('/shifts?past=1'), enabled: open, meta: { side: true } });
  const [more, setMore] = useState({ rows: [], next: undefined, busy: false, error: null });
  const next = more.next !== undefined ? more.next : first.data?.next ?? null;
  const loadMore = async () => {
    setMore((m) => ({ ...m, busy: true, error: null }));
    try {
      const r = await apiGet(`/shifts?past=1&cursor=${encodeURIComponent(next)}`);
      setMore((m) => ({ rows: [...m.rows, ...(r.shifts ?? [])], next: r.next ?? null, busy: false, error: null }));
    } catch (e) {
      setMore((m) => ({ ...m, busy: false, error: e.message }));
    }
  };
  // (An older server answers ?past=1 with every shift: only those over, each once.)
  const seen = new Set(earlier.map((s) => s.id));
  const older = [...(first.data?.shifts ?? []), ...more.rows].filter((s) => isOver(s, now) && !seen.has(s.id) && seen.add(s.id));
  const rows = [...earlier, ...older];
  return (
    <div className="ops-foot">
      <button type="button" className="ops-more disclose" aria-expanded={open} aria-controls="ops-past" onClick={() => setOpen((v) => !v)}>
        {st('shifts.past.title')}
      </button>
      {open && (
        <div id="ops-past" className="ops-more-body">
          {rows.length > 0 && (
            <ul className="ops-rows">
              {rows.map((s) => <ShiftRow key={s.id} s={s} tz={tz} now={now} past day mine={isMine(s)} turfs={byShift[s.id]} />)}
            </ul>
          )}
          {first.isPending && <p className="muted sch-state" role="status">{first.fetchStatus === 'paused' ? st('shifts.past.offline') : st('shifts.loading')}</p>}
          {first.isError && <Unavailable what={st('shifts.past.title')} onRetry={() => first.refetch()} />}
          {first.isSuccess && rows.length === 0 && <p className="ops-empty">{st('shifts.past.none')}</p>}
          {more.error && <p className="error" role="alert">{more.error}</p>}
          {first.isSuccess && next && (
            <button type="button" className="btn ops-tap sch-older" disabled={more.busy} onClick={loadMore}>{more.busy ? st('shifts.loading') : st('shifts.past.older')}</button>
          )}
        </div>
      )}
    </div>
  );
}

function ShiftList({ canDesk, me }) {
  const queryClient = useQueryClient();
  const tz = zoneOf(me);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const showNew = canDesk && params.get('new') === '1';
  // A link with ?week= (or ?add=, the week's add sheet) opens the week.
  const [view, setView] = useState(() => (!canDesk ? 'list' : params.get('week') || params.get('add') ? 'week' : savedView()));
  // …and so does one followed while the List is showing (the command bar's
  // "New shift" from the Shifts screen itself).
  useEffect(() => { if (canDesk && (params.get('week') || params.get('add'))) setView('week'); }, [params, canDesk]);
  // The board needs signal to load (it's live, not kept on the phone):
  // opened with none, the list and its offline copy show instead, and the
  // board comes with the signal. Once it is on screen a signal blip leaves
  // it there — an open sheet's choices and a name in hand with it — with
  // every change waiting for the signal. The saved choice stays as it was.
  const online = useOnline();
  const wantWeek = canDesk && !showNew && view === 'week';
  const [boardUp, setBoardUp] = useState(false);
  useEffect(() => { if (!wantWeek) setBoardUp(false); else if (online) setBoardUp(true); }, [wantWeek, online]);
  const week = wantWeek && (online || boardUp);
  const pickView = (v) => {
    setView(v);
    saveView(v);
    if (v === 'list' && (params.get('week') || params.get('add'))) setParams({}, { replace: true });
  };
  // "New shift" is the week's add sheet (ScheduleAdd.jsx): the week opens
  // with it. While any sheet is open there, its button is the main one.
  const [sheetOpen, setSheetOpen] = useState(false);
  // (A step in the browser's history, as the week's "+" is: Back closes it.)
  const newShift = () => {
    setView('week');
    setParams((cur) => { const next = new URLSearchParams(cur); next.set('add', '1'); return next; }, { state: { sheet: 'add' } });
  };
  const shifts = useQuery({ queryKey: ['shifts'], queryFn: () => apiGet('/shifts'), ...phoneCopy(me, 'shifts') });
  useKeepCopy(me, 'shifts', shifts);
  const { byShift } = useShiftTurfs(me);
  const listCopy = showingCopy(shifts);
  const outbox = useOutbox();
  // Past the first page (500 coming up), a page more at a time when asked
  // (the server's `next`), as "Show older" does for past shifts — never kept
  // on the phone. A row in both is the first page's: it is the freshest.
  // The later pages hang off the first page's last row (`from`): when a
  // fresh read moves that edge (a shift added or called off sooner), they
  // are dropped and "Show later shifts" reads on from the new edge — or a
  // row would fall between the two and go missing without a word.
  const edge = shifts.data?.next ?? null;
  const [laterRead, setLater] = useState({ from: null, rows: [], next: undefined, busy: false, error: null });
  const later = laterRead.from === edge ? laterRead : { from: edge, rows: [], next: undefined, busy: false, error: null };
  const laterNext = later.next !== undefined ? later.next : edge;
  const loadLater = async () => {
    const from = edge;
    const cursor = laterNext;
    setLater({ ...later, busy: true, error: null });
    try {
      const r = await apiGet(`/shifts?cursor=${encodeURIComponent(cursor)}`);
      setLater((l) => (l.from !== from ? l : { from, rows: [...l.rows, ...(r.shifts ?? [])], next: r.next ?? null, busy: false, error: null }));
    } catch (e) {
      setLater((l) => (l.from !== from ? l : { ...l, busy: false, error: e.message }));
    }
  };
  const seenIds = new Set();
  const all = [...(shifts.data?.shifts ?? []), ...later.rows].filter((s) => !seenIds.has(s.id) && seenIds.add(s.id));
  // s.mine is the answer; the email lookup runs only for a server without it.
  const legacy = !canDesk && shifts.isSuccess && all.some((s) => typeof s.mine !== 'boolean');
  const legacyMine = useLegacyMyShifts(me, legacy);
  // A volunteer's "Count me in" is on the row when the server offers shift.join.
  const allowed = useQuery({
    queryKey: ['actions'], queryFn: () => apiGet('/actions'), enabled: !canDesk, staleTime: Infinity, ...phoneCopy(me, 'actions'),
  });
  useKeepCopy(me, 'actions', allowed);
  const canJoin = !canDesk && (allowed.data?.actions ?? []).includes('shift.join');

  const now = new Date();
  const upcoming = all.filter((s) => !isOver(s, now)).sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  const earlier = all.filter((s) => isOver(s, now)).reverse(); // over already today: most recent first
  const isMineShift = (s) => (typeof s.mine === 'boolean' ? s.mine : legacyMine.has(s.id));
  // A day a heading, on the campaign's calendar.
  const days = [];
  for (const s of upcoming) {
    const d = dayOf(s.starts_at, tz);
    if (days.length === 0 || days[days.length - 1].day !== d) days.push({ day: d, rows: [] });
    days[days.length - 1].rows.push(s);
  }

  // ── "Count me in" from the row (shift.join through the outbox, as on the
  // shift's own page). A shift that overlaps one they are on — or one whose
  // "Count me in" is still waiting on this phone — is asked about first. ──
  const [asking, setAsking] = useState(null);
  const [joining, setJoining] = useState(null);
  const [joinError, setJoinError] = useState(null); // { id, message }
  const [said, setSaid] = useState('');
  const holding = (s) => isMineShift(s) || waitingSelf(outbox.items, s.id)?.name === 'shift.join';
  // Their own hours on a shift (waiting on this phone, else the server's).
  const ownOf = (s) => asBooking(waitingHours(outbox.items, s.id)) ?? s;
  const clash0 = (s) => upcoming.find((x) => x.id !== s.id && holding(x) && overlaps(myHours(x, ownOf(x)), s)) || null;
  const clashFor = (s) => { const x = clash0(s); return x && myHours(x, ownOf(x)); };
  const join = async (s) => {
    setAsking(null);
    setJoinError(null);
    setJoining(s.id);
    try {
      const r = await queueAction('shift.join', { shift_id: s.id }, { who: s.title });
      if (r.queued) { setSaid(st('shifts.join.queued', { title: s.title })); return; }
      setSaid(st('shifts.join.done', { title: s.title }));
      for (const k of ['shifts', 'brief', 'person', 'persons', 'shiftturfs', 'turfs']) queryClient.invalidateQueries({ queryKey: [k] });
      queryClient.invalidateQueries({ queryKey: ['shift', s.id] });
    } catch (e) {
      setJoinError({ id: s.id, message: e.message });
    } finally {
      setJoining(null);
    }
  };

  return (
    <div className="ops-page">
      <div className="ops-head">
        <h1>{st('shifts.title')}</h1>
        {canDesk && !showNew && (
          <button type="button" className={`btn ops-tap${week && sheetOpen ? '' : ' btn-primary'}`} disabled={!online} onClick={newShift}>
            {st('shifts.list.new')}
          </button>
        )}
      </div>
      {canDesk && !showNew && !online && <NeedsSignalLine>{st('shifts.list.newOffline')}</NeedsSignalLine>}

      {showNew && <ShiftForm tz={tz} onClose={() => setParams({})} />}

      {canDesk && !showNew && (
        <div className="ops-seg ops-filter sb-views" role="group" aria-label={st('shifts.list.show')}>
          <button type="button" aria-pressed={week} onClick={() => pickView('week')} disabled={!online}
            title={online ? undefined : st('shifts.list.weekOffline')}>{st('shifts.list.week')}</button>
          <button type="button" aria-pressed={!week} onClick={() => pickView('list')}>{st('shifts.list.list')}</button>
          <button type="button" aria-pressed={false} onClick={() => navigate('/shifts/volunteers')} disabled={!online}
            title={online ? undefined : st('shifts.list.volunteersOffline')}>{st('shifts.list.volunteers')}</button>
        </div>
      )}
      {week ? <ShiftsBoard me={me} onSheet={setSheetOpen} /> : (
      <>

      {listCopy && <p className="ops-copy"><span className="chip obx-copy">{st('shifts.list.copy')}</span></p>}
      {shifts.isPending && <p className="muted">{shifts.fetchStatus === 'paused' ? st('shifts.list.offline') : st('shifts.loading')}</p>}
      {shifts.isError && !listCopy && <p className="error">{shifts.error.message}</p>}
      {shifts.isSuccess && upcoming.length === 0 && <p className="ops-empty">{st('shifts.list.none')}</p>}

      <span className="ops-sr" role="status" aria-live="polite">{said}</span>
      {days.map((g) => (
        <section key={g.day} className="sch-vday" aria-label={longDay(g.rows[0].starts_at, tz)}>
          <h2 className="sch-dayhead">{dayName(g.rows[0].starts_at, tz, { long: true })}</h2>
          <ul className="ops-rows">
            {g.rows.map((s) => (
              <ShiftRow key={s.id} s={s} tz={tz} now={now} mine={isMineShift(s)} waiting={!!waitingSelf(outbox.items, s.id)} own={hoursWords(s, ownOf(s), tz)} turfs={byShift[s.id]}
                onJoin={canJoin ? () => join(s) : null} busy={joining === s.id} clash={canJoin ? clashFor(s) : null}
                asking={asking === s.id} onAsk={(on) => setAsking(on ? s.id : null)} error={joinError?.id === s.id ? joinError.message : null} />
            ))}
          </ul>
        </section>
      ))}

      {later.error && <p className="error" role="alert">{later.error}</p>}
      {shifts.isSuccess && laterNext && (
        <button type="button" className="btn ops-tap sch-older" disabled={later.busy || !online} onClick={loadLater}>
          {later.busy ? st('shifts.loading') : st('shifts.list.later')}
        </button>
      )}
      {shifts.data && <PastShifts earlier={earlier} tz={tz} now={now} isMine={isMineShift} byShift={byShift} />}
      </>
      )}
      {/* A person's own shifts, kept in their calendar (Your profile): under
          the list, and under the desk's week board (its first view). */}
      {!showNew && <p className="cal-way"><Link to="/profile#calendar">{st('shifts.list.calendar')}</Link></p>}
    </div>
  );
}

// ── Detail: one person on the shift; tap to open ──
function AssigneeRow({ a, shift, tz, open, onToggle, canDesk, busy, onStatus, onRemove, onHours, noSignIn = false }) {
  const [confirm, setConfirm] = useState(false);
  // Their own part of the shift: the second fact on the row, and "Hours" in
  // the sheet (the desk may correct it after the shift too).
  const own = hoursWords(shift, a, tz);
  const [hours, setHours] = useState(() => ownHours(a));
  const online = useOnline();
  const at = (v) => (v ? new Date(v).getTime() : null);
  const hoursMoved = at(hours.from) !== at(ownHours(a).from) || at(hours.to) !== at(ownHours(a).to);
  const pickHours = canDesk && HOLDS_SPOT.includes(a.status) && canPickHours(shift, new Date(0));
  const bodyId = `as-${a.assignment_id}`;
  const tone = ASSIGN_TONE[a.status];
  return (
    <li className="ops-item" data-open={open ? '' : undefined}>
      <button type="button" className="ops-row" aria-expanded={open} aria-controls={bodyId}
        onClick={() => { setConfirm(false); onToggle(); }}>
        <span className="ops-row__main">
          <span className="ops-row__name">{a.name}</span>
          {own && <span className="ops-row__sub shh-own">{own}</span>}
          {/* The shift's walk lists reach a phone through an app sign-in. */}
          {noSignIn && <span className="ops-row__sub st-signin">{st('shifts.vol.noSignIn')}</span>}
        </span>
        <span className="ops-row__end">
          <span className={`chip${tone ? ` chip-${tone}` : ''}`}>{statusLabel(a.status)}</span>
        </span>
      </button>
      {open && (
        <div className="ops-body" id={bodyId}>
          {(a.phone || a.email) && (
            <div className="ops-contact">
              {a.phone && (noCalls(a) ? <span>{a.phone} · {noCallsWord(a)}</span> : <a href={`tel:${a.phone}`}>{a.phone}</a>)}
              {a.email && <a href={`mailto:${a.email}`}>{a.email}</a>}
            </div>
          )}
          {canDesk && (
            <div className="field">
              <label htmlFor={`${bodyId}-status`}>{st('shifts.vol.status')}</label>
              <select id={`${bodyId}-status`} className="ops-status" value={a.status} disabled={busy}
                onChange={(e) => onStatus(e.target.value)}>
                {SHIFT_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
              </select>
            </div>
          )}
          {pickHours && (
            <section className="sch-sec" aria-label={st('shifts.vol.hours')}>
              <h3 className="sch-label">{st('shifts.vol.hours')}</h3>
              <HoursPicker shift={shift} tz={tz} value={hours} onChange={setHours} disabled={busy} />
              <div className="shh-pick__foot">
                <button type="button" className="btn btn-quiet ops-tap" disabled={busy || !online || !hoursMoved} onClick={() => onHours(hours)}>
                  {st('shifts.vol.saveHours')}
                </button>
                {!online && <NeedsSignal>{st('shifts.vol.noSignal')}</NeedsSignal>}
              </div>
            </section>
          )}
          {a.notified_at && (
            <div className="ops-chips">
              {/* "Notified" only when a message actually went out; "Tried"
                  when a provider turned it down; "Saved" when nothing was
                  even tried (not connected, or nothing on file). */}
              <span className="ops-meta mono">
                {NOTIFIED_WORD[outcomeOf(a.notify_email, a.notify_text)]} {stampText(a.notified_at, tz)}
              </span>
              <NotifyChip channel="email" status={a.notify_email} />
              <NotifyChip channel="text" status={a.notify_text} />
            </div>
          )}
          <div className="ops-actions">
            <Link className="btn btn-quiet ops-tap ops-link" to={`/people/${a.id}`}>{st('shifts.vol.profile')}</Link>
            {canDesk && !confirm && (
              <button type="button" className="btn btn-quiet ops-tap" aria-label={st('shifts.vol.removeAria', { name: a.name })}
                disabled={busy} onClick={() => setConfirm(true)}>
                {st('shifts.vol.remove')}
              </button>
            )}
          </div>
          {canDesk && confirm && (
            <div className="ops-confirm" role="group" aria-label={st('shifts.vol.removeName', { name: a.name })}>
              <span>{st('shifts.vol.removeAsk', { name: a.name })}</span>
              <button type="button" className="btn ops-danger ops-tap" disabled={busy} onClick={onRemove}>{st('shifts.yes')}</button>
              <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={() => setConfirm(false)}>{st('shifts.no')}</button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

// Volunteers see who else is coming — names only, never contact details.
// A plain list line, not a card: there is nothing to tap.
function NameRow({ a, isMe }) {
  return (
    <li className="ops-plain">
      <span className="ops-plain__name">{a.name}</span>
      {isMe && <span className="chip chip-ok">{st('shifts.vol.you')}</span>}
    </li>
  );
}

function ShiftDetail({ id, canDesk, me }) {
  const queryClient = useQueryClient();
  const tz = zoneOf(me);
  const validId = isUuid(id);
  // Each shift opened is kept on this phone, with what this sign-in may do.
  const shiftQ = useQuery({ queryKey: ['shift', id], queryFn: () => apiGet(`/shifts/${id}`), enabled: validId, ...phoneCopy(me, `shift:${id}`) });
  useKeepCopy(me, `shift:${id}`, shiftQ);
  const outbox = useOutbox();
  const waiting = waitingSelf(outbox.items, id);
  // The desk's Notify needs signal (it emails and texts now, or not at all).
  const online = useOnline();
  // Providers are read once; the brief is shared with Today so it is usually
  // cached (a side read: its time isn't this screen's, KeptCopies.js).
  const brief = useQuery({ queryKey: ['brief'], queryFn: () => apiGet('/brief'), staleTime: Infinity, meta: { side: true } });
  // Which actions this login may run. A volunteer gets "Count me in" only
  // when the server offers shift.join; otherwise "Ask your organizer".
  const allowed = useQuery({
    queryKey: ['actions'],
    queryFn: () => apiGet('/actions'),
    enabled: !canDesk,
    staleTime: Infinity,
    ...phoneCopy(me, 'actions'),
  });
  useKeepCopy(me, 'actions', allowed);

  const [openId, setOpenId] = useState(null);
  // With the crew board on screen, the roster below it (status, contact,
  // notices) folds away under one toggle.
  const [rosterOpen, setRosterOpen] = useState(false);
  const [rowBusy, setRowBusy] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(null);
  const [addError, setAddError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [results, setResults] = useState(null);
  const [showResults, setShowResults] = useState(false);
  const [notifyError, setNotifyError] = useState(null);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState(null);
  const [leaving, setLeaving] = useState(false); // "Can't make it? Yes · No"
  // "Change my hours": the picker open in place, and what it says so far.
  const [hoursOpen, setHoursOpen] = useState(false);
  const [hoursDraft, setHoursDraft] = useState({ from: null, to: null });
  const hoursFoot = useRef(null);
  const [hoursBusy, setHoursBusy] = useState(false);
  const [hoursError, setHoursError] = useState(null);
  // A volunteer's other shifts (the list's own read and kept copy): one at
  // the same time is asked about before "Count me in" — never refused.
  const mineQ = useQuery({ queryKey: ['shifts'], queryFn: () => apiGet('/shifts'), enabled: !canDesk, ...phoneCopy(me, 'shifts'), meta: { side: true } });
  const [clashAsk, setClashAsk] = useState(false);
  // Desk: "Edit" opens the form in place; "Call off" asks once.
  const [editing, setEditing] = useState(false);
  const [edited, setEdited] = useState(null); // { moved } after a save
  const [callingOff, setCallingOff] = useState(false);
  const [offBusy, setOffBusy] = useState(false);
  const [offError, setOffError] = useState(null);
  // The shift's turfs: every role reads the kept list; the desk also learns
  // who on it has no app sign-in (their phone can't get the walk lists).
  const { byShift } = useShiftTurfs(me, { side: true });
  const deskTurfs = useQuery({
    queryKey: ['shiftturfs', id],
    queryFn: () => apiGet(`/shiftturfs/${id}`),
    enabled: canDesk && validId,
    meta: { side: true },
  });
  // "Change turfs": null while closed. A new shift whose turfs didn't save
  // opens with them waiting here (ShiftForm).
  const location = useLocation();
  const navigate = useNavigate();
  const handed = location.state;
  // Opened from the week screen: "← Shifts" goes back to that week.
  const backTo = /^\d{4}-\d{2}-\d{2}$/.test(String(handed?.week || '')) ? `/shifts?week=${handed.week}` : '/shifts';
  const [editTurfs, setEditTurfs] = useState(() => (Array.isArray(handed?.turfIds) ? handed.turfIds : null));
  const [turfBusy, setTurfBusy] = useState(false);
  const [turfError, setTurfError] = useState(() => (handed?.turfError ? st('shifts.page.turfsNotSaved', { error: handed.turfError }) : null));
  const [turfSaved, setTurfSaved] = useState(false);
  // Read once: a reload doesn't bring it back.
  useEffect(() => {
    if (handed?.turfIds) navigate(location.pathname, { replace: true, state: null });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['shift', id] });
    queryClient.invalidateQueries({ queryKey: ['shifts'] });
    queryClient.invalidateQueries({ queryKey: ['brief'] });
    queryClient.invalidateQueries({ queryKey: ['person'] });
    // Who's on it decides who has its walk lists.
    queryClient.invalidateQueries({ queryKey: ['shiftturfs'] });
    queryClient.invalidateQueries({ queryKey: ['turfs'] });
    queryClient.invalidateQueries({ queryKey: ['crew', id] });
    queryClient.invalidateQueries({ queryKey: ['volunteers'] });
  };
  // Volunteer books or drops their own spot (shift.join / shift.leave),
  // through the outbox: no signal, it waits on the phone ("Not sent yet").
  const selfAction = async (name) => {
    setJoinError(null);
    setClashAsk(false);
    setJoining(true);
    try {
      const r = await queueAction(name, { shift_id: id }, { who: shiftQ.data?.shift?.title });
      setLeaving(false);
      if (r.queued) return;
      // Joining may create the volunteer's supporter record; an older
      // server's "Your shifts" lookup searches persons, so refresh that too.
      queryClient.invalidateQueries({ queryKey: ['persons'] });
      refresh();
    } catch (e) {
      setJoinError(e.message);
    } finally {
      setJoining(false);
    }
  };
  // "Take back" on a "Count me in" still on the phone: it never goes, or
  // (it may already have reached the server) "Can't make it" follows it.
  const takeBack = async () => {
    setJoinError(null);
    const u = waiting ? undoQueued(waiting.cid) : null;
    if (u?.sent) await selfAction('shift.leave'); // it went just now: drop out again
  };

  // A copy kept on the phone still opens when the signal is gone; a shift
  // the server says is gone is gone.
  if (!validId || (shiftQ.isError && (!shiftQ.data || shiftQ.error?.status))) {
    return (
      <div className="ops-page">
        <Link to={backTo} className="ops-back">{st('shifts.page.back')}</Link>
        <p className="ops-empty">
          {!validId || shiftQ.error.status === 404 ? st('shifts.page.gone') : shiftQ.error.message}
        </p>
      </div>
    );
  }
  // isPending, not isLoading: a query paused offline is pending but not
  // fetching, and reading shiftQ.data below would throw.
  if (shiftQ.isPending) {
    return shiftQ.fetchStatus === 'paused' ? (
      <div className="ops-page">
        <Link to={backTo} className="ops-back">{st('shifts.page.back')}</Link>
        <p className="ops-empty">{st('shifts.page.offline')}</p>
      </div>
    ) : <p className="muted">{st('shifts.loading')}</p>;
  }

  const { shift, assignees } = shiftQ.data;
  const active = assignees.filter((a) => HOLDS_SPOT.includes(a.status));
  const room = roomText(shift, active.length);
  const full = !!shift.capacity && active.length >= shift.capacity;
  const href = safeHref(shift.link);
  const myEmail = String(me?.user?.email || '').toLowerCase();
  // The server marks the viewer's own row (is_me); older servers don't, so
  // fall back to matching the login email.
  const isMine = (a) => (typeof a.is_me === 'boolean'
    ? a.is_me
    : !!myEmail && String(a.email || '').toLowerCase() === myEmail);
  const onIt = !canDesk && active.some(isMine);
  // Checked in ("Here"): on the shift, past "Can't make it".
  const checkedIn = onIt && active.some((a) => isMine(a) && a.status === 'completed');
  const over = new Date(shift.ends_at || shift.starts_at) < new Date();
  const kind = kindOf(shift);
  // Its pin (its saved place's, else the words of a pin nobody has named).
  const pin = shift.place_lat != null && shift.place_lng != null ? { lat: shift.place_lat, lng: shift.place_lng } : pinPoint(shift.location);
  const unnamed = isPinName(shift.location);
  // "Directions" in the phone's Google Maps: to the pin, else to the words
  // (with the campaign's city when they have none). Texts, emails and
  // calendar files keep the search link (shiftkinds.js mapUrl).
  const directions = shift.location ? directionsUrl(pin || { address: shift.location, city: me?.org?.city, province: me?.org?.province }) : null;
  // Another shift of theirs at the same time (booked, or waiting on this phone).
  const clash = canDesk ? null : (mineQ.data?.shifts ?? []).map((x) => myHours(x, asBooking(waitingHours(outbox.items, x.id))))
    .find((x) => x.id !== shift.id
    && (x.mine || waitingSelf(outbox.items, x.id)?.name === 'shift.join') && !isOver(x, new Date()) && overlaps(x, shift)) || null;
  // A Mainstreet shift opens Mainstreeting with its place filled in — or,
  // at a point nobody has named, asking "Where are you?" (never the
  // coordinates, nor the place kept on the phone from another day).
  const mainstreet = kind.code === 'mainstreet' && !over
    ? `/mainstreet${!shift.location ? '' : unnamed ? '?ask=1' : `?place=${encodeURIComponent(shift.location.slice(0, 120))}`}` : null;
  const offered = allowed.data?.actions ?? [];
  const canJoin = offered.includes('shift.join');
  const canLeave = offered.includes('shift.leave');
  const providers = brief.data?.providers;
  const missingEmail = providers && !providers.email;
  const missingText = providers && !providers.text;
  // Neither connected: pressing it sends nothing, now or later — so its
  // button says "Save — nothing sends", never "Send".
  const nothingSends = !!(missingEmail && missingText);
  // Said before Send, and literally true: a channel that isn't connected
  // sends nothing, now or later.
  let providerNote = null;
  if (nothingSends) providerNote = st('shifts.notify.noBoth');
  else if (missingEmail) providerNote = st('shifts.notify.noEmail');
  else if (missingText) providerNote = st('shifts.notify.noText');
  // Desk: the yellow button is the job at hand. Open spots → fill them
  // ("Add volunteer"); full → tell the crew ("Notify everyone").
  const primary = over ? null : full ? 'notify' : 'add';
  const turfs = (canDesk ? deskTurfs.data?.turfs : null) ?? byShift[shift.id] ?? [];
  const noSignIn = new Set(turfs.length ? (deskTurfs.data?.no_sign_in ?? []) : []);
  const saveTurfs = async () => {
    setTurfError(null);
    setTurfBusy(true);
    try {
      await action('shift.turfs.set', { shift_id: shift.id, turf_ids: editTurfs });
      setEditTurfs(null);
      setTurfSaved(true);
      refresh();
    } catch (e) {
      setTurfError(e.message);
    } finally {
      setTurfBusy(false);
    }
  };
  // One or many: "Walk list: Newton block" / "Walk lists: Newton block, 72 Ave east".
  const oneList = turfs.length === 1;
  const walkHint = canDesk || over ? null
    : onIt ? st(oneList ? 'shifts.walk.onPhoneOne' : 'shifts.walk.onPhone')
      : !full && canJoin ? st(oneList ? 'shifts.walk.joinOne' : 'shifts.walk.join') : null;

  // The desk sets someone's own hours (shift.setHours) — needs signal.
  const saveHoursFor = async (a, h) => {
    setError(null);
    setRowBusy(a.assignment_id);
    try {
      await action('shift.setHours', { id: a.assignment_id, from: h.from, to: h.to });
    } catch (e) {
      setError(`${a.name}: ${e.message}`);
    } finally {
      setRowBusy(null);
      refresh();
    }
  };

  // ── "Change my hours": a volunteer's own part of the shift (shift.hours,
  // through the outbox — no signal, it waits on the phone and shows here). ──
  const myRow = active.find(isMine) || null;
  const hoursWaiting = waitingHours(outbox.items, id);
  const myBooking = asBooking(hoursWaiting) ?? myRow;
  const joinWaiting = waiting?.name === 'shift.join' && !waiting.undo && !onIt;
  // "Add to calendar" (while it isn't over): the Google and Outlook links
  // from the shift as kept, with this person's own hours when they have
  // them (those still waiting on this phone too); the file comes from the
  // server when the choices open.
  const calEvent = over ? null : shiftEvent(shift, {
    tz, booking: myBooking, appUrl: window.location.href.split('#')[0],
  });
  const addToCal = (disabled = false) => calEvent && <AddToCalendar kind="shift" id={shift.id} event={calEvent} disabled={disabled} />;
  const showHours = !canDesk && (offered.includes('shift.hours') || canJoin) && (onIt || joinWaiting)
    && waiting?.name !== 'shift.leave' && canPickHours(shift);
  const mineWords = hoursWords(shift, myBooking, tz);
  const anyTime = !mineWords && shift.drop_in;
  const openHours = () => { setHoursDraft(ownHours(myBooking)); setHoursError(null); setHoursOpen(true); };
  const saveHours = async () => {
    setHoursError(null);
    setHoursBusy(true);
    try {
      const r = await queueAction('shift.hours', { shift_id: id, from: hoursDraft.from, to: hoursDraft.to }, { who: shift.title });
      if (!r.queued) refresh();
    } catch (e) {
      // The server's sentence, in place; the line shows what it has.
      setHoursError(e.message);
    } finally {
      setHoursBusy(false);
      setHoursOpen(false);
    }
  };
  const hoursBlock = showHours && (
    <div className="shh-hours" role="group" aria-label={st('shifts.hours.aria')}>
      {!hoursOpen ? (
        <p className="shh-line">
          <span>{mineWords ?? (anyTime ? st('shifts.hours.anyTime', { hours: timeRange(shift.starts_at, shift.ends_at, tz) }) : st('shifts.hours.whole'))}</span>
          {hoursWaiting && <span className="chip obx-chip">{st('shifts.row.waiting')}</span>}
          <span aria-hidden="true">·</span>
          <button type="button" className="btn btn-quiet ops-tap" onClick={openHours}>
            {anyTime ? st('shifts.hours.tell') : st('shifts.hours.change')}
          </button>
        </p>
      ) : (
        <>
          {/* After a pick, Save my hours comes into view (clear of the phone's tab bar). */}
          <HoursPicker shift={shift} tz={tz} value={hoursDraft} disabled={hoursBusy}
            onChange={(v) => { setHoursDraft(v); requestAnimationFrame(() => hoursFoot.current?.scrollIntoView({ block: 'nearest' })); }} />
          <div className="shh-pick__foot" ref={hoursFoot}>
            <button type="button" className="btn btn-primary ops-tap" disabled={hoursBusy} onClick={saveHours}>
              {hoursBusy ? st('shifts.saving') : st('shifts.hours.save')}
            </button>
            <button type="button" className="btn btn-quiet ops-tap" disabled={hoursBusy} onClick={() => setHoursOpen(false)}>{st('shifts.cancel')}</button>
          </div>
        </>
      )}
      {hoursError && <p className="error" role="alert">{hoursError}</p>}
    </div>
  );

  const setStatus = async (a, status) => {
    setError(null);
    setRowBusy(a.assignment_id);
    queryClient.setQueryData(['shift', id], (cur) => cur && ({
      ...cur,
      assignees: cur.assignees.map((x) => (x.assignment_id === a.assignment_id ? { ...x, status } : x)),
    }));
    try {
      await action('shift.setStatus', { id: a.assignment_id, status });
    } catch (e) {
      setError(`${a.name}: ${e.message}`);
    } finally {
      setRowBusy(null);
      refresh();
    }
  };

  const unassign = async (a) => {
    setError(null);
    setRowBusy(a.assignment_id);
    try {
      await action('shift.unassign', { id: a.assignment_id });
      setAdded(null);
      setOpenId(null);
    } catch (e) {
      setError(`${a.name}: ${e.message}`);
    } finally {
      setRowBusy(null);
      refresh();
    }
  };

  const assign = async (person) => {
    setAddError(null);
    setAdded(null);
    try {
      await action('shift.assign', { shift_id: shift.id, person_id: person.id });
      setAdded(person.name);
      refresh();
    } catch (e) {
      setAddError(e.status === 409 ? `${person.name}: ${e.message}` : e.message);
    }
  };

  const notify = async () => {
    setNotifyError(null);
    setSending(true);
    try {
      const res = await action('shift.notify', { shift_id: shift.id });
      setResults(res.notified ?? []);
      setShowResults(false);
      setConfirming(false);
      refresh();
    } catch (e) {
      setNotifyError(e.message);
    } finally {
      setSending(false);
    }
  };

  // ── Desk blocks: whichever is `primary` sits under the spots number in
  // yellow; the other waits, quiet, under the roster. ──
  // While "Email + text N people?" is open, its Send is the job at hand, so
  // the yellow moves there and "+ Add volunteer" goes quiet.
  const addBlock = (isPrimary) => (
    <div className="ops-add" data-primary={isPrimary ? '' : undefined}>
      {!adding ? (
        <>
          <button type="button" className={`btn ops-tap${isPrimary ? ' ops-wide' : ''}${isPrimary && !confirming ? ' btn-primary' : ''}`}
            disabled={!online} onClick={() => { setAdding(true); setAdded(null); setAddError(null); }}>
            {st('shifts.add.button')}
          </button>
          {!online && <NeedsSignal>{st('shifts.needsSignal')}</NeedsSignal>}
        </>
      ) : (
        <>
          <label htmlFor="shift-add-person" className="eyebrow">{st('shifts.add.title')}</label>
          <PersonPicker
            id="shift-add-person"
            autoFocus
            roleHint={shift.role || null}
            excludeIds={assignees.map((a) => a.id)}
            excludeLabel={st('shifts.add.exclude')}
            placeholder={st('shifts.add.placeholder')}
            onPick={assign}
          />
          {full && <span className="ops-meta">{st('shifts.add.full')}</span>}
          <div className="ops-actions">
            <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAdding(false)}>{st('shifts.add.done')}</button>
          </div>
        </>
      )}
      {addError && <p className="error">{addError}</p>}
      {added && <p className="ops-done" role="status">{st('shifts.add.added', { name: added })}</p>}
    </div>
  );

  // Nobody on it yet → nothing to send, so the quiet Notify stays out of the way.
  const showNotify = active.length > 0 || !!results || !!notifyError;
  // "Notify again" only once someone was actually reached; a run that sent
  // nothing leaves it "Notify everyone" (pressing it is still the only way
  // a not-sent message goes out).
  const reachedNow = (results ?? []).some((r) => outcomeOf(r.email, r.text) === 'reached');
  const notifiedBefore = reachedNow
    || assignees.some((a) => outcomeOf(a.notify_email, a.notify_text) === 'reached' && !!a.notified_at);
  const summary = results?.length ? notifySummary(results) : null;
  const notifyBlock = (isPrimary) => showNotify && (
    <section className="ops-notify" data-notify="" aria-label={st('shifts.notify.aria')}>
      {!confirming ? (
        <button type="button" className={`btn ops-tap${isPrimary ? ' btn-primary ops-wide' : ''}`}
          disabled={active.length === 0 || !online}
          onClick={() => { setConfirming(true); setResults(null); setNotifyError(null); }}>
          {notifiedBefore ? st('shifts.notify.again') : st('shifts.notify.everyone')}
        </button>
      ) : (
        <div className="ops-confirm" role="group" aria-label={st('shifts.notify.sendAria')}>
          <span>{st('shifts.notify.ask', { people: people(active.length) })}</span>
          <button type="button" className="btn btn-primary ops-tap"
            onClick={notify} disabled={sending || !online}>
            {sending ? (nothingSends ? st('shifts.saving') : st('shifts.notify.sending')) : (nothingSends ? st('shifts.notify.saveOnly') : st('shifts.notify.send'))}
          </button>
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setConfirming(false)} disabled={sending}>
            {st('shifts.cancel')}
          </button>
        </div>
      )}
      {!online && active.length > 0 && <NeedsSignal />}
      {confirming && providerNote && (
        <span className="ops-meta">{providerNote} <Link to="/outreach/connect?connect=1">{st('shifts.notify.connect')}</Link></span>
      )}
      {notifyError && <p className="error">{notifyError}</p>}
      {results && (results.length === 0 ? (
        <span className="ops-meta" role="status">{st('shifts.notify.nobody')}</span>
      ) : (
        <>
          {/* Say "Sent" only for people a message actually reached. Without a
              provider nothing is sent and nothing sends later: say which
              channel to connect, then Notify again. */}
          <p className={summary.ok ? 'ops-done' : 'ops-done ops-done--wait'} role="status">{summary.text}</p>
          <button type="button" className="ops-more disclose" aria-expanded={showResults} aria-controls="notify-results"
            onClick={() => setShowResults((v) => !v)}>
            {st('shifts.notify.details')}
          </button>
          {showResults && (
          <ul className="ops-results" id="notify-results" aria-label={st('shifts.notify.results')}>
            {results.map((r) => (
              <li key={r.person_id}>
                <span>{r.name}</span>
                <span className="chips">
                  <NotifyChip channel="email" status={r.email} />
                  <NotifyChip channel="text" status={r.text} />
                </span>
              </li>
            ))}
          </ul>
          )}
        </>
      ))}
    </section>
  );

  const callOff = async () => {
    setOffError(null);
    setOffBusy(true);
    try {
      await action('shift.delete', { id: shift.id });
      queryClient.removeQueries({ queryKey: ['shift', id] });
      refresh();
      // The board opens without it, not with it for a moment.
      await queryClient.refetchQueries({ queryKey: ['shifts'] }).catch(() => {});
      navigate(backTo);
    } catch (e) {
      setOffError(e.message);
      setOffBusy(false);
    }
  };

  if (canDesk && editing) {
    return (
      <div className="ops-page">
        <Link to={backTo} className="ops-back">{st('shifts.page.back')}</Link>
        <h1>{st('shifts.form.edit')}</h1>
        <EditShiftForm shift={shift} booked={active.length} tz={tz} onClose={() => setEditing(false)}
          onSaved={(r) => { setEditing(false); setEdited(r); refresh(); }} />
      </div>
    );
  }

  return (
    <div className="ops-page">
      <Link to={backTo} className="ops-back">{st('shifts.page.back')}</Link>
      <h1>{shift.title}</h1>
      {/* Events (server/ext/gatherings): its event page, or "Make this an event page". */}
      {canDesk && <ShiftEvent shift={shift} me={me} moved={Boolean(edited?.tellTickets)} />}
      <DoorLink shift={shift} me={me} booked={onIt} />
      {canDesk && (
        <div className="ops-actions ops-shift-tools">
          <button type="button" className="btn btn-quiet ops-tap" disabled={!online || offBusy}
            onClick={() => { setEditing(true); setEdited(null); setCallingOff(false); }}>
            {st('shifts.page.edit')}
          </button>
          {!callingOff ? (
            <button type="button" className="btn btn-quiet ops-tap" disabled={!online}
              onClick={() => { setCallingOff(true); setOffError(null); }}>
              {st('shifts.off.button')}
            </button>
          ) : (
            <div className="ops-confirm" role="group" aria-label={st('shifts.off.aria')}>
              <span>
                {st('shifts.off.ask')}
                {active.length > 0 && ` ${st('shifts.off.untold', { people: people(active.length) })}`}
              </span>
              <button type="button" className="btn ops-danger ops-tap" disabled={offBusy || !online} onClick={callOff}>
                {offBusy ? st('shifts.off.busy') : st('shifts.off.yes')}
              </button>
              <button type="button" className="btn btn-quiet ops-tap" disabled={offBusy} onClick={() => setCallingOff(false)}>
                {st('shifts.off.keep')}
              </button>
            </div>
          )}
          {!online && <NeedsSignal>{st('shifts.needsSignal')}</NeedsSignal>}
          {edited && !edited.moved && <span className="ops-done" role="status">{st('shifts.saved')}</span>}
        </div>
      )}
      {offError && <p className="error" role="alert">{offError}</p>}
      {canDesk && edited?.moved && !confirming && (
        <div className="ops-moved" role="status">
          <span>{st('shifts.page.moved', { n: active.length, people: people(active.length) })}</span>
          <button type="button" className="btn btn-primary ops-tap"
            onClick={() => {
              setConfirming(true); setResults(null); setNotifyError(null); setEdited(null);
              requestAnimationFrame(() => document.querySelector('.ops-notify[data-notify]')?.scrollIntoView({ block: 'center' }));
            }}>
            {st('shifts.page.tell')}
          </button>
        </div>
      )}
      <div className="ops-lines">
        {(shift.kind || shift.role || (canDesk && shift.public)) && (
          <span className="ops-chips">
            {shift.kind && <span className="chip sch-kindchip" style={kindVars(kind)}><KindIcon kind={kind} />{kind.label}</span>}
            {shift.role && <span className="chip">{roleLabel(shift.role)}</span>}
            {canDesk && shift.public && <span className="chip">{st('shifts.page.public')}</span>}
          </span>
        )}
        {/* "Drop in" for everyone, before booking too: the same words as the list's row. */}
        <span className="when">{shift.drop_in ? st('shifts.row.dropIn', { hours: `${longDay(shift.starts_at, tz)} · ${timeRange(shift.starts_at, shift.ends_at, tz)}` }) : `${longDay(shift.starts_at, tz)} · ${timeRange(shift.starts_at, shift.ends_at, tz)}`}</span>
        {shift.location && <span>{pin ? placeLabel(shift.location) : shift.location}</span>}
        {directions && (
          <a className="sch-maplink" href={directions} target="_blank" rel="noopener noreferrer"
            aria-label={st('shifts.page.directionsAria', { place: pin ? placeLabel(shift.location) : shift.location })}>{st('shifts.page.directions')}</a>
        )}
        {canDesk && unnamed && shift.place_id && !over && (
          <NameIt bare key={shift.place_id} place={{ id: shift.place_id, name: shift.location }} onNamed={refresh} />
        )}
        {shift.instructions && <span className="note">{shift.instructions}</span>}
        {shift.link && (href
          ? <a href={href} target="_blank" rel="noopener noreferrer">{shift.link.replace(/^https?:\/\//i, '')}</a>
          : <span>{shift.link}</span>)}
      </div>
      {(canDesk || (!onIt && waiting?.name !== 'shift.join')) && addToCal()}

      {(turfs.length > 0 || canDesk) && (
        <section className="st-walk" aria-label={st('shifts.walk.many')}>
          {turfs.length > 0 && (
            <p className="st-walk__line">
              <strong>{st(oneList ? 'shifts.walk.one' : 'shifts.walk.many')}:</strong> {turfNames(turfs)}
              {walkHint && <span className="st-walk__hint"> — {walkHint}</span>}
            </p>
          )}
          {canDesk && (editTurfs === null ? (
            <div className="ops-actions">
              <button type="button" className="btn btn-quiet ops-tap" disabled={!online}
                onClick={() => { setEditTurfs(turfs.map((t) => t.id)); setTurfSaved(false); setTurfError(null); }}>
                {turfs.length ? st('shifts.walk.change') : st('shifts.walk.add')}
              </button>
              {!online && <NeedsSignal>{st('shifts.needsSignal')}</NeedsSignal>}
              {turfSaved && <span className="ops-done" role="status">{st('shifts.saved')}</span>}
            </div>
          ) : (
            <div className="st-walk__edit">
              <TurfPicker id="shift-turfs-edit" value={editTurfs} onChange={setEditTurfs} disabled={turfBusy} />
              <span className="ops-meta">{st('shifts.form.turfsHint')}</span>
              <div className="ops-actions">
                <button type="button" className="btn ops-solid ops-tap" disabled={turfBusy || !online} onClick={saveTurfs}>
                  {turfBusy ? st('shifts.saving') : st('shifts.form.save')}
                </button>
                <button type="button" className="btn btn-quiet ops-tap" disabled={turfBusy}
                  onClick={() => { setEditTurfs(null); setTurfError(null); }}>
                  {st('shifts.cancel')}
                </button>
              </div>
              {!online && <NeedsSignal>{st('shifts.needsSignal')}</NeedsSignal>}
            </div>
          ))}
          {turfError && <p className="error" role="alert">{turfError}</p>}
        </section>
      )}

      <div className="ops-spots" aria-label={shift.capacity ? st('shifts.fill.aria', { count: active.length, capacity: shift.capacity }) : room}>
        {/* "Nobody yet" is said, not shouted: the big figure is for a count. */}
        <span className="n" data-none={room === nobody() ? '' : undefined}>{room}</span>
        <SpotsBar filled={active.length} capacity={shift.capacity} />
      </div>

      {showingCopy(shiftQ) && <p className="ops-copy"><span className="chip obx-copy">{st('shifts.list.copy')}</span></p>}

      {!canDesk && (
        <section className="ops-notify" aria-label={st('shifts.spot.aria')}>
          {waiting?.name === 'shift.join' && waiting.undo ? (
            <p className="ops-pending" role="status">{st('shifts.spot.takenBack')} <span className="chip obx-chip">{st('shifts.row.waiting')}</span></p>
          ) : waiting?.name === 'shift.join' && !onIt ? (
            <div className="ops-confirm">
              <p className="ops-pending" role="status">{st('shifts.row.join')} <span className="chip obx-chip">{st('shifts.row.waiting')}</span></p>
              <button type="button" className="btn btn-quiet ops-tap" disabled={joining} onClick={takeBack}>{st('shifts.spot.takeBack')}</button>
            </div>
          ) : null}
          {joinWaiting && !waiting.undo ? hoursBlock : null}
          {joinWaiting ? addToCal(true) : null}
          {waiting?.name === 'shift.join' && (waiting.undo || !onIt) ? null : onIt ? (
            <>
              <span className="ops-onit" role="status"><span aria-hidden="true">✓</span> {st('shifts.spot.on')}</span>
              {hoursBlock}
              {addToCal()}
              {waiting?.name === 'shift.leave' ? (
                <p className="ops-pending" role="status">{st('shifts.status.declined')} <span className="chip obx-chip">{st('shifts.row.waiting')}</span></p>
              ) : canLeave && !over && !checkedIn && (!leaving ? (
                <button type="button" className="btn btn-quiet ops-tap" disabled={joining}
                  onClick={() => { setLeaving(true); setJoinError(null); }}>
                  {st('shifts.status.declined')}
                </button>
              ) : (
                <div className="ops-confirm" role="group" aria-label={st('shifts.status.declined')}>
                  <span>{st('shifts.spot.leaveAsk')}</span>
                  <button type="button" className="btn ops-danger ops-tap" disabled={joining}
                    onClick={() => selfAction('shift.leave')}>
                    {joining ? st('shifts.saving') : st('shifts.yes')}
                  </button>
                  <button type="button" className="btn btn-quiet ops-tap" disabled={joining}
                    onClick={() => setLeaving(false)}>
                    {st('shifts.no')}
                  </button>
                </div>
              ))}
            </>
          ) : over || full ? null : canJoin && clashAsk && clash ? (
            <div className="ops-confirm" role="group" aria-label={st('shifts.clash.aria')}>
              <span>{st('shifts.clash.ask', { title: clash.title, hours: timeRange(clash.starts_at, clash.ends_at, tz) })}</span>
              <button type="button" className="btn btn-primary ops-tap" disabled={joining} onClick={() => selfAction('shift.join')}>
                {joining ? st('shifts.saving') : st('shifts.yes')}
              </button>
              <button type="button" className="btn btn-quiet ops-tap" disabled={joining} onClick={() => setClashAsk(false)}>{st('shifts.no')}</button>
            </div>
          ) : over || full ? null : canJoin ? (
            <button type="button" className="btn btn-primary ops-tap ops-wide" disabled={joining}
              onClick={() => (clash ? setClashAsk(true) : selfAction('shift.join'))}>
              {joining ? st('shifts.saving') : st('shifts.row.join')}
            </button>
          ) : !allowed.isPending ? (
            <p className="ops-empty">{st('shifts.spot.ask')}</p>
          ) : null}
          {joinError && <p className="error" role="alert">{joinError}</p>}
          {onIt && mainstreet && <Link className={`btn ops-tap ops-wide${hoursOpen ? '' : ' btn-primary'}`} to={mainstreet}>{st('shifts.page.mainstreet')}</Link>}
        </section>
      )}
      {canDesk && mainstreet && (
        <div className="ops-actions sch-daytool"><Link className="btn ops-tap" to={mainstreet}>{st('shifts.page.mainstreet')}</Link></div>
      )}

      {canDesk && primary === 'add' && addBlock(true)}
      {canDesk && primary === 'notify' && notifyBlock(true)}

      {/* The crew board: drag people on, and onto its turfs (ShiftCrew.jsx). */}
      {canDesk && (online
        ? <ShiftCrew shiftId={shift.id} tz={tz} canMap={(me?.areas ?? []).includes('map')} onChanged={refresh} />
        : <NeedsSignalLine>{st('shifts.page.crewOffline')}</NeedsSignalLine>)}

      {canDesk && online && assignees.length > 0 ? (
        <button type="button" className="ops-more disclose st-roster-toggle" aria-expanded={rosterOpen} aria-controls="shift-roster"
          onClick={() => setRosterOpen((v) => !v)}>
          {st('shifts.page.roster', { count: assignees.length })}
        </button>
      ) : (
        <span className="eyebrow ops-label">{st('shifts.page.onShift', { count: canDesk ? assignees.length : active.length })}</span>
      )}
      {error && <p className="error">{error}</p>}
      {canDesk && online && assignees.length > 0 && !rosterOpen ? null : (canDesk ? assignees : active).length === 0 ? (
        <p className="ops-empty">{st('shifts.page.nobody')}</p>
      ) : !canDesk ? (
        <ul className="ops-plain-list">
          {active.map((a) => <NameRow key={a.assignment_id} a={a} isMe={isMine(a)} />)}
        </ul>
      ) : (
        <ul className="ops-rows" id="shift-roster">
          {assignees.map((a) => (
            <AssigneeRow
              key={a.assignment_id}
              a={a}
              shift={shift}
              tz={tz}
              open={openId === a.assignment_id}
              onToggle={() => setOpenId((cur) => (cur === a.assignment_id ? null : a.assignment_id))}
              canDesk={canDesk}
              busy={rowBusy === a.assignment_id}
              onStatus={(status) => setStatus(a, status)}
              onRemove={() => unassign(a)}
              onHours={(h) => saveHoursFor(a, h)}
              noSignIn={noSignIn.has(a.assignment_id)}
            />
          ))}
        </ul>
      )}

      {canDesk && (
        <div className="ops-after">
          {primary !== 'add' && addBlock(false)}
          {primary !== 'notify' && notifyBlock(false)}
        </div>
      )}
    </div>
  );
}

export default function Shifts() {
  const { id } = useParams();
  const { me } = useOutletContext() ?? {};
  // Shift writes are desk work (manager / treasurer / staff); volunteers can read.
  const canDesk = me?.role !== 'volunteer';
  return id
    ? <ShiftDetail key={id} id={id} canDesk={canDesk} me={me} />
    : <ShiftList canDesk={canDesk} me={me} />;
}

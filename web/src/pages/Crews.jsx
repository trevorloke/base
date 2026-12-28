// Crews: who's out (server/ext/crews, build plan WP-29). The shifts of the
// next two weeks as seats, day by day, the short ones marked. A short shift
// offers "Find people to ask": the volunteers free then, nearest first,
// each of whom is asked at most once for it. They answer in their own app
// (components/CrewAsks.jsx); this screen shows how the asks stand.
import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import english from '@base-win/shared/i18n/en/crews.js';
import { liveT } from '../lang-store.js';
import { action, apiGet, noAnswer } from '../api.js';
import { longDay, timeRange, zoneOf } from '../components/shiftTime.js';
import './shifts.css';
import './crews.css';

const t = liveT(english);
export const CREWS_KEY = ['crews'];

function Ask({ shift, onDone }) {
  const q = useQuery({ queryKey: [...CREWS_KEY, 'nearest', shift.id], queryFn: ({ signal }) => apiGet(`/crews/${shift.id}/nearest`, { signal }), gcTime: 0 });
  const [off, setOff] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const people = q.data?.people ?? [];
  // The nearest, as many as the shift is short, are ticked to begin with.
  const ticked = (p, i) => (off.has(p.id) ? false : off.has(`+${p.id}`) || i < shift.short);
  const chosen = people.filter(ticked);
  const flip = (p, i) => setOff((old) => {
    const next = new Set(old);
    if (ticked(p, i)) { next.delete(`+${p.id}`); next.add(p.id); } else { next.delete(p.id); next.add(`+${p.id}`); }
    return next;
  });
  const send = async () => {
    setBusy(true); setError(null);
    try {
      const r = await action('crew.ask', { shift_id: shift.id, person_ids: chosen.map((p) => p.id) });
      onDone(r.asked);
    } catch (e) {
      setError(noAnswer(e) ? t('crews.failed') : e.message);
      setBusy(false);
    }
  };
  if (q.isPending) return <p className="crew-pick__note">{t('crews.finding')}</p>;
  if (q.isError) return <p className="error" role="alert">{t('crews.failed')}</p>;
  if (!people.length) return <p className="crew-pick__note" data-testid="crew-nobody">{t('crews.nobody')}</p>;
  return (
    <fieldset className="crew-pick">
      <legend>{t('crews.pick.h')}</legend>
      <ul>
        {people.map((p, i) => (
          <li key={p.id}>
            <label>
              <input type="checkbox" checked={ticked(p, i)} onChange={() => flip(p, i)} />
              <span className="crew-pick__name">{p.name}</span>
              <span className="crew-pick__km">{p.km == null ? t('crews.pick.noPlace') : t('crews.pick.km', { km: p.km })}</span>
            </label>
          </li>
        ))}
      </ul>
      <p className="crew-pick__note">{t('crews.pick.note')}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="crew-pick__acts">
        <button type="button" className="btn btn-primary" disabled={busy || chosen.length === 0} onClick={send}>
          {busy ? t('crews.asking') : t('crews.ask', { n: chosen.length })}
        </button>
        <button type="button" className="btn" onClick={() => onDone(null)}>{t('crews.cancel')}</button>
      </div>
    </fieldset>
  );
}

function Seat({ shift, tz, open, onOpen, onDone, note }) {
  const { asks } = shift;
  const lines = [
    asks.waiting > 0 && t('crews.asks.waiting', { n: asks.waiting }),
    asks.yes > 0 && t('crews.asks.yes', { n: asks.yes }),
    asks.no > 0 && t('crews.asks.no', { n: asks.no }),
  ].filter(Boolean);
  return (
    <li className="crew-seat" data-testid="crew-seat" data-short={shift.short > 0 ? 'yes' : undefined}>
      <div className="crew-seat__head">
        <h3 className="crew-seat__title"><Link to={`/shifts/${shift.id}`}>{shift.title}</Link></h3>
        {shift.capacity != null && (
          <span className="crew-chip" data-short={shift.short > 0 ? 'yes' : undefined}>
            {shift.short > 0 ? t('crews.short', { n: shift.short }) : t('crews.full')}
          </span>
        )}
      </div>
      <p className="crew-seat__when">{timeRange(shift.starts_at, shift.ends_at, tz)}</p>
      {(shift.turfs.length > 0 || shift.location) && (
        <p className="crew-seat__where">{shift.turfs.length ? t('crews.where.turfs', { turfs: shift.turfs.join(', ') }) : shift.location}</p>
      )}
      <p className="crew-seat__seats">
        {shift.capacity != null ? t('crews.seats', { filled: shift.filled, capacity: shift.capacity }) : t('crews.seatsOpen', { n: shift.filled })}
      </p>
      {lines.length > 0 && <p className="crew-seat__asks" data-testid="crew-asks-line">{lines.join(' · ')}</p>}
      {note != null && <p role="status" className="crew-seat__note">{t('crews.asked', { n: note })}</p>}
      {shift.short > 0 && !open && (
        <button type="button" className="btn crew-seat__find" onClick={onOpen}>{t('crews.find')}</button>
      )}
      {open && <Ask shift={shift} onDone={onDone} />}
    </li>
  );
}

export default function Crews() {
  const { me } = useOutletContext() ?? {};
  const qc = useQueryClient();
  const tz = zoneOf(me);
  const q = useQuery({ queryKey: CREWS_KEY, queryFn: ({ signal }) => apiGet('/crews', { signal }), refetchInterval: 30_000 });
  const [open, setOpen] = useState(null);
  const [notes, setNotes] = useState({});
  const data = q.data;
  const days = [];
  for (const s of data?.shifts ?? []) {
    const day = longDay(s.starts_at, tz);
    if (days.at(-1)?.day !== day) days.push({ day, shifts: [] });
    days.at(-1).shifts.push(s);
  }
  const done = (id) => (asked) => {
    setOpen(null);
    if (asked != null) { setNotes((n) => ({ ...n, [id]: asked })); qc.invalidateQueries({ queryKey: CREWS_KEY }); }
  };
  return (
    <div className="page crews-page">
      <Link className="ops-back" to="/">{t('crews.back')}</Link>
      <h1>{t('crews.title')}</h1>
      {data && <p className="crews-about">{t('crews.about', { days: data.days })}</p>}
      {q.isPending && <p>{t('crews.loading')}</p>}
      {q.isError && <p className="error" role="alert">{t('crews.failed')}</p>}
      {data && data.shifts.length === 0 && (
        <p className="crews-empty">{t('crews.empty', { days: data.days })} <Link to="/shifts">{t('crews.emptyLink')}</Link></p>
      )}
      {data && data.shifts.length > 0 && (
        <p className="crews-total" data-testid="crews-total">{data.short > 0 ? t('crews.short.total', { n: data.short }) : t('crews.short.none')}</p>
      )}
      {days.map((d) => (
        <section key={d.day} className="crews-day">
          <h2>{d.day}</h2>
          <ul className="crews-list">
            {d.shifts.map((s) => (
              <Seat key={s.id} shift={s} tz={tz} open={open === s.id} onOpen={() => setOpen(s.id)} onDone={done(s.id)} note={notes[s.id]} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

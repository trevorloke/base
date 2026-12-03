// Events (/gatherings): the campaign's event pages, coming up and past, each
// with how many are going of the room, and "New event". An event is always
// one shift (kind Event): its time, place and room are the shift's. Only
// shown while a manager has turned events on (Team → Settings); the server
// answers "not found" otherwise. Words: shared/i18n/en/events.js.
import { useState } from 'react';
import { Link, Navigate, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fromInput } from '@base-win/shared/dayparts';
import { action, apiGet } from '../api.js';
import { NoSignal, noSignal } from '../components/NoSignal.jsx';
import { whenText, zoneOf } from '../components/shiftTime.js';
import { KINDS, eventsOn, goingWords, kindWord, t } from '../events-words.js';
import './shifts.css';
import './gatherings.css';

export const useGatherings = (me) => useQuery({ queryKey: ['gatherings'], queryFn: () => apiGet('/gatherings'), enabled: eventsOn(me), retry: false });

function Row({ g, tz }) {
  return (
    <li className="ops-item">
      <Link className="ops-row" to={`/gatherings/${g.id}`}>
        <span className="ops-row__main">
          <span className="ops-row__name">{g.title}</span>
          <span className="ops-row__sub">
            {whenText(g.starts_at, tz)}
            {g.location ? ` · ${g.location}` : ''}
            <span className="chip">{kindWord(g.type)}</span>
            {g.cancelled_at ? <span className="chip ev-chip--off">{t('events.list.cancelled')}</span>
              : <span className="chip">{g.published_at ? t('events.list.onSite') : t('events.list.draft')}</span>}
          </span>
        </span>
        <span className="ops-row__end"><span className="ev-going">{goingWords(g)}</span></span>
      </Link>
    </li>
  );
}

function NewEvent({ tz, onClose }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [f, setF] = useState({ title: '', starts: '', ends: '', location: '', capacity: '', type: 'other' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  const save = async (e) => {
    e.preventDefault();
    const startsAt = fromInput(f.starts, tz);
    const endsAt = f.ends ? fromInput(f.ends, tz) : null;
    if (!f.title.trim()) { setError(t('events.new.needName')); return; }
    if (!startsAt) { setError(t('events.new.needStart')); return; }
    if (endsAt && new Date(endsAt) <= new Date(startsAt)) { setError(t('events.new.endAfter')); return; }
    setBusy(true); setError(null);
    try {
      const r = await action('gathering.create', {
        title: f.title.trim(), starts_at: startsAt, ends_at: endsAt, location: f.location.trim() || null,
        capacity: f.capacity ? Number(f.capacity) : null, type: f.type,
      });
      await qc.invalidateQueries({ queryKey: ['gatherings'] });
      navigate(`/gatherings/${r.gathering.id}`);
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <form className="ev-card" onSubmit={save} aria-labelledby="ev-new-h" data-testid="event-new">
      <h2 id="ev-new-h">{t('events.new.title')}</h2>
      <div className="field"><label htmlFor="ev-title">{t('events.new.name')}</label><input id="ev-title" className="input" value={f.title} onChange={set('title')} maxLength={300} autoFocus /></div>
      <div className="ev-two">
        <div className="field"><label htmlFor="ev-starts">{t('events.new.starts')}</label><input id="ev-starts" className="input" type="datetime-local" value={f.starts} onChange={set('starts')} /></div>
        <div className="field"><label htmlFor="ev-ends">{t('events.new.ends')}</label><input id="ev-ends" className="input" type="datetime-local" value={f.ends} onChange={set('ends')} /></div>
      </div>
      <div className="field"><label htmlFor="ev-where">{t('events.new.where')}</label><input id="ev-where" className="input" value={f.location} onChange={set('location')} maxLength={400} /></div>
      <div className="ev-two">
        <div className="field">
          <label htmlFor="ev-room">{t('events.new.room')}</label>
          <input id="ev-room" className="input" type="number" min="1" inputMode="numeric" value={f.capacity} onChange={set('capacity')} aria-describedby="ev-room-hint" />
          <p id="ev-room-hint" className="muted ev-hint">{t('events.new.roomHint')}</p>
        </div>
        <div className="field">
          <label htmlFor="ev-kind">{t('events.new.kind')}</label>
          <select id="ev-kind" className="input" value={f.type} onChange={set('type')}>
            {KINDS.map((k) => <option key={k} value={k}>{kindWord(k)}</option>)}
          </select>
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ops-actions">
        <button type="submit" className="btn ops-tap ops-solid" disabled={busy}>{t('events.new.save')}</button>
        <button type="button" className="btn btn-quiet ops-tap" onClick={onClose}>{t('events.new.cancel')}</button>
      </div>
    </form>
  );
}

export default function Gatherings() {
  const { me } = useOutletContext() ?? {};
  const tz = zoneOf(me);
  const list = useGatherings(me);
  // ?new=1: the command bar's "New event".
  const [params] = useSearchParams();
  const [making, setMaking] = useState(params.get('new') === '1');
  if (!eventsOn(me)) return <Navigate to="/" replace />;
  const up = list.data?.upcoming ?? [];
  const past = list.data?.past ?? [];
  return (
    <div className="ops-page ev-page">
      <div className="ops-head">
        <h1>{t('events.list.title')}</h1>
        <div className="ops-head__actions">
          {!making && <button type="button" className="btn ops-tap ops-solid" onClick={() => setMaking(true)}>{t('events.new.open')}</button>}
        </div>
      </div>
      {making && <NewEvent tz={tz} onClose={() => setMaking(false)} />}
      {noSignal(list) ? <NoSignal />
        : list.isPending ? <p className="ops-meta" role="status">{t('events.list.loading')}</p>
          : list.isError ? (
            <div className="ops-empty-block">
              <p className="ops-empty">{t('events.list.unavailable')}</p>
              <button type="button" className="btn ops-tap" onClick={() => list.refetch()}>{t('events.list.retry')}</button>
            </div>
          ) : (
            <>
              <h2 className="ev-h">{t('events.list.upcoming')}</h2>
              {up.length ? <ul className="ops-rows" data-testid="events-upcoming">{up.map((g) => <Row key={g.id} g={g} tz={tz} />)}</ul>
                : <p className="ops-empty">{t('events.list.none')}</p>}
              <h2 className="ev-h">{t('events.list.past')}</h2>
              {past.length ? <ul className="ops-rows">{past.map((g) => <Row key={g.id} g={g} tz={tz} />)}</ul>
                : <p className="ops-meta">{t('events.list.nonePast')}</p>}
            </>
          )}
    </div>
  );
}

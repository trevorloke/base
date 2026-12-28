// The asks waiting on me (server/ext/crews): the desk asked whether I can
// take a seat on a short shift. Yes takes it, as "Count me in" does; no
// leaves it. Shown on Today to whoever was asked, and nothing when nobody
// asked. The server's own words say why a yes was refused (the shift filled).
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import english from '@base-win/shared/i18n/en/crews.js';
import { liveT } from '../lang-store.js';
import { action, apiGet, noAnswer } from '../api.js';
import { longDay, timeRange, zoneOf } from './shiftTime.js';
import './crew-asks.css';

const t = liveT(english);
export const ASKS_KEY = ['crewAsks'];

export default function CrewAsks({ me }) {
  const qc = useQueryClient();
  const tz = zoneOf(me);
  const q = useQuery({ queryKey: ASKS_KEY, queryFn: ({ signal }) => apiGet('/crews/asks', { signal }), refetchInterval: 60_000, retry: 0 });
  const [busy, setBusy] = useState(null);
  const [said, setSaid] = useState(null);
  const [error, setError] = useState(null);
  const answer = async (ask, value) => {
    setBusy(ask.id); setError(null);
    try {
      await action('crew.answer', { ask_id: ask.id, answer: value });
      setSaid(value);
      qc.invalidateQueries({ queryKey: ASKS_KEY });
      qc.invalidateQueries({ queryKey: ['brief'] });
    } catch (e) {
      setError(noAnswer(e) ? t('crews.mine.failed') : e.message);
    } finally {
      setBusy(null);
    }
  };
  const asks = q.data?.asks ?? [];
  if (!asks.length && !said) return null;
  return (
    <section className="crew-asks" aria-labelledby="crew-asks-h">
      {asks.length > 0 && <h2 className="today-h" id="crew-asks-h">{t('crews.mine.h')}</h2>}
      {said && <p className="crew-asks__said" role="status">{t(said === 'yes' ? 'crews.mine.saidYes' : 'crews.mine.saidNo')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="crew-asks__list">
        {asks.map((a) => (
          <li key={a.id} className="crew-ask" data-testid="crew-ask">
            <p className="crew-ask__what">{t('crews.mine.line', { title: a.title, day: longDay(a.starts_at, tz), hours: timeRange(a.starts_at, a.ends_at, tz) })}</p>
            {(a.turfs.length > 0 || a.location) && (
              <p className="crew-ask__where">{a.turfs.length ? t('crews.mine.where', { turfs: a.turfs.join(', ') }) : a.location}</p>
            )}
            <div className="crew-ask__acts">
              <button type="button" className="btn btn-primary" disabled={busy === a.id} onClick={() => answer(a, 'yes')}>{t('crews.mine.yes')}</button>
              <button type="button" className="btn" disabled={busy === a.id} onClick={() => answer(a, 'no')}>{t('crews.mine.no')}</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

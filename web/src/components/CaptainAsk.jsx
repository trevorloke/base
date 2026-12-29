// A captain asks their own crew (GET /api/crews/captain, crew.askMine,
// server/ext/crews): the shifts still short, and one button that asks every
// crew member who is free then. Counts only: a captain is never shown who
// is free and who is not. Nothing shows for anyone who captains no turf, or
// while no shift is short.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import english from '@base-win/shared/i18n/en/myblocks.js';
import { liveT } from '../lang-store.js';
import { action, apiGet, noAnswer } from '../api.js';
import { longDay, timeRange, zoneOf } from './shiftTime.js';
import './crew-asks.css';

const t = liveT(english);
export const CAPTAIN_ASK_KEY = ['crews', 'captain'];

export default function CaptainAsk({ me }) {
  const qc = useQueryClient();
  const tz = zoneOf(me);
  const q = useQuery({ queryKey: CAPTAIN_ASK_KEY, queryFn: ({ signal }) => apiGet('/crews/captain', { signal }), refetchInterval: 60_000, retry: 0 });
  const [busy, setBusy] = useState(null);
  const [said, setSaid] = useState(null);
  const [error, setError] = useState(null);
  const ask = async (s) => {
    setBusy(s.id); setError(null); setSaid(null);
    try {
      const r = await action('crew.askMine', { shift_id: s.id });
      setSaid(r.asked > 0 ? t('myblocks.ask.asked', { n: r.asked }) : t('myblocks.ask.none'));
      qc.invalidateQueries({ queryKey: CAPTAIN_ASK_KEY });
    } catch (e) {
      setError(noAnswer(e) ? t('myblocks.ask.failed') : e.message);
    } finally {
      setBusy(null);
    }
  };
  const d = q.data;
  if (!d?.captain || (!d.shifts.length && !said)) return null;
  return (
    <section className="crew-asks" aria-labelledby="captain-ask-h" data-testid="captain-ask">
      <h2 className="today-h" id="captain-ask-h">{t('myblocks.ask.h')}</h2>
      {said && <p className="crew-asks__said" role="status">{said}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <ul className="crew-asks__list">
        {d.shifts.map((s) => (
          <li key={s.id} className="crew-ask" data-testid="captain-ask-shift">
            <p className="crew-ask__what">{t('myblocks.ask.line', { title: s.title, day: longDay(s.starts_at, tz), hours: timeRange(s.starts_at, s.ends_at, tz) })}</p>
            <p className="crew-ask__where">{t('myblocks.ask.short', { n: s.short })}{s.turfs.length > 0 ? ` · ${s.turfs.join(', ')}` : (s.location ? ` · ${s.location}` : '')}</p>
            {(s.asks.waiting + s.asks.yes + s.asks.no) > 0 && (
              <p className="crew-ask__where" data-testid="captain-ask-answers">{t('myblocks.ask.answers', { yes: s.asks.yes, no: s.asks.no, waiting: s.asks.waiting })}</p>
            )}
            <div className="crew-ask__acts">
              {s.can_ask > 0
                ? <button type="button" className="btn btn-primary" disabled={busy === s.id} onClick={() => ask(s)}>{t('myblocks.ask.button', { n: s.can_ask })}</button>
                : <span className="crew-ask__where">{t('myblocks.ask.nobody')}</span>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

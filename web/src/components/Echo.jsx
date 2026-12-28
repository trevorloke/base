// The Echo (server/ext/echo): what this member logged, since done by
// someone else. Today a sign they asked for that the crew has put up. Only
// what they have not seen yet; "Got it" marks it read. Nothing shows when
// there is no news.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import english from '@base-win/shared/i18n/en/echo.js';
import { liveT } from '../lang-store.js';
import { action, apiGet, noAnswer } from '../api.js';
import { longDay, zoneOf } from './shiftTime.js';
import './echo.css';

const t = liveT(english);
export const ECHO_KEY = ['echo'];

export default function Echo({ me }) {
  const qc = useQueryClient();
  const tz = zoneOf(me);
  const q = useQuery({ queryKey: ECHO_KEY, queryFn: ({ signal }) => apiGet('/echo', { signal }), refetchInterval: 60_000, retry: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const news = (q.data?.items ?? []).filter((i) => i.unseen);
  if (!news.length) return null;
  const seen = async () => {
    setBusy(true); setError(null);
    try {
      await action('echo.seen', {});
      await qc.invalidateQueries({ queryKey: ECHO_KEY });
    } catch (e) {
      setError(noAnswer(e) ? t('echo.failed') : e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="echo" aria-labelledby="echo-h" data-testid="echo">
      <h2 className="today-h" id="echo-h">{t('echo.h')}</h2>
      <ul className="echo__list">
        {news.map((i) => (
          <li key={i.id} className="echo__item">
            <p className="echo__what">{i.address ? t('echo.sign', { address: i.address }) : t('echo.signNoAddress')}</p>
            <p className="echo__when">{t('echo.when', { day: longDay(i.done_at, tz) })}</p>
          </li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className="btn echo__got" disabled={busy} onClick={seen}>{t('echo.gotIt')}</button>
    </section>
  );
}

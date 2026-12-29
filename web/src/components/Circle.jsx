// Your circle (GET /api/circle, circle.thank, server/ext/circle): on a
// captain's Today, their crew by name with each one's week (doors,
// conversations, blocks lit) and a thank-you in the captain's own words.
// And on anyone's Today, the thank-yous written to them. Nothing is texted
// or emailed. Nothing shows for someone who captains no turf and has no
// thank-you.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import english from '@base-win/shared/i18n/en/myblocks.js';
import { liveT } from '../lang-store.js';
import { action, apiGet, noAnswer } from '../api.js';
import './crew-asks.css';

const t = liveT(english);
export const CIRCLE_KEY = ['circle'];
export const THANKS_KEY = ['circle', 'thanks'];
const MAX_WORDS = 280;

function Member({ turf, m, onDone }) {
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [sent, setSent] = useState(false);
  const send = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await action('circle.thank', { turf_id: turf.id, user_id: m.id, words: words.trim() });
      setSent(true); setOpen(false); setWords('');
      onDone();
    } catch (err) {
      setError(noAnswer(err) ? t('myblocks.circle.failed') : err.message);
    } finally {
      setBusy(false);
    }
  };
  const quiet = m.doors + m.conversations + m.blocks === 0;
  return (
    <li className="crew-ask" data-testid="circle-member">
      <p className="crew-ask__what">{m.name}</p>
      <p className="crew-ask__where">
        {quiet ? t('myblocks.circle.quiet')
          : [t('myblocks.circle.doors', { n: m.doors }), t('myblocks.circle.talks', { n: m.conversations }), t('myblocks.circle.blocks', { n: m.blocks })].join(' · ')}
      </p>
      {sent && <p className="crew-asks__said" role="status">{t('myblocks.circle.sent', { name: m.name })}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {open ? (
        <form onSubmit={send} className="circle-thank">
          <label htmlFor={`thank-${m.id}`}>{t('myblocks.circle.label', { name: m.name })}</label>
          <textarea id={`thank-${m.id}`} rows={3} maxLength={MAX_WORDS} value={words} onChange={(e) => setWords(e.target.value)} required />
          <p className="crew-ask__where">{t('myblocks.circle.hint')}</p>
          <div className="crew-ask__acts">
            <button type="submit" className="btn btn-primary" disabled={busy || !words.trim()}>{t('myblocks.circle.send')}</button>
            <button type="button" className="btn" onClick={() => setOpen(false)}>{t('myblocks.circle.cancel')}</button>
          </div>
        </form>
      ) : (
        <div className="crew-ask__acts">
          {m.can_thank && !sent
            ? <button type="button" className="btn" onClick={() => setOpen(true)}>{t('myblocks.circle.thank')}</button>
            : !sent && <span className="crew-ask__where">{t('myblocks.circle.thanked')}</span>}
        </div>
      )}
    </li>
  );
}

export default function Circle() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: CIRCLE_KEY, queryFn: ({ signal }) => apiGet('/circle', { signal }), refetchInterval: 120_000, retry: 0 });
  const circles = (q.data?.circles || []).filter((x) => x.members.length > 0);
  if (!circles.length) return null;
  return (
    <section className="crew-asks" aria-labelledby="circle-h" data-testid="circle">
      <h2 className="today-h" id="circle-h">{t('myblocks.circle.h')}</h2>
      <p className="crew-ask__where">{t('myblocks.circle.about', { n: q.data.days })}</p>
      {circles.map((x) => (
        <div key={x.turf.id}>
          {circles.length > 1 && <h3 className="circle-turf">{x.turf.name}</h3>}
          <ul className="crew-asks__list">
            {x.members.map((m) => <Member key={m.id} turf={x.turf} m={m} onDone={() => qc.invalidateQueries({ queryKey: CIRCLE_KEY, exact: true })} />)}
          </ul>
        </div>
      ))}
    </section>
  );
}

// The thank-yous written to me. Reading them here marks them read.
export function Thanks() {
  const q = useQuery({ queryKey: THANKS_KEY, queryFn: ({ signal }) => apiGet('/circle/thanks', { signal }), refetchInterval: 120_000, retry: 0 });
  const thanks = q.data?.thanks || [];
  const unseen = q.data?.unseen || 0;
  useEffect(() => { if (unseen > 0) action('circle.seen', {}).catch(() => {}); }, [unseen]);
  // News once: the ones not read before this visit.
  const [shown, setShown] = useState(null);
  useEffect(() => { if (shown === null && q.data) setShown(thanks.filter((x) => x.unseen).map((x) => x.id)); }, [q.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = thanks.filter((x) => (shown || []).includes(x.id));
  if (!fresh.length) return null;
  return (
    <section className="crew-asks" aria-labelledby="thanks-h" data-testid="circle-thanks">
      <h2 className="today-h" id="thanks-h">{t('myblocks.thanks.h')}</h2>
      <ul className="crew-asks__list">
        {fresh.map((x) => (
          <li key={x.id} className="crew-ask">
            <p className="crew-ask__what circle-words">{x.words}</p>
            <p className="crew-ask__where">{x.turf ? t('myblocks.thanks.fromTurf', { name: x.from, turf: x.turf }) : t('myblocks.thanks.from', { name: x.from })}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

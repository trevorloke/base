// Ask base.win (server/ext/ask, build plan WP-28): one question about the
// campaign, answered from its own numbers. An answer shows where its
// numbers came from (only what the run really read) and at most one
// button, which is a way to a screen and does nothing until pressed.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import english from '@base-win/shared/i18n/en/ask.js';
import { liveT } from '../lang-store.js';
import { action, apiGet, noAnswer } from '../api.js';
import './ask.css';

const t = liveT(english);
export const ASK_KEY = ['ask'];
const MAX = 500;
const TRY = ['ask.try.shifts', 'ask.try.doors', 'ask.try.city'];

function Answer({ a, first }) {
  return (
    <article className="ask-answer" data-testid={first ? 'ask-answer' : undefined}>
      <p className="ask-answer__q"><span className="ask-answer__tag">{t('ask.youAsked')}</span> {a.question}</p>
      <p className="ask-answer__a">{a.answer}</p>
      {a.sources.length > 0 ? (
        <p className="ask-answer__from">
          <span className="ask-answer__tag">{t('ask.from')}</span>{' '}
          {a.sources.map((s, i) => (
            <span key={s.key}>{i > 0 && ' · '}<Link to={s.to}>{s.label}</Link></span>
          ))}
        </p>
      ) : (
        <p className="ask-answer__from">{t('ask.noSources')}</p>
      )}
      {a.action && <Link className="btn ask-answer__act" to={a.action.to}>{a.action.label}</Link>}
    </article>
  );
}

export default function Ask() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ASK_KEY, queryFn: ({ signal }) => apiGet('/ask', { signal }) });
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const ready = q.data?.ready;
  const asked = q.data?.asked ?? [];
  const send = async (e) => {
    e?.preventDefault();
    const question = words.trim();
    if (question.length < 3 || busy) return;
    setBusy(true); setError(null);
    try {
      const r = await action('ask.question', { question });
      if (!r.answered) setError(r.error);
      else { setWords(''); await qc.invalidateQueries({ queryKey: ASK_KEY }); }
    } catch (err) {
      setError(noAnswer(err) ? t('ask.failed') : err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="page ask-page">
      <Link className="ops-back" to="/">{t('ask.back')}</Link>
      <h1>{t('ask.title')}</h1>
      <p className="ask-about">{t('ask.about')}</p>
      {q.isError && <p className="error" role="alert">{t('ask.failed')}</p>}
      {q.data && !ready && (
        <p className="ask-off" data-testid="ask-off">{t('ask.off')} <Link to="/settings/agents">{t('ask.offLink')}</Link></p>
      )}
      {ready && (
        <form className="ask-form" onSubmit={send}>
          <label htmlFor="ask-q">{t('ask.label')}</label>
          <textarea id="ask-q" rows={2} maxLength={MAX} value={words} placeholder={t('ask.placeholder')}
            onChange={(e) => setWords(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) send(e); }} />
          <div className="ask-form__row">
            <button type="submit" className="btn btn-primary" disabled={busy || words.trim().length < 3}>{busy ? t('ask.thinking') : t('ask.go')}</button>
            <span className="ask-form__note">{t('ask.billed')}</span>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          {asked.length === 0 && !busy && (
            <div className="ask-try">
              <span className="ask-answer__tag">{t('ask.try.h')}</span>
              {TRY.map((k) => <button key={k} type="button" className="ask-try__one" onClick={() => setWords(t(k))}>{t(k)}</button>)}
            </div>
          )}
        </form>
      )}
      {asked.length > 0 && <Answer a={asked[0]} first />}
      {asked.length > 1 && (
        <section className="ask-earlier">
          <h2>{t('ask.earlier')}</h2>
          {asked.slice(1).map((a) => <Answer key={a.id} a={a} />)}
        </section>
      )}
    </div>
  );
}

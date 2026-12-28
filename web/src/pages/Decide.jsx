// Decide: where a manager reads a draft and says yes or no to exactly
// those words (server/ext/drafts). Three lists, one at a time:
//   Waiting    drafts no one has decided. A manager: Approve, or Decline
//              (which asks why, in place, and takes no answer too).
//   Approved   drafts with a yes that have not gone. The desk: Send now.
//   Done       what was sent, what was not and why, what was declined.
// Its maker or a manager can take back anything that has not gone.
//
// Approve names the hash of the words on screen, so a yes is never for
// words that changed in the meantime: the server refuses, this screen
// loads the draft again and says so. Nothing is decided or sent here
// without signal, and nothing is ever queued. The buttons are only what
// the server would allow; it holds every rule itself.
import { useId, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { makeT } from '@base-win/shared/i18n/t.js';
import { makeFormat } from '@base-win/shared/i18n/format.js';
import english from '@base-win/shared/i18n/en/decide.js';
import { action, apiGet, fmtMoney, noAnswer } from '../api.js';
import { NoSignal, noSignal } from '../components/NoSignal.jsx';
import './shifts.css';
import './requests.css';
import './decide.css';

const t = makeT('en', { english });
const fmt = makeFormat('en');
export const DRAFTS_KEY = ['drafts'];
const TABS = ['pending', 'approved', 'done'];
const DONE = ['sent', 'failed', 'declined'];
const whenWords = (iso) => fmt.date(iso, { opts: { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' } });

// The drafts of one tab. Done is three of the server's lists, newest first.
const loadTab = async (tab, signal) => {
  const lists = await Promise.all((tab === 'done' ? DONE : [tab]).map((s) => apiGet(`/drafts?status=${s}`, { signal })));
  const drafts = lists.flatMap((l) => l.drafts);
  if (tab === 'done') drafts.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  return { drafts, kinds: lists[0]?.kinds ?? [] };
};

// A draft's words, as its reader should see them: a message's body as it
// will read; anything else, each part by its name.
function Words({ content }) {
  const parts = Object.entries(content || {});
  if (parts.length === 1 && parts[0][0] === 'body' && typeof parts[0][1] === 'string') return <p className="dc-words__body">{parts[0][1]}</p>;
  return (
    <dl className="dc-words__parts">
      {parts.map(([k, v]) => (
        <div key={k}><dt>{k}</dt><dd>{typeof v === 'string' ? v : JSON.stringify(v)}</dd></div>
      ))}
    </dl>
  );
}

const makerWords = (d) => {
  if (d.maker_kind !== 'agent') return t('decide.madeBy', { name: d.made_by_name || '—' });
  return d.made_by_name ? t('decide.madeByAgent', { agent: d.agent, name: d.made_by_name }) : t('decide.madeByAgentAlone', { agent: d.agent });
};

function Draft({ d, kinds, me, busy, run }) {
  const [declining, setDeclining] = useState(false);
  const [note, setNote] = useState('');
  const noteId = useId();
  const manager = me?.role === 'manager';
  const mine = d.made_by === me?.user?.id;
  const open = d.status === 'pending' || d.status === 'approved';
  const kind = kinds.find((k) => k.kind === d.kind)?.label || d.kind;
  const checks = Array.isArray(d.checks) ? d.checks : [];
  return (
    <li className="dc-draft" data-status={d.status} data-testid="draft">
      <div className="dc-draft__head">
        <h2 className="dc-draft__title">{d.title}</h2>
        {!open && <span className="dc-pill" data-status={d.status}>{t(`decide.status.${d.status}`)}</span>}
      </div>
      <p className="dc-draft__meta">
        {kind}
        {d.person_id && <> · {d.person_name
          ? <Link to={`/people/${d.person_id}`}>{t('decide.for', { name: d.person_name })}</Link>
          : t('decide.forGone')}</>}
        {' · '}{makerWords(d)}{' · '}{whenWords(d.created_at)}
      </p>
      <section className="dc-words" aria-label={t('decide.words')}><Words content={d.content} /></section>
      {checks.length > 0 && (
        <ul className="dc-checks" aria-label={t('decide.checks')}>
          {checks.map((c, i) => <li key={i}>{typeof c === 'string' ? c : (c?.text || c?.label || JSON.stringify(c))}</li>)}
        </ul>
      )}
      {d.cost_cents > 0 && <p className="dc-draft__line">{t('decide.cost', { amount: fmtMoney(d.cost_cents) })}</p>}
      {d.status === 'approved' && d.decided_by_name && <p className="dc-draft__line">{t('decide.approvedBy', { name: d.decided_by_name })}</p>}
      {d.status === 'approved' && !d.approval_stands && <p className="dc-draft__line dc-draft__line--warn">{t('decide.voided')}</p>}
      {d.status === 'declined' && (
        <p className="dc-draft__line">
          {t('decide.declinedBy', { name: d.decided_by_name || '—' })}
          {d.decision_note ? <> · {t('decide.note', { note: d.decision_note })}</> : null}
        </p>
      )}
      {(d.status === 'sent' || d.status === 'failed') && d.result?.detail && (
        <p className={`dc-draft__line${d.status === 'failed' ? ' dc-draft__line--warn' : ''}`}>{t('decide.result', { detail: d.result.detail })}</p>
      )}
      {open && !declining && (
        <div className="dc-acts">
          {d.status === 'pending' && manager && (
            <>
              <button type="button" className="btn btn-primary" disabled={busy}
                onClick={() => run('draft.decide', { id: d.id, decision: 'approve', hash: d.content_hash })}>{t('decide.approve')}</button>
              <button type="button" className="btn" disabled={busy} onClick={() => setDeclining(true)}>{t('decide.decline')}</button>
            </>
          )}
          {d.status === 'pending' && !manager && <span className="dc-acts__note">{t('decide.managerOnly')}</span>}
          {d.status === 'approved' && d.approval_stands && (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run('draft.send', { id: d.id })}>{t('decide.send')}</button>
          )}
          {(manager || mine) && (
            <button type="button" className="btn dc-quiet" disabled={busy} onClick={() => run('draft.withdraw', { id: d.id })}>{t('decide.withdraw')}</button>
          )}
        </div>
      )}
      {declining && (
        <form className="dc-decline" onSubmit={(e) => {
          e.preventDefault();
          run('draft.decide', { id: d.id, decision: 'decline', hash: d.content_hash, ...(note.trim() ? { note: note.trim() } : {}) });
        }}>
          <label className="label" htmlFor={noteId}>{t('decide.declineWhy')}</label>
          <input id={noteId} className="input" value={note} maxLength={500} autoFocus onChange={(e) => setNote(e.target.value)} />
          <div className="dc-acts">
            <button type="submit" className="btn btn-primary" disabled={busy}>{t('decide.declineGo')}</button>
            <button type="button" className="btn" disabled={busy} onClick={() => setDeclining(false)}>{t('decide.cancel')}</button>
          </div>
        </form>
      )}
    </li>
  );
}

export default function Decide() {
  const { me } = useOutletContext() ?? {};
  const qc = useQueryClient();
  const [tab, setTab] = useState('pending');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const q = useQuery({ queryKey: [...DRAFTS_KEY, tab], queryFn: ({ signal }) => loadTab(tab, signal) });

  const run = async (name, input) => {
    setBusy(true);
    setError(null);
    try {
      await action(name, input);
    } catch (e) {
      // The server's own words: why it refused (changed since you read it,
      // already gone, a manager decides).
      setError(noAnswer(e) ? t('decide.failed') : e.message);
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: DRAFTS_KEY });
    }
  };

  const drafts = q.data?.drafts ?? [];
  return (
    <div className="page dc-page">
      <Link className="ops-back" to="/">{t('decide.back')}</Link>
      <h1>{t('decide.title')}</h1>
      <p className="dc-about">{t(me?.role === 'manager' ? 'decide.about' : 'decide.aboutStaff')}</p>
      <div className="rq-pills dc-tabs" role="group" aria-label={t('decide.title')}>
        {TABS.map((k) => (
          <button key={k} type="button" className="rq-pill" aria-pressed={tab === k} onClick={() => { setTab(k); setError(null); }}>{t(`decide.tab.${k}`)}</button>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {q.isPending && !noSignal(q) && <p className="muted">{t('decide.loading')}</p>}
      {noSignal(q) ? <NoSignal /> : q.isError && <p className="error" role="alert">{t('decide.failed')}</p>}
      {q.isSuccess && drafts.length === 0 && <p className="dc-empty">{t(`decide.empty.${tab}`)}</p>}
      {drafts.length > 0 && (
        <ul className="dc-list">
          {drafts.map((d) => <Draft key={d.id} d={d} kinds={q.data.kinds} me={me} busy={busy} run={run} />)}
        </ul>
      )}
    </div>
  );
}

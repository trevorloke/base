// Letters to the editor and op-eds — the writer's own (ext/letters).
//   /letters        Your letters: each with one fact (New · Working on it ·
//                   Ready to send · Sent · Published · Declined · Withdrawn,
//                   or "Not printed at X") and "Reply" when the campaign
//                   wrote back. "Write a letter".
//   /letters/new    Write a letter: Letter · Op-ed, the paper(s) with their
//                   rules, the text with its count against the paper's
//                   limit, "These words are the campaign's" when it repeats
//                   the talking points, the sign-off under More details.
//                   "Send to the campaign" goes through the outbox, so it
//                   works with no signal; the form is kept on this phone
//                   (components/letterDrafts.js) until the server has it.
//   /letters/:id    a letter's page (pages/LetterPage.jsx)
// The writer always sends it themselves, from their own email: the campaign
// suggests, never sends under their name.
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { sharedRuns } from '@base-win/shared/letters';
import { apiGet } from '../api.js';
import { newClientId, onOutboxSent, queueAction, useOutbox } from '../offline.js';
import { showingCopy } from '../components/OfflineCache.js';
import {
  BODY_MAX, CampaignWords, Count, KIND_WORDS, loading, More, STATUS_WORDS, Unavailable, firstWords, rulesLine, useLetterOutlets,
} from '../components/LetterBits.jsx';
import { clearDraft, readDraft, writeDraft } from '../components/letterDrafts.js';
import { queuedText } from '../components/queued.js';
import { t as lt } from '../letters-words.js';
import LetterPage from './LetterPage.jsx';
import './shifts.css';
import './letters.css';

export default function Letters({ view }) {
  const { me } = useOutletContext() ?? {};
  const { id } = useParams();
  const location = useLocation();
  // Keyed by the visit: "Back to draft" opening this same screen reads the draft again.
  if (view === 'new') return <WriteLetter key={location.key} me={me} />;
  if (view === 'one') return <LetterPage key={id} me={me} id={id} />;
  return <LettersList me={me} />;
}

// ── Your letters ──
const chipOf = (l) => (l.status === 'ready' && l.not_printed_at ? lt('letters.notPrintedAt', { paper: l.not_printed_at }) : STATUS_WORDS[l.status] || l.status);
function LettersList({ me }) {
  const q = useQuery({ queryKey: ['letters', 'mine'], queryFn: () => apiGet('/letters/mine') });
  const draft = readDraft('draft');
  const letters = q.data?.letters || [];
  const write = <Link className="btn btn-primary ops-tap" to="/letters/new">{lt('letters.write')}</Link>;
  return (
    <div className="ops-page lt-page">
      <Link to="/" className="ops-back">{lt('letters.back.today')}</Link>
      <div className="lt-head">
        <h1>{lt('letters.title')}</h1>
        {letters.length > 0 && write}
      </div>
      {draft && String(draft.body || '').trim() && (
        <ul className="ops-rows">
          <li><Link className="ops-row lt-row" to="/letters/new">
            <span className="ops-row__main"><span className="ops-row__name">{draft.title || firstWords(draft.body)}</span></span>
            <span className="chip">{draft.queued ? lt('letters.draft.waiting') : lt('letters.draft.notSent')}</span>
          </Link></li>
        </ul>
      )}
      {q.isPending && !q.data && <p className="ops-meta" role="status">{me ? loading() : ''}</p>}
      {q.isError && !q.data && <p className="error" role="alert"><Unavailable onRetry={() => q.refetch()} /></p>}
      {q.isSuccess && letters.length === 0 && (
        <div className="lt-empty">
          <p>{lt('letters.empty')}</p>
          {write}
        </div>
      )}
      {letters.length > 0 && (
        <ul className="ops-rows" aria-label={lt('letters.yours')}>
          {letters.map((l) => (
            <li key={l.id}>
              <Link className="ops-row lt-row" to={`/letters/${l.id}`}>
                <span className="ops-row__main">
                  <span className="ops-row__name">{l.title || firstWords(l.first_words) || KIND_WORDS[l.kind]}</span>
                  {l.outlets.length > 0 && <span className="ops-row__sub">{l.outlets.map((o) => o.name).join(' · ')}</span>}
                </span>
                {l.unseen && <span className="lt-reply"><span className="lt-dot" aria-hidden="true" />{lt('letters.reply')}</span>}
                <span className={`chip${l.not_printed_at ? ' chip-warn' : ''}`}>{chipOf(l)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Write a letter ──
const BLANK = { kind: 'letter', title: '', body: '', outlet_ids: [], sign: {}, disclose_line: undefined, email_me: true };
const SIGN_FIELDS = [['name', 'letters.sign.name', 120], ['city', 'letters.sign.city', 80], ['phone', 'letters.sign.phone', 40], ['address', 'letters.sign.address', 300]];

function WriteLetter({ me }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [f, setF] = useState(() => ({ ...BLANK, ...(readDraft('draft') || {}) }));
  const [error, setError] = useState(null);
  const [said, setSaid] = useState(null);
  const [busy, setBusy] = useState(false);
  const outletsQ = useLetterOutlets(me, f.kind);
  const data = outletsQ.data;
  const outlets = data?.outlets || [];
  const you = data?.you || { sign: {} };
  const queued = Boolean(f.queued);
  // Refused by the server from the outbox: it won't send by itself.
  const refused = useOutbox().items.some((i) => i.cid === f.queued && i.state === 'refused');
  const set = (patch) => setF((x) => ({ ...x, ...patch }));

  // Kept on this phone on every change (a moment after), for this sign-in only.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return undefined; }
    const t = setTimeout(() => {
      if (f.queued || String(f.body).trim() || String(f.title).trim()) writeDraft('draft', f); else clearDraft('draft');
    }, 500);
    return () => clearTimeout(t);
  }, [f]);
  // The server has it (sent now, or later from the outbox): open the letter.
  useEffect(() => onOutboxSent(({ name, input, result }) => {
    if (name !== 'myletter.submit' || !f.queued || input?.client_id !== f.queued) return;
    clearDraft('draft');
    qc.invalidateQueries({ queryKey: ['letters'] });
    qc.invalidateQueries({ queryKey: ['brief'] });
    if (result?.letter?.id) navigate(`/letters/${result.letter.id}`, { replace: true, state: { dropped: result.dropped_outlets || [] } });
  }), [f.queued, navigate, qc]);

  const picked = f.outlet_ids.map((id) => outlets.find((o) => o.id === id)).filter(Boolean);
  const top = picked[0] || null;
  const togglePaper = (id) => set({
    outlet_ids: f.outlet_ids.includes(id) ? f.outlet_ids.filter((x) => x !== id) : f.outlet_ids.length >= 3 ? f.outlet_ids : [...f.outlet_ids, id],
  });
  const disclose = f.disclose_line ?? Boolean(you.desk || you.candidate);
  const asksAddress = picked.some((o) => o.asks_address);
  const signVal = (k) => f.sign[k] ?? you.sign?.[k] ?? '';

  // Where it repeats the talking points (a moment after typing; offline too).
  const [run, setRun] = useState(null);
  useEffect(() => {
    const t = setTimeout(() => setRun(data?.points ? sharedRuns(f.body, data.points)?.text || null : null), 400);
    return () => clearTimeout(t);
  }, [f.body, data?.points]);

  const submit = async (e) => {
    e.preventDefault();
    if (queued || busy) return;
    setError(null); setSaid(null);
    if (!f.body.trim()) { setError(lt('letters.err.writeFirst')); return; }
    const cid = newClientId();
    const sign = Object.fromEntries(Object.entries(f.sign).map(([k, v]) => [k, String(v).trim()]));
    const input = {
      client_id: cid, kind: f.kind, title: f.title.trim() || undefined, body: f.body,
      outlet_ids: f.outlet_ids.filter((id) => outlets.some((o) => o.id === id) || !data),
      ...(Object.keys(sign).length ? { sign } : {}),
      // Only where a picked paper asks (the switch shows there); Send it can add it later.
      disclose_line: picked.some((o) => o.disclose) ? disclose : false, email_me: f.email_me,
    };
    const held = { ...f, queued: cid };
    writeDraft('draft', held); // never lost between the tap and the outbox
    setF(held);
    setBusy(true);
    try {
      const r = await queueAction('myletter.submit', input);
      if (r.queued) {
        setSaid(queuedText(r, 'Your letter is'));
      } else {
        clearDraft('draft');
        qc.invalidateQueries({ queryKey: ['letters'] });
        navigate(`/letters/${r.result.letter.id}`, { replace: true, state: { dropped: r.result.dropped_outlets || [] } });
      }
    } catch (err) {
      const back = { ...f };
      delete back.queued;
      writeDraft('draft', back);
      setF(back);
      setError(err.message || lt('letters.err.notSent'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ops-page lt-page">
      <Link to="/letters" className="ops-back">{lt('letters.back.letters')}</Link>
      <h1>{lt('letters.write')}</h1>
      {showingCopy(outletsQ) && <p className="ops-meta">{lt('letters.noSignal')}</p>}
      <form className="card lt-form" onSubmit={submit} aria-label={lt('letters.yourLetter')}>
        <fieldset className="lt-fs" disabled={queued}>
          <div className="lt-chips" role="radiogroup" aria-label={lt('letters.kindLabel')}>
            {Object.entries(KIND_WORDS).map(([k, w]) => (
              <button key={k} type="button" role="radio" aria-checked={f.kind === k} className={`chip lt-chip${f.kind === k ? ' is-on' : ''}`}
                onClick={() => f.kind !== k && set({ kind: k, outlet_ids: [] })}>{w}</button>
            ))}
          </div>

          <div className="field">
            <span className="lt-label" id="lt-papers">{lt('letters.paper')}</span>
            {outletsQ.isPending && !data && <p className="ops-meta" role="status">{loading()}</p>}
            {outletsQ.isError && !data && <p className="ops-meta" role="status"><Unavailable onRetry={() => outletsQ.refetch()} /></p>}
            {data && outlets.length === 0 && <p className="ops-meta">{lt('letters.noPapersAnyway')}</p>}
            {outlets.length > 0 && (
              <div className="lt-chips" role="group" aria-labelledby="lt-papers">
                {outlets.map((o) => {
                  const at = f.outlet_ids.indexOf(o.id);
                  return (
                    <button key={o.id} type="button" aria-pressed={at >= 0} className={`chip lt-chip${at >= 0 ? ' is-on' : ''}`} onClick={() => togglePaper(o.id)}>
                      {at >= 0 && f.outlet_ids.length > 1 && <span className="lt-n" aria-hidden="true">{at + 1}</span>}{o.name}
                    </button>
                  );
                })}
              </div>
            )}
            {top && (
              <p className="lt-rules">
                {rulesLine(top) && <span>{rulesLine(top)}</span>}
                {top.rules && <span className="lt-rules__line">{top.rules}</span>}
              </p>
            )}
          </div>

          {picked.some((o) => o.no_candidates) && you.candidate && <p className="lt-remind">{lt('letters.noCandidates')}</p>}
          {picked.some((o) => o.disclose) && (
            <div className="lt-remind">
              <p>{lt('letters.asksDisclose')}</p>
              <label className="lt-check"><input type="checkbox" checked={disclose} onChange={(e) => set({ disclose_line: e.target.checked })} />
                <span>{lt('letters.addLine', { line: `I volunteer with ${data?.campaign_name || 'the campaign'}` })}</span></label>
            </div>
          )}

          <div className="field">
            <label htmlFor="lt-body">{f.kind === 'op_ed' ? lt('letters.yourOpEd') : lt('letters.yourLetter')}</label>
            <textarea id="lt-body" className="input lt-body" rows={12} maxLength={BODY_MAX} value={f.body}
              onChange={(e) => set({ body: e.target.value })} placeholder={lt('letters.bodyExample')} />
            <Count text={f.body} outlet={top} />
            {f.body.length >= BODY_MAX && <p className="ops-meta" role="status">{lt('letters.most')}</p>}
            <CampaignWords run={run} />
          </div>

          <div className="field">
            <label htmlFor="lt-title">{lt('letters.headline', { optional: <span key="optional" className="muted">{lt('letters.optional')}</span> })}</label>
            <input id="lt-title" className="input" maxLength={200} value={f.title} onChange={(e) => set({ title: e.target.value })} />
          </div>

          <More label={lt('letters.moreDetails')}>
            <h2 className="lt-sub">{lt('letters.checkYou')}</h2>
            <p className="ops-meta">{lt('letters.printOnly')}</p>
            <div className="form-row">
              {SIGN_FIELDS.filter(([k]) => k !== 'address' || asksAddress).map(([k, label, max]) => (
                <div key={k} className="field">
                  <label htmlFor={`lt-s-${k}`}>{lt(label)}</label>
                  <input id={`lt-s-${k}`} className="input" maxLength={max} type={k === 'phone' ? 'tel' : 'text'} value={signVal(k)}
                    onChange={(e) => set({ sign: { ...f.sign, [k]: e.target.value } })} />
                </div>
              ))}
            </div>
            <label className="lt-check"><input type="checkbox" checked={f.email_me} onChange={(e) => set({ email_me: e.target.checked })} />
              <span>{lt('letters.emailMe')}</span></label>
            {data?.points && (
              <>
                <h2 className="lt-sub">{lt('letters.ideas')}</h2>
                <p className="ops-meta">{lt('letters.ideasHint')}</p>
                <p className="lt-points">{data.points}</p>
              </>
            )}
          </More>
        </fieldset>

        {error && <p className="error" role="alert">{error}</p>}
        {queued ? (
          refused ? <p className="error" role="alert">{lt('letters.refused')}</p>
            : <p className="ops-done ops-done--wait" role="status">{said || lt('letters.waitingOnline')}</p>
        ) : (
          <div className="ops-actions">
            <button type="submit" className="btn btn-primary ops-tap ops-wide" disabled={busy}>{busy ? lt('letters.sending') : lt('letters.sendCampaign')}</button>
          </div>
        )}
      </form>
    </div>
  );
}

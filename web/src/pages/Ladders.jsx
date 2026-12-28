// Ladders — the desk's list (Outreach → Ladders). One row per ladder: its
// name, what starts it (and its goal: "Until they give"), "N in progress ·
// N finished", On / Off. One yellow
// "New ladder" (a name and what starts it, then straight to its steps).
// Open follow-ups sit on top as one row; how far people have come
// (Contact → … → Leader) folds away under "How involved people are". Under
// the title, the plain words for what a ladder is (as Outreach's link says).
// No signal: one line, and no New ladder (it would fail).
//   /ladders/:id   the builder (LaddersEdit.jsx)
//   /follow-ups    the follow-up list (LaddersFollowups.jsx)
// Desk only (App.jsx guards it; the server refuses volunteers these reads).
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { action, apiGet } from '../api.js';
import { NoSignal, noSignal, useOnline } from '../components/NoSignal.jsx';
import { CONNECT_TO, TriggerPicker, countsLine, goalOf, levelHint, triggerLine, triggerMissing } from '../components/LaddersBits.jsx';
import { t as wt } from '../ladders-words.js';
import './shifts.css';
import './ladders.css';

function NewLadder({ options, onClose }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [trigger, setTrigger] = useState({ kind: 'newsletter', ref: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) { setError(wt('ladders.list.needName')); return; }
    const why = triggerMissing(trigger);
    if (why) { setError(why); return; }
    setBusy(true);
    setError(null);
    try {
      const res = await action('ladder.create', {
        name: name.trim(), trigger: { kind: trigger.kind, ref: String(trigger.ref || '').trim() || null },
      });
      queryClient.invalidateQueries({ queryKey: ['ladders'] });
      navigate(`/ladders/${res.ladder.id}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <form className="card ops-form lad-form" onSubmit={submit} aria-label={wt('ladders.list.new')}>
      <div className="field">
        <label htmlFor="lad-new-name">{wt('ladders.edit.name')}</label>
        <input id="lad-new-name" className="input lad-input" required autoFocus maxLength={120} autoComplete="off"
          placeholder={wt('ladders.list.nameExample')} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <TriggerPicker value={trigger} onChange={setTrigger} options={options} idp="lad-new" disabled={busy} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ops-actions">
        <button type="submit" className="btn btn-primary ops-tap" disabled={busy}>{busy ? wt('ladders.list.saving') : wt('ladders.list.create')}</button>
        <button type="button" className="btn btn-quiet ops-tap" onClick={onClose}>{wt('ladders.edit.cancel')}</button>
      </div>
    </form>
  );
}

function LadderRow({ l }) {
  return (
    <li className="ops-item">
      <Link className="ops-row" to={`/ladders/${l.id}`}>
        <span className="ops-row__main">
          <span className="ops-row__name">{l.name}</span>
          <span className="ops-row__sub">{triggerLine(l.trigger)}{l.goal && goalOf(l.goal.kind) ? ` · ${goalOf(l.goal.kind).until.toLowerCase()}` : ''}</span>
          <span className="ops-row__sub">{countsLine(l)}</span>
        </span>
        <span className="ops-row__end">
          <span className={`chip ${l.active ? 'chip-ok' : 'ops-chip-muted'}`}>{l.active ? wt('ladders.edit.on') : wt('ladders.edit.off')}</span>
        </span>
      </Link>
    </li>
  );
}

// Contact → Supporter → Signer → Donor or volunteer → Leader, as bars.
export function Levels({ levels }) {
  const max = Math.max(1, ...levels.map((l) => l.n));
  return (
    <ul className="lad-levels" aria-label={levelHint()}>
      {levels.map((l) => (
        <li key={l.code} className="lad-levels__row">
          <span className="lad-levels__label">{l.label}</span>
          <span className="lad-levels__bar" aria-hidden="true"><span style={{ width: `${(100 * l.n) / max}%` }} /></span>
          <span className="lad-levels__n mono">{l.n}</span>
        </li>
      ))}
    </ul>
  );
}

export default function Ladders() {
  const [params, setParams] = useSearchParams();
  const showNew = params.get('new') === '1';
  const [showLevels, setShowLevels] = useState(false);
  const q = useQuery({ queryKey: ['ladders'], queryFn: () => apiGet('/ladders') });
  const online = useOnline();
  const offline = noSignal(q);
  const d = q.data;
  const ladders = d?.ladders ?? [];
  const followups = Number(d?.followups) || 0;
  const emailWaits = d && !d.emailConfigured && ladders.some((l) => l.active && l.steps.some((s) => s.kind === 'email'));
  const textWaits = d && !d.textConfigured && ladders.some((l) => l.active && l.steps.some((s) => s.kind === 'text'));

  return (
    <div className="ops-page lad-page">
      <div className="ops-head">
        <div className="lad-title">
          <h1>{wt('ladders.list.title')}</h1>
          <p className="lad-sub">{wt('ladders.list.sub')}</p>
        </div>
        {!showNew && online && (
          <button type="button" className="btn btn-primary ops-tap" onClick={() => setParams({ new: '1' })}>{wt('ladders.list.new')}</button>
        )}
      </div>

      {showNew && d && <NewLadder options={d.options} onClose={() => setParams({})} />}

      {offline && <NoSignal />}
      {q.isPending && !offline && <p className="muted">{wt('ladders.edit.loading')}</p>}
      {q.isError && !offline && <p className="error" role="alert">{q.error.message}</p>}
      {emailWaits && (
        <p className="lad-note" role="status">{wt('ladders.edit.noEmail')} <Link to={CONNECT_TO}>{wt('ladders.edit.connect')}</Link></p>
      )}
      {textWaits && (
        <p className="lad-note" role="status">{wt('ladders.edit.noTexting')} <Link to={CONNECT_TO}>{wt('ladders.edit.connect')}</Link></p>
      )}
      {followups > 0 && (
        <Link className="lad-fu-link" to="/follow-ups">
          <span>{wt('ladders.list.followups', { n: followups, count: <strong key="n" className="mono">{followups}</strong> })}</span>
          <span className="lad-chev" aria-hidden="true">›</span>
        </Link>
      )}
      {q.isSuccess && ladders.length === 0 && !showNew && <p className="ops-empty">{wt('ladders.list.none')}</p>}
      {ladders.length > 0 && <ul className="ops-rows">{ladders.map((l) => <LadderRow key={l.id} l={l} />)}</ul>}

      {d && (
        <div className="ops-foot">
          <button type="button" className="ops-more disclose" aria-expanded={showLevels} aria-controls="lad-levels"
            onClick={() => setShowLevels((v) => !v)}>
            {wt('ladders.list.howInvolved')}
          </button>
          {showLevels && (
            <div id="lad-levels" className="ops-more-body">
              <Levels levels={d.levels} />
              <p className="lad-hint">{wt('ladders.list.levelsOf', { n: d.levels.reduce((s, l) => s + l.n, 0), count: d.levels.reduce((s, l) => s + l.n, 0) })}</p>
            </div>
          )}
          {followups === 0 && <Link className="lad-link-row" to="/follow-ups">{wt('ladders.list.followupsLink')} <span className="lad-chev" aria-hidden="true">›</span></Link>}
        </div>
      )}
    </div>
  );
}

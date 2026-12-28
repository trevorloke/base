// Settings → Agents (managers). Agents cost the campaign money, so they
// are off until a manager turns them on here, having read what they cost
// and the daily limit. The limit is the campaign's own; the server holds
// both (server/ext/agents: agent.switch, agent.cap). Below: what each agent
// may do, and the last runs with what each cost the campaign.
import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { makeT } from '@base-win/shared/i18n/t.js';
import { makeFormat } from '@base-win/shared/i18n/format.js';
import english from '@base-win/shared/i18n/en/agents.js';
import { action, apiGet, dollarsToCents, fmtMoney, noAnswer } from '../api.js';
import { NoSignal, noSignal } from './NoSignal.jsx';
import './agents-settings.css';

export const agentsT = makeT('en', { english });
const t = agentsT;
const fmt = makeFormat('en');
const whenWords = (iso) => fmt.date(iso, { opts: { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' } });

export default function AgentsSettings() {
  const qc = useQueryClient();
  const capId = useId();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [cap, setCap] = useState(null); // typed, else the saved one
  const [line, setLine] = useState(null);
  const [names, setNames] = useState(null);
  const [saved, setSaved] = useState(false);
  const lineId = useId();
  const namesId = useId();
  const q = useQuery({ queryKey: ['agents'], queryFn: () => apiGet('/agents') });
  const runs = useQuery({ queryKey: ['agents', 'runs'], queryFn: () => apiGet('/agents/runs') });

  const run = async (name, input) => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await action(name, input);
      setAsking(false);
      setCap(null);
      if (name === 'agent.rules') { setLine(null); setNames(null); setSaved(true); }
    } catch (e) {
      setError(noAnswer(e) ? t('agents.failed') : e.message);
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: ['agents'] });
    }
  };

  if (noSignal(q)) return <NoSignal />;
  if (q.isError) return <p className="error" role="alert">{t('agents.failed')}</p>;
  if (!q.data) return null;
  const a = q.data;
  const capWords = fmtMoney(a.daily_cents);
  const typed = cap ?? (a.daily_cents / 100).toFixed(2);
  const cents = dollarsToCents(typed);
  const capOk = Number.isInteger(cents) && cents >= 0;
  const saveCap = (e) => {
    e.preventDefault();
    if (!capOk) { setError(t('agents.capBad')); return; }
    run('agent.cap', { daily_cents: cents });
  };

  return (
    <section className="ag" aria-labelledby="ag-h" data-testid="agents-settings">
      <h2 id="ag-h" className="ag__h">{t('agents.title')}</h2>
      <p className="ag__p">{t('agents.about')}</p>
      <p className="ag__p">{t('agents.cost')}</p>

      <div className="ag__box" data-on={a.on ? 'yes' : 'no'}>
        <p className="ag__state"><strong>{t(a.on ? 'agents.on' : 'agents.off')}</strong></p>
        {!a.connected && <p className="ag__p ag__p--quiet">{t('agents.notConnected')}</p>}
        {a.on && <p className="ag__p ag__p--quiet">{t('agents.spent', { spent: fmtMoney(a.spent_cents), cap: capWords })}</p>}
        {!a.on && !asking && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setAsking(true)}>{t('agents.turnOn')}</button>}
        {!a.on && asking && (
          <div className="ag__ask" role="group" aria-label={t('agents.turnOn')}>
            <p className="ag__p">{t('agents.turnOnAsk', { cap: capWords })}</p>
            <div className="ag__acts">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run('agent.switch', { on: true })}>{busy ? t('agents.working') : t('agents.turnOnYes')}</button>
              <button type="button" className="btn" disabled={busy} onClick={() => setAsking(false)}>{t('agents.cancel')}</button>
            </div>
          </div>
        )}
        {a.on && <button type="button" className="btn" disabled={busy} onClick={() => run('agent.switch', { on: false })}>{t('agents.turnOff')}</button>}
      </div>

      <form className="ag__cap" onSubmit={saveCap}>
        <label className="label" htmlFor={capId}>{t('agents.cap')}</label>
        <div className="ag__acts">
          <input id={capId} className="input ag__cap-input" inputMode="decimal" value={typed} aria-invalid={!capOk}
            onChange={(e) => { setCap(e.target.value); setError(null); }} />
          <button type="submit" className="btn" disabled={busy || cap === null}>{t('agents.capSave')}</button>
        </div>
        <p className="ag__p ag__p--quiet">{t('agents.capHint')}</p>
      </form>
      {error && <p className="error" role="alert">{error}</p>}

      <form className="ag__cap" onSubmit={(e) => {
        e.preventDefault();
        run('agent.rules', { disclosure: (line ?? a.disclosure).trim(), opponents: (names ?? a.opponents.join('\n')).split('\n').map((x) => x.trim()).filter(Boolean) });
      }}>
        <h3 className="ag__h3">{t('agents.rules')}</h3>
        <label className="label" htmlFor={lineId}>{t('agents.line')}</label>
        <input id={lineId} className="input" maxLength={120} minLength={3} required value={line ?? a.disclosure}
          onChange={(e) => { setLine(e.target.value); setSaved(false); }} />
        <p className="ag__p ag__p--quiet ag__hint">{t('agents.lineHint')}</p>
        <label className="label" htmlFor={namesId}>{t('agents.opponents')}</label>
        <textarea id={namesId} className="input ag__names" rows={4} value={names ?? a.opponents.join('\n')}
          onChange={(e) => { setNames(e.target.value); setSaved(false); }} />
        <p className="ag__p ag__p--quiet ag__hint">{t('agents.opponentsHint')}</p>
        <div className="ag__acts">
          <button type="submit" className="btn" disabled={busy || (line === null && names === null)}>{t('agents.rulesSave')}</button>
          {saved && <span className="ag__p--quiet" role="status">{t('agents.rulesSaved')}</span>}
        </div>
      </form>

      {a.agents.length > 0 && (
        <>
          <h3 className="ag__h3">{t('agents.list')}</h3>
          <ul className="ag__list">{a.agents.map((x) => <li key={x.name}>{x.label}</li>)}</ul>
        </>
      )}

      <h3 className="ag__h3">{t('agents.runs')}</h3>
      {runs.data?.runs?.length === 0 && <p className="ag__p ag__p--quiet">{t('agents.noRuns')}</p>}
      {runs.data?.runs?.length > 0 && (
        <ul className="ag__runs" data-testid="agent-runs">
          {runs.data.runs.slice(0, 20).map((r) => (
            <li key={r.id} className="ag__run" data-status={r.status}>
              <span className="ag__run-main">
                {a.agents.find((x) => x.name === r.agent)?.label || r.agent}
                {r.for_name ? <> · {t('agents.run.by', { name: r.for_name })}</> : null}
              </span>
              <span className="ag__run-meta">
                {t(`agents.status.${r.status}`)}{r.stop_reason ? <> · {r.stop_reason}</> : null} · {whenWords(r.created_at)} · {t('agents.run.cost', { amount: fmtMoney(r.charge_cents) })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

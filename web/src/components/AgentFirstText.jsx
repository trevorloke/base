// A profile's "Draft a first text" (desk): starts the first agent
// (server/ext/texting/agent.js) for this one person. Shown only when the
// campaign's managers have turned agents on and AI is connected here. The
// agent writes a draft; nothing is sent until a manager says yes on Decide.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { action, apiGet, noAnswer } from '../api.js';
import { agentsT as t } from './AgentsSettings.jsx';

export default function AgentFirstText({ person }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState(null); // { ok, words }
  const ready = useQuery({ queryKey: ['agents', 'ready'], queryFn: () => apiGet('/agents/ready'), staleTime: 60_000 });
  if (!ready.data?.ready || !person?.phone) return null;

  const start = async () => {
    setBusy(true);
    setSaid(null);
    try {
      const { run } = await action('agent.start', { agent: 'first-text', person_id: person.id });
      const made = run?.status === 'done' && (run.tools_used || []).some((x) => x.tool === 'draft.make' && x.ok);
      setSaid(made ? { ok: true, words: t('agents.ask.made') } : { ok: false, words: t('agents.ask.none', { why: run?.stop_reason || t('agents.ask.noDraft') }) });
      qc.invalidateQueries({ queryKey: ['drafts'] });
      qc.invalidateQueries({ queryKey: ['agents'] });
    } catch (e) {
      setSaid({ ok: false, words: noAnswer(e) ? t('agents.failed') : e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="pf-sec" data-testid="agent-first-text">
      <button type="button" className="btn" disabled={busy} onClick={start}>{busy ? t('agents.ask.working') : t('agents.ask.firstText')}</button>
      {said && (
        <p className={said.ok ? 'ag__p ag__p--quiet' : 'error'} role={said.ok ? 'status' : 'alert'}>
          {said.words}{said.ok ? <> <Link to="/decide">{t('agents.ask.open')}</Link></> : null}
        </p>
      )}
    </section>
  );
}

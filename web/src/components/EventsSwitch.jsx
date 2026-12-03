// Team → Settings: events, off until a manager turns them on
// (server/ext/gatherings/switch.js). base.win support sees the state and may
// turn it off for a campaign, never on: the box is only shown unticked to them
// when it is off.
//
// Under it, once Events are on: paid tickets (Part C), a second switch with
// the same rules, that says it waits for the financial agent's OK and why it
// can't be turned on yet (switch.js paidBlockedBy).
import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { action, apiGet } from '../api.js';
import { t } from '../events-words.js';

export default function EventsSwitch({ me }) {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: ['gatherings-switch'], queryFn: () => apiGet('/gatherings/switch'), enabled: me?.role === 'manager', retry: false });
  const [busy, setBusy] = useState(false);
  const [want, setWant] = useState(null);
  const [error, setError] = useState(null);
  const hintId = useId();
  if (me?.role !== 'manager') return null;
  const on = want ?? (q.data?.on === true);
  const toggle = async (next) => {
    setBusy(true); setError(null); setWant(next);
    try {
      await action('workspace.gatherings', { on: next });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['gatherings-switch'] }),
        queryClient.invalidateQueries({ queryKey: ['me'] }),
        queryClient.invalidateQueries({ queryKey: ['gatherings'] }),
      ]);
    } catch (e) { setError(e.message); } finally { setWant(null); setBusy(false); }
  };
  // Support: the switch only goes off.
  const locked = me.operator && !on;
  return (
    <>
    <section className="op-sec" aria-labelledby="ev-sec-h" data-testid="events-switch">
      <h2 id="ev-sec-h">{t('events.switch.title')}</h2>
      {locked ? <p className="muted op-hint">{t('events.switch.operator')}</p> : (
        <>
          <label className="ot-check">
            <input type="checkbox" checked={on} disabled={busy || !q.data} aria-describedby={hintId} onChange={(e) => toggle(e.target.checked)} />
            <span>{t('events.switch.label')}</span>
          </label>
          <p id={hintId} className="muted op-hint">{t('events.switch.hint')}</p>
          {error && <p className="error" role="alert">{error}</p>}
        </>
      )}
    </section>
    {q.data?.on && <PaidSwitch me={me} sw={q.data} />}
    </>
  );
}

function PaidSwitch({ me, sw }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [want, setWant] = useState(null);
  const [error, setError] = useState(null);
  const hintId = useId();
  const on = want ?? sw.paid === true;
  const blocked = !on && sw.paidBlockedBy ? sw.paidBlockedBy : null;
  const toggle = async (next) => {
    setBusy(true); setError(null); setWant(next);
    try {
      await action('workspace.ticketsPaid', { on: next });
      await queryClient.invalidateQueries({ queryKey: ['gatherings-switch'] });
    } catch (e) { setError(e.message); } finally { setWant(null); setBusy(false); }
  };
  const locked = me.operator && !on;
  return (
    <section className="op-sec ev-paid" aria-labelledby="ev-paid-h" data-testid="events-paid-switch">
      <h3 id="ev-paid-h" className="ev-h">{t('events.paid.title')}</h3>
      {locked ? <p className="muted op-hint">{t('events.paid.operator')}</p> : (
        <>
          <label className="ot-check">
            <input type="checkbox" checked={on} disabled={busy || Boolean(blocked)} aria-describedby={hintId} onChange={(e) => toggle(e.target.checked)} />
            <span>{t('events.paid.label')}</span>
          </label>
          <p id={hintId} className="muted op-hint">
            {t('events.paid.hint')}
            {blocked && <> <strong data-testid="events-paid-blocked">{t(`events.paid.blocked.${blocked.replace(/_/g, '-')}`)}</strong></>}
          </p>
          {error && <p className="error" role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}

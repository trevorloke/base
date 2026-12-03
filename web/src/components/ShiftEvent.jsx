// A shift's page and the week's sheet, while events are on
// (server/ext/gatherings): an event shift with its own page says so and
// links to it; one without offers "Make this an event page" (its bookings
// become RSVPs); a crew shift links to the event it works. After its time or
// place changed (shift.update answered ask: 'tellTickets') and someone is
// going, it offers to tell everyone going — the shift's own "It moved"
// prompt stays away, so nobody is told twice.
// Nothing shows while events are off, or for anyone without the Events area.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { action, apiGet } from '../api.js';
import { hasArea, isDesk } from '../Shell.jsx';
import { eventsOn, t } from '../events-words.js';
import { TellEveryone } from '../pages/GatheringEdit.jsx';

// A crew shift's way to the door (pages/Door.jsx), for whoever is booked on
// it (and the desk): the server decides who may use it, and when.
export function DoorLink({ shift, me, booked }) {
  if (!eventsOn(me) || !shift?.gathering_id || !(booked || isDesk(me))) return null;
  return <p className="ops-actions" data-testid="shift-door"><Link className="btn ops-tap ops-solid" to={`/door/${shift.gathering_id}`}>{t('events.door.open')}</Link></p>;
}

export default function ShiftEvent({ shift, me, moved = false }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const show = eventsOn(me) && isDesk(me) && hasArea(me, 'events') && !!shift?.id;
  const q = useQuery({ queryKey: ['gatherings', 'shift', shift?.id], queryFn: () => apiGet(`/gatherings/shift/${shift.id}`), enabled: show, retry: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!show || !q.data) return null;
  const g = q.data.gathering;
  const make = async () => {
    setBusy(true); setError(null);
    try {
      const r = await action('gathering.create', { shift_id: shift.id });
      await qc.invalidateQueries({ queryKey: ['gatherings'] });
      navigate(`/gatherings/${r.gathering.id}`);
    } catch (e) { setError(e.message); setBusy(false); }
  };
  if (g) {
    return (
      <div className="ops-actions" data-testid="shift-event">
        <Link className="btn ops-tap" to={`/gatherings/${g.id}`}>{t('events.shift.open')}</Link>
        {moved && !g.cancelled_at && Number(g.issued) > 0 && <TellEveryone g={{ id: g.id }} asked />}
      </div>
    );
  }
  if (shift.gathering_id) {
    return <div className="ops-actions" data-testid="shift-event"><Link className="btn ops-tap" to={`/gatherings/${shift.gathering_id}`}>{t('events.shift.crew')}</Link></div>;
  }
  if (shift.kind && shift.kind !== 'event') return null;
  return (
    <div className="ops-actions" data-testid="shift-event">
      <button type="button" className="btn ops-tap" disabled={busy} onClick={make}>{t('events.shift.make')}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

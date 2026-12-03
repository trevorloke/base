// One event's guests (/gatherings/:id/attendees): each place booked, by the
// name the door will show — the guest's as typed, the person on file's, or
// "Guest of <whoever booked>" — with what was booked, its status, and needs
// when the event asks for them. Add a guest (someone on file, or a name
// typed in, never made into a person), rename a place (it no longer names
// a person on file; "Back to <buyer>" puts it back), cancel one, email a
// booking's places to its buyer ("Send their places"), and
// download the list (email and phone only for someone with the Data area).
// Words: shared/i18n/en/events.js.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { action, apiGet } from '../api.js';
import { PersonPicker } from '../components/PersonPicker.jsx';
import { NoSignal, noSignal } from '../components/NoSignal.jsx';
import { stampText } from '../components/shiftTime.js';
import { areasOf } from '../Shell.jsx';
import { at } from '../base.js';
import { sourceWord, statusWord, t } from '../events-words.js';

const saidOf = (e) => e?.message || '';
// Why a booking's places weren't emailed (the server's not_sent), in words.
const notSentWord = (why) => { const k = `events.guests.notSent.${String(why).replace(/_/g, '-')}`; return t(t.has(k) ? k : 'events.guests.notSent.no-email'); };

function AddGuest({ g, types, onDone }) {
  const open = types.filter((y) => !y.walk_in && !y.stopped_at);
  const [person, setPerson] = useState(null);
  const [f, setF] = useState({ name: '', email: '', needs: '', units: '1', type_id: open[0]?.id || '' });
  const [sendIt, setSendIt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [said, setSaid] = useState(null);
  const [warn, setWarn] = useState(null);
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  // The tick is offered only for someone with an email to send to.
  const canSend = Boolean(person?.email);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setSaid(null); setWarn(null);
    try {
      const r = await action('ticket.order.free', {
        gathering_id: g.id, type_id: f.type_id || null, units: Math.max(1, Number(f.units) || 1),
        ...(person ? { person_id: person.id } : { name: f.name.trim() || null, email: f.email.trim() || null }),
        needs: f.needs.trim() || null,
        ...(canSend && sendIt ? { send_places: true } : {}),
        client_key: `desk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      });
      if (r?.not_sent) setWarn(notSentWord(r.not_sent));
      setPerson(null); setF((v) => ({ ...v, name: '', email: '', needs: '', units: '1' }));
      setSaid(t('events.guests.added'));
      await onDone();
    } catch (err) { setError(saidOf(err)); } finally { setBusy(false); }
  };
  if (g.cancelled_at || !open.length) return null;
  return (
    <form className="ev-card" onSubmit={save} aria-labelledby="ev-add-h" data-testid="event-add-guest">
      <h2 id="ev-add-h">{t('events.guests.add')}</h2>
      <div className="field">
        <label htmlFor="ev-add-p">{t('events.guests.addPerson')}</label>
        {person ? (
          <p className="ev-inline"><strong>{person.name}</strong><button type="button" className="btn btn-quiet ops-tap" onClick={() => setPerson(null)}>{t('events.guests.no')}</button></p>
        ) : <PersonPicker id="ev-add-p" onPick={setPerson} allowCreate={false} />}
      </div>
      {person && (canSend ? (
        <div className="field">
          <label className="ot-check"><input type="checkbox" checked={sendIt} onChange={(e) => setSendIt(e.target.checked)} aria-describedby="ev-add-s-h" /><span>{t('events.guests.sendPlaces')}</span></label>
          <p id="ev-add-s-h" className="muted ev-hint">{t('events.guests.sendPlacesHint')}</p>
        </div>
      ) : <p className="muted ev-hint">{t('events.guests.sendNeedsEmail')}</p>)}
      {!person && (
        <div className="ev-two">
          <div className="field"><label htmlFor="ev-add-n">{t('events.guests.addName')}</label><input id="ev-add-n" className="input" value={f.name} maxLength={200} onChange={set('name')} /></div>
          <div className="field">
            <label htmlFor="ev-add-e">{t('events.guests.addEmail')}</label>
            <input id="ev-add-e" className="input" type="email" value={f.email} maxLength={320} onChange={set('email')} aria-describedby="ev-add-e-h" />
            <p id="ev-add-e-h" className="muted ev-hint">{t('events.guests.addEmailHint')}</p>
          </div>
        </div>
      )}
      <div className="ev-two">
        {open.length > 1 && (
          <div className="field">
            <label htmlFor="ev-add-t">{t('events.guests.colType')}</label>
            <select id="ev-add-t" className="input" value={f.type_id} onChange={set('type_id')}>{open.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</select>
          </div>
        )}
        <div className="field"><label htmlFor="ev-add-u">{t('events.guests.addPlaces')}</label><input id="ev-add-u" className="input" type="number" min="1" max="100" inputMode="numeric" value={f.units} onChange={set('units')} /></div>
      </div>
      {g.ask_needs && <div className="field"><label htmlFor="ev-add-x">{t('events.guests.addNeeds')}</label><input id="ev-add-x" className="input" value={f.needs} maxLength={300} onChange={set('needs')} /></div>}
      {error && <p className="error" role="alert">{error}</p>}
      {said && <p className="ops-done" role="status">{said}</p>}
      {warn && <p className="error" role="alert" data-testid="ev-not-sent">{warn}</p>}
      <div className="ops-actions"><button type="submit" className="btn ops-tap ops-solid" disabled={busy || (!person && !f.name.trim())}>{t('events.guests.addSave')}</button></div>
    </form>
  );
}

function Place({ a, g, tz, onDone }) {
  const [mode, setMode] = useState(null); // 'rename' | 'cancel' | 'send'
  const [sent, setSent] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (fn) => {
    setBusy(true); setError(null);
    try { await fn(); setMode(null); setName(''); await onDone(); } catch (err) { setError(err?.body?.not_sent ? notSentWord(err.body.not_sent) : saidOf(err)); } finally { setBusy(false); }
  };
  const live = a.status === 'issued' || a.status === 'held' || a.status === 'pending';
  // A booking with no buyer is named by its first named seat (the server's
  // buyer); with none at all, "Guest of a guest" — never an empty name.
  const shown = a.guest ? (a.buyer ? t('events.guests.guestOf', { name: a.buyer }) : t('events.guests.guestOfGuest')) : a.name;
  return (
    <li className="ev-guest" data-testid="event-guest">
      <div className="ev-guest__line">
        <span className="ev-guest__name">{a.person_id ? <Link to={`/people/${a.person_id}`}>{shown}</Link> : shown}</span>
        <span className="muted">{a.type}</span>
        <span className={`chip${a.status === 'cancelled' ? ' ev-chip--off' : ''}`}>{statusWord(a.status)}</span>
        {a.checked_in_at && <span className="muted">{stampText(a.checked_in_at, tz)}</span>}
        {sourceWord(a.source) && <span className="muted">{sourceWord(a.source)}</span>}
      </div>
      {g.ask_needs && a.needs && <p className="ev-guest__needs">{t('events.guests.colNeeds')}: {a.needs}</p>}
      {live && !g.cancelled_at && !mode && (
        <div className="ops-actions">
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setMode('rename')}>{t('events.guests.rename')}</button>
          {!a.is_buyer && a.buyer_id && <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={() => run(() => action('ticket.attendee.set', { ticket_id: a.id, buyer: true }))}>{t('events.guests.backToBuyer', { name: a.buyer || '' })}</button>}
          {a.is_buyer && a.buyer_has_email && <button type="button" className="btn btn-quiet ops-tap" onClick={() => { setSent(false); setMode('send'); }}>{t('events.guests.send')}</button>}
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setMode('cancel')}>{t('events.guests.cancel')}</button>
        </div>
      )}
      {sent && <p className="ops-done" role="status">{t('events.guests.sent')}</p>}
      {mode === 'send' && (
        <div className="ops-confirm" role="group" aria-label={t('events.guests.sendAsk')}>
          <span>{t('events.guests.sendAsk')}</span>
          <button type="button" className="btn ops-tap ops-solid" disabled={busy} onClick={() => run(async () => { await action('ticket.order.send', { order_id: a.order_id }); setSent(true); })}>{t('events.guests.send')}</button>
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setMode(null)}>{t('events.guests.no')}</button>
        </div>
      )}
      {mode === 'rename' && (
        <form className="ev-inline" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(() => action('ticket.attendee.set', { ticket_id: a.id, name: name.trim() })); }}>
          <label className="ev-sr" htmlFor={`ev-rn-${a.id}`}>{t('events.guests.renameTo')}</label>
          <input id={`ev-rn-${a.id}`} className="input" value={name} maxLength={200} autoFocus placeholder={t('events.guests.renameTo')} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn ops-tap" disabled={busy || !name.trim()}>{t('events.guests.renameSave')}</button>
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setMode(null)}>{t('events.guests.no')}</button>
        </form>
      )}
      {mode === 'cancel' && (
        <div className="ops-confirm" role="group" aria-label={t('events.guests.cancelAsk')}>
          <span>{t('events.guests.cancelAsk')}</span>
          <button type="button" className="btn ops-tap ops-danger" disabled={busy} onClick={() => run(() => action('ticket.cancel', { ticket_id: a.id }))}>{t('events.guests.yes')}</button>
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setMode(null)}>{t('events.guests.no')}</button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </li>
  );
}

// The door's side for the desk (door.js): how many are in by kind of place,
// the places tapped at the door that can't be used ("See the desk"), and
// walk-ins noted with no signal, to add to the list or drop as a double.
function AtTheDoor({ g, tz, onDone }) {
  const door = useQuery({ queryKey: ['door', g.id], queryFn: () => apiGet(`/gatherings/${g.id}/door`), retry: false, refetchInterval: 30_000 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const d = door.data;
  if (!d) return null;
  const run = async (name, input) => {
    setBusy(true); setError(null);
    try { await action(name, input); await Promise.all([door.refetch(), onDone()]); } catch (err) { setError(saidOf(err)); } finally { setBusy(false); }
  };
  const types = (d.by_type || []).filter((y) => y.seats > 0);
  return (
    <section className="ev-card" aria-labelledby="ev-door-h" data-testid="event-door-desk">
      <h2 id="ev-door-h">{t('events.door.heading')}</h2>
      <p><strong>{t('events.door.count', { n: d.count.in, of: d.count.of })}</strong>{d.count.walkins > 0 && <span className="muted"> · {t('events.door.walkinsIn', { n: d.count.walkins })}</span>}</p>
      {types.length > 1 && (
        <>
          <h3 className="ev-h">{t('events.door.byType')}</h3>
          <ul className="ev-crew">{types.map((y) => <li key={y.id}>{t('events.door.typeRow', { name: y.name, in: y.checked_in, of: y.seats })}</li>)}</ul>
        </>
      )}
      {d.conflicts?.length > 0 && (
        <>
          <h3 className="ev-h">{t('events.door.conflicts')}</h3>
          <p className="muted ev-hint">{t('events.door.conflictsHint')}</p>
          <ul className="ev-crew">{d.conflicts.map((k) => (
            <li key={k.id} data-testid="event-door-conflict">
              <span>{t('events.door.conflictRow', { name: k.name || t('events.guests.guestOfGuest'), status: statusWord(k.conflict), time: stampText(k.at, tz) })}{k.by && <span className="muted"> · {t('events.door.conflictBy', { name: k.by })}</span>}</span>
              <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={() => run('gathering.conflict.seen', { id: k.id })}>{t('events.door.dealt')}</button>
            </li>
          ))}</ul>
        </>
      )}
      {d.walkins?.length > 0 && (
        <>
          <h3 className="ev-h">{t('events.door.walkins')}</h3>
          <p className="muted ev-hint">{t('events.door.walkinsHint')}</p>
          <ul className="ev-crew">{d.walkins.map((w) => (
            <li key={w.id} data-testid="event-door-walkin">
              <span><strong>{w.name}</strong> <span className="muted">{t('events.door.walkinAt', { time: stampText(w.at, tz) })}</span></span>
              <button type="button" className="btn ops-tap" disabled={busy} onClick={() => run('gathering.walkin.resolve', { id: w.id, name: w.name })}>{t('events.door.walkinAdd')}</button>
              <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={() => run('gathering.walkin.resolve', { id: w.id, drop: true })}>{t('events.door.walkinDrop')}</button>
            </li>
          ))}</ul>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

export default function GatheringAttendees({ g, types, me, tz, onDone }) {
  const list = useQuery({ queryKey: ['gatherings', g.id, 'attendees'], queryFn: () => apiGet(`/gatherings/${g.id}/attendees`), retry: false });
  const done = async () => { await Promise.all([list.refetch(), onDone()]); };
  const rows = list.data?.attendees ?? [];
  const mayContacts = me?.role === 'manager' || areasOf(me).includes('data');
  const csv = at(`/api/gatherings/${g.id}/attendees.csv`);
  return (
    <>
      <AtTheDoor g={g} tz={tz} onDone={done} />
      <AddGuest g={g} types={types} onDone={done} />
      <section className="ev-card" aria-labelledby="ev-guests-h">
        <h2 id="ev-guests-h">{t('events.one.tabGuests')}</h2>
        {noSignal(list) ? <NoSignal />
          : list.isPending ? <p className="ops-meta" role="status">{t('events.list.loading')}</p>
            : rows.length === 0 ? <p className="ops-empty">{t('events.guests.none')}</p>
              : <ul className="ev-guests">{rows.map((a) => <Place key={a.id} a={a} g={g} tz={tz} onDone={done} />)}</ul>}
        {rows.length > 0 && (
          <p className="ev-downloads">
            <a href={csv} download>{t('events.guests.download')}</a>
            {g.ask_needs && <a href={`${csv}?needs=1`} download>{t('events.guests.downloadNeeds')}</a>}
            {mayContacts && <a href={`${csv}?contacts=1`} download>{t('events.guests.downloadContacts')}</a>}
          </p>
        )}
      </section>
    </>
  );
}

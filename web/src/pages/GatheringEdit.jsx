// One event (/gatherings/:id, and its guests at /gatherings/:id/attendees):
//
//   Details   on the website's events or not; the settings (kind,
//             words, guests each, needs, address after an RSVP); what
//             people book (a price and its fair market value once paid
//             tickets are on: Part C); tell everyone going; crew shifts;
//             cancel and remove (a manager's)
//   Guests    pages/GatheringAttendees.jsx
//   Money     pages/GatheringMoney.jsx (/gatherings/:id/money): for those
//             who see money, once paid tickets are on or an order is paid
//   Seating, Dashboard, the printouts and the gala cards on Details:
//             pages/GatheringGala.jsx (Part D)
//
// Time, place and room stay on the event's shift, edited on its page. A
// change of time or place there offers to tell everyone going (Shifts.jsx).
// Words: shared/i18n/en/events.js.
import { useState } from 'react';
import { Link, Navigate, NavLink, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fromInput, toInput } from '@base-win/shared/dayparts';
import { SLATES as FALLBACK_SLATES } from '@base-win/shared/canvass';
import { action, apiGet, dollarsToCents, fmtMoney } from '../api.js';
import { hasArea } from '../Shell.jsx';
import { NoSignal, noSignal } from '../components/NoSignal.jsx';
import { stampText, whenText, zoneOf } from '../components/shiftTime.js';
import { KINDS, eventsOn, goingWords, isManager, kindWord, t } from '../events-words.js';
import GatheringAttendees from './GatheringAttendees.jsx';
import GatheringMoney from './GatheringMoney.jsx';
import { Codes, Dashboard, Extras, FollowUp, GalaOptions, Host, PrintSheet, Seating, Waiting } from './GatheringGala.jsx';
import './shifts.css';
import './gatherings.css';

export const useGathering = (id, me) => useQuery({ queryKey: ['gatherings', id], queryFn: () => apiGet(`/gatherings/${id}`), enabled: eventsOn(me) && !!id, retry: false });

const saidOf = (e) => e?.message || '';

// Paid tickets (Part C): their own switch, read by everyone on the desk.
export const usePaid = (me) => useQuery({ queryKey: ['gatherings-switch'], queryFn: () => apiGet('/gatherings/switch'), enabled: eventsOn(me), retry: false });
const seesMoney = (me) => hasArea(me, 'money');
const slatesOf = (me) => (Array.isArray(me?.org?.slates) && me.org.slates.length ? me.org.slates : FALLBACK_SLATES);
const dollarsIn = (c) => (c == null ? '' : (Number(c) / 100).toFixed(2).replace(/\.00$/, ''));

// On the website: listed with its events, with a page of its own at
// /events/<address> (site/eventpages.js) where people book their places.
// The address is made from the title when it is first listed; it can be
// changed here (letters, numbers and dashes).
function Website({ g, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [slug, setSlug] = useState(g.slug || '');
  const [saved, setSaved] = useState(false);
  const publish = async (on) => {
    setBusy(true); setError(null);
    try { await action('gathering.publish', { id: g.id, on }); await onDone(); } catch (e) { setError(saidOf(e)); } finally { setBusy(false); }
  };
  const saveSlug = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setSaved(false);
    try { await action('gathering.edit', { id: g.id, slug: slug.trim().toLowerCase() || null }); setSaved(true); await onDone(); } catch (err) { setError(saidOf(err)); } finally { setBusy(false); }
  };
  return (
    <section className="ev-card" aria-labelledby="ev-site-h">
      <h2 id="ev-site-h">{t('events.one.website')}</h2>
      <p className="muted ev-hint">{t('events.one.websiteHint')}</p>
      {g.page && <p className="ev-inline"><a href={g.page} target="_blank" rel="noopener noreferrer" data-testid="event-page-link">{t('events.one.openPage')}</a></p>}
      <form className="ev-inline" onSubmit={saveSlug}>
        <label htmlFor="ev-slug">{t('events.one.slug')}</label>
        <input id="ev-slug" className="input" value={slug} maxLength={60} autoCapitalize="none" spellCheck={false} onChange={(e) => { setSaved(false); setSlug(e.target.value); }} aria-describedby="ev-slug-h" />
        <button type="submit" className="btn ops-tap" disabled={busy || slug.trim() === (g.slug || '')}>{t('events.one.save')}</button>
      </form>
      <p id="ev-slug-h" className="muted ev-hint">{t('events.one.slugHint', { slug: slug.trim() || t('events.one.slugExample') })}</p>
      {saved && <p className="ops-done" role="status">{t('events.one.saved')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ops-actions">
        {g.published_at
          ? <button type="button" className="btn ops-tap" disabled={busy} onClick={() => publish(false)}>{t('events.one.unpublish')}</button>
          : <button type="button" className="btn ops-tap ops-solid" disabled={busy || !!g.cancelled_at} onClick={() => publish(true)} data-testid="event-publish">{t('events.one.publish')}</button>}
      </div>
    </section>
  );
}

function Settings({ g, me, paid, onDone }) {
  const slates = slatesOf(me);
  const pick = (x) => ({
    slate: x.slate || '',
    type: x.type, summary: x.summary || '', description: x.description || '', online_url: x.online_url || '',
    max_guests: String(x.max_guests ?? 0), ask_needs: !!x.ask_needs, needs_keep_days: String(x.needs_keep_days ?? 30),
    address_after_booking: !!x.address_after_booking,
  });
  const [f, setF] = useState(() => pick(g));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const set = (k) => (e) => { setSaved(false); setF((v) => ({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })); };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await action('gathering.edit', {
        id: g.id, type: f.type, summary: f.summary.trim() || null, description: f.description.trim() || null,
        online_url: f.online_url.trim() || null, max_guests: Number(f.max_guests) || 0, ask_needs: f.ask_needs,
        needs_keep_days: Math.max(1, Number(f.needs_keep_days) || 30), address_after_booking: f.address_after_booking,
        ...(f.slate && f.slate !== (g.slate || '') ? { slate: f.slate } : {}),
      });
      setSaved(true);
      await onDone();
    } catch (err) { setError(saidOf(err)); } finally { setBusy(false); }
  };
  return (
    <form className="ev-card" onSubmit={save} aria-labelledby="ev-set-h">
      <h2 id="ev-set-h">{t('events.one.settings')}</h2>
      <div className="field">
        <label htmlFor="ev-k">{t('events.one.kind')}</label>
        <select id="ev-k" className="input" value={f.type} onChange={set('type')}>{KINDS.map((k) => <option key={k} value={k}>{kindWord(k)}</option>)}</select>
      </div>
      <div className="field"><label htmlFor="ev-sum">{t('events.one.summary')}</label><input id="ev-sum" className="input" value={f.summary} maxLength={300} onChange={set('summary')} /></div>
      <div className="field"><label htmlFor="ev-desc">{t('events.one.description')}</label><textarea id="ev-desc" className="input" rows={4} value={f.description} maxLength={8000} onChange={set('description')} /></div>
      <div className="field">
        <label htmlFor="ev-url">{t('events.one.online')}</label>
        <input id="ev-url" className="input" type="url" inputMode="url" value={f.online_url} maxLength={1000} onChange={set('online_url')} aria-describedby="ev-url-hint" />
        <p id="ev-url-hint" className="muted ev-hint">{t('events.one.onlineHint')}</p>
      </div>
      <div className="ev-two">
        <div className="field"><label htmlFor="ev-guests">{t('events.one.guests')}</label><input id="ev-guests" className="input" type="number" min="0" max="20" inputMode="numeric" value={f.max_guests} onChange={set('max_guests')} /></div>
        <div className="field"><label htmlFor="ev-keep">{t('events.one.keepNeeds')}</label><input id="ev-keep" className="input" type="number" min="1" max="365" inputMode="numeric" value={f.needs_keep_days} onChange={set('needs_keep_days')} disabled={!f.ask_needs} /></div>
      </div>
      <label className="ot-check"><input type="checkbox" checked={f.ask_needs} onChange={set('ask_needs')} /><span>{t('events.one.askNeeds')}</span></label>
      <label className="ot-check"><input type="checkbox" checked={f.address_after_booking} onChange={set('address_after_booking')} /><span>{t('events.one.addressAfter')}</span></label>
      {(paid || g.slate) && seesMoney(me) && slates.length > 1 && (
        <div className="field">
          <label htmlFor="ev-slate">{t('events.paid.slate')}</label>
          <select id="ev-slate" className="input" value={f.slate || slates[0].code} onChange={set('slate')} aria-describedby="ev-slate-h">
            {slates.map((x) => <option key={x.code} value={x.code}>{x.label}</option>)}
          </select>
          <p id="ev-slate-h" className="muted ev-hint">{t('events.paid.slateHint')}</p>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {saved && <p className="ops-done" role="status">{t('events.one.saved')}</p>}
      <div className="ops-actions"><button type="submit" className="btn ops-tap ops-solid" disabled={busy}>{t('events.one.save')}</button></div>
    </form>
  );
}

function TypeRow({ g, y, tz, me, paid = false, rsvp = false, onDone, onClose = null }) {
  const money = seesMoney(me);
  // A price is typed while paid tickets are on; one already set shows.
  const priced = !y?.walk_in && (paid || Number(y?.price_cents) > 0);
  const pick = (x) => ({
    price: dollarsIn(x?.price_cents || 0), fmv: dollarsIn(x?.fmv_cents), fmvNote: x?.fmv_note || '',
    name: x?.name || '', quantity: x?.quantity == null ? '' : String(x.quantity), seats_per: String(x?.seats_per || 1),
    from: toInput(x?.sales_start_at, tz), until: toInput(x?.sales_end_at, tz), max: String(x?.max_per_order || 10),
    member: dollarsIn(x?.member_price_cents),
  });
  const [f, setF] = useState(() => pick(y));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  const idp = y ? y.id : 'new';
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await action('ticket.type.save', {
        gathering_id: g.id, ...(y ? { id: y.id } : {}), name: f.name.trim(),
        ...(paid ? { price_cents: dollarsToCents(f.price || '0') ?? 0 } : {}),
        ...(paid && money ? { fmv_cents: f.fmv === '' ? null : dollarsToCents(f.fmv), fmv_note: f.fmvNote.trim() || null } : {}),
        ...(paid && priced ? { member_price_cents: f.member === '' ? null : dollarsToCents(f.member) } : {}),
        quantity: f.quantity === '' ? null : Number(f.quantity), seats_per: Number(f.seats_per) || 1,
        sales_start_at: f.from ? fromInput(f.from, tz) : null, sales_end_at: f.until ? fromInput(f.until, tz) : null,
        max_per_order: Number(f.max) || 10,
      });
      if (!y) { setF(pick(null)); onClose?.(); }
      await onDone();
    } catch (err) { setError(saidOf(err)); } finally { setBusy(false); }
  };
  const stop = async () => {
    setBusy(true); setError(null);
    try { await action('ticket.type.stop', { id: y.id }); await onDone(); } catch (err) { setError(saidOf(err)); } finally { setBusy(false); }
  };
  if (y?.walk_in) {
    return <li className="ev-type ev-type--plain"><span>{y.name}</span><span className="chip">{t('events.one.typeWalkIn')}</span><span className="muted">{t('events.one.typeTaken', { n: y.taken ?? y.issued ?? 0 })}</span></li>;
  }
  if (y?.stopped_at) {
    return <li className="ev-type ev-type--plain"><span>{y.name}</span><span className="chip">{t('events.one.typeStopped')}</span><span className="muted">{t('events.one.typeTaken', { n: y.taken ?? y.issued ?? 0 })}</span></li>;
  }
  return (
    <li className="ev-type">
      <form onSubmit={save}>
        <div className="ev-two">
          <div className="field"><label htmlFor={`ty-n-${idp}`}>{t('events.one.typeName')}</label><input id={`ty-n-${idp}`} className="input" value={f.name} maxLength={120} onChange={set('name')} required /></div>
          <div className="field">
            <label htmlFor={`ty-q-${idp}`}>{t('events.one.typeHowMany')}</label>
            <input id={`ty-q-${idp}`} className="input" type="number" min="0" inputMode="numeric" value={f.quantity} onChange={set('quantity')} aria-describedby={`ty-q-h-${idp}`} />
            <p id={`ty-q-h-${idp}`} className="muted ev-hint">{t('events.one.typeHowManyHint')}</p>
          </div>
        </div>
        <div className="ev-two">
          <div className="field">
            <label htmlFor={`ty-s-${idp}`}>{t('events.one.typeSeats')}</label>
            <input id={`ty-s-${idp}`} className="input" type="number" min="1" max="20" inputMode="numeric" value={f.seats_per} onChange={set('seats_per')} aria-describedby={`ty-s-h-${idp}`} />
            <p id={`ty-s-h-${idp}`} className="muted ev-hint">{t('events.one.typeSeatsHint')}</p>
          </div>
          {/* The RSVP's own limit is "Guests each person may bring". */}
          {!rsvp && (
            <div className="field"><label htmlFor={`ty-m-${idp}`}>{t('events.one.typeMax')}</label><input id={`ty-m-${idp}`} className="input" type="number" min="1" max="100" inputMode="numeric" value={f.max} onChange={set('max')} /></div>
          )}
        </div>
        {priced && paid && (
          <div className="ev-two">
            <div className="field">
              <label htmlFor={`ty-p-${idp}`}>{t('events.paid.price')}</label>
              <input id={`ty-p-${idp}`} className="input" inputMode="decimal" value={f.price} onChange={set('price')} aria-describedby={`ty-p-h-${idp}`} />
              <p id={`ty-p-h-${idp}`} className="muted ev-hint">{t('events.paid.priceHint')}</p>
            </div>
            {money ? (
              <div className="field">
                <label htmlFor={`ty-v-${idp}`}>{t('events.paid.fmv')}</label>
                <input id={`ty-v-${idp}`} className="input" inputMode="decimal" value={f.fmv} onChange={set('fmv')} aria-describedby={`ty-v-h-${idp}`} />
                <p id={`ty-v-h-${idp}`} className="muted ev-hint">{t('events.paid.fmvHint')}</p>
              </div>
            ) : <p className="muted ev-hint">{t('events.paid.fmvMoneyOnly')}</p>}
          </div>
        )}
        {priced && paid && (
          <div className="field">
            <label htmlFor={`ty-mp-${idp}`}>{t('events.memberPrice')}</label>
            <input id={`ty-mp-${idp}`} className="input" inputMode="decimal" value={f.member} onChange={set('member')} aria-describedby={`ty-mp-h-${idp}`} />
            <p id={`ty-mp-h-${idp}`} className="muted ev-hint">{t('events.memberPriceHint')}</p>
          </div>
        )}
        {priced && paid && money && (
          <div className="field">
            <label htmlFor={`ty-vn-${idp}`}>{t('events.paid.fmvNote')}</label>
            <input id={`ty-vn-${idp}`} className="input" value={f.fmvNote} maxLength={500} onChange={set('fmvNote')} aria-describedby={`ty-vn-h-${idp}`} />
            <p id={`ty-vn-h-${idp}`} className="muted ev-hint">{t('events.paid.fmvNoteHint')}</p>
          </div>
        )}
        <div className="ev-two">
          <div className="field"><label htmlFor={`ty-f-${idp}`}>{t('events.one.typeFrom')}</label><input id={`ty-f-${idp}`} className="input" type="datetime-local" value={f.from} onChange={set('from')} /></div>
          <div className="field"><label htmlFor={`ty-u-${idp}`}>{t('events.one.typeUntil')}</label><input id={`ty-u-${idp}`} className="input" type="datetime-local" value={f.until} onChange={set('until')} /></div>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="ops-actions">
          {Number(y?.price_cents) > 0
            ? <span className="chip">{t('events.paid.chip', { price: fmtMoney(y.price_cents) })}{Number(y.price_cents) > Number(y.fmv_cents || 0) ? ` · ${t('events.paid.part', { gift: fmtMoney(Number(y.price_cents) - Number(y.fmv_cents || 0)) })}` : ''}</span>
            : <span className="chip">{t('events.one.typeFree')}</span>}
          {y && <span className="muted">{t('events.one.typeTaken', { n: y.taken ?? y.issued ?? 0 })}</span>}
          <button type="submit" className="btn ops-tap" disabled={busy}>{y ? t('events.one.typeSave') : t('events.one.typeAdd')}</button>
          {y && <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={stop}>{t('events.one.typeStop')}</button>}
          {!y && onClose && <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={onClose}>{t('events.one.typeAddCancel')}</button>}
        </div>
      </form>
    </li>
  );
}

// The kinds people book. The RSVP (the first free one, on an RSVP event)
// takes its limit from the guests each person may bring. A new kind is
// added behind its own button, under its own heading.
function Types({ g, types, tz, me, paid, onDone }) {
  const [adding, setAdding] = useState(false);
  const rsvpId = g.mode === 'rsvp' ? types.find((y) => !y.walk_in && !y.stopped_at && !y.price_cents)?.id : null;
  return (
    <section className="ev-card" aria-labelledby="ev-types-h">
      <h2 id="ev-types-h">{t('events.one.types')}</h2>
      <ul className="ev-types">
        {types.map((y) => <TypeRow key={y.id} g={g} y={y} tz={tz} me={me} paid={paid} rsvp={y.id === rsvpId} onDone={onDone} />)}
      </ul>
      {!g.cancelled_at && (adding ? (
        <div className="ev-type-new">
          <h3 className="ev-h">{t('events.one.typeNew')}</h3>
          <ul className="ev-types"><TypeRow key={`new-${types.length}`} g={g} y={null} tz={tz} me={me} paid={paid} onDone={onDone} onClose={() => setAdding(false)} /></ul>
        </div>
      ) : (
        <div className="ops-actions"><button type="button" className="btn ops-tap" onClick={() => setAdding(true)}>{t('events.one.typeAddOpen')}</button></div>
      ))}
    </section>
  );
}

export function TellEveryone({ g, asked = false }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [sent, setSent] = useState(null);
  const send = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try { const r = await action('ticket.tellAll', { gathering_id: g.id, note: note.trim() || null }); setSent(r.people); setNote(''); } catch (err) { setError(saidOf(err)); } finally { setBusy(false); }
  };
  return (
    <form className="ev-card" onSubmit={send} aria-labelledby={`ev-tell-h-${g.id}`} data-testid="event-tell">
      <h2 id={`ev-tell-h-${g.id}`}>{asked ? t('events.one.tellAsk') : t('events.one.tell')}</h2>
      <div className="field"><label htmlFor={`ev-tell-${g.id}`}>{t('events.one.tellNote')}</label><textarea id={`ev-tell-${g.id}`} className="input" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      {error && <p className="error" role="alert">{error}</p>}
      {sent != null && <p className="ops-done" role="status">{t('events.one.tellSent', { n: sent })}</p>}
      <div className="ops-actions"><button type="submit" className="btn ops-tap" disabled={busy}>{t('events.one.tellSend')}</button></div>
    </form>
  );
}

function Crew({ g, crew, nearby, tz, onDone }) {
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const ids = crew.map((s) => s.id);
  const put = async (next) => {
    setBusy(true); setError(null);
    try { await action('gathering.crew', { id: g.id, shift_ids: next }); setPick(''); await onDone(); } catch (err) { setError(saidOf(err)); } finally { setBusy(false); }
  };
  const options = nearby.filter((s) => !ids.includes(s.id));
  return (
    <section className="ev-card" aria-labelledby="ev-crew-h">
      <h2 id="ev-crew-h">{t('events.one.crew')}</h2>
      {crew.length ? (
        <ul className="ev-crew">
          {crew.map((s) => (
            <li key={s.id}>
              <Link to={`/shifts/${s.id}`}>{s.title}</Link>
              <span className="muted">{whenText(s.starts_at, tz)} · {t('events.one.crewBooked', { n: s.booked })}</span>
              <button type="button" className="btn btn-quiet ops-tap" disabled={busy} onClick={() => put(ids.filter((x) => x !== s.id))}>{t('events.one.crewRemove')}</button>
            </li>
          ))}
        </ul>
      ) : <p className="ops-meta">{t('events.one.crewNone')}</p>}
      {options.length > 0 && (
        <div className="ev-inline">
          <label className="ev-sr" htmlFor="ev-crew-pick">{t('events.one.crewAdd')}</label>
          <select id="ev-crew-pick" className="input" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">{t('events.one.crewAdd')}</option>
            {options.map((s) => <option key={s.id} value={s.id}>{`${s.title} · ${whenText(s.starts_at, tz)}`}</option>)}
          </select>
          <button type="button" className="btn ops-tap" disabled={busy || !pick} onClick={() => put([...ids, pick])}>{t('events.one.crewAdd')}</button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

function Ending({ g, me, onDone }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [ask, setAsk] = useState(null); // 'cancel' | 'remove'
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [said, setSaid] = useState(null);
  if (!isManager(me)) return <p className="ops-meta">{t('events.one.managersOnly')}</p>;
  // Paid orders (only someone who sees money is told how many): cancelling
  // asks whether to give the money back now, or keep it for the desk to sort.
  const paidOrders = seesMoney(me) ? Number(g.paid_orders) || 0 : 0;
  const cancel = async (refund = 'none') => {
    setBusy(true); setError(null);
    try {
      const r = await action('gathering.cancel', { id: g.id, note: note.trim() || null, refund });
      setSaid([t('events.one.cancelDone', { n: r.told || 0 }), r.refunding > 0 ? t('events.one.cancelRefunding', { n: r.refunding }) : null].filter(Boolean).join(' '));
      setAsk(null); await onDone();
    } catch (err) { setError(saidOf(err)); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true); setError(null);
    try { await action('gathering.remove', { id: g.id }); await qc.invalidateQueries({ queryKey: ['gatherings'] }); navigate('/gatherings'); } catch (err) { setError(saidOf(err)); setBusy(false); }
  };
  const live = Number(g.issued) || 0;
  return (
    <section className="ev-card ev-card--end" aria-labelledby="ev-end-h">
      <h2 id="ev-end-h" className="ev-sr">{t('events.one.cancel')}</h2>
      {said && <p className="ops-done" role="status">{said}</p>}
      {!g.cancelled_at && ask !== 'cancel' && <button type="button" className="btn ops-tap ops-danger" onClick={() => setAsk('cancel')} data-testid="event-cancel">{t('events.one.cancel')}</button>}
      {ask === 'cancel' && (
        <div className="ops-confirm" role="group" aria-label={t('events.one.cancelAsk')}>
          <div className="field"><label htmlFor="ev-cn">{t('events.one.cancelNote')}</label><textarea id="ev-cn" className="input" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <span>{t('events.one.cancelAsk')}</span>
          {paidOrders > 0 ? (
            <>
              <span>{t('events.one.cancelPaid', { n: paidOrders })}</span>
              <button type="button" className="btn ops-tap ops-danger" disabled={busy} onClick={() => cancel('all')} data-testid="event-cancel-refund">{t('events.one.cancelRefund')}</button>
              <button type="button" className="btn ops-tap" disabled={busy} onClick={() => cancel('none')} aria-describedby="ev-cn-keep" data-testid="event-cancel-keep">{t('events.one.cancelKeep')}</button>
              <span id="ev-cn-keep" className="muted ev-hint">{t('events.one.cancelKeepHint')}</span>
            </>
          ) : <button type="button" className="btn ops-tap ops-danger" disabled={busy} onClick={() => cancel('none')}>{t('events.one.cancelYes')}</button>}
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAsk(null)}>{t('events.one.no')}</button>
        </div>
      )}
      {(g.cancelled_at || live === 0) && ask !== 'remove' && <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAsk('remove')}>{t('events.one.remove')}</button>}
      {ask === 'remove' && (
        <div className="ops-confirm" role="group" aria-label={t('events.one.removeAsk')}>
          <span>{t('events.one.removeAsk')}</span>
          <button type="button" className="btn ops-tap ops-danger" disabled={busy} onClick={remove}>{t('events.one.removeYes')}</button>
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAsk(null)}>{t('events.one.no')}</button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

export default function GatheringEdit({ view = 'details' }) {
  const { me } = useOutletContext() ?? {};
  const { id } = useParams();
  const tz = zoneOf(me);
  const qc = useQueryClient();
  const one = useGathering(id, me);
  const sw = usePaid(me);
  if (!eventsOn(me)) return <Navigate to="/" replace />;
  const paid = sw.data?.paid === true;
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['gatherings'] })]);
  const d = one.data;
  const g = d?.gathering;
  const showMoney = Boolean(g) && seesMoney(me) && (paid || (d?.types || []).some((y) => Number(y.price_cents) > 0));
  return (
    <div className="ops-page ev-page">
      <Link to="/gatherings" className="ops-back">{t('events.one.back')}</Link>
      {noSignal(one) ? <NoSignal />
        : one.isPending ? <p className="ops-meta" role="status">{t('events.list.loading')}</p>
          : !g ? <p className="ops-empty">{t('events.one.notFound')}</p> : (
            <>
              <div className="ops-head">
                <h1>{g.title}</h1>
              </div>
              <p className="ops-meta ev-when">
                {whenText(g.starts_at, tz)}{g.location ? ` · ${g.location}` : ''} · <span data-testid="event-going">{goingWords(g, 'events.one')}</span>
                {g.cancelled_at && <span className="chip ev-chip--off">{t('events.one.cancelledOn', { day: stampText(g.cancelled_at, tz) })}</span>}
              </p>
              <p className="ops-meta">{t('events.one.shift')} · <Link to={`/shifts/${g.shift_id}`}>{t('events.one.openShift')}</Link></p>
              {!g.cancelled_at && <p className="ops-actions"><Link className="btn ops-tap ops-solid" to={`/door/${g.id}`} data-testid="event-door">{t('events.door.open')}</Link></p>}
              <nav className="ev-tabs" aria-label={g.title}>
                <NavLink end to={`/gatherings/${g.id}`}>{t('events.one.tabDetails')}</NavLink>
                <NavLink to={`/gatherings/${g.id}/attendees`}>{t('events.one.tabGuests')}</NavLink>
                {g.seating && <NavLink to={`/gatherings/${g.id}/seating`} data-testid="event-seating-tab">{t('events.one.tabSeating')}</NavLink>}
                <NavLink to={`/gatherings/${g.id}/dashboard`} data-testid="event-dash-tab">{t('events.one.tabDashboard')}</NavLink>
                {showMoney && <NavLink to={`/gatherings/${g.id}/money`} data-testid="event-money-tab">{t('events.money.tab')}</NavLink>}
              </nav>
              {view === 'attendees' ? <GatheringAttendees g={g} types={d.types} me={me} tz={tz} onDone={refresh} />
                : view === 'seating' ? <Seating g={g} />
                : view.startsWith('print-') ? <PrintSheet g={g} kind={view.slice(6)} tz={tz} />
                : view === 'dashboard' ? <Dashboard g={g} me={me} tz={tz} />
                : view === 'money' && showMoney ? <GatheringMoney g={g} types={d.types} me={me} paid={paid} onDone={refresh} /> : (
                <>
                  <Website g={g} onDone={refresh} />
                  <Settings key={g.id} g={g} me={me} paid={paid} onDone={refresh} />
                  <GalaOptions key={`gala-${g.id}`} g={g} onDone={refresh} />
                  <Types g={g} types={d.types} tz={tz} me={me} paid={paid} onDone={refresh} />
                  <Extras g={g} addons={d.addons} paid={paid} me={me} onDone={refresh} />
                  {(paid || (d.promos || []).length > 0) && <Codes g={g} promos={d.promos} onDone={refresh} />}
                  {(g.waitlist || Number(g.waiting) > 0) && <Waiting g={g} tz={tz} onDone={refresh} />}
                  {g.type === 'house_party' && <Host g={g} host={d.host} onDone={refresh} />}
                  {!g.cancelled_at && <FollowUp g={g} tz={tz} onDone={refresh} />}
                  {!g.cancelled_at && Number(g.issued) > 0 && <TellEveryone g={g} />}
                  <Crew g={g} crew={d.crew} nearby={d.nearby} tz={tz} onDone={refresh} />
                  <Ending g={g} me={me} onDone={refresh} />
                </>
              )}
            </>
          )}
    </div>
  );
}

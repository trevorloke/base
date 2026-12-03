// The gala set for one event (EVENTS spec 4.19, server/ext/gatherings):
//
//   GalaOptions  seating, the waiting list (and how long a freed place is
//                held), text reminders — on the Details tab
//   Extras       parking, a coat check… (a price only with paid tickets on)
//   Codes        promo codes and the member code (paid tickets only)
//   Waiting      who is waiting, offered or done
//   Host         a house party's host and their own link
//   FollowUp     after the event: a thank-you and a "sorry we missed you"
//   Seating      /gatherings/:id/seating — tables, parties picked or dragged
//                onto them, "Seat everyone else", and the printouts
//   PrintSheet   /gatherings/:id/print/<tables|cards|badges>
//   Dashboard    /gatherings/:id/dashboard — money only for money roles
//
// Everything a person reads goes through t() (shared/i18n/en/events.js).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { action, apiGet, dollarsToCents, fmtMoney } from '../api.js';
import { hasArea } from '../Shell.jsx';
import { PersonPicker } from '../components/PersonPicker.jsx';
import { stampText, whenText } from '../components/shiftTime.js';
import { t } from '../events-words.js';

const saidOf = (e) => e?.message || '';
const seesMoney = (me) => hasArea(me, 'money');
const dollarsIn = (c) => (c == null ? '' : (Number(c) / 100).toFixed(2).replace(/\.00$/, ''));
const over = (g) => new Date(g.ends_at || g.starts_at).getTime() < Date.now();

// A write: busy, its error, then refresh.
const useWrite = (onDone) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (fn) => {
    setBusy(true); setError(null);
    try { const r = await fn(); await onDone?.(); return r; } catch (e) { setError(saidOf(e)); return null; } finally { setBusy(false); }
  };
  return { busy, error, run };
};

export function GalaOptions({ g, onDone }) {
  const [f, setF] = useState(() => ({ seating: !!g.seating, waitlist: !!g.waitlist, offer_hours: String(g.offer_hours || 24), text_reminders: !!g.text_reminders }));
  const [saved, setSaved] = useState(false);
  const w = useWrite(onDone);
  const set = (k) => (e) => { setSaved(false); setF((v) => ({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })); };
  const save = async (e) => {
    e.preventDefault();
    const r = await w.run(() => action('gathering.edit', {
      id: g.id, seating: f.seating, waitlist: f.waitlist, text_reminders: f.text_reminders,
      offer_hours: Math.min(168, Math.max(1, Number(f.offer_hours) || 24)),
    }));
    if (r) setSaved(true);
  };
  return (
    <form className="ev-card" onSubmit={save} aria-labelledby="ev-gala-h" data-testid="gala-options">
      <h2 id="ev-gala-h">{t('events.gala.title')}</h2>
      <label className="ot-check"><input type="checkbox" checked={f.seating} onChange={set('seating')} /><span>{t('events.gala.seating')}</span></label>
      <p className="muted ev-hint">{t('events.gala.seatingHint')}</p>
      <label className="ot-check"><input type="checkbox" checked={f.waitlist} onChange={set('waitlist')} data-testid="gala-waitlist" /><span>{t('events.gala.waitlist')}</span></label>
      {f.waitlist && (
        <div className="field">
          <label htmlFor="ev-offer-h">{t('events.gala.offerHours')}</label>
          <input id="ev-offer-h" className="input" type="number" min="1" max="168" inputMode="numeric" value={f.offer_hours} onChange={set('offer_hours')} aria-describedby="ev-offer-hh" />
          <p id="ev-offer-hh" className="muted ev-hint">{t('events.gala.offerHoursHint')}</p>
        </div>
      )}
      <label className="ot-check"><input type="checkbox" checked={f.text_reminders} onChange={set('text_reminders')} /><span>{t('events.gala.texts')}</span></label>
      <p className="muted ev-hint">{t('events.gala.textsHint')}</p>
      {w.error && <p className="error" role="alert">{w.error}</p>}
      {saved && <p className="ops-done" role="status">{t('events.one.saved')}</p>}
      <div className="ops-actions"><button type="submit" className="btn ops-tap ops-solid" disabled={w.busy}>{t('events.gala.save')}</button></div>
    </form>
  );
}

// ── Extras ──
function ExtraForm({ g, a = null, paid, me, onDone, onClose }) {
  const money = seesMoney(me);
  const [f, setF] = useState(() => ({
    name: a?.name || '', price: dollarsIn(a?.price_cents || 0), fmv: dollarsIn(a?.fmv_cents), fmvNote: a?.fmv_note || '',
    quantity: a?.quantity == null ? '' : String(a.quantity), max: String(a?.max_per_order || 4),
  }));
  const w = useWrite(onDone);
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  const idp = a ? a.id : 'new';
  const save = async (e) => {
    e.preventDefault();
    const r = await w.run(() => action('ticket.addon.save', {
      gathering_id: g.id, ...(a ? { id: a.id } : {}), name: f.name.trim(),
      ...(paid ? { price_cents: dollarsToCents(f.price || '0') ?? 0 } : {}),
      ...(paid && money ? { fmv_cents: f.fmv === '' ? null : dollarsToCents(f.fmv), fmv_note: f.fmvNote.trim() || null } : {}),
      quantity: f.quantity === '' ? null : Number(f.quantity), max_per_order: Math.max(1, Number(f.max) || 4),
    }));
    if (r && !a) onClose?.();
  };
  return (
    <form onSubmit={save}>
      <div className="ev-two">
        <div className="field"><label htmlFor={`ex-n-${idp}`}>{t('events.extras.name')}</label><input id={`ex-n-${idp}`} className="input" value={f.name} maxLength={120} onChange={set('name')} required /></div>
        {paid && <div className="field"><label htmlFor={`ex-p-${idp}`}>{t('events.extras.price')}</label><input id={`ex-p-${idp}`} className="input" inputMode="decimal" value={f.price} onChange={set('price')} /></div>}
      </div>
      {paid && money && Number(dollarsToCents(f.price || '0')) > 0 && (
        <div className="ev-two">
          <div className="field"><label htmlFor={`ex-v-${idp}`}>{t('events.paid.fmv')}</label><input id={`ex-v-${idp}`} className="input" inputMode="decimal" value={f.fmv} onChange={set('fmv')} /></div>
          <div className="field"><label htmlFor={`ex-vn-${idp}`}>{t('events.paid.fmvNote')}</label><input id={`ex-vn-${idp}`} className="input" value={f.fmvNote} maxLength={500} onChange={set('fmvNote')} /></div>
        </div>
      )}
      <div className="ev-two">
        <div className="field"><label htmlFor={`ex-q-${idp}`}>{t('events.extras.howMany')}</label><input id={`ex-q-${idp}`} className="input" type="number" min="0" inputMode="numeric" value={f.quantity} onChange={set('quantity')} /></div>
        <div className="field"><label htmlFor={`ex-m-${idp}`}>{t('events.extras.max')}</label><input id={`ex-m-${idp}`} className="input" type="number" min="1" max="50" inputMode="numeric" value={f.max} onChange={set('max')} /></div>
      </div>
      {w.error && <p className="error" role="alert">{w.error}</p>}
      <div className="ops-actions">
        <button type="submit" className="btn ops-tap" disabled={w.busy}>{a ? t('events.extras.save') : t('events.extras.add')}</button>
        {a && <button type="button" className="btn btn-quiet ops-tap" disabled={w.busy} onClick={() => w.run(() => action('ticket.addon.stop', { id: a.id }))}>{t('events.extras.stop')}</button>}
        {!a && onClose && <button type="button" className="btn btn-quiet ops-tap" onClick={onClose}>{t('events.one.typeAddCancel')}</button>}
      </div>
    </form>
  );
}

export function Extras({ g, addons = [], paid, me, onDone }) {
  const [adding, setAdding] = useState(false);
  return (
    <section className="ev-card" aria-labelledby="ev-extras-h">
      <h2 id="ev-extras-h">{t('events.extras.title')}</h2>
      <p className="muted ev-hint">{t('events.extras.hint')}</p>
      {addons.length === 0 && <p className="muted">{t('events.extras.none')}</p>}
      <ul className="ev-types">
        {addons.map((a) => (a.stopped_at
          ? <li key={a.id} className="ev-type ev-type--plain"><span>{a.name}</span><span className="chip">{t('events.extras.stopped')}</span><span className="muted">{t('events.extras.taken', { n: a.taken || 0 })}</span></li>
          : <li key={a.id} className="ev-type">
            <p className="ev-type--plain">
              <span className="chip">{Number(a.price_cents) > 0 ? fmtMoney(a.price_cents) : t('events.one.typeFree')}</span>
              <span className="muted">{t('events.extras.taken', { n: a.taken || 0 })}</span>
            </p>
            <ExtraForm g={g} a={a} paid={paid} me={me} onDone={onDone} />
          </li>))}
      </ul>
      {adding
        ? <div className="ev-add-row"><ExtraForm g={g} paid={paid} me={me} onDone={onDone} onClose={() => setAdding(false)} /></div>
        : <div className="ops-actions"><button type="button" className="btn ops-tap" onClick={() => setAdding(true)} data-testid="extras-add">{t('events.extras.add')}</button></div>}
    </section>
  );
}

// ── Codes (paid tickets only) ──
export function Codes({ g, promos = [], onDone }) {
  const [f, setF] = useState({ code: '', kind: 'percent', value: '', max: '' });
  const w = useWrite(onDone);
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  const save = async (e) => {
    e.preventDefault();
    const r = await w.run(() => action('ticket.promo.save', {
      gathering_id: g.id, code: f.code.trim(),
      ...(f.kind === 'percent' ? { percent_off: Number(f.value) } : f.kind === 'amount' ? { amount_off_cents: dollarsToCents(f.value) } : { members: true }),
      max_uses: f.max === '' ? null : Number(f.max),
    }));
    if (r) setF({ code: '', kind: 'percent', value: '', max: '' });
  };
  const what = (p) => (p.members ? t('events.codes.memberCode') : p.percent_off ? t('events.codes.percentOff', { n: p.percent_off }) : t('events.codes.amountOff', { amount: fmtMoney(p.amount_off_cents) }));
  return (
    <section className="ev-card" aria-labelledby="ev-codes-h">
      <h2 id="ev-codes-h">{t('events.codes.title')}</h2>
      <p className="muted ev-hint">{t('events.codes.hint')}</p>
      {promos.length === 0 && <p className="muted">{t('events.codes.none')}</p>}
      <ul className="ev-types">
        {promos.map((p) => (
          <li key={p.id} className="ev-type ev-type--plain">
            <strong className="ev-code-word">{p.code}</strong>
            <span className="chip">{what(p)}</span>
            <span className="muted">{p.max_uses ? t('events.codes.usesOf', { n: p.uses || 0, max: p.max_uses }) : t('events.codes.uses', { n: p.uses || 0 })}</span>
            {p.stopped_at ? <span className="chip">{t('events.codes.stopped')}</span>
              : <button type="button" className="btn btn-quiet ops-tap" disabled={w.busy} onClick={() => w.run(() => action('ticket.promo.stop', { id: p.id }))}>{t('events.codes.stop')}</button>}
          </li>
        ))}
      </ul>
      <form className="ev-add-row" onSubmit={save}>
        <div className="ev-two">
          <div className="field"><label htmlFor="pc-code">{t('events.codes.code')}</label><input id="pc-code" className="input" value={f.code} maxLength={30} autoCapitalize="characters" spellCheck={false} onChange={set('code')} required /></div>
          <div className="field">
            <label htmlFor="pc-kind">{t('events.codes.kind')}</label>
            <select id="pc-kind" className="input" value={f.kind} onChange={set('kind')}>
              <option value="percent">{t('events.codes.percent')}</option>
              <option value="amount">{t('events.codes.amount')}</option>
              <option value="members">{t('events.codes.members')}</option>
            </select>
          </div>
        </div>
        <div className="ev-two">
          {f.kind !== 'members' && <div className="field"><label htmlFor="pc-val">{t('events.codes.value')}</label><input id="pc-val" className="input" inputMode="decimal" value={f.value} onChange={set('value')} required /></div>}
          <div className="field"><label htmlFor="pc-max">{t('events.codes.maxUses')}</label><input id="pc-max" className="input" type="number" min="1" inputMode="numeric" value={f.max} onChange={set('max')} /></div>
        </div>
        {w.error && <p className="error" role="alert">{w.error}</p>}
        <div className="ops-actions"><button type="submit" className="btn ops-tap" disabled={w.busy}>{t('events.codes.add')}</button></div>
      </form>
    </section>
  );
}

// ── The waiting list ──
export function Waiting({ g, tz, onDone }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['gatherings', g.id, 'waitlist'], queryFn: () => apiGet(`/gatherings/${g.id}/waitlist`), retry: false });
  const w = useWrite(async () => { await qc.invalidateQueries({ queryKey: ['gatherings', g.id, 'waitlist'] }); await onDone?.(); });
  const rows = q.data?.rows || [];
  const live = rows.filter((r) => r.status === 'waiting' || r.status === 'offered');
  const statusOf = (r) => (r.status === 'offered' ? t('events.wait.status.offered', { when: stampText(r.offered_until, tz) }) : t(`events.wait.status.${r.status}`));
  return (
    <section className="ev-card" aria-labelledby="ev-wait-h" data-testid="gala-waiting">
      <h2 id="ev-wait-h">{t('events.wait.title')}</h2>
      <p className="muted">{live.length ? t('events.wait.count', { n: live.length }) : t('events.wait.none')}</p>
      <ul className="ev-guests">
        {rows.map((r) => (
          <li key={r.id} className="ev-guest">
            <div className="ev-guest__line">
              <span className="ev-guest__name">{r.name || '—'}</span>
              <span className="muted">{t('events.wait.places', { n: r.units, kind: r.type_name })}</span>
              <span className="chip">{statusOf(r)}</span>
              {r.status === 'waiting' && <button type="button" className="btn btn-quiet ops-tap" disabled={w.busy} onClick={() => w.run(() => action('gathering.waitlist.remove', { id: r.id }))}>{t('events.wait.remove')}</button>}
            </div>
          </li>
        ))}
      </ul>
      {w.error && <p className="error" role="alert">{w.error}</p>}
      {live.some((r) => r.status === 'waiting') && (
        <div className="ops-actions"><button type="button" className="btn ops-tap" disabled={w.busy} onClick={() => w.run(() => action('gathering.waitlist.offer', { gathering_id: g.id }))}>{t('events.wait.offerNow')}</button></div>
      )}
    </section>
  );
}

// ── A house party's host ──
export function Host({ g, host, onDone }) {
  const [picking, setPicking] = useState(!host);
  const [link, setLink] = useState(null);
  const w = useWrite(onDone);
  const pick = async (p) => { if (p?.id && await w.run(() => action('gathering.host.set', { gathering_id: g.id, person_id: p.id }))) { setPicking(false); setLink(null); } };
  const send = async () => { const r = await w.run(() => action('gathering.host.send', { gathering_id: g.id })); if (r) setLink(r); };
  return (
    <section className="ev-card" aria-labelledby="ev-host-h" data-testid="gala-host">
      <h2 id="ev-host-h">{t('events.host.title')}</h2>
      <p className="muted ev-hint">{t('events.host.hint')}</p>
      {host && <p className="ev-guest__name">{host.name}</p>}
      {!host && !picking && <p className="muted">{t('events.host.none')}</p>}
      {picking
        ? <div className="field"><label htmlFor="ev-host-p">{t('events.host.pick')}</label><PersonPicker id="ev-host-p" onPick={pick} allowCreate={false} /></div>
        : (
          <div className="ops-actions">
            {host && <button type="button" className="btn ops-tap ops-solid" disabled={w.busy} onClick={send}>{host.has_link ? t('events.host.sendAgain') : t('events.host.send')}</button>}
            <button type="button" className="btn btn-quiet ops-tap" onClick={() => setPicking(true)}>{t('events.host.change')}</button>
            {host && <button type="button" className="btn btn-quiet ops-tap" disabled={w.busy} onClick={() => w.run(() => action('gathering.host.set', { gathering_id: g.id, person_id: null }))}>{t('events.host.remove')}</button>}
          </div>
        )}
      {host?.has_link && !link && <p className="muted ev-hint">{t('events.host.sendHint')}</p>}
      {link && (
        <div role="status">
          <p className="ops-done">{link.emailed ? t('events.host.sent') : t('events.host.noEmail')}</p>
          <p className="ev-inline"><input className="input" readOnly value={link.url} onFocus={(e) => e.target.select()} aria-label={t('events.host.title')} /></p>
        </div>
      )}
      {w.error && <p className="error" role="alert">{w.error}</p>}
    </section>
  );
}

// ── After the event ──
export function FollowUp({ g, tz, onDone }) {
  const [f, setF] = useState(() => ({ thanks: t('events.follow.thanksDefault'), missed: t('events.follow.missedDefault') }));
  const [said, setSaid] = useState(null);
  const w = useWrite(onDone);
  if (g.followed_up_at) return <section className="ev-card"><h2>{t('events.follow.title')}</h2><p className="muted">{t('events.follow.done', { day: stampText(g.followed_up_at, tz) })}</p></section>;
  const send = async (e) => {
    e.preventDefault();
    const r = await w.run(() => action('gathering.followup', { gathering_id: g.id, thanks: f.thanks.trim() || null, missed: f.missed.trim() || null }));
    if (r) setSaid([t('events.follow.sent', { thanked: r.thanked, missed: r.missed }), r.held > 0 ? t('events.follow.held', { n: r.held }) : null].filter(Boolean).join(' '));
  };
  return (
    <form className="ev-card" onSubmit={send} aria-labelledby="ev-follow-h" data-testid="gala-followup">
      <h2 id="ev-follow-h">{t('events.follow.title')}</h2>
      <p className="muted ev-hint">{t('events.follow.hint')}</p>
      {!over(g) ? <p className="muted">{t('events.follow.notOver')}</p> : (
        <>
          <div className="field"><label htmlFor="fu-t">{t('events.follow.thanks')}</label><textarea id="fu-t" className="input" rows={3} maxLength={2000} value={f.thanks} onChange={(e) => setF((v) => ({ ...v, thanks: e.target.value }))} /></div>
          <div className="field"><label htmlFor="fu-m">{t('events.follow.missed')}</label><textarea id="fu-m" className="input" rows={3} maxLength={2000} value={f.missed} onChange={(e) => setF((v) => ({ ...v, missed: e.target.value }))} /></div>
          {said && <p className="ops-done" role="status">{said}</p>}
          {w.error && <p className="error" role="alert">{w.error}</p>}
          <div className="ops-actions"><button type="submit" className="btn ops-tap ops-solid" disabled={w.busy}>{t('events.follow.send')}</button></div>
        </>
      )}
    </form>
  );
}

// ── Seating ──
const useSeating = (g) => useQuery({ queryKey: ['gatherings', g.id, 'seating'], queryFn: () => apiGet(`/gatherings/${g.id}/seating`), retry: false });

// Places grouped into parties (one booking each), seated or not.
const partiesOf = (places) => {
  const by = new Map();
  for (const p of places || []) {
    if (!['issued', 'checked_in', 'held', 'pending'].includes(p.status)) continue;
    const k = `${p.order_id}:${p.table_id || ''}`;
    const x = by.get(k) || { key: k, order_id: p.order_id, table_id: p.table_id, places: [] };
    x.places.push(p);
    by.set(k, x);
  }
  return [...by.values()];
};

function Party({ g, party, tables, w }) {
  const lead = party.places[0];
  const move = (tableId) => w.run(() => action('ticket.seat', { gathering_id: g.id, table_id: tableId || null, ticket_ids: party.places.map((p) => p.id) }));
  return (
    <li className="ev-party" draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', JSON.stringify(party.places.map((p) => p.id))); e.dataTransfer.effectAllowed = 'move'; }}>
      <div className="ev-guest__line">
        <span className="ev-guest__name">{lead.buyer || lead.name}</span>
        <span className="muted">{t('events.seat.party', { n: party.places.length })}</span>
      </div>
      <p className="ev-party__names muted">{party.places.map((p) => p.name).join(', ')}</p>
      <div className="ev-inline">
        <label className="ev-sr" htmlFor={`mv-${party.key}`}>{t('events.seat.moveTo')}</label>
        <select id={`mv-${party.key}`} className="input" value={party.table_id || ''} disabled={w.busy} onChange={(e) => move(e.target.value)}>
          <option value="">{party.table_id ? t('events.seat.unseat') : t('events.seat.pickTable')}</option>
          {tables.map((tb) => <option key={tb.id} value={tb.id} disabled={tb.id !== party.table_id && tb.seats - tb.taken < party.places.length}>{tb.name} · {t('events.seat.taken', { taken: tb.taken, seats: tb.seats })}</option>)}
        </select>
      </div>
    </li>
  );
}

function TableBox({ g, tb, parties, tables, w }) {
  const [name, setName] = useState(tb.name);
  const [seats, setSeats] = useState(String(tb.seats));
  const [over, setOver] = useState(false);
  const drop = (e) => {
    e.preventDefault(); setOver(false);
    let ids = [];
    try { ids = JSON.parse(e.dataTransfer.getData('text/plain')); } catch { return; }
    if (Array.isArray(ids) && ids.length) w.run(() => action('ticket.seat', { gathering_id: g.id, table_id: tb.id, ticket_ids: ids }));
  };
  return (
    <li className={`ev-table${over ? ' is-over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop} data-testid="seat-table">
      <div className="ev-guest__line">
        <strong>{tb.name}</strong>
        <span className={`chip${tb.taken >= tb.seats ? ' ev-chip--off' : ''}`}>{t('events.seat.taken', { taken: tb.taken, seats: tb.seats })}</span>
      </div>
      <ul className="ev-guests">{parties.map((p) => <Party key={p.key} g={g} party={p} tables={tables} w={w} />)}</ul>
      <details className="ev-table__edit">
        <summary className="btn btn-quiet ops-tap">{t('events.seat.rename')}</summary>
        <form className="ev-inline" onSubmit={(e) => { e.preventDefault(); w.run(() => action('gathering.table.save', { gathering_id: g.id, id: tb.id, name: name.trim(), seats: Number(seats) || tb.seats })); }}>
          <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} aria-label={t('events.seat.newName')} />
          <input className="input ev-num" type="number" min="1" max="40" inputMode="numeric" value={seats} onChange={(e) => setSeats(e.target.value)} aria-label={t('events.seat.seats')} />
          <button type="submit" className="btn ops-tap" disabled={w.busy}>{t('events.seat.save')}</button>
          <button type="button" className="btn btn-quiet ops-tap" disabled={w.busy} onClick={() => w.run(() => action('gathering.table.remove', { id: tb.id }))}>{t('events.seat.removeTable')}</button>
        </form>
      </details>
    </li>
  );
}

// The server's "left" counts places (people), not parties: one party of 2
// that fits nowhere is left: 2. So the line stands while the places still
// unseated add up to it.
export const seatSaidNow = (said, loose) => (said && said.left === loose.reduce((s, p) => s + p.places.length, 0) ? said : null);

export function Seating({ g }) {
  const qc = useQueryClient();
  const q = useSeating(g);
  const [add, setAdd] = useState({ count: '10', seats: '8' });
  const [said, setSaid] = useState(null);
  const w = useWrite(() => qc.invalidateQueries({ queryKey: ['gatherings', g.id] }));
  const tables = q.data?.tables || [];
  const parties = partiesOf(q.data?.places);
  const loose = parties.filter((p) => !p.table_id);
  // What Seat everyone came to, with how many places it left — shown only
  // while that count still stands (seatSaidNow), so a later hand-seating never
  // leaves it stale (or hides "Everyone has a seat.").
  const auto = async () => { const r = await w.run(() => action('gathering.seating.auto', { gathering_id: g.id })); if (r) setSaid({ left: r.left || 0, text: r.left ? t('events.seat.autoDone', { seated: r.seated, n: r.left }) : t('events.seat.autoDoneAll', { seated: r.seated }) }); };
  const saidNow = seatSaidNow(said, loose);
  return (
    <div className="ev-seating" data-testid="seating">
      <p className="ops-actions ev-print-links">
        <span>{t('events.seat.print')}:</span>
        <Link to={`/gatherings/${g.id}/print/tables`}>{t('events.seat.printTables')}</Link>
        <Link to={`/gatherings/${g.id}/print/cards`}>{t('events.seat.printCards')}</Link>
        <Link to={`/gatherings/${g.id}/print/badges`}>{t('events.seat.printBadges')}</Link>
      </p>
      <section className="ev-card" aria-labelledby="ev-loose-h">
        <h2 id="ev-loose-h">{t('events.seat.unseated')}</h2>
        <p className="muted ev-hint">{t('events.seat.dragHint')}</p>
        {loose.length === 0 ? (saidNow?.left === 0 ? null : <p className="muted">{t('events.seat.allSeated')}</p>)
          : <ul className="ev-guests">{loose.map((p) => <Party key={p.key} g={g} party={p} tables={tables} w={w} />)}</ul>}
        {loose.length > 0 && tables.length > 0 && <div className="ops-actions"><button type="button" className="btn ops-tap ops-solid" disabled={w.busy} onClick={auto} data-testid="seat-auto">{t('events.seat.auto')}</button></div>}
        {saidNow && <p className="ops-done" role="status">{saidNow.text}</p>}
        {w.error && <p className="error" role="alert">{w.error}</p>}
      </section>
      <section className="ev-card" aria-labelledby="ev-tables-h">
        <h2 id="ev-tables-h">{t('events.seat.tables')}</h2>
        {tables.length === 0 && <p className="muted">{t('events.seat.noTables')}</p>}
        <ul className="ev-tables">
          {tables.map((tb) => <TableBox key={`${tb.id}:${tb.name}:${tb.seats}`} g={g} tb={tb} tables={tables} parties={parties.filter((p) => p.table_id === tb.id)} w={w} />)}
        </ul>
        <form className="ev-inline ev-add-row" onSubmit={(e) => { e.preventDefault(); w.run(() => action('gathering.tables.add', { gathering_id: g.id, count: Number(add.count) || 1, seats: Number(add.seats) || 8 })); }}>
          <strong>{t('events.seat.addMany')}</strong>
          <label htmlFor="tb-n">{t('events.seat.count')}</label>
          <input id="tb-n" className="input ev-num" type="number" min="1" max="100" inputMode="numeric" value={add.count} onChange={(e) => setAdd((v) => ({ ...v, count: e.target.value }))} />
          <label htmlFor="tb-s">{t('events.seat.seats')}</label>
          <input id="tb-s" className="input ev-num" type="number" min="1" max="40" inputMode="numeric" value={add.seats} onChange={(e) => setAdd((v) => ({ ...v, seats: e.target.value }))} />
          <button type="submit" className="btn ops-tap" disabled={w.busy} data-testid="tables-add">{t('events.seat.add')}</button>
        </form>
      </section>
    </div>
  );
}

// ── Printouts: the table list, place cards, name badges ──
export function PrintSheet({ g, kind, tz }) {
  const q = useSeating(g);
  const tables = q.data?.tables || [];
  const live = (q.data?.places || []).filter((p) => ['issued', 'checked_in'].includes(p.status));
  const nameOf = (id) => tables.find((tb) => tb.id === id)?.name || null;
  const sorted = [...live].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return (
    <div className="ev-print" data-testid={`print-${kind}`}>
      <p className="ops-actions ev-noprint">
        <Link to={`/gatherings/${g.id}/seating`}>{t('events.seat.back')}</Link>
        <button type="button" className="btn ops-tap ops-solid" onClick={() => window.print()}>{t('events.seat.printNow')}</button>
      </p>
      <h1 className="ev-print__title">{g.title}</h1>
      <p className="ev-print__when">{whenText(g.starts_at, tz)}</p>
      {kind === 'tables' && (
        <div className="ev-print__tables">
          {tables.map((tb) => (
            <section key={tb.id} className="ev-print__table">
              <h2>{tb.name}</h2>
              <ol>{live.filter((p) => p.table_id === tb.id).map((p) => <li key={p.id}>{p.name}</li>)}</ol>
            </section>
          ))}
          {live.some((p) => !p.table_id) && (
            <section className="ev-print__table">
              <h2>{t('events.seat.noTable')}</h2>
              <ol>{live.filter((p) => !p.table_id).map((p) => <li key={p.id}>{p.name}</li>)}</ol>
            </section>
          )}
        </div>
      )}
      {kind === 'cards' && (
        <div className="ev-print__cards">
          {sorted.filter((p) => !p.guest).map((p) => (
            <div key={p.id} className="ev-print__card"><p className="ev-print__name">{p.name}</p>{nameOf(p.table_id) && <p className="ev-print__sub">{nameOf(p.table_id)}</p>}</div>
          ))}
        </div>
      )}
      {kind === 'badges' && (
        <div className="ev-print__badges">
          {sorted.filter((p) => !p.guest).map((p) => (
            <div key={p.id} className="ev-print__badge"><p className="ev-print__name">{p.name}</p><p className="ev-print__sub">{g.title}</p>{nameOf(p.table_id) && <p className="ev-print__sub">{nameOf(p.table_id)}</p>}</div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── The dashboard ──
export function Dashboard({ g, me, tz }) {
  const q = useQuery({ queryKey: ['gatherings', g.id, 'dashboard'], queryFn: () => apiGet(`/gatherings/${g.id}/dashboard`), retry: false, refetchInterval: 30000 });
  const d = q.data;
  if (!d) return <p className="ops-meta" role="status">{t('events.list.loading')}</p>;
  const most = Math.max(1, ...d.checkins.map((b) => b.n));
  const fig = (label, n) => <div><dt>{label}</dt><dd>{n}</dd></div>;
  return (
    <div className="ev-dash" data-testid="dashboard">
      <dl className="ev-money-totals">
        {fig(t('events.dash.places'), d.places)}
        {d.left != null && fig(t('events.dash.left'), d.left)}
        {fig(t('events.dash.came'), d.came)}
        {fig(t('events.dash.missed'), d.missed)}
        {d.held > 0 && fig(t('events.dash.held'), d.held)}
        {d.waiting > 0 && fig(t('events.dash.waiting'), d.waiting)}
      </dl>
      <section className="ev-card" aria-labelledby="ev-dash-k">
        <h2 id="ev-dash-k">{t('events.dash.byKind')}</h2>
        <ul className="ev-money-list">
          {d.kinds.filter((k) => k.places || !k.walk_in).map((k) => (
            <li key={k.id} className="ev-money-row">
              <p className="ev-money-main">
                <strong>{k.name}</strong>
                <span>{t('events.dash.places')}: {k.places}{k.quantity != null ? ` / ${k.quantity * Math.max(1, k.seats_per || 1)}` : ''}</span>
                <span className="muted">{t('events.dash.orders')}: {k.orders}</span>
                <span className="muted">{t('events.dash.came')}: {k.came}</span>
                {k.cents != null && seesMoney(me) && <span>{fmtMoney(k.cents)}</span>}
              </p>
            </li>
          ))}
        </ul>
      </section>
      <section className="ev-card" aria-labelledby="ev-dash-c">
        <h2 id="ev-dash-c">{t('events.dash.checkins')}</h2>
        {d.checkins.length === 0 ? <p className="muted">{t('events.dash.noCheckins')}</p> : (
          <ul className="ev-bars">
            {d.checkins.map((b) => (
              <li key={b.at}>
                <span className="ev-bars__at">{stampText(b.at, tz)}</span>
                <span className="ev-bars__bar" style={{ width: `${Math.round((b.n / most) * 100)}%` }} aria-hidden="true" />
                <span className="ev-bars__n">{b.n}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {d.money && (
        <section className="ev-card" aria-labelledby="ev-dash-m">
          <h2 id="ev-dash-m">{t('events.dash.money')}</h2>
          <dl className="ev-money-totals">
            {fig(t('events.dash.taken'), fmtMoney(d.money.taken_cents))}
            {fig(t('events.dash.fmv'), fmtMoney(d.money.fmv_cents))}
            {fig(t('events.dash.contribution'), fmtMoney(d.money.contribution_cents))}
            {d.money.refunded_cents > 0 && fig(t('events.dash.refunded'), fmtMoney(d.money.refunded_cents))}
          </dl>
        </section>
      )}
    </div>
  );
}

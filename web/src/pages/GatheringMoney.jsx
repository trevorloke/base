// One event's ticket money (/gatherings/:id/money; EVENTS spec Part C), for
// those who see money (the server answers 403 to anyone else):
//
//   the totals    taken, the contribution part, the fair-value part, refunded
//   the orders    each paid order, its contribution part and how it was paid;
//                 "Refund the whole order" (D2: all of it, its tickets
//                 cancelled), the treasurer's or a manager's
//   record        a cheque or e-transfer for tickets (cash only when there's
//                 no contribution part), on the day it was paid
//   the file      contributions.csv for the financial agent
//
// Words: shared/i18n/en/events.js (events.money.*).
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { action, apiGet, fmtMoney, todayISO } from '../api.js';
import { at } from '../base.js';
import { PersonPicker } from '../components/PersonPicker.jsx';
import { NoSignal, noSignal } from '../components/NoSignal.jsx';
import { t } from '../events-words.js';

// Why a booking's places weren't emailed (the server's not_sent), in words.
const notSentWord = (why) => { const k = `events.guests.notSent.${String(why).replace(/_/g, '-')}`; return t(t.has(k) ? k : 'events.guests.notSent.no-email'); };

const dash = (v) => String(v || '').replace(/_/g, '-');
const word = (prefix, v) => (t.has(`${prefix}.${dash(v)}`) ? t(`${prefix}.${dash(v)}`) : String(v || ''));
const REFUNDERS = ['manager', 'treasurer'];

function Order({ o, me, onDone }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  const [sendAsk, setSendAsk] = useState(false);
  const [sent, setSent] = useState(false);
  const send = async () => {
    setBusy(true); setError(null);
    try { await action('ticket.order.send', { order_id: o.id }); setSent(true); setSendAsk(false); } catch (e) { setError(e?.body?.not_sent ? notSentWord(e.body.not_sent) : e.message); } finally { setBusy(false); }
  };
  const refund = async () => {
    setBusy(true); setError(null);
    try { await action('ticket.order.refund', { order_id: o.id }); setDone(true); setAsk(false); await onDone(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <li className="ev-money-row" data-testid="event-money-order">
      <p className="ev-money-main">
        <strong>{t('events.money.row', { buyer: o.buyer || '—', tickets: o.tickets, total: fmtMoney(o.total_cents) })}</strong>
        <span className="chip">{word('events.money.status', o.status)}</span>
      </p>
      <p className="muted ev-hint">
        {t('events.money.rowParts', { contribution: fmtMoney(o.gift_cents ?? o.contribution_cents), fmv: fmtMoney(o.fmv_cents), method: word('events.money.method', o.method) })}
        {o.paid_on ? ` · ${String(o.paid_on).slice(0, 10)}` : ''}{o.receipt ? ` · ${o.receipt}` : ''}
      </p>
      {o.flag && <p className="error ev-hint">{word('events.money.flag', o.flag)}</p>}
      {done && <p className="ops-done" role="status">{t('events.money.refundAsked')}</p>}
      {o.can_refund && !done && REFUNDERS.includes(me?.role) && (ask ? (
        <div className="ops-confirm" role="group" aria-label={t('events.money.refundAsk')}>
          <span>{t('events.money.refundAsk')}</span>
          <button type="button" className="btn ops-tap ops-danger" disabled={busy} onClick={refund}>{t('events.money.refundYes')}</button>
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAsk(false)}>{t('events.money.no')}</button>
        </div>
      ) : <button type="button" className="btn btn-quiet ops-tap" onClick={() => setAsk(true)}>{t(o.refund_failed ? 'events.money.refundAgain' : 'events.money.refund')}</button>)}
      {o.has_email && ['paid', 'partly_refunded'].includes(o.status) && !sent && (sendAsk ? (
        <div className="ops-confirm" role="group" aria-label={t('events.guests.sendAsk')}>
          <span>{t('events.guests.sendAsk')}</span>
          <button type="button" className="btn ops-tap ops-solid" disabled={busy} onClick={send}>{t('events.guests.send')}</button>
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setSendAsk(false)}>{t('events.money.no')}</button>
        </div>
      ) : <button type="button" className="btn btn-quiet ops-tap" onClick={() => setSendAsk(true)}>{t('events.guests.send')}</button>)}
      {sent && <p className="ops-done" role="status">{t('events.guests.sent')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </li>
  );
}

function Record({ g, types, onDone, onClose }) {
  const priced = types.filter((y) => !y.walk_in && !y.stopped_at && Number(y.price_cents) > 0);
  const [who, setWho] = useState(null);
  const [method, setMethod] = useState('cheque');
  const [day, setDay] = useState(todayISO());
  const [sendIt, setSendIt] = useState(false);
  const [qty, setQty] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [said, setSaid] = useState(null);
  const [warn, setWarn] = useState(null);
  // The tick is offered only for someone with an email to send to.
  const canSend = Boolean(who?.email);
  // One key per payment typed: a second tap of "Record it" is the same one.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const lines = priced.map((y) => ({ type_id: y.id, units: Number(qty[y.id]) || 0 })).filter((l) => l.units > 0);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null); setSaid(null); setWarn(null);
    try {
      const r = await action('ticket.order.record', { gathering_id: g.id, person_id: who?.id, lines, method, paid_on: day, client_key: key, ...(canSend && sendIt ? { send_places: true } : {}) });
      setSaid(t('events.money.saved', { total: fmtMoney(r.total_cents), contribution: fmtMoney(r.contribution_cents) }));
      if (r.not_sent) setWarn(notSentWord(r.not_sent));
      setQty({}); setWho(null); setKey(crypto.randomUUID());
      await onDone();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <form className="ev-card" onSubmit={save} aria-labelledby="ev-rec-h" data-testid="event-money-record">
      <h2 id="ev-rec-h">{t('events.money.record')}</h2>
      <p className="muted ev-hint">{t('events.money.recordHint')}</p>
      <div className="field">
        <label htmlFor="ev-rec-who">{t('events.money.who')}</label>
        {who ? <p className="ev-inline"><strong>{who.name}</strong> <button type="button" className="btn btn-quiet ops-tap" onClick={() => setWho(null)}>{t('events.money.cancel')}</button></p>
          : <PersonPicker id="ev-rec-who" onPick={(p) => setWho(p)} />}
      </div>
      {priced.map((y) => (
        <div className="field" key={y.id}>
          <label htmlFor={`ev-rec-q-${y.id}`}>{t('events.money.qty', { name: y.name, price: fmtMoney(y.price_cents) })}</label>
          <input id={`ev-rec-q-${y.id}`} className="input" type="number" min="0" max="100" inputMode="numeric" value={qty[y.id] ?? ''} onChange={(e) => setQty((v) => ({ ...v, [y.id]: e.target.value }))} />
        </div>
      ))}
      <div className="ev-two">
        <div className="field">
          <label htmlFor="ev-rec-how">{t('events.money.how')}</label>
          <select id="ev-rec-how" className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
            {['cheque', 'etransfer', 'cash'].map((m) => <option key={m} value={m}>{word('events.money.method', m)}</option>)}
          </select>
        </div>
        <div className="field"><label htmlFor="ev-rec-day">{t('events.money.day')}</label><input id="ev-rec-day" className="input" type="date" max={todayISO()} value={day} onChange={(e) => setDay(e.target.value)} /></div>
      </div>
      {who && (canSend ? (
        <div className="field">
          <label className="ot-check"><input type="checkbox" checked={sendIt} onChange={(e) => setSendIt(e.target.checked)} aria-describedby="ev-rec-s-h" /><span>{t('events.guests.sendPlaces')}</span></label>
          <p id="ev-rec-s-h" className="muted ev-hint">{t('events.guests.sendPlacesHint')}</p>
        </div>
      ) : <p className="muted ev-hint">{t('events.guests.sendNeedsEmail')}</p>)}
      {error && <p className="error" role="alert">{error}</p>}
      {said && <p className="ops-done" role="status">{said}</p>}
      {warn && <p className="error" role="alert" data-testid="ev-not-sent">{warn}</p>}
      <div className="ops-actions">
        <button type="submit" className="btn ops-tap ops-solid" disabled={busy || !who || !lines.length || !day}>{t('events.money.save')}</button>
        <button type="button" className="btn btn-quiet ops-tap" onClick={onClose}>{t('events.money.cancel')}</button>
      </div>
    </form>
  );
}

export default function GatheringMoney({ g, types = [], me, paid, onDone }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['gatherings', g.id, 'money'], queryFn: () => apiGet(`/gatherings/${g.id}/money`), retry: false });
  const [recording, setRecording] = useState(false);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['gatherings', g.id, 'money'] }), onDone?.()]);
  if (noSignal(q)) return <NoSignal />;
  if (q.isPending) return <p className="ops-meta" role="status">{t('events.list.loading')}</p>;
  if (q.isError) return <p className="error" role="alert">{q.error?.message}</p>;
  const { totals, orders } = q.data;
  const canRecord = paid && REFUNDERS.includes(me?.role) && types.some((y) => !y.walk_in && !y.stopped_at && Number(y.price_cents) > 0);
  return (
    <>
      <section className="ev-card" aria-labelledby="ev-money-h" data-testid="event-money">
        <h2 id="ev-money-h">{t('events.money.title')}</h2>
        <dl className="ev-money-totals">
          <div><dt>{t('events.money.gross')}</dt><dd>{fmtMoney(totals.gross_cents)}</dd></div>
          <div><dt>{t('events.money.contribution')}</dt><dd>{fmtMoney(totals.contribution_cents)}</dd></div>
          <div><dt>{t('events.money.fmv')}</dt><dd>{fmtMoney(totals.fmv_cents)}</dd></div>
          <div><dt>{t('events.money.refunded')}</dt><dd>{fmtMoney(totals.refunded_cents)}</dd></div>
        </dl>
        {totals.over_limit > 0 && <p className="muted ev-hint">{t('events.money.overLimit', { n: totals.over_limit })}</p>}
        <p className="ev-inline"><a href={at(`/api/gatherings/${g.id}/contributions.csv`)} download data-testid="event-money-csv">{t('events.money.download')}</a></p>
        <p className="muted ev-hint">{t('events.money.downloadHint')}</p>
        {orders.length ? <ul className="ev-money-list">{orders.map((o) => <Order key={o.id} o={o} me={me} onDone={refresh} />)}</ul>
          : <p className="ops-meta">{t('events.money.none')}</p>}
      </section>
      {canRecord && (recording ? <Record g={g} types={types} onDone={refresh} onClose={() => setRecording(false)} />
        : <div className="ops-actions"><button type="button" className="btn ops-tap" onClick={() => setRecording(true)} data-testid="event-money-record-open">{t('events.money.record')}</button></div>)}
    </>
  );
}

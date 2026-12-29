// Donations (the /money screen) — what came in, and what needs the desk.
//   Top: one big "Raised this year" number — this calendar year, added up
//   by the server (the brief), so it means one thing however many gifts
//   are loaded; under it the financial agent's filing dates, counted down
//   (components/FilingDates.jsx). Then "Needs you": gifts over
//   the contribution limit ("Over limit":
//   "$150 over the $1,250 limit", the legal wording under "Why?", Donor ·
//   Void right there; a gift that may be the same donor as another record
//   (a second email online, a cheque after a gift online): "Maybe $570.30
//   over the $1,429.70 limit", the other record under "Why?", and Not the
//   same person — one choice for each record it names ("Not Aman Gill
//   (same phone)"), which keeps that one apart and checks the limit
//   again) — and receipts with no home address ("Needs address":
//   Street address · Save address right there; the receipt's email waits).
//   One yellow "Log a gift" (?new=1; ?person=<id> preselects the donor):
//   donor, amount, date — paid by, cadence and note under "More details"
//   (and the donor's street address when none is on file).
//   Type-ahead donor picker (never type IDs). Saving says "✓ $150 from Owen
//   Patel · receipt emails in a minute" (Undo voids it, and the email never
//   goes); a cap crossing (or a maybe) also raises an "Over limit" banner.
//   Voiding a gift whose receipt was already emailed asks "Receipt already
//   emailed — send a void notice? Yes · No".
//   The ledger: rows of donor, amount, date (+ monthly / over limit chips). Tap
//   a row for how it was paid, note, the donor's profile and Void ("Void this
//   gift? Yes · No", then a 7s Undo).
//   Under "More": receipts — and, for a manager or the treasurer, Import a
//   file (gifts made in another tool: pages/ImportGifts.jsx) and the two
//   filing dates. A gift that came from a file wears "Imported"; those with
//   no sure donor wait under Needs you ("12 imported gifts need a donor").
//   Honest states: the big number, Needs you and the gift list each say
//   "Loading…" while their read is out and "Unavailable — Try again" when
//   it failed — never a dash, a blank or a block that isn't there.
//   Online giving (ext/payments, components/PaymentsBits.jsx): a gift paid
//   on the website wears "online" in the ledger (and "disputed" or "partly
//   refunded" when it is); Needs you lists the online payments the desk
//   must see (refunded over the limit, a refund that didn't go through, a
//   dispute, a refund made in Stripe); then Monthly donors, and Online
//   giving — live, test mode or not set up — with the latest payments.
//   Dollars on screen, integer cents on the wire; cursor-paginated load more.
import { useEffect, useRef, useState } from 'react';
import { Link, useOutletContext, useSearchParams } from 'react-router-dom';
import {
  useInfiniteQuery, useQuery, useQueryClient,
} from '@tanstack/react-query';
import { apiGet, action, fmtMoney, fmtDate, todayISO, dollarsToCents } from '../api.js';
import { SLATES as FALLBACK_SLATES, slateLabel } from '@base-win/shared/canvass';
import ReceiptsGiftLine from '../components/ReceiptsGiftLine.jsx';
import { PersonPicker } from '../components/PersonPicker.jsx';
import { AddressRow, VoidNoticeAsk, receiptOf, receiptNote } from '../components/ReceiptsNeeds.jsx';
import { NoSignal, noSignal, useOnline, NeedsSignalLine } from '../components/NoSignal.jsx';
import { usePayments, PaymentNeedRow, OnlineChips, MonthlyDonors, OnlinePayments } from '../components/PaymentsBits.jsx';
// The over-limit line, and Not the same person's choices and words.
import { fmtBig, overOf, overLine, apartChoices, apartSaid, compareHref, bannerAfter } from '../components/MoneyWords.js';
// Gifts brought in from another tool's file (ext/giftimport), and the filing dates.
import { PileRow, ImportedChip, ImportedLine, isImported, Unavailable } from '../components/GiftImportBits.jsx';
import { FilingCountdown, FilingDatesForm } from '../components/FilingDates.jsx';
// Pledges candidates heard on call time (ext/candidates): not gifts until the gift is logged.
import { PledgesRow } from '../components/CallTimePledges.jsx';
import { t as wt } from '../money-words.js';
import './shifts.css';
import './money.css';

// gift.log / gift.void / gift.restore and GET /records/* are desk-only
// (server: MONEY_ROLES; volunteers get 403 on both reads and writes).
const MONEY_ROLES = ['manager', 'treasurer', 'staff'];
// The financial agent's people: they bring a gift file in and set the filing dates.
const AGENT_ROLES = ['manager', 'treasurer'];
// How a read stands, for a number or a block that must never be a blank:
// 'ready' (it has an answer), 'loading', 'nosignal', or 'down' (it failed).
const stateOf = (q) => (q.data !== undefined ? 'ready' : noSignal(q) ? 'nosignal' : q.isError ? 'down' : 'loading');
// Registry: gift.method / gift.cadence select options, in plain words.
const METHODS = ['card', 'etransfer', 'cheque', 'cash', 'pad', 'in-kind'];
const METHOD_WORD = { card: 'money.method.card', etransfer: 'money.method.etransfer', cheque: 'money.method.cheque', cash: 'money.method.cash', pad: 'money.method.pad', 'in-kind': 'money.method.inKind' };
const methodWord = (m) => (METHOD_WORD[m] ? wt(METHOD_WORD[m]) : m);
const CADENCES = [
  { code: 'one-time', key: 'money.cadence.oneTime' },
  { code: 'monthly', key: 'money.cadence.monthly' },
];
// Which slate a contribution is to (the limit is per slate): the deployment's
// (me.org.slates). A gift to the first slate wears no chip; one to another
// slate says which.
const slatesOf = (me) => (Array.isArray(me?.org?.slates) && me.org.slates.length ? me.org.slates : FALLBACK_SLATES);
const SlateChip = ({ slate, slates }) => (slates.length > 1 && slate && slate !== slates[0].code
  ? <span className="chip" title={wt('money.slateTitle')}>{slateLabel(slate, slates)}</span> : null);
// The ledger opens on the latest few; the rest is one tap ("All gifts").
const LATEST = 3;

// "Aug 2" (this year) or "Aug 2, 2025"
const shortDate = (value) => {
  const [y, m, d] = fmtDate(value).split('-').map(Number);
  if (!y || !m || !d) return fmtDate(value);
  const date = new Date(y, m - 1, d);
  const opts = { month: 'short', day: 'numeric' };
  if (y !== new Date().getFullYear()) opts.year = 'numeric';
  return date.toLocaleDateString('en-CA', opts);
};
const localDay = (ts) => {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? fmtDate(ts) : shortDate(d.toLocaleDateString('en-CA'));
};

// ── Donor picker: the person search's dropdown (A–Z, Show more), inline create ──
function DonorPicker({ value, onChange }) {
  if (value) {
    return (
      <div className="ops-picked">
        <span className="chip ops-chip-lg">{value.name}</span>
        <button type="button" className="btn btn-quiet ops-tap" onClick={() => onChange(null)}>{wt('money.change')}</button>
      </div>
    );
  }
  return <PersonPicker id="gift-donor" onPick={onChange} />;
}

// ── Log a gift: donor, amount, date — the rest under "More details" ──
function GiftForm({ presetPersonId, slates, onSaved, onClose }) {
  const online = useOnline(); // a gift is cap-checked by the server: never saved offline
  const [donor, setDonor] = useState(null);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [method, setMethod] = useState('');
  const [cadence, setCadence] = useState('one-time');
  const [slate, setSlate] = useState(slates[0].code);
  const [note, setNote] = useState('');
  const [address, setAddress] = useState('');
  const [more, setMore] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // A receipt prints the donor's home address: ask for it when none is on file.
  const noAddress = !!donor && !String(donor.address || '').trim();

  const preset = useQuery({
    queryKey: ['person', presetPersonId],
    queryFn: () => apiGet(`/persons/${presetPersonId}`),
    enabled: !!presetPersonId,
  });
  useEffect(() => {
    if (preset.data?.person) setDonor((d) => d ?? preset.data.person);
  }, [preset.data]);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    const cents = dollarsToCents(amount);
    if (!donor) { setError(wt('money.pickDonor')); return; }
    if (cents === null) { setError(wt('money.enterDollars')); return; }
    // amount_cents is z.number().int().nonnegative(); a $0 gift is never intended.
    if (cents === 0) { setError(wt('money.moreThanZero')); return; }
    setBusy(true);
    try {
      // The address first, so the gift's receipt is issued with it.
      if (noAddress && address.trim()) {
        const up = await action('person.update', { id: donor.id, address: address.trim().slice(0, 1000) });
        setDonor((d) => (d && d.id === donor.id ? { ...d, ...(up.person || {}), address: address.trim() } : d));
      }
      const res = await action('gift.log', {
        person_id: donor.id,
        amount_cents: cents,
        date,
        method: method || undefined,
        cadence,
        ...(slates.length > 1 ? { slate } : {}),
        note: note.trim() || undefined,
      });
      onSaved(res, donor);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form className="card ops-form" onSubmit={submit} aria-label={wt('money.logGift')}>
      <div className="field">
        <label htmlFor="gift-donor">{wt('money.donor')}</label>
        <DonorPicker value={donor} onChange={setDonor} />
      </div>
      <div className="form-row">
        <div className="field">
          <label htmlFor="gift-amount">{wt('money.amount')}</label>
          <input id="gift-amount" className="input mono" inputMode="decimal" required placeholder="0.00"
            value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="gift-date">{wt('money.date')}</label>
          <input id="gift-date" className="input mono" type="date" required
            value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>

      <button type="button" className="ops-more disclose disclose--inline" aria-expanded={more} aria-controls="gift-more"
        onClick={() => setMore((v) => !v)}>
        {wt('money.moreDetails')}
      </button>
      {more && (
        <div id="gift-more" className="ops-more-body">
          <div className="form-row">
            <div className="field">
              <label htmlFor="gift-method">{wt('money.paidBy')}</label>
              <select id="gift-method" className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="">—</option>
                {METHODS.map((m) => <option key={m} value={m}>{methodWord(m)}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="gift-cadence">{wt('money.cadence')}</label>
              <select id="gift-cadence" className="input" value={cadence} onChange={(e) => setCadence(e.target.value)}>
                {CADENCES.map((c) => <option key={c.code} value={c.code}>{wt(c.key)}</option>)}
              </select>
            </div>
          </div>
          {slates.length > 1 && (
            <div className="field">
              <label htmlFor="gift-slate">{wt('money.slate')}</label>
              <select id="gift-slate" className="input" value={slate} onChange={(e) => setSlate(e.target.value)}>
                {slates.map((sl) => <option key={sl.code} value={sl.code}>{sl.label}</option>)}
              </select>
              <span className="ops-meta">{wt('money.perSlate')}</span>
            </div>
          )}
          <div className="field">
            <label htmlFor="gift-note">{wt('money.note')}</label>
            <input id="gift-note" className="input" maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          {noAddress && (
            <div className="field">
              <label htmlFor="gift-address">{wt('money.street')}</label>
              <input id="gift-address" className="input" maxLength={1000} autoComplete="off" placeholder={wt('money.forReceipt')}
                value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
          )}
        </div>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      <div className="ops-actions">
        <button type="submit" className="btn btn-primary ops-tap" disabled={busy || !online}>{busy ? wt('money.saving') : wt('money.saveGift')}</button>
        <button type="button" className="btn btn-quiet ops-tap" onClick={onClose}>{wt('money.cancel')}</button>
      </div>
    </form>
  );
}

const MonthlyChip = () => <span className="chip">{wt('money.monthlyChip')}</span>;
const shownNote = (n) => (n && n.trim().toLowerCase() !== 'sample' ? n : null);

// Donor · Void — and, on a maybe, Not the same person: one choice for each
// record it names (apart: MoneyWords.js apartChoices), each asking about
// that record alone (onApart(its id)); or, for records it can't tell
// apart, People → Duplicates with the pairs of the donor and of the records
// it names (compare: MoneyWords.js compareHref).
function GiftActions({ personId, onVoid, apart, onApart, compare }) {
  const [confirm, setConfirm] = useState(null); // 'void' | one of apart.choices
  if (confirm === 'void') {
    return (
      <div className="ops-confirm" role="group" aria-label={wt('money.voidThis')}>
        <span>{wt('money.voidAsk')}</span>
        <button type="button" className="btn ops-danger ops-tap" onClick={() => { setConfirm(null); onVoid(); }}>{wt('money.yes')}</button>
        <button type="button" className="btn btn-quiet ops-tap" onClick={() => setConfirm(null)}>{wt('money.no')}</button>
      </div>
    );
  }
  if (confirm) {
    return (
      <div className="ops-confirm" role="group" aria-label={confirm.label}>
        <span>{confirm.ask}</span>
        <button type="button" className="btn btn-primary ops-tap" onClick={() => { setConfirm(null); onApart(confirm.id); }}>{wt('money.yes')}</button>
        <button type="button" className="btn btn-quiet ops-tap" onClick={() => setConfirm(null)}>{wt('money.no')}</button>
      </div>
    );
  }
  return (
    <div className="ops-actions">
      {personId && <Link className="btn btn-quiet ops-tap ops-link" to={`/people/${personId}`}>{wt('money.donor')}</Link>}
      {(apart?.choices ?? []).map((c) => (
        <button key={c.id} type="button" className="btn btn-quiet ops-tap" onClick={() => setConfirm(c)}>{c.label}</button>
      ))}
      {apart?.duplicates && (
        <Link className="btn btn-quiet ops-tap ops-link" to={compare || '/people/duplicates'}>{wt('money.compare')}</Link>
      )}
      <button type="button" className="btn btn-quiet ops-tap" onClick={() => setConfirm('void')}>{wt('money.void')}</button>
    </div>
  );
}

// "Over limit" — the same word on every gift that crossed the cap.
const OverChip = ({ title }) => <span className="chip chip-warn" title={title || undefined}>{wt('money.overChip')}</span>;

// ── A gift over the limit (from the brief); tap for how far over ──
function FlaggedRow({ f, personId, onVoid, onApart }) {
  const apart = apartChoices(f);
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState(false);
  const bodyId = `fl-${f.id}`;
  return (
    <li className="ops-item">
      <button type="button" className="ops-row" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((v) => !v)}>
        <span className="ops-row__main">
          <span className="ops-row__name">{f.donor}</span>
          <span className="ops-row__sub">{shortDate(f.date)}<OverChip /></span>
        </span>
        <span className="ops-row__end"><span className="ops-row__amt">{fmtMoney(f.amount_cents)}</span></span>
      </button>
      {open && (
        <div className="ops-body" id={bodyId}>
          <p className="ops-over" title={f.flag_reason || undefined}>{overLine(overOf(f))}</p>
          {f.flag_reason && (
            <>
              <button type="button" className="ops-more disclose disclose--inline" aria-expanded={why}
                aria-controls={`${bodyId}-why`} onClick={() => setWhy((v) => !v)}>
                {wt('money.why')}
              </button>
              {why && <p id={`${bodyId}-why`} className="ops-meta">{f.flag_reason}</p>}
            </>
          )}
          <GiftActions personId={personId} onVoid={onVoid} apart={apart} onApart={onApart} compare={compareHref(personId, f)} />
        </div>
      )}
    </li>
  );
}

// ── One ledger row; tap for method, note, donor and Void ──
function GiftRow({ g, slates, open, onToggle, onVoid, online, onApart }) {
  const bodyId = `gift-${g.id}`;
  const apart = apartChoices(g);
  return (
    <li className="ops-item" data-open={open ? '' : undefined}>
      <button type="button" className="ops-row" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
        <span className="ops-row__main">
          <span className="ops-row__name">{g.person_name ?? '…'}</span>
          <span className="ops-row__sub">
            {shortDate(g.date)}
            {g.cadence === 'monthly' && <MonthlyChip />}
            <OnlineChips g={g} info={online} />
            {isImported(g) && <ImportedChip />}
            <SlateChip slate={g.slate} slates={slates} />
            {g.flagged && <OverChip title={g.flag_reason} />}
          </span>
        </span>
        <span className="ops-row__end"><span className="ops-row__amt">{fmtMoney(g.amount_cents)}</span></span>
      </button>
      {open && (
        <div className="ops-body" id={bodyId}>
          {(g.method || shownNote(g.note)) && (
            <p className="ops-chips">
              {g.method && <span className="chip">{methodWord(g.method)}</span>}
              {shownNote(g.note) && <span className="ops-meta">{shownNote(g.note)}</span>}
            </p>
          )}
          {g.flagged && <p className="ops-over" title={g.flag_reason || undefined}>{overLine(overOf(g))}</p>}
          {isImported(g) ? <ImportedLine g={g} /> : <ReceiptsGiftLine giftId={g.id} />}
          <GiftActions personId={g.person_id} onVoid={onVoid} apart={apart} onApart={onApart} compare={compareHref(g.person_id, g)} />
        </div>
      )}
    </li>
  );
}

// ── The screen ──
export default function Money() {
  const queryClient = useQueryClient();
  const { me } = useOutletContext() ?? {};
  const canMoney = MONEY_ROLES.includes(me?.role);
  const canAgent = AGENT_ROLES.includes(me?.role);
  const slates = slatesOf(me);
  const [params, setParams] = useSearchParams();
  const showNew = params.get('new') === '1' && canMoney; // the global 'n' key lands here too
  const presetPersonId = params.get('person');

  const [banner, setBanner] = useState(null);
  const [voidAsk, setVoidAsk] = useState(null); // { id, number, name, giftId } — a void receipt the donor already got
  const [voided, setVoided] = useState(() => new Set());
  const [toast, setToast] = useState(null);
  const [error, setError] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [more, setMore] = useState(false);
  const [datesOpen, setDatesOpen] = useState(false);
  const [allGifts, setAllGifts] = useState(false);
  const toastTimer = useRef(null);

  const gifts = useInfiniteQuery({
    queryKey: ['records', 'gift'],
    queryFn: ({ pageParam }) =>
      apiGet(`/records/gift?limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: null,
    getNextPageParam: (last) => last?.next ?? undefined,
    enabled: canMoney,
  });
  const brief = useQuery({ queryKey: ['brief'], queryFn: () => apiGet('/brief'), enabled: canMoney });
  const receiptNeeds = useQuery({ queryKey: ['receipts', 'needs'], queryFn: () => apiGet('/receipts/needs'), enabled: canMoney });
  // Gifts no one has thanked yet (ext/stewardship): the count beside Stewardship.
  const stewardship = useQuery({ queryKey: ['stewardship'], queryFn: () => apiGet('/stewardship'), enabled: canMoney, staleTime: 60_000, meta: { side: true } });
  // Online giving (ext/payments): what needs the desk, monthly donors, the latest payments.
  const payments = usePayments(canMoney);
  // No signal: this tab's last copy (components/KeptCopies.js), read only.
  const online = useOnline();
  const giftsOffline = noSignal(gifts);

  // Newest gift date first (the ledger itself pages in entry order).
  const rows = (gifts.data?.pages ?? []).flatMap((p) => p?.records ?? []).filter((g) => !voided.has(g.id))
    .sort((a, b) => fmtDate(b.date).localeCompare(fmtDate(a.date)));
  // A payment over the limit (ext/payments) rides on the brief for Today; here it is under Needs you as a payment.
  const flagged = (brief.data?.flagged ?? []).filter((f) => !voided.has(f.id) && !f.payment_id);
  const noAddress = (receiptNeeds.data?.receipts ?? []).filter((r) => !voided.has(r.gift_id));
  const payNeeds = payments.data?.needs ?? [];
  // The latest few skip gifts already listed under "Needs you"; "All gifts" shows every one.
  const flaggedIds = new Set(flagged.map((f) => f.id));
  const latest = rows.filter((g) => !flaggedIds.has(g.id)).slice(0, LATEST);
  const personOf = Object.fromEntries(rows.map((g) => [g.id, g.person_id]));

  // The big number: raised this calendar year, as the server adds it up
  // (the brief) — one meaning, however many gifts this screen has loaded.
  // An answer kept from before the number came with it has none: that is
  // unavailable, never a guess.
  const yearCents = brief.data?.money?.yearCents;
  const raised = stateOf(brief) === 'ready' && !Number.isFinite(Number(yearCents ?? NaN)) ? 'down' : stateOf(brief);
  const weekCents = brief.data?.money?.weekCents ?? 0;
  // Gifts from a file that wait for a donor (ext/giftimport), on the brief.
  const pile = brief.data?.giftsWaiting;
  const leftOut = Number(brief.data?.giftsLeftOut?.gifts) || 0;
  const pledges = brief.data?.calltime_pledges;
  const pledgesOpen = Number(pledges?.n) || 0;

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['records', 'gift'] });
    queryClient.invalidateQueries({ queryKey: ['brief'] });
    queryClient.invalidateQueries({ queryKey: ['person'] });
    queryClient.invalidateQueries({ queryKey: ['receipts'] }); // a gift's receipt is made, voided and restored with it
    queryClient.invalidateQueries({ queryKey: ['payments'] });
    queryClient.invalidateQueries({ queryKey: ['calltime', 'pledges'] }); // a gift logged shows as "Gift in"
  };

  // toast({ text, undo? }) — one at a time, 7s.
  const showToast = (t) => {
    clearTimeout(toastTimer.current);
    setToast(t);
    toastTimer.current = setTimeout(() => setToast(null), 7000);
  };
  // A cap crossing, or a maybe (over together with a record that may be the
  // same donor): one line, the legal wording kept as the tooltip.
  const overBanner = (res, name) => (res.compliance?.over || res.gift?.flagged
    ? { name, line: overLine(res.compliance?.over ? res.compliance : overOf(res.gift)), reason: res.gift?.flag_reason, giftId: res.gift?.id }
    : null);

  const onSaved = async (res, donor) => {
    const g = res.gift || {};
    setBanner(overBanner(res, donor?.name));
    setParams({});
    invalidate();
    // What the receipt is doing, as the server has it: "receipt emails in a
    // minute" (Undo before then and it never goes) or "receipt needs address".
    const note = g.id ? receiptNote(await receiptOf(g.id)) : '';
    showToast({
      text: wt('money.saved', { amount: fmtBig(g.amount_cents), name: donor?.name ?? wt('money.donorWord'), note }),
      undo: g.id ? () => voidGift(g.id) : null,
    });
  };

  // The row leaves at once; the toast waits for the server, so it only ever
  // says what happened.
  const voidGift = async (id) => {
    setError(null);
    setOpenId(null);
    setVoided((s) => new Set(s).add(id)); // optimistic remove
    setBanner((b) => (b?.giftId === id ? null : b)); // that gift no longer counts
    try {
      const done = await action('gift.void', { id });
      // A maybe that added this gift up was added up again: the banner's
      // line for it is out of date (Needs you has it as it stands).
      setBanner((b) => bannerAfter(b, done?.rechecked));
      showToast({ text: wt('money.voided'), undo: () => undoVoid(id) });
      // Its receipt already went to the donor: offer to tell them it's void.
      const r = await receiptOf(id);
      setVoidAsk(r?.void && r.can_send_void ? { id: r.id, number: r.number, name: r.donor_name, giftId: id } : null);
    } catch (e) {
      setVoided((s) => { const n = new Set(s); n.delete(id); return n; });
      setError(e.message);
    } finally {
      // The donor's profile shows gifts, yearly totals and the donor tier.
      invalidate();
    }
  };

  // A record on a maybe the desk knows is someone else: that one pair kept
  // apart (person.notDuplicate, as People → Duplicates does), and the
  // server adds the gift up again without it — the flag goes, or names
  // what is left.
  const keepApart = async (g, other) => {
    setError(null);
    setOpenId(null);
    try {
      const r = await action('person.notDuplicate', { a: g.person_id, b: other });
      const now = r?.rechecked?.find((x) => x.id === g.id);
      showToast({ text: apartSaid(now) });
      setBanner((b) => bannerAfter(b, r?.rechecked)); // as it stands now: gone, or what's still over
    } catch (e) {
      setError(e.message);
    } finally {
      invalidate();
      queryClient.invalidateQueries({ queryKey: ['duplicates'] });
    }
  };

  const undoVoid = async (id) => {
    setError(null);
    try {
      await action('gift.restore', { id });
      setVoided((s) => { const n = new Set(s); n.delete(id); return n; });
      setVoidAsk((a) => (a?.giftId === id ? null : a));
      showToast({ text: wt('money.restored') });
    } catch (e) {
      setError(e.message);
    } finally {
      invalidate();
    }
  };

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  if (!canMoney) {
    return (
      <div className="ops-page">
        <div className="ops-head"><h1>{wt('money.title')}</h1></div>
        <p className="ops-empty">{wt('money.handed')}</p>
      </div>
    );
  }

  const needs = flagged.length + noAddress.length + payNeeds.length + (Number(pile?.gifts) > 0 ? 1 : 0) + (pledgesOpen > 0 ? 1 : 0);
  // Needs you is three reads. While one is out it says Loading…; one that
  // failed says so with Try again — the block never just isn't there. With
  // no signal and nothing kept, the gift list's one line says it.
  const needReads = [brief, receiptNeeds, payments];
  const needStates = needReads.map(stateOf);
  const needsDown = needReads.filter((q) => stateOf(q) === 'down');
  const needsOffline = needStates.includes('nosignal') && needStates.includes('ready');
  const showNeeds = needs > 0 || needStates.includes('loading') || needsDown.length > 0 || needsOffline;

  return (
    <div className="ops-page">
      <div className="ops-head">
        <h1>{wt('money.title')}</h1>
        <div className="ops-head__actions">
          <Link className="btn ops-tap" to="/money/stewardship">{stewardship.data?.counts?.to_thank ? wt('money.stewardshipThank', { count: String(stewardship.data.counts.to_thank) }) : wt('money.stewardship')}</Link>
          {!showNew && (
            <button type="button" className="btn btn-primary ops-tap" disabled={!online} onClick={() => setParams({ new: '1' })}>
              {wt('money.logGift')}
            </button>
          )}
        </div>
      </div>
      {!online && <NeedsSignalLine>{wt('money.needSignal')}</NeedsSignalLine>}

      {banner && (
        <div className="banner" role="status">
          <span title={banner.reason || undefined}>
            <strong>{wt('money.overLimit')}</strong>{banner.name ? ` · ${banner.name}` : ''} · {banner.line}
          </span>
          <button type="button" className="btn btn-quiet ops-tap" onClick={() => setBanner(null)}>{wt('money.dismiss')}</button>
        </div>
      )}

      {voidAsk && (
        <VoidNoticeAsk ask={voidAsk} onClose={() => setVoidAsk(null)}
          onDone={(text) => { setVoidAsk(null); invalidate(); showToast({ text }); }} />
      )}

      {showNew && (
        <GiftForm presetPersonId={presetPersonId} slates={slates} onSaved={onSaved} onClose={() => setParams({})} />
      )}

      <div className="ops-hero">
        <span className="eyebrow">{wt('money.raised')}</span>
        {raised === 'ready' && <span className="n">{fmtBig(yearCents)}</span>}
        {raised === 'loading' && <span className="mny-wait" role="status">{wt('money.loading')}</span>}
        {raised === 'nosignal' && <span className="mny-wait" role="status">{wt('money.noSignal')}</span>}
        {raised === 'down' && <Unavailable onRetry={() => brief.refetch()} busy={brief.isFetching} />}
        {raised === 'ready' && weekCents > 0 && <span className="sub">{wt('money.thisWeek', { amount: fmtBig(weekCents) })}</span>}
      </div>
      <FilingCountdown dates={brief.data?.filingAll} />

      {showNeeds && (
        <section className="ops-needs" aria-labelledby="needs-head">
          <span className="eyebrow" id="needs-head">{needStates.every((st) => st === 'ready') ? wt('money.needsYouCount', { count: String(needs) }) : wt('money.needsYou')}</span>
          {needs > 0 && (
            <ul className="ops-rows">
              {flagged.map((f) => (
                <FlaggedRow key={f.id} f={f} personId={f.person_id ?? personOf[f.id]} onVoid={() => voidGift(f.id)}
                  onApart={(other) => keepApart({ ...f, person_id: f.person_id ?? personOf[f.id] }, other)} />
              ))}
              {noAddress.map((r) => (
                <AddressRow key={r.id} r={r} onSaved={(text) => { invalidate(); showToast({ text }); }} />
              ))}
              {payNeeds.map((n) => (
                <PaymentNeedRow key={n.id} n={n} onDone={(text) => { invalidate(); showToast({ text }); }} />
              ))}
              <PileRow waiting={pile} />
              {pledgesOpen > 0 && <PledgesRow open={pledges} onDone={(text) => { invalidate(); showToast({ text }); }} />}
            </ul>
          )}
          {needStates.includes('loading') && <p className="ops-meta mny-line" role="status">{wt('money.loading')}</p>}
          {!needStates.includes('loading') && needsDown.length > 0 && (
            <Unavailable what={needs > 0 ? wt('money.theRest') : null} busy={needsDown.some((q) => q.isFetching)}
              onRetry={() => needsDown.forEach((q) => q.refetch())} />
          )}
          {!needStates.includes('loading') && needsDown.length === 0 && needsOffline && (
            <p className="ops-meta mny-line" role="status">{wt('money.restLater')}</p>
          )}
        </section>
      )}

      {/* Every pledge's gift is in: the list stays a while, out of Needs you. */}
      {pledgesOpen === 0 && Number(pledges?.listed) > 0 && (
        <ul className="ops-rows"><PledgesRow open={pledges} onDone={(text) => { invalidate(); showToast({ text }); }} /></ul>
      )}

      <span className="eyebrow ops-label">{wt('money.gifts')}</span>
      {error && <p className="error">{error}</p>}
      {giftsOffline && <NoSignal />}
      {gifts.isPending && !giftsOffline && <p className="ops-meta" role="status">{wt('money.loading')}</p>}
      {gifts.isError && !giftsOffline && (gifts.data
        ? <p className="error">{gifts.error.message}</p>
        : <Unavailable onRetry={() => gifts.refetch()} busy={gifts.isFetching} />)}
      {rows.length === 0 && gifts.isSuccess && <p className="ops-empty">{wt('money.noGifts')}</p>}
      {rows.length > 0 && (
        <ul className="ops-rows" id="gift-list">
          {(allGifts ? rows : latest).map((g) => (
            <GiftRow
              key={g.id}
              g={g}
              slates={slates}
              open={openId === g.id}
              onToggle={() => setOpenId((cur) => (cur === g.id ? null : g.id))}
              onVoid={() => voidGift(g.id)}
              onApart={(other) => keepApart(g, other)}
              online={payments.data?.gifts?.[g.id]}
            />
          ))}
        </ul>
      )}
      {(rows.length > latest.length || gifts.hasNextPage) && (
        <button type="button" className="ops-more disclose" aria-expanded={allGifts} aria-controls="gift-list"
          onClick={() => setAllGifts((v) => !v)}>
          {wt('money.allGifts', { count: gifts.hasNextPage ? `${rows.length}+` : String(rows.length) })}
        </button>
      )}
      {allGifts && gifts.hasNextPage && (
        <div className="ops-actions">
          <button type="button" className="btn ops-tap" disabled={gifts.isFetchingNextPage}
            onClick={() => gifts.fetchNextPage()}>
            {gifts.isFetchingNextPage ? wt('money.loading') : wt('money.loadMore')}
          </button>
        </div>
      )}

      <MonthlyDonors list={payments.data?.monthly} totalCents={payments.data?.monthly_cents ?? 0} />
      <OnlinePayments data={payments.data} />

      <div className="ops-foot">
        <button type="button" className="ops-more disclose" aria-expanded={more} aria-controls="money-more"
          onClick={() => setMore((v) => !v)}>
          {wt('money.more')}
        </button>
        {more && (
          <div id="money-more" className="ops-more-body">
            <div className="ops-actions mny-more">
              <Link className="btn btn-quiet ops-tap rc-moneylink" to="/money/receipts">{wt('money.receipts')}</Link>
              {canAgent && <Link className="btn btn-quiet ops-tap rc-moneylink" to="/money/import">{wt('money.importDonations')}</Link>}
              {/* The pile's row under Needs you is gone once nothing waits: the way back to a gift left out by mistake. */}
              {leftOut > 0 && (
                <Link className="btn btn-quiet ops-tap rc-moneylink" to="/money/import/waiting#left-out">
                  {wt('money.leftOut', { n: leftOut, count: leftOut.toLocaleString('en-CA') })}
                </Link>
              )}
            </div>
            {canAgent && (
              <>
                <button type="button" className="ops-more disclose" aria-expanded={datesOpen} aria-controls="money-dates"
                  onClick={() => setDatesOpen((v) => !v)}>
                  {wt('money.filingDates')}
                </button>
                {datesOpen && (
                  <div id="money-dates">
                    {stateOf(brief) === 'ready' && <FilingDatesForm dates={brief.data.filingAll} />}
                    {stateOf(brief) === 'loading' && <p className="ops-meta" role="status">{wt('money.loading')}</p>}
                    {stateOf(brief) === 'nosignal' && <NoSignal />}
                    {stateOf(brief) === 'down' && <Unavailable onRetry={() => brief.refetch()} busy={brief.isFetching} />}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {toast && (
        <div className="toast ops-toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button type="button" className="btn ops-tap"
              onClick={() => { const u = toast.undo; clearTimeout(toastTimer.current); setToast(null); u(); }}>
              {wt('money.undo')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

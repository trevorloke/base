// An event's own pages on the campaign's website (ext/gatherings; the
// server's side is server/ext/site/eventpages.js): the event page with its
// booking form (/events/<slug>, and the form alone at /events/<slug>/tickets),
// the buyer's page of their places (/t/<order code>) and one place
// (/k/<ticket code>). Plain HTML: every form posts without JavaScript, and
// every QR is an inline SVG drawn on the server.
//
// ev (from the server):
//   view    'page' | 'tickets' | 'order' | 'ticket' | 'claim' | 'host' | 'gone'
//   host    { action, list: [{ order_id, name, free, places: [{ id, name, in }] }],
//             places, arrived, room, open, done, error } (a house party's host)
//   g       { title, slug, summary, description, date, time, where, map,
//             placeLater, online, onlineUrl, cancelled, over, full,
//             types: [{ id, name, perks, left, soldOut, state, max, seats,
//                       price, priceWords, fmvWords, giftWords }],
//             rsvp: { id, max } (one choice of how many), askNeeds, cal,
//             spotsLeft, pays (a priced kind is on sale: Part C),
//             declaration (its words, when part of a price is a contribution) }
//   order   { action, seats: [{ id, name, guest, own, code, qr, url, status,
//             email }], renameUntil, canRename, done, paid (Part C: "Can't
//             come" asks the desk for a refund) }
//   ticket  { name, code, qr, status, table? }
//   Part D: g.addons [{ id, name, max, priceWords? }], g.codes (a code box),
//           g.waitFor [{ id, name, seats, max }] (full: the waiting list),
//           types' memberWords / memberFree; order.extras [{ name, qty }],
//           order.myCal (their own calendar link), seats' table;
//           view 'claim' with offer { action, until, places, kind, paid,
//           totalWords, declaration }; waiting / gaveUp after the form
//   key     the form's client_key (a second send of it is the same booking)
//   sent    the form went through (?sent=tickets), or back from paying
//   paidSent  back from paying (/events/<slug>/thanks)
//   notPaid   back from Stripe without paying (?cancelled=tickets)
//   error   { field, message } after a plain post
import { Fragment } from 'react';
import { html, cx } from './h.js';
import { Hidden, Honeypot, SelectField, TextField, Check } from './fields.js';
import { FormSmall } from './form.js';
import { Md, privacyOf } from './modules.js';
import { PageHead } from './shell.js';
import { arr, obj, str } from './util.js';

function Qr({ qr, label }) {
  const q = obj(qr);
  if (!q.d) return null;
  return html`<svg className="ev-qr" viewBox=${`0 0 ${q.size} ${q.size}`} role="img" aria-label=${label} shapeRendering="crispEdges">
    <rect width=${q.size} height=${q.size} fill="#fff" /><path d=${q.d} fill="#000" />
  </svg>`;
}

function Facts({ rc, g }) {
  return html`<dl className="ev-facts">
    <div><dt>${rc.w('event.when')}</dt><dd>${g.date}${g.time ? `, ${g.time}` : ''}</dd></div>
    <div><dt>${rc.w('event.where')}</dt><dd>
      ${g.where ? html`<${Fragment}>${g.where}${g.map ? html` · <a href=${g.map} target="_blank" rel="noopener noreferrer">${rc.w('event.seeMap')}</a>` : null}<//>`
        : g.placeLater ? rc.w('event.placeLater') : g.online ? rc.w('event.online') : '—'}
      ${g.onlineUrl ? html`<br /><a href=${g.onlineUrl} rel="noopener noreferrer">${rc.w('event.joinOnline')}</a>` : null}
    </dd></div>
  </dl>`;
}

function CalLinks({ rc, cal }) {
  const c = obj(cal);
  if (!c.ics) return null;
  return html`<p className="rsvp-cal"><span className="rsvp-cal-say">${rc.w('event.addCal')}</span>
    ${c.google ? html`<a href=${c.google} target="_blank" rel="noopener noreferrer">Google</a><span aria-hidden="true"> · </span>` : null}
    ${c.outlook ? html`<a href=${c.outlook} target="_blank" rel="noopener noreferrer">Outlook</a><span aria-hidden="true"> · </span>` : null}
    <a href=${c.ics}>${rc.w('open.appleOthers')}</a></p>`;
}

// "Dinner — $250 each" (a priced kind), and what part of it is a contribution.
const typeLabel = (rc, t) => {
  const name = t.seats > 1 ? `${t.name} (${rc.w('event.tableOf', { count: t.seats })})` : t.name;
  return t.priceWords ? `${name} — ${rc.w('event.paid.each', { price: t.priceWords })}` : name;
};
const giftNote = (rc, t) => (t.giftWords ? rc.w('event.paid.part', { fmv: t.fmvWords, gift: t.giftWords }) : '');
const memberNote = (rc, t) => (t.memberFree ? rc.w('event.paid.memberFree') : t.memberWords ? rc.w('event.paid.member', { price: t.memberWords }) : '');
const FIELDS = ['first_name', 'email', 'phone', 'needs', 'declaration', 'promo', 'address', 'city', 'postal_code'];
const fieldErr = (f) => FIELDS.includes(f) || /^(qty|addon)_/.test(str(f));

// Name, email, phone and the two consents: the booking form's and the
// waiting list's.
function Who({ rc, uid, errFor, emailHint = 'event.emailHint' }) {
  return html`<${Fragment}>
    <div className="field-row">
      <${TextField} id=${`${uid}-first`} name="first_name" label=${rc.w('field.first')} required autoComplete="given-name" error=${errFor('first_name')} />
      <${TextField} id=${`${uid}-last`} name="last_name" label=${rc.w('field.last')} optional autoComplete="family-name" />
    </div>
    <${TextField} id=${`${uid}-email`} name="email" type="email" label=${rc.w('field.email')} required autoComplete="email" inputMode="email" hint=${rc.w(emailHint)} error=${errFor('email')} />
    <${TextField} id=${`${uid}-phone`} name="phone" type="tel" label=${rc.w('field.phone')} optional autoComplete="tel" inputMode="tel" error=${errFor('phone')} />
  <//>`;
}

const options = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ value: String(from + i), label: String(from + i) }));

// Full: the waiting list (Part D). One kind at a time — the first picked.
function WaitForm({ rc, ev }) {
  const g = obj(ev.g);
  const err = obj(ev.error);
  const errFor = (f) => (err.field === f ? err.message : null);
  const kinds = arr(g.waitFor);
  const uid = 'evw';
  const privacy = privacyOf(rc);
  return html`<form className="ev-form stack" method="post" action=${rc.action('tickets')} id="m-waitlist" noValidate>
    <p className="notice-title">${rc.w('event.wait.title')}</p>
    <p className="field-hint">${rc.w('event.wait.lede')}</p>
    <${Honeypot} id=${uid} />
    <${Hidden} values=${rc.hidden('tickets', { gathering_id: str(g.id), client_key: str(ev.key), waitlist: '1' })} />
    ${err.message && !fieldErr(err.field) ? html`<p className="form-alert" role="alert">${err.message}</p>` : null}
    ${kinds.map((t) => html`<div key=${t.id} className="ev-qty">
      <${SelectField} id=${`${uid}-${t.id}`} name=${`qty_${t.id}`} label=${rc.w('event.wait.howMany', { name: t.seats > 1 ? `${t.name} (${rc.w('event.tableOf', { count: t.seats })})` : t.name })}
        value=${kinds.length === 1 ? '1' : '0'} error=${errFor(`qty_${t.id}`)} options=${options(kinds.length === 1 ? 1 : 0, t.max)} />
    </div>`)}
    <${Who} rc=${rc} uid=${uid} errFor=${errFor} emailHint="event.wait.emailHint" />
    <${Check} id=${`${uid}-ce`} name="consent_email" label=${rc.site.consent.email} />
    <${Check} id=${`${uid}-cs`} name="consent_sms" label=${rc.site.consent.sms} />
    <button type="submit" className="btn btn--primary btn--block btn--lg">${rc.w('event.wait.join')}</button>
    <${FormSmall} privacy=${privacy.href} keeper=${privacy.keeper} privacyLine=${privacy.privacyLine} privacyLang=${privacy.privacyLang} w=${rc.lang !== 'en' ? rc.islandWords('form').w : null} />
  </form>`;
}

const typeNote = (rc, t) => (t.soldOut ? rc.w('event.soldOut') : t.state === 'notYet' ? rc.w('event.notYet') : t.state === 'over' ? rc.w('event.salesOver')
  : t.left != null ? rc.w('event.left', { count: t.left }) : '');

function BookForm({ rc, ev }) {
  const g = obj(ev.g);
  const err = obj(ev.error);
  const errFor = (f) => (err.field === f ? err.message : null);
  const uid = 'ev';
  const types = arr(g.types).filter((t) => !t.soldOut && t.state === 'open' && t.max > 0);
  const privacy = privacyOf(rc);
  if (g.cancelled || g.over || g.full || (!g.rsvp && !types.length)) {
    const shut = html`<div className="notice" role="note"><p className="notice-title">${rc.w(g.cancelled ? 'event.cancelled' : g.over ? 'event.over' : 'event.full')}</p></div>`;
    return !g.cancelled && !g.over && arr(g.waitFor).length ? html`<${Fragment}>${shut}<${WaitForm} rc=${rc} ev=${ev} /><//>` : shut;
  }
  const addons = arr(g.addons);
  return html`<form className="ev-form stack" method="post" action=${rc.action('tickets')} id="m-tickets" noValidate>
    <${Honeypot} id=${uid} />
    <${Hidden} values=${rc.hidden('tickets', { gathering_id: str(g.id), client_key: str(ev.key) })} />
    ${ev.notPaid ? html`<p className="form-alert" role="status">${rc.w('event.paid.notPaid')}</p>` : null}
    ${err.message && !fieldErr(err.field) ? html`<p className="form-alert" role="alert">${err.message}</p>` : null}
    ${g.rsvp
      ? html`<div className="ev-qty"><${SelectField} id=${`${uid}-qty`} name=${`qty_${g.rsvp.id}`} label=${rc.w('event.howMany')} value="1" required
          error=${errFor(`qty_${g.rsvp.id}`)} options=${options(1, g.rsvp.max)} /></div>`
      : types.map((t) => html`<div key=${t.id} className="ev-qty">
          <${SelectField} id=${`${uid}-${t.id}`} name=${`qty_${t.id}`} label=${rc.w('event.howManyOf', { name: typeLabel(rc, t) })}
            value=${types.length === 1 ? '1' : '0'} error=${errFor(`qty_${t.id}`)} options=${options(0, t.max)} />
        </div>`)}
    ${addons.length ? html`<fieldset className="ev-extras stack"><legend>${rc.w('event.extras')}</legend>
      ${addons.map((a) => html`<div key=${a.id} className="ev-qty">
        <${SelectField} id=${`${uid}-x-${a.id}`} name=${`addon_${a.id}`} label=${rc.w('event.extraOf', { name: a.priceWords ? `${a.name} — ${rc.w('event.paid.each', { price: a.priceWords })}` : a.name })}
          value="0" error=${errFor(`addon_${a.id}`)} options=${options(0, a.max)} />
      </div>`)}
    </fieldset>` : null}
    ${g.codes ? html`<${TextField} id=${`${uid}-promo`} name="promo" label=${rc.w('event.paid.code')} optional max=${30} autoComplete="off" hint=${rc.w('event.paid.codeHint')} error=${errFor('promo')} />` : null}
    <${Who} rc=${rc} uid=${uid} errFor=${errFor} />
    ${g.askNeeds ? html`<${TextField} id=${`${uid}-needs`} name="needs" type="textarea" rows=${2} label=${rc.w('open.needs')} optional max=${300} hint=${rc.w('event.needsHint')} error=${errFor('needs')} />` : null}
    <${Check} id=${`${uid}-ce`} name="consent_email" label=${rc.site.consent.email} />
    <${Check} id=${`${uid}-cs`} name="consent_sms" label=${rc.site.consent.sms} />
    ${g.declaration ? html`<fieldset className="ev-address stack"><legend>${rc.w('event.paid.address')}</legend>
      <p className="field-hint">${rc.w('event.paid.addressHint')}</p>
      <${TextField} id=${`${uid}-addr`} name="address" label=${rc.w('field.address')} autoComplete="street-address" max=${200} error=${errFor('address')} />
      <div className="field-row">
        <${TextField} id=${`${uid}-city`} name="city" label=${rc.w('field.city')} autoComplete="address-level2" max=${80} error=${errFor('city')} />
        <${TextField} id=${`${uid}-postal`} name="postal_code" label=${rc.w('field.postal')} autoComplete="postal-code" max=${7} error=${errFor('postal_code')} />
      </div>
    </fieldset>` : null}
    ${g.declaration ? html`<${Check} id=${`${uid}-dec`} name="declaration" value="on" label=${g.declaration} lang="en" hint=${rc.w('event.paid.declareHint')} error=${errFor('declaration')} />` : null}
    <button type="submit" className="btn btn--primary btn--block btn--lg">${rc.w(g.pays ? 'event.paid.pay' : g.rsvp ? 'event.rsvp' : 'event.book')}</button>
    ${g.pays ? html`<p className="field-hint">${rc.w('event.paid.card')}</p>` : null}
    <${FormSmall} privacy=${privacy.href} keeper=${privacy.keeper} privacyLine=${privacy.privacyLine} privacyLang=${privacy.privacyLang} w=${rc.lang !== 'en' ? rc.islandWords('form').w : null} />
  </form>`;
}

function EventPage({ rc, ev }) {
  const g = obj(ev.g);
  const types = arr(g.types);
  return html`<${Fragment}>
    <${PageHead} title=${str(g.title)} eyebrow=${`${g.date}${g.time ? ` · ${g.time}` : ''}`} lede=${g.summary} />
    <section className="section tone-paper ev" aria-label=${str(g.title)}>
      <div className="container split ev-split">
        <div className="stack stack--lg ev-main">
          ${g.cancelled ? html`<div className="notice" role="note"><p className="notice-title">${rc.w('event.cancelled')}</p></div>` : null}
          <${Facts} rc=${rc} g=${g} />
          <${CalLinks} rc=${rc} cal=${g.cal} />
          ${str(g.description).trim() ? html`<${Md} rc=${rc} text=${g.description} className="prose" />` : null}
          ${!g.rsvp && types.length ? html`<ul className="ev-types">${types.map((t) => html`<li key=${t.id}>
            <p className="ev-type-name">${t.name}${t.seats > 1 ? html`<span className="ev-type-seats"> · ${rc.w('event.tableOf', { count: t.seats })}</span>` : null}${t.priceWords ? html`<span className="ev-type-price"> · ${rc.w('event.paid.each', { price: t.priceWords })}</span>` : null}</p>
            ${giftNote(rc, t) ? html`<p className="ev-type-perks">${giftNote(rc, t)}</p>` : null}
            ${memberNote(rc, t) ? html`<p className="ev-type-perks">${memberNote(rc, t)}</p>` : null}
            ${typeNote(rc, t) ? html`<p className=${cx('ev-type-left', (t.soldOut || t.left != null) && 'spots--low')}>${typeNote(rc, t)}</p>` : null}
            ${str(t.perks).trim() ? html`<p className="ev-type-perks">${t.perks}</p>` : null}
          </li>`)}</ul>` : null}
          ${g.rsvp && g.spotsLeft != null ? html`<p className="spots spots--low">${rc.w('event.left', { count: g.spotsLeft })}</p>` : null}
        </div>
        <div className="ev-book">
          ${ev.sent ? html`<p className="rsvp-done rsvp-done--page" role="status">${rc.w(ev.paidSent ? 'event.paid.thanks' : ev.waiting ? 'event.wait.sent' : ev.gaveUp ? 'event.wait.gaveUp' : 'event.sent')}</p>` : html`<${BookForm} rc=${rc} ev=${ev} />`}
          ${!ev.sent && !g.full && arr(g.waitFor).length && arr(g.types).some((t) => t.state === 'open' && !t.soldOut && t.max > 0) ? html`<details className="ev-more ev-wait">
            <summary className="btn btn--outline">${rc.w('event.wait.title')}</summary>
            <${WaitForm} rc=${rc} ev=${ev} />
          </details>` : null}
        </div>
      </div>
    </section>
  <//>`;
}

function Seat({ rc, s, o, i }) {
  const live = s.status === 'issued' || s.status === 'checked_in';
  return html`<li className=${cx('ev-seat', !live && 'is-gone')}>
    <div className="ev-seat-head">
      <p className="ev-seat-name">${s.name}</p>
      ${s.status === 'checked_in' ? html`<p className="ev-seat-state">${rc.w('event.checkedIn')}</p>` : !live ? html`<p className="ev-seat-state">${rc.w('event.placeCancelled')}</p>` : null}
    </div>
    ${live ? html`<${Fragment}>
      <${Qr} qr=${s.qr} label=${`${rc.w('event.showCode')}: ${s.code}`} />
      <p className="ev-code"><span className="visually-hidden">${rc.w('event.code')}: </span>${s.code}</p>
      ${s.table ? html`<p className="ev-table">${rc.w('event.table')}: <strong>${s.table}</strong></p>` : null}
      <p><a className="text-link" href=${s.url}>${rc.w('event.openPlace')}</a></p>
      ${o.canRename && s.status === 'issued' ? html`<details className="ev-more">
        <summary className="btn btn--outline">${s.guest ? rc.w('event.nameIt') : rc.w('event.rename')}</summary>
        <form method="post" action=${o.action} className="stack">
          <input type="hidden" name="do" value="rename" /><input type="hidden" name="ticket" value=${s.id} />
          <${TextField} id=${`seat-${i}-name`} name="name" label=${rc.w('event.guestName')} required max=${200} value=${s.guest ? '' : s.name} />
          <button type="submit" className="btn btn--primary">${rc.w('event.save')}</button>
        </form>
      </details>` : null}
      ${s.status === 'issued' ? html`<details className="ev-more">
        <summary className="btn btn--outline">${rc.w('event.cantComeOne')}</summary>
        <form method="post" action=${o.action}>
          <input type="hidden" name="do" value="cancel" /><input type="hidden" name="ticket" value=${s.id} />
          <button type="submit" className="btn btn--primary">${rc.w(o.paid ? 'event.paid.askRefund' : 'event.cantComeSure')}</button>
        </form>
      </details>` : null}
    <//>` : null}
  </li>`;
}

function OrderPage({ rc, ev }) {
  const g = obj(ev.g);
  const o = obj(ev.order);
  const seats = arr(o.seats);
  const anyLive = seats.some((s) => s.status === 'issued');
  return html`<${Fragment}>
    <${PageHead} title=${str(g.title)} eyebrow=${rc.w('event.yourPlaces')} />
    <section className="section tone-paper ev" aria-label=${rc.w('event.yourPlaces')}>
      <div className="container narrow stack stack--lg">
        ${o.done ? html`<p className="rsvp-done rsvp-done--page" role="status">${rc.w(o.done === 'asked' ? 'event.paid.asked' : o.done === 'cancelled' ? 'event.gaveUp' : 'event.renamed')}</p>` : null}
        ${g.cancelled ? html`<div className="notice" role="note"><p className="notice-title">${rc.w('event.cancelled')}</p></div>` : null}
        <${Facts} rc=${rc} g=${g} />
        ${o.myCal ? html`<p className="rsvp-cal"><span className="rsvp-cal-say">${rc.w('event.myCal')}</span> <a href=${o.myCal}>${rc.w('event.myCalLink')}</a></p>` : html`<${CalLinks} rc=${rc} cal=${g.cal} />`}
        ${arr(o.extras).length ? html`<div><p className="ev-seat-name">${rc.w('event.yourExtras')}</p><ul>${arr(o.extras).map((x) => html`<li key=${x.name}>${x.name} × ${x.qty}</li>`)}</ul></div>` : null}
        <p>${rc.w('event.openPlaceHint')} ${o.canRename ? rc.w('event.renameUntil', { when: o.renameUntil }).replace(/\.\.$/, '.') : rc.w('event.renameClosed')}</p>
        <ul className="ev-seats">${seats.map((s, i) => html`<${Seat} key=${s.id} rc=${rc} s=${s} o=${o} i=${i} />`)}</ul>
        ${anyLive && seats.filter((s) => s.status === 'issued').length > 1 ? html`<details className="ev-more">
          <summary className="btn btn--outline">${rc.w('event.cantComeAll')}</summary>
          <form method="post" action=${o.action}>
            <input type="hidden" name="do" value="cancel" /><input type="hidden" name="ticket" value="all" />
            <button type="submit" className="btn btn--primary">${rc.w(o.paid ? 'event.paid.askRefund' : 'event.cantComeSure')}</button>
          </form>
        </details>` : null}
      </div>
    </section>
  <//>`;
}

function TicketPage({ rc, ev }) {
  const g = obj(ev.g);
  const t = obj(ev.ticket);
  const live = t.status === 'issued' || t.status === 'checked_in';
  return html`<${Fragment}>
    <${PageHead} title=${str(g.title)} eyebrow=${rc.w('event.onePlace')} />
    <section className="section tone-paper ev" aria-label=${rc.w('event.onePlace')}>
      <div className="container narrow stack stack--lg ev-one">
        ${g.cancelled ? html`<div className="notice" role="note"><p className="notice-title">${rc.w('event.cancelled')}</p></div>` : null}
        <p className="ev-seat-name">${t.name}</p>
        ${live ? html`<${Fragment}>
          <${Qr} qr=${t.qr} label=${`${rc.w('event.showCode')}: ${t.code}`} />
          <p className="ev-code"><span className="visually-hidden">${rc.w('event.code')}: </span>${t.code}</p>
          ${t.table ? html`<p className="ev-table">${rc.w('event.table')}: <strong>${t.table}</strong></p>` : null}
          <p>${rc.w(t.status === 'checked_in' ? 'event.checkedIn' : 'event.showCode')}</p>
        <//>` : html`<p className="ev-seat-state">${rc.w('event.placeCancelled')}</p>`}
        <${Facts} rc=${rc} g=${g} />
        <${CalLinks} rc=${rc} cal=${g.cal} />
      </div>
    </section>
  <//>`;
}

// A waiting list's offer (/events/<slug>/claim/<code>): claim the places
// kept, or give them up for the next person.
function ClaimPage({ rc, ev }) {
  const g = obj(ev.g);
  const f = obj(ev.offer);
  const err = obj(ev.error);
  return html`<${Fragment}>
    <${PageHead} title=${str(g.title)} eyebrow=${rc.w('event.wait.offerTitle')} />
    <section className="section tone-paper ev" aria-label=${rc.w('event.wait.offerTitle')}>
      <div className="container narrow stack stack--lg">
        <p>${rc.w('event.wait.offerLede', { count: f.places, kind: str(f.kind), until: str(f.until) })}</p>
        <${Facts} rc=${rc} g=${g} />
        <form method="post" action=${f.action} className="stack">
          <input type="hidden" name="do" value="claim" />
          ${err.message && err.field !== 'declaration' ? html`<p className="form-alert" role="alert">${err.message}</p>` : null}
          ${f.paid ? html`<p>${rc.w('event.paid.total', { price: str(f.totalWords) })}</p>` : null}
          ${f.declaration ? html`<${Check} id="claim-dec" name="declaration" value="on" label=${f.declaration} lang="en" hint=${rc.w('event.paid.declareHint')} error=${err.field === 'declaration' ? err.message : null} />` : null}
          <button type="submit" className="btn btn--primary btn--block btn--lg">${rc.w(f.paid ? 'event.paid.claimPay' : 'event.wait.claim')}</button>
          ${f.paid ? html`<p className="field-hint">${rc.w('event.paid.card')}</p>` : null}
        </form>
        <form method="post" action=${f.action}>
          <input type="hidden" name="do" value="giveup" />
          <button type="submit" className="btn btn--outline btn--block">${rc.w('event.wait.giveUp')}</button>
        </form>
      </div>
    </section>
  <//>`;
}

// A house party's host (/h/<code>): their own guest list.
function HostPage({ rc, ev }) {
  const g = obj(ev.g);
  const h = obj(ev.host);
  const list = arr(h.list);
  return html`<${Fragment}>
    <${PageHead} title=${str(g.title)} eyebrow=${rc.w('event.host.title')} />
    <section className="section tone-paper ev" aria-label=${rc.w('event.host.title')}>
      <div className="container narrow stack stack--lg">
        ${h.done ? html`<p className="rsvp-done rsvp-done--page" role="status">${rc.w(h.done === 'added' ? 'event.host.added' : h.done === 'in' ? 'event.host.checkedIn' : 'event.host.cancelled')}</p>` : null}
        ${h.error ? html`<p className="form-alert" role="alert">${h.error}</p>` : null}
        ${g.cancelled ? html`<div className="notice" role="note"><p className="notice-title">${rc.w('event.cancelled')}</p></div>` : null}
        <${Facts} rc=${rc} g=${g} />
        <p>${rc.w('event.host.count', { places: h.places || 0, arrived: h.arrived || 0 })}${h.room != null ? ` · ${rc.w('event.host.room', { count: h.room })}` : ''}</p>
        ${list.length ? html`<ul className="ev-seats ev-host">${list.map((o) => html`<li key=${o.order_id} className="ev-seat">
          <div className="ev-seat-head"><p className="ev-seat-name">${o.name}</p><p className="ev-seat-state">${o.places.length}</p></div>
          <ul className="ev-host-places">${arr(o.places).map((p) => html`<li key=${p.id}>
            <span>${p.name}</span>
            ${p.in ? html`<span className="ev-seat-state">${rc.w('event.host.in')}</span>` : h.open ? html`<form method="post" action=${h.action} className="ev-inline">
              <input type="hidden" name="do" value="in" /><input type="hidden" name="ticket" value=${p.id} />
              <button type="submit" className="btn btn--outline btn--sm">${rc.w('event.host.checkIn')}</button>
            </form>` : null}
          </li>`)}</ul>
          ${!h.open ? null : o.free ? html`<details className="ev-more">
            <summary className="btn btn--outline">${rc.w('event.host.cancel')}</summary>
            <form method="post" action=${h.action}>
              <input type="hidden" name="do" value="cancel" /><input type="hidden" name="order" value=${o.order_id} />
              <button type="submit" className="btn btn--primary">${rc.w('event.host.cancelSure')}</button>
            </form>
          </details>` : html`<p className="field-hint">${rc.w('event.host.paid')}</p>`}
        </li>`)}</ul>` : html`<p>${rc.w('event.host.none')}</p>`}
        ${h.open ? html`<form method="post" action=${h.action} className="stack ev-form">
          <p className="notice-title">${rc.w('event.host.add')}</p>
          <input type="hidden" name="do" value="add" />
          <${TextField} id="host-name" name="name" label=${rc.w('event.host.name')} required max=${200} />
          <${SelectField} id="host-places" name="places" label=${rc.w('event.host.places')} value="1" options=${options(1, 10)} />
          <button type="submit" className="btn btn--primary btn--block">${rc.w('event.host.addIt')}</button>
        </form>` : null}
        <p className="field-hint">${rc.w('event.host.private')}</p>
      </div>
    </section>
  <//>`;
}

function GonePage({ rc }) {
  return html`<${PageHead} title=${rc.w('event.linkGone')} lede=${rc.w('event.linkGoneLede')} />`;
}

export function EventView({ rc, ev }) {
  const e = obj(ev);
  if (e.view === 'order') return html`<${OrderPage} rc=${rc} ev=${e} />`;
  if (e.view === 'ticket') return html`<${TicketPage} rc=${rc} ev=${e} />`;
  if (e.view === 'gone') return html`<${GonePage} rc=${rc} />`;
  if (e.view === 'claim') return html`<${ClaimPage} rc=${rc} ev=${e} />`;
  if (e.view === 'host') return html`<${HostPage} rc=${rc} ev=${e} />`;
  return html`<${EventPage} rc=${rc} ev=${e} />`;
}

// The page's <head>: its title and words; the public page's Event markup.
export function eventHead(rc, ev) {
  const e = obj(ev);
  const g = obj(e.g);
  const own = ['order', 'ticket', 'gone', 'claim', 'host'].includes(e.view);
  return {
    title: e.view === 'gone' ? rc.w('event.linkGone') : e.view === 'claim' ? `${rc.w('event.wait.offerTitle')} · ${str(g.title)}` : e.view === 'host' ? `${rc.w('event.host.title')} · ${str(g.title)}` : own ? `${rc.w(e.view === 'order' ? 'event.yourPlaces' : 'event.onePlace')} · ${str(g.title)}` : str(g.title),
    description: own ? '' : str(g.summary).trim(),
    own,
    ld: own || !e.ld ? null : e.ld,
  };
}

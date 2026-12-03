// An event's own pages on the campaign's website (EVENTS spec 4.9, Part B;
// drawn by shared/site/components/event.js):
//
//   GET  /events/<slug>          the event page and its booking form
//   GET  /events/<slug>/tickets  the same page (the form's own address)
//   GET  /events/<slug>.ics      the event as a calendar file
//   GET  /events/<slug>/thanks   back from paying (Part C): "your tickets are
//                                on their way" — never the order's code
//   GET  /t/<order code>         the buyer's places: each one's QR and short
//                                code, naming guests, "Can't come?"
//   POST /t/<order code>         do=rename (ticket, name) | do=cancel
//                                (ticket: an id or 'all'); 303 back with ?done=
//                                A paid order's "Can't come" is a request to
//                                the desk for a refund (done=asked): the desk
//                                refunds (Part C), never the page itself.
//   GET  /k/<ticket code>        one place: its QR and short code, nothing else
//
// Only on the main site, and only while Events are on (the workspace's
// gatherings switch) with a published, live event: otherwise each answers
// exactly what it did before (the site's 404, or its old-path redirect), so
// with the switch off nothing here can be told apart from a site without it.
//
// The codes are 22 URL-safe characters kept only hashed (gatherings/codes.js):
// a ticket's code is derived from the order's (seatCode), so the order's page
// can draw every place's QR. /t and /k are never kept, never indexed and send
// no referrer. A house party's address and an online event's link show only
// on /t and /k: the holder has a place.
import { randomBytes, randomUUID } from 'node:crypto';
import { googleLink, outlookLink, icsCalendar, whenWords } from '@base-win/shared/ics';
import { fmtIn } from '@base-win/shared/dayparts';
import { whereWords } from '@base-win/shared/shiftkinds';
import { qrSvgPath } from '../../lib/qr.js';
import { DEFAULT_TZ } from '../../lib/org.js';
import { runAction } from '../../lib/events.js';
import { isOn as eventsOn, isPaidOn } from '../gatherings/switch.js';
import { seatPrice, seatFmv, contributionPer, dollars } from '../gatherings/sums.js';
import { TICKET_DECLARATION } from '../../../shared/site/wording.js';
import { gatheringOf, GATHERING_COLS, ADDON_TAKEN } from '../gatherings/issue.js';
import { seatsHeld, typeUnits } from '../gatherings/capacity.js';
import { freeTables } from '../gatherings/seating.js';
import { seatCode, calCode, hashToken, CODE_RE } from '../gatherings/codes.js';
import { eventEntry } from '../gatherings/email.js';
import { actions as gatheringActions } from '../gatherings/actions.js';
import { W as GW } from '../gatherings/words.js';
import { siteWords } from './from-preset.js';
import { cacheClear } from './cache.js';
import { calendarHeaders } from './calendar.js';
import { offerOf, claimFree, giveUp, lockOffer } from '../gatherings/waitlist.js';
import { claimCheckout } from '../gatherings/money.js';
import { openCheckout } from './payments.js';
import { runJobsSoon } from '../../lib/jobs.js';
import { hostByCode, hostList } from '../gatherings/hosts.js';
import { checkin } from '../gatherings/door.js';

const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,58})[a-z0-9]$/;
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LEFT_SHOWN = 20; // "N left" once this few remain
const tzOf = (ws) => ws.settings?.tz || DEFAULT_TZ;
const ms = (t) => new Date(t).getTime();

// The live, published event at a slug, or null.
const bySlug = async (db, ws, slug) => {
  if (!SLUG.test(slug) || UUID_SHAPE.test(slug)) return null;
  return (await db.query(
    `select ${GATHERING_COLS} from gatherings g join shifts s on s.id = g.shift_id
      where g.workspace_id = $1 and g.slug = $2 and g.deleted_at is null and g.published_at is not null and s.deleted_at is null`,
    [ws.id, slug],
  )).rows[0] || null;
};

// Each kind of place on sale, with what is left and whether it is on sale
// now. Priced kinds only while paid tickets are on (their own switch, Part
// C): off, the page is exactly the free one.
const typesOf = async (db, ws, g, now, paid = false) => {
  const rows = (await db.query(
    `select * from ticket_types where workspace_id = $1 and gathering_id = $2 and stopped_at is null and not walk_in
        and (price_cents = 0 or $3::boolean)
      order by sort, created_at, id`, [ws.id, g.id, paid],
  )).rows;
  const room = g.capacity ? Math.max(0, g.capacity - await seatsHeld(db, ws.id, g.id)) : null;
  const out = [];
  for (const t of rows) {
    const per = Math.max(1, t.seats_per || 1);
    const qLeft = t.quantity != null ? Math.max(0, t.quantity - await typeUnits(db, ws.id, t.id)) : null;
    const byRoom = room != null ? Math.floor(room / per) : null;
    // A table plan: a table of N takes a free table that seats N (seating.js).
    const byTables = g.seating && per > 1 ? await freeTables(db, ws.id, g.id, per) : null;
    const left = [qLeft, byRoom, byTables].filter((n) => n != null).reduce((a, b) => Math.min(a, b), Infinity);
    const state = t.sales_start_at && ms(t.sales_start_at) > now ? 'notYet'
      : ms(t.sales_end_at || g.starts_at) <= now ? 'over' : 'open';
    const max = Math.max(0, Math.min(t.max_per_order || 10, left === Infinity ? 50 : left));
    out.push({
      id: t.id, name: t.name, perks: t.perks || '', seats: per, state, max, maxAsked: t.max_per_order || 10,
      soldOut: left === 0, left: left !== Infinity && left <= LEFT_SHOWN ? left : null,
      ...(seatPrice(t) > 0 ? {
        price: seatPrice(t), priceWords: dollars(seatPrice(t)),
        fmvWords: dollars(seatFmv(t)), giftWords: contributionPer(t) > 0 ? dollars(contributionPer(t)) : null,
        ...(t.member_price_cents != null ? { memberWords: t.member_price_cents > 0 ? dollars(t.member_price_cents) : null, memberFree: Number(t.member_price_cents) === 0 } : {}),
      } : {}),
    });
  }
  // Extras (parking, an extra dinner): free ones always, priced ones with paid on.
  const addons = (await db.query(
    `select a.*, ${ADDON_TAKEN} as taken from ticket_addons a where a.workspace_id = $1 and a.gathering_id = $2 and a.stopped_at is null
        and (a.price_cents = 0 or $3::boolean) order by a.sort, a.created_at, a.id`, [ws.id, g.id, paid],
  )).rows.map((a) => {
    const left = a.quantity != null ? Math.max(0, a.quantity - Number(a.taken)) : null;
    return {
      id: a.id, name: a.name, max: Math.max(0, Math.min(a.max_per_order, left ?? 50)), soldOut: left === 0,
      ...(seatPrice(a) > 0 ? { priceWords: dollars(seatPrice(a)) } : {}),
    };
  });
  // A box for a code, when the event has one live (paid places only).
  const codes = paid && Boolean((await db.query(
    'select 1 from ticket_promos where workspace_id = $1 and gathering_id = $2 and stopped_at is null and (ends_at is null or ends_at > now()) limit 1', [ws.id, g.id],
  )).rows[0]);
  return { types: out, room, addons, codes };
};

const mapOf = (where) => (where ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(where)}` : null);

// The event's facts as the pages draw them. booked: the viewer holds a place.
const factsOf = (g, { tz, booked, pageUrl, icsUrl }) => {
  const showPlace = booked || !g.address_after_booking;
  const where = showPlace && g.location ? whereWords(g.location) : '';
  const forCal = { ...g, online_url: booked ? g.online_url : null };
  const entry = eventEntry(forCal, { url: pageUrl, showPlace, tz });
  return {
    id: g.id, title: g.title, slug: g.slug, summary: g.summary || '', description: g.description || '',
    date: whenWords(g.starts_at, g.ends_at, tz), time: '',
    where, map: mapOf(where), placeLater: !showPlace && Boolean(g.location),
    online: g.type === 'online' || Boolean(g.online_url),
    onlineUrl: booked ? g.online_url || null : null,
    cancelled: Boolean(g.cancelled_at), over: ms(g.ends_at || g.starts_at) < Date.now(),
    cal: { ics: icsUrl, google: googleLink(entry), outlook: outlookLink(entry) },
  };
};

// schema.org Event markup for the public page (never the address of a house
// party, never an online link).
const ldOf = (g, f, { url, org, types }) => ({
  '@context': 'https://schema.org',
  '@type': 'Event',
  name: g.title,
  startDate: new Date(g.starts_at).toISOString(),
  ...(g.ends_at ? { endDate: new Date(g.ends_at).toISOString() } : {}),
  eventStatus: g.cancelled_at ? 'https://schema.org/EventCancelled' : 'https://schema.org/EventScheduled',
  eventAttendanceMode: !g.online_url && g.type !== 'online' ? 'https://schema.org/OfflineEventAttendanceMode'
    : g.location ? 'https://schema.org/MixedEventAttendanceMode' : 'https://schema.org/OnlineEventAttendanceMode',
  ...(f.where ? { location: { '@type': 'Place', name: f.where, address: f.where } }
    : !g.location && (g.online_url || g.type === 'online') ? { location: { '@type': 'VirtualLocation', url } } : {}),
  ...(g.summary ? { description: g.summary } : {}),
  url,
  organizer: { '@type': 'Organization', name: org },
  ...(types.length ? {
    offers: types.map((t) => ({
      '@type': 'Offer', name: t.name, price: (t.price || 0) / 100, priceCurrency: 'CAD', url,
      availability: t.soldOut ? 'https://schema.org/SoldOut' : t.state === 'notYet' ? 'https://schema.org/PreOrder' : 'https://schema.org/InStock',
    })),
  } : {}),
});

// After a plain post (forms.js): the box it points at and its words.
const errorOf = (c) => {
  const field = String(c.req.query('error') || '');
  if (!/^[a-z_]{1,40}$/.test(field) && !/^qty_[0-9a-f-]{36}$/.test(field)) return null;
  const words = siteWords();
  const key = field.startsWith('qty_') ? 'event.err.qty' : `event.err.${field}`;
  return { field, message: words[key] || words['form.error'] || 'Please check the form and try again' };
};

// A redirect from /t: the same headers as the page (draw's own: true).
const ownHeaders = (c) => {
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Robots-Tag', 'noindex, nofollow');
};

// Look an order or a ticket up by its code: null unless Events are on.
const orderOf = async (db, ws, code) => {
  if (!CODE_RE.test(code)) return null;
  return (await db.query(
    `select o.id, o.gathering_id, o.person_id, o.status, o.total_cents, p.name as buyer_name
       from ticket_orders o left join persons p on p.id = o.person_id and p.deleted_at is null
      where o.workspace_id = $1 and o.code_hash = $2`, [ws.id, hashToken(code)],
  )).rows[0] || null;
};

const seatName = (t, buyerName) => t.attendee_name || t.person_name || GW.guestOf(buyerName);

// deps: the site app's own (public.js): route, draw, notFound.
export const eventPages = (app, { route, draw, notFound }) => {
  const live = async (c) => {
    const site = c.get('site');
    if (site.micro || !(await eventsOn(site.db, site.ws.id))) return null;
    return site;
  };

  const eventPage = async (c, slug, thanks = false) => {
    const site = await live(c);
    if (!site) return null;
    const g = await bySlug(site.db, site.ws, slug);
    if (!g) return null;
    const paid = await isPaidOn(site.db, site.ws.id);
    if (thanks && !paid) return null;
    const tz = tzOf(site.ws);
    const pageUrl = `${site.address}${site.root}/events/${g.slug}`;
    const facts = factsOf(g, { tz, booked: false, pageUrl, icsUrl: `${site.root}/events/${g.slug}.ics` });
    const { types, room, addons, codes } = await typesOf(site.db, site.ws, g, Date.now(), paid);
    const open = types.filter((t) => t.state === 'open' && !t.soldOut && t.max > 0);
    // One kind of single free place: "How many places? You and your guests".
    const rsvp = types.length === 1 && types[0].seats === 1 && open.length === 1 && !types[0].price
      ? { id: types[0].id, max: Math.max(1, Math.min(1 + (g.max_guests || 0), types[0].max)) } : null;
    const sent = ['tickets', 'waitlist', 'gaveup'].includes(c.req.query('sent')) || thanks;
    // Full, with a waiting list (Part D): the kinds that can't be booked now
    // and could be, once a place frees.
    const waitFor = g.waitlist && !g.cancelled_at && ms(g.starts_at) > Date.now()
      ? types.filter((t) => (t.soldOut || room === 0) && t.state === 'open').map((t) => ({ id: t.id, name: t.name, seats: t.seats, max: types.length === 1 && t.seats === 1 && !t.price ? 1 + (g.max_guests || 0) : Math.max(1, Math.min(10, Number(t.maxAsked) || 10)) }))
      : [];
    const pays = open.some((t) => t.price > 0);
    const ev = {
      view: 'page',
      key: randomBytes(12).toString('base64url'),
      g: {
        ...facts, types, rsvp, askNeeds: Boolean(g.ask_needs),
        full: room === 0, spotsLeft: rsvp && room != null && room <= LEFT_SHOWN ? room : null,
        ...(pays ? { pays: true, declaration: open.some((t) => t.giftWords) ? TICKET_DECLARATION : null } : {}),
        addons: addons.filter((a) => !a.soldOut && a.max > 0), codes,
        ...(waitFor.length ? { waitFor } : {}),
      },
      sent,
      ...(c.req.query('sent') === 'waitlist' ? { waiting: true } : {}),
      ...(c.req.query('sent') === 'gaveup' ? { gaveUp: true } : {}),
      ...(thanks ? { paidSent: true } : {}),
      ...(paid && c.req.query('cancelled') === 'tickets' ? { notPaid: true } : {}),
      error: sent ? null : errorOf(c),
      ld: ldOf(g, facts, { url: pageUrl, org: site.ws.name, types }),
    };
    return draw(c, site, { kind: 'event', event: ev, key: null, store: true });
  };

  // /events/<slug>.ics: the event alone (its address only when anyone may see it).
  app.get(route('/events/:file{[a-z0-9-]+\\.ics}'), async (c, next) => {
    const site = await live(c);
    const g = site ? await bySlug(site.db, site.ws, c.req.param('file').slice(0, -4)) : null;
    if (!g) return next();
    const tz = tzOf(site.ws);
    const pageUrl = `${site.address}${site.root}/events/${g.slug}`;
    const body = icsCalendar({ name: site.ws.name, events: [eventEntry({ ...g, online_url: null }, { url: pageUrl, showPlace: !g.address_after_booking, tz })] });
    return c.body(body, 200, calendarHeaders(`${g.slug}.ics`, site.mirror));
  });
  app.get(route('/events/:slug'), async (c, next) => (await eventPage(c, c.req.param('slug'))) || next());
  app.get(route('/events/:slug/tickets'), async (c, next) => (await eventPage(c, c.req.param('slug'))) || next());
  // Back from paying: the tickets come by email once Stripe says it's paid.
  app.get(route('/events/:slug/thanks'), async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    return (await eventPage(c, c.req.param('slug'), true)) || next();
  });

  // ── The waiting list's offer (Part D, gatherings/waitlist.js) ──
  // /events/<slug>/claim/<code>: places held for someone waiting, until a
  // time. Claim them (free: theirs at once, the email follows; paid: to
  // payment), or give them up for the next person.
  const claimPage = async (c, site, g, w, { error = null } = {}) => {
    const tz = tzOf(site.ws);
    const pageUrl = `${site.address}${site.root}/events/${g.slug}`;
    const order = (await site.db.query('select total_cents, contribution_cents, fmv_cents from ticket_orders where id = $1', [w.order_id])).rows[0] || {};
    const type = (await site.db.query('select name, seats_per from ticket_types where id = $1', [w.type_id])).rows[0] || {};
    const ev = {
      view: 'claim',
      g: factsOf(g, { tz, booked: false, pageUrl, icsUrl: `${site.root}/events/${g.slug}.ics` }),
      offer: {
        action: `${site.root}/events/${g.slug}/claim/${c.req.param('code')}`,
        until: fmtIn(w.offered_until, tz, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
        places: Number(w.units) * Math.max(1, type.seats_per || 1), kind: type.name || '',
        ...(Number(order.total_cents) > 0 ? {
          paid: true, totalWords: dollars(order.total_cents),
          declaration: Number(order.contribution_cents) > 0 ? TICKET_DECLARATION : null,
        } : {}),
      },
      error,
    };
    return draw(c, site, { kind: 'event', event: ev, key: null, own: true });
  };
  const offerFor = async (c) => {
    const site = await live(c);
    if (!site) return {};
    const g = await bySlug(site.db, site.ws, c.req.param('slug'));
    const code = c.req.param('code');
    const w = g && CODE_RE.test(code) ? await offerOf(site.db, site.ws.id, code) : null;
    const ok = w && w.gathering_id === g.id && w.status === 'offered' && ms(w.offered_until) > Date.now() && !g.cancelled_at;
    return { site, g, w: ok ? w : null };
  };
  app.get(route('/events/:slug/claim/:code'), async (c, next) => {
    const { site, g, w } = await offerFor(c);
    if (!site) return next();
    ownHeaders(c);
    if (!g || !w) return draw(c, site, { kind: 'event', event: { view: 'gone' }, key: null, own: true, status: 404 });
    return claimPage(c, site, g, w);
  });
  app.post(route('/events/:slug/claim/:code'), async (c, next) => {
    const { site, g, w } = await offerFor(c);
    if (!site) return next();
    if (c.req.header('sec-fetch-site') === 'cross-site') return c.text('forms are sent from the site itself', 403);
    ownHeaders(c);
    if (!g || !w) return draw(c, site, { kind: 'event', event: { view: 'gone' }, key: null, own: true, status: 404 });
    const body = await c.req.parseBody().catch(() => ({}));
    const base = `${site.address}${site.root}`;
    const pageUrl = `${base}/events/${g.slug}`;
    const ws = site.ws.id;
    if (String(body.do) === 'giveup') {
      await runAction(site.db, { workspaceId: ws, actorId: null, action: 'gathering.waitlist.giveUp' }, async (tx, emit) => { await giveUp(tx, emit, ws, w); });
      cacheClear(ws);
      runJobsSoon();
      return c.redirect(`${site.root}/events/${g.slug}?sent=gaveup`, 303);
    }
    const order = (await site.db.query('select * from ticket_orders where id = $1 and workspace_id = $2', [w.order_id, ws])).rows[0];
    if (Number(order?.total_cents) > 0) {
      if (!(await isPaidOn(site.db, ws))) return draw(c, site, { kind: 'event', event: { view: 'gone' }, key: null, own: true, status: 404 });
      if (Number(order.contribution_cents) > 0 && !['on', 'true', '1', 'yes'].includes(String(body.declaration || ''))) return claimPage(c, site, g, w, { error: { field: 'declaration', message: siteWords()['event.err.declaration'] } });
      const person = (await site.db.query('select email from persons where id = $1', [w.person_id])).rows[0];
      let made;
      try {
        ({ result: made } = await runAction(site.db, { workspaceId: ws, actorId: null, action: 'gathering.waitlist.claim' }, async (tx, emit) => {
          await lockOffer(tx, ws, w.id);
          const sys = { workspaceId: ws, workspace: site.ws, user: null, role: null, perms: null };
          const r = await claimCheckout(tx, sys, emit, {
            order, g, personId: w.person_id, email: person?.email || '', base,
            declaration: Number(order.contribution_cents) > 0 ? TICKET_DECLARATION : null,
            successUrl: `${pageUrl}/thanks?s={CHECKOUT_SESSION_ID}`, cancelUrl: `${pageUrl}?cancelled=tickets`,
          });
          await tx.query(`update ticket_waitlist set status = 'claimed', code_hash = null, updated_at = now() where id = $1 and workspace_id = $2`, [w.id, ws]);
          emit('ticket_waitlist', w.id, 'update', { status: 'claimed', paying: true });
          return r;
        }));
        const { url } = await openCheckout(site.db, { workspaceId: ws, workspace: site.ws, user: null, role: null, perms: null }, made.checkoutId, { action: 'gathering.waitlist.claim' });
        return c.redirect(url, 303);
      } catch (e) {
        if (!(e.status >= 400 && e.status < 600)) throw e;
        if (e.gone) return draw(c, site, { kind: 'event', event: { view: 'gone' }, key: null, own: true, status: 404 });
        return claimPage(c, site, g, w, { error: { field: 'form', message: e.message } });
      }
    }
    try {
      await runAction(site.db, { workspaceId: ws, actorId: null, action: 'gathering.waitlist.claim' }, async (tx, emit) => claimFree(tx, emit, ws, w, { base }));
    } catch (e) {
      if (!(e.status >= 400 && e.status < 500)) throw e;
      return draw(c, site, { kind: 'event', event: { view: 'gone' }, key: null, own: true, status: 404 });
    }
    cacheClear(ws);
    runJobsSoon();
    return c.redirect(`${site.root}/events/${g.slug}?sent=tickets`, 303);
  });

  // The buyer's own calendar link (Part D): /t/<calendar code>.ics — the
  // event as it stands (a new time, a cancellation), with the place and the
  // online link, as the holder sees them. Its own code: a calendar app that
  // keeps it can read the event and nothing else.
  app.get(route('/t/:file{[A-Za-z0-9_-]{22}\\.ics}'), async (c, next) => {
    const site = await live(c);
    if (!site) return next();
    const code = c.req.param('file').slice(0, -4);
    const o = (await site.db.query('select id, gathering_id, status from ticket_orders where workspace_id = $1 and cal_hash = $2', [site.ws.id, hashToken(code)])).rows[0];
    const g = o ? await gatheringOf(site.db, site.ws.id, o.gathering_id) : null;
    if (!o || !g || g.shift_deleted_at) return next();
    const tz = tzOf(site.ws);
    const pageUrl = g.slug && g.published_at ? `${site.address}${site.root}/events/${g.slug}` : null;
    const gone = Boolean(g.cancelled_at) || ['cancelled', 'refunded', 'released', 'over_limit'].includes(o.status);
    const entry = { ...eventEntry(g, { url: pageUrl, showPlace: true, tz }), ...(gone ? { status: 'CANCELLED' } : {}) };
    const body = icsCalendar({ name: site.ws.name, events: [entry] });
    ownHeaders(c);
    return c.body(body, 200, { ...calendarHeaders(`${g.slug || 'event'}.ics`, site.mirror), 'Cache-Control': 'no-store' });
  });

  // ── A house party's host (Part D, gatherings/hosts.js) ──
  // /h/<code>: their own party's guest list — names, places, arrived — and
  // nothing else: add a guest, give up a guest's free places, check one in.
  const hostPage = async (c, site, code, found, done = null, error = null) => {
    const { g } = found;
    const tz = tzOf(site.ws);
    const list = await hostList(site.db, site.ws.id, g.id);
    const places = list.reduce((n, o) => n + o.places.length, 0);
    const arrived = list.reduce((n, o) => n + o.places.filter((p) => p.in).length, 0);
    const ev = {
      view: 'host',
      g: factsOf(g, { tz, booked: true, pageUrl: null, icsUrl: null }),
      host: {
        action: `${site.root}/h/${code}`, list, places, arrived, done, error,
        room: g.capacity ? Math.max(0, g.capacity - await seatsHeld(site.db, site.ws.id, g.id)) : null,
        open: !g.cancelled_at && ms(g.ends_at || g.starts_at) > Date.now() - 12 * 3600000,
      },
    };
    return draw(c, site, { kind: 'event', event: ev, key: null, own: true });
  };
  app.get(route('/h/:code'), async (c, next) => {
    const site = await live(c);
    if (!site) return next();
    ownHeaders(c);
    const code = c.req.param('code');
    const found = await hostByCode(site.db, site.ws.id, code);
    if (!found) return draw(c, site, { kind: 'event', event: { view: 'gone' }, key: null, own: true, status: 404 });
    const done = ['added', 'cancelled', 'in'].includes(c.req.query('done')) ? c.req.query('done') : null;
    return hostPage(c, site, code, found, done);
  });
  app.post(route('/h/:code'), async (c, next) => {
    const site = await live(c);
    if (!site) return next();
    if (c.req.header('sec-fetch-site') === 'cross-site') return c.text('forms are sent from the site itself', 403);
    ownHeaders(c);
    const code = c.req.param('code');
    const found = await hostByCode(site.db, site.ws.id, code);
    if (!found) return draw(c, site, { kind: 'event', event: { view: 'gone' }, key: null, own: true, status: 404 });
    const { g } = found;
    const ws = site.ws.id;
    const body = await c.req.parseBody().catch(() => ({}));
    const what = String(body.do || '');
    const ctx = { workspaceId: ws, workspace: site.ws, user: null, role: null, perms: null };
    let done = null;
    try {
      await runAction(site.db, { workspaceId: ws, actorId: null, action: `gathering.host.${what === 'add' ? 'add' : what === 'in' ? 'checkin' : 'cancel'}` }, async (tx, emit0) => {
        const emit = (type, id, op, payload = {}) => emit0(type, id, op, { ...payload, by: 'host' });
        if (what === 'add') {
          const name = String(body.name || '').trim().replace(/\s+/g, ' ').slice(0, 200);
          const units = Math.max(1, Math.min(10, Number.parseInt(String(body.places || '1'), 10) || 1));
          if (!name) throw Object.assign(new Error(siteWords()['event.host.needName']), { status: 400 });
          await gatheringActions['ticket.order.free'].handler(tx, ctx, { gathering_id: g.id, units, name, attendees: [] }, emit);
          done = 'added';
        } else if (what === 'cancel' && UUID_SHAPE.test(String(body.order || ''))) {
          const o = (await tx.query('select id, total_cents from ticket_orders where id = $1 and workspace_id = $2 and gathering_id = $3', [String(body.order), ws, g.id])).rows[0];
          if (!o || Number(o.total_cents) > 0) return;
          await gatheringActions['ticket.order.cancel'].handler(tx, ctx, { order_id: o.id }, emit);
          done = 'cancelled';
        } else if (what === 'in' && UUID_SHAPE.test(String(body.ticket || ''))) {
          const t = (await tx.query('select id, status, gathering_id from tickets where id = $1 and workspace_id = $2 and gathering_id = $3 for update', [String(body.ticket), ws, g.id])).rows[0];
          if (!t || t.status !== 'issued') return;
          await checkin(tx, ctx, emit, g, t, { clientId: null, clientAt: null });
          done = 'in';
        }
      });
    } catch (e) {
      if (!(e.status >= 400 && e.status < 500)) throw e;
      return hostPage(c, site, code, found, null, e.message);
    }
    if (done) cacheClear(ws);
    return c.redirect(`${site.root}/h/${code}${done ? `?done=${done}` : ''}`, 303);
  });

  // The buyer's page.
  const orderPage = async (c, site, code, done = null) => {
    const o = await orderOf(site.db, site.ws, code);
    const g = o ? await gatheringOf(site.db, site.ws.id, o.gathering_id) : null;
    if (!o || !g || g.shift_deleted_at) return draw(c, site, { kind: 'event', event: { view: 'gone' }, key: null, own: true, status: 404 });
    const tz = tzOf(site.ws);
    const base = `${site.address}${site.root}`;
    const seats = (await site.db.query(
      `select t.id, t.status, t.short_code, t.person_id, t.attendee_name, tp.name as person_name, tb.name as table_name
         from tickets t left join persons tp on tp.id = t.person_id and tp.deleted_at is null
         left join gathering_tables tb on tb.id = t.table_id and tb.deleted_at is null
        where t.order_id = $1 and t.workspace_id = $2 and t.status <> 'held'
        order by coalesce(t.person_id = $3, false) desc, t.created_at, t.id`, [o.id, site.ws.id, o.person_id],
    )).rows.map((t) => {
      const url = `${base}/k/${seatCode(code, t.id)}`;
      return {
        id: t.id, name: seatName(t, o.buyer_name), own: Boolean(o.person_id && t.person_id === o.person_id),
        guest: !t.attendee_name && !t.person_id, code: t.short_code, status: t.status, url, qr: qrSvgPath(url),
        ...(t.table_name ? { table: t.table_name } : {}),
      };
    });
    const extras = (await site.db.query(
      `select a.name, sum(oa.qty)::int as qty from ticket_order_addons oa join ticket_addons a on a.id = oa.addon_id
        where oa.order_id = $1 and oa.workspace_id = $2 group by a.name, a.sort order by a.sort, a.name`, [o.id, site.ws.id],
    )).rows;
    const until = g.guests_due_at || g.starts_at;
    const ev = {
      view: 'order',
      g: factsOf(g, { tz, booked: true, pageUrl: g.slug && g.published_at ? `${base}/events/${g.slug}` : null, icsUrl: g.slug && g.published_at ? `${site.root}/events/${g.slug}.ics` : null }),
      order: {
        action: `${site.root}/t/${code}`, seats, done,
        renameUntil: fmtIn(until, tz, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
        canRename: !g.cancelled_at && ms(until) > Date.now(),
        paid: Number(o.total_cents) > 0,
        extras,
        // Their own calendar link: this booking's event, kept up to date.
        myCal: `${site.root}/t/${calCode(code)}.ics`,
      },
    };
    return draw(c, site, { kind: 'event', event: ev, key: null, own: true });
  };

  app.get(route('/t/:code'), async (c, next) => {
    const site = await live(c);
    if (!site) return next();
    const done = ['renamed', 'cancelled', 'asked'].includes(c.req.query('done')) ? c.req.query('done') : null;
    return orderPage(c, site, c.req.param('code'), done);
  });

  // Naming a guest, or giving places up: the buyer's own, through the
  // desk's own actions (their rules: a place still to be used, the event
  // live), as one write with no one signed in.
  app.post(route('/t/:code'), async (c, next) => {
    const site = await live(c);
    if (!site) return next();
    if (c.req.header('sec-fetch-site') === 'cross-site') return c.text('forms are sent from the site itself', 403);
    const code = c.req.param('code');
    const o = await orderOf(site.db, site.ws, code);
    if (!o) return orderPage(c, site, code);
    const body = await c.req.parseBody().catch(() => ({}));
    const what = String(body.do || '');
    const ticket = String(body.ticket || '');
    const ctx = { workspaceId: site.ws.id, workspace: site.ws, user: null, role: null, perms: null };
    const mine = async (tx) => (await tx.query(
      `select id, person_id, status from tickets where id = $1 and order_id = $2 and workspace_id = $3`, [ticket, o.id, site.ws.id],
    )).rows[0] || null;
    let done = null;
    try {
      await runAction(site.db, { workspaceId: site.ws.id, actorId: null, action: `ticket.buyer.${what === 'rename' ? 'rename' : 'cancel'}` }, async (tx, emit) => {
        if (what === 'rename' && UUID_SHAPE.test(ticket)) {
          const t = await mine(tx);
          const name = String(body.name || '').trim().replace(/\s+/g, ' ').slice(0, 200);
          // Their own place stays theirs; a guest's takes the name they type.
          if (!t || !name || (o.person_id && t.person_id === o.person_id)) return;
          const g = await gatheringOf(tx, site.ws.id, o.gathering_id);
          if (!g || g.cancelled_at || ms(g.guests_due_at || g.starts_at) <= Date.now()) return;
          await gatheringActions['ticket.attendee.set'].handler(tx, ctx, { ticket_id: t.id, buyer: false, name }, emit);
          done = 'renamed';
        } else if (what === 'cancel' && Number(o.total_cents) > 0) {
          // Paid for: the desk decides on the refund. One request per order (its
          // id is the request's client_id).
          if (!o.person_id || !['paid', 'partly_refunded'].includes(o.status)) return;
          const g = await gatheringOf(tx, site.ws.id, o.gathering_id);
          const note = GW.refundRequest(g?.title || '');
          const id = randomUUID();
          const made = (await tx.query(
            `insert into door_requests (id, workspace_id, person_id, kind, note, asked_by, client_id) values ($1, $2, $3, 'other', $4, null, $5)
             on conflict do nothing returning id`, [id, site.ws.id, o.person_id, note, o.id],
          )).rows[0];
          if (made) emit('door_request', id, 'create', { id, person_id: o.person_id, kind: 'other', note, from: 'website' });
          done = 'asked';
        } else if (what === 'cancel' && ticket === 'all') {
          await gatheringActions['ticket.order.cancel'].handler(tx, ctx, { order_id: o.id }, emit);
          done = 'cancelled';
        } else if (what === 'cancel' && UUID_SHAPE.test(ticket)) {
          const t = await mine(tx);
          if (!t || t.status !== 'issued') return;
          await gatheringActions['ticket.cancel'].handler(tx, ctx, { ticket_id: t.id }, emit);
          done = 'cancelled';
        }
      });
    } catch (e) {
      if (!(e.status >= 400 && e.status < 500)) throw e;
    }
    if (done) cacheClear(site.ws.id);
    ownHeaders(c);
    return c.redirect(`${site.root}/t/${code}${done ? `?done=${done}` : ''}`, 303);
  });

  // One place.
  app.get(route('/k/:code'), async (c, next) => {
    const site = await live(c);
    if (!site) return next();
    const code = c.req.param('code');
    const t = CODE_RE.test(code) ? (await site.db.query(
      `select t.id, t.status, t.short_code, t.attendee_name, t.gathering_id, tp.name as person_name, bp.name as buyer_name, tb.name as table_name
         from tickets t left join persons tp on tp.id = t.person_id and tp.deleted_at is null
         left join gathering_tables tb on tb.id = t.table_id and tb.deleted_at is null
         join ticket_orders o on o.id = t.order_id left join persons bp on bp.id = o.person_id and bp.deleted_at is null
        where t.workspace_id = $1 and t.code_hash = $2 and t.status <> 'held'`, [site.ws.id, hashToken(code)],
    )).rows[0] : null;
    const g = t ? await gatheringOf(site.db, site.ws.id, t.gathering_id) : null;
    if (!t || !g || g.shift_deleted_at) return draw(c, site, { kind: 'event', event: { view: 'gone' }, key: null, own: true, status: 404 });
    const base = `${site.address}${site.root}`;
    const url = `${base}/k/${code}`;
    const ev = {
      view: 'ticket',
      g: factsOf(g, { tz: tzOf(site.ws), booked: true, pageUrl: g.slug && g.published_at ? `${base}/events/${g.slug}` : null, icsUrl: g.slug && g.published_at ? `${site.root}/events/${g.slug}.ics` : null }),
      ticket: { name: seatName(t, t.buyer_name), code: t.short_code, qr: qrSvgPath(url), status: t.status, ...(t.table_name ? { table: t.table_name } : {}) },
    };
    return draw(c, site, { kind: 'event', event: ev, key: null, own: true });
  });
};

// POST {site}/api/forms/:kind — every website form, the same way (SITE.md
// "Public forms"): JSON from the islands, or a plain form post (no
// JavaScript: a 303 back to the page). Each kind reads exactly the fields
// SITE.md lists; an email or a phone is required for every kind, an email
// for the newsletter, join and donate.
//
//   200 { ok: true }                     done (also for a retry with the same
//                                        client_key, and for the honeypot)
//   200 { ok: true, ref_code }           done (not join, donate): for someone
//                                        this form added, their own code for
//                                        the share sheet; for anyone else, a
//                                        code that is nobody's (the answer
//                                        never tells who is on file)
//   200 { ok: true, checkout_url }       join, donate: off to pay
//   400 { error, field }                 what to fix, in plain words (every
//                                        refusal, the payments' too)
//   403 { error }                        posted from another site
//   429 { error }                        too many from one address
//   503 { error }                        online payments aren't set up, or
//                                        Stripe didn't answer (a retry with
//                                        the same client_key finishes it)
// A plain post gets 303 to the page with ?sent=<kind>#m-<module_id>, or
// ?error=<field>#m-<module_id> (field 'busy' for too many, 'payments' when
// payments aren't set up), or to the checkout.
//
// One runAction('site.form.<kind>') records it all: the person (matched or
// added, people.js), a site_actions row (event site_action/create, the hook
// for the rest of base.win), the consent (consent.js), the tags ("Website:
// <kind>"; "Signed: <title>" for a petition or pledge — the money forms
// leave none: who gave or joined is the desk's to see, never a volunteer's),
// "Brought in by" for someone new who came through a referral link, and what
// the kind asks for:
//   petition, pledge   the signature (a person counts once)
//   volunteer          a "Wants to volunteer" request for the desk, with the
//                      roles, when they're free and their note
//   rsvp               a spot on the public shift, through the app's own
//                      booking (room is checked; someone who couldn't make it
//                      before is booked again) — or, for a shift that is an
//                      event's page while events are on (ext/gatherings), a
//                      free ticket order: theirs, and one unnamed seat for
//                      each guest they bring (guests, at most the event's
//                      max_guests); their needs when the event asks
//   tickets            an event page's booking form (ext/gatherings, only
//                      while Events are on; 404 otherwise): one free order
//                      of the types and how many of each (qty_<type id>),
//                      the buyer's seat first; their needs when the event
//                      asks. Kept as an RSVP (kind 'rsvp', the tag "Website:
//                      rsvp"), and the ticket email is queued with it
//                      (gatherings/email.js). A paid type answers 404
//                      unless paid tickets are on (Part C): then an order
//                      with a price is a checkout, like a gift's — the
//                      buyer matched by email only, no tag, kept as kind
//                      'ticket'; the declaration (TICKET_DECLARATION) is
//                      ticked only when part of the price is a
//                      contribution; the seats held while they pay
//                      (gatherings/money.js orderCheckout), the ticket email
//                      sent once the payment lands.
//   contact            a request for the desk with what they wrote (the
//                      intake API's rule) — never their note: a visitor's
//                      words are not the person's own
//   join, donate       the checkout kept (server/ext/payments); join also
//                      keeps their birth date and citizenship on the profile
//                      where it has none
// For join and donate, Stripe is asked for its page only after that write
// has committed (no write ever waits on Stripe), and a second short write
// keeps the page and the answer; until then the action has no answer, so a
// retry — the same client_key, amount and typed details — asks again for
// the same checkout. Stripe refusing the typed email is a 400 on the email.
// Money only ever lands on the same email's record, or on someone new's.
// The answer never says whether someone was on file.
import { createHash } from 'node:crypto';
import { getCookie } from 'hono/cookie';
import { newId, runAction } from '../../lib/events.js';
import { clientIp, makeLimiter } from '../../lib/guard.js';
import { campaignDay } from '../../lib/gifts.js';
import { SLATE_CODES } from '@base-win/shared/canvass';
import { DONATE_DECLARATION, JOIN_DECLARATION } from '../../../shared/site/wording.js';
import { EMAIL_RE, sourceOf } from '../../../shared/site/components/util.js';
import { actions as fieldActions } from '../fields/actions.js';
import { KINDS, consentWording, tagOf } from './shape.js';
import { ensureSite, readSettings, parseJ } from './store.js';
import { takePerson, refCodeFor, personOfCode, broughtInBy, CODE_RE, makeCode } from './people.js';
import { consentFromForm } from './consent.js';
import { paymentsReady, prepareCheckout, retryCheckout, openCheckout } from './payments.js';
import { limitsFor } from './loaders.js';
import { LEGAL_ENGLISH_HASH, legalRow, legalWords, legalSlots } from './legal.js';
import { segHash, translatorFor } from './translate.js';
import { LANG_BY_CODE } from '../../../shared/site/languages.js';
import { fillWords, translateMessage } from '../../../shared/site/ui-words.js';
import { siteWords } from './from-preset.js';
import { preset, brandHas } from '../../lib/preset.js';
import { isOn as eventsOn } from '../gatherings/switch.js';
import { gatheringOf, gatheringOfShift, rsvpType, issueOrder } from '../gatherings/issue.js';
import { queueTicketEmail } from '../gatherings/email.js';
import { W as GW } from '../gatherings/words.js';
import { isPaidOn as ticketsPaidOn } from '../gatherings/switch.js';
import { orderCheckout } from '../gatherings/money.js';
import { ticketMoney, tooSmall } from '../gatherings/sums.js';
import { joinWaitlist, roomNow } from '../gatherings/waitlist.js';
import { promoFor } from '../gatherings/promos.js';
import { TICKET_DECLARATION } from '../../../shared/site/wording.js';

// The Stripe line item in the page's words (ui-words stripe.*) and Stripe's
// own locale for the language.
const stripeWords = (ws, kind, k, lang, w) => {
  const key = kind === 'join' ? (k.term === 1 ? 'stripe.membershipOne' : 'stripe.membership') : k.cadence === 'monthly' ? 'stripe.monthly' : 'stripe.gift';
  return { itemName: w(key, { org: ws.name, term: k.term }), locale: LANG_BY_CODE[lang]?.stripe || 'auto' };
};

// ── A form posted to a translated page (TR decisions 36–38) ──
// The language is the address's (the language app's), never the body's.
// The page named the words it drew: legal_v (the approval it drew from, and
// the legal English of the release that drew it) and, for a petition or
// pledge, statement_v (the statement's version, or en:<hash>). What is kept
// is exactly those words, in that language — or nothing, and "reload".
const shownOn = async (db, site, body, kind) => {
  const { ws, lang } = site;
  const m = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([0-9a-f]{12})$/i.exec(String(one(body.legal_v) || ''));
  if (!m || m[2] !== LEGAL_ENGLISH_HASH) return null;
  const row = await legalRow(db, ws.id, m[1].toLowerCase());
  if (!row || row.lang !== lang) return null;
  const slots = legalSlots(await readSettings(db, ws.id));
  const word = (key) => {
    const w = legalWords(row, lang, key, slots);
    return { text: w.text, lang: w.lang, en: legalWords(null, 'en', key, slots).text };
  };
  const out = { lang, email: word('email'), sms: word('sms'), newsletter: word('newsletter'), donate: word('donate'), join: word('join'), statement: null };
  if (kind === 'petition' || kind === 'pledge') {
    const id = String(one(body.campaign) || '');
    const c = UUID.test(id) ? (await db.query('select statement from site_campaigns where id = $1 and workspace_id = $2 and deleted_at is null', [id, ws.id])).rows[0] : null;
    const st = String(c?.statement || '');
    if (st.trim()) {
      const h = segHash(st);
      const v = String(one(body.statement_v) || '');
      if (v === `en:${h}`) out.statement = { text: st, lang: 'en', v };
      else if (UUID.test(v)) {
        const r = (await db.query(
          'select id, text from site_translation_versions where id = $1 and workspace_id = $2 and lang = $3 and src_hash = $4', [v, ws.id, lang, h],
        )).rows[0];
        if (!r) return null;
        out.statement = { text: r.text, lang, v: r.id };
      } else return null;
    }
  }
  return out;
};

export class FormError extends Error {
  constructor(field, message, status = 400) { super(message); this.field = field; this.status = status; }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const one = (v) => (Array.isArray(v) ? v[0] : v);
const bool = (v) => [true, 1, 'true', 'on', '1', 'yes'].includes(typeof v === 'string' ? v.trim().toLowerCase() : v);
const money = (c) => `$${(c / 100).toLocaleString('en-CA', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

const str = (b, key, max, label) => {
  const raw = one(b[key]);
  if (raw == null || raw === '') return '';
  if (typeof raw !== 'string' && typeof raw !== 'number') throw new FormError(key, `${label}: words, please`);
  const s = String(raw).trim();
  if (s.length > max) throw new FormError(key, `${label} is too long — ${max.toLocaleString('en-CA')} characters at most`);
  return s;
};
const int = (b, key) => {
  const raw = one(b[key]);
  if (raw == null || raw === '') return null;
  const n = Number(String(raw).trim());
  return Number.isInteger(n) ? n : NaN;
};

// The fields every kind has.
const common = (b) => {
  const out = {
    first_name: str(b, 'first_name', 150, 'Your first name'),
    last_name: str(b, 'last_name', 150, 'Your last name'),
    email: str(b, 'email', 320, 'Your email').toLowerCase(),
    phone: str(b, 'phone', 40, 'Your phone number'),
    postal_code: str(b, 'postal_code', 12, 'Your postal code'),
    consent_email: bool(one(b.consent_email)),
    consent_sms: bool(one(b.consent_sms)),
  };
  if (out.email && !EMAIL_RE.test(out.email)) throw new FormError('email', 'That email address doesn’t look right — check it and try again');
  if (out.phone && out.phone.replace(/\D/g, '').length < 7) throw new FormError('phone', 'That phone number doesn’t look right — check it and try again');
  if (!out.email && !out.phone) throw new FormError('email', 'Add your email or your phone number');
  if (out.consent_sms && !out.phone) throw new FormError('phone', 'Add your mobile number to get texts');
  const key = str(b, 'client_key', 64, 'The form’s key');
  const ref = str(b, 'ref', 40, 'The link').toLowerCase();
  const pageId = str(b, 'page_id', 64, 'The page');
  const moduleId = str(b, 'module_id', 64, 'The section');
  const source = str(b, 'source', 60, 'The source').toLowerCase();
  out.client_key = key || null;
  out.ref = CODE_RE.test(ref) ? ref : null;
  out.page_id = UUID.test(pageId) ? pageId.toLowerCase() : null;
  out.module_id = /^[A-Za-z0-9_-]{1,64}$/.test(moduleId) ? moduleId : null;
  out.source = /^[a-z0-9][a-z0-9:_.-]{0,59}$/.test(source) ? source : null;
  return out;
};

// What each kind adds (SITE.md's table).
const ofKind = (kind, b, f, day) => {
  const k = {};
  if (kind === 'newsletter') {
    if (!f.email) throw new FormError('email', 'Add your email to get the newsletter');
    if (!f.consent_email) throw new FormError('consent_email', 'Tick the box to get the newsletter');
  }
  if (kind === 'petition' || kind === 'pledge') {
    const id = str(b, 'campaign', 64, 'The petition');
    if (!UUID.test(id)) throw new FormError('campaign', kind === 'pledge' ? 'Pick a pledge to sign' : 'Pick a petition to sign');
    k.campaign = id.toLowerCase();
    k.comment = str(b, 'comment', 1000, 'Your comment');
  }
  if (kind === 'volunteer') {
    const raw = b.roles ?? b['roles[]'];
    const list = (Array.isArray(raw) ? raw : raw == null || raw === '' ? [] : [raw]);
    if (list.length > 20) throw new FormError('roles', 'Pick at most 20 ways to help');
    k.roles = [...new Set(list.map((r) => {
      if (typeof r !== 'string') throw new FormError('roles', 'Pick from the list');
      const s = r.trim().replace(/\s+/g, ' ');
      if (s.length > 60) throw new FormError('roles', 'Each way to help is 60 characters at most');
      return s;
    }).filter(Boolean))];
    k.availability = str(b, 'availability', 300, 'When you’re free');
    k.note = str(b, 'note', 1000, 'Your note');
  }
  if (kind === 'tickets') {
    const id = str(b, 'gathering_id', 64, 'The event');
    if (!UUID.test(id)) throw new FormError('gathering_id', 'Pick an event');
    k.gathering_id = id.toLowerCase();
    k.lines = [];
    for (const key of Object.keys(b)) {
      const m = /^qty_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(key);
      if (!m) continue;
      const n = int(b, key);
      if (n == null || n === 0) continue;
      if (Number.isNaN(n) || n < 0 || n > 50) throw new FormError(key, 'Pick how many');
      k.lines.push({ type_id: m[1].toLowerCase(), units: n });
    }
    if (!k.lines.length) throw new FormError('qty', 'Pick how many');
    if (k.lines.length > 10) throw new FormError('qty', 'Pick fewer kinds at once');
    // The gala set (Part D): the waiting list, a promo or member code, extras.
    if (bool(one(b.waitlist))) {
      if (k.lines.length !== 1) throw new FormError('qty', 'Pick how many');
      k.waitlist = true;
    }
    const promo = str(b, 'promo', 30, 'The code');
    if (promo) k.promo = promo;
    k.addons = [];
    for (const key of Object.keys(b)) {
      const m = /^addon_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(key);
      if (!m) continue;
      const n = int(b, key);
      if (n == null || n === 0) continue;
      if (Number.isNaN(n) || n < 0 || n > 50) throw new FormError(key, 'Pick how many');
      k.addons.push({ addon_id: m[1].toLowerCase(), qty: n });
    }
    if (k.addons.length > 10) throw new FormError('qty', 'Pick fewer kinds at once');
    if (!f.email) throw new FormError('email', 'Add your email — your places are sent there');
    if (!f.first_name) throw new FormError('first_name', 'Add your first name');
    const needs = str(b, 'needs', 300, 'Your needs');
    if (needs) k.needs = needs;
    // Paid tickets: the declaration, when part of the price is a contribution,
    // and the contributor's address (required then: record() checks it).
    if (bool(one(b.declaration))) k.declaration = true;
    k.address = str(b, 'address', 400, 'Your address');
    k.city = str(b, 'city', 120, 'Your city');
  }
  if (kind === 'rsvp') {
    const id = str(b, 'shift_id', 64, 'The event');
    if (!UUID.test(id)) throw new FormError('shift_id', 'Pick an event');
    k.shift_id = id.toLowerCase();
    // An event's own (ext/gatherings): read only when the shift is one.
    const guests = int(b, 'guests');
    if (guests != null) {
      if (Number.isNaN(guests) || guests < 0 || guests > 20) throw new FormError('guests', 'Pick how many guests');
      k.guests = guests;
    }
    const needs = str(b, 'needs', 300, 'Your needs');
    if (needs) k.needs = needs;
  }
  if (kind === 'contact') {
    k.topic = str(b, 'topic', 60, 'The topic');
    k.message = str(b, 'message', 4000, 'Your message');
    if (!k.message) throw new FormError('message', 'Write your message');
  }
  if (kind === 'join' || kind === 'donate') {
    // Money is only ever the same email's record or someone new's: with a
    // phone alone, every gift would be a new record, never added up.
    if (!f.email) throw new FormError('email', kind === 'join' ? 'Add your email to join' : 'Add your email to give');
    k.address = str(b, 'address', 400, 'Your address');
    k.city = str(b, 'city', 120, 'Your city');
    if (!bool(one(b.declaration))) {
      throw new FormError('declaration', kind === 'join'
        ? 'Tick the declaration to join'
        : 'Tick the declaration: you’re a Canadian citizen or permanent resident living in BC, giving your own money');
    }
    k.declaration = true;
  }
  if (kind === 'join') {
    // The membership's own rules and their words are the campaign's set-up's
    // (preset().membership, from-preset.js siteWords): the route answers 404
    // before this for a campaign with no membership.
    const rules = preset().membership;
    const W = siteWords();
    const [youthFrom, youthTo] = rules.dues.youth_ages;
    const birth = str(b, 'birth_date', 10, 'Your birth date');
    if (birth) {
      if (!DAY.test(birth) || Number.isNaN(Date.parse(`${birth}T00:00:00Z`)) || new Date(`${birth}T00:00:00Z`).toISOString().slice(0, 10) !== birth) {
        throw new FormError('birth_date', 'Your birth date, like 1990-04-21');
      }
      const age = ageOn(birth, day);
      if (age < rules.dues.min_age) throw new FormError('birth_date', W['srv.members14']);
      if (age > 120) throw new FormError('birth_date', 'Your birth date, like 1990-04-21');
    }
    k.birth_date = birth || null;
    const cz = str(b, 'citizenship', 10, 'Citizenship');
    if (cz && !rules.citizenship.includes(cz)) throw new FormError('citizenship', W['srv.citizenOrPr']);
    k.citizenship = cz || null;
    const term = int(b, 'term') ?? 1;
    if (!rules.terms.includes(term)) throw new FormError('term', W['srv.oneOrFour']);
    k.term = term;
    const youth = k.birth_date ? (() => { const a = ageOn(k.birth_date, day); return a >= youthFrom && a <= youthTo; })() : false;
    const minimum = term * (youth ? rules.dues.youth_cents : rules.dues.adult_cents);
    const amount = int(b, 'amount_cents');
    if (Number.isNaN(amount)) throw new FormError('amount_cents', 'Pick an amount');
    if (amount != null && amount < minimum) {
      const words = term === 1 ? (youth ? 'srv.membershipYearYouth' : 'srv.membershipYear') : (youth ? 'srv.membershipFourYouth' : 'srv.membershipFour');
      throw new FormError('amount_cents', fillWords(W[words], { amount: money(minimum) }));
    }
    if (amount != null && amount > 10_000_000) throw new FormError('amount_cents', 'Pick a smaller amount');
    k.amount_cents = amount ?? minimum;
    k.youth = youth;
  }
  if (kind === 'donate') {
    const amount = int(b, 'amount_cents');
    if (amount == null || Number.isNaN(amount) || amount <= 0) throw new FormError('amount_cents', 'Pick an amount');
    if (amount < 500) throw new FormError('amount_cents', 'The smallest gift online is $5');
    if (amount > 10_000_000) throw new FormError('amount_cents', 'Pick a smaller amount');
    k.amount_cents = amount;
    const cadence = str(b, 'cadence', 10, 'How often') || 'once';
    if (!['once', 'monthly'].includes(cadence)) throw new FormError('cadence', 'Once or monthly');
    k.cadence = cadence;
    const slate = str(b, 'slate', 40, 'The slate');
    if (slate && !SLATE_CODES.includes(slate)) throw new FormError('slate', 'Pick one of the slates');
    k.slate = slate || null;
  }
  return k;
};

const ageOn = (birth, day) => {
  const [by, bm, bd] = birth.split('-').map(Number);
  const [y, m, d] = day.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
};

// ── The body: JSON, or a plain form ──
const readBody = async (c) => {
  const type = (c.req.header('content-type') || '').toLowerCase();
  if (type.includes('application/json')) {
    const b = await c.req.json().catch(() => null);
    return { body: b && typeof b === 'object' && !Array.isArray(b) ? b : {}, plain: false };
  }
  if (type.includes('application/x-www-form-urlencoded') || type.includes('multipart/form-data')) {
    const f = await c.req.parseBody({ all: true }).catch(() => ({}));
    const body = {};
    for (const [k, v] of Object.entries(f)) {
      const vals = (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string');
      body[k.replace(/\[\]$/, '')] = k === 'roles' || k === 'roles[]' ? vals : vals[0];
    }
    // A form an island sends as FormData still wants JSON back.
    return { body, plain: !(c.req.header('accept') || '').includes('application/json') };
  }
  return { body: null };
};

// Paid places held for payment (EVENTS spec 4.5): a hold lasts about 45
// minutes, so no one person or address can hold an event's room while
// nobody pays. At most HELD_PER_BUYER live held orders per buyer per event
// (counted in the database), and HELD_PER_IP paid orders per address per
// event in the last 45 minutes (counted here, per server). And however
// they're split into orders, at most HELD_SEATS seats held at once by one
// buyer (in the database), or from one address in the last 45 minutes
// (here) — a table counts its seats.
const HELD_PER_BUYER = 2;
const HELD_PER_IP = 4;
const HELD_SEATS = 20;
const HOLD_MS = 45 * 60_000;
const heldFrom = makeLimiter({ windowMs: HOLD_MS, max: HELD_PER_IP });
const seatsFrom = new Map(); // `${ws}:${event}:${ip}` → [{ at, n }]
const seatsFromCount = (key) => {
  const now = Date.now();
  const kept = (seatsFrom.get(key) || []).filter((x) => now - x.at < HOLD_MS);
  if (kept.length) seatsFrom.set(key, kept); else seatsFrom.delete(key);
  return kept.reduce((n, x) => n + x.n, 0);
};
const seatsFromAdd = (key, n) => {
  const now = Date.now();
  if (seatsFrom.size > 10_000) for (const k of [...seatsFrom.keys()]) seatsFromCount(k);
  seatsFrom.set(key, [...(seatsFrom.get(key) || []).filter((x) => now - x.at < HOLD_MS), { at: now, n }]);
};
const seatsOfLines = (lines) => lines.reduce((n, l) => n + Number(l.units) * Math.max(1, Number(l.type.seats_per) || 1), 0);

// Per address: 20 a minute (SITE_FORMS_PER_MINUTE), so a crowd on one
// network (a rally's wifi, a phone carrier) still gets through.
let limiter = null;
const limited = (ip) => {
  const max = Number(process.env.SITE_FORMS_PER_MINUTE) || 20;
  if (!limiter || limiter.max !== max) limiter = Object.assign(makeLimiter({ windowMs: 60_000, max }), { max });
  return limiter(ip);
};

// The opt-in fields a join keeps (when the campaign has them) — only where
// the profile has none: what is on file is never overwritten.
const setFields = async (tx, ws, personId, pairs, emit) => {
  const values = [];
  for (const [name, value] of pairs) {
    if (value == null || value === '') continue;
    const f = (await tx.query(
      'select id from person_fields where workspace_id = $1 and lower(name) = $2 and retired_at is null limit 1', [ws, name],
    )).rows[0];
    if (!f) continue;
    const had = (await tx.query(
      'select 1 from person_field_values where workspace_id = $1 and person_id = $2 and field_id = $3', [ws, personId, f.id],
    )).rows[0];
    if (!had) values.push({ field_id: f.id, value });
  }
  if (values.length) await fieldActions['field.values.set'].handler(tx, { workspaceId: ws, user: null, form: true }, { person_id: personId, values }, emit);
};

// Where a plain post goes back to: the page it came from.
const pagePath = async (db, ws, root, f, k, c) => {
  if (k.gathering_id) {
    const g = (await db.query('select slug from gatherings where id = $1 and workspace_id = $2 and deleted_at is null and slug is not null', [k.gathering_id, ws.id])).rows[0];
    if (g) return `${root}/events/${g.slug}`;
  }
  if (f.page_id) {
    const p = (await db.query("select slug from site_pages where id = $1 and workspace_id = $2 and deleted_at is null and status = 'published'", [f.page_id, ws.id])).rows[0];
    if (p) return p.slug === 'home' ? `${root}/` : `${root}/${p.slug}`;
  }
  if (k.campaign) {
    const cmp = (await db.query('select slug from site_campaigns where id = $1 and workspace_id = $2 and deleted_at is null', [k.campaign, ws.id])).rows[0];
    if (cmp) return `${root}/act/${cmp.slug}`;
  }
  try {
    const ref = new URL(c.req.header('referer') || '');
    const self = new URL(c.req.url);
    // Back to that page, always on this site: '//other.host' is a path here.
    if (ref.host === self.host && (ref.pathname === root || ref.pathname.startsWith(`${root}/`))) return ref.pathname.replace(/^\/+/, '/');
  } catch { /* no usable referer */ }
  return `${root}/`;
};

const sourceFrom = (c) => {
  try {
    const own = sourceOf(new URL(c.req.url).searchParams);
    if (own) return own.toLowerCase();
    const ref = new URL(c.req.header('referer') || '');
    return ref.host === new URL(c.req.url).host ? sourceOf(ref.searchParams).toLowerCase() || null : null;
  } catch { return null; }
};

// Which box a refused booking points at: the room, a sold-out kind, the
// sales window, or how many of one kind.
const refusedField = (msg, lines) => {
  if (msg === GW.full) return 'full';
  if (msg === GW.soldOut) return lines.length === 1 ? `qty_${lines[0].type.id}` : 'sold_out';
  if (msg === GW.salesOver || msg === GW.notYet || msg === GW.over || msg === GW.typeStopped) return 'sales';
  if (msg === GW.cancelled) return 'gathering_id';
  return lines.length === 1 ? `qty_${lines[0].type.id}` : 'qty';
};

// The visitor's words: "places", never "tickets" (the desk's word).
const guestWords = (msg) => ({
  [GW.soldOut]: 'Those places are all taken',
  [GW.notYet]: 'Booking isn’t open yet',
  [GW.salesOver]: 'Booking has closed',
  [GW.typeStopped]: 'Booking has closed',
}[msg] || msg);

// The newsletter sign-up from base.win's own front page (BASE_FORM_ORIGINS,
// SITE.md "Public forms"): a static page on another origin of the same
// site, whose script must read the answer (ok, the field to fix, too many
// tries). Only the newsletter, only an origin named exactly in the list, and
// never "*" or credentials: the answer it reads is the one any visitor
// gets, which never says who is on file. Unset (every client's server, and
// staging), nothing changes. The cross-site refusal below still stands.
const ORIGIN_RE = /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
export const formOrigins = () => String(process.env.BASE_FORM_ORIGINS || '')
  .split(',').map((o) => o.trim().toLowerCase().replace(/\/+$/, '')).filter((o) => ORIGIN_RE.test(o));
const CORS_KINDS = ['newsletter'];
const allowOrigin = (c, kind) => {
  if (!CORS_KINDS.includes(kind)) return null;
  const list = formOrigins();
  if (!list.length) return null;
  c.header('Vary', 'Origin');
  const origin = c.req.header('origin') || '';
  if (!list.includes(origin)) return null;
  c.header('Access-Control-Allow-Origin', origin);
  return origin;
};
// OPTIONS {site}/api/forms/:kind — a JSON post's preflight, for a listed
// origin only; anyone else hears 204 and nothing that lets them in.
export const formPreflight = (c) => {
  if (allowOrigin(c, c.req.param('kind'))) {
    c.header('Access-Control-Allow-Methods', 'POST');
    c.header('Access-Control-Allow-Headers', 'content-type, accept');
    c.header('Access-Control-Max-Age', '600');
  }
  return c.body(null, 204);
};

const sysCtx = (ws) => ({ workspaceId: ws.id, workspace: ws, user: null, role: null, perms: null });
const FIELD = /^[a-z_]{1,40}$/;

// site: { ws, root (with the client path), origin }
export const formRoute = async (c, site) => {
  const kind = c.req.param('kind');
  allowOrigin(c, kind);
  if (!KINDS.includes(kind)) return c.json({ error: 'not found' }, 404);
  // Joining is only on the website of a campaign that has a membership.
  if (kind === 'join' && !brandHas('membership')) return c.json({ error: 'not found' }, 404);
  // An event's booking form: the main site's, and only while Events are on.
  if (kind === 'tickets' && (site.micro || !(await eventsOn(site.db, site.ws.id)))) return c.json({ error: 'not found' }, 404);
  // A form on another site can't post here (or spend visitors' addresses
  // on someone else's list).
  if (c.req.header('sec-fetch-site') === 'cross-site') return c.json({ error: 'forms are sent from the site itself' }, 403);
  const { body, plain } = await readBody(c);
  if (!body) return c.json({ error: 'send the form as JSON or as a plain form' }, 415);
  const { ws, root } = site;
  const db = site.db;
  // On a translated page: what it showed, and its answers in its language.
  const lang = site.lang && site.lang !== 'en' ? site.lang : 'en';
  let say = (msg) => msg;
  let shown = null;
  if (lang !== 'en') {
    const tr = await translatorFor(db, ws.id, lang);
    const words = siteWords();
    const w = (key, slots) => fillWords(tr.look(words[key] ?? key).text, slots);
    say = (msg) => translateMessage(msg, w, words);
    shown = await shownOn(db, site, body, kind);
    if (!shown) return plain ? c.text(w('form.reload'), 400) : c.json({ error: w('form.reload'), field: null }, 400);
    shown.w = w;
  }
  const hash = (f) => (f?.module_id ? `#m-${f.module_id}` : '');
  // An error names the form it is for (&module=), so the page says it there.
  const go = async (f, k, q) => c.redirect(`${await pagePath(db, ws, root, f || {}, k || {}, c)}?${q}${q.startsWith('error=') && f?.module_id ? `&module=${f.module_id}` : ''}${hash(f)}`, 303);
  const moduleOf = () => {
    const m = String(one(body.module_id) || '');
    return { module_id: /^[A-Za-z0-9_-]{1,64}$/.test(m) ? m : null, page_id: UUID.test(String(one(body.page_id) || '')) ? String(one(body.page_id)).toLowerCase() : null };
  };

  // The honeypot: a person never sees the field; a bot fills it. It hears
  // what a person would, and nothing is kept.
  if (String(one(body.website) ?? '').trim()) {
    return plain ? go(moduleOf(), {}, `sent=${kind}`) : c.json(kind === 'join' || kind === 'donate' ? { ok: true } : { ok: true, ref_code: makeCode() });
  }
  if (limited(clientIp(c))) {
    return plain ? go(moduleOf(), {}, 'error=busy') : c.json({ error: say('Too many tries from here — wait a minute and try again.').replace(/\.$/, '') }, 429);
  }

  let f;
  let k;
  try {
    f = common(body);
    // Ages on the campaign's own day, as the payments count them.
    k = ofKind(kind, body, f, campaignDay(new Date(), ws.settings?.tz));
    // The source, when the form carried none (a plain post from a page drawn
    // without it): ?source=, else ?utm_source=, of the post's own address or
    // of the page it was sent from — the island's rule (util.js trackFrom).
    if (!f.source) f.source = sourceFrom(c);
    // The referral: the code sent with the form, else the one /r/:code remembered.
    if (!f.ref) {
      const remembered = String(getCookie(c, 'site_ref') || '').toLowerCase();
      if (CODE_RE.test(remembered)) f.ref = remembered;
    }
    // The post they came through (/r/:code?k=, a share kit), when the form
    // says no source of its own: one in the page's address always wins.
    if (!f.source) {
      const came = String(getCookie(c, 'site_src') || '').toLowerCase();
      if (/^kit-[a-z0-9]{6}$/.test(came)) f.source = came;
    }
  } catch (e) {
    if (!(e instanceof FormError)) throw e;
    return plain ? go(f || moduleOf(), k || {}, `error=${encodeURIComponent(e.field)}`) : c.json({ error: say(e.message), field: e.field }, e.status);
  }

  await ensureSite(db, ws);
  const pays = kind === 'join' || kind === 'donate';
  if (pays && !(await paymentsReady())) {
    return plain ? go(f, k, 'error=payments')
      : c.json({ error: 'Online payments aren’t set up yet — please try again later, or get in touch to give another way' }, 503);
  }
  const back = pays ? await pagePath(db, ws, root, f, k, c) : null;

  let answer;
  try {
    const { result } = await runAction(db, { workspaceId: ws.id, actorId: null, action: `site.form.${kind}` }, (tx, emit) => record(tx, emit, {
      kind, ws, f, k, back, origin: site.origin, siteId: site.micro?.id || null, shown, base: `${site.origin}${root}`, ip: clientIp(c),
    }));
    // Join and donate: Stripe is asked now, the form's write done.
    answer = result.checkout ? await payPage(db, ws, kind, result.checkout) : result.answer;
  } catch (e) {
    if (e instanceof FormError) return plain ? go(f, k, `error=${encodeURIComponent(e.field)}`) : c.json({ error: say(e.message), field: e.field }, e.status);
    if (e.status === 503) return plain ? go(f, k, 'error=payments') : c.json({ error: 'We couldn’t reach the payment service — please try again in a minute' }, 503);
    // Every other refusal (the payments' own: an amount, an age, a term…)
    // is a 400 in its own plain words, pointing at its field.
    if (e.status >= 400 && e.status < 500) {
      const field = FIELD.test(String(e.field || '')) ? e.field : null;
      if (!field) console.error(`site: a ${kind} form was refused with nothing to point at: ${e.message}`);
      return plain ? go(f, k, `error=${field || 'form'}`) : c.json({ error: field ? say(e.message) : say('Please check the form and try again.').replace(/\.$/, ''), field }, 400);
    }
    throw e;
  }
  // A sign-up names its event, so the page can offer it for a calendar.
  if (plain) return answer.checkout_url ? c.redirect(answer.checkout_url, 303) : go(f, k, `sent=${kind === 'tickets' && k.waitlist ? 'waitlist' : kind}${kind === 'rsvp' && k.shift_id ? `&shift=${k.shift_id}` : ''}`);
  return c.json(answer);
};

// After the form's write: Stripe makes the payment page, then a short write
// keeps it with the checkout and keeps the answer — what a retry with the
// same client_key is told from then on.
const payPage = async (db, ws, kind, { actionId, checkoutId }) => {
  const { result } = await openCheckout(db, sysCtx(ws), checkoutId, {
    action: `site.form.${kind}`,
    also: async (tx, emit, { url }) => {
      const answer = { ok: true, checkout_url: url };
      const kept = (await tx.query(
        'update site_actions set answer = $3 where id = $1 and workspace_id = $2 and answer is null returning id', [actionId, ws.id, JSON.stringify(answer)],
      )).rows[0];
      if (kept) return answer;
      // Another try with the same key got there first: what it was told.
      const had = (await tx.query('select answer from site_actions where id = $1 and workspace_id = $2', [actionId, ws.id])).rows[0];
      return parseJ(had?.answer, null) || answer;
    },
  });
  return result;
};

// What a join or donate is for, and who: its client_key carries both, so
// the same key with another amount (back from Stripe, a new choice) is a
// fresh checkout, never the old one again — and so is the same key with
// other details after a failed send (a typo put right, the next person at
// a shared tablet): a new action, with its own person and checkout. Sent
// again as it was (a double tap, a lost answer), it is the same one.
const paidFor = (kind, k) => (kind === 'join' ? `${k.amount_cents}-${k.term}` : `${k.amount_cents}-${k.cadence}-${k.slate || ''}`);
const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
const whoFor = (f, k) => createHash('sha256').update(JSON.stringify([
  f.email, f.phone.replace(/\D/g, ''), norm(f.first_name), norm(f.last_name), f.postal_code.replace(/\s+/g, '').toUpperCase(),
  norm(k.address), norm(k.city), k.birth_date || null, k.citizenship || null,
])).digest('hex').slice(0, 16);

// Inside the one write. Throws FormError for what the database says no to
// (a closed petition, a full event, an amount over the limit).
// → { answer } done; { checkout: { actionId, checkoutId } } Stripe to be asked.
// siteId: the other website it was sent on (null: the main site).
const record = async (tx, emit, { kind: asked, ws, f, k, back, origin, siteId = null, shown = null, base = null, ip = null }) => {
  // An event page's free booking is kept as an RSVP (its tag, its row's
  // kind); a paid one as a ticket, with no tag (a money form).
  const paidTickets = asked === 'tickets' && !k.waitlist && ((await tx.query(
    'select 1 from ticket_types where workspace_id = $1 and id = any($2::uuid[]) and price_cents > 0 limit 1', [ws.id, k.lines.map((l) => l.type_id)],
  )).rows.length > 0 || (k.addons.length > 0 && (await tx.query(
    'select 1 from ticket_addons where workspace_id = $1 and id = any($2::uuid[]) and price_cents > 0 limit 1', [ws.id, k.addons.map((a) => a.addon_id)],
  )).rows.length > 0));
  let kind = asked === 'tickets' ? (k.waitlist ? 'waitlist' : paidTickets ? 'ticket' : 'rsvp') : asked;
  const lang = shown?.lang || 'en';
  let pays = kind === 'join' || kind === 'donate' || kind === 'ticket';
  const sig = kind === 'ticket' ? [...k.lines.map((l) => `${l.type_id}x${l.units}`), ...k.addons.map((a) => `${a.addon_id}+${a.qty}`), k.promo ? `p:${k.promo.toUpperCase()}` : ''].sort().join(',') : null;
  const key = f.client_key ? `${asked}:${f.client_key}${pays ? `:${sig || paidFor(kind, k)}:${whoFor(f, k)}` : ''}` : null;
  if (key) {
    const prev = (await tx.query('select id, answer, checkout_id from site_actions where workspace_id = $1 and client_key = $2', [ws.id, key])).rows[0];
    if (prev) {
      const answer = parseJ(prev.answer, null);
      if (answer) return { answer };
      // Sent before, and Stripe never made the page (it failed, or the
      // answer was lost): the same checkout, asked again — never a second.
      if (pays) {
        const again = prev.checkout_id ? await retryCheckout(tx, sysCtx(ws), prev.checkout_id, emit) : null;
        if (again) return { checkout: { actionId: prev.id, checkoutId: again.id } };
        throw Object.assign(new Error('this checkout can’t be asked for again'), { status: 503 });
      }
      return { answer: { ok: true } };
    }
  }
  const settings = await readSettings(tx, ws.id);
  const source = `website-${kind}`;

  let campaign = null;
  if (k.campaign) {
    campaign = (await tx.query('select id, kind, title, status from site_campaigns where id = $1 and workspace_id = $2 and deleted_at is null', [k.campaign, ws.id])).rows[0];
    if (!campaign) throw new FormError('campaign', 'This petition isn’t on the site any more');
    if (campaign.kind !== kind) throw new FormError('campaign', kind === 'pledge' ? 'That isn’t a pledge' : 'That isn’t a petition');
    if (campaign.status !== 'open') throw new FormError('campaign', `This ${campaign.kind} is closed — thank you for your support`);
  }
  let shift = null;
  if (k.shift_id) {
    shift = (await tx.query(
      `select id, title, capacity, starts_at, coalesce(ends_at, starts_at) < now() as over from shifts
        where id = $1 and workspace_id = $2 and deleted_at is null and public`, [k.shift_id, ws.id],
    )).rows[0];
    if (!shift) throw new FormError('shift_id', 'That event isn’t taking sign-ups');
    if (shift.over) throw new FormError('shift_id', 'That event is over');
  }
  const page = f.page_id
    ? (await tx.query('select id from site_pages where id = $1 and workspace_id = $2', [f.page_id, ws.id])).rows[0] : null;
  // An event page's booking: the event and its types, checked before anyone is kept.
  let booking = null;
  if (asked === 'tickets') {
    if (!(await eventsOn(tx, ws.id))) throw new FormError('gathering_id', 'not found', 404);
    const g = await gatheringOf(tx, ws.id, k.gathering_id);
    const paidOn = await ticketsPaidOn(tx, ws.id);
    if (!g || !g.published_at || g.shift_deleted_at || !g.slug) throw new FormError('gathering_id', 'That event isn’t taking bookings');
    if (g.cancelled_at) throw new FormError('gathering_id', 'This event is cancelled');
    const types = (await tx.query(
      'select * from ticket_types where workspace_id = $1 and gathering_id = $2 and id = any($3::uuid[])',
      [ws.id, g.id, k.lines.map((l) => l.type_id)],
    )).rows;
    const lines = k.lines.map((l) => {
      const type = types.find((t) => t.id === l.type_id);
      if (!type || type.walk_in) throw new FormError(`qty_${l.type_id}`, 'Pick from the list');
      // Paid places wait for their own switch (Part C).
      if (type.price_cents > 0 && !paidOn) throw new FormError(`qty_${l.type_id}`, 'not found', 404);
      return { type, units: l.units };
    });
    // Extras: the event's own, free ones always, priced ones with paid on.
    const addonRows = k.addons.length ? (await tx.query(
      'select * from ticket_addons where workspace_id = $1 and gathering_id = $2 and id = any($3::uuid[])', [ws.id, g.id, k.addons.map((a) => a.addon_id)],
    )).rows : [];
    const addons = k.addons.map((a) => {
      const addon = addonRows.find((x) => x.id === a.addon_id);
      if (!addon || addon.stopped_at) throw new FormError(`addon_${a.addon_id}`, 'Pick from the list');
      if (addon.price_cents > 0 && !paidOn) throw new FormError(`addon_${a.addon_id}`, 'not found', 404);
      if (a.qty > addon.max_per_order) throw new FormError(`addon_${a.addon_id}`, `At most ${addon.max_per_order} at a time`);
      return { addon, qty: a.qty };
    });
    // A code is for paid places only (Part C).
    if (k.promo && !paidOn) throw new FormError('promo', GW.promoBad);
    booking = { g, lines, addons, money: kind === 'ticket' ? ticketMoney(lines, { addons }) : null };
    if (k.waitlist) {
      // The waiting list: only when it's on, and only while these places
      // can't be booked.
      if (!g.waitlist) throw new FormError('gathering_id', GW.waitlistOff);
      const [line] = lines;
      if (line.type.price_cents > 0 && !paidOn) throw new FormError(`qty_${line.type.id}`, 'not found', 404);
      if (await roomNow(tx, ws.id, g, line.type, line.units, paidOn)) throw new FormError(`qty_${line.type.id}`, GW.notFullYet);
    }
  }

  // The person, and who sent them. Money is only ever the same email's, or
  // someone new's (people.js, strong); the money forms leave no tag.
  const referrerId = f.ref ? await personOfCode(tx, ws.id, f.ref) : null;
  const tags = pays ? [] : [`Website: ${kind}`, ...(campaign ? [tagOf('Signed: ', campaign.title)] : [])];
  const person = await takePerson(tx, ws.id, {
    first_name: f.first_name, last_name: f.last_name, email: f.email, phone: f.phone, postal: f.postal_code,
    address: k.address, city: k.city,
  }, { tags, source, strong: pays }, emit);
  if (!person.created) await refCodeFor(tx, ws.id, person.id, emit);
  const referrer = referrerId && referrerId !== person.id ? referrerId : null;
  const sys = sysCtx(ws);

  // What they asked for.
  if (kind === 'volunteer') {
    const parts = [
      k.roles.length ? `From the website: ${k.roles.join(', ')}` : 'From the website',
      k.availability ? `Free: ${k.availability}` : '',
      k.note ? `“${k.note}”` : '',
    ].filter(Boolean);
    const id = newId();
    const note = parts.join('. ').slice(0, 2000);
    await tx.query(
      `insert into door_requests (id, workspace_id, person_id, kind, note, asked_by) values ($1, $2, $3, 'volunteer', $4, null)`,
      [id, ws.id, person.id, note],
    );
    emit('door_request', id, 'create', { id, person_id: person.id, kind: 'volunteer', note, from: 'website' });
  }
  // A promo or member code (Part D): the member code only for a current
  // member — the same words for every code that doesn't work here.
  if (booking && !k.waitlist) {
    let promo = null;
    try {
      promo = k.promo ? await promoFor(tx, ws.id, booking.g, k.promo, { personId: person.id }) : null;
    } catch (e) {
      if (e.status === 400) throw new FormError('promo', GW.promoBad);
      throw e;
    }
    booking.promo = promo;
    booking.members = Boolean(promo?.members);
    if (booking.money) {
      booking.money = ticketMoney(booking.lines, { addons: booking.addons, promo, members: booking.members });
      if (tooSmall(booking.money)) throw new FormError('promo', GW.smallest);
      // Money off to nothing: the free path (EVENTS spec 4.18).
      // It is then kept as a free booking, never sent on to a checkout.
      if (booking.money.total === 0) {
        booking.money = null;
        kind = 'rsvp';
        pays = false;
      }
    }
    // A contribution is recorded as a donation is: with the contributor's
    // address [financial agent to confirm which details, spec section 8].
    if (booking.money && booking.money.contribution > 0) {
      if (!k.address) throw new FormError('address', 'Enter your street address — it’s kept with the contribution part, as for a donation');
      if (!k.city) throw new FormError('city', 'Enter your city');
      if (!f.postal_code) throw new FormError('postal_code', 'Enter your postal code');
    }
    if (booking.money && booking.money.contribution > 0 && !k.declaration) {
      throw new FormError('declaration', 'Tick the declaration: you’re a Canadian citizen or permanent resident living in BC, and the part above the tickets’ value is your own money');
    }
  }
  let waiting = null;
  if (booking && k.waitlist) {
    waiting = await joinWaitlist(tx, sysCtx(ws), emit, { g: booking.g, type: booking.lines[0].type, units: booking.lines[0].units, personId: person.id });
  }
  let order = null;
  if (booking && !booking.money && !k.waitlist) {
    try {
      order = await issueOrder(tx, sys, emit, {
        gathering: booking.g, lines: booking.lines, buyer: person.id, needs: k.needs || null, source: 'website',
        addons: booking.addons, promo: booking.promo, members: booking.members,
      });
    } catch (e) {
      if (e.status === 409 || e.status === 400) throw new FormError(refusedField(e.message, booking.lines), guestWords(e.message));
      throw e;
    }
  }
  // An RSVP to an event's shift (ext/gatherings): a free ticket order.
  const event = asked === 'rsvp' && await eventsOn(tx, ws.id) ? await gatheringOfShift(tx, ws.id, shift.id) : null;
  if (event) {
    if (event.cancelled_at) throw new FormError('shift_id', 'This event is cancelled');
    const type = await rsvpType(tx, ws.id, event.id);
    if (!type) throw new FormError('shift_id', 'That event isn’t taking sign-ups');
    const guests = k.guests || 0;
    if (guests > event.max_guests) throw new FormError('guests', event.max_guests ? `Bring at most ${event.max_guests} ${event.max_guests === 1 ? 'guest' : 'guests'}` : 'This event is just for you — no guests');
    // Booked already: their ticket stands, nothing more is made.
    const had = (await tx.query(
      `select o.id from ticket_orders o where o.workspace_id = $1 and o.gathering_id = $2 and o.person_id = $3
          and exists (select 1 from tickets t where t.order_id = o.id and t.status in ('issued', 'checked_in', 'held'))
        limit 1`, [ws.id, event.id, person.id],
    )).rows[0];
    if (!had) {
      try {
        order = await issueOrder(tx, sys, emit, { gathering: event, type, units: 1 + guests, buyer: person.id, needs: k.needs || null, source: 'website' });
      } catch (e) {
        if (e.status === 409 || e.status === 400) throw new FormError('shift_id', e.message === 'Those tickets are sold out' ? 'That event is full — pick another' : e.message);
        throw e;
      }
    }
  }
  if (asked === 'rsvp' && !event) {
    const { ACTIONS } = await import('../../actions/index.js');
    const had = (await tx.query(
      'select id, status from shift_assignments where workspace_id = $1 and shift_id = $2 and person_id = $3', [ws.id, shift.id, person.id],
    )).rows[0];
    if (!had || !['assigned', 'confirmed', 'completed'].includes(had.status)) {
      try {
        if (had) await ACTIONS['shift.setStatus'].handler(tx, sys, { id: had.id, status: 'assigned' }, emit);
        else await ACTIONS['shift.assign'].handler(tx, sys, { shift_id: shift.id, person_id: person.id }, emit);
      } catch (e) {
        if (e.status === 409) throw new FormError('shift_id', 'That event is full — pick another');
        throw e;
      }
    }
  }
  if (kind === 'contact') {
    // A request for the desk ("Something else", with what they wrote): the
    // office answers it, and a talk with them closes it (ext/followups).
    // Never written onto their note — volunteers read that as the person's
    // own words, and a visitor may be anyone.
    const id = newId();
    const note = `From the website${k.topic ? ` (${k.topic})` : ''}: ${k.message}`;
    await tx.query(
      `insert into door_requests (id, workspace_id, person_id, kind, note, asked_by) values ($1, $2, $3, 'other', $4, null)`,
      [id, ws.id, person.id, note],
    );
    emit('door_request', id, 'create', { id, person_id: person.id, kind: 'other', note, from: 'website' });
  }
  if (kind === 'join' && (person.created || person.by === 'email')) {
    await setFields(tx, ws.id, person.id, [
      ['birth date', k.birth_date],
      ['citizenship', k.citizenship === 'citizen' ? 'Canadian citizen' : k.citizenship === 'pr' ? 'Permanent resident' : null],
    ], emit);
  }
  if (kind === 'donate') {
    // What no one may give in a year, before they go to pay. What this
    // person gave before is never asked here — the answer would tell
    // whoever typed their name: the payment is checked against it when it
    // lands, and refunded if it goes over (ext/payments).
    const { limit_cents: limit, monthly_max_cents: monthly } = await limitsFor(tx, ws);
    if (limit && k.cadence === 'once' && k.amount_cents > limit) {
      throw new FormError('amount_cents', `One person may give at most ${money(limit)} in a year`);
    }
    if (monthly && k.cadence === 'monthly' && k.amount_cents > monthly) {
      throw new FormError('amount_cents', `A monthly gift is at most ${money(monthly)} — the yearly limit over twelve months`);
    }
  }
  if (kind === 'join') {
    const { limit_cents: limit } = await limitsFor(tx, ws);
    if (limit && k.amount_cents > limit) throw new FormError('amount_cents', `One person may give at most ${money(limit)} in a year`);
  }

  // The words beside the boxes, as the page showed them (the newsletter's
  // yes to email is the words beside its button).
  // On a translated page, the words it drew (shownOn), each with its language.
  const words = shown ? { email: shown.email, sms: shown.sms, newsletter: shown.newsletter } : consentWording(settings?.org, settings?.seo);
  await consentFromForm(tx, ws.id, {
    personId: person.id, name: person.name, email: f.email, phone: f.phone,
    wantsEmail: f.consent_email, wantsSms: f.consent_sms, source,
    wording: kind === 'newsletter' ? { ...words, email: words.newsletter } : words,
  }, emit);
  if (referrer && person.created) await broughtInBy(tx, ws.id, person.id, referrer, emit);

  // The action itself.
  const id = newId();
  const payload = {
    who: { first_name: f.first_name, last_name: f.last_name, email: f.email, phone: f.phone, postal_code: f.postal_code },
    ...Object.fromEntries(Object.entries(k).filter(([key]) => !['campaign', 'shift_id', 'declaration', 'youth', 'needs', 'lines', 'gathering_id', 'promo', 'addons', 'waitlist'].includes(key))),
    ...(booking ? { gathering_id: booking.g.id, places: order?.tickets.length || 0 } : {}),
    ...(k.shift_id ? { shift_id: k.shift_id } : {}),
    ...(k.declaration ? { declaration: true } : {}),
    consent_email: f.consent_email, consent_sms: f.consent_sms, matched: person.created ? null : person.by,
    // A signature keeps the statement exactly as it was drawn, and its language.
    ...(shown?.statement ? { statement_shown: shown.statement.text, statement_lang: shown.statement.lang, statement_v: shown.statement.v } : {}),
  };
  await tx.query(
    `insert into site_actions (id, workspace_id, person_id, kind, campaign_id, page_id, module_id, payload, source, referrer_id, client_key, site_id, lang)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [id, ws.id, person.id, kind, campaign?.id || null, page?.id || null, f.module_id, JSON.stringify(payload), f.source, referrer, key, siteId, lang],
  );
  if (waiting && !waiting.already) await tx.query('update ticket_waitlist set site_action_id = $3 where id = $1 and workspace_id = $2', [waiting.id, ws.id, id]);
  if (order) {
    await tx.query('update ticket_orders set site_action_id = $3 where id = $1 and workspace_id = $2', [order.order_id, ws.id, id]);
    // Their places, by email (the order's link is only ever written there).
    if (f.email) await queueTicketEmail(tx, ws.id, order.order_id, { base });
  }
  emit('site_action', id, 'create', {
    kind, person_id: person.id, campaign_id: campaign?.id || null, page_id: page?.id || null,
    module_id: f.module_id, source: f.source, referrer_id: referrer, site_id: siteId,
    ...(lang !== 'en' ? { lang } : {}),
  });

  if (booking?.money) {
    // Paid tickets: the order with its seats held, and the checkout kept, in
    // this write; Stripe is asked once it's done. Stripe sends them back to
    // the event's thanks page (never with the order's code).
    const eventPage = `${base}/events/${booking.g.slug}`;
    const held = Number((await tx.query(
      `select count(*)::int as n from ticket_orders where workspace_id = $1 and gathering_id = $2 and person_id = $3 and status = 'held' and held_until > now()`,
      [ws.id, booking.g.id, person.id],
    )).rows[0].n);
    if (held >= HELD_PER_BUYER) throw new FormError('email', GW.heldAlready, 409);
    if (ip && heldFrom.count(`${ws.id}:${booking.g.id}:${ip}`) >= HELD_PER_IP) throw new FormError('form', GW.heldHere, 429);
    const seats = seatsOfLines(booking.lines);
    const seatsHeldBy = Number((await tx.query(
      `select count(*)::int as n from tickets t join ticket_orders o on o.id = t.order_id and o.workspace_id = t.workspace_id
        where t.workspace_id = $1 and t.gathering_id = $2 and o.person_id = $3 and o.status = 'held' and o.held_until > now() and t.status = 'held'`,
      [ws.id, booking.g.id, person.id],
    )).rows[0].n);
    if (seatsHeldBy + seats > HELD_SEATS) throw new FormError('email', GW.heldMany(HELD_SEATS), 409);
    if (ip && seatsFromCount(`${ws.id}:${booking.g.id}:${ip}`) + seats > HELD_SEATS) throw new FormError('form', GW.heldHere, 429);
    let made;
    try {
      made = await orderCheckout(tx, sys, emit, {
        g: booking.g, lines: booking.lines, personId: person.id, needs: k.needs || null,
        addons: booking.addons, promo: booking.promo, members: booking.members,
        declaration: booking.money.contribution > 0 ? (shown ? { text: TICKET_DECLARATION, lang: 'en' } : TICKET_DECLARATION) : null,
        email: f.email, successUrl: `${eventPage}/thanks?s={CHECKOUT_SESSION_ID}`, cancelUrl: `${eventPage}?cancelled=tickets`,
        base, siteActionId: id, locale: shown ? (LANG_BY_CODE[lang]?.stripe || 'auto') : 'auto',
      });
    } catch (e) {
      if ((e.status === 409 || e.status === 400) && !e.field) throw new FormError(refusedField(e.message, booking.lines), guestWords(e.message));
      throw e;
    }
    await tx.query('update site_actions set checkout_id = $3 where id = $1 and workspace_id = $2', [id, ws.id, made.checkoutId]);
    if (ip) { heldFrom(`${ws.id}:${booking.g.id}:${ip}`); seatsFromAdd(`${ws.id}:${booking.g.id}:${ip}`, seats); }
    return { checkout: { actionId: id, checkoutId: made.checkoutId } };
  }

  if (pays) {
    // The checkout, kept with this write; Stripe is asked once it's done.
    const here = `${origin}${back}`;
    const anchor = f.module_id ? `#m-${f.module_id}` : '';
    const { id: checkoutId } = await prepareCheckout(tx, sys, {
      personId: person.id,
      kind: kind === 'join' ? 'membership' : 'donation',
      amountCents: k.amount_cents,
      cadence: kind === 'join' ? 'once' : k.cadence,
      slate: k.slate || null,
      // The words beside the box they ticked, exactly — on a translated
      // page, in the language they read them, with the English beside.
      declaration: shown
        ? { text: shown[kind === 'join' ? 'join' : 'donate'].text, lang: shown[kind === 'join' ? 'join' : 'donate'].lang, english: kind === 'join' ? JOIN_DECLARATION : DONATE_DECLARATION }
        : kind === 'join' ? JOIN_DECLARATION : DONATE_DECLARATION,
      // The line item in the page's words, and Stripe's page in its
      // language where Stripe has it (kept with the checkout: a retry sends the same).
      ...(shown ? stripeWords(ws, kind, k, lang, shown.w) : {}),
      // Stripe's page starts with the email they typed — never one on file.
      email: f.email || null,
      // Membership: payments works out the minimum (the youth rate from the
      // birth date), the age and the citizenship from these — not from the
      // metadata, which is only kept for the record.
      ...(kind === 'join' ? { term: k.term, birthDate: k.birth_date || null, citizenship: k.citizenship || null } : {}),
      successUrl: `${here}?sent=${kind}${anchor}`,
      cancelUrl: `${here}?cancelled=${kind}${anchor}`,
      metadata: {
        site_action_id: id, kind,
        ...(kind === 'join' ? { term: String(k.term), youth: k.youth ? 'yes' : 'no', ...(k.birth_date ? { birth_date: k.birth_date } : {}), ...(k.citizenship ? { citizenship: k.citizenship } : {}) } : {}),
      },
    }, emit);
    await tx.query('update site_actions set checkout_id = $3 where id = $1 and workspace_id = $2', [id, ws.id, checkoutId]);
    return { checkout: { actionId: id, checkoutId } };
  }
  // Someone this form just added gets their own code back, so the thank-you
  // share sheet credits them (form.js). Never a matched person's: anyone
  // could type their email and take it. They get a code of the same shape
  // that is nobody's, so the answer still never tells whether an email or
  // a phone is on file.
  const answer = { ok: true, ref_code: person.created ? await refCodeFor(tx, ws.id, person.id, emit) : makeCode() };
  await tx.query('update site_actions set answer = $3 where id = $1 and workspace_id = $2', [id, ws.id, JSON.stringify(answer)]);
  return { answer };
};

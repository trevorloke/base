// The money in a ticket order, worked out (EVENTS spec 4.5, 4.18). Pure: no
// database, no clock — unit-tested in tickets-money.test.js. money.js uses
// it for the checkout and the landing; issue.js for each ticket it makes.
//
// A type's price_cents and fmv_cents are per ticket (one seat): a table of 8
// is 8 tickets. For each ticket:
//   fair-value part   min(price, fmv)       (a free ticket: 0)
//   contribution      max(0, price - fmv)
// For the order: total = Σ price, fmv = Σ fair-value part, contribution =
// total - fmv. [Financial agent / lawyer to confirm the treatment: only the
// part above fair market value is a contribution.]

export const seatPrice = (type) => Math.max(0, Number(type?.price_cents) || 0);
export const seatFmv = (type) => Math.min(seatPrice(type), Math.max(0, Number(type?.fmv_cents) || 0));
export const contributionPer = (type) => seatPrice(type) - seatFmv(type);

// A ticket's price for this order (EVENTS spec 4.18): the member price with
// a member code (members: true, for a kind that has one), else the kind's
// price, less a promo's money off — percent off rounded down to the cent
// per ticket, or an amount off per ticket — never below 0. A promo for one
// kind (type_id) touches only that kind; a member code takes no money off
// beyond the member price. The fair value never moves: a discount lowers the
// price, so the fair-value part is min(price after, fmv).
export const unitPrice = (type, { promo = null, members = false } = {}) => {
  let p = seatPrice(type);
  if (members && type?.member_price_cents != null) p = Math.max(0, Number(type.member_price_cents) || 0);
  if (promo && !promo.members && (!promo.type_id || promo.type_id === type?.id)) {
    if (promo.percent_off) p -= Math.floor((p * Number(promo.percent_off)) / 100);
    else if (promo.amount_off_cents) p -= Number(promo.amount_off_cents);
  }
  return Math.max(0, p);
};
export const unitFmv = (type, opts) => Math.min(unitPrice(type, opts), Math.max(0, Number(type?.fmv_cents) || 0));

// lines: [{ type, units }]; opts: { promo, members, addons: [{ addon, qty }] }
// → { total, fmv, contribution, seats, items, lines, addons }
// items: one Stripe line item per priced kind at one price ({ type_id, name,
// unit_cents, quantity }, quantity in tickets), and per priced extra
// ({ addon_id, … }). lines and addons come back with unit (price) and ufmv
// (fair value) for each ticket or extra, as the order keeps them.
export const ticketMoney = (lines, opts = {}) => {
  let total = 0;
  let fmv = 0;
  let seats = 0;
  const items = [];
  const out = [];
  for (const line of lines || []) {
    const { type, units } = line;
    const n = Math.max(0, Number(units) || 0) * Math.max(1, Number(type?.seats_per) || 1);
    const unit = unitPrice(type, opts);
    const ufmv = unitFmv(type, opts);
    out.push({ ...line, unit, ufmv });
    if (!n) continue;
    seats += n;
    total += n * unit;
    fmv += n * ufmv;
    if (unit > 0) items.push({ type_id: type.id, name: String(type.name || ''), unit_cents: unit, quantity: n });
  }
  const extras = [];
  for (const a of opts.addons || []) {
    const qty = Math.max(0, Number(a.qty) || 0);
    const unit = seatPrice(a.addon);
    const ufmv = Math.min(unit, Math.max(0, Number(a.addon?.fmv_cents) || 0));
    extras.push({ ...a, unit, ufmv });
    if (!qty) continue;
    total += qty * unit;
    fmv += qty * ufmv;
    if (unit > 0) items.push({ addon_id: a.addon.id, name: String(a.addon.name || ''), unit_cents: unit, quantity: qty });
  }
  return { total, fmv, contribution: total - fmv, seats, items, lines: out, addons: extras };
};

// A ticket or extra whose price lands between 1 cent and 99: Stripe can't
// take it on its own ("The smallest amount we can take online is $1.00.").
export const tooSmall = (sum) => sum.items.some((i) => i.unit_cents > 0 && i.unit_cents < 100) || (sum.total > 0 && sum.total < 100);

// "$1,250" or "$12.50", as the desk and the email say it.
// Written out by hand (no locale literal): the amounts read the same on
// every page.
const grouped = (n) => {
  const s = String(n);
  const out = [];
  for (let i = s.length; i > 0; i -= 3) out.unshift(s.slice(Math.max(0, i - 3), i));
  return out.join(',');
};
export const dollars = (c) => {
  const n = Math.round(Number(c) || 0);
  const a = Math.abs(n);
  const cents = a % 100;
  return `${n < 0 ? '-' : ''}$${grouped(Math.floor(a / 100))}${cents ? `.${String(cents).padStart(2, '0')}` : ''}`;
};

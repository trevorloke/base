// The money in a ticket order, worked out (EVENTS spec 4.5). Pure: no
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

// lines: [{ type, units }] → { total, fmv, contribution, seats, items }
// items: one Stripe line item per priced type ({ type_id, name, unit_cents,
// quantity }, quantity in tickets).
export const ticketMoney = (lines) => {
  let total = 0;
  let fmv = 0;
  let seats = 0;
  const items = [];
  for (const { type, units } of lines || []) {
    const n = Math.max(0, Number(units) || 0) * Math.max(1, Number(type?.seats_per) || 1);
    if (!n) continue;
    seats += n;
    total += n * seatPrice(type);
    fmv += n * seatFmv(type);
    if (seatPrice(type) > 0) items.push({ type_id: type.id, name: String(type.name || ''), unit_cents: seatPrice(type), quantity: n });
  }
  return { total, fmv, contribution: total - fmv, seats, items };
};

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

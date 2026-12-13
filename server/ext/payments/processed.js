// What was processed online, month by month — a read, and nothing more.
// It writes nothing, calls nobody and reads no setting; it holds no rate and
// works out no fee. No route and no screen use it yet.
//
//   processedByMonth(db, ws) → [{ month, mode, kind, over_limit, currency,
//                                 count, gross_cents, refunded_cents,
//                                 dispute_lost_cents }]
//
// ws is the campaign as apply.js loadWorkspace gives it: its id, and its
// settings for its time zone (limits.js tzOf, the clock paid_on is kept by).
// One line for each month, mode, kind, over-limit or not, and currency, of
// this campaign's payments only:
//   month      'YYYY-MM', in the campaign's own time zone
//   mode       live · test · unknown. Never added together here. A row
//              with no mode of its own (written before it was kept, or by
//              an older build still running beside this one) reads its
//              checkout's, as the next start will write it (sql.js
//              FILL_MODE); with its checkout gone too it is unknown, not
//              live
//   kind       donation · membership · ticket
//   over_limit true for a payment that landed over the contribution limit,
//              so no gift was logged and base.win refunds it: kept apart
//   count, gross_cents      the payments that landed that month (paid_on),
//                           and what they collected
//   refunded_cents          what went back by refund, in the month it was
//                           first recorded (refunded_at) — a March refund of
//                           a February payment is March's, and February's
//                           line stays as it was
//   dispute_lost_cents      what a lost dispute took back, in the month it
//                           was lost (dispute_lost_at)
//
// A payment never gives back more than it collected: the refund is at most
// the payment, and a lost dispute at most what the refunds left.
//
// What the rows cannot say is not guessed. Money that went back at a time
// the row does not hold (a row from before refunded_at and dispute_lost_at
// were kept) is on a line whose month is null. A payment keeps one time for
// its refunds, the first: a second part refunded in a later month is added
// to the month of the first.
import { tzOf } from './limits.js';

const KEY = ['month', 'mode', 'kind', 'over_limit', 'currency'];

export const processedByMonth = async (db, ws) => {
  const { rows } = await db.query(
    `with p as (
       select sp.kind, sp.over_limit, coalesce(sp.mode, co.mode, 'unknown') as mode, lower(sp.currency) as currency,
              sp.amount_cents, to_char(sp.paid_on, 'YYYY-MM') as paid_month,
              least(sp.refunded_cents, sp.amount_cents) as back,
              case when sp.status = 'dispute_lost'
                   then least(coalesce(sp.dispute_cents, sp.amount_cents), sp.amount_cents - least(sp.refunded_cents, sp.amount_cents))
                   else 0 end as lost,
              to_char(sp.refunded_at at time zone $2::text, 'YYYY-MM') as back_month,
              to_char(sp.dispute_lost_at at time zone $2::text, 'YYYY-MM') as lost_month
         from stripe_payments sp
         left join stripe_checkouts co on co.id = sp.checkout_id and co.workspace_id = sp.workspace_id
        where sp.workspace_id = $1
     ), parts as (
       select paid_month as month, mode, kind, over_limit, currency, 1 as n, amount_cents as gross, 0 as back, 0 as lost from p
       union all
       select back_month, mode, kind, over_limit, currency, 0, 0, back, 0 from p where back > 0
       union all
       select lost_month, mode, kind, over_limit, currency, 0, 0, 0, lost from p where lost > 0
     )
     select ${KEY.join(', ')}, sum(n) as count, sum(gross) as gross_cents, sum(back) as refunded_cents, sum(lost) as dispute_lost_cents
       from parts
      group by ${KEY.join(', ')}
      order by month nulls last, mode, kind, over_limit, currency`,
    [ws.id, tzOf(ws)],
  );
  return rows.map((r) => ({
    month: r.month || null,
    mode: r.mode,
    kind: r.kind,
    over_limit: !!r.over_limit,
    currency: r.currency,
    count: Number(r.count),
    gross_cents: Number(r.gross_cents),
    refunded_cents: Number(r.refunded_cents),
    dispute_lost_cents: Number(r.dispute_lost_cents),
  }));
};

// Reading the numbers (api.js, the brief, the Monday email). Visits come
// from site_stats_daily; what people sent comes from where it is already
// kept — site_actions (every website form), stripe_checkouts (what was
// given through them, paid or active) and ticket_orders (an event's
// orders made on the website) — so a conversion is never counted twice.
//
// What the website hosted elsewhere reports of itself (site_stats_daily
// dim 'conv', its script's baseInsights.convert) is no form sent through
// base.win and no money given: it is `reported`, apart from both, and a
// conversion it reports has no amount.
//
// "Visitors" over a range is the sum of each day's visitors: a mark lives
// one day, so the same person on two days is two (the screen says so).
// A funnel is approximate: a visitor with Do Not Track is not a view but
// may still send the form, and a plain post without JavaScript sends no
// "started".
import { tzOf } from './count.js';

const TOP = 10;
export const MAX_DAYS = 400;

export const addDays = (day, n) => {
  const [y, m, d] = String(day).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const goodDay = (s) => DAY.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

// The site filter for site_actions: '' the main site, a microsite's id,
// 'ext' the website hosted elsewhere (no site_actions), null every one.
const actionSite = (siteKey) => {
  if (siteKey === null || siteKey === undefined) return { sql: 'true', params: [] };
  if (siteKey === 'ext') return { sql: 'false', params: [] };
  if (siteKey === '') return { sql: 'sa.site_id is null', params: [] };
  return { sql: 'sa.site_id = $5::uuid', params: [siteKey] };
};

const statsRows = async (db, ws, { from, to, siteKey }) => (await db.query(
  `select day::text as day, dim, key, sum(views)::int as views, sum(visitors)::int as visitors, sum(starts)::int as starts,
          sum(conversions)::int as conversions, sum(amount_cents)::bigint as amount_cents
     from site_stats_daily
    where workspace_id = $1 and day between $2::date and $3::date and ($4::text is null or site_key = $4)
    group by day, dim, key`,
  [ws, from, to, siteKey ?? null],
)).rows.map((r) => ({ ...r, day: String(r.day).slice(0, 10), amount_cents: Number(r.amount_cents) }));

const actionRows = async (db, ws, tz, { from, to, siteKey, money }) => {
  const s = actionSite(siteKey);
  if (s.sql === 'false') return [];
  return (await db.query(
    `select (sa.created_at at time zone $4)::date::text as day, sa.kind, sa.page_id, sa.module_id, coalesce(sa.source, '') as source,
            count(*)::int as n,
            ${money ? "coalesce(sum(sc.amount_cents) filter (where sc.status in ('paid', 'active')), 0)::bigint" : '0::bigint'} as amount_cents
       from site_actions sa
       ${money ? 'left join stripe_checkouts sc on sc.id = sa.checkout_id and sc.workspace_id = sa.workspace_id' : ''}
      where sa.workspace_id = $1 and (sa.created_at at time zone $4)::date between $2::date and $3::date and ${s.sql}
      group by 1, 2, 3, 4, 5`,
    [ws, from, to, tz, ...s.params],
  )).rows.map((r) => ({ ...r, day: String(r.day).slice(0, 10), amount_cents: Number(r.amount_cents) }));
};

const ticketRows = async (db, ws, tz, { from, to, siteKey, money }) => {
  if (!(siteKey === null || siteKey === undefined || siteKey === '')) return { orders: 0, amount_cents: 0 };
  const r = (await db.query(
    `select count(*)::int as orders, coalesce(sum(total_cents) filter (where status in ('paid', 'partly_refunded')), 0)::bigint as amount_cents
       from ticket_orders
      where workspace_id = $1 and source = 'website' and status not in ('held', 'released', 'cancelled')
        and (created_at at time zone $4)::date between $2::date and $3::date`,
    [ws, from, to, tz],
  )).rows[0];
  return { orders: r?.orders || 0, ...(money ? { amount_cents: Number(r?.amount_cents || 0) } : {}) };
};

const sumBy = (rows, keyOf, fields) => {
  const m = new Map();
  for (const r of rows) {
    const k = keyOf(r);
    const cur = m.get(k) || Object.fromEntries(fields.map((f) => [f, 0]));
    for (const f of fields) cur[f] += Number(r[f]) || 0;
    m.set(k, cur);
  }
  return m;
};
// The ten biggest by `by`, then the rest as one "other" row.
const top = (m, by, n = TOP) => {
  const all = [...m.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => b[by] - a[by] || String(a.key).localeCompare(String(b.key)));
  const head = all.slice(0, n);
  const rest = all.slice(n);
  if (!rest.length) return head;
  const other = { key: null, other: rest.length };
  for (const f of Object.keys(rest[0]).filter((k) => k !== 'key')) other[f] = rest.reduce((s, r) => s + (Number(r[f]) || 0), 0);
  return [...head, other];
};

// Totals of one range: visitors, views, forms started, conversions (forms
// sent through base.win), reported (what the website hosted elsewhere says
// was sent there), raised (money only: what Stripe says was paid).
export const totalsFor = async (db, ws, { from, to, siteKey = null, money = false, tz = null }) => {
  const zone = tz || tzOf((await db.query('select settings from workspaces where id = $1', [ws])).rows[0] || {});
  const stats = await statsRows(db, ws, { from, to, siteKey });
  const acts = await actionRows(db, ws, zone, { from, to, siteKey, money });
  const tot = stats.filter((r) => r.dim === 'total');
  const conv = stats.filter((r) => r.dim === 'conv');
  return {
    visitors: tot.reduce((s, r) => s + r.visitors, 0),
    views: tot.reduce((s, r) => s + r.views, 0),
    starts: stats.filter((r) => r.dim === 'form').reduce((s, r) => s + r.starts, 0),
    conversions: acts.reduce((s, r) => s + r.n, 0),
    reported: conv.reduce((s, r) => s + r.conversions, 0),
    ...(money ? { raised_cents: acts.reduce((s, r) => s + r.amount_cents, 0) } : {}),
  };
};

// The screen's whole answer for one range and the one before it.
export const insightsFor = async (db, ws, { from, to, siteKey = null, money = false, tz }) => {
  const days = daysBetween(from, to);
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(from, -days);
  const stats = await statsRows(db, ws, { from, to, siteKey });
  const prevStats = await statsRows(db, ws, { from: prevFrom, to: prevTo, siteKey });
  const acts = await actionRows(db, ws, tz, { from, to, siteKey, money });
  const totals = await totalsFor(db, ws, { from, to, siteKey, money, tz });
  const prev = await totalsFor(db, ws, { from: prevFrom, to: prevTo, siteKey, money, tz });
  const of = (dim) => stats.filter((r) => r.dim === dim);

  // Every day of the range, the previous period's matching day beside it.
  const byDay = sumBy(of('total'), (r) => r.day, ['views', 'visitors']);
  const prevByDay = sumBy(prevStats.filter((r) => r.dim === 'total'), (r) => r.day, ['views', 'visitors']);
  const convByDay = sumBy(acts.map((r) => ({ day: r.day, n: r.n })), (r) => r.day, ['n']);
  const daily = [];
  for (let i = 0; i < days; i += 1) {
    const day = addDays(from, i);
    const p = prevByDay.get(addDays(prevFrom, i));
    daily.push({
      day, visitors: byDay.get(day)?.visitors || 0, views: byDay.get(day)?.views || 0, conversions: convByDay.get(day)?.n || 0,
      prev_day: addDays(prevFrom, i), prev_visitors: p?.visitors || 0, prev_views: p?.views || 0,
    });
  }

  const dimTop = (dim, by = 'visitors') => top(sumBy(of(dim), (r) => r.key, ['views', 'visitors']), by);
  // What people sent, by kind (and the money given through it); then what
  // the website hosted elsewhere reports, marked so, with no amount.
  const kinds = sumBy(acts.map((r) => ({ key: r.kind, count: r.n, amount_cents: r.amount_cents })), (r) => r.key, ['count', 'amount_cents']);
  const reported = sumBy(of('conv').map((r) => ({ key: `ext:${r.key}`, count: r.conversions })), (r) => r.key, ['count']);
  const byCount = (a, b) => b.count - a.count || a.kind.localeCompare(b.kind);
  const conversions = [
    ...[...kinds.entries()].map(([kind, v]) => ({ kind, count: v.count, ...(money ? { amount_cents: v.amount_cents } : {}) })).sort(byCount),
    ...[...reported.entries()].map(([kind, v]) => ({ kind, count: v.count, reported: true })).sort(byCount),
  ];
  const bySource = top(sumBy(acts, (r) => r.source || '', ['n']), 'n').map((r) => ({ key: r.key, count: r.n, ...(r.other ? { other: r.other } : {}) }));

  // The funnel, per form: the page's views → forms started → sent.
  const views = sumBy(of('pageid'), (r) => r.key, ['views']);
  const forms = new Map();
  const formOf = (pageId, moduleId, kind) => {
    const k = `${pageId}:${moduleId}:${kind}`;
    if (!forms.has(k)) forms.set(k, { page_id: pageId, module_id: moduleId, kind, views: views.get(pageId)?.views || 0, starts: 0, sent: 0 });
    return forms.get(k);
  };
  for (const r of of('form')) {
    const [pageId, moduleId, kind] = String(r.key).split(':');
    if (pageId && moduleId && kind) formOf(pageId, moduleId, kind).starts += r.starts;
  }
  for (const r of acts) if (r.page_id && r.module_id) formOf(String(r.page_id), r.module_id, r.kind === 'ticket' ? 'tickets' : r.kind).sent += r.n;
  const ids = [...new Set([...forms.values()].map((f) => f.page_id))].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  const pages = ids.length ? (await db.query(
    `select id, slug, coalesce(nullif(published->>'title', ''), title) as title from site_pages where workspace_id = $1 and id = any($2::uuid[])`,
    [ws, ids],
  )).rows : [];
  const pageBy = new Map(pages.map((p) => [String(p.id), p]));
  const funnel = [...forms.values()].map((f) => ({ ...f, slug: pageBy.get(f.page_id)?.slug ?? null, title: pageBy.get(f.page_id)?.title ?? null }))
    .sort((a, b) => b.sent - a.sent || b.starts - a.starts || b.views - a.views);

  return {
    range: { from, to, days, prev_from: prevFrom, prev_to: prevTo },
    totals, prev, daily,
    pages: top(sumBy(of('page'), (r) => r.key, ['views', 'visitors']), 'views'),
    referrers: dimTop('referrer'),
    sources: dimTop('source'),
    mediums: dimTop('medium'),
    campaigns: dimTop('campaign'),
    devices: dimTop('device'),
    langs: dimTop('lang'),
    countries: dimTop('country'),
    conversions,
    conversions_by_source: bySource,
    tickets: await ticketRows(db, ws, tz, { from, to, siteKey, money }),
    funnel,
  };
};

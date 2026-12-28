// One meter for every outside service that base.win pays for by use and
// bills on to the campaign: texts, calls, email, website translation and
// Google address lookups and map tiles, and the campaign number's monthly
// rent. (Agents keep their own per-run record,
// ext/agents; the Usage screen adds them in.)
//
//   meter(service, units, { kind, billable, workspaceId })
//       called at the one place each service leaves the server, only after
//       the provider took it. It never throws and never waits: the count is
//       held in memory and written by flushUsage (every 30 s, and before
//       anything reads it).
//   flushUsage(db)      adds what is held to service_usage, a row per
//                       campaign, day, service and kind
//   usageOf(db, ws, { days })   what a campaign pays, service by service
//
// Money is kept in millionths of a dollar: one email costs a fraction of a
// cent. cost_micros is what base.win is billed, worked out from PRICES;
// charge_micros is what the campaign pays, USAGE_MARKUP times that. A row
// that is not billable (email the product can't work without: sign-in,
// security, receipts) carries a cost and a charge of zero.
//
// PRICES are base.win's own estimate of each provider's price per unit, in
// millionths of a dollar. base.win sets its real ones in BASE_USAGE_PRICES
// (JSON, e.g. {"text": 7900, "email": 400}); a row keeps the price of the
// day it was counted.
//
// A server holds one campaign in production, so a send that doesn't know
// its campaign (a job, a webhook) is counted with no campaign and shown to
// the one campaign the server holds. On a server with several (staging,
// the demo), those rows belong to nobody's screen.

import { serviceOff } from './services.js';

export const USAGE_MARKUP = 3;
export const SERVICES = {
  text: { unit: 'segment' },
  call: { unit: 'minute' },
  email: { unit: 'email' },
  translate: { unit: 'character' },
  lookup: { unit: 'lookup' },
  map: { unit: 'tile' },
  number: { unit: 'month' },
};
const PRICES = { text: 8300, call: 14000, email: 900, translate: 20, lookup: 17000, map: 600, number: 1_150_000 };

export const priceOf = (service) => {
  let own = null;
  try { own = JSON.parse(process.env.BASE_USAGE_PRICES || 'null'); } catch { own = null; }
  const n = Number(own?.[service]);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : PRICES[service] ?? 0;
};

// How many segments a text is billed as: 160 characters in the plain set
// (153 each once it is split), 70 (67) when any character is outside it.
const GSM = /^[A-Za-z0-9 \r\n@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà^{}\\[~\]|€]*$/;
export const textSegments = (body) => {
  const s = String(body || '');
  if (!s) return 1;
  const [one, each] = GSM.test(s) ? [160, 153] : [70, 67];
  const n = [...s].length;
  return n <= one ? 1 : Math.ceil(n / each);
};

const held = new Map();
export const meter = (service, units = 1, { kind = '', billable = true, workspaceId = null } = {}) => {
  try {
    const n = Math.max(0, Math.round(Number(units) || 0));
    if (!SERVICES[service] || !n) return;
    const day = new Date().toISOString().slice(0, 10);
    const cost = billable ? n * priceOf(service) : 0;
    const key = JSON.stringify([workspaceId, day, service, String(kind).slice(0, 40)]);
    const row = held.get(key) || { units: 0, cost: 0 };
    held.set(key, { units: row.units + n, cost: row.cost + cost });
  } catch { /* a count never breaks a send */ }
};

export const USAGE_SQL = `
create table if not exists service_usage (
  workspace_id uuid,
  day date not null,
  service text not null,
  kind text not null default '',
  units bigint not null default 0,
  cost_micros bigint not null default 0,
  charge_micros bigint not null default 0
);
create unique index if not exists service_usage_one on service_usage ((coalesce(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid)), day, service, kind);
`;

let flushing = Promise.resolve();
export const flushUsage = (db) => {
  const rows = [...held.entries()];
  held.clear();
  flushing = flushing.then(async () => {
    for (const [key, v] of rows) {
      const [ws, day, service, kind] = JSON.parse(key);
      try {
        await db.query(
          `insert into service_usage (workspace_id, day, service, kind, units, cost_micros, charge_micros) values ($1, $2, $3, $4, $5, $6, $7)
           on conflict ((coalesce(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid)), day, service, kind)
           do update set units = service_usage.units + excluded.units, cost_micros = service_usage.cost_micros + excluded.cost_micros,
                         charge_micros = service_usage.charge_micros + excluded.charge_micros`,
          [ws, day, service, kind, v.units, v.cost, v.cost * USAGE_MARKUP],
        );
      } catch (e) {
        // Not written: held again for the next flush.
        const again = held.get(key) || { units: 0, cost: 0 };
        held.set(key, { units: again.units + v.units, cost: again.cost + v.cost });
        console.error(`usage not written (${String(e.message).slice(0, 120)}); kept for the next try`);
      }
    }
  });
  return flushing;
};
// The campaign's phone number is rented by the month: one row a month on a
// server that has a number, written once (the first of the month is its day).
export const rentNumber = async (db) => {
  if (!String(process.env.TWILIO_ACCOUNT_SID || '').trim() || !String(process.env.TWILIO_FROM || '').trim()) return false;
  // No rent is passed on while the campaign has texts and calls off.
  if (serviceOff('number')) return false;
  const cost = priceOf('number');
  const r = await db.query(
    `insert into service_usage (workspace_id, day, service, kind, units, cost_micros, charge_micros)
     values (null, date_trunc('month', current_date)::date, 'number', '', 1, $1, $2)
     on conflict ((coalesce(workspace_id, '00000000-0000-0000-0000-000000000000'::uuid)), day, service, kind) do nothing`,
    [cost, cost * USAGE_MARKUP],
  );
  return (r.affectedRows ?? r.rowCount ?? 0) > 0;
};
export const startUsageFlush = (db, everyMs = 30_000) => setInterval(() => {
  flushUsage(db);
  rentNumber(db).catch((e) => console.error(`number rent not counted (${String(e.message).slice(0, 120)})`));
}, everyMs).unref?.();
export const _forgetUsageForTest = () => held.clear();

// What a campaign pays. base.win's own cost never leaves this file's table.
export const usageOf = async (db, workspaceId, { days = 30 } = {}) => {
  await flushUsage(db);
  const alone = Number((await db.query('select count(*)::int as n from workspaces')).rows[0].n) === 1;
  const rows = (await db.query(
    `select service, kind, sum(units)::bigint as units, sum(charge_micros)::bigint as charge_micros
       from service_usage
      where (workspace_id = $1 or ($2 and workspace_id is null)) and day > current_date - $3::int
      group by service, kind order by service, kind`, [workspaceId, alone, days],
  )).rows;
  return rows.map((r) => ({
    service: r.service, kind: r.kind, unit: SERVICES[r.service]?.unit || 'unit', units: Number(r.units),
    charge_cents: Math.ceil(Number(r.charge_micros) / 10_000),
  }));
};

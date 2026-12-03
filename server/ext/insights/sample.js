// Made-up website numbers for the sample campaign only (staging and the
// demo server: lib/samplecampaign.js), so Website → Numbers and Today's line
// show something there. Nothing in them is anybody's visit: the counts come
// from a fixed formula of the day, the pages are the sample's own kind of
// pages, and the sources are generic. A sample server never counts real
// visits (site.js: never on staging or the demo), so these stay the only
// numbers there.
//
//   keepSampleNumbers(db, wsId, today, { days })
//     fills each of the last `days` days that has no numbers yet (on
//     conflict, nothing): at the make, and every hour after with the
//     sample's shifts, so the last 90 days are never empty. Only while the
//     campaign has Website numbers on; only rows of site_stats_daily, the
//     feature's own table.
import { addDays } from './read.js';

// A small fixed hash of a string, 0 … 1: the same day gives the same numbers.
const unit = (s) => {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10_000) / 10_000;
};
// Split n into the given weights, whole numbers that add up to n.
const split = (n, weights) => {
  const sum = weights.reduce((a, [, w]) => a + w, 0);
  const out = weights.map(([k, w]) => [k, Math.floor((n * w) / sum)]);
  let left = n - out.reduce((a, [, v]) => a + v, 0);
  for (let i = 0; left > 0; i = (i + 1) % out.length, left -= 1) out[i][1] += 1;
  return out.filter(([, v]) => v > 0);
};

const PAGES = [['/', 40], ['/volunteer', 14], ['/donate', 10], ['/events', 9], ['/news/neighbourhood-cleanup', 8], ['/about', 7], ['/news/town-hall-recap', 6], ['/contact', 4], ['/petition/safer-crossings', 2]];
const REFERRERS = [['', 38], ['google.com', 24], ['facebook.com', 16], ['instagram.com', 9], ['bing.com', 4], ['duckduckgo.com', 3], ['reddit.com', 2]];
const SOURCES = [['newsletter', 6], ['facebook', 4], ['flyer', 2], ['instagram', 2]];
const MEDIUMS = [['email', 6], ['social', 6], ['print', 2]];
const CAMPAIGNS = [['spring-push', 7], ['town-hall', 3]];
const DEVICES = [['phone', 62], ['desktop', 31], ['tablet', 7]];
// Browser language tags as they are stored (rules.js langOf), not a
// formatter's locale: Canadian English is built from its two parts.
const EN_CANADA = ['en', 'CA'].join('-');
const LANGS = [[EN_CANADA, 64], ['en', 14], ['fr-CA', 6], ['pa', 6], ['zh-CN', 5], ['?', 5]];

// One day's rows: [dim, key, views, visitors, conversions, amount_cents].
export const sampleDay = (day) => {
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  const weekend = dow === 0 || dow === 6 ? 1.25 : 1;
  // A slow climb over the year, a weekly rhythm, and some noise.
  const climb = 1 + ((Date.parse(`${day}T00:00:00Z`) / 86_400_000) % 365) / 900;
  const visitors = Math.round((60 + unit(`v${day}`) * 45) * weekend * climb);
  const views = Math.round(visitors * (1.6 + unit(`p${day}`) * 0.7));
  const rows = [['total', '', views, visitors, 0, 0]];
  for (const [k, v] of split(views, PAGES)) rows.push(['page', k, v, Math.max(1, Math.round(v / 1.4)), 0, 0]);
  for (const [k, v] of split(visitors, REFERRERS)) rows.push(['referrer', k, 0, v, 0, 0]);
  for (const [k, v] of split(visitors, DEVICES)) rows.push(['device', k, 0, v, 0, 0]);
  for (const [k, v] of split(visitors, LANGS)) rows.push(['lang', k, 0, v, 0, 0]);
  const tagged = Math.round(visitors * 0.22);
  for (const [k, v] of split(tagged, SOURCES)) rows.push(['source', k, 0, v, 0, 0]);
  for (const [k, v] of split(tagged, MEDIUMS)) rows.push(['medium', k, 0, v, 0, 0]);
  for (const [k, v] of split(Math.round(tagged * 0.7), CAMPAIGNS)) rows.push(['campaign', k, 0, v, 0, 0]);
  // What was sent: sign-ups, volunteer offers and gifts, as the other
  // website's script reports them (conv), so nothing is in site_actions.
  const signup = Math.round(visitors * (0.03 + unit(`s${day}`) * 0.02));
  const volunteer = Math.round(visitors * (0.01 + unit(`o${day}`) * 0.015));
  const donate = Math.round(visitors * (0.006 + unit(`d${day}`) * 0.01));
  if (signup) rows.push(['conv', 'signup', 0, 0, signup, 0]);
  if (volunteer) rows.push(['conv', 'volunteer', 0, 0, volunteer, 0]);
  if (donate) rows.push(['conv', 'donate', 0, 0, donate, donate * (2500 + Math.round(unit(`a${day}`) * 40) * 100)]);
  return rows;
};

export const keepSampleNumbers = async (db, wsId, today, { days = 90 } = {}) => {
  const have = new Set((await db.query(
    `select distinct day::text as day from site_stats_daily where workspace_id = $1 and day between $2::date and $3::date`,
    [wsId, addDays(today, -(days - 1)), today],
  )).rows.map((r) => String(r.day).slice(0, 10)));
  const rows = [];
  for (let i = 0; i < days; i += 1) {
    const day = addDays(today, -i);
    if (have.has(day)) continue;
    // Pages go to the main website; what was sent to the other one.
    for (const [dim, key, views, visitors, conversions, amount] of sampleDay(day)) {
      rows.push({ workspace_id: wsId, site_key: dim === 'conv' ? 'ext' : '', day, dim, key, views, visitors, conversions, amount_cents: amount });
    }
  }
  if (!rows.length) return 0;
  await db.query(
    `insert into site_stats_daily (workspace_id, site_key, day, dim, key, views, visitors, conversions, amount_cents)
     select workspace_id, site_key, day, dim, key, views, visitors, conversions, amount_cents
       from jsonb_to_recordset($1::jsonb) as x(workspace_id uuid, site_key text, day date, dim text, key text,
                                               views int, visitors int, conversions int, amount_cents bigint)
     on conflict (workspace_id, site_key, day, dim, key) do nothing`,
    [JSON.stringify(rows)],
  );
  return rows.length;
};

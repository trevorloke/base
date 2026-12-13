// What the renderer gets as `data` (SITE.md), read live from base.win:
//
//   posts      [{ slug, title, excerpt, image, published_at }]  newest first, published only
//   events     [{ id, title, starts_at, ends_at, location, spots_left, lat, lng, drop_in? }]
//              upcoming shifts the desk made public that are events (the
//              Event kind: shared/shiftkinds.js); spots_left null when
//              there's no limit (booked = assigned or confirmed, as the app
//              counts); lat/lng: the pin of its saved place, when it has one.
//              A place nobody has named has no words ('') — only its pin:
//              the card says "See the map", never its coordinates
//   shifts     the same rows for every other kind — the volunteer openings.
//              A shift made before kinds has none and is in both lists, as
//              it always was
//   counts     { members, signatures: { [campaignId]: n } }  members: null
//              for a campaign with no membership
//   campaigns  { [id]: { id, slug, kind, title, excerpt, statement, goal, count, status } }
//   membership true for a campaign whose set-up brings a membership (the
//              Join section draws only then)
//   payments   { ready, limit_cents, monthly_max_cents }  this year's limit (lib/cap.js);
//              membership_suggested: the membership's usual amounts, where there is one
//   roles      [string]  the volunteer roles base.win offers
//   guide      the voter guide as the public may see it (ext/voteguide
//              publicGuide: not_out until published; a draft in a
//              preview), with the server's clock at drawing (now) and the
//              campaign's city and province for Directions
//
// A few small indexed reads; the page cache (cache.js) keeps the drawn page.
import { onIn } from '../gatherings/switch.js';
import { VOLUNTEER_ROLES } from '@base-win/shared/canvass';
import { SHIFT_KIND_CODES, SITE_KINDS, pinPoint } from '@base-win/shared/shiftkinds';
import { capFor } from '../../lib/cap.js';
import { paymentsReady } from './payments.js';
import { envName } from '../../lib/envname.js';
import { city, province } from '../../lib/org.js';
import { now as clockNow } from '../../lib/clock.js';
import { guideFor, publicGuide } from '../voteguide/read.js';
import { preset, brandHas } from '../../lib/preset.js';

const iso = (d) => (d instanceof Date ? d.toISOString() : d ? new Date(d).toISOString() : null);
const parseJ = (v, d) => (typeof v === 'string' ? JSON.parse(v) : (v ?? d));

// The contribution year: the campaign's calendar year (Pacific for BC).
export const campaignYear = (ws) => {
  const tz = ws?.settings?.tz || 'America/Vancouver';
  try { return Number(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric' }).format(new Date())); } catch { return new Date().getUTCFullYear(); }
};

// This year's limit and the most a month may be (a twelfth, whole dollars).
export const limitsFor = async (q, ws) => {
  const rule = await capFor(q, ws.jurisdiction, campaignYear(ws), ws.settings || {});
  if (!rule) return { limit_cents: null, monthly_max_cents: null };
  return { limit_cents: rule.capCents, monthly_max_cents: Math.floor(rule.capCents / 12 / 100) * 100 };
};

export const loadPosts = async (q, ws, limit = 24) => (await q.query(
  `select slug, title, excerpt, image, published_at from site_posts
    where workspace_id = $1 and deleted_at is null and status = 'published' and published_at <= now()
    order by published_at desc, created_at desc limit $2`, [ws.id, limit],
)).rows.map((r) => ({ slug: r.slug, title: r.title, excerpt: r.excerpt || '', image: parseJ(r.image, {}) || {}, published_at: iso(r.published_at) }));

// Upcoming public shifts for one of the website's lists — 'event' or
// 'opening' — soonest first. The kind decides the list (ext/schedule); a
// shift with no kind (or one this build doesn't know) is in both.
// A shift that is an event's page (ext/gatherings, while its switch is on)
// counts its seats from tickets only: its bookings became tickets.
const EVENT_BOOKED = `(select case when g.id is null then
            (select count(*)::int from shift_assignments a
              where a.shift_id = s.id and a.workspace_id = s.workspace_id and a.status in ('assigned', 'confirmed'))
          else (select count(*)::int from tickets t where t.gathering_id = g.id
                  and (t.status in ('issued', 'checked_in') or (t.status = 'held' and t.held_until > now()))) end
     from (select (select x.id from gatherings x where x.shift_id = s.id and x.deleted_at is null) as id) g) as booked`;
// An event that shows its address only to people who RSVP (a house party,
// gatherings.address_after_booking): no words, no pin, on any public list.
export const HIDE_PLACE = `exists (select 1 from gatherings hg where hg.shift_id = s.id and hg.workspace_id = s.workspace_id
            and hg.deleted_at is null and hg.address_after_booking) as hide_place`;
export const loadEvents = async (q, ws, limit = 24, list = 'event') => (await q.query(
  onIn(ws?.settings) ? `select s.id, s.title, s.kind, s.starts_at, s.ends_at, s.location, s.capacity, s.drop_in, pl.lat, pl.lng,
          ${EVENT_BOOKED}, ${HIDE_PLACE}, eg.max_guests as event_guests, eg.ask_needs as event_needs,
          case when eg.published_at is not null then eg.slug end as event_page
     from shifts s left join places pl on pl.id = s.place_id
     left join gatherings eg on eg.shift_id = s.id and eg.workspace_id = s.workspace_id and eg.deleted_at is null and eg.cancelled_at is null
    where s.workspace_id = $1 and s.deleted_at is null and s.public and coalesce(s.ends_at, s.starts_at) >= now()
      and (s.kind is null or s.kind = any($3::text[]) or not (s.kind = any($4::text[])))
    order by s.starts_at, s.id limit $2` : `select s.id, s.title, s.kind, s.starts_at, s.ends_at, s.location, s.capacity, s.drop_in, pl.lat, pl.lng,
          (select count(*)::int from shift_assignments a
            where a.shift_id = s.id and a.workspace_id = s.workspace_id and a.status in ('assigned', 'confirmed')) as booked
     from shifts s left join places pl on pl.id = s.place_id
    where s.workspace_id = $1 and s.deleted_at is null and s.public and coalesce(s.ends_at, s.starts_at) >= now()
      and (s.kind is null or s.kind = any($3::text[]) or not (s.kind = any($4::text[])))
    order by s.starts_at, s.id limit $2`, [ws.id, limit, SITE_KINDS[list] || SITE_KINDS.event, SHIFT_KIND_CODES],
)).rows.map((s) => {
  // Words that are only a pin's coordinates: no words, the pin (its place's,
  // else the words' own) gives the card its map.
  const pin = pinPoint(s.location);
  const hide = Boolean(s.hide_place);
  return {
    id: s.id, title: s.title, kind: s.kind || null, starts_at: iso(s.starts_at), ends_at: iso(s.ends_at), location: pin || hide ? '' : s.location || '',
    ...(s.drop_in ? { drop_in: true } : {}),
    spots_left: s.capacity ? Math.max(0, s.capacity - s.booked) : null,
    // An event's RSVP form asks how many guests they bring and about their
    // needs, when the event does (only while events are on: never a key
    // otherwise, so the page is as it was).
    ...(s.event_guests > 0 ? { guests: Math.min(20, s.event_guests) } : {}),
    ...(s.event_needs ? { needs: true } : {}),
    // Its own page (/events/<slug>), when it has one.
    ...(s.event_page ? { page: s.event_page } : {}),
    lat: hide ? null : s.lat == null ? pin?.lat ?? null : Number(s.lat), lng: hide ? null : s.lng == null ? pin?.lng ?? null : Number(s.lng),
  };
});

// The voter guide from its memo (one read of rev at most every 5 s).
export const loadGuide = async (q, ws, { now = clockNow(), draft = false, siteId = null } = {}) => ({
  ...publicGuide(await guideFor(q, ws), now, { draft, siteId }),
  where: { city: city(), province: province() },
});

export const loadData = async (q, ws, { posts = 24, now, draft = false, siteId = null } = {}) => {
  const membership = brandHas('membership');
  const [postRows, events, shifts, members, sigs, campaigns, limits, ready] = [
    await loadPosts(q, ws, posts),
    await loadEvents(q, ws, 24, 'event'),
    await loadEvents(q, ws, 24, 'opening'),
    membership ? (await q.query(
      `select count(distinct person_id)::int as n from member_terms
        where workspace_id = $1 and voided_at is null and starts_on <= current_date and ends_on >= current_date`, [ws.id],
    )).rows[0].n : null,
    (await q.query(
      `select campaign_id, count(distinct person_id)::int as n from site_actions
        where workspace_id = $1 and campaign_id is not null and kind in ('petition', 'pledge') group by campaign_id`, [ws.id],
    )).rows,
    (await q.query(
      `select id, slug, kind, title, excerpt, statement, goal, status from site_campaigns
        where workspace_id = $1 and deleted_at is null order by created_at`, [ws.id],
    )).rows,
    await limitsFor(q, ws),
    await paymentsReady(),
  ];
  const signatures = Object.fromEntries(sigs.map((r) => [r.campaign_id, r.n]));
  return {
    posts: postRows,
    events,
    shifts,
    counts: { members, signatures },
    campaigns: Object.fromEntries(campaigns.map((c) => [c.id, {
      id: c.id, slug: c.slug, kind: c.kind, title: c.title, excerpt: c.excerpt || '', statement: c.statement || '',
      goal: c.goal == null ? null : Number(c.goal), count: signatures[c.id] || 0, status: c.status,
    }])),
    ...(membership ? { membership: true } : {}),
    // demo: the public demo, where online giving is never connected (the form says so).
    payments: { ready, ...limits, ...(membership ? { membership_suggested: preset().membership.suggested } : {}), ...(envName() === 'demo' ? { demo: true } : {}) },
    roles: VOLUNTEER_ROLES.map((r) => r.label),
    guide: await loadGuide(q, ws, { now, draft, siteId }),
  };
};

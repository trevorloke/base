// The workspace API. Reads are cursor-paginated and workspace-scoped; writes
// go exclusively through POST /api/actions/:name. GET /api/events is the
// sync protocol AND the public API — the same endpoint the app uses — and
// GET /api/export is the contractual one-click full-fidelity export.
import { setting } from '@base-win/shared/old-names';
import { mayRun, decide, decideArea, areaOfPath, areasFor } from '../lib/perms.js';
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import { compress } from 'hono/compress';
import { getDb } from '../db/client.js';
import { loadContext, SESSION_COOKIE, scopeAllows, GOTV_ONLY } from '../lib/auth.js';
import { openWhileSettingUp, SETUP_FIRST } from '../lib/twostep.js';
import { runAction, verifyChain } from '../lib/events.js';
import { ACTIONS, httpError } from '../actions/index.js';
import { tierFor } from '../lib/tiers.js';
import { emailConfigured, textConfigured } from '../lib/notify.js';
import { RECORD_TYPES } from '@base-win/shared/registry';
import { staleTimeZoneData } from '../lib/tzcheck.js';
import { startOfDay } from '../lib/tzsql.js';
import { DEFAULT_TZ } from '../lib/org.js';
import { crossSiteWrite } from '../lib/guard.js';
import dataRoutes from './data.js';
import { pointInPolygon, groupDoors, walkOrder } from '../lib/geo.js';
import { doorSql, doorCivicSql, doorUnitSql, doorUnitKindSql, FRESH, doorOfParts, markHouses } from '../lib/doors.js';
import { doorParts, doorKey, unitWords, houseCompare, placeOf } from '../../shared/units.js';
import { groupPlaces, REACH } from '@base-win/shared/buildings';
import { checkCap } from '../lib/cap.js';
import { campaignDay } from '../lib/gifts.js';
import { EXTENSIONS } from '../ext.js';
import { privateFieldIds } from '../ext/fields/people.js';
import { VOLUNTEER_IDS_SQL } from '../ext/volunteers/data.js';
import { runHooks } from '../lib/hooks.js';
import { forViewer, loginEmail } from '../lib/viewer.js';
import { geoBox } from '../lib/org.js';
import { RATING_CODE_RE } from '@base-win/shared/scale';
import { personsWhere, joinWhere } from '../lib/audience.js';
import { azKey, azAfter } from '../lib/az.js';
import { mayReach, address, person, person as personCols, noCallSql, whyNotSql, NO_CONTACT } from '../lib/reach.js';
// Which saved newsletter / press rows Try again would reach (ext/abtests).
import { goingRow, repeatRow, retryable, sendJobOn } from '../ext/abtests/send.js';
import { notSuppressed } from '../lib/mail/index.js';
import { attachmentsOf } from '../ext/abtests/attach.js';
import { onMedia } from '../ext/media/rules.js';
import { toWords } from '@base-win/shared/email/words';
// The open pass (ext/passes) and the door rule it shares with the phone.
import { openPass, listedWhere } from '../ext/passes/rule.js';
import { doorState, inPass } from '@base-win/shared/passes';
// Where people use the app: never a website domain (ext/site).
import { hostOfRequest, noteAppHost } from '../ext/site/store.js';
// The records a maybe one donor names, by name (ext/payments).
import { maybesNamed } from '../ext/payments/limits.js';
// The caller's own booking on a shift, one rule everywhere (ext/schedule).
import { myBookingSql } from '../ext/schedule/hours.js';
// Whether a volunteer may move this person (ext/core: a pin in their turf).
import { inMyTurf } from '../ext/core/index.js';
import { deskList } from '../ext/todaycounts/index.js';
import { guideLangs } from '../ext/voteguide/read.js';
// Live GOTV (ext/voted): who may see who voted, and the voting-day lock wait.
import { GOTV_LOCKED, gotvLockMs, gotvRead, rowLimit } from '../ext/voted/scope.js';
import { votedCol, scopeOf } from '../ext/voted/state.js';
// What a visit as base.win support may not do (ext/operator).
import { deniedForEntry, deniedOnVisit, NOT_AS_SUPPORT, NOT_ON_VISIT, SUPPORT_SQL, emailShown } from '../ext/operator/index.js';
import { seesPrivate } from '../ext/operator/visits.js';
import { GONE, withoutDeleted, wasDeleted } from '../ext/deletepeople/gone.js';

// Gift rows flagged as maybe one donor (idsOf: the ids a row names, as
// stored) get maybe_same_as: those records by name, as things stand.
const nameMaybes = async (db, wsId, rows, idsOf) => {
  const named = await maybesNamed(db, wsId, rows.filter((g) => Array.isArray(idsOf(g)) && idsOf(g).length).map((g) => g.id));
  for (const g of rows) if (named.has(g.id)) g.maybe_same_as = named.get(g.id);
};

// A date column as YYYY-MM-DD (both backends hand back a Date at UTC midnight).
const dateOnly = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

const app = new Hono();

// A write must come from the app itself (lib/guard.js): the browser says
// same-origin (or nothing), and the body is JSON. A form on another site —
// or another host under the campaign's domain — can't post with the cookie.
app.use('*', async (c, next) => {
  const why = crossSiteWrite(c);
  if (why) return c.json({ error: why }, c.req.header('sec-fetch-site') && !/JSON/.test(why) ? 403 : 415);
  await next();
});

// Auth + context middleware.
app.use('*', async (c, next) => {
  const db = await getDb();
  const ctx = await loadContext(db, getCookie(c, SESSION_COOKIE));
  if (!ctx) return c.json({ error: 'not signed in' }, 401);
  // An election-day code's sign-in works for Who voted only (lib/auth.js).
  if (!scopeAllows(ctx, c.req.method, c.req.path)) return c.json({ error: GOTV_ONLY }, 403);
  // In as base.win support (ext/operator): not its own sign-in methods, the
  // campaign's consent, or password links.
  if (deniedForEntry(ctx, c.req.method, c.req.path)) return c.json({ error: NOT_AS_SUPPORT }, 403);
  // On a visit (ext/operator/visits.js): no invites, roles, areas or downloads.
  if (deniedOnVisit(ctx, c.req.method, c.req.path, c.req.query())) return c.json({ error: NOT_ON_VISIT }, 403);
  // Two-step sign-in the campaign requires for this role and not set up yet
  // (lib/twostep.js): the set-up answers, nothing else does. 401, so the
  // phone keeps anything still to send until it's done.
  if (ctx.twoStep?.mustSetUp && !openWhileSettingUp(c.req.method, c.req.path)) {
    return c.json({ error: SETUP_FIRST, two_step: 'set_up' }, 401);
  }
  // Public base URL for links in outbound mail (unsubscribe).
  ctx.publicUrl = (setting('BASE_PUBLIC_URL') || `${new URL(c.req.url).origin}${c.env?.base || ''}`).replace(/\/$/, '');
  // The host this request came in on (the app answers there: never a website
  // domain), as the site gate reads it, noted for the saves to come
  // (ext/site/store.js hostOfRequest, noteAppHost).
  ctx.host = hostOfRequest(c);
  // The browser's own Origin header, as sent: adding a passkey ties it to
  // that address (lib/passkeys.js originOf checks its shape).
  ctx.origin = c.req.header('origin') || null;
  await noteAppHost(db, ctx.host);
  c.set('db', db);
  c.set('ctx', ctx);
  // When this campaign last deleted people (ext/deletepeople): a phone whose
  // kept copies are older drops them and loads fresh.
  if (ctx.workspace.settings?.peopleDeletedAt) c.header('X-People-Deleted-At', String(ctx.workspace.settings.peopleDeletedAt));
  await next();
});

// '/surveys/:id/results' → /^\/api\/surveys\/[^/]+\/results$/ (a RegExp passes through).
const pathPattern = (p) => (p instanceof RegExp ? p : new RegExp(`^/api${p
  .split('/').map((seg) => (seg.startsWith(':') ? '[^/]+' : seg.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'))).join('/')}$`));

// Volunteers canvass, phone, and place signs; they never see money, the
// subscriber/signature lists, the raw event log, the campaign-wide contact
// feed (who knocked whom, with notes), or bulk exports.
const DESK_ONLY_READS = [
  /^\/api\/records\//, /^\/api\/export$/, /^\/api\/events$/, /^\/api\/audit\/verify$/,
  /^\/api\/subscriptions$/, /^\/api\/blasts$/, /^\/api\/members$/,
  /^\/api\/contacts$/, /^\/api\/shifts\/board$/,
  // Feature modules name their own desk-only reads (paths under /api).
  ...EXTENSIONS.flatMap((e) => (e.deskOnlyReads || []).map(pathPattern)),
];

// What a volunteer's browser may receive about a person (lib/viewer.js):
// phone and address, never anyone else's email, never a money tag. Applied
// to every person row a volunteer reads: /persons, /persons/:id, /map/doors
// and /turfs/:id/walk (and the features' own person rows, "My people").
// …unless a manager granted them the area, and never an area a manager
// denied this person or their role (lib/perms.js).
app.use('*', async (c, next) => {
  const ctx = c.get('ctx');
  const d = decideArea(ctx.perms, areaOfPath(c.req.path));
  if (d === false) return c.json({ error: 'not for you — ask a manager under Admin → Permissions' }, 403);
  if (ctx.role === 'volunteer' && c.req.method === 'GET' && d !== true
      && DESK_ONLY_READS.some((re) => re.test(c.req.path))) {
    return c.json({ error: 'volunteers cannot view this' }, 403);
  }
  await next();
});

// Live GOTV (ext/voted): the reads that carry who voted get this person's
// GOTV state once (kept 5 s per campaign): practice marks over voted_at for
// someone practising, and a volunteer's people kept to their own turfs and
// phone banks while GOTV is on.
const GOTV_READS = /^\/api\/(map|persons|turfs|passes|buildings)(\/|$)/;
app.use('*', async (c, next) => {
  const ctx = c.get('ctx');
  if (c.req.method === 'GET' && GOTV_READS.test(c.req.path)) ctx.gotv = await gotvRead(c.get('db'), ctx);
  await next();
});
// The voted_at a field read carries (ext/voted votedCol), on the unaliased table.
const doorCols = (ctx) => (ctx.gotv?.overlay ? DOOR_COLS.replace('voted_at', `${votedCol(ctx.gotv, 'persons')} as voted_at`) : DOOR_COLS);

// Path ids are uuids; anything else is simply not found (not a 500).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const badId = (c) => !UUID_RE.test(c.req.param('id') || '');

// ── Actions: the only write path ──
app.post('/actions/:name', async (c) => {
  const name = c.req.param('name');
  const action = Object.hasOwn(ACTIONS, name) ? ACTIONS[name] : null;
  if (!action) return c.json({ error: `unknown action '${name}'` }, 404);
  const ctx = c.get('ctx');
  if (!mayRun(ctx, name, action)) {
    return c.json({ error: `role '${ctx.role}' may not perform ${name}` }, 403);
  }
  const parsed = action.input.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    return c.json({ error: `${i.path.join('.') || 'input'}: ${i.message}` }, 400);
  }
  // A write about someone since deleted (a phone's queued knock, or a
  // queued "new person" with that id) never brings them back: 410. One that
  // names several people goes on for the rest, and says how many it left out.
  if (name !== 'person.delete') {
    const live = await withoutDeleted(c.get('db'), ctx, parsed.data);
    if (live.subject) return c.json({ error: GONE, deleted: true }, 410);
    if (live.leftOut) { parsed.data = live.input; c.header('X-Deleted-Left-Out', String(live.leftOut)); }
  }
  try {
    // Slow work that must never hold the campaign's write lock (a slow
    // hash): done first, and handed to the handler.
    const ready = action.before ? await action.before(c.get('db'), ctx, parsed.data) : undefined;
    // A voting day's marks and knocks never queue long for the campaign's
    // lock: 503 after 5 s, which the phone's outbox tries again (ext/voted).
    const lockTimeoutMs = GOTV_LOCKED.has(name) ? await gotvLockMs(c.get('db'), ctx) : undefined;
    const { result, lastSeq } = await runAction(
      c.get('db'),
      { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: name, lockTimeoutMs, entry: ctx.entry?.nonce },
      (tx, emit) => action.handler(tx, ctx, parsed.data, emit, ready),
    );
    // What this person may read of what was saved (person.update: lib/viewer.js).
    // bareFor: an answer that must be the same bytes every time (a
    // scrutineer's mark) carries no seq either.
    const shaped = (r, seq) => {
      const body = action.answer ? action.answer(ctx, r) : r;
      return action.bareFor?.(ctx) ? body : { ...body, seq };
    };
    if (!action.after) return c.json(shaped(result, lastSeq));
    // Committed: now the work that must never hold the campaign lock (an
    // email send). Its writes are runActions of their own.
    const done = await action.after(c.get('db'), ctx, result);
    return c.json(shaped(done.result, done.lastSeq ?? lastSeq));
  } catch (e) {
    // extra: what a refusal tells the screen besides its words (a send
    // after the Authorized by line's date: { needsAuthorized, from }).
    if (e.status) return c.json({ ...(e.extra && typeof e.extra === 'object' ? e.extra : {}), error: e.message, ...(e.field ? { field: e.field } : {}), ...(e.link !== undefined ? { link: e.link } : {}) }, e.status);
    throw e;
  }
});

app.get('/actions', (c) => {
  const ctx = c.get('ctx');
  const names = Object.entries(ACTIONS)
    .filter(([name, a]) => mayRun(ctx, name, a))
    .map(([name]) => name);
  return c.json({ actions: names });
});

// ── Persons: search (picker), filters (tag / rating / role / has), map, profile ──
const parseJson = (v, fallback) => (typeof v === 'string' ? JSON.parse(v) : (v ?? fallback));
const personRow = (r) => ({
  ...r,
  tags: parseJson(r.tags, []),
  socials: parseJson(r.socials, {}),
});

// ?reach=call|text: only the people the one place (lib/reach.js) says may
// be called (a phone bank's rule) or texted (a list's text's) — so a call
// list, its count and every send agree. Anything else names nobody.
const REACH_SQL = { call: () => mayReach('call', 'bank', person('p', '$1')), text: () => mayReach('text', 'list', person('p', '$1')) };
const reachSql = (want) => (!want ? '' : REACH_SQL[want] ? ` and ${REACH_SQL[want]()}` : ' and false');
// ?after= and ?until= page in the A–Z order (lib/az.js), the ORDER BY's own key.

app.get('/persons', async (c) => {
  const ctx = c.get('ctx');
  const limit = Math.min(Number(c.req.query('limit')) || 25, 2000);
  // The one WHERE behind People, saved lists and a send's audience (lib/audience.js).
  const { where, params } = await personsWhere(c.get('db'), ctx, c.req.query());
  // One more than asked for says whether anyone comes after these (more).
  params[3] = limit + 1;
  // ?after=<a person's id>: the people after them, by name — the next part
  // of a call list longer than one load (found through the name index, so
  // the last part of a city's list is as quick as the first). ?until=<id>:
  // up to them and no further — a part already loaded, asked for again,
  // keeps its place even when someone new joins the list before it.
  let from = '';
  for (const [key, op] of [['after', '>'], ['until', '<=']]) {
    const id = c.req.query(key);
    if (!id) continue;
    if (!UUID_RE.test(id)) { from += ' and false'; continue; }
    params.push(id);
    from += ` and ${azAfter('p', params.length, op)}`;
  }
  // note: their own words from the volunteer form (attrs.note), so the call
  // card needs no per-person fetch. Nothing else from attrs is exposed.
  // followers (ext/socials): only on the desk's rows sorted by a following.
  const withFollowers = ctx.role !== 'volunteer' && Boolean(c.req.query('followers'));
  // While GOTV keeps a volunteer to their turfs and phone banks, the rows
  // outside them are not sent (never sent with a false "not voted").
  from += await rowLimit(c.get('db'), ctx, params);
  const field = ctx.role === 'volunteer' ? ctx.gotv : null;
  const { rows } = await c.get('db').query(
    `select p.id, p.kind, p.name, p.first_name, p.middle_name, p.last_name, p.email, p.phone, p.address, p.house_number, p.unit, p.city, p.postal,
            p.lat, p.lng, p.tags, p.socials, p.rating, p.rated_at, ${votedCol(field, 'p')} as voted_at, p.attrs->>'note' as note${withFollowers ? ', p.followers' : ''}
     from persons p where ${where}${reachSql(c.req.query('reach'))}${from}
     order by ${azKey('p')} limit $4`,
    params,
  );
  // A door at a house carries place 'house' (lib/doors.js markHouses): the
  // row reads "Suite B · 10500 134 St" as the map, walk list and profile do.
  const out = await markHouses(c.get('db'), ctx.workspaceId, rows.slice(0, limit).map(personRow), { reach: REACH });
  return c.json({ persons: out.map(forViewer(ctx)), more: rows.length > limit });
});

// How many people a People query names — the real number, however long the
// list (the rows above stop at their limit). Asked for apart from the rows,
// so a slow count never holds up the names. Takes ?reach= as the rows do.
app.get('/persons/count', async (c) => {
  const ctx = c.get('ctx');
  const { where, params } = await personsWhere(c.get('db'), ctx, c.req.query());
  params[3] = 1;
  const limit = await rowLimit(c.get('db'), ctx, params);
  const { rows } = await c.get('db').query(`select count(*)::int as total from persons p where ${where}${reachSql(c.req.query('reach'))}${limit}`, params);
  return c.json({ total: rows[0].total });
});

// Everything a door card needs, keyed by address: persons at that address,
// their ratings, and any signs. Only located persons (lat/lng set).
// A manager may keep a volunteer's map to the turfs they walk (Admin →
// Permissions → Volunteers' map): then only the doors inside those turfs
// (and their own) reach the phone — and its kept copy. A volunteer given
// Map & turfs sees every door, as the desk does.
// While GOTV is on and keeps volunteers to their turfs (ext/voted), their
// map is their turfs whatever this setting says.
export const turfsOnly = (ctx) => ctx.role === 'volunteer'
  && (ctx.workspace?.settings?.permissions?.volunteerDoors === 'turfs' || Boolean(ctx.gotv?.active && ctx.gotv.s.scope === 'turfs'))
  && decide(ctx.perms, 'map') !== true;

// Up to MAP_ALL located people the map loads them all at once (and keeps a
// copy on the phone). A bigger list — a city's voter file — is loaded by the
// part of the map in view (?bbox=south,west,north,east). The people there
// are counted first (the index answers that without reading a row), then:
//   the people themselves, when they fit: at most MAP_VIEW, or the page's
//     own budget (?rows=N), whichever is less;
//   ?dots=1 — else one lean row per door, [lat, lng, band, people], up to
//     MAP_DOTS doors: every door a dot long before its people are loaded
//     (?rating=<code>: only the doors where someone has that rating);
//   else { truncated: true, count } and no rows at all.
// From further out it is a count per patch (/map/density). ?person=<id>
// answers that one person's door, wherever it is and however dense the place.
const MAP_ALL = () => Number(setting('BASE_MAP_ALL')) || 5000;
// At most this many people in one view load (BASE_MAP_VIEW, for tests).
const mapView = () => Number(setting('BASE_MAP_VIEW')) || MAP_VIEW_DEFAULT;
const MAP_VIEW_DEFAULT = 8000;
// At most this many doors as dots in one view (BASE_MAP_DOTS, for tests).
const mapDots = () => Number(setting('BASE_MAP_DOTS')) || 25000;
const bboxParam = (v) => {
  const b = String(v || '').split(',').map(Number);
  return b.length === 4 && b.every(Number.isFinite) && b[0] <= b[2] && b[1] <= b[3] && b[0] >= -90 && b[2] <= 90 ? b : null;
};
const DOOR_COLS = 'id, name, phone, email, address, house_number, unit, city, lat, lng, rating, rated_at, voted_at, tags';

// The doors inside the turfs someone walks (and their own record): read by
// the turfs' corners, then kept to the outlines. { signs: false } skips the
// signs (the front page's map draws none).
const turfDoors = async (db, ctx, { signs: withSigns = true } = {}) => {
  const outlines = (await db.query(
    `select t.id, t.name, t.color, t.polygon from turfs t join turf_members m on m.turf_id = t.id and m.user_id = $2
     where t.workspace_id = $1 and t.deleted_at is null order by t.created_at`,
    [ctx.workspaceId, ctx.user.id],
  )).rows.map((t) => ({ id: t.id, name: t.name, color: t.color, polygon: parseJson(t.polygon, []).map(([lat, lng]) => [Number(lat), Number(lng)]) }))
    .filter((t) => t.polygon.length >= 3);
  const rings = outlines.map((t) => t.polygon);
  const inTurf = (lat, lng) => lat != null && rings.some((r) => pointInPolygon(Number(lat), Number(lng), r));
  const mine = loginEmail(ctx);
  const boxes = rings.map(boxOf).filter(Boolean);
  const params = [ctx.workspaceId, mine || ''];
  const near = boxes.map((b) => {
    params.push(...b);
    const k = params.length;
    return `(lat between $${k - 3} and $${k - 1} and lng between $${k - 2} and $${k})`;
  });
  // The boxes bound the read; the outlines decide who's in (never a cut by
  // address first, which could drop doors inside a long turf's box).
  const byAddress = (a, b) => String(a.address || '').toLowerCase().localeCompare(String(b.address || '').toLowerCase())
    || String(a.name || '').toLowerCase().localeCompare(String(b.name || '').toLowerCase());
  const persons = (await db.query(
    `select ${doorCols(ctx)} from persons
     where workspace_id = $1 and deleted_at is null and lat is not null and lng is not null
       and (${[...near, `($2 <> '' and lower(email) = $2)`].join(' or ')})`,
    params,
  )).rows.map(personRow).filter((p) => inTurf(p.lat, p.lng) || (mine && String(p.email || '').trim().toLowerCase() === mine))
    .sort(byAddress).slice(0, 20000);
  // A sign is theirs if it stands in a turf, or belongs to someone who
  // lives there (a sign asked for before its person had a pin has none).
  if (!withSigns) return { rings, outlines, persons, signs: [] };
  const ids = new Set(persons.map((p) => p.id));
  const signs = (await db.query(
    `select id, person_id, address, lat, lng, kind, status from signs where workspace_id = $1 and status <> 'removed'`,
    [ctx.workspaceId],
  )).rows.filter((s) => inTurf(s.lat, s.lng) || (s.person_id && ids.has(s.person_id)));
  return { rings, persons, signs };
};

// The signs in a box. A sign stands where it was put, or (asked for before
// its person had a pin) at its person's door.
const signsIn = async (db, ws, bbox) => (await db.query(
  `select s.id, s.person_id, s.address, s.lat, s.lng, s.kind, s.status from signs s
   left join persons p on p.id = s.person_id and p.workspace_id = s.workspace_id
   where s.workspace_id = $1 and s.status <> 'removed'
     and coalesce(s.lat, p.lat) between $2 and $4 and coalesce(s.lng, p.lng) between $3 and $5`,
  [ws, ...bbox],
)).rows;

// One row per door, for dots: where it is (to the metre), the household's
// band — 0 not asked yet · 1 undecided · 2 support · 3 opposed, the
// strongest there, as a pin's colour is (shared/scale.js bandOf says which
// codes are which) — how many people, u and h. A door is one door key
// (server/lib/doors.js: the stored parts, or for a row not worked out yet
// the address and unit as written, as before), grouped by its civic address
// at the spot:
//   u: a building's units (3 or more numbered or lettered units at one
//      address, shared/units.js placeOf; suite words and other text never
//      count), else 1 (0 for a spot with no address at all). An older phone
//      reads u >= 4 as a building, a newer one u >= 2.
//   h: a house with suites' doors (2 or more doors, not a building), else 0.
// Several houses on one rough geocode never add up to one building. The
// spot is rounded as a float (a numeric round of every row cost more than
// counting the units does); only a point exactly halfway between two spots
// can land on the other one, a metre away.
// null: more doors than MAP_DOTS.
const doorDots = async (db, ws, bbox, rating) => {
  const rows = (await db.query(
    `select lat, lng, max(band)::int as band, sum(n)::int as n, max(u)::int as u, max(h)::int as h from (
       select lat, lng, max(band) as band, sum(n) as n,
              case when count(distinct un) filter (where k in ('unit', 'letter')) >= ${BUILDING_UNITS} then count(distinct un)
                   when c = '' then 0 else 1 end as u,
              case when c <> '' and count(distinct un) filter (where k in ('unit', 'letter')) < ${BUILDING_UNITS}
                    and count(distinct un) >= 2 then count(distinct un) else 0 end as h
       from (
         select round(p.lat * 100000) / 100000 as lat, round(p.lng * 100000) / 100000 as lng,
                ${doorCivicSql('p')} as c, ${doorUnitSql('p')} as un, ${doorUnitKindSql('p')} as k,
                max(case when p.rating ~ '^4[A-Z]{0,2}$' then 3 when p.rating in ('1', '2') then 2 when p.rating = '3' then 1 else 0 end) as band,
                count(*) as n
         from persons p
         where p.workspace_id = $1 and p.deleted_at is null and p.lat between $2 and $4 and p.lng between $3 and $5
           ${rating ? 'and p.rating = $6' : ''}
         group by 1, 2, 3, 4, 5
       ) d group by lat, lng, c
     ) s group by 1, 2 limit ${mapDots() + 1}`,
    rating ? [ws, ...bbox, rating] : [ws, ...bbox],
  )).rows;
  return rows.length > mapDots() ? null : rows.map((r) => [r.lat, r.lng, r.band, r.n, r.u, r.h]);
};
// How many numbered or lettered units make a building (shared/units.js BUILDING_MIN).
const BUILDING_UNITS = 3;

// One person's door: everyone at their door (the one door key, within about
// 50 m — the same words in another city are another door), or with no
// address, at their spot — and that door's signs. For a house with suites
// (shared/units.js placeOf) also its other doors, so the door card can
// switch between them on a list too big to load whole (house: in house
// order, each with its unit, words and people; place: 'house' | 'building'
// | 'door'). Not on the map, or nobody: no door.
const doorOf = async (db, ctx, id) => {
  const none = { persons: [], signs: [], scope: 'door', place: 'door', house: [] };
  if (!UUID_RE.test(id)) return none;
  const p = (await db.query(
    `select address, unit, lat, lng from persons
     where id = $1 and workspace_id = $2 and deleted_at is null and lat is not null and lng is not null`,
    [id, ctx.workspaceId],
  )).rows[0];
  if (!p) return none;
  const reach = p.address ? REACH : 0.00001;
  const box = [ctx.workspaceId, p.lat - reach, p.lat + reach, p.lng - reach, p.lng + reach];
  const anchor = doorOfParts(p);
  // Worked out (the stored parts, indexed), or not yet (as written, as before).
  const sameDoor = p.address
    ? `((${FRESH('persons')} and door_civic = $7 and door_unit = $8)
        or (not (${FRESH('persons')}) and lower(btrim(address)) = lower(btrim($9::text)) and lower(btrim(coalesce(unit, ''))) = lower(btrim(coalesce($10::text, '')))))`
    : 'address is null';
  const persons = (await db.query(
    `select ${doorCols(ctx)} from persons
     where workspace_id = $1 and deleted_at is null and lat between $2 and $3 and lng between $4 and $5
       and (id = $6 or ${sameDoor})
     order by lower(name) limit 500`,
    [...box, id, ...(p.address ? [anchor.civic, anchor.unit, p.address, p.unit] : [])],
  )).rows.map(personRow);
  // The other doors at this civic address nearby: read by the stored civic
  // (or, not worked out yet, every row there), and kept by the parser's own.
  let place = 'door';
  let house = [];
  if (p.address && anchor.civic) {
    const near = (await db.query(
      `select ${doorCols(ctx)} from persons
       where workspace_id = $1 and deleted_at is null and lat between $2 and $3 and lng between $4 and $5
         and address is not null and (door_civic = $6 or not (${FRESH('persons')}))
       order by lower(name) limit 3000`,
      [...box, anchor.civic],
    )).rows.map(personRow).filter((x) => doorParts(x).civic === anchor.civic);
    const own = doorKey(p);
    const doors = new Map();
    for (const x of [...persons, ...near]) {
      const k = doorKey(x);
      if (!doors.has(k)) doors.set(k, { unit: doorParts(x).unit, address: x.address, unit_raw: x.unit, persons: new Map() });
      doors.get(k).persons.set(x.id, x);
    }
    place = placeOf([...doors.values()].map((d) => ({ address: d.address, unit: d.unit_raw })));
    if (place === 'house') {
      house = [...doors.entries()].filter(([k]) => k !== own)
        .sort((a, b) => houseCompare(a[1].unit, b[1].unit))
        .map(([, d]) => ({ unit: d.unit, unit_words: unitWords(d.unit, 'house'), persons: [...d.persons.values()].map(forViewer(ctx)) }));
    }
  }
  // Its signs, matched as the map matches them: a person there, or the
  // address of the main door.
  const signs = (await db.query(
    `select id, person_id, address, lat, lng, kind, status from signs
     where workspace_id = $1 and status <> 'removed'
       and (person_id = any($2::uuid[]) or ($3 <> '' and lower(btrim(address)) = $3))`,
    [ctx.workspaceId, persons.map((x) => x.id), p.address && anchor.unit === '' ? String(p.address).trim().toLowerCase() : ''],
  )).rows;
  return { persons: persons.map(forViewer(ctx)), signs, scope: 'door', at: [Number(p.lat), Number(p.lng)], place, house, unit_words: unitWords(anchor.unit, place) };
};

// Where the map opens: on the campaign's own list. When most people are
// inside the campaign's box (lib/org.js geoBox), where those people are —
// strays elsewhere (a mailing address in another city) don't zoom the map
// out to the province. Otherwise (and for a campaign with no map area set)
// the middle of the list, 5th–95th percentile.
const listBounds = async (db, ws, total) => {
  if (!total) return {};
  const located = 'workspace_id = $1 and deleted_at is null and lat is not null and lng is not null';
  const box = geoBox();
  const inside = box ? (await db.query(
    `select count(*)::int as n, min(lat) as s, min(lng) as w, max(lat) as n2, max(lng) as e
     from persons where ${located} and lat between $2 and $4 and lng between $3 and $5`,
    [ws, ...box],
  )).rows[0] : { n: 0 };
  const area = inside.n * 2 > total;
  const b = area ? inside : (await db.query(
    `select percentile_disc(0.05) within group (order by lat) as s, percentile_disc(0.05) within group (order by lng) as w,
            percentile_disc(0.95) within group (order by lat) as n2, percentile_disc(0.95) within group (order by lng) as e
     from persons where ${located}`,
    [ws],
  )).rows[0];
  const bounds = [b.s, b.w, b.n2, b.e].map(Number);
  return bounds.every(Number.isFinite) ? { bounds, fit: area ? 'area' : 'spread' } : {};
};

// A big list's answers for one view are the biggest the app sends — the
// far-out picture of a rated city list is about a megabyte of numbers — and
// they compress about tenfold: gzip for a browser that says it takes it
// (every one does).
const gzip = compress();
app.use('/map/density', gzip);
app.use('/map/doors', (c, next) => (c.req.query('bbox') ? gzip(c, next) : next()));

app.get('/map/doors', async (c) => {
  const ctx = c.get('ctx');
  const db = c.get('db');
  // ?mine=1 — the front page's map window: the doors of the caller's own
  // turfs (and their own record) and those turfs' outlines, for any role.
  // Read by the turfs' boxes and the email index only: never the counts
  // over the whole list below, which at 300,000 people would run on every
  // visit to Today.
  if (c.req.query('mine') === '1') {
    const { rings, outlines, persons } = await turfDoors(db, ctx, { signs: false });
    return c.json({ persons: persons.map(forViewer(ctx)), unlocated: 0, scope: 'mine', turfs: rings.length, outlines });
  }
  if (turfsOnly(ctx)) {
    // Only the turfs they walk (and their own record).
    const { rings, persons, signs } = await turfDoors(db, ctx);
    return c.json({ persons: persons.map(forViewer(ctx)), signs, unlocated: 0, scope: 'turfs', turfs: rings.length });
  }
  if (c.req.query('person')) return c.json(await doorOf(db, ctx, c.req.query('person')));
  const unlocated = (await db.query(
    `select count(*)::int as n from persons where workspace_id = $1 and deleted_at is null and address is not null and lat is null`,
    [ctx.workspaceId],
  )).rows[0].n;
  const bbox = bboxParam(c.req.query('bbox'));
  if (bbox) {
    const dots = c.req.query('dots') === '1';
    // The page's own budget for whole people (never more than MAP_VIEW);
    // asked for dots alone, none.
    const asked = c.req.query('rows');
    const rowsMax = asked == null ? (dots ? 0 : mapView()) : Math.min(mapView(), Math.max(0, Math.floor(Number(asked)) || 0));
    const inBox = 'workspace_id = $1 and deleted_at is null and lat between $2 and $4 and lng between $3 and $5';
    const count = (await db.query(`select count(*)::int as n from persons where ${inBox}`, [ctx.workspaceId, ...bbox])).rows[0].n;
    if (count <= rowsMax) {
      const rows = (await db.query(`select ${doorCols(ctx)} from persons where ${inBox}`, [ctx.workspaceId, ...bbox])).rows;
      return c.json({
        persons: rows.map(personRow).map(forViewer(ctx)), signs: await signsIn(db, ctx.workspaceId, bbox),
        unlocated, scope: 'view', truncated: false, count,
      });
    }
    // (More people than eight to a door for that many doors: not worth grouping.)
    const rating = RATING_CODE_RE.test(c.req.query('rating') || '') ? c.req.query('rating') : null;
    const lean = dots && count <= mapDots() * 8 ? await doorDots(db, ctx.workspaceId, bbox, rating) : null;
    if (lean) {
      return c.json({ dots: lean, signs: await signsIn(db, ctx.workspaceId, bbox), unlocated, scope: 'view', truncated: false, count });
    }
    // Over the cap: said, with how many — nobody is read, sent and thrown
    // away. (An older page reads persons and signs: they stay, empty.)
    return c.json({ persons: [], signs: [], unlocated, scope: 'view', truncated: true, count });
  }
  const total = (await db.query(
    'select count(*)::int as n from persons where workspace_id = $1 and deleted_at is null and lat is not null and lng is not null',
    [ctx.workspaceId],
  )).rows[0].n;
  const opens = await listBounds(db, ctx.workspaceId, total);
  // Too many for one load: the map asks by the part in view instead.
  if (total > MAP_ALL()) {
    // A volunteer's own turfs come whole (and stay on their phone for a
    // canvass with no signal); the rest loads by view like the desk's.
    const own = ctx.role === 'volunteer' ? await turfDoors(db, ctx) : null;
    return c.json({
      persons: own ? own.persons.map(forViewer(ctx)) : [], signs: own ? own.signs : [], unlocated, big: true, total,
      bounds: null, ...opens, ...(own ? { turfs: own.rings.length } : {}),
    });
  }
  const persons = (await db.query(
    `select ${doorCols(ctx)} from persons
     where workspace_id = $1 and deleted_at is null and lat is not null and lng is not null
     order by lower(address), lower(name)`,
    [ctx.workspaceId],
  )).rows.map(personRow);
  const signs = (await db.query(
    `select id, person_id, address, lat, lng, kind, status from signs
     where workspace_id = $1 and status <> 'removed'`,
    [ctx.workspaceId],
  )).rows;
  return c.json({ persons: persons.map(forViewer(ctx)), signs, unlocated, total, ...opens });
});

// From further out, a big list as a count per patch of the map, by rating:
// ?bbox=south,west,north,east&cell=dlat,dlng → cells [[row, col, rating, n]]
// (the patch is row*dlat…, col*dlng…). Not for a map kept to its turfs.
app.get('/map/density', async (c) => {
  const ctx = c.get('ctx');
  const db = c.get('db');
  if (turfsOnly(ctx)) return c.json({ error: 'your map shows your turfs' }, 403);
  const bbox = bboxParam(c.req.query('bbox'));
  const cell = String(c.req.query('cell') || '').split(',').map(Number);
  if (!bbox || cell.length !== 2 || !cell.every((x) => Number.isFinite(x) && x > 0)) return c.json({ error: 'bbox and cell, please' }, 400);
  // A sane grid: about a big screen's worth of patches (only those with
  // people in them come back). Asked for finer than that (a very wide
  // screen), the patches double until they fit; the answer says which.
  const span = () => ((bbox[2] - bbox[0]) / cell[0]) * ((bbox[3] - bbox[1]) / cell[1]);
  while (span() > 150000) { cell[0] *= 2; cell[1] *= 2; }
  const rows = (await db.query(
    `select floor(lat / $6)::int as y, floor(lng / $7)::int as x, coalesce(rating, '') as r, count(*)::int as n
     from persons
     where workspace_id = $1 and deleted_at is null and lat between $2 and $4 and lng between $3 and $5
     group by 1, 2, 3`,
    [ctx.workspaceId, ...bbox, cell[0], cell[1]],
  )).rows;
  return c.json({ cell, cells: rows.map((r) => [r.y, r.x, r.r, r.n]) });
});

// The other doors at a person's house (a house with suites only: a
// building's other units are its own sheet): [{ unit, unit_words, people,
// first_id }] in house order, near their pin when they have one.
const atHouseOf = async (db, ctx, person) => {
  const { civic } = doorOfParts(person);
  if (!person.address || !civic) return [];
  const near = person.lat != null && person.lng != null;
  const rows = (await db.query(
    `select p.id, p.address, p.unit from persons p
     where p.workspace_id = $1 and p.deleted_at is null and p.address is not null
       and (p.door_civic = $2 or not (${FRESH('p')}))
       ${near ? 'and p.lat between $3 and $4 and p.lng between $5 and $6' : ''}
     order by ${azKey('p')} limit 3000`,
    near ? [ctx.workspaceId, civic, person.lat - REACH, person.lat + REACH, person.lng - REACH, person.lng + REACH] : [ctx.workspaceId, civic],
  )).rows.filter((x) => doorParts(x).civic === civic);
  const own = doorKey(person);
  const doors = new Map([[own, { unit: doorParts(person).unit, address: person.address, unit_raw: person.unit, ids: [] }]]);
  for (const x of rows) {
    const k = doorKey(x);
    if (!doors.has(k)) doors.set(k, { unit: doorParts(x).unit, address: x.address, unit_raw: x.unit, ids: [] });
    if (x.id !== person.id) doors.get(k).ids.push(x.id);
  }
  if (placeOf([...doors.values()].map((d) => ({ address: d.address, unit: d.unit_raw }))) !== 'house') return [];
  return [...doors.entries()].filter(([k]) => k !== own).sort((a, b) => houseCompare(a[1].unit, b[1].unit))
    .map(([, d]) => ({ unit: d.unit, unit_words: unitWords(d.unit, 'house'), people: d.ids.length, first_id: d.ids[0] || null }));
};

app.get('/persons/:id', async (c) => {
  if (badId(c)) return c.json({ error: 'not found' }, 404);
  const ctx = c.get('ctx');
  const db = c.get('db');
  const person = (await db.query(
    `select id, kind, name, first_name, middle_name, last_name, email, phone, address, house_number, unit, city, postal, lat, lng, tags, socials, rating, rated_at, ${votedCol(ctx.role === 'volunteer' ? ctx.gotv : null, 'persons')} as voted_at, created_at,
            attrs->>'note' as note, social_reach, followers, address_status${ctx.role === 'volunteer' ? '' : `,
            ${whyNotSql('email', 'direct', personCols('persons', '$2'))} as email_why`}
     from persons where id = $1 and workspace_id = $2 and deleted_at is null`,
    [c.req.param('id'), ctx.workspaceId],
  )).rows[0];
  if (!person) {
    // Deleted by a manager (ext/deletepeople): said, to everyone alike,
    // and never with the old name.
    if (await wasDeleted(db, ctx.workspaceId, c.req.param('id'))) return c.json({ error: 'This person was deleted', deleted: true }, 410);
    // Made one with another record (ext/duplicates): say which.
    const into = (await db.query(
      `select attrs->>'merged_into' as id from persons where id = $1 and workspace_id = $2 and deleted_at is not null`,
      [c.req.param('id'), ctx.workspaceId],
    )).rows[0]?.id;
    return c.json(into ? { error: 'merged into another record', merged_into: into } : { error: 'not found' }, 404);
  }
  const gifts = (await db.query(
    `select id, amount_cents, date, method, cadence, note, flagged, flag_reason, attrs->>'source' as source from gifts
     where workspace_id = $1 and person_id = $2 and deleted_at is null order by date desc limit 200`,
    [ctx.workspaceId, person.id],
  )).rows;
  const totals = (await db.query(
    `select extract(year from date)::int as year, sum(amount_cents)::bigint as total_cents
     from gifts where workspace_id = $1 and person_id = $2 and deleted_at is null
     group by 1 order by 1 desc`,
    [ctx.workspaceId, person.id],
  )).rows;
  const contacts = (await db.query(
    `select c.id, c.channel, c.outcome, c.rating, c.note, c.created_at, u.name as by_name, c.source
     from contacts c left join users u on u.id = c.created_by
     where c.workspace_id = $1 and c.person_id = $2 order by c.created_at desc limit 100`,
    [ctx.workspaceId, person.id],
  )).rows;
  // A move (ext/moves): the latest one, and whether the team's own latest
  // knock is a Moved still waiting for an address ("Needs an address" for
  // one person: the newest team contact is Moved, and no move stands since).
  const latestMove = (await db.query(
    `select m.id, m.reason, m.result, m.from_address, m.from_unit, m.from_city, m.to_address, m.created_at, m.undone_at, u.name as by_name
       from person_moves m left join users u on u.id = m.created_by
      where m.workspace_id = $1 and m.person_id = $2 order by m.created_at desc, m.id desc limit 1`,
    [ctx.workspaceId, person.id],
  )).rows[0] || null;
  const ownLast = contacts.find((x) => x.source == null);
  const liveMove = latestMove && !latestMove.undone_at ? latestMove
    : (await db.query(
      `select created_at from person_moves where workspace_id = $1 and person_id = $2 and undone_at is null
        order by created_at desc limit 1`, [ctx.workspaceId, person.id],
    )).rows[0];
  const moveOpen = ownLast?.outcome === 'moved' && !(liveMove && new Date(liveMove.created_at) >= new Date(ownLast.created_at));
  for (const x of contacts) delete x.source;
  const roles = (await db.query(
    'select id, role, detail from volunteer_roles where workspace_id = $1 and person_id = $2 order by role',
    [ctx.workspaceId, person.id],
  )).rows;
  const signs = (await db.query(
    'select id, kind, status, note, created_at from signs where workspace_id = $1 and person_id = $2 order by created_at desc',
    [ctx.workspaceId, person.id],
  )).rows;
  const shifts = (await db.query(
    `select a.id as assignment_id, a.status, s.id, s.title, s.starts_at, s.location
     from shift_assignments a join shifts s on s.id = a.shift_id
     where a.workspace_id = $1 and a.person_id = $2 and s.deleted_at is null order by s.starts_at desc limit 50`,
    [ctx.workspaceId, person.id],
  )).rows;
  const donor = await tierFor(db, ctx.workspaceId, person.id);
  // dnc: asked not to be contacted (any capitals) — the desk's key line leaves them out.
  // The same door (one door key, lib/doors.js: worked out, or as written
  // while the row isn't yet), and the other doors at the same house
  // (at_house: "Also at this house: Main (2 people)").
  const mine = doorOfParts(person);
  const household = (await db.query(
    `select p.id, p.name, p.rating, lower(p.tags::text) like $5 as dnc from persons p
     where p.workspace_id = $1 and p.deleted_at is null and p.id <> $2 and p.address is not null
       and ((${FRESH('p')} and p.door_civic = $6 and p.door_unit = $7)
         or (not (${FRESH('p')}) and lower(p.address) = lower($3) and coalesce(p.unit, '') = coalesce($4, '')))
     order by ${azKey('p')}`,
    [ctx.workspaceId, person.id, person.address || '', person.unit || null, `%"${NO_CONTACT}"%`, mine.civic, mine.unit],
  )).rows;
  const atHouse = await atHouseOf(db, ctx, person);
  if (ctx.role === 'volunteer') {
    // Followers (ext/socials) are the desk's.
    delete person.social_reach; delete person.followers;
    // Where they moved from, to, and who moved them are the desk's: only
    // what happened (lib/viewer.js would pass every column through).
    const mayMove = decide(ctx.perms, 'people') === true
      || (person.lat != null && person.lng != null && await inMyTurf(db, ctx, person.lat, person.lng));
    // Outside their turfs and phone banks while GOTV keeps them there: no
    // voted state at all (ext/voted), never a false "not voted".
    if (ctx.gotv?.limited && !(await scopeOf(db, ctx)).ids.has(person.id)) {
      delete person.voted_at;
      person.voted_hidden = true;
    }
    return c.json({
      person: forViewer(ctx)(personRow(person)), gifts: [], totals: [], contacts, roles, signs, shifts, donor: null,
      household: household.map(({ id, name, rating }) => ({ id, name, rating })), at_house: atHouse,
      latest_move: latestMove ? { reason: latestMove.reason, result: latestMove.result } : null,
      move_open: moveOpen, may_move: mayMove,
    });
  }
  return c.json({
    person: personRow(person), gifts, totals, contacts, roles, signs, shifts, donor, household, at_house: atHouse,
    latest_move: latestMove, move_open: moveOpen,
  });
});

app.route('/data', dataRoutes); // import · geocode · sample (desk roles; own guard)

// ── Turfs + walk lists ──
const parseJ = (v, d) => (typeof v === 'string' ? JSON.parse(v) : (v ?? d));
// door_knocked: anyone ever knocked on this person's door (a 'door' contact),
// so a walk list can tell a door reached only by phone or text from a knock.
// pass_tries / pass_last_outcome: this person's door contacts in the open
// pass (passId; ext/passes) — how many tries (every door contact; a lit drop is a not-home too)
// and the latest outcome. 0 / null with no pass open.
// pass_listed: with a pass that walks a List (ext/lists), whether the person
// is on it as it stands now — the pass's universe (shared/passes.js
// inUniverse). onList: the list's WHERE, read once per request (ext/passes
// listedWhere); null for a pass that walks no list.
// names: also first_name and last_name (Reports' walking list prints them
// apart); every other caller's rows stay exactly as they were.
export const loadLocated = async (db, ctx, pass = null, box = null, onList = null, { names = false } = {}) => {
  const params = box ? [ctx.workspaceId, pass?.id || null, ...box] : [ctx.workspaceId, pass?.id || null];
  const listed = onList ? `coalesce((${joinWhere(params, onList)}), false)` : null;
  return (await db.query(
    `select p.id, p.name,${names ? ' p.first_name, p.last_name,' : ''} p.email, p.phone, p.address, p.house_number, p.unit, p.city, p.lat, p.lng, p.rating, p.tags, ${votedCol(ctx.gotv, 'p')} as voted_at,
            (select max(c.created_at) from contacts c where c.person_id = p.id and c.workspace_id = p.workspace_id) as last_contact_at,
            (select c.outcome from contacts c where c.person_id = p.id and c.workspace_id = p.workspace_id order by c.created_at desc limit 1) as last_outcome,
            exists (select 1 from contacts c where c.person_id = p.id and c.workspace_id = p.workspace_id and c.channel = 'door') as door_knocked,
            (select count(*)::int from contacts c where c.person_id = p.id and c.workspace_id = p.workspace_id and c.channel = 'door' and c.pass_id = $2::uuid) as pass_tries,
            (select c.outcome from contacts c where c.person_id = p.id and c.workspace_id = p.workspace_id and c.channel = 'door' and c.pass_id = $2::uuid order by c.created_at desc limit 1) as pass_last_outcome
            ${listed ? `, ${listed} as pass_listed` : ''}
     from persons p where p.workspace_id = $1 and p.deleted_at is null and p.lat is not null and p.lng is not null
       ${box ? 'and p.lat between $3 and $5 and p.lng between $4 and $6' : ''}`,
    params,
  )).rows.map((p) => ({ ...p, tags: parseJ(p.tags, []), door_knocked: !!p.door_knocked, ...(listed ? { pass_listed: !!p.pass_listed } : {}) }));
};
// A polygon's corners, [south, west, north, east] (null for no polygon).
export const boxOf = (polygon) => {
  const pts = (polygon || []).map(([lat, lng]) => [Number(lat), Number(lng)]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  if (pts.length < 3) return null;
  return [Math.min(...pts.map((x) => x[0])), Math.min(...pts.map((x) => x[1])), Math.max(...pts.map((x) => x[0])), Math.max(...pts.map((x) => x[1]))];
};

// Without a pass a door is done once someone there has been knocked (a
// 'door' contact, any outcome). A call or a text alone never finishes a door:
// the walk list still sends a canvasser there; the phone mark beside it is
// information only. With a pass open (ext/passes) the rule is
// shared/passes.js doorState: a door in the pass's universe is open, to try
// again (a no-answer short of the try limit) or done in THIS pass.
const doneDoor = (d, pass) => doorState(d, pass) === 'done';

// The turf's counts over the doors a pass lists (every door with no pass).
const turfStats = (polygon, located, pass) => {
  const inside = located.filter((p) => pointInPolygon(p.lat, p.lng, polygon));
  const doors = groupDoors(inside).filter((d) => inPass(d, pass));
  return {
    doors: doors.length,
    people: doors.reduce((n, d) => n + d.persons.length, 0),
    doorsDone: doors.filter((d) => doneDoor(d, pass)).length,
    doorsAgain: doors.filter((d) => doorState(d, pass) === 'again').length,
    rated: doors.reduce((n, d) => n + d.persons.filter((p) => p.rating).length, 0),
  };
};

app.get('/turfs', async (c) => {
  const ctx = c.get('ctx');
  const db = c.get('db');
  const desk = ctx.role !== 'volunteer';
  const turfs = (await db.query(
    desk
      ? 'select * from turfs where workspace_id = $1 and deleted_at is null order by created_at'
      : `select t.* from turfs t join turf_members m on m.turf_id = t.id and m.user_id = $2
         where t.workspace_id = $1 and t.deleted_at is null order by t.created_at`,
    desk ? [ctx.workspaceId] : [ctx.workspaceId, ctx.user.id],
  )).rows;
  const members = (await db.query(
    `select m.turf_id, u.id, u.name from turf_members m join users u on u.id = m.user_id where m.workspace_id = $1`,
    [ctx.workspaceId],
  )).rows;
  const pass = await openPass(db, ctx.workspaceId);
  // ?outline=1 (the map): names, shapes and who walks them, at once — nobody
  // inside is read, so a city cut into turfs doesn't hold the map up; a
  // turf's counts come when its sheet opens (GET /turfs/:id). A volunteer's
  // own few always come whole (and stay on the phone for no signal).
  const outline = desk && c.req.query('outline') === '1';
  const onList = outline ? null : await listedWhere(db, ctx, pass);
  // Each turf reads only the people inside its own corners (an index finds
  // them), never the whole list: a city-wide voter file stays quick.
  const out = [];
  for (const t of turfs) {
    const polygon = parseJ(t.polygon, []);
    const box = outline ? null : boxOf(polygon);
    const located = box ? await loadLocated(db, ctx, pass, box, onList) : [];
    out.push({
      id: t.id, name: t.name, color: t.color, notes: t.notes, polygon, created_at: t.created_at,
      members: members.filter((m) => m.turf_id === t.id).map(({ id, name }) => ({ id, name })),
      ...(outline ? {} : turfStats(polygon, located, pass)),
    });
  }
  return c.json({ turfs: out, pass });
});

// One turf with its counts (the map's sheet, when a turf is opened).
app.get('/turfs/:id', async (c) => {
  if (badId(c)) return c.json({ error: 'not found' }, 404);
  const ctx = c.get('ctx');
  const db = c.get('db');
  const t = (await db.query('select * from turfs where id = $1 and workspace_id = $2 and deleted_at is null',
    [c.req.param('id'), ctx.workspaceId])).rows[0];
  if (!t) return c.json({ error: 'not found' }, 404);
  const members = (await db.query(
    'select u.id, u.name from turf_members m join users u on u.id = m.user_id where m.workspace_id = $1 and m.turf_id = $2',
    [ctx.workspaceId, t.id],
  )).rows;
  if (ctx.role === 'volunteer' && !members.some((m) => m.id === ctx.user.id)) {
    return c.json({ error: 'this turf is not assigned to you' }, 403);
  }
  const polygon = parseJ(t.polygon, []);
  const pass = await openPass(db, ctx.workspaceId);
  const box = boxOf(polygon);
  const located = box ? await loadLocated(db, ctx, pass, box, await listedWhere(db, ctx, pass)) : [];
  return c.json({
    turf: {
      id: t.id, name: t.name, color: t.color, notes: t.notes, polygon, created_at: t.created_at, members,
      ...turfStats(polygon, located, pass),
    },
    pass,
  });
});

app.get('/turfs/:id/walk', async (c) => {
  if (badId(c)) return c.json({ error: 'not found' }, 404);
  const ctx = c.get('ctx');
  const db = c.get('db');
  const t = (await db.query('select * from turfs where id = $1 and workspace_id = $2 and deleted_at is null',
    [c.req.param('id'), ctx.workspaceId])).rows[0];
  if (!t) return c.json({ error: 'not found' }, 404);
  if (ctx.role === 'volunteer') {
    const mine = (await db.query('select 1 from turf_members where turf_id = $1 and user_id = $2', [t.id, ctx.user.id])).rows[0];
    if (!mine) return c.json({ error: 'this turf is not assigned to you' }, 403);
  }
  return c.json(await walkFor(db, ctx, t));
});

// One turf's walk list: its doors in walking order, each with its people,
// signs and state in the open pass. t: the turf's row. names: the person
// rows carry first_name and last_name too (Reports' walking list).
export const walkFor = async (db, ctx, t, { names = false } = {}) => {
  const polygon = parseJ(t.polygon, []);
  const pass = await openPass(db, ctx.workspaceId);
  const box = boxOf(polygon);
  const located = box ? await loadLocated(db, ctx, pass, box, await listedWhere(db, ctx, pass), { names }) : [];
  // Each door's place is worked out from every located door inside the
  // turf, before the round leaves any out: a round that wants two units
  // and the blank row of a tower still walks a building, and the basement
  // suite of a house whose main door is done is still that house's.
  const all = withPlaces(groupDoors(located.filter((p) => pointInPolygon(p.lat, p.lng, polygon))), pass);
  const doors = walkOrder(all.filter((d) => inPass(d, pass)));
  return {
    turf: { id: t.id, name: t.name, color: t.color, notes: t.notes, polygon },
    doors: await shapeDoors(db, ctx, doors, pass),
    pass: pass ? { id: pass.id, name: pass.name, kind: pass.kind, who: pass.who, list_id: pass.list_id || null, tries: pass.tries, started_at: pass.started_at } : null,
    stats: turfStats(polygon, located, pass),
  };
};

// Each door with its place (shared/buildings.js groupPlaces): place
// 'building' | 'house' | 'door', civic, units (the place's distinct units,
// whatever the round), group (the place's key; null for a lone door),
// house_doors (a house's doors in house order: unit, words, in_round) and
// unit_words (the unit as that place words it: "Unit 1203", "Basement
// suite", "Main"). The phone uses these when they are there and works them
// out itself when they are not (an older kept copy).
export const withPlaces = (doors, pass) => {
  const { buildings, houses } = groupPlaces(doors);
  const info = new Map();
  for (const b of buildings) for (const d of b.doors) info.set(d, { place: 'building', civic: b.civic, units: b.units, group: b.key, house_doors: null });
  for (const h of houses) {
    const list = h.doors.map((d) => ({ unit: d.parts.unit, words: unitWords(d.parts.unit, 'house'), in_round: inPass(d, pass) }));
    for (const d of h.doors) info.set(d, { place: 'house', civic: h.civic, units: h.units, group: h.key, house_doors: list });
  }
  return doors.map((d) => {
    const at = info.get(d) || { place: 'door', civic: d.parts.civic, units: 1, group: null, house_doors: null };
    return { ...d, ...at, unit_words: unitWords(d.parts.unit, at.place) };
  });
};

// The walk list's doors as the phone gets them: each person as this viewer
// may see them, the door's signs, and its state in the open pass. The
// building read (ext/buildings) shapes its doors the same way.
export const shapeDoors = async (db, ctx, doors, pass) => {
  const view = forViewer(ctx);
  // Each person's guide language (VG): "Where to vote" picks it from the row.
  const langs = await guideLangs(db, ctx, doors.flatMap((d) => d.persons.map((p) => p.id)));
  const withLang = (p) => (langs.has(p.id) ? { ...view(p), guide_lang: langs.get(p.id) } : view(p));
  // Each door's signs (requested or up), matched the way the map matches
  // them — by a person there, or by the address of a door with no unit — so
  // "Wants a sign?" never offers a kind the door already has.
  const signs = (await db.query(
    `select id, person_id, address, kind, status from signs where workspace_id = $1 and status <> 'removed'`,
    [ctx.workspaceId],
  )).rows;
  // (A sign by address stands at the main door: unit key '', the civic
  // address read the parser's way, so "10388 134 St." finds it too.)
  const signsAt = (d) => {
    const ids = new Set(d.persons.map((p) => p.id));
    const parts = d.parts || doorParts(d);
    const civic = parts.unit === '' && d.address ? parts.civic : null;
    return signs
      .filter((s) => (s.person_id ? ids.has(s.person_id) : civic && s.address && doorParts({ address: s.address }).civic === civic))
      .map(({ id, kind, status }) => ({ id, kind, status }));
  };
  // Each door's state in the open pass (open · again · done) and the most
  // tries anyone there has had; done is state === 'done' (the old rule
  // with no pass). pass_tries / pass_last_outcome stay on the person rows
  // (forViewer keeps them: not an email, not a money tag) — the phone
  // lays its own knocks over them with the same rule.
  return doors.map((d) => {
    const state = doorState(d, pass);
    return { ...d, persons: d.persons.map(withLang), signs: signsAt(d), state, tries: Math.max(0, ...d.persons.map((p) => p.pass_tries || 0)), done: state === 'done' };
  });
};

// Team members for assignment pickers (desk roles; /team stays manager-only).
app.get('/members', async (c) => {
  const ctx = c.get('ctx');
  const { rows } = await c.get('db').query(
    `select u.id, u.name, m.role from memberships m join users u on u.id = m.user_id
     where m.workspace_id = $1 order by u.name`, [ctx.workspaceId],
  );
  return c.json({ members: rows });
});

// ── Team (managers) ──
app.get('/team', async (c) => {
  const ctx = c.get('ctx');
  if (ctx.role !== 'manager') return c.json({ error: 'managers only' }, 403);
  const db = c.get('db');
  const members = (await db.query(
    `select u.id, u.name, u.email, m.role, m.created_at, c.office as candidate_office, c.id is not null as candidate,
            -- base.win support (ext/operator): the control centre's account here
            ${SUPPORT_SQL} as support
       from memberships m join users u on u.id = m.user_id
       -- a candidate's seat (ext/candidates): Team shows it in place of the role
       left join candidates c on c.workspace_id = m.workspace_id and c.user_id = m.user_id and c.removed_at is null
         and m.role = 'volunteer'
     where m.workspace_id = $1 order by m.created_at`,
    [ctx.workspaceId],
  )).rows;
  for (const m of members) m.email = emailShown(m, ctx.user.id);
  const invites = (await db.query(
    // A candidate's invite says whose seat it is (Team sends its New link to Candidates).
    `select i.id, i.email, i.role, i.created_at, i.expires_at, c.id as candidate_id, c.name as candidate_name, c.office as candidate_office
     from invites i left join candidates c on c.id = i.candidate_id and c.workspace_id = i.workspace_id and c.removed_at is null
     where i.workspace_id = $1 and i.accepted_at is null and i.expires_at > now() order by i.created_at desc`,
    [ctx.workspaceId],
  )).rows;
  return c.json({ members, invites });
});

// ── Field reads ──
app.get('/signs', async (c) => {
  const ctx = c.get('ctx');
  const { rows } = await c.get('db').query(
    `select s.*, p.name as person_name from signs s left join persons p on p.id = s.person_id
     where s.workspace_id = $1 order by s.status, s.created_at desc limit 1000`,
    [ctx.workspaceId],
  );
  return c.json({ signs: rows });
});

app.get('/contacts', async (c) => {
  const ctx = c.get('ctx');
  const limit = Math.min(Number(c.req.query('limit')) || 100, 500);
  const { rows } = await c.get('db').query(
    `select c.id, c.person_id, p.name as person_name, c.channel, c.outcome, c.rating, c.note, c.created_at, u.name as by_name
     from contacts c join persons p on p.id = c.person_id left join users u on u.id = c.created_by
     where c.workspace_id = $1 order by c.created_at desc limit $2`,
    [ctx.workspaceId, limit],
  );
  return c.json({ contacts: rows });
});

// mine: the caller's own supporter record — the person whose email is their
// login email — is actively on shift s (assigned or confirmed). $2 is that
// email, lower-cased; '' (no email) is never anyone.
const MINE_ON_SHIFT = `exists (
  select 1 from shift_assignments a join persons p on p.id = a.person_id
  where a.shift_id = s.id and a.workspace_id = s.workspace_id and a.status in ('assigned', 'confirmed')
    and p.deleted_at is null and $2::text <> '' and lower(p.email) = $2::text)`;

// The shifts list: what is coming up — everything not yet over at the start
// of today, on the campaign's clock — soonest first. Past shifts only when
// asked (?past=1), newest first. A page at a time: 500 coming up (100 past),
// and `next` is the cursor for the page after (?cursor=…), null at the end.
// Each row is the shift's own columns plus filled, mine and its saved
// place's pin (place_lat, place_lng: ext/schedule). A caller's own shifts
// past the first page of 500 come with it all the same, so "Your next
// shift" is never one the list left out.
const SHIFTS_PAGE = 500;
const PAST_PAGE = 100;
// my_arrive_at, my_leave_at: the caller's own hours on it (ext/schedule/
// hours.js) — null for the whole shift or when not on it.
const SHIFT_ROW = `s.*, pl.lat as place_lat, pl.lng as place_lng,
            (select count(*)::int from shift_assignments a where a.shift_id = s.id and a.status in ('assigned', 'confirmed', 'completed')) as filled,
            ${MINE_ON_SHIFT} as mine, mb.arrive_at as my_arrive_at, mb.leave_at as my_leave_at`;
const SHIFT_FROM = `from shifts s left join places pl on pl.id = s.place_id
  left join lateral (${myBookingSql('s.workspace_id', 's.id', '$2::text')}) mb on true
  where s.workspace_id = $1 and s.deleted_at is null`;
// The start of the campaign's today ($3: its zone).
const TODAY_START = startOfDay('$3::text');
const NOT_OVER = `coalesce(s.ends_at, s.starts_at) >= ${TODAY_START}`;
const shiftCursor = (raw) => {
  const [at, id] = String(raw || '').split(',');
  return UUID_RE.test(id || '') && !Number.isNaN(Date.parse(at)) ? [new Date(at).toISOString(), id] : null;
};
const cursorOf = (s) => `${new Date(s.starts_at).toISOString()},${s.id}`;

app.get('/shifts', async (c) => {
  const ctx = c.get('ctx');
  const db = c.get('db');
  const past = c.req.query('past') === '1';
  const page = past ? PAST_PAGE : SHIFTS_PAGE;
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || page, 1), SHIFTS_PAGE);
  const cursor = shiftCursor(c.req.query('cursor'));
  const params = [ctx.workspaceId, loginEmail(ctx), ctx.workspace?.settings?.tz || DEFAULT_TZ, limit + 1];
  if (cursor) params.push(...cursor);
  const after = cursor ? `and (s.starts_at, s.id) ${past ? '<' : '>'} ($5::timestamptz, $6::uuid)` : '';
  const rows = (await db.query(
    past
      ? `select ${SHIFT_ROW} ${SHIFT_FROM} and not (${NOT_OVER}) ${after} order by s.starts_at desc, s.id desc limit $4`
      : `select ${SHIFT_ROW} ${SHIFT_FROM} and ${NOT_OVER} ${after} order by s.starts_at, s.id limit $4`,
    params,
  )).rows;
  const more = rows.length > limit;
  const shifts = more ? rows.slice(0, limit) : rows;
  const next = more ? cursorOf(shifts[shifts.length - 1]) : null;
  if (more && !past && !cursor) {
    const [at, id] = shiftCursor(next);
    shifts.push(...(await db.query(
      `select ${SHIFT_ROW} ${SHIFT_FROM} and ${NOT_OVER} and (s.starts_at, s.id) > ($4::timestamptz, $5::uuid) and ${MINE_ON_SHIFT}
       order by s.starts_at, s.id limit 50`,
      [ctx.workspaceId, loginEmail(ctx), ctx.workspace?.settings?.tz || DEFAULT_TZ, at, id],
    )).rows);
  }
  return c.json({ shifts: shifts.map((s) => ({ ...s, mine: !!s.mine })), next });
});

// The desk's week board: every shift starting in [from, to) with who holds
// a spot on it (booked, confirmed or checked in — names only, as many as
// "filled" counts), and the tray — the people to put on shifts: the same
// people the Volunteers list counts (ext/volunteers/data.js
// VOLUNTEER_IDS_SQL): anyone holding a volunteer role, signed in as a
// volunteer (matched by email), who asked to volunteer (the website's form,
// a door, Mainstreeting: `asked` while that is still open), who has been on
// a shift (a spot taken on the website is one), or who is tagged volunteer.
// Names and roles only. The tag is one look through the campaign's people,
// the same read the Volunteers list makes.
// The client sorts shifts by the part of the day they start in
// (shared/dayparts.js). At most 15 days per read.
app.get('/shifts/board', async (c) => {
  const ctx = c.get('ctx');
  const db = c.get('db');
  const from = new Date(c.req.query('from') || '');
  const to = new Date(c.req.query('to') || '');
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from || to - from > 15 * 864e5) {
    return c.json({ error: 'from and to: a week, as timestamps' }, 400);
  }
  const shifts = (await db.query(
    `select s.id, s.title, s.role, s.location, s.starts_at, s.ends_at, s.capacity,
            s.kind, s.place_id, s.need, s.series_id, s.public,
            (select count(*)::int from shift_assignments a where a.shift_id = s.id and a.status in ('assigned', 'confirmed', 'completed')) as filled
     from shifts s where s.workspace_id = $1 and s.deleted_at is null and s.starts_at >= $2 and s.starts_at < $3
     order by s.starts_at, s.title limit 500`,
    [ctx.workspaceId, from.toISOString(), to.toISOString()],
  )).rows;
  const ids = shifts.map((s) => s.id);
  const assignments = ids.length ? (await db.query(
    `select a.id, a.shift_id, a.person_id, a.status, p.name
     from shift_assignments a join persons p on p.id = a.person_id
     where a.workspace_id = $1 and a.shift_id = any($2::uuid[]) and a.status in ('assigned', 'confirmed', 'completed')
     order by ${azKey('p')}`,
    [ctx.workspaceId, ids],
  )).rows : [];
  const people = (await db.query(
    `with ids as (${VOLUNTEER_IDS_SQL})
     select p.id, p.name,
            coalesce((select json_agg(distinct v.role) from volunteer_roles v
                      where v.person_id = p.id and v.workspace_id = p.workspace_id), '[]'::json) as roles,
            exists (select 1 from door_requests r
                    where r.workspace_id = p.workspace_id and r.person_id = p.id and r.kind = 'volunteer' and r.done_at is null) as asked
     from persons p join ids on ids.id = p.id
     where p.workspace_id = $1 and p.deleted_at is null
     order by ${azKey('p')} limit 1000`,
    [ctx.workspaceId],
  )).rows.map((p) => ({ ...p, roles: typeof p.roles === 'string' ? JSON.parse(p.roles) : p.roles, asked: !!p.asked }));
  return c.json({ shifts, assignments, people });
});

app.get('/shifts/:id', async (c) => {
  if (badId(c)) return c.json({ error: 'not found' }, 404);
  const ctx = c.get('ctx');
  const db = c.get('db');
  // With its saved place's pin, when it has one (ext/schedule).
  const shift = (await db.query(
    `select s.*, pl.lat as place_lat, pl.lng as place_lng from shifts s left join places pl on pl.id = s.place_id
     where s.id = $1 and s.workspace_id = $2 and s.deleted_at is null`,
    [c.req.param('id'), ctx.workspaceId],
  )).rows[0];
  if (!shift) return c.json({ error: 'not found' }, 404);
  const myEmail = String(ctx.user.email || '').toLowerCase();
  const assignees = (await db.query(
    `select a.id as assignment_id, a.status, a.notified_at, a.notify_email, a.notify_text, a.arrive_at, a.leave_at,
            p.id, p.name, p.email, p.phone, ${noCallSql('p')} as no_call, (lower(p.email) = $3) as is_me
     from shift_assignments a join persons p on p.id = a.person_id
     where a.shift_id = $1 and a.workspace_id = $2 order by ${azKey('p')}`,
    [shift.id, ctx.workspaceId, myEmail],
  )).rows.map((a) => ({ ...a, is_me: !!a.is_me }));
  // Volunteers see who else is on the shift, not how to reach them, nor the
  // hours someone else said they can do (arrive_at, leave_at).
  if (ctx.role === 'volunteer') {
    return c.json({
      shift,
      assignees: assignees.map((a) => (a.is_me ? a : {
        ...a, email: null, phone: null, no_call: null, notify_email: null, notify_text: null, arrive_at: null, leave_at: null,
      })),

    });
  }
  return c.json({ shift, assignees });
});

// can_email: false for an address that bounced for good or reported spam
// (the suppression list, ext/mail) — still on the list as they left it, but
// nothing emails it. emailable: the subscribed ones a newsletter would reach.
app.get('/subscriptions', async (c) => {
  const ctx = c.get('ctx');
  const { rows } = await c.get('db').query(
    `select s.id, s.email, s.name, s.status, s.source, s.created_at, s.unsubscribed_at,
            ${notSuppressed('s.workspace_id', 's.email')} as can_email
     from subscriptions s
     where s.workspace_id = $1 order by s.created_at desc limit 5000`,
    [ctx.workspaceId],
  );
  return c.json({
    subscriptions: rows,
    subscribed: rows.filter((r) => r.status === 'subscribed').length,
    emailable: rows.filter((r) => r.status === 'subscribed' && r.can_email).length,
    unsubscribed: rows.filter((r) => r.status === 'unsubscribed').length,
    slug: ctx.workspace.slug,
  });
});

// Each send carries its recipients by status, so the screen can say exactly
// how many were sent, failed, and are still waiting. queued_count for a
// newsletter counts only addresses still subscribed — the ones Send now
// would actually email (blast.resend drops the rest, and any address that
// went on the suppression list since); retry_count is the same for Try again
// (failed + queued, still subscribed, plus any the email service never
// answered for — ext/abtests send.js retryable says when). repeat_count: of
// those, the ones that may get a second copy (a sender that can't drop a
// repeat). failed_count stays the plain record of what happened;
// sending_count is "not sure it went". going_count: on their way now — a
// send job is carrying the send on (send.js goingRow); those are never "not
// sent" and not in retry_count.
app.get('/blasts', async (c) => {
  const ctx = c.get('ctx');
  const { rows } = await c.get('db').query(
    `select b.id, b.kind, b.subject, b.status, b.provider_note, b.audience_count, b.sent_at, b.created_at, b.audience, b.list_id, b.from_addr,
            k.sent_count, k.failed_count, k.queued_count, k.retry_count, k.repeat_count, k.sending_count, k.going_count
     from blasts b
     cross join lateral (select ${sendJobOn('b.id', 'b.workspace_id')} as job_on) j
     cross join lateral (
       select (count(*) filter (where r.status = 'sent'))::int as sent_count,
              (count(*) filter (where r.status = 'failed'))::int as failed_count,
              (count(*) filter (where r.status = 'queued' and l.live))::int as queued_count,
              (count(*) filter (where ${retryable('r')} and l.live and not (j.job_on and ${goingRow('r')})))::int as retry_count,
              (count(*) filter (where ${repeatRow('r')} and l.live and not (j.job_on and ${goingRow('r')})))::int as repeat_count,
              (count(*) filter (where r.status = 'sending'))::int as sending_count,
              (count(*) filter (where j.job_on and ${goingRow('r')} and l.live))::int as going_count
       from blast_recipients r
       left join persons rp on rp.id = r.person_id and rp.workspace_id = r.workspace_id
       cross join lateral (
         select ((b.kind <> 'newsletter' or ${mayReach('email', 'newsletter', address('r.email'))})
           and (b.kind <> 'eblast' or ${mayReach('email', 'list', { ...address('r.email'), tags: "coalesce(rp.tags, '[]'::jsonb)" })})
           and ${notSuppressed('b.workspace_id', 'r.email')}) as live
       ) l
       where r.workspace_id = b.workspace_id and r.blast_id = b.id
     ) k
     where b.workspace_id = $1 order by b.created_at desc limit 200`,
    [ctx.workspaceId],
  );
  // Who a press release goes to (field.js blast.send; lib/reach.js decides).
  const media = (await c.get('db').query(
    `select count(*)::int as n from persons p where p.workspace_id = $1 and p.deleted_at is null and ${onMedia('p', ['media'])}
       and ${mayReach('email', 'press', person('p', '$1'))}`,
    [ctx.workspaceId],
  )).rows[0].n;
  const files = await attachmentsOf(c.get('db'), ctx.workspaceId);
  const parseJ = (v) => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return null; } };
  return c.json({
    // The subject in words ("Thank you, [first name]"), as the compose shows
    // it — and as an older screen compares it to what was typed.
    blasts: rows.map((b) => ({ ...b, subject: toWords(b.subject), audience: parseJ(b.audience) || null, attachments: files[b.id] || [] })),
    mediaContacts: media, emailConfigured: emailConfigured(), textConfigured: textConfigured(),
  });
});

// ── Records: generic cursor-paginated reads per registry type ──
app.get('/records/:type', async (c) => {
  const type = c.req.param('type');
  const t = RECORD_TYPES[type];
  if (!t) return c.json({ error: `unknown record type '${type}'` }, 404);
  const ctx = c.get('ctx');
  const limit = Math.min(Number(c.req.query('limit')) || 50, 200);
  const cursor = c.req.query('cursor') || null; // created_at|id tuple cursor
  const params = [ctx.workspaceId, limit];
  let where = 'workspace_id = $1 and deleted_at is null';
  if (cursor) {
    const [ts, id] = cursor.split('~');
    params.push(ts, id);
    where += ` and (created_at, id) < ($3::timestamptz, $4::uuid)`;
  }
  // Gifts carry the donor's name so the ledger needs no per-row lookups.
  const select = type === 'gift'
    ? `select g.*, p.name as person_name from gifts g left join persons p on p.id = g.person_id
       where ${where.replace(/\b(workspace_id|deleted_at|created_at|id)\b/g, 'g.$1')}
       order by g.created_at desc, g.id desc limit $2`
    : `select * from ${t.table} where ${where} order by created_at desc, id desc limit $2`;
  const { rows } = await c.get('db').query(select, params);
  // A maybe in the ledger names its records as the brief does.
  if (type === 'gift') await nameMaybes(c.get('db'), ctx.workspaceId, rows, (g) => g.flagged && g.attrs?.maybe_same_donor);
  const next = rows.length === limit
    ? `${new Date(rows[rows.length - 1].created_at).toISOString()}~${rows[rows.length - 1].id}`
    : null;
  return c.json({ records: rows, next });
});

// Private profile fields (ext/fields — Faith) are a manager's alone in the
// event log and the backup: for anyone else a value's words are blanked in
// its events (their hashes then match the server's log, not these
// payloads — nothing reads a backup back in) and its rows left out.
const privateOf = async (db, ctx) => (seesPrivate(ctx) ? [] : privateFieldIds(db, ctx.workspaceId));
const blankPrivate = (ids) => {
  const set = new Set(ids.map((f) => f.id));
  return (e) => {
    if (!set.size || e.entity_type !== 'person_field_value') return e;
    const p = typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload;
    if (!p || !set.has(p.field_id)) return e;
    return { ...e, payload: { ...p, value: null, was: null, moved_to: null, private: true } };
  };
};

// ── Events: the sync protocol / public API ──
app.get('/events', async (c) => {
  const ctx = c.get('ctx');
  const since = Number(c.req.query('since') || 0);
  const limit = Math.min(Number(c.req.query('limit')) || 200, 1000);
  const { rows } = await c.get('db').query(
    `select seq, action, entity_type, entity_id, op, payload, actor_id, server_ts, hash
     from events where workspace_id = $1 and seq > $2 order by seq limit $3`,
    [ctx.workspaceId, since, limit],
  );
  const blank = blankPrivate(await privateOf(c.get('db'), ctx));
  return c.json({ events: rows.map(blank), cursor: rows.length ? Number(rows[rows.length - 1].seq) : since });
});

// ── Audit: verify my books ──
app.get('/audit/verify', async (c) => {
  const ctx = c.get('ctx');
  return c.json(await verifyChain(c.get('db'), ctx.workspaceId));
});

// ── Getting started, for a campaign made at base.win/start ──
// Its sign-up says what kind of organization it is and what it wants to do
// first (settings.signedUp.kind and first_use, routes/bootstrap.js v2). The
// desk's first steps follow both: what they chose first, then the kind's
// usual order, five at most. A campaign with no kind on its sign-up (every
// one made any other way) keeps the two steps it always had, in the brief
// below, and none of this is read.
const STEP_WORDS = {
  person: 'Add your first person',
  import: 'Bring in your list',
  website: 'Publish your website',
  event: 'Plan your first event',
  gift: 'Log your first gift',
  team: 'Invite a teammate',
};
// An organization or a fundraising drive says donation, not gift.
const DONATION_WORDS = 'Log your first donation';
const FIRST_USE_STEP = { people: 'person', website: 'website', events: 'event', donations: 'gift', volunteers: 'team', email: 'import' };
const ELECTION_STEPS = ['person', 'import', 'website', 'event', 'team', 'gift'];
const KIND_STEPS = {
  candidate: ELECTION_STEPS,
  slate: ELECTION_STEPS,
  nomination: ELECTION_STEPS,
  organization: ['person', 'import', 'website', 'event', 'gift', 'team'],
  fundraising: ['gift', 'person', 'import', 'website', 'event', 'team'],
};
const STEPS_SHOWN = 5;
// The areas a person needs to do each step (lib/perms.js). Today never
// shows what a tap there would refuse, so a step outside someone's areas is
// not sent to them, nor whether it is done. A list is brought in on People
// and saved through Data; an event is made as a shift, with event pages on
// or off; inviting is a manager's alone.
const STEP_AREAS = { person: ['people'], import: ['people', 'data'], website: ['site'], event: ['shifts'], gift: ['money'], team: ['admin'] };
const mayDoStep = (key, role, areas) => STEP_AREAS[key].every((a) => areas.includes(a)) && (key !== 'team' || role === 'manager');
// The card is for a new campaign: it goes once every step is done, or the
// campaign is this many days old.
const STEPS_DAYS = 30;
const signedUpKind = (settings) => {
  const kind = settings?.signedUp?.kind;
  return typeof kind === 'string' && Object.hasOwn(KIND_STEPS, kind) ? kind : null;
};
// The steps' keys in order, each once: the first choices, then the kind's.
const stepOrder = (kind, firstUse) => {
  const chosen = (Array.isArray(firstUse) ? firstUse : [])
    .map((u) => (typeof u === 'string' && Object.hasOwn(FIRST_USE_STEP, u) ? FIRST_USE_STEP[u] : null))
    .filter(Boolean);
  return [...new Set([...chosen, ...KIND_STEPS[kind]])];
};
// What is done, from this campaign's own rows: a list brought in, a page
// somebody published, an event, a teammate. The starter website's pages
// come published in the write that makes them (ext/site/seeds), so a page
// published at a later moment than it was made is one somebody published.
// An event is a shift that shows as an Event (shared/shiftkinds.js kindOf:
// its kind, or the Event hosting role on a shift made with no kind), with
// event pages on or off (ext/gatherings makes one of that kind). base.win
// support's account is not a teammate.
const stepsDone = async (db, ws) => (await db.query(
  `select exists (select 1 from imports where workspace_id = $1) as import,
          exists (select 1 from site_pages where workspace_id = $1 and deleted_at is null
                   and status = 'published' and published_at > created_at) as website,
          exists (select 1 from shifts where workspace_id = $1 and deleted_at is null
                   and (kind = 'event' or (kind is null and role = 'event_hosting'))) as event,
          (exists (select 1 from invites where workspace_id = $1)
            or (select count(*) from memberships m join users u on u.id = m.user_id
                 where m.workspace_id = $1 and not ${SUPPORT_SQL}) > 1) as team,
          coalesce((select created_at > now() - make_interval(days => $2::int) from workspaces where id = $1), false) as fresh`,
  [ws, STEPS_DAYS],
)).rows[0];

// ── Brief: Today, composed server-side ──
app.get('/brief', async (c) => {
  const ctx = c.get('ctx');
  const db = c.get('db');
  const ws = ctx.workspaceId;
  // year: this calendar year as the campaign's own calendar has it (the year
  // the limit counts) — Donations' big number, added up here so it is one
  // thing however many gifts a screen has loaded.
  const thisYear = Number(campaignDay(new Date(), ctx.workspace.settings?.tz || DEFAULT_TZ).slice(0, 4));
  const money = (await db.query(
    `select coalesce(sum(amount_cents), 0)::bigint as total,
            coalesce(sum(amount_cents) filter (where date >= current_date - 7), 0)::bigint as week,
            coalesce(sum(amount_cents) filter (where date >= make_date($2::int, 1, 1) and date < make_date($2::int + 1, 1, 1)), 0)::bigint as year,
            count(*)::int as gifts
     from gifts where workspace_id = $1 and deleted_at is null`, [ws, thisYear],
  )).rows[0];
  const flagged = (await db.query(
    `select g.id, g.person_id, g.amount_cents, g.date, g.slate, g.flag_reason, g.attrs->'maybe_same_donor' as maybe_same_donor, p.name as donor
     from gifts g join persons p on p.id = g.person_id
     where g.workspace_id = $1 and g.deleted_at is null and g.flagged order by g.date desc limit 10`, [ws],
  )).rows;
  // Each flagged gift carries the donor's total for that gift's year and
  // slate (as it stands now, voids excluded) and the cap — from the same
  // engine that flagged it — so the desk shows "$150 over the $1,250 limit"
  // without parsing flag_reason. Null when no cap rule is known for that
  // year. A maybe (lib/gifts.js) also carries the other records it names
  // (maybe_same_donor: their ids; maybe_same_as: each one's name and what it
  // shares), for the desk's Not the same person, one record at a time.
  if (ctx.role !== 'volunteer') {
    for (const g of flagged) {
      const cap = await checkCap(db, {
        workspaceId: ws, personId: g.person_id, date: dateOnly(g.date),
        jurisdiction: ctx.workspace.jurisdiction, settings: ctx.workspace.settings || {}, slate: g.slate,
      });
      g.total_cents = cap.checked ? Number(cap.totalCents) : null;
      g.cap_cents = cap.checked ? Number(cap.capCents) : null;
    }
    await nameMaybes(db, ws, flagged, (g) => g.maybe_same_donor);
  }
  // The whole list's numbers (people on file, the support picture) are the
  // desk's: a volunteer's Today shows neither, and at 300,000 people each
  // count costs every visit.
  // Both from one count, kept half a minute per campaign (ext/todaycounts).
  const wholeList = ctx.role !== 'volunteer';
  const list = wholeList ? await deskList(db, ws) : null;
  const people = list ? { total: list.total } : null;
  // Field, over the last 7 days (rolling): doors are DISTINCT doors knocked —
  // a household rated twice, or a rating changed, is still one door; the key
  // is the address + unit (the walk list's grouping), or the person when they
  // have no address. Calls and texts count contacts (texts sent through the
  // app are added by the texting feature's brief hook). mine: the same
  // counts over the contacts the caller logged; week: every contact.
  const field = (await db.query(
    `select count(*)::int as week,
            count(distinct w.door) filter (where w.channel = 'door')::int as doors,
            count(*) filter (where w.channel = 'phone')::int as calls,
            count(*) filter (where w.channel = 'text')::int as texts,
            count(distinct w.door) filter (where w.channel = 'door' and w.created_by = $2)::int as my_doors,
            count(*) filter (where w.channel = 'phone' and w.created_by = $2)::int as my_calls,
            count(*) filter (where w.channel = 'text' and w.created_by = $2)::int as my_texts
     from (
       select c.channel, c.created_by, ${doorSql('p')} as door
       from contacts c join persons p on p.id = c.person_id
       where c.workspace_id = $1 and c.created_at >= now() - interval '7 days'
     ) w`, [ws, ctx.user.id],
  )).rows[0];
  const ratings = list ? list.ratings : [];
  const shifts = (await db.query(
    `select s.id, s.title, s.starts_at, s.location, s.capacity, s.kind, s.need,
            (select count(*)::int from shift_assignments a where a.shift_id = s.id and a.status in ('assigned', 'confirmed', 'completed')) as filled,
            ${MINE_ON_SHIFT} as mine
     from shifts s where s.workspace_id = $1 and s.deleted_at is null and s.starts_at >= now()
     order by s.starts_at limit 5`, [ws, loginEmail(ctx)],
  )).rows.map((s) => ({ ...s, mine: !!s.mine }));
  const signs = (await db.query(
    `select status, count(*)::int as n from signs where workspace_id = $1 group by status`, [ws],
  )).rows;
  const myTurfs = (await db.query(
    `select t.id, t.name from turfs t join turf_members m on m.turf_id = t.id and m.user_id = $2
     where t.workspace_id = $1 and t.deleted_at is null order by t.created_at`, [ws, ctx.user.id],
  )).rows;
  const sampleLoaded = !!(ctx.workspace.settings?.sample);
  const desk = ctx.role !== 'volunteer';
  // The desk's first steps. One of them is whether a gift was ever logged,
  // so — like money — a volunteer never receives it.
  let activation = null;
  const kind = desk ? signedUpKind(ctx.workspace.settings) : null;
  // Today never fails over this card: should what is done not be readable,
  // the campaign gets the two steps every campaign has, below.
  const did = kind ? await stepsDone(db, ws).catch((e) => { console.error(`brief: first steps: ${e.message}`); return null; }) : null;
  if (did) {
    // Made at base.win/start: the steps for its kind and its first choices
    // (above), the whole list with what is done ticked (whole), shown while
    // the campaign is new and a step is left (show). Each person is given
    // the steps in their own areas, five at most: whether a gift was logged
    // is Donations' to know, a page published the Website's, and so on.
    const done = { ...did, person: people.total > 0, gift: Number(money.gifts) > 0 };
    const words = { ...STEP_WORDS, ...(kind === 'organization' || kind === 'fundraising' ? { gift: DONATION_WORDS } : {}) };
    const areas = areasFor(ctx);
    const steps = stepOrder(kind, ctx.workspace.settings.signedUp.first_use)
      .filter((key) => mayDoStep(key, ctx.role, areas))
      .slice(0, STEPS_SHOWN)
      .map((key) => ({ key, label: words[key], done: done[key] === true }));
    const complete = steps.every((s) => s.done);
    activation = { steps, complete, whole: true, show: !complete && did.fresh === true };
  } else if (desk) {
    activation = {
      steps: [
        { key: 'person', label: 'Add your first person', done: people.total > 0 },
        { key: 'gift', label: 'Log your first gift', done: Number(money.gifts) > 0 },
      ],
    };
    activation.complete = activation.steps.every((s) => s.done);
  }
  const body = {
    money: desk ? { totalCents: Number(money.total), weekCents: Number(money.week), yearCents: Number(money.year), year: thisYear, gifts: Number(money.gifts) } : null,
    flagged: desk ? flagged : [],
    people,
    field: {
      week: field.week, doors: field.doors, calls: field.calls, texts: field.texts,
      mine: { doors: field.my_doors, calls: field.my_calls, texts: field.my_texts },
    },
    ratings: Object.fromEntries(ratings.map((r) => [r.rating, r.n])),
    shifts,
    signs: Object.fromEntries(signs.map((r) => [r.status, r.n])),
    myTurfs,
    sampleLoaded,
    providers: { email: emailConfigured(), text: textConfigured() },
    activation,
    generatedAt: new Date().toISOString(),
  };
  // Features correct the counts they own (texts sent through the app), and
  // may warn managers of what only they can fix (an account locked by wrong
  // two-step codes: ext/twostep).
  await runHooks('brief', db, ctx, body);
  // A desk person sees only the areas they have: no gift, donor or total
  // without Donations, no short shift without Shifts, no sign count without
  // Signs — Today never shows what a tap there would refuse. (A volunteer's
  // Today is their own shifts and signs, as before.)
  if (desk) {
    const areas = areasFor(ctx);
    if (!areas.includes('money')) { body.money = null; body.flagged = []; delete body.filing; delete body.filingAll; }
    if (!areas.includes('shifts')) { body.shifts = []; body.shortShifts = []; }
    if (!areas.includes('signs')) body.signs = {};
  }
  // Managers hear about a server problem only they can get fixed.
  const tz = ctx.role === 'manager' ? staleTimeZoneData() : null;
  if (tz) body.serverWarnings = [tz, ...(body.serverWarnings || [])];
  return c.json(body);
});

// ── Export: contractual open data — everything, one click ──
// Every campaign table, as rows: the core's below, the record types, and
// each feature's own (exportTables). Never sign-ins, sessions or invites, and
// never a link's secret token (omit). A feature's rows(rows, { db, ctx }) may
// blank what this person may not read (the group calendar's notes).
const CORE_EXPORT = [
  'contacts', 'signs', 'volunteer_roles', 'shifts', 'shift_assignments', 'turfs', 'turf_members',
  'subscriptions', 'blasts', { table: 'blast_recipients', omit: ['token'] },
];
const exportSpec = (spec) => (typeof spec === 'string' ? { table: spec, omit: [] } : { omit: [], ...spec });
app.get('/export', async (c) => {
  const ctx = c.get('ctx');
  const db = c.get('db');
  const ws = ctx.workspaceId;
  const hidden = await privateOf(db, ctx);
  const out = {
    format: 'base-win-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    workspace: ctx.workspace,
    ...(hidden.length ? { left_out: { private_fields: [...new Set(hidden.map((f) => f.name))], why: 'Only a manager’s backup carries private fields' } } : {}),
    // Less the four door columns (lib/doors.js): worked out from address
    // and unit, and worked out again wherever the rows go.
    persons: (await db.query('select * from persons where workspace_id = $1', [ws])).rows
      .map(({ door_civic: _c, door_unit: _u, door_kind: _k, door_src: _s, ...r }) => r),
    events: (await db.query('select * from events where workspace_id = $1 order by seq', [ws])).rows.map(blankPrivate(hidden)),
  };
  for (const t of Object.values(RECORD_TYPES)) {
    out[t.table] = (await db.query(`select * from ${t.table} where workspace_id = $1`, [ws])).rows;
  }
  for (const spec of [...CORE_EXPORT, ...EXTENSIONS.flatMap((e) => e.exportTables || [])]) {
    const { table, omit, rows: limit } = exportSpec(spec);
    const read = (await db.query(`select * from ${table} where workspace_id = $1`, [ws])).rows;
    const rows = limit ? await limit(read, { db, ctx }) : read;
    out[table] = omit.length
      ? rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !omit.includes(k))))
      : rows;
  }
  if (hidden.length && out.person_field_values) {
    const ids = new Set(hidden.map((f) => f.id));
    out.person_field_values = out.person_field_values.filter((r) => !ids.has(r.field_id));
  }
  c.header('Content-Disposition', 'attachment; filename="base-win-export.json"');
  return c.json(out);
});

// Feature modules' signed-in routes, behind the same auth and volunteer guard.
for (const e of EXTENSIONS) if (e.api) app.route('/', e.api);

export default app;
export { httpError };

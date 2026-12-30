import { sqlPolygon, sqlPoint } from '../../lib/geo.js';

// The block model's counting, in SQL (a city is thousands of blocks and
// hundreds of thousands of people: none of them is read into the server
// one by one). Per block: the people on file who live on it, how many of
// them the campaign has really spoken with, and when the first and the
// latest of those conversations were.
//
// As a turf's people are found (ext/pathtowin/numbers.js): a block's bounds
// narrow the read (persons_ws_geo_idx) and Postgres's own polygon test
// keeps the people inside. On the edge counts as inside, so a person
// placed exactly on a shared edge can count on both blocks. A person inside
// a block's hole (blocks.holes) is not on that block.
export const blockRows = async (db, ws) => (await db.query(
  `with b as materialized (
     select id, name, neighbourhood, polygon, s, w, n, e, holes, ${sqlPolygon('pts')} as poly
       from blocks where workspace_id = $1
   )
   select b.id, b.name, b.neighbourhood, b.polygon,
          coalesce(per.people, 0) as people, coalesce(per.talked, 0) as talked, per.first_at, per.last_at
     from b
     cross join lateral (
       select count(*)::int as people, count(i.first_at)::int as talked, min(i.first_at) as first_at, max(i.last_at) as last_at
         from (
           select (select min(c.created_at) from contacts c
                    where c.workspace_id = p.workspace_id and c.person_id = p.id and c.outcome = 'contacted') as first_at,
                  (select max(c.created_at) from contacts c
                    where c.workspace_id = p.workspace_id and c.person_id = p.id and c.outcome = 'contacted') as last_at
             from persons p
            where p.workspace_id = $1 and p.deleted_at is null and p.lat is not null
              and p.lat >= b.s and p.lat <= b.n and p.lng >= b.w and p.lng <= b.e
              and ${sqlPoint()} <@ b.poly
              and not exists (select 1 from jsonb_array_elements_text(b.holes) h(v)
                               where ${sqlPoint()} <@ ${sqlPolygon('h.v')})
         ) i
     ) per
    order by b.neighbourhood, b.name, b.id`,
  [ws],
)).rows.map((r) => ({ ...r, polygon: typeof r.polygon === 'string' ? JSON.parse(r.polygon) : r.polygon }));

// The campaign's turfs, each with the people it is given to (its crew).
export const turfCrews = async (db, ws) => {
  const turfs = (await db.query(
    `select t.id, t.name, t.color, t.polygon from turfs t where t.workspace_id = $1 and t.deleted_at is null order by t.created_at, t.id`,
    [ws],
  )).rows;
  // Who each turf is given to, and which one of them is its captain
  // (turf_members.captain, set by turf.captain; at most one a turf).
  const members = (await db.query(
    `select m.turf_id, u.id, u.name, m.captain from turf_members m join users u on u.id = m.user_id
      where m.workspace_id = $1 order by u.name, u.id`,
    [ws],
  )).rows;
  return turfs.map((r) => {
    const mine = members.filter((m) => m.turf_id === r.id);
    return {
      ...r,
      polygon: typeof r.polygon === 'string' ? JSON.parse(r.polygon) : r.polygon,
      crew: mine.map((m) => m.name),
      members: mine.map((m) => ({ id: m.id, name: m.name })),
      captain: mine.find((m) => m.captain === true)?.id || null,
    };
  });
};

// The blocks one member has had a real conversation on: block id → when
// their first one there was. Counted from the contacts they logged
// themselves, the same way a block is lit.
// from and to, when given, keep only the conversations in that stretch of time.
export const myBlocks = async (db, ws, userId, from = null, to = null) => (await db.query(
  `with b as materialized (
     select id, s, w, n, e, holes, ${sqlPolygon('pts')} as poly from blocks where workspace_id = $1
   )
   select b.id, per.at
     from b
     cross join lateral (
       select min(c.created_at) as at
         from contacts c
         join persons p on p.id = c.person_id and p.workspace_id = c.workspace_id
        where c.workspace_id = $1 and c.created_by = $2 and c.outcome = 'contacted'
          and ($3::timestamptz is null or c.created_at >= $3::timestamptz)
          and ($4::timestamptz is null or c.created_at <= $4::timestamptz)
          and p.deleted_at is null and p.lat is not null
          and p.lat >= b.s and p.lat <= b.n and p.lng >= b.w and p.lng <= b.e
          and ${sqlPoint()} <@ b.poly
          and not exists (select 1 from jsonb_array_elements_text(b.holes) h(v)
                           where ${sqlPoint()} <@ ${sqlPolygon('h.v')})
     ) per
    where per.at is not null`,
  [ws, userId, from, to],
)).rows;

// The shift a member most lately finished: one they held a place on (found
// by their sign-in email, as a shift's crew is) that ended in the last 18
// hours. A shift with no end is taken as two hours long.
export const WRAP_HOURS = 18;
export const lastShiftOf = async (db, ws, email) => (await db.query(
  `select s.id, s.title, s.starts_at, coalesce(s.ends_at, s.starts_at + interval '2 hours') as ends_at
     from shift_assignments a
     join persons p on p.id = a.person_id and p.workspace_id = a.workspace_id and p.deleted_at is null and lower(p.email) = lower($2)
     join shifts s on s.id = a.shift_id and s.deleted_at is null
    where a.workspace_id = $1 and a.status not in ('declined', 'no_show')
      and coalesce(s.ends_at, s.starts_at + interval '2 hours') <= now()
      and coalesce(s.ends_at, s.starts_at + interval '2 hours') > now() - make_interval(hours => ${WRAP_HOURS})
    order by coalesce(s.ends_at, s.starts_at + interval '2 hours') desc, s.id
    limit 1`,
  [ws, String(email || '')],
)).rows[0] || null;

// What a member logged in a stretch of time: doors knocked, and real
// conversations by any channel.
export const myTalks = async (db, ws, userId, from, to) => {
  const r = (await db.query(
    `select count(*) filter (where channel = 'door')::int as doors,
            count(*) filter (where outcome = 'contacted')::int as conversations
       from contacts
      where workspace_id = $1 and created_by = $2 and created_at >= $3::timestamptz and created_at <= $4::timestamptz`,
    [ws, userId, from, to],
  )).rows[0];
  return { doors: Number(r?.doors) || 0, conversations: Number(r?.conversations) || 0 };
};

// Play Saturday: the shifts that start on one day in the campaign's zone,
// each with the places filled (not declined, not a no-show) and the turfs
// it carries.
export const shiftsOn = async (db, ws, tz, day) => {
  const shifts = (await db.query(
    `select s.id, s.title, s.starts_at, s.ends_at,
            (select count(*)::int from shift_assignments a
              where a.shift_id = s.id and a.workspace_id = s.workspace_id and a.status in ('assigned', 'confirmed', 'completed')) as people
       from shifts s
      where s.workspace_id = $1 and s.deleted_at is null and (s.starts_at at time zone $2)::date = $3::date
      order by s.starts_at, s.id`, [ws, tz, day])).rows;
  const turfs = shifts.length ? (await db.query(
    `select st.shift_id, t.id, t.name from shift_turfs st join turfs t on t.id = st.turf_id and t.deleted_at is null
      where st.workspace_id = $1 and st.shift_id = any($2::uuid[]) order by t.name, t.id`, [ws, shifts.map((s) => s.id)])).rows : [];
  return shifts.map((s) => ({ ...s, turfs: turfs.filter((t) => t.shift_id === s.id).map((t) => ({ id: t.id, name: t.name })) }));
};

// The places held on shifts that carried a turf and started between from and to.
export const placesHeld = async (db, ws, from, to) => (await db.query(
  `select count(*)::int as n from shift_assignments a join shifts s on s.id = a.shift_id and s.workspace_id = a.workspace_id
    where a.workspace_id = $1 and s.deleted_at is null and a.status in ('assigned', 'confirmed', 'completed')
      and s.starts_at >= $2::timestamptz and s.starts_at < $3::timestamptz
      and exists (select 1 from shift_turfs st where st.shift_id = s.id)`, [ws, from, to])).rows[0].n;

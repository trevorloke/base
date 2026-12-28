// The block model's counting, in SQL (a city is thousands of blocks and
// hundreds of thousands of people: none of them is read into the server
// one by one). Per block: the people on file who live on it, how many of
// them the campaign has really spoken with, and when the first and the
// latest of those conversations were.
//
// As a turf's people are found (ext/pathtowin/numbers.js): a block's bounds
// narrow the read (persons_ws_geo_idx) and Postgres's own polygon test
// keeps the people inside. On the edge counts as inside, so a person
// placed exactly on a shared edge can count on both blocks.
export const blockRows = async (db, ws) => (await db.query(
  `with b as materialized (
     select id, name, neighbourhood, polygon, s, w, n, e, ('(' || pts || ')')::polygon as poly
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
              and point(p.lng, p.lat) <@ b.poly
         ) i
     ) per
    order by b.neighbourhood, b.name, b.id`,
  [ws],
)).rows.map((r) => ({ ...r, polygon: typeof r.polygon === 'string' ? JSON.parse(r.polygon) : r.polygon }));

// The campaign's turfs, each with the people it is given to (its crew).
export const turfCrews = async (db, ws) => (await db.query(
  `select t.id, t.name, t.color, t.polygon,
          coalesce((select jsonb_agg(u.name order by u.name) from turf_members m join users u on u.id = m.user_id
                     where m.turf_id = t.id and m.workspace_id = t.workspace_id), '[]'::jsonb) as crew
     from turfs t where t.workspace_id = $1 and t.deleted_at is null
    order by t.created_at, t.id`,
  [ws],
)).rows.map((r) => ({
  ...r,
  polygon: typeof r.polygon === 'string' ? JSON.parse(r.polygon) : r.polygon,
  crew: typeof r.crew === 'string' ? JSON.parse(r.crew) : r.crew,
}));

// The blocks one member has had a real conversation on: block id → when
// their first one there was. Counted from the contacts they logged
// themselves, the same way a block is lit.
export const myBlocks = async (db, ws, userId) => (await db.query(
  `with b as materialized (
     select id, s, w, n, e, ('(' || pts || ')')::polygon as poly from blocks where workspace_id = $1
   )
   select b.id, per.at
     from b
     cross join lateral (
       select min(c.created_at) as at
         from contacts c
         join persons p on p.id = c.person_id and p.workspace_id = c.workspace_id
        where c.workspace_id = $1 and c.created_by = $2 and c.outcome = 'contacted'
          and p.deleted_at is null and p.lat is not null
          and p.lat >= b.s and p.lat <= b.n and p.lng >= b.w and p.lng <= b.e
          and point(p.lng, p.lat) <@ b.poly
     ) per
    where per.at is not null`,
  [ws, userId],
)).rows;

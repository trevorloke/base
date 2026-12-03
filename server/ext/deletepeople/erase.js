// The delete itself, and what a preview says of it.
//
//   stateOf(q, ctx, roots, opts)   who would go, what of theirs, what is
//                                  kept, who is left out and why. Counts
//                                  only: no name leaves here except the one
//                                  person's own (the screen asks for it).
//   erase(tx, ctx, state, opts, emit)   one write: blocks first, then the
//                                  rows, History, the records themselves,
//                                  and the record that it happened.
//
// "Theirs" means rows that name the person's id, or the id of any record
// merged into them earlier (ext/duplicates hides those; here they go too).
// A row that names nobody is theirs by its address or number: any the record
// ever held (History says which), and only when nobody else still on file
// carries it. Someone who shares a home's address or line keeps every row
// and every entry of their own.
import { TABLES, DELETE_TABLES, MONEY_TABLES } from './registry.js';
import { blockSalt, writeBlock, phoneBlockKey, emailBlockKey, blockKey, isNarrow } from '../../lib/blocks.js';
import { e164Sql, NO_CONTACT, NO_EMAIL, NO_TEXT, NO_CALL } from '../../lib/reach.js';
import { newId } from '../../lib/events.js';
import { e164, PHONE_DIGITS_SQL } from '../texting/rules.js';

export const PART = 500;
export const ERASED = { erased: true };

const qi = (name) => `"${String(name).replace(/"/g, '""')}"`;
const parseJ = (v, d) => { try { return typeof v === 'string' ? JSON.parse(v) : (v ?? d); } catch { return d; } };
const n = (r) => Number(r?.rows?.[0]?.n ?? 0);

// The database's own shape, read once: which tables carry workspace_id and
// an id of their own, and which tables hang off which by a foreign key.
let shape = null;
export const shapeOf = async (q) => {
  if (shape) return shape;
  const cols = (await q.query(
    `select c.table_name as t, c.column_name as col, c.data_type as d from information_schema.columns c
       join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema = current_schema() and c.column_name in ('workspace_id', 'id')`,
  )).rows;
  const fks = (await q.query(
    `select cl.relname as t, a.attname as col, rf.relname as ref
       from pg_constraint con join pg_class cl on cl.oid = con.conrelid join pg_class rf on rf.oid = con.confrelid
       join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any(con.conkey)
      where con.contype = 'f' and array_length(con.conkey, 1) = 1
        and cl.relnamespace = (select oid from pg_namespace where nspname = current_schema())`,
  )).rows;
  const ws = new Set(); const id = new Set();
  for (const c of cols) {
    if (c.col === 'workspace_id') ws.add(c.t);
    if (c.col === 'id' && c.d === 'uuid') id.add(c.t);
  }
  const children = {};
  for (const f of fks) (children[f.ref] ||= []).push({ t: f.t, col: f.col });
  shape = { ws, id, children };
  return shape;
};
export const _forgetShape = () => { shape = null; };

// The rows of one table that are a person's: by id, and (a send, a result, a
// consent record, a call) a row that names nobody and carries an address or
// a number that is theirs alone.
const whereTheirs = (rule, sh, t) => {
  const parts = rule.by.map((c) => `${qi(c)} = any($2::uuid[])`);
  const nobody = rule.by.map((c) => `${qi(c)} is null`).join(' and ');
  if (rule.email) parts.push(`(${nobody} and lower(btrim(${qi(rule.email)})) = any($3::text[]))`);
  if (rule.phone) parts.push(`(${nobody} and ${qi(rule.phone)} not like '%@%' and length(regexp_replace(coalesce(${qi(rule.phone)}, ''), '\\D', '', 'g')) >= 7 and right(regexp_replace(${qi(rule.phone)}, '\\D', '', 'g'), 10) = any($4::text[]))`);
  return `${sh.ws.has(t) ? 'workspace_id = $1 and ' : '$1::uuid is not null and '}(${parts.join(' or ')})`;
};
const paramsFor = (rule, ws, who) => {
  const p = [ws, who.ids];
  if (rule.email || rule.phone) p.push(rule.email ? who.emails : []);
  if (rule.phone) p.push(who.phones);
  return p;
};
// $3 is named only when the rule reads an address; a phone alone still sits at $4.
const sqlFor = (rule, sh, t) => {
  let w = whereTheirs(rule, sh, t);
  if (rule.phone && !rule.email) w = `$3::text[] is not null and ${w}`;
  return w;
};

// Every record merged into one of these, all the way down: [{ root, id }].
const closure = async (q, ws, roots) => (await q.query(
  `with recursive c(root, id) as (
     select id, id from persons where workspace_id = $1 and id = any($2::uuid[]) and deleted_at is null
     union
     select c.root, p.id from persons p join c on p.attrs->>'merged_into' = c.id::text
      where p.workspace_id = $1 and p.deleted_at is not null and p.attrs ? 'merged_into')
   select root, id from c`,
  [ws, roots],
)).rows;

const TEXTS_THEIRS = `(c.person_id = any($2::uuid[]) or (c.person_id is null and c.phone = any($3::text[])
  and not exists (select 1 from persons o where o.workspace_id = $1 and o.deleted_at is null and o.id <> all($2::uuid[]) and ${e164Sql('o.phone')} = c.phone)))`;

// The campaign's own records about someone, as against what a file put
// there. Turned round on purpose: every kind of row the rules delete counts,
// unless a file can have made it. So a table added later counts without
// anyone remembering it.
//   contacts          the ones a file brought carry a source
//   volunteer roles,  one a file made says so in History (source: import)
//   signs
//   profile fields    a file fills them
//   list and phone    being on the list is what is being deleted from; it
//   bank places       says nothing of what the campaign did
// And a change someone made to the record by hand (not a file's, not the
// map's look-up of the address).
const FROM_A_FILE = (kind, alias) => `exists (select 1 from events e where e.workspace_id = $1 and e.entity_type = '${kind}' and e.entity_id = ${alias}.id
  and e.op = 'create' and e.payload->>'source' = 'import')`;
const NOT_OWN = new Set(['contacts', 'shift_assignments', 'site_actions', 'survey_responses', 'volunteer_roles', 'person_field_values', 'list_members', 'call_bank_numbers']);
const OWN_FIRST = [
  ['knocks and calls', 'select person_id as id from contacts where workspace_id = $1 and person_id = any($2::uuid[]) and source is null'],
  ['shifts', 'select person_id as id from shift_assignments where workspace_id = $1 and person_id = any($2::uuid[])'],
  ['website sign-ups', 'select person_id as id from site_actions where workspace_id = $1 and person_id = any($2::uuid[])'],
  ['survey answers', 'select person_id as id from survey_responses where workspace_id = $1 and person_id = any($2::uuid[])'],
  ['text threads', 'select person_id as id from texting_conversations where workspace_id = $1 and person_id = any($2::uuid[])'],
  ['a yes to email', `select p.id from persons p join subscriptions s on s.workspace_id = p.workspace_id and lower(s.email) = lower(btrim(p.email)) and s.status = 'subscribed'
                       where p.workspace_id = $1 and p.id = any($2::uuid[])`],
  ['volunteer roles', `select r.person_id as id from volunteer_roles r where r.workspace_id = $1 and r.person_id = any($2::uuid[]) and not ${FROM_A_FILE('volunteer_role', 'r')}`],
  ['signs', `select g.person_id as id from signs g where g.workspace_id = $1 and g.person_id = any($2::uuid[]) and not ${FROM_A_FILE('sign', 'g')}`],
];
const OWN_LAST = [
  ['changes made by hand', `select e.entity_id as id from events e
     where e.workspace_id = $1 and e.entity_type = 'person' and e.entity_id = any($2::uuid[]) and e.op = 'update' and e.erased_at is null
       and coalesce(e.payload->>'source', '') not in ('import', 'move')
       and (e.payload - 'lat' - 'lng' - 'geocoded' - 'followers' - 'social_reach' - 'source') <> '{}'::jsonb`],
];
export const ownRecords = (sh) => [
  ...OWN_FIRST,
  ...DELETE_TABLES.filter((r) => r.say && !NOT_OWN.has(r.t)).map((r) => [
    r.say[1],
    r.by.map((c) => `select ${qi(c)} as id from ${qi(r.t)} where ${sh.ws.has(r.t) ? 'workspace_id = $1 and ' : '$1::uuid is not null and '}${qi(c)} = any($2::uuid[])`).join(' union all '),
  ]),
  ...OWN_LAST,
];

// Every address and number these records ever held: History's own entries
// for them say (a create, an update), and a consent record keeps the one it
// was given for. → { emails, phones } as typed.
const everHeld = async (q, ws, ids) => {
  const emails = []; const phones = [];
  const { rows } = await q.query(
    `select payload->>'email' as email, payload->>'phone' as phone from events
      where workspace_id = $1 and entity_type = 'person' and entity_id = any($2::uuid[]) and erased_at is null and (payload ? 'email' or payload ? 'phone')`, [ws, ids],
  );
  for (const r of rows) { if (r.email) emails.push(r.email); if (r.phone) phones.push(r.phone); }
  const given = (await q.query('select address from consent_events where workspace_id = $1 and person_id = any($2::uuid[]) and address is not null', [ws, ids])).rows;
  for (const r of given) (String(r.address).includes('@') ? emails : phones).push(r.address);
  return { emails, phones };
};

const hasTag = (tags, tag) => tags.some((t) => String(t).toLowerCase() === tag);

// Who of these is the team's own: a member's sign-in address, or a
// candidate's. → Map(person id → 'a team member' | 'a candidate')
const teamOf = async (q, ws, ids) => {
  const { rows } = await q.query(
    `select p.id,
            exists (select 1 from candidates c left join users cu on cu.id = c.user_id
                     where c.workspace_id = $1 and c.removed_at is null
                       and lower(btrim(p.email)) in (lower(btrim(coalesce(c.email, ''))), lower(coalesce(cu.email, '')))) as candidate
       from persons p
      where p.workspace_id = $1 and p.id = any($2::uuid[]) and coalesce(btrim(p.email), '') <> ''
        and (exists (select 1 from memberships m join users u on u.id = m.user_id where m.workspace_id = $1 and lower(u.email) = lower(btrim(p.email)))
          or exists (select 1 from candidates c left join users cu on cu.id = c.user_id
                      where c.workspace_id = $1 and c.removed_at is null
                        and lower(btrim(p.email)) in (lower(btrim(coalesce(c.email, ''))), lower(coalesce(cu.email, '')))))`,
    [ws, ids],
  );
  return new Map(rows.map((r) => [r.id, r.candidate ? 'a candidate' : 'a team member']));
};

// opts.withRecords: many at once also takes people the campaign has its own
// records about (their own tick on the screen). One person always does.
export const stateOf = async (q, ctx, roots, { many = false, withRecords = false, alsoBlock = false } = {}) => {
  const ws = ctx.workspaceId;
  const sh = await shapeOf(q);
  const all = await closure(q, ws, [...new Set(roots)]);
  const rootOf = new Map(all.map((r) => [r.id, r.root]));
  const allIds = [...rootOf.keys()];
  const found = [...new Set(all.map((r) => r.root))];
  const foundSet = new Set(found);

  // Left out: money, then the team's own.
  const money = new Map();
  for (const t of MONEY_TABLES) {
    const { rows } = await q.query(
      `select person_id as id, count(*)::int as n from ${qi(t)} where ${sh.ws.has(t) ? 'workspace_id = $1 and ' : '$1::uuid is not null and '}person_id = any($2::uuid[]) group by 1`, [ws, allIds],
    );
    for (const r of rows) {
      const root = rootOf.get(r.id);
      const cur = money.get(root) || {};
      cur[t] = (cur[t] || 0) + r.n;
      money.set(root, cur);
    }
  }
  const team = new Map();
  for (const [id, what] of await teamOf(q, ws, allIds)) if (!money.has(rootOf.get(id))) team.set(rootOf.get(id), what);
  let rest = found.filter((id) => !money.has(id) && !team.has(id));

  // The campaign's own records (many at once: their own tick).
  const own = new Map();
  const ownKinds = {};
  if (many && rest.length) {
    const restSet = new Set(rest);
    const restAll = allIds.filter((id) => restSet.has(rootOf.get(id)));
    for (const [say, sql] of ownRecords(sh)) {
      const { rows } = await q.query(sql, [ws, restAll]);
      const seen = new Set(rows.map((r) => rootOf.get(r.id)));
      if (seen.size) ownKinds[say] = seen.size;
      for (const id of seen) own.set(id, true);
    }
  }
  const active = rest.filter((id) => own.has(id));
  if (many && !withRecords) rest = rest.filter((id) => !own.has(id));
  const included = rest.sort();
  const includedSet = new Set(included);
  const ids = allIds.filter((id) => includedSet.has(rootOf.get(id)));

  const people = ids.length ? (await q.query(
    `select id, name, email, phone, tags, ${e164Sql('phone')} as e164 from persons where workspace_id = $1 and id = any($2::uuid[])`, [ws, ids],
  )).rows.map((p) => ({ ...p, tags: parseJ(p.tags, []) })) : [];
  // Their addresses and numbers: the ones on the record now (for what is
  // kept so they are never contacted again), and every one it ever held
  // that nobody else still on file carries (for rows that name nobody).
  const now = {
    emails: [...new Set(people.map((p) => emailBlockKey(p.email)).filter(Boolean))],
    phones: [...new Set(people.map((p) => phoneBlockKey(p.phone)).filter((k) => k.length >= 7))],
    e164: [...new Set(people.map((p) => p.e164).filter(Boolean))],
  };
  const ever = ids.length ? await everHeld(q, ws, ids) : { emails: [], phones: [] };
  const everEmails = [...new Set([...now.emails, ...ever.emails.map(emailBlockKey).filter(Boolean)])];
  const everPhones = [...new Set([...now.phones, ...ever.phones.map(phoneBlockKey).filter((k) => k.length >= 7)])];
  const everE164 = [...new Set([...now.e164, ...ever.phones.map(e164).filter(Boolean)])];
  const sharedEmails = new Set(); const sharedPhones = new Set();
  if (everEmails.length || everPhones.length) {
    const others = (await q.query(
      `select lower(btrim(email)) as email, ${PHONE_DIGITS_SQL('phone')} as phone from persons
        where workspace_id = $1 and deleted_at is null and id <> all($2::uuid[])
          and (lower(email) = any($3::text[]) or lower(btrim(email)) = any($3::text[]) or ${PHONE_DIGITS_SQL('phone')} = any($4::text[]))`,
      [ws, ids, everEmails, everPhones],
    )).rows;
    for (const o of others) { if (o.email) sharedEmails.add(o.email); if (o.phone) sharedPhones.add(o.phone); }
  }
  const who = {
    ids,
    emails: everEmails.filter((x) => !sharedEmails.has(x)),
    phones: everPhones.filter((x) => !sharedPhones.has(x)),
    e164: everE164.filter((x) => !sharedPhones.has(phoneBlockKey(x))),
    now,
  };

  // What goes, by kind.
  const removed = {};
  if (ids.length) {
    for (const { t, ...rule } of DELETE_TABLES) {
      const c = n(await q.query(`select count(*)::int as n from ${qi(t)} where ${sqlFor(rule, sh, t)}`, paramsFor(rule, ws, who)));
      if (c) removed[t] = c;
    }
    const texts = n(await q.query(`select count(*)::int as n from texting_conversations c where c.workspace_id = $1 and ${TEXTS_THEIRS}`, [ws, ids, who.e164]));
    if (texts) removed.texting_conversations = texts;
    const signs = n(await q.query("select count(*)::int as n from signs where workspace_id = $1 and person_id = any($2::uuid[]) and status <> 'installed'", [ws, ids]));
    if (signs) removed.signs = signs;
    const subs = n(await q.query("select count(*)::int as n from subscriptions where workspace_id = $1 and lower(email) = any($2::text[]) and status = 'subscribed'", [ws, who.emails]));
    if (subs) removed.subscriptions = subs;
  }

  // What is kept so they are never contacted again, and why (counts).
  const kept = {};
  const blocks = [];
  if (ids.length) {
    const count = async (key, sql, params) => { const c = n(await q.query(sql, params)); if (c) kept[key] = c; };
    await count('signs', "select count(*)::int as n from signs where workspace_id = $1 and person_id = any($2::uuid[]) and status = 'installed'", [ws, ids]);
    await count('unsubscribed', "select count(*)::int as n from subscriptions where workspace_id = $1 and lower(email) = any($2::text[]) and status = 'unsubscribed'", [ws, now.emails]);
    await count('bounced', 'select count(*)::int as n from email_suppressions where workspace_id = $1 and lower(email) = any($2::text[]) and lifted_at is null', [ws, now.emails]);
    await count('stop', "select count(*)::int as n from texting_optouts where workspace_id = $1 and opted_out and right(regexp_replace(phone, '\\D', '', 'g'), 10) = any($2::text[])", [ws, now.phones]);
    await count('no_call', "select count(*)::int as n from callhub_dnc where workspace_id = $1 and category > 0 and right(regexp_replace(phone, '\\D', '', 'g'), 10) = any($2::text[])", [ws, now.phones]);

    // The four signals that live only on the person: each becomes a block.
    const left = new Set((await q.query("select person_id from media_contacts where workspace_id = $1 and person_id = any($2::uuid[]) and left_how = 'link'", [ws, ids])).rows.map((r) => r.person_id));
    const noSms = new Set((await q.query(
      `select distinct on (person_id) person_id, granted from consent_events
        where workspace_id = $1 and person_id = any($2::uuid[]) and channel = 'sms' order by person_id, created_at desc`, [ws, ids],
    )).rows.filter((r) => r.granted === false).map((r) => r.person_id));
    const stopWords = new Set(now.e164.length ? (await q.query(
      `select distinct m.phone from texting_messages m
        where m.workspace_id = $1 and m.phone = any($2::text[]) and m.direction = 'in' and m.keyword = 'asks_stop'
          and not exists (select 1 from texting_messages s where s.workspace_id = m.workspace_id and s.phone = m.phone
                           and s.direction = 'in' and s.keyword = 'start' and s.created_at > m.created_at)`, [ws, now.e164],
    )).rows.map((r) => r.phone) : []);
    for (const p of people) {
      const all3 = hasTag(p.tags, NO_CONTACT);
      const add = (channel, value, reason) => { if (value) blocks.push({ channel, value, reason }); };
      if (all3 || hasTag(p.tags, NO_EMAIL)) add('email', p.email, 'tag');
      if (all3 || hasTag(p.tags, NO_TEXT)) add('text', p.phone, 'tag');
      if (all3 || hasTag(p.tags, NO_CALL)) add('call', p.phone, 'tag');
      if (stopWords.has(p.e164)) add('text', p.phone, 'asked_to_stop');
      if (alsoBlock) { add('email', p.email, 'asked'); add('text', p.phone, 'asked'); add('call', p.phone, 'asked'); }
      // The two that hold for one sender only come last: a wider reason wins.
      if (left.has(p.id)) add('email', p.email, 'left_media');
      if (noSms.has(p.id)) add('text', p.phone, 'no_text_consent');
    }
    // A no to texts that named only the number (no record), theirs alone.
    const noSmsNumbers = who.e164.length ? (await q.query(
      `select distinct on (address) address, granted from consent_events
        where workspace_id = $1 and person_id is null and channel = 'sms' and address = any($2::text[]) order by address, created_at desc`, [ws, who.e164],
    )).rows.filter((r) => r.granted === false) : [];
    for (const r of noSmsNumbers) blocks.push({ channel: 'text', value: r.address, reason: 'no_text_consent' });
    // One per channel and address, and a reason that holds for every sender
    // wins over one that holds for one, whoever it came from.
    const seen = new Set();
    const uniq = [...blocks.filter((b) => !isNarrow(b.reason)), ...blocks.filter((b) => isNarrow(b.reason))]
      .filter((b) => { const k = `${b.channel}|${blockKey(b.channel, b.value)}`; if (!blockKey(b.channel, b.value) || seen.has(k)) return false; seen.add(k); return true; });
    blocks.length = 0; blocks.push(...uniq);
    // Said as what it holds: never contact, or (the two narrow ones) no
    // press release to the address, no ladder text to the number.
    for (const ch of ['email', 'text', 'call']) { const c = blocks.filter((b) => b.channel === ch && !isNarrow(b.reason)).length; if (c) kept[`block_${ch}`] = c; }
    const press = blocks.filter((b) => b.reason === 'left_media').length; if (press) kept.block_press = press;
    const ladder = blocks.filter((b) => b.reason === 'no_text_consent').length; if (ladder) kept.block_ladder = ladder;
  }

  // Other services these people were sent to: a checklist, never a claim.
  const elsewhere = [];
  if (ids.length) {
    const mc = (await q.query("select max(synced_at) as at from mailchimp_syncs where workspace_id = $1 and status <> 'failed'", [ws]).catch(() => ({ rows: [] }))).rows[0]?.at;
    if (mc) elsewhere.push({ service: 'Mailchimp', at: mc });
    const ch = (await q.query('select max(sent_at) as at, count(*)::int as n from callhub_contacts where workspace_id = $1 and person_id = any($2::uuid[])', [ws, ids])).rows[0];
    if (ch?.n) elsewhere.push({ service: 'CallHub', at: ch.at });
    const dr = (await q.query("select max(done_at) as at, count(*)::int as n from drive_exports where workspace_id = $1 and status = 'done'", [ws]).catch(() => ({ rows: [] }))).rows[0];
    if (dr?.n) elsewhere.push({ service: 'Google Sheets', at: dr.at });
  }

  return {
    included, ids, people, who, removed, kept, blocks, elsewhere,
    left_out: {
      money: [...money.keys()].sort(), team: [...team.keys()].sort(),
      records: many && !withRecords ? active.sort() : [],
      not_found: [...new Set(roots)].filter((id) => !foundSet.has(id)).length,
    },
    money, team, active: active.length, ownKinds,
  };
};

// The words for a count ("4 door and call results").
export const sayRemoved = (removed) => Object.entries(removed)
  .map(([t, c]) => ({ t, n: c, say: TABLES[t]?.say }))
  .filter((r) => r.say)
  .map((r) => ({ key: r.t, n: r.n, say: `${r.n.toLocaleString('en-CA')} ${r.n === 1 ? r.say[0] : r.say[1]}` }));

// ── History ──
const UUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const EMAILS = /[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const PHONES = /\+?\d[\d ().-]{5,18}\d/g;

// The kinds of History entry that are one person's row: the tables whose
// rows the rules delete, and the tables that hang off those ("signs" → sign).
const kindOf = (t) => (t.endsWith('s') ? t.slice(0, -1) : t);
const ownedKinds = (sh) => {
  const out = new Set();
  for (const [t, r] of Object.entries(TABLES)) {
    if (t === 'persons' || !['delete', 'special', 'child'].includes(r.rule)) continue;
    out.add(kindOf(t));
    for (const ch of sh.children[t] || []) if (TABLES[ch.t]?.rule !== 'blocks' && ch.t !== 'persons') out.add(kindOf(ch.t));
  }
  return out;
};
const NAMES_PERSON = ['person_id', 'person_a', 'person_b'];

// The entries about these people: their own, those of a row that went, any
// other that carries one of their ids, addresses or numbers, and every
// entry of a row of theirs that was removed before now (a sign asked for,
// noted, then cancelled: its later entries name no one, and hold the note).
const entriesAbout = async (tx, ws, idSet, emailSet, phoneSet, { people, kinds }) => {
  const seqs = new Set();
  const rowsOfTheirs = new Set();
  let cursor = 0;
  for (;;) {
    const { rows } = await tx.query(
      `select seq, entity_type, entity_id, payload::text as p from events
        where workspace_id = $1 and seq > $2 and erased_at is null order by seq limit 2000`, [ws, cursor],
    );
    if (!rows.length) break;
    for (const r of rows) {
      cursor = Number(r.seq);
      let hit = idSet.has(r.entity_id);
      const text = r.p || '';
      let named = false;
      for (const m of text.matchAll(UUIDS)) if (idSet.has(m[0].toLowerCase())) { hit = true; if (people.has(m[0].toLowerCase())) { named = true; break; } }
      if (!hit && emailSet.size && text.includes('@')) for (const m of text.matchAll(EMAILS)) if (emailSet.has(m[0].toLowerCase())) { hit = true; break; }
      if (!hit && phoneSet.size) {
        for (const m of text.matchAll(PHONES)) {
          const d = m[0].replace(/\D/g, '');
          if (d.length >= 7 && phoneSet.has(d.slice(-10))) { hit = true; break; }
        }
      }
      if (!hit) continue;
      seqs.add(cursor);
      if (named && r.entity_id && kinds.has(r.entity_type) && !idSet.has(r.entity_id)) {
        const p = parseJ(text, {});
        if (NAMES_PERSON.some((k) => people.has(String(p?.[k] ?? '').toLowerCase()))) rowsOfTheirs.add(r.entity_id);
      }
    }
  }
  // A row of theirs that is gone already: all its entries, unless one of
  // them names somebody else as its person (then it was never theirs alone).
  if (rowsOfTheirs.size) {
    const { rows } = await tx.query(
      `select seq, entity_id, payload->>'person_id' as pid from events
        where workspace_id = $1 and entity_type = any($2::text[]) and entity_id = any($3::uuid[]) and erased_at is null`,
      [ws, [...kinds], [...rowsOfTheirs]],
    );
    const notTheirs = new Set(rows.filter((r) => r.pid && !people.has(String(r.pid).toLowerCase())).map((r) => r.entity_id));
    for (const r of rows) if (!notTheirs.has(r.entity_id)) seqs.add(Number(r.seq));
  }
  return [...seqs].sort((a, b) => a - b);
};

export const erase = async (tx, ctx, state, { how, sourceRef = null }, emit) => {
  const ws = ctx.workspaceId;
  const sh = await shapeOf(tx);
  const { ids, who } = state;
  const eraseId = newId();
  const rowIds = new Set(ids);
  const removed = {};
  const note = (t, rows) => { if (rows.length) removed[t] = (removed[t] || 0) + rows.length; for (const r of rows) if (r.id) rowIds.add(r.id); };
  // A row that goes takes its children's entries in History with it.
  const childrenOf = async (t, parentIds) => {
    if (!parentIds.length) return;
    for (const ch of sh.children[t] || []) {
      if (!sh.id.has(ch.t) || TABLES[ch.t]?.rule === 'blocks') continue;
      for (const r of (await tx.query(`select id from ${qi(ch.t)} where ${qi(ch.col)} = any($1::uuid[])`, [parentIds])).rows) rowIds.add(r.id);
    }
  };

  // 1. So they are never contacted again: the blocks, before anything goes.
  // blocks: how many were written or widened; never: those of them that
  // hold for every sender ("kept as never contact" on the screen).
  let blocks = 0; let never = 0;
  if (state.blocks.length) {
    const salt = await blockSalt(tx, ws, { make: true });
    for (const b of state.blocks) if (await writeBlock(tx, ws, salt, { ...b, eraseId })) { blocks += 1; if (!isNarrow(b.reason)) never += 1; }
  }

  // 2. Their rows.
  const assignments = (await tx.query('select id from shift_assignments where workspace_id = $1 and person_id = any($2::uuid[])', [ws, ids])).rows.map((r) => r.id);
  if (assignments.length) {
    await tx.query('delete from shift_crew where workspace_id = $1 and assignment_id = any($2::uuid[])', [ws, assignments]);
    await tx.query('delete from shift_turf_walkers where workspace_id = $1 and assignment_id = any($2::uuid[])', [ws, assignments]);
  }
  const texts = (await tx.query(`select c.id from texting_conversations c where c.workspace_id = $1 and ${TEXTS_THEIRS}`, [ws, ids, who.e164])).rows.map((r) => r.id);
  await childrenOf('texting_conversations', texts);
  note('texting_conversations', (await tx.query('delete from texting_conversations where workspace_id = $1 and id = any($2::uuid[]) returning id', [ws, texts])).rows);

  for (const { t, ...rule } of DELETE_TABLES) {
    const where = sqlFor(rule, sh, t);
    const params = paramsFor(rule, ws, who);
    if (sh.id.has(t)) {
      const mine = (await tx.query(`select id from ${qi(t)} where ${where}`, params)).rows.map((r) => r.id);
      await childrenOf(t, mine);
    }
    note(t, (await tx.query(`delete from ${qi(t)} where ${where} returning ${sh.id.has(t) ? 'id' : '1 as one'}`, params)).rows);
    for (const col of rule.nulls || []) await tx.query(`update ${qi(t)} set ${qi(col)} = null where ${sh.ws.has(t) ? 'workspace_id = $1 and ' : '$1::uuid is not null and '}${qi(col)} = any($2::uuid[])`, [ws, ids]);
  }

  const seatsKept = [];
  // A seat they hold on someone else's event booking (ext/gatherings):
  // kept, emptied of them (their own bookings went above, seats and all) —
  // a seat that names them, or one typed in with an address or number that
  // was theirs and is nobody else's on file.
  for (const r of (await tx.query(
    `update tickets set person_id = null, attendee_name = null, attendee_email = null, attendee_phone = null, needs = null, updated_at = now()
      where workspace_id = $1 and (person_id = any($2::uuid[])
        or (person_id is null and (lower(btrim(attendee_email)) = any($3::text[])
          or (length(regexp_replace(coalesce(attendee_phone, ''), '\\D', '', 'g')) >= 7 and right(regexp_replace(attendee_phone, '\\D', '', 'g'), 10) = any($4::text[])))))
      returning id`, [ws, ids, who.emails, who.phones],
  )).rows) { rowIds.add(r.id); seatsKept.push(r.id); }
  // A kept seat's check-ins go (the seat's checked_in_at still says it was
  // used, never by whom); a walk-in noted at the door that became one of
  // their places, kept or gone, goes too.
  await tx.query('delete from ticket_checkins where workspace_id = $1 and ticket_id = any($2::uuid[])', [ws, seatsKept]);
  await tx.query(
    `delete from gathering_walkins w where w.workspace_id = $1 and w.ticket_id is not null
      and (w.ticket_id = any($2::uuid[]) or not exists (select 1 from tickets t where t.id = w.ticket_id))`, [ws, seatsKept],
  );

  note('signs', (await tx.query("delete from signs where workspace_id = $1 and person_id = any($2::uuid[]) and status <> 'installed' returning id", [ws, ids])).rows);
  // An installed sign stays where it stands, with no person and no note.
  const signsKept = (await tx.query("update signs set person_id = null, note = null, updated_at = now() where workspace_id = $1 and person_id = any($2::uuid[]) returning id", [ws, ids])).rows;
  for (const r of signsKept) rowIds.add(r.id);

  note('subscriptions', (await tx.query("delete from subscriptions where workspace_id = $1 and lower(email) = any($2::text[]) and status = 'subscribed' returning id", [ws, who.emails])).rows);
  for (const r of (await tx.query("update subscriptions set name = null where workspace_id = $1 and lower(email) = any($2::text[]) returning id", [ws, who.emails])).rows) rowIds.add(r.id);

  // A STOP that tagged them: the number stays opted out, the row names them no more.
  await tx.query(
    `update texting_optouts set tagged = (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements_text(tagged) x where x <> all($2::text[]))
      where workspace_id = $1 and tagged ?| $2::text[]`, [ws, ids],
  );

  // Queued work, a phone's write keys, an intake answer that names them.
  const like = ids.map((id) => `%${id}%`);
  await tx.query("update jobs set status = case when status = 'pending' then 'cancelled' else status end, payload = '{}' where workspace_id = $1 and payload::text like any($2::text[])", [ws, like]);
  await tx.query(`delete from intake_requests where ${sh.ws.has('intake_requests') ? 'workspace_id = $1 and ' : '$1::uuid is not null and '}answer::text like any($2::text[])`, [ws, like]);
  await tx.query('delete from client_writes where workspace_id = $1 and entity_id = any($2::uuid[])', [ws, [...rowIds]]);

  // 3. History: the entries stay, their details go. The link of each
  // (payload_hash, hash) is untouched, so the chain still verifies.
  const seqs = await entriesAbout(tx, ws, new Set([...rowIds].map((x) => String(x).toLowerCase())), new Set(who.emails), new Set(who.phones),
    { people: new Set(ids.map((x) => String(x).toLowerCase())), kinds: ownedKinds(sh) });
  for (let i = 0; i < seqs.length; i += 5000) {
    await tx.query(
      'update events set payload = $3::jsonb, erased_at = now(), erase_id = $2 where workspace_id = $1 and seq = any($4::bigint[]) and erased_at is null',
      [ws, eraseId, JSON.stringify(ERASED), seqs.slice(i, i + 5000)],
    );
  }

  // 4. The records themselves. A donor's is refused by the database (gifts).
  await tx.query('delete from persons where workspace_id = $1 and id = any($2::uuid[])', [ws, ids]);

  // 5. That it happened: ids, counts, who and when. No name, no address.
  await tx.query(
    `insert into erased_persons (workspace_id, person_id, erase_id) select $1, x, $3 from unnest($2::uuid[]) x
     on conflict (workspace_id, person_id) do nothing`, [ws, ids, eraseId],
  );
  const kept = { ...state.kept };
  await tx.query(
    `insert into person_erasures (id, workspace_id, by_user, how, source_ref, people, removed, kept, blocks)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [eraseId, ws, ctx.user.id, how, sourceRef, state.included.length, JSON.stringify(removed), JSON.stringify(kept), blocks],
  );
  const cur = parseJ((await tx.query('select settings from workspaces where id = $1', [ws])).rows[0].settings, {});
  cur.peopleDeletedAt = new Date().toISOString();
  await tx.query('update workspaces set settings = $2 where id = $1', [ws, JSON.stringify(cur)]);

  for (const id of ids) emit('person', id, 'void', { erased: true, erase_id: eraseId });
  emit('erasure', eraseId, 'create', { erase_id: eraseId, people: state.included.length, how, entries: seqs.length, removed, kept, blocks });
  return { erase_id: eraseId, people: state.included.length, removed, kept, blocks, never, entries: seqs.length, deleted_at: cur.peopleDeletedAt };
};

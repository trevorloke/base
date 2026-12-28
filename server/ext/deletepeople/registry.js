// What happens to every table that names a person, or holds an email, a
// phone, a name or an address, when a manager deletes a person.
//
//   delete   the rows that name the person go (by: the columns that hold a
//            person's id; email / phone: a row that names nobody goes too
//            when this column holds an address or number that is theirs
//            alone; nulls: columns naming them on other people's rows,
//            emptied). say: the words for the count.
//   child    rows that go with their parent's row (of)
//   special  a step of its own in erase.js (why says what it does)
//   blocks   money: one row here and the person cannot be deleted
//   keep     stays on purpose (why), and which columns that covers
//   none     not about a person on file (why), and which columns
//
// The guard (unregistered below, held by a test): a column the database has
// that names a person, or looks like an email, phone, name or address, and
// has no rule here, fails. A feature added later cannot be forgotten.
const del = (say, ...by) => ({ rule: 'delete', by, say });
const none = (why, ...cols) => ({ rule: 'none', why, cols });
const keep = (why, ...cols) => ({ rule: 'keep', why, cols });
const money = (say) => ({ rule: 'blocks', by: ['person_id'], say });

const TEAM = 'a sign-in or a team member, never a person on file';
const THING = 'the name of a thing the campaign made, not of a person on file';

export const TABLES = {
  persons: { rule: 'special', why: 'the record itself, and every record merged into it earlier' },

  person_field_values: del(['profile field', 'profile fields'], 'person_id'),
  list_members: del(['place on a list', 'places on lists'], 'person_id'),
  contacts: del(['door or call result', 'door and call results'], 'person_id'),
  door_requests: del(['request at the door', 'requests at the door'], 'person_id'),
  person_moves: del(['move', 'moves'], 'person_id'),
  survey_responses: del(['survey answer', 'survey answers'], 'person_id'),
  volunteer_roles: del(['volunteer role', 'volunteer roles'], 'person_id'),
  shift_assignments: del(['shift', 'shifts'], 'person_id'),
  shift_asks: del(['ask to fill a shift', 'asks to fill shifts'], 'person_id'),
  shift_notices: del(['shift notice', 'shift notices'], 'person_id'),
  relationships: { ...del(['relationship', 'relationships'], 'person_a', 'person_b'), nulls: ['from_person', 'brought_in'] },
  person_not_dupes: del(['duplicates ruling', 'duplicates rulings'], 'a', 'b'),
  call_bank_numbers: del(['place in a phone bank', 'places in phone banks'], 'person_id'),
  // A draft about one person (ext/drafts): its words can name them, so it goes with them.
  drafts: del(['draft', 'drafts'], 'person_id'),
  // An agent's run about one person (ext/agents): what it was asked and what it wrote can name them.
  agent_runs: del(['agent run', 'agent runs'], 'person_id'),
  calltime_results: del(['call time result', 'call time results'], 'person_id'),
  callhub_contacts: del(['CallHub contact', 'CallHub contacts'], 'person_id'),
  callhub_results: { ...del(['CallHub result', 'CallHub results'], 'person_id'), phone: 'phone' },
  texting_conversations: { rule: 'special', say: ['text thread', 'text threads'], why: 'theirs, or their number’s when nobody else on file has it; a stop in words becomes a block first' },
  texting_messages: { rule: 'child', of: 'texting_conversations' },
  texting_calls: { ...del(['call from the app', 'calls from the app'], 'person_id'), phone: 'to_phone' },
  blast_recipients: { ...del(['email or text sent', 'emails and texts sent'], 'person_id'), email: 'email', phone: 'phone' },
  gmail_sends: { ...del(['email from a team member', 'emails from team members'], 'person_id'), email: 'to_email' },
  ladder_runs: del(['ladder', 'ladders'], 'person_id'),
  ladder_followups: del(['follow-up', 'follow-ups'], 'person_id'),
  ladder_tag_changes: del(null, 'person_id'),
  consent_events: { ...del(['consent record', 'consent records'], 'person_id'), email: 'address', phone: 'address' },
  site_actions: { ...del(['website sign-up or signature', 'website sign-ups and signatures'], 'person_id'), nulls: ['referrer_id'] },
  media_contacts: del(['media list entry', 'media list entries'], 'person_id'),
  letters: del(['letter or op-ed', 'letters and op-eds'], 'person_id'),
  voted_marks: del(['voted mark', 'voted marks'], 'person_id'),
  gotv_practice: del(null, 'person_id'),
  gotv_checks: del(null, 'person_id'),
  donor_steps: del(null, 'person_id'),
  gift_thanks: del(null, 'person_id'),
  signs: { rule: 'special', say: ['sign', 'signs'], why: 'requested or removed: deleted. Installed: kept as a bare address with no person and no note, because a crew still has to collect it' },
  subscriptions: { rule: 'special', say: ['newsletter subscription', 'newsletter subscriptions'], why: 'subscribed: deleted. Unsubscribed: kept with the name blanked, so they are never emailed again' },
  // Events (ext/gatherings): their own bookings go, with every seat in them;
  // a seat they hold on someone else's booking stays, emptied of them.
  ticket_orders: del(['event booking', 'event bookings'], 'person_id'),
  gathering_hosts: del(['house party they host', 'house parties they host'], 'person_id'),
  ticket_waitlist: del(['place on an event waiting list', 'places on event waiting lists'], 'person_id'),
  tickets: { rule: 'special', say: ['event ticket', 'event tickets'], why: 'on their own booking: deleted with it. On someone else’s, named for them or typed in with their email or phone: kept as a bare seat, with no person, no name, no email, no phone and no needs' },

  // Money: any of these and the ordinary delete refuses.
  gifts: money(['gift', 'gifts']),
  receipts: money(['receipt', 'receipts']),
  stripe_checkouts: money(['online checkout', 'online checkouts']),
  stripe_payments: money(['online payment', 'online payments']),
  member_terms: money(['membership term', 'membership terms']),
  gift_pledges: money(['pledge', 'pledges']),

  // Kept on purpose.
  email_suppressions: keep('the address bounced or reported spam: never emailed again', 'email'),
  texting_optouts: keep('the number replied STOP: never texted again', 'phone'),
  callhub_dnc: keep('the number asked not to be called: never called again', 'phone'),
  gathering_walkins: keep('a name typed at the door with no signal, for the desk to add: it names no record. One the desk added to the list goes with its place', 'name'),
  gift_import_rows: keep('a row of a money import, kept with the books; it names no record until settled, and a settled one is a gift', 'donor'),

  // Not about a person on file.
  users: none(TEAM, 'email', 'name'),
  invites: none(TEAM, 'email'),
  candidates: none(TEAM, 'name', 'email'),
  google_grants: none(TEAM, 'email'),
  google_logins: none(TEAM, 'email'),
  // A passkey's name is the device's ("Rae’s laptop"), chosen by its owner.
  passkeys: none(TEAM, 'name'),
  texting_member_phones: none(TEAM, 'phone'),
  teams: none(THING, 'name'),
  workspaces: none(THING, 'name'),
  app_secrets: none(THING, 'name'),
  call_banks: none(THING, 'name'),
  callhub_pushes: none(THING, 'name'),
  canvass_passes: none(THING, 'name'),
  drive_exports: none('a sheet sent to another service: named by the team, listed on the confirmation as not reached', 'name', 'land_name'),
  drive_links: none(THING, 'name'),
  email_templates: none(THING, 'name'),
  fields_seeded: none(THING, 'name'),
  filing_dates: none(THING, 'name'),
  gift_imports: none(THING, 'file_name'),
  intake_keys: none(THING, 'name'),
  ladders: none(THING, 'name'),
  learn_assets: none(THING, 'name'),
  lists: none(THING, 'name'),
  mailchimp_state: none(THING, 'ask_name'),
  media: none(THING, 'name'),
  media_outlets: none('a news outlet, its desks and its rules', 'name', 'letters_email', 'oped_email', 'asks_address', 'asks_phone'),
  microsites: none(THING, 'name'),
  person_fields: none(THING, 'name'),
  places: none('a public place', 'name', 'address'),
  ticket_types: none(THING, 'name'),
  ticket_addons: none(THING, 'name'),
  gathering_tables: none(THING, 'name'),
  receipt_settings: none('the financial agent, by the campaign’s own settings', 'agent_name'),
  site_keys: none(THING, 'name'),
  surveys: none(THING, 'name'),
  turfs: none(THING, 'name'),
  blocks: none('a city block from the city’s open data, not a person on file', 'name'),
  vote_guide: none('the campaign’s own ride line', 'ride_phone'),
  vote_place_info: none('a public place', 'city'),
  // The sign-up desk (ext/start).
  start_signups: none('an applicant at base.win/start, kept by base.win’s own server; never a person on file in a campaign', 'name', 'email', 'phone', 'org_name', 'city'),
  // This feature's own.
  erased_persons: keep('the ids of deleted people and nothing else, so a phone’s queued write cannot bring one back', 'person_id'),
  import_people: del(null, 'person_id'),
  imports: none('the name of a file the team brought in, not of a person on file', 'file_name'),
};
// Columns on a table whose rows are deleted that the guard need not ask
// about again: they go with the row. Columns on other tables that look
// personal and are not: said here, one by one.
export const OTHER_COLUMNS = {
  'letters.email_me': 'a yes or no, not an address',
  'receipts.email_status': 'whether a receipt was sent',
  'receipts.email_note': 'whether a receipt was sent',
  'stripe_payments.donor_emailed_at': 'a time',
  'stripe_payments.donor_email_note': 'whether a note was sent',
  'texting_calls.caller_phone': 'the team member’s own number; the row goes with the person',
  'gmail_sends.from_email': 'the team member’s own address; the row goes with the person',
  'gatherings.address_after_booking': 'a yes or no, not an address',
};

// A column that names a person or looks like an email, phone, name or address.
const LOOKS = /(^|_)(person|persons|email|phone|address|name|donor|postal|city)(_|$)/;
const ROW_GOES = new Set(['delete', 'child', 'special', 'blocks']);

// The columns the database has that no rule covers. [] is the only pass.
export const unregistered = async (db) => {
  const cols = (await db.query(
    `select c.table_name as t, c.column_name as col,
            exists (select 1 from pg_constraint con
                      join pg_class cl on cl.oid = con.conrelid join pg_class rf on rf.oid = con.confrelid
                      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any(con.conkey)
                     where con.contype = 'f' and cl.relname = c.table_name and a.attname = c.column_name and rf.relname = 'persons'
                       and cl.relnamespace = (select oid from pg_namespace where nspname = current_schema())) as to_person
       from information_schema.columns c
       join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema = current_schema()
      order by 1, 2`,
  )).rows;
  const out = [];
  for (const { t, col, to_person: toPerson } of cols) {
    if (!toPerson && !LOOKS.test(col)) continue;
    const rule = TABLES[t];
    if (OTHER_COLUMNS[`${t}.${col}`]) continue;
    if (!rule) { out.push(`${t}.${col}`); continue; }
    if (ROW_GOES.has(rule.rule)) continue;
    if (toPerson || !rule.cols.includes(col)) out.push(`${t}.${col}`);
  }
  return out;
};

export const MONEY_TABLES = Object.entries(TABLES).filter(([, r]) => r.rule === 'blocks').map(([t]) => t);
export const DELETE_TABLES = Object.entries(TABLES).filter(([, r]) => r.rule === 'delete').map(([t, r]) => ({ t, ...r }));

// A row maker for the delete-a-person tests: one row in any table, read off
// the database's own shape (columns, foreign keys, checks), so a table added
// later is covered without anyone remembering it.
//
//   const seed = await rowMaker(db, { ws, user });
//   await seed.make('contacts', { person_id }, { mark: true })
//
// mark: every free text and json column carries the test's marker, so a
// row left behind is found by reading it. Parents a row needs (a shift for
// a booking) are made plain, with no marker: they are not the person's.
import { randomUUID } from 'node:crypto';

export const MARK = 'zqxmark';
export const MARK_PHONE = '+16045550999';
export const MARK_DIGITS = '5550999';

export const rowMaker = async (db, { ws, user }) => {
  const cols = (await db.query(
    `select c.table_name as t, c.column_name as col, c.data_type as d, c.is_nullable = 'YES' as nullable, c.column_default as def
       from information_schema.columns c
       join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema = current_schema() order by c.table_name, c.ordinal_position`,
  )).rows;
  const fks = (await db.query(
    `select cl.relname as t, a.attname as col, rf.relname as ref, ra.attname as refcol, array_length(con.conkey, 1) as width
       from pg_constraint con join pg_class cl on cl.oid = con.conrelid join pg_class rf on rf.oid = con.confrelid
       join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[1]
       join pg_attribute ra on ra.attrelid = con.confrelid and ra.attnum = con.confkey[1]
      where con.contype = 'f' and cl.relnamespace = (select oid from pg_namespace where nspname = current_schema())`,
  )).rows;
  const checks = (await db.query(
    `select cl.relname as t, pg_get_constraintdef(con.oid) as def from pg_constraint con join pg_class cl on cl.oid = con.conrelid
      where con.contype = 'c' and cl.relnamespace = (select oid from pg_namespace where nspname = current_schema())`,
  )).rows;
  const byTable = {};
  for (const c of cols) (byTable[c.t] ||= []).push(c);
  const fkOf = (t, col) => fks.find((f) => f.t === t && f.col === col && f.width === 1);
  // The first value a check allows a column: col = ANY (ARRAY['a', 'b']) or col = 'a'.
  const allowed = (t, col) => {
    for (const c of checks.filter((x) => x.t === t)) {
      const m = new RegExp(`[( ]"?${col}"?\\)?(?:::text)? = (?:ANY \\(+ARRAY\\[)?\\(?(?:'([^']*)'|(\\d+))`).exec(c.def);
      if (m) return m[1] ?? m[2];
      // A range (col between a and b, or col >= a): its least.
      const r = new RegExp(`[( ]"?${col}"? >= (\\d+)`).exec(c.def);
      if (r) return r[1];
    }
    return undefined;
  };
  let n = 0;
  const plain = new Map();

  const valueFor = (t, c, mark) => {
    const pick = allowed(t, c.col);
    if (pick !== undefined) return c.d === 'smallint' || c.d === 'integer' ? Number(pick) : pick;
    n += 1;
    switch (c.d) {
      case 'uuid': return randomUUID();
      case 'text':
        if (!mark) return `plain ${n}`;
        if (/phone/.test(c.col)) return MARK_PHONE;
        if (/email/.test(c.col)) return `${MARK}.${n}@example.org`;
        return `${MARK} ${c.col} ${n}`;
      case 'jsonb': case 'json':
        if (!mark) return String(c.def || '').startsWith("'[") ? '[]' : '{}';
        return String(c.def || '').startsWith("'[") ? JSON.stringify([`${MARK} ${n}`]) : JSON.stringify({ m: `${MARK} ${n}` });
      case 'integer': case 'smallint': case 'bigint': return 1 + (n % 1000);
      case 'double precision': case 'real': case 'numeric': return 1.5;
      case 'boolean': return false;
      case 'date': return '2026-01-02';
      case 'timestamp with time zone': return new Date().toISOString();
      case 'bytea': return Buffer.from('x');
      case 'ARRAY': return '{}';
      default: return null;
    }
  };

  // person: whose a parent row is, when the row needs a parent that names one (an answer needs a visit).
  const make = async (t, set = {}, { mark = false, person = null } = {}) => {
    const row = {};
    for (const c of byTable[t] || []) {
      if (c.col in set) { row[c.col] = set[c.col]; continue; }
      if (c.col === 'workspace_id') { row[c.col] = ws; continue; }
      const fk = fkOf(t, c.col);
      if (fk) {
        if (fk.ref === 'users') { row[c.col] = user; continue; }
        if (fk.ref === 'workspaces') { row[c.col] = ws; continue; }
        if (c.nullable) continue;
        if (fk.ref === 'persons') { if (!person) throw new Error(`${t}.${c.col}: say which person`); row[c.col] = person; continue; }
        const needsPerson = (byTable[fk.ref] || []).some((pc) => !pc.nullable && fkOf(fk.ref, pc.col)?.ref === 'persons');
        if (needsPerson) { row[c.col] = (await make(fk.ref, {}, { person }))[fk.refcol]; continue; }
        if (!plain.has(fk.ref)) plain.set(fk.ref, await make(fk.ref));
        row[c.col] = plain.get(fk.ref)[fk.refcol];
        continue;
      }
      // A marked row fills every free column; a plain one only what it must.
      const free = c.d === 'text' || c.d === 'jsonb';
      const fill = mark && free && allowed(t, c.col) === undefined;
      if (c.def != null && !fill) continue;
      if (c.nullable && !fill) continue;
      row[c.col] = valueFor(t, c, mark);
    }
    const keys = Object.keys(row);
    await db.query(
      `insert into "${t}" (${keys.map((k) => `"${k}"`).join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
      keys.map((k) => row[k]),
    );
    return row;
  };

  // The tables that hang off one by a single-column foreign key.
  const childrenOf = (t) => fks.filter((f) => f.ref === t && f.width === 1 && f.t !== t).map((f) => ({ t: f.t, col: f.col, refcol: f.refcol }));
  const tables = Object.keys(byTable);
  const hasWs = (t) => (byTable[t] || []).some((c) => c.col === 'workspace_id');
  return { make, childrenOf, tables, hasWs, fkOf };
};

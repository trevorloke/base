// A manager can delete a person.
//
// Gone for good from this campaign's live database, its History and its
// export, in one write. Not hidden, not undoable. README.md ("Deleting a
// person") says the same in words.
//
//   sql.js       the tables that stay behind (ids, counts, blocks, imports)
//   registry.js  every table that names a person or holds an email, phone,
//                name or address, each with its rule; and the guard
//   erase.js     the preview's counts and the delete itself
//   gone.js      a write that names a deleted person is answered 410
//
//   workspace.deletePeople { on }   the switch (settings.deletePeople;
//                                   missing means off). Managers only.
//   GET  /people/delete             the switch, and the deletes so far
//   GET  /people/delete/preview     ?person= | ?list= | ?import=
//   POST /people/delete/preview     { ids } (a selection, 500 at most)
//                                   counts only, and a token for that set
//   person.delete { person | list | import | ids, token, typed, password }
//                                   one part of at most 500 people; the
//                                   answer's `next` token carries on
//   GET  /people/delete/imports     the imports on record, each with its
//                                   file's name where the import said it
//
// Who: role manager only, checked here, not by the action's roles alone (a
// grant of the Admin area does not carry it). Never in a base.win support
// visit (ext/operator OPERATOR_DENIED). People with money records, and the
// team's own records, are left out; nothing here removes a money record.
import { Hono } from 'hono';
import { z } from 'zod';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { httpError } from '../../actions/util.js';
import { verifyPassword } from '../../lib/auth.js';
import { blockSalt } from '../../lib/blocks.js';
import { canonical } from '../../lib/events.js';
import { loadList, whereFor } from '../lists/audience.js';
import { stateOf, erase, sayRemoved, PART } from './erase.js';
import { MONEY_TABLES, TABLES } from './registry.js';

export { sql } from './sql.js';
export const exportTables = ['erased_persons', 'person_erasures', 'contact_blocks', 'imports', 'import_people'];
export const deskOnlyReads = [/^\/api\/people\/delete(\/|$)/];

const parseJ = (v, d) => { try { return typeof v === 'string' ? JSON.parse(v) : (v ?? d); } catch { return d; } };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANAGERS = 'Only a manager can delete people.';
const NOT_ON = 'not found';
// The most people one run may take (in parts of 500).
export const RUN_MAX = 20000;
const TOKEN_MINUTES = 15;

const isOn = async (q, ws) => parseJ((await q.query('select settings from workspaces where id = $1', [ws])).rows[0]?.settings, {}).deletePeople === true;
const mayDelete = (ctx) => ctx.role === 'manager' && !ctx.entry;

// ── Who a source names ──
// → { how, ref, roots, many } or throws
const sourceOf = async (q, ctx, src) => {
  const ws = ctx.workspaceId;
  const given = ['person', 'list', 'import', 'ids'].filter((k) => src[k] != null && src[k] !== '');
  if (given.length !== 1) throw httpError(400, 'one of person, list, import or ids');
  if (src.person) {
    if (!UUID.test(src.person)) throw httpError(404, 'person not found');
    return { how: 'one', ref: src.person, roots: [src.person], many: false };
  }
  if (src.ids) {
    const ids = [...new Set(src.ids)];
    if (!ids.length || ids.some((x) => !UUID.test(x))) throw httpError(400, 'ids: the people ticked');
    if (ids.length > PART) throw httpError(400, `${PART} people at most in one selection`);
    return { how: 'selection', ref: null, roots: ids, many: true };
  }
  if (src.list) {
    const list = await loadList(q, ws, src.list);
    if (!list) throw httpError(404, 'list not found');
    const w = await whereFor(q, { ...ctx, role: 'manager' }, { list });
    const rows = (await q.query(`select p.id from persons p where ${w.where} limit ${RUN_MAX + 1}`, w.params)).rows;
    if (rows.length > RUN_MAX) throw httpError(400, `This list has more than ${RUN_MAX.toLocaleString('en-CA')} people. Delete from smaller lists.`);
    return { how: 'list', ref: list.id, roots: rows.map((r) => r.id), many: true };
  }
  if (!UUID.test(src.import)) throw httpError(404, 'import not found');
  const imp = (await q.query('select id from imports where id = $1 and workspace_id = $2', [src.import, ws])).rows[0];
  if (!imp) throw httpError(404, 'import not found');
  // Only the people that import created, never ones it added details to.
  const rows = (await q.query(
    `select i.person_id as id from import_people i join persons p on p.id = i.person_id and p.workspace_id = i.workspace_id and p.deleted_at is null
      where i.workspace_id = $1 and i.import_id = $2 and i.what = 'created' limit ${RUN_MAX + 1}`, [ws, imp.id],
  )).rows;
  if (rows.length > RUN_MAX) throw httpError(400, `This import made more than ${RUN_MAX.toLocaleString('en-CA')} people. Delete from lists instead.`);
  return { how: 'import', ref: imp.id, roots: rows.map((r) => r.id), many: true };
};

// ── The token: this exact set, these choices, this manager, for a while ──
const setHash = (ids) => createHash('sha256').update(ids.join(',')).digest('hex');
const sign = (salt, body) => createHmac('sha256', salt).update(canonical(body)).digest('hex');
const tokenFor = (salt, ctx, stage, src, opts, state, included = state.included) => {
  const exp = Date.now() + TOKEN_MINUTES * 60000;
  return `${stage}.${exp}.${sign(salt, bodyOf(ctx, stage, exp, src, opts, state, included))}`;
};
const bodyOf = (ctx, stage, exp, src, opts, state, included) => ({
  ws: ctx.workspaceId, user: ctx.user.id, stage, exp, how: src.how, ref: src.ref,
  with_records: Boolean(opts.withRecords), also_block: Boolean(opts.alsoBlock),
  set: setHash(included), left: setHash([...state.left_out.money, '|', ...state.left_out.team]),
});
const CHANGED = 'Something changed since you looked. Look again before deleting.';
const checkToken = (salt, ctx, token, src, opts, state) => {
  const [stage, expS, mac] = String(token || '').split('.');
  const exp = Number(expS);
  if (!['preview', 'run'].includes(stage) || !mac || !Number.isFinite(exp)) throw httpError(409, CHANGED);
  if (exp < Date.now()) throw httpError(409, 'That took a while. Look again before deleting.');
  const want = Buffer.from(sign(salt, bodyOf(ctx, stage, exp, src, opts, state, state.included)));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw httpError(409, CHANGED);
  return stage;
};

const squeeze = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

// What a preview says. Counts, and one name only: the one person's own.
const previewOf = async (q, ctx, src, opts) => {
  const state = await stateOf(q, ctx, src.roots, { many: src.many, ...opts });
  const one = !src.many ? state.people.find((p) => p.id === src.ref) : null;
  const moneyRows = {};
  for (const m of state.money.values()) for (const [t, c] of Object.entries(m)) moneyRows[t] = (moneyRows[t] || 0) + c;
  return {
    state,
    body: {
      how: src.how,
      people: state.included.length,
      parts: Math.ceil(state.included.length / PART),
      ...(one ? { name: one.name } : {}),
      merged: state.ids.length - state.included.length,
      removed: sayRemoved(state.removed),
      kept: state.kept,
      elsewhere: state.elsewhere,
      left_out: {
        money: state.left_out.money.length,
        money_records: Object.entries(moneyRows).map(([t, c]) => `${c.toLocaleString('en-CA')} ${c === 1 ? TABLES[t].say[0] : TABLES[t].say[1]}`),
        team: state.left_out.team.length,
        team_what: [...new Set(state.team.values())],
        records: state.left_out.records.length,
        not_found: state.left_out.not_found,
      },
      with_records: Boolean(opts.withRecords), also_block: Boolean(opts.alsoBlock),
      active: state.active, active_kinds: state.ownKinds,
      needs_password: src.many,
    },
  };
};

export const api = new Hono();
api.use('/people/delete/*', async (c, next) => {
  const ctx = c.get('ctx');
  if (!mayDelete(ctx)) return c.json({ error: MANAGERS }, 403);
  await next();
});
api.get('/people/delete', async (c) => {
  const ctx = c.get('ctx');
  if (!mayDelete(ctx)) return c.json({ error: MANAGERS }, 403);
  const db = c.get('db');
  const on = await isOn(db, ctx.workspaceId);
  const last = (await db.query(
    `select e.id, e.at, e.how, e.people, e.blocks, u.name as by_name from person_erasures e left join users u on u.id = e.by_user
      where e.workspace_id = $1 order by e.at desc limit 20`, [ctx.workspaceId],
  )).rows;
  return c.json({ on, part: PART, last });
});

const preview = async (c, src0, query) => {
  const ctx = c.get('ctx');
  const db = c.get('db');
  if (!(await isOn(db, ctx.workspaceId))) return c.json({ error: NOT_ON }, 404);
  const opts = { withRecords: query.with_records === '1' || query.with_records === true, alsoBlock: query.also_block === '1' || query.also_block === true };
  try {
    const src = await sourceOf(db, ctx, src0);
    const { state, body } = await previewOf(db, ctx, src, opts);
    if (!src.many && !state.included.length) {
      if (state.left_out.money.length) return c.json({ ...body, error: 'This person has money records and cannot be deleted.', blocked: 'money' }, 409);
      if (state.left_out.team.length) return c.json({ ...body, error: `This is ${[...state.team.values()][0]}’s own record. Take them off the team first.`, blocked: 'team' }, 409);
      return c.json({ error: 'person not found' }, 404);
    }
    const salt = await blockSalt(db, ctx.workspaceId, { make: true });
    return c.json({ ...body, token: tokenFor(salt, ctx, 'preview', src, opts, state) });
  } catch (e) {
    if (e.status) return c.json({ error: e.message }, e.status);
    throw e;
  }
};
api.get('/people/delete/preview', (c) => preview(c, { person: c.req.query('person'), list: c.req.query('list'), import: c.req.query('import') }, c.req.query()));
api.post('/people/delete/preview', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  return preview(c, { ids: Array.isArray(body.ids) ? body.ids : null, person: body.person, list: body.list, import: body.import }, body);
});
api.get('/people/delete/imports', async (c) => {
  const ctx = c.get('ctx');
  const db = c.get('db');
  if (!(await isOn(db, ctx.workspaceId))) return c.json({ error: NOT_ON }, 404);
  const { rows } = await db.query(
    `select i.id, i.started_at, i.rows, i.created, i.filled, i.file_name, u.name as by_name,
            (select count(*)::int from import_people ip join persons p on p.id = ip.person_id and p.deleted_at is null
              where ip.import_id = i.id and ip.what = 'created') as still
       from imports i left join users u on u.id = i.by_user
      where i.workspace_id = $1 order by i.started_at desc limit 50`, [ctx.workspaceId],
  );
  return c.json({ imports: rows });
});

export const actions = {
  'workspace.deletePeople': {
    roles: ['manager'],
    input: z.object({ on: z.boolean() }),
    handler: async (tx, ctx, input, emit) => {
      if (!mayDelete(ctx)) throw httpError(403, MANAGERS);
      const cur = parseJ((await tx.query('select settings from workspaces where id = $1', [ctx.workspaceId])).rows[0].settings, {});
      cur.deletePeople = input.on;
      await tx.query('update workspaces set settings = $2 where id = $1', [ctx.workspaceId, JSON.stringify(cur)]);
      emit('workspace', ctx.workspaceId, 'update', { delete_people: input.on });
      return { on: input.on };
    },
  },

  'person.delete': {
    roles: ['manager'],
    input: z.object({
      person: z.uuid().nullish(), list: z.uuid().nullish(), import: z.uuid().nullish(),
      ids: z.array(z.uuid()).max(PART, `${PART} people at most in one selection`).nullish(),
      token: z.string().max(400),
      typed: z.string().max(400).nullish(),
      password: z.string().max(1000).nullish(),
      with_records: z.boolean().default(false),
      also_block: z.boolean().default(false),
    }),
    // The password check is slow on purpose: never under the campaign's lock.
    before: async (db, ctx, input) => {
      if (!input.password) return { passwordOk: false };
      const row = (await db.query('select password_hash from users where id = $1', [ctx.user.id])).rows[0];
      return { passwordOk: Boolean(row) && await verifyPassword(input.password, row.password_hash) };
    },
    handler: async (tx, ctx, input, emit, ready) => {
      if (!mayDelete(ctx)) throw httpError(403, MANAGERS);
      if (!(await isOn(tx, ctx.workspaceId))) throw httpError(404, NOT_ON);
      const opts = { withRecords: input.with_records, alsoBlock: input.also_block };
      const src = await sourceOf(tx, ctx, input);
      const state = await stateOf(tx, ctx, src.roots, { many: src.many, ...opts });
      if (!state.included.length) throw httpError(409, CHANGED);
      const salt = await blockSalt(tx, ctx.workspaceId, { make: true });
      const stage = checkToken(salt, ctx, input.token, src, opts, state);
      if (stage === 'preview') {
        // The words typed: the person's name as shown, or the count.
        if (!src.many) {
          const name = state.people.find((p) => p.id === src.ref)?.name;
          if (squeeze(input.typed) !== squeeze(name)) throw Object.assign(httpError(400, 'Type the name exactly as shown.'), { field: 'typed' });
        } else {
          if (String(input.typed ?? '').replace(/[\s,]/g, '') !== String(state.included.length)) throw Object.assign(httpError(400, 'Type the number of people to be deleted.'), { field: 'typed' });
          if (!ready?.passwordOk) throw Object.assign(httpError(403, 'That password is not right.'), { field: 'password' });
        }
      }
      const part = state.included.slice(0, PART);
      const rest = state.included.slice(PART);
      const partState = part.length === state.included.length ? state
        : await stateOf(tx, ctx, part, { many: src.many, withRecords: true, alsoBlock: opts.alsoBlock });
      if (partState.included.length !== part.length) throw httpError(409, CHANGED);
      const done = await erase(tx, ctx, partState, { how: src.how, sourceRef: src.how === 'one' ? null : src.ref }, emit);
      return {
        deleted: done.people, remaining: rest.length, removed: sayRemoved(done.removed), kept: done.kept, blocks: done.blocks, never: done.never,
        erase_id: done.erase_id, deleted_at: done.deleted_at,
        next: rest.length ? tokenFor(salt, ctx, 'run', src, opts, state, rest) : null,
      };
    },
  },
};

// Money tables, for the tests and the docs.
export { MONEY_TABLES };

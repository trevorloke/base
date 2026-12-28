// The app in another language, a campaign's own decision (lib/i18n.js).
//
// base.win ships drafted words for a language (shared/i18n/locales/<code>/
// *.json). Nobody sees them until a manager of the campaign has looked at
// them and approved that part of the language: the app, the messages, or
// the website's fixed words (shared/i18n/areas.js PARTS). Approving
// accepts exactly the words shipped that day, word by word; a word whose
// English changes later, or whose shipped translation changes, goes back
// to English until it is approved again. Then the manager switches the
// language on, and each member picks it for themself.
//
//   ui_lang_approvals   one row per approved (language, part)
//   ui_words            one row per accepted word: the hash of the English
//                       it was made from and of the shipped words accepted
//                       (text stays null: the campaign's own wording of a
//                       word is a later screen)
//   settings.i18n.app   the languages switched on for the app
//
//   GET /i18n/offered           anyone signed in → the languages they may pick
//   GET /i18n/words?lang=fr     anyone signed in → that language's campaign
//                               layer ({ words, english }) when it is offered
//   GET /i18n/languages         a manager → every app language with words
//                               shipped: its parts, what is approved, what
//                               has changed since
//   language.approve    { lang, part }   a manager
//   language.withdraw   { lang, part }   a manager (the app part: switched off too)
//   language.switch     { lang, on }     a manager; on needs the app part approved
//
// Only the app's own languages (APP_CODES): a website-only language has no
// words here and no reviewed opt-out list for texts.
import { Hono } from 'hono';
import { z } from 'zod';
import { httpError } from '../../actions/util.js';
import { loadEnglish, loadShipped, campaignLayer, offeredOf } from '../../lib/i18n.js';
import { hashOf, currentShipped } from '../../../shared/i18n/catalogue.js';
import { APP_CODES, LANG } from '../../../shared/i18n/languages.js';
import { PARTS, partOf } from '../../../shared/i18n/areas.js';

export const sql = `
create table if not exists ui_lang_approvals (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  lang text not null,
  part text not null,
  approved_by uuid,
  approved_at timestamptz not null default now(),
  primary key (workspace_id, lang, part)
);
create table if not exists ui_words (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  lang text not null,
  key text not null,
  text jsonb,
  source_hash text not null,
  shipped_hash text,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, lang, key)
);
`;

export const exportTables = ['ui_lang_approvals', 'ui_words'];
export const deskOnlyReads = ['/i18n/languages'];

const MANAGER = ['manager'];
export const REVIEW_CODES = APP_CODES.filter((c) => c !== 'en');
const langIn = z.enum(REVIEW_CODES);
const partIn = z.enum(PARTS);

let english = null;
const catalogue = async () => { english = english || await loadEnglish(); return english; };
// Tests: a catalogue of their own ({ words, areaOf }), or null to read the files again.
export const _setCatalogueForTest = (c) => { english = c; };
let shippedFor = (code, words) => loadShipped(code, words);
export const _setShippedForTest = (fn) => { shippedFor = fn || ((code, words) => loadShipped(code, words)); };

const partOfKey = (cat, key) => partOf(cat.areaOf[key] || key.split('.')[0]) || 'app';
// A language's shipped words that may show today, by part: { part: { key: text } }.
const shippedByPart = (cat, lang) => {
  const entries = shippedFor(lang, cat.words);
  const current = currentShipped(lang, entries, cat.words);
  const out = Object.fromEntries(PARTS.map((p) => [p, {}]));
  for (const [key, text] of Object.entries(current)) out[partOfKey(cat, key)][key] = text;
  return { entries, byPart: out };
};

const settingsOf = async (q, wsId) => {
  const row = (await q.query('select settings from workspaces where id = $1', [wsId])).rows[0];
  return typeof row?.settings === 'string' ? JSON.parse(row.settings) : (row?.settings || {});
};
const approvalsOf = async (q, wsId) => (await q.query(
  'select lang, part, approved_at from ui_lang_approvals where workspace_id = $1', [wsId],
)).rows;
const rowsOf = async (q, wsId, lang) => (await q.query(
  'select key, text, source_hash, shipped_hash from ui_words where workspace_id = $1 and lang = $2', [wsId, lang],
)).rows;

// The languages a member of this campaign may pick: English, and each one
// switched on whose app part is still approved.
export const offeredFor = async (q, wsId, settings) => {
  const approved = (await approvalsOf(q, wsId)).filter((a) => a.part === 'app').map((a) => a.lang);
  return offeredOf(settings ?? await settingsOf(q, wsId), approved);
};

const NOT_SHIPPED = 'base.win has no words in that language for this part yet.';

export const actions = {
  'language.approve': {
    roles: MANAGER,
    input: z.object({ lang: langIn, part: partIn }),
    handler: async (tx, ctx, input, emit) => {
      const cat = await catalogue();
      const words = shippedByPart(cat, input.lang).byPart[input.part];
      const keys = Object.keys(words);
      if (!keys.length) throw httpError(409, NOT_SHIPPED);
      for (const key of keys) {
        await tx.query(
          `insert into ui_words (workspace_id, lang, key, text, source_hash, shipped_hash, updated_by)
           values ($1, $2, $3, null, $4, $5, $6)
           on conflict (workspace_id, lang, key) do update
             set source_hash = excluded.source_hash, shipped_hash = excluded.shipped_hash, updated_by = excluded.updated_by, updated_at = now()
             where ui_words.text is null`,
          [ctx.workspaceId, input.lang, key, hashOf(cat.words[key]), hashOf(words[key]), ctx.user.id],
        );
      }
      await tx.query(
        `insert into ui_lang_approvals (workspace_id, lang, part, approved_by) values ($1, $2, $3, $4)
         on conflict (workspace_id, lang, part) do update set approved_by = excluded.approved_by, approved_at = now()`,
        [ctx.workspaceId, input.lang, input.part, ctx.user.id],
      );
      emit('ui_language', ctx.workspaceId, 'update', { lang: input.lang, part: input.part, approved: true, words: keys.length });
      return { ok: true, lang: input.lang, part: input.part, words: keys.length };
    },
  },
  'language.withdraw': {
    roles: MANAGER,
    input: z.object({ lang: langIn, part: partIn }),
    handler: async (tx, ctx, input, emit) => {
      await tx.query('delete from ui_lang_approvals where workspace_id = $1 and lang = $2 and part = $3', [ctx.workspaceId, input.lang, input.part]);
      // The app part gone: nobody may pick the language any more.
      if (input.part === 'app') await switchLang(tx, ctx.workspaceId, input.lang, false);
      emit('ui_language', ctx.workspaceId, 'update', { lang: input.lang, part: input.part, approved: false });
      return { ok: true };
    },
  },
  'language.switch': {
    roles: MANAGER,
    input: z.object({ lang: langIn, on: z.boolean() }),
    handler: async (tx, ctx, input, emit) => {
      if (input.on) {
        const has = (await tx.query(
          "select 1 from ui_lang_approvals where workspace_id = $1 and lang = $2 and part = 'app'", [ctx.workspaceId, input.lang],
        )).rows[0];
        if (!has) throw httpError(409, `Approve the app’s words in ${LANG[input.lang].name} first.`);
      }
      const on = await switchLang(tx, ctx.workspaceId, input.lang, input.on);
      emit('workspace', ctx.workspaceId, 'update', { i18n_app: on });
      return { ok: true, on };
    },
  },
};

async function switchLang(tx, wsId, lang, on) {
  const settings = await settingsOf(tx, wsId);
  const cur = Array.isArray(settings.i18n?.app) ? settings.i18n.app : [];
  const next = REVIEW_CODES.filter((c) => (c === lang ? on : cur.includes(c)));
  settings.i18n = { ...(settings.i18n || {}), app: next };
  await tx.query('update workspaces set settings = $2 where id = $1', [wsId, JSON.stringify(settings)]);
  return next;
}

export const api = new Hono();

api.get('/i18n/offered', async (c) => {
  const ctx = c.get('ctx');
  const offered = await offeredFor(c.get('db'), ctx.workspaceId, ctx.workspace?.settings);
  return c.json({ offered: offered.map((code) => ({ code, label: LANG[code].label, name: LANG[code].name, dir: LANG[code].dir })) });
});

api.get('/i18n/words', async (c) => {
  const ctx = c.get('ctx');
  const db = c.get('db');
  const lang = String(c.req.query('lang') || '');
  const offered = await offeredFor(db, ctx.workspaceId, ctx.workspace?.settings);
  if (lang === 'en' || !offered.includes(lang)) return c.json({ lang: 'en', words: {}, english: [] });
  const cat = await catalogue();
  const { entries } = shippedByPart(cat, lang);
  const approved = new Set((await approvalsOf(db, ctx.workspaceId)).filter((a) => a.lang === lang).map((a) => a.part));
  const rows = (await rowsOf(db, ctx.workspaceId, lang)).filter((r) => approved.has(partOfKey(cat, r.key)));
  const layer = campaignLayer(cat.words, entries, rows);
  // A shipped word of a part not approved, or never accepted, stays English.
  const accepted = new Set(rows.map((r) => r.key));
  const keep = new Set(layer.english);
  for (const key of Object.keys(entries)) if (!accepted.has(key)) keep.add(key);
  return c.json({ lang, words: layer.words, english: [...keep].sort() });
});

api.get('/i18n/languages', async (c) => {
  const ctx = c.get('ctx');
  if (ctx.role !== 'manager') return c.json({ error: 'Only a manager sets the campaign’s languages.' }, 403);
  const db = c.get('db');
  const cat = await catalogue();
  const settings = await settingsOf(db, ctx.workspaceId);
  const on = Array.isArray(settings.i18n?.app) ? settings.i18n.app : [];
  const approvals = await approvalsOf(db, ctx.workspaceId);
  const total = Object.fromEntries(PARTS.map((p) => [p, 0]));
  for (const key of Object.keys(cat.words)) total[partOfKey(cat, key)] += 1;
  const languages = [];
  for (const code of REVIEW_CODES) {
    const { byPart } = shippedByPart(cat, code);
    if (!PARTS.some((p) => Object.keys(byPart[p]).length)) continue;
    const rows = new Map((await rowsOf(db, ctx.workspaceId, code)).map((r) => [r.key, r]));
    const parts = {};
    for (const p of PARTS) {
      const keys = Object.keys(byPart[p]);
      const approval = approvals.find((a) => a.lang === code && a.part === p);
      // Shipped words this campaign has not accepted as they are today.
      const waiting = keys.filter((k) => {
        const r = rows.get(k);
        return !r || (r.text == null && (r.source_hash !== hashOf(cat.words[k]) || r.shipped_hash !== hashOf(byPart[p][k])));
      }).length;
      parts[p] = { words: keys.length, of: total[p], approved_at: approval ? new Date(approval.approved_at).toISOString() : null, waiting: approval ? waiting : keys.length };
    }
    languages.push({ code, label: LANG[code].label, name: LANG[code].name, dir: LANG[code].dir, on: on.includes(code) && Boolean(parts.app.approved_at), parts });
  }
  return c.json({ languages });
});

// A language's shipped words of one part, beside their English, for the
// manager who is about to approve them.
api.get('/i18n/languages/:code/:part', async (c) => {
  const ctx = c.get('ctx');
  if (ctx.role !== 'manager') return c.json({ error: 'Only a manager sets the campaign’s languages.' }, 403);
  const code = c.req.param('code');
  const part = c.req.param('part');
  if (!REVIEW_CODES.includes(code) || !PARTS.includes(part)) return c.json({ error: 'not found' }, 404);
  const cat = await catalogue();
  const words = shippedByPart(cat, code).byPart[part];
  return c.json({
    code, part, label: LANG[code].label, name: LANG[code].name, dir: LANG[code].dir,
    words: Object.keys(words).sort().map((key) => ({ key, english: cat.words[key], text: words[key] })),
  });
});

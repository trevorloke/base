// The server's words in a language (I18N.md §2.2, §2.6, §2.10): tFor()
// for emails, texts and public pages, localeOf() for a request, and the
// effective-word rule the campaign's review decides.
//
//   const t = await tFor(recipientLang, workspaceId)   // a send or a page
//   t('email.unsubscribe')
//
// English is the shipped catalogue (shared/i18n/en/*.js). Other languages'
// words (shared/i18n/locales/<code>/*.json) show only where the campaign's
// reviewer has checked them and the campaign has approved that part
// (app, messages, site) of the language; everything else is English, key
// by key. With no review tables, no database or nothing approved, the
// answer is English — the safe default.
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeT } from '../../shared/i18n/t.js';
import { hashOf, englishCatalogue, currentShipped, readLocaleDir } from '../../shared/i18n/catalogue.js';
import { isLang, toCode } from '../../shared/i18n/languages.js';
import { partOf } from '../../shared/i18n/areas.js';

const I18N_DIR = fileURLToPath(new URL('../../shared/i18n/', import.meta.url));

// ── Loading the catalogue ──
export const loadEnglish = async (dir = join(I18N_DIR, 'en')) => {
  const areas = {};
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.js')).sort()) {
    areas[f.slice(0, -3)] = (await import(pathToFileURL(join(dir, f)).href)).default;
  }
  return englishCatalogue(areas);
};
// A language's entries, current or not ({ key: { text, source_hash, … } }).
// Unknown codes and missing folders are empty.
export const loadShipped = (code, _english, dir = join(I18N_DIR, 'locales')) => {
  if (!isLang(code) || code === 'en') return {};
  const d = join(dir, code);
  return existsSync(d) ? readLocaleDir(d) : {};
};

let cache = null;
const catalogue = async () => {
  if (!cache) {
    const english = await loadEnglish();
    cache = { english: english.words, areaOf: english.areaOf, shipped: {} };
  }
  return cache;
};
const shippedOf = (cat, code) => {
  if (!cat.shipped[code]) cat.shipped[code] = loadShipped(code, cat.english);
  return cat.shipped[code];
};
// Tests: { english: { key: value }, areaOf?, shipped: { code: entries } }, or null to reload.
export const _setI18nForTest = (c) => { cache = c ? { areaOf: {}, ...c, shipped: { ...(c.shipped || {}) } } : null; };

// ── The effective word (§2.10) ──
// english: today's English value; shipped: the shipped entry ({ text,
// source_hash }) or null; row: the campaign's ui_words row ({ text,
// source_hash, shipped_hash }) or null.
//   1. the campaign's own words, made from today's English
//   2. the shipped translation the campaign accepted, while neither it nor
//      the English it was made from has changed
//   3. otherwise English (unchecked, added later, or changed since)
export const effectiveWord = (english, shipped, row) => {
  const now = hashOf(english);
  if (row && row.text != null) return row.source_hash === now ? { from: 'campaign', value: row.text } : { from: 'english' };
  if (row && shipped && shipped.source_hash === now && row.shipped_hash === hashOf(shipped.text)) return { from: 'shipped', value: shipped.text };
  return { from: 'english' };
};

// The campaign layer t() takes, and GET /api/i18n/words returns:
// { words: own words in effect, english: keys with a shipped translation that show English }.
export const campaignLayer = (english, shippedEntries, rows) => {
  const byKey = new Map((rows || []).map((r) => [r.key, r]));
  const words = {}; const keepEnglish = [];
  for (const key of new Set([...Object.keys(shippedEntries || {}), ...byKey.keys()])) {
    if (!Object.hasOwn(english, key)) continue;
    const w = effectiveWord(english[key], shippedEntries?.[key] || null, byKey.get(key) || null);
    if (w.from === 'campaign') words[key] = w.value;
    else if (w.from === 'english' && shippedEntries?.[key]) keepEnglish.push(key);
  }
  return { words, english: keepEnglish };
};

// The campaign's rows for a language, from the review tables (server/ext/
// langreview) once they exist: { rows: [ui_words], parts: [approved parts] }.
const tableRows = async (db, workspaceId, lang) => {
  if (!db || !workspaceId) return { rows: [], parts: [] };
  const has = (await db.query("select to_regclass('ui_words') is not null as w, to_regclass('ui_lang_approvals') is not null as a")).rows[0];
  if (!has?.w || !has?.a) return { rows: [], parts: [] };
  const parts = (await db.query('select part from ui_lang_approvals where workspace_id = $1 and lang = $2', [workspaceId, lang])).rows.map((r) => r.part);
  if (!parts.length) return { rows: [], parts };
  const rows = (await db.query('select key, text, source_hash, shipped_hash from ui_words where workspace_id = $1 and lang = $2', [workspaceId, lang])).rows;
  return { rows, parts };
};

// t for a language and a campaign. opts.source(workspaceId, lang) → { rows,
// parts } replaces the database read (tests, a send batch that read once);
// opts.db is the database to read the review tables from.
export const tFor = async (lang, workspaceId, { db = null, source = null, number, isolate } = {}) => {
  const cat = await catalogue();
  const code = isLang(lang) ? lang : 'en';
  if (code === 'en') return makeT('en', { english: cat.english, number });
  const entries = shippedOf(cat, code);
  const { rows = [], parts = [] } = (await (source ? source(workspaceId, code) : tableRows(db, workspaceId, code))) || {};
  const area = (key) => cat.areaOf[key] || key.split('.')[0];
  const approved = new Set(parts);
  const inPart = (key) => approved.has(partOf(area(key)) || 'app');
  const live = rows.filter((r) => inPart(r.key));
  const layer = campaignLayer(cat.english, entries, live);
  // Keys whose part is not approved never show the shipped words either.
  layer.english.push(...Object.keys(entries).filter((k) => !inPart(k)));
  return makeT(code, { english: cat.english, shipped: currentShipped(code, entries, cat.english), campaign: layer, number, isolate });
};

// ── A request's language ──
// What a campaign offers in the app: English, and each language it has
// switched on (settings.i18n.app) that is still approved for the app part.
export const offeredOf = (settings, approvedApp) => {
  const on = Array.isArray(settings?.i18n?.app) ? settings.i18n.app : [];
  const ok = new Set(approvedApp || []);
  return ['en', ...on.filter((c) => isLang(c) && c !== 'en' && ok.has(c))];
};
// The X-Base-Lang header, when it names a language the campaign offers;
// else English. Old builds send none and get English. Never used for a
// message to someone else (a voter, an invitee): those use their own language.
export const localeOf = (c, offered = []) => {
  let raw;
  try { raw = c?.req?.header?.('x-base-lang'); } catch { raw = undefined; }
  const code = toCode(raw);
  return code && code !== 'en' && offered.includes(code) ? code : 'en';
};

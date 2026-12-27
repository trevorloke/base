// The app's language, held in one place (the hook and the chunks are in
// i18n.js; this file has no React and loads nothing, so a words module and
// a test can import it).
//
//   liveT(english, opts)   a t() that follows the app's language. A words
//                          module makes one from its area's English; every
//                          call reads the language of that moment.
//   liveFormat()           numbers, dates and money, the same way
//   showLanguage(next)     switch: { lang, shipped, campaign }, or nothing
//                          for English
import { makeT } from '@base-win/shared/i18n/t.js';
import { makeFormat } from '@base-win/shared/i18n/format.js';
import { applyDocLang } from '@base-win/shared/i18n/dir.js';

const ENGLISH = Object.freeze({ lang: 'en', shipped: null, campaign: null });
let state = ENGLISH;
const listeners = new Set();
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const appLang = () => state.lang;

const follow = (make) => {
  let made = null; let madeFor = null;
  return () => { if (madeFor !== state) { made = make(state); madeFor = state; } return made; };
};
export const liveT = (english, opts = {}) => {
  const cur = follow((s) => makeT(s.lang, { english, shipped: s.shipped, campaign: s.campaign, ...opts }));
  const t = (key, slots) => cur()(key, slots);
  t.short = (key, slots) => cur().short(key, slots);
  t.from = (key) => cur().from(key);
  t.has = (key) => cur().has(key);
  Object.defineProperties(t, { lang: { get: () => cur().lang }, dir: { get: () => cur().dir } });
  return t;
};
export const liveFormat = () => {
  const cur = follow((s) => makeFormat(s.lang));
  return new Proxy({}, { get: (_, k) => cur()[k] });
};

export const showLanguage = (next = null) => {
  state = next && next.lang !== 'en' ? Object.freeze({ ...next }) : ENGLISH;
  if (typeof document !== 'undefined') applyDocLang(document, state.lang);
  for (const fn of listeners) fn();
};

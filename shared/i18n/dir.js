// Direction plumbing (I18N.md §2.7): dir="rtl" comes from the registry on
// every surface — the app, websites, public pages, the front page and
// email HTML. English and every other left-to-right language get no dir
// attribute at all, so their markup is byte for byte what it was.
import { isLang, langOf } from './languages.js';

const PSEUDO_DIR = { 'en-XA': 'ltr', 'ar-XB': 'rtl' };
export const dirOf = (code) => PSEUDO_DIR[code] || langOf(code)?.dir || 'ltr';
export const isRtl = (code) => dirOf(code) === 'rtl';

// Slots that hold kept names and numbers. In a right-to-left language they
// render isolated (<bdi> in the app), so "(250) 555-0101" or a Latin name
// never reorders the sentence around it. Left to right, they render bare.
export const ISOLATED_SLOTS = Object.freeze(['name', 'phone', 'address', 'email', 'amount']);
export const isolates = (code, slot) => isRtl(code) && ISOLATED_SLOTS.includes(slot);

const known = (code) => isLang(code) || Object.hasOwn(PSEUDO_DIR, code);
// The attributes for a page's root element: 'lang="pa"', 'lang="ar"
// dir="rtl"'. English is lang="en", or the surface's own English value
// ({ en: 'en-CA' } for one that has always said en-CA). An unknown code is English.
export const langAttrs = (code, { en = 'en' } = {}) => {
  const c = known(code) && code !== 'en' ? code : null;
  if (!c) return `lang="${en}"`;
  return isRtl(c) ? `lang="${c}" dir="rtl"` : `lang="${c}"`;
};
export const htmlOpen = (code, opts) => `<html ${langAttrs(code, opts)}>`;

// In the browser: set <html lang> and dir="rtl" only for right to left
// (the attribute is removed otherwise, never written as "ltr").
export const applyDocLang = (doc, code) => {
  const el = doc?.documentElement;
  if (!el) return;
  const c = known(code) ? code : 'en';
  el.setAttribute('lang', c);
  if (isRtl(c)) el.setAttribute('dir', 'rtl');
  else el.removeAttribute('dir');
};

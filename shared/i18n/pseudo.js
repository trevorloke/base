// The two pseudo-locales (I18N.md §5.2), made from English, never
// translated:
//   en-XA  accented, bracketed and about 40% longer: ⟦Ŝíĝñ íñ·····⟧. Text on
//          screen with no brackets is a string the guard missed; a clipped
//          one breaks the "reads whole on its button at 390px" rule.
//   ar-XB  English turned around and drawn right to left (dir="rtl").
// {slot}s and {{fill-ins}} are kept as they are. Allowed only on a server
// that is not production, and never for the demo user.
export const PSEUDO_LOCALES = Object.freeze(['en-XA', 'ar-XB']);

const ACCENT = {
  a: 'á', b: 'ƀ', c: 'ç', d: 'ð', e: 'é', f: 'ƒ', g: 'ĝ', h: 'ĥ', i: 'í', j: 'ĵ', k: 'ķ', l: 'ļ', m: 'ɱ',
  n: 'ñ', o: 'ó', p: 'þ', q: 'ǫ', r: 'ŕ', s: 'š', t: 'ţ', u: 'ú', v: 'ṽ', w: 'ŵ', x: 'ẋ', y: 'ý', z: 'ž',
  A: 'Á', B: 'Ɓ', C: 'Ç', D: 'Ð', E: 'É', F: 'Ƒ', G: 'Ĝ', H: 'Ĥ', I: 'Í', J: 'Ĵ', K: 'Ķ', L: 'Ļ', M: 'Ṁ',
  N: 'Ñ', O: 'Ó', P: 'Þ', Q: 'Ǫ', R: 'Ŕ', S: 'Ŝ', T: 'Ţ', U: 'Ú', V: 'Ṽ', W: 'Ŵ', X: 'Ẋ', Y: 'Ý', Z: 'Ž',
};
const KEEP = /(\{\{[^}]*\}\}|\{[a-z]+\})/g;
const pieces = (s) => String(s).split(KEEP).map((p, i) => ({ keep: i % 2 === 1, p }));

const longer = (s) => {
  if (!s) return '';
  const body = pieces(s).map(({ keep, p }) => (keep ? p : p.replace(/[A-Za-z]/g, (c) => ACCENT[c]))).join('');
  const pad = Math.max(1, Math.ceil(s.length * 0.4) - 2);
  return `⟦${body}${'·'.repeat(pad)}⟧`;
};
const reversed = (s) => {
  if (!s) return '';
  const body = pieces(s).map(({ keep, p }) => (keep ? p : [...p].reverse().join(''))).reverse().join('');
  return `‮${body}‬`;
};

export const pseudo = (code, s) => (code === 'ar-XB' ? reversed(s) : longer(s));
const each = (code, v) => (typeof v === 'string' ? pseudo(code, v)
  : Object.fromEntries(Object.entries(v).map(([k, s]) => [k, pseudo(code, s)])));
export const pseudoCatalogue = (code, english) => Object.fromEntries(Object.entries(english || {}).map(([k, v]) => [k, each(code, v)]));

// env: server/lib/org.js envName(); demo: the signed-in user is the demo's.
export const pseudoAllowed = ({ env, demo } = {}) => (env === 'local' || env === 'staging') && !demo;

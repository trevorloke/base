// The words still written into the code, per file (I18N.md §5.1): JSX
// text, prose attributes (aria-label, placeholder, title, alt, label …)
// and prose-like string and template literals that are not a t() call.
// Each one is a string a person reads that no language but English can
// show yet. Also counted: 'en-CA' / 'en-GB' written into a file outside
// the formatters (§2.3), which the formatter sweep replaces.
//
//   node scripts/i18n-count.mjs            the totals and the 15 biggest files
//   node scripts/i18n-count.mjs --write    write shared/i18n/guard-baseline.json
//
// server/test/i18n-guard.test.js holds each file to its baseline: a count
// may fall (delete or lower the file's entry when it does), never rise, and
// a file not in the baseline has none. The counting is a heuristic (±15%);
// what matters is that it is the same on both sides of a change.
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const BASELINE = join(ROOT, 'shared/i18n/guard-baseline.json');

// What is counted: the app, and the server's emails, texts and public pages.
export const ROOTS = ['web/src', 'shared/email', 'server/lib/mail', 'server/lib/publicpage.js', 'server/lib/notify.js',
  'server/routes/public.js', 'server/ext/texting/rules.js', 'server/ext/*/public.js'];
// Where 'en-CA' / 'en-GB' are counted, and where they are allowed (§2.3).
export const LOCALE_ROOTS = ['web/src', 'shared', 'server'];
export const LOCALE_ALLOWED = ['shared/i18n/languages.js', 'shared/i18n/format.js', 'shared/i18n/money.js', 'shared/i18n/guard-baseline.json'];

const SKIP_ATTR = new Set(['className', 'key', 'to', 'href', 'src', 'id', 'htmlFor', 'type', 'name', 'role', 'data-testid', 'autoComplete',
  'inputMode', 'method', 'rel', 'target', 'lang', 'dir', 'viewBox', 'd', 'fill', 'stroke', 'path', 'icon', 'area', 'variant', 'size',
  'kind', 'mode', 'tone', 'pattern', 'accept', 'enterKeyHint', 'autoCapitalize']);
const CALL_METHODS = new Set(['query', 'get', 'post', 'put', 'patch', 'delete', 'route', 'on', 'addEventListener', 'querySelector',
  'getItem', 'setItem', 'apiGet', 'apiPost']);
const CALL_NAMES = new Set(['apiGet', 'apiPost', 'apiPut', 'apiPatch', 'apiDelete', 'require', 'sql', 't']);
const SQLISH = /^(\/|https?:|select |insert |update |delete |with |create |alter |\s*(and|or) [a-z_.]+ (=|is|in)|[a-z_]+\.[a-z_]+)/i;
const prose = (s) => /[A-Za-z]/.test(s) && (/[a-z]{2,}\s+[a-z]/i.test(s) || /^[A-Z][a-z]+[.!?…]?$/.test(s.trim()))
  && !/^[a-z0-9_\-./:@#?=&%]+$/i.test(s.trim()) && !SQLISH.test(s.trim())
  && !/\b(where|from|join|coalesce|returning|group by|order by)\b.*\b(where|from|join|coalesce|\$\d)/i.test(s) && !/\$\d/.test(s);

const SKIP_KEYS = new Set(['type', 'loc', 'start', 'end', 'range', 'extra', 'leadingComments', 'trailingComments', 'innerComments', 'comments']);
const walk = (node, visit, parent = null, key = null) => {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent, key);
  for (const k of Object.keys(node)) {
    if (SKIP_KEYS.has(k)) continue;
    const v = node[k];
    if (Array.isArray(v)) { for (const c of v) walk(c, visit, node, k); } else if (v && typeof v === 'object') walk(v, visit, node, k);
  }
};
const calleeIs = (par, set, member) => par?.type === 'CallExpression' && (member
  ? par.callee.type === 'MemberExpression' && set.has(par.callee.property?.name)
  : par.callee.type === 'Identifier' && set.has(par.callee.name));

// The untranslated strings in one source text.
export const countSource = (src) => {
  let ast;
  try {
    ast = parse(src, { sourceType: 'module', plugins: ['jsx', 'importAttributes'], errorRecovery: true });
  } catch { return 0; }
  let n = 0;
  walk(ast.program, (node, par, key) => {
    if (node.type === 'JSXText') { if (/[A-Za-z]{2}/.test(node.value.trim())) n++; return; }
    if (node.type === 'StringLiteral') {
      if (!par) return;
      if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(par.type)) return;
      if (par.type === 'CallExpression' && par.callee.type === 'Import') return;
      if (par.type === 'ObjectProperty' && key === 'key') return;
      if (par.type === 'JSXAttribute') { if (!SKIP_ATTR.has(par.name?.name) && prose(node.value)) n++; return; }
      if (calleeIs(par, CALL_METHODS, true) || calleeIs(par, CALL_NAMES, false)) return;
      if (prose(node.value)) n++;
      return;
    }
    if (node.type === 'TemplateLiteral') {
      if (par?.type === 'TaggedTemplateExpression') return;
      if (calleeIs(par, new Set(['query']), true)) return;
      if (prose(node.quasis.map((q) => q.value.cooked || '').join('{x}'))) n++;
    }
  });
  return n;
};

const LOCALE_RE = /(['"`])en-(CA|GB)\1/g;
export const countLocales = (src) => (src.match(LOCALE_RE) || []).length;

const isSource = (f) => /\.(jsx?|mjs)$/.test(f) && !/\.test\./.test(f);
const listUnder = (rel) => {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) return [];
  if (statSync(abs).isFile()) return [rel];
  const out = [];
  const go = (d) => {
    for (const f of readdirSync(d).sort()) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) { if (!/node_modules|test|dist|vendor/.test(f)) go(p); } else if (isSource(f)) out.push(relative(ROOT, p));
    }
  };
  go(abs);
  return out;
};
const expand = (roots) => [...new Set(roots.flatMap((r) => {
  if (!r.includes('*')) return listUnder(r);
  const [head, tail] = r.split('*');
  const dir = join(ROOT, head);
  return existsSync(dir) ? readdirSync(dir).sort().map((d) => `${head}${d}${tail}`).filter((p) => existsSync(join(ROOT, p))) : [];
}))].sort();

// → { strings: { file: n }, locales: { file: n } }, files with none left out.
export const countAll = () => {
  const strings = {}; const locales = {};
  for (const f of expand(ROOTS)) { const n = countSource(readFileSync(join(ROOT, f), 'utf8')); if (n) strings[f] = n; }
  for (const f of expand(LOCALE_ROOTS)) {
    if (LOCALE_ALLOWED.includes(f)) continue;
    const n = countLocales(readFileSync(join(ROOT, f), 'utf8'));
    if (n) locales[f] = n;
  }
  return { strings, locales };
};
export const readBaseline = () => JSON.parse(readFileSync(BASELINE, 'utf8'));

// Each file over its baseline (or not in it): [{ kind, file, now, was }].
export const overBaseline = (now, base) => ['strings', 'locales'].flatMap((kind) => Object.entries(now[kind])
  .filter(([f, n]) => n > (base[kind]?.[f] ?? 0)).map(([file, n]) => ({ kind, file, now: n, was: base[kind]?.[file] ?? 0 })));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const now = countAll();
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  if (process.argv.includes('--write')) {
    writeFileSync(BASELINE, `${JSON.stringify({
      about: 'Untranslated strings per file (scripts/i18n-count.mjs). A count may fall, never rise; a lane that finishes a file deletes its entry.',
      strings: now.strings,
      locales: now.locales,
    }, null, 2)}\n`);
    console.log(`wrote ${relative(ROOT, BASELINE)}`);
  }
  console.log(`strings: ${sum(now.strings)} in ${Object.keys(now.strings).length} files; 'en-CA'/'en-GB': ${sum(now.locales)} in ${Object.keys(now.locales).length} files`);
  for (const [f, n] of Object.entries(now.strings).sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(String(n).padStart(5), f);
}

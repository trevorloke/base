// The hard-coded-string guard (I18N.md §5.1): no file gains words written
// into the code that only English can show. shared/i18n/guard-baseline.json
// holds each file's count as it was when the guard began; a count may fall
// (the lane that finishes a file deletes or lowers its entry), never rise,
// and a new file has none. The same ratchet holds 'en-CA' / 'en-GB'
// written outside the formatters until the formatter sweep takes them out.
// Counting: scripts/i18n-count.mjs (node scripts/i18n-count.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countAll, countSource, countLocales, readBaseline, overBaseline } from '../../scripts/i18n-count.mjs';

test('what counts as a written-in string', () => {
  assert.equal(countSource('const A = () => <p>Save your changes</p>;'), 1, 'JSX text');
  assert.equal(countSource('const A = () => <input placeholder="Type a name" />;'), 1, 'a prose attribute');
  assert.equal(countSource('const A = () => <div className="row wide" data-testid="row" />;'), 0, 'not prose attributes');
  assert.equal(countSource("toast('Saved for later');"), 1, 'a prose literal');
  assert.equal(countSource("const A = () => <p>{t('common.saved')}</p>;"), 0, 'a t() call');
  assert.equal(countSource("import x from './Some Words.js'; const k = { 'Some key here': 1 };"), 0, 'imports and object keys');
  assert.equal(countSource("db.query('select id from people where id = $1');"), 0, 'SQL');
  assert.equal(countSource('const s = `Knock at ${a} please`;'), 1, 'a template');
  assert.equal(countSource('const s = css`margin left`;'), 0, 'a tagged template');
  assert.equal(countSource('const A = () => <p>{n}</p>;'), 0);
  assert.equal(countLocales("x.toLocaleString('en-CA'); y.toLocaleDateString(\"en-GB\"); 'en-US'"), 2);
});

test('no file has more written-in strings than its baseline', () => {
  const base = readBaseline();
  const over = overBaseline(countAll(), base);
  const say = over.map((o) => `${o.file}: ${o.now} ${o.kind === 'strings' ? 'untranslated strings' : "'en-CA'/'en-GB' literals"} (baseline ${o.was})`);
  assert.deepEqual(say, [], 'Words a person reads go in shared/i18n/en/<area>.js and through t(); dates, numbers and money through shared/i18n/format.js');
});

test('the baseline counts real files', () => {
  const base = readBaseline();
  const now = countAll();
  for (const kind of ['strings', 'locales']) {
    for (const [f, n] of Object.entries(base[kind])) assert.ok(Number.isInteger(n) && n > 0, `${kind} ${f}`);
    const gone = Object.keys(base[kind]).filter((f) => !(f in now[kind]));
    if (gone.length) console.log(`i18n guard: ${gone.length} ${kind} entries are done or gone; delete them from shared/i18n/guard-baseline.json`);
  }
  assert.ok(Object.keys(base.strings).some((f) => f.startsWith('web/src/')), 'the app is counted');
  assert.ok(Object.keys(base.strings).some((f) => f.startsWith('shared/email/')), 'emails are counted');
});

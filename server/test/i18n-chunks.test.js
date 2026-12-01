// The catalogue loader for the app (web/vite-i18n.js, I18N.md §2.2): one
// module per language, current words only, no metadata, English never a
// chunk, an unknown language refused. Built from a folder made here.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { i18nLocales } from '../../web/vite-i18n.js';
import { hashOf } from '../../shared/i18n/catalogue.js';

const dir = mkdtempSync(join(tmpdir(), 'i18n-chunks-'));
after(() => rmSync(dir, { recursive: true, force: true }));
mkdirSync(join(dir, 'en'));
mkdirSync(join(dir, 'locales', 'pa'), { recursive: true });
writeFileSync(join(dir, 'en', 'door.js'), "export default { 'door.knockAt': 'Knock at {address}', 'door.left': { one: '{n} door left', other: '{n} doors left' }, 'door.old': 'Old words' };\n");
writeFileSync(join(dir, 'locales', 'pa', 'door.json'), JSON.stringify({
  'door.knockAt': { text: '{address} ਤੇ ਦਸਤਕ', source_hash: hashOf('Knock at {address}'), origin: 'claude', check: { verdict: 'agrees' }, note: 'for the reviewer' },
  'door.left': { text: { one: '{n} ਦਰਵਾਜ਼ਾ ਬਾਕੀ', other: '{n} ਦਰਵਾਜ਼ੇ ਬਾਕੀ' }, source_hash: hashOf({ one: '{n} door left', other: '{n} doors left' }), origin: 'claude' },
  'door.old': { text: 'ਪੁਰਾਣੇ', source_hash: hashOf('Older words'), origin: 'claude' },
}));

test('virtual:i18n/<code>: the current words of one language', async () => {
  const p = i18nLocales({ dir });
  assert.equal(p.resolveId('./Today.jsx'), null);
  const id = p.resolveId('virtual:i18n/pa');
  assert.equal(id, '\0virtual:i18n/pa');
  const src = await p.load.call({ addWatchFile() {} }, id);
  const mod = await import(`data:text/javascript,${encodeURIComponent(src)}`);
  assert.deepEqual(mod.default, {
    'door.knockAt': '{address} ਤੇ ਦਸਤਕ',
    'door.left': { one: '{n} ਦਰਵਾਜ਼ਾ ਬਾਕੀ', other: '{n} ਦਰਵਾਜ਼ੇ ਬਾਕੀ' },
  }, 'the stale one stays out');
  for (const meta of ['source_hash', 'origin', 'verdict', 'reviewer']) assert.ok(!src.includes(meta), meta);
  // A language with no drafts yet is an empty chunk; English and unknown codes are refused.
  const ar = await p.load.call({}, p.resolveId('virtual:i18n/ar'));
  assert.equal(ar, 'export default {};\n');
  assert.throws(() => p.resolveId('virtual:i18n/en'), /no language chunk/);
  assert.throws(() => p.resolveId('virtual:i18n/xx'), /no language chunk/);
  assert.equal(await p.load('/src/main.jsx'), null);
});

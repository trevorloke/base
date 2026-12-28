// The Get out the vote screen says the Ready list's lines in the member's
// language, by the server's key. The English it holds must stay the
// server's own, word for word, and every server line must have its key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import english from '../../shared/i18n/en/vote.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('the Ready list: the screen\'s English is the server\'s, line for line', () => {
  const api = read('server/ext/voted/api.js');
  const block = api.slice(api.indexOf('const READY = ['), api.indexOf('];', api.indexOf('const READY = [')));
  const server = [...block.matchAll(/\['([a-z_]+)', '([^']+)'\]/g)].map((m) => [m[1], m[2]]);
  assert.ok(server.length >= 9, 'the server\'s READY list was not read');
  const page = read('web/src/pages/Voted.jsx');
  const keys = Object.fromEntries([...page.slice(page.indexOf('const READY_KEYS = {'), page.indexOf('};', page.indexOf('const READY_KEYS = {'))).matchAll(/([a-z_]+): '([A-Za-z]+)'/g)].map((m) => [m[1], m[2]]));
  for (const [key, label] of server) {
    assert.ok(keys[key], `Voted.jsx READY_KEYS has no entry for the server's "${key}"`);
    assert.equal(english[`vote.ready.item.${keys[key]}`], label, key);
  }
});

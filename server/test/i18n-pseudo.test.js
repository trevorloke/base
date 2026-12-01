// The two pseudo-locales (I18N.md §5.2): en-XA, accented, bracketed and
// about 40% longer, so a string with no brackets on screen is one the
// guard missed and a clipped button breaks the 390px rule; ar-XB, English
// turned around and right to left. Slots and fill-ins are kept; both are
// made from English, never translated, and only where pseudo is allowed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pseudo, pseudoCatalogue, PSEUDO_LOCALES, pseudoAllowed } from '../../shared/i18n/pseudo.js';
import { slotsOf } from '../../shared/i18n/catalogue.js';

test('en-XA: accented, bracketed, longer, slots kept', () => {
  const s = pseudo('en-XA', 'Sign in');
  assert.match(s, /^⟦.+⟧$/);
  assert.ok(!/[A-Za-z]/.test(s.replace(/·/g, '')), 'every Latin letter is accented');
  assert.ok(s.length >= Math.ceil('Sign in'.length * 1.4), 'about 40% longer');
  const k = pseudo('en-XA', 'Knock at {address}, {n} left');
  assert.ok(k.includes('{address}') && k.includes('{n}'), k);
  assert.deepEqual(slotsOf(k), ['address', 'n']);
  const f = pseudo('en-XA', 'Hi {{first_name}}, it is {{ my_name }}');
  assert.ok(f.includes('{{first_name}}') && f.includes('{{ my_name }}'), 'fill-ins kept');
  assert.equal(pseudo('en-XA', ''), '');
});

test('ar-XB: reversed-looking English, right to left, slots kept', () => {
  const s = pseudo('ar-XB', 'Sign in');
  assert.equal(s.includes('ni ngiS'), true, s);
  const k = pseudo('ar-XB', 'Knock at {address}');
  assert.ok(k.includes('{address}'), k);
  assert.ok(s.startsWith('‮') && s.endsWith('‬'), 'drawn right to left even in a left-to-right box');
});

test('catalogues: plurals and buttons keep their shape', () => {
  const english = {
    'a.doors': { one: '{n} door', other: '{n} doors' },
    'a.save': { text: 'Save changes', short: 'Save' },
    'a.plain': 'Settings',
  };
  for (const code of PSEUDO_LOCALES) {
    const p = pseudoCatalogue(code, english);
    assert.deepEqual(Object.keys(p), Object.keys(english));
    assert.deepEqual(Object.keys(p['a.doors']), ['one', 'other']);
    assert.deepEqual(Object.keys(p['a.save']), ['text', 'short']);
    assert.deepEqual(slotsOf(p['a.doors']), ['n']);
  }
});

test('allowed only off production and never for the demo user', () => {
  assert.equal(pseudoAllowed({ env: 'local', demo: false }), true);
  assert.equal(pseudoAllowed({ env: 'staging', demo: false }), true);
  assert.equal(pseudoAllowed({ env: 'staging', demo: true }), false);
  assert.equal(pseudoAllowed({ env: 'production', demo: false }), false);
  assert.equal(pseudoAllowed({}), false, 'unknown is production');
});

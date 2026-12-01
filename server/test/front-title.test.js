// The front page (apps/front/index.html, https://base.win) says what
// base.win is in its browser tab, not only its name. A link to the page
// sent in a chat or a post shows a small card; the card reads the og: tags
// in the page's head, so they carry the same title and the page's own
// description.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FRONT = fileURLToPath(new URL('../../apps/front/', import.meta.url));
const page = readFileSync(`${FRONT}index.html`, 'utf8');
const TITLE = 'base.win: campaign software for people-powered campaigns';

const head = (html) => html.slice(0, html.indexOf('</head>'));
const titles = (html) => [...head(html).matchAll(/<title>([^<]*)<\/title>/g)].map((m) => m[1]);
// What the head's meta tags say for one key: name="description",
// property="og:title". A list, so a tag written twice is seen.
const meta = (html, attr, key) => [...head(html).matchAll(/<meta\b[^>]*>/g)]
  .filter((m) => m[0].includes(` ${attr}="${key}"`))
  .map((m) => m[0].match(/\bcontent="([^"]*)"/)?.[1]);

test('the front page’s tab title says what base.win is', () => {
  assert.deepEqual(titles(page), [TITLE]);
});

test('a shared link’s card carries the same title', () => {
  assert.deepEqual(meta(page, 'property', 'og:title'), titles(page));
});

test('the card’s description is the page’s own description', () => {
  const description = meta(page, 'name', 'description');
  assert.equal(description.length, 1);
  assert.ok(description[0], 'the page has a description');
  assert.deepEqual(meta(page, 'property', 'og:description'), description);
});

test('the card is for a website at https://base.win/', () => {
  assert.deepEqual(meta(page, 'property', 'og:type'), ['website']);
  assert.deepEqual(meta(page, 'property', 'og:url'), ['https://base.win/']);
});

// The folder holds one page today. A page added later needs a title too,
// and the title names base.win, first or last ("What changed · base.win").
test('every page under apps/front has one title, and it names base.win', () => {
  const pages = readdirSync(FRONT, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith('.html'));
  assert.ok(pages.length >= 1);
  for (const f of pages) {
    const found = titles(readFileSync(`${f.parentPath ?? f.path}/${f.name}`, 'utf8'));
    assert.equal(found.length, 1, `${f.name} has one title`);
    assert.match(found[0], /\bbase\.win\b/, f.name);
  }
});

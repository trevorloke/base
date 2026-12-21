// The nightly check of a campaign's books, as the control centre sees it:
// /api/health "books" kept on each check ('ok' or 'broken', anything else
// null), a chip on any campaign whose books don't check out, and a Books
// row on its page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fieldsOf } from '../poller.mjs';
import { chipsFor } from '../campaigns.mjs';
import { booksWords } from '../pages/campaigns.mjs';

test('only ok or broken is kept', () => {
  assert.equal(fieldsOf({ books: 'ok' }).books, 'ok');
  assert.equal(fieldsOf({ books: 'broken' }).books, 'broken');
  for (const v of [undefined, null, 'OK', 'fine', 1, true, 'broken '.repeat(40)]) assert.equal(fieldsOf({ books: v }).books, null, String(v));
});

const server = (books) => ({ answering: true, database: 'ok', store: 'postgres', books, own_origin: 'https://x.onrender.com', env_reported: 'staging' });
const envRow = { env: 'staging', server_url: 'https://x.onrender.com' };
const campaign = { name: 'x', kind: 'sample' };

test('a broken chain is a chip; ok or unknown is none', () => {
  assert.ok(chipsFor({ campaign, envRow, server: server('broken') }).includes('Books don’t check out'));
  assert.ok(!chipsFor({ campaign, envRow, server: server('ok') }).includes('Books don’t check out'));
  assert.ok(!chipsFor({ campaign, envRow, server: server(null) }).includes('Books don’t check out'));
});

test('the Books row', () => {
  assert.equal(booksWords(null), '—');
  assert.equal(booksWords({ answering: true, books: null }), '—');
  assert.match(booksWords({ answering: true, books: 'ok' }), /check out/);
  assert.match(booksWords({ answering: true, books: 'broken' }), /Don’t check out/);
  assert.equal(booksWords({ answering: false, books: 'broken' }), '—');
});

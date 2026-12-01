// The version line needs no database: with it down, /api/health says 503
// and GET /api/version still answers (FINEPRINT 5).
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL = 'postgres://postgres:postgres@127.0.0.1:9/nothing'; // port 9: nothing listens
const { _resetDbForTest } = await import('../db/client.js');
const { app } = await import('../index.js');

test('the database down: /api/version answers, with the state and the release', async () => {
  _resetDbForTest();
  assert.equal((await app.request('/api/health')).status, 503);
  const res = await app.request('/api/version');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(['released', 'candidate', 'ahead', 'unknown'].includes(body.state), body.state);
  assert.ok('release' in body && 'commit' in body && 'startedAt' in body && 'env' in body);
});

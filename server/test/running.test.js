// Which commit a server runs, and since when (GATE.md 3.1). The release gate
// reads `sha` and `startedAt` from staging's /api/health to know that the
// exact commit it would promote has been running there; base-win (Imagine
// Surrey) and base-platform (ops.base.win) report the same pair, so ops can
// see each service pick a release up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { running, STARTED_AT } from '../lib/running.js';

const SHA = '34a4194f2c2b6936bec15092e1070ae90b11a7fe';

test('sha is the full commit Render deploys, commit its first 7 characters', () => {
  assert.deepEqual(running({ RENDER_GIT_COMMIT: SHA }), { commit: '34a4194', sha: SHA, startedAt: STARTED_AT });
  assert.equal(running({ GIT_COMMIT: SHA }).sha, SHA, 'GIT_COMMIT when Render does not set it');
  assert.equal(running({ RENDER_GIT_COMMIT: SHA.toUpperCase() }).sha, SHA, 'always lower case');
});

test('no commit, or something that is not a full commit: sha is null, commit as before', () => {
  assert.deepEqual(running({}), { commit: null, sha: null, startedAt: STARTED_AT });
  // Today's /api/health gives the first 7 characters of whatever is set; that stays.
  assert.deepEqual(running({ RENDER_GIT_COMMIT: 'abc1234' }), { commit: 'abc1234', sha: null, startedAt: STARTED_AT });
  assert.equal(running({ RENDER_GIT_COMMIT: `${SHA}x` }).sha, null);
  assert.equal(running({ RENDER_GIT_COMMIT: 'g'.repeat(40) }).sha, null);
});

test('startedAt is the process start, in ISO form, and does not move', async () => {
  assert.match(STARTED_AT, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.ok(Date.parse(STARTED_AT) <= Date.now());
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(running({}).startedAt, STARTED_AT);
});

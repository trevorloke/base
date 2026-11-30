// ops.base.win's /healthz says which commit it runs and since when, as every
// base.win server's /api/health does (GATE.md 3.1): the commit is public (the
// repository is), so it holds nothing about Render, a campaign or people.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, browser } from './helpers.mjs';
import { STARTED_AT } from '../../../server/lib/running.js';

const SHA = '34a4194f2c2b6936bec15092e1070ae90b11a7fe';

test('/healthz: ok, db, and the running commit (sha, its 7-character commit) and startedAt', async () => {
  const saved = process.env.RENDER_GIT_COMMIT;
  process.env.RENDER_GIT_COMMIT = SHA;
  try {
    const { app } = await freshApp();
    const h = await (await browser(app).get('/healthz')).json();
    assert.deepEqual(h, { ok: true, db: 'ok', commit: '34a4194', sha: SHA, startedAt: STARTED_AT });
    assert.match(h.startedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  } finally {
    if (saved === undefined) delete process.env.RENDER_GIT_COMMIT; else process.env.RENDER_GIT_COMMIT = saved;
  }
});

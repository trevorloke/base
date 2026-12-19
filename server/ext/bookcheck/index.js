// The nightly check of the books (lib/bookcheck.js has the how).
//
//   sql        book_checks: each campaign's last month of answers (counts
//              and a sequence number, nothing about people)
//   api        GET /audit/nightly: the newest answer, for Data → Check the
//              records (desk only)
//   brief      a manager's Today says so when the newest answer is broken
//   export     book_checks, in GET /api/export with the rest of the books
import { Hono } from 'hono';
import { BOOKCHECK_SQL, lastCheck } from '../../lib/bookcheck.js';

export const sql = BOOKCHECK_SQL;

export const api = new Hono();
api.get('/audit/nightly', async (c) => {
  const ctx = c.get('ctx');
  return c.json({ last: await lastCheck(c.get('db'), ctx.workspaceId) });
});
export const deskOnlyReads = ['/audit/nightly'];
// Counts and a sequence number only: safe in the campaign's own export.
export const exportTables = ['book_checks'];

const brief = async (db, ctx, body) => {
  if (ctx.role !== 'manager') return;
  const last = await lastCheck(db, ctx.workspaceId);
  if (!last || last.ok) return;
  body.serverWarnings = [
    ...(body.serverWarnings || []),
    `Last night’s check of the books failed at entry ${last.brokenAt}: `
      + 'something changed the record after it was written. Nothing has been repaired or hidden. '
      + 'Tell base.win support today, and don’t delete anything in the meantime.',
  ];
};
export const hooks = { brief };

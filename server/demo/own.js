// "This server's campaign", on the demo (DEMO.md 3.5).
//
// A client's server holds one campaign, and a few readers ask for "the
// first one" when a request names none: the website with no name in its
// address, the look of the signed-out pages, Google sign-in's rule, base.win
// support's way in, a text that arrives. The demo holds many, one for each
// visitor, so "the first one" would be somebody's sample. There, each of
// those readers asks here instead:
//
//   ownCampaign(db, cols)   the row of the sample this request belongs to
//                           (lib/demoscope.js: put in scope by the demo's
//                           gate from the caller's sign-in), or null. Never
//                           another visitor's sample, and never "the first".
//   notMine(workspaceId)    true on the demo when a row found by a link or a
//                           name belongs to a sample that is not the
//                           caller's own
//   visitorsSample(db, id)  that campaign's row as a visitor's sample, as
//                           { end } (when the sample ends, a time in ms, or
//                           null), or null when it is not a visitor's
//                           sample (no row in demo_sandboxes). One query:
//                           the demo's gate asks, so every sign-in to a
//                           sample ends when the sample does, whatever the
//                           sign-in's own end says. The one campaign on the
//                           demo that is not a visitor's sample, the shared
//                           sample the demo showed before (lib/demoguard.js
//                           sharedSampleIn), is left in the database and
//                           never served: the demo's gate treats a sign-in
//                           to it as one whose sample ended
//
// Off the demo neither is asked: each caller tests demoOn() first and runs
// its one query as it always did.
import { demoOn } from '../lib/demoguard.js';
import { sandboxId } from '../lib/demoscope.js';
import { demoSchema } from './schema.js';

export { demoOn };
export const ownCampaign = async (db, cols = '*') => {
  const id = sandboxId();
  if (!id) return null;
  return (await db.query(`select ${cols} from workspaces where id = $1`, [id])).rows[0] || null;
};
export const notMine = (workspaceId) => demoOn() && String(sandboxId() || '') !== String(workspaceId || '-');
export const visitorsSample = async (db, workspaceId) => {
  if (!demoOn() || !workspaceId) return null;
  await demoSchema(db);
  const row = (await db.query('select expires_at from demo_sandboxes where workspace_id = $1', [workspaceId])).rows[0];
  if (!row) return null;
  return { end: row.expires_at ? new Date(row.expires_at).getTime() : null };
};

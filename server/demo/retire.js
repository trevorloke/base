// Switching the demo to a private sample for every visitor, from the demo as
// it was: one shared sample campaign (lib/samplecampaign.js, BASE_SAMPLE).
// The start that turns this mode on finds that sample (lib/demoguard.js
// sharedSampleIn: the sample's own record, the only campaign, its manager
// the account the record names) and marks the database as the demo's. Here,
// once the lock is on and before any visitor's sample is made, the shared
// sample goes the way every visitor's sample goes when its day is up
// (sandbox.js remove): it is put on the demo's list of samples as one that
// failed, then deleted with everything in it and its account. Nothing else
// can be deleted through here. If the server stops between the two, the
// sweep deletes it (sweep.js: a failed sample goes).
//
// Only on the demo in this mode: on a client's server, on staging, and on
// the demo without DEMO_SANDBOXES, retireSharedSample looks at nothing and
// deletes nothing (server/test/demo-switch.test.js).
import { demoOn, sharedSampleIn, sharedSampleToRetire, sharedSampleRetired } from '../lib/demoguard.js';
import { demoSchema } from './schema.js';
import { remove } from './sandbox.js';

// → true when the shared sample was deleted; false when there was none to
// delete, or it is not the one the start found.
export const retireSharedSample = async (db, log = console.log) => {
  if (!demoOn()) return false;
  const found = sharedSampleToRetire();
  if (!found) return false;
  await demoSchema(db);
  // Proved again, now: still the only campaign, still the sample's own.
  const now = await sharedSampleIn(db);
  if (!now || String(now.workspaceId) !== String(found.workspaceId)) {
    sharedSampleRetired();
    log('demo: the shared sample was not what the start found; nothing was deleted');
    return false;
  }
  await db.query(
    `insert into demo_sandboxes (workspace_id, kind, place, manager_id, volunteer_id, made_at, expires_at, state)
     values ($1, 'shared', 'shared', $2, $2, now(), now(), 'failed')
     on conflict (workspace_id) do nothing`,
    [found.workspaceId, found.managerId],
  );
  // Not counted: no visitor started or ended it.
  const gone = await remove(db, found.workspaceId, null);
  sharedSampleRetired();
  if (gone) log('demo: the shared sample is gone; every visitor now gets a sample of their own');
  return gone;
};

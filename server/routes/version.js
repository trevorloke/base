// GET /api/version: what the small line at the foot of every screen says
// (web/src/components/Fineprint.jsx; FINEPRINT 5). Public, like
// /api/health: the sign-in page shows the line too. No database is asked,
// so it answers while the database is down. Never kept by a browser or a
// proxy (a deploy changes it).
//
//   { env, commit, startedAt, state, release: { id, date, fix } | null,
//     upcoming?: [{ kind, text }] }
//
// `upcoming` (the changes in no release note yet) is there only off
// production: a client's server has nothing unreleased to show. Everything
// in the answer is already public in the repository; nothing is about
// people.
//
// The demo answers only { env: 'demo', state: 'hidden' } (lib/version.js
// shownVersion): it shows nothing of the line (owner, Dec 1 2026).
import { Hono } from 'hono';
import { shownVersion } from '../lib/version.js';

const routes = new Hono();
routes.get('/', (c) => c.json(shownVersion(), 200, { 'Cache-Control': 'no-store' }));
export default routes;

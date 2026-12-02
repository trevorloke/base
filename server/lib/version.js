// Which version this server runs, and whether it is released (FINEPRINT 4-5):
// the newest release note it holds, the changes it holds that are in no
// note yet, its commit and what kind of place it is. No git, no network, no
// database: four facts inside the running service, read once at start.
//
//   shared/whatsnew.json          the notes, as scripts/whatsnew-build.mjs
//                                 compiled them (the Docker image copies
//                                 shared/, never docs/)
//   shared/whatsnew-next/*.json   one small file per pull request, read as
//                                 it is; never handed out on production
//                                 (shared/version.js versionOf)
//
// A missing or broken file is "no note held": the line then says only the
// build. It never stops the server. Nothing here is about people.
//
// Released or not: a client (production) is, and so is the demo by its
// name (lib/envname.js; shared/version.js versionOf): its line is a
// client's. So is any service Render deploys from the `production` branch,
// which only Promote moves, whatever BASE_ENV calls it: the demo follows
// that branch, under staging's name until the Promote that carries its own
// (docs/PROMOTE.md), and after Promote it runs what every client runs and
// says so. Staging follows `main` and runs ahead of releases: it is not
// released, nor is any other branch. No branch said (a developer's machine,
// a test) claims nothing.
import { versionOf } from '@base-win/shared/version';
import { envName } from './envname.js';
import { running } from './running.js';
import { SHARED, readHeld } from './notes-held.js';

let where = { shared: SHARED, next: null };
let held = null;

// The branch only Promote moves (docs/PROMOTE.md; render.yaml).
const RELEASED_BRANCH = 'production';
export const followsRelease = (env = process.env) => String(env.RENDER_GIT_BRANCH || '').trim() === RELEASED_BRANCH;

// The demo shows nothing of the version line (owner, Dec 1 2026: version
// information is the owner's own). The demo is the server named demo, and
// the one set up under staging's name that follows the branch only Promote
// moves (demo.base.win today, until it carries its own name). Its answer
// says only that it is hidden: no commit, no release, no date
// (routes/version.js, the answer the app's line reads). A client's server,
// staging (which follows main) and the control centre
// (apps/platform/version.mjs) answer as they always did, and /api/health,
// which the control centre and the checks read, is not changed.
export const HIDDEN = Object.freeze({ env: 'demo', state: 'hidden' });
export const versionHiddenHere = (env = process.env) => {
  const name = envName(env);
  return name === 'demo' || (name === 'staging' && followsRelease(env));
};

export const shownVersion = (env = process.env) => (versionHiddenHere(env) ? { ...HIDDEN } : currentVersion(env));

export const currentVersion = (env = process.env) => {
  held ||= readHeld(where);
  return versionOf({ env: envName(env), ...running(env), whatsnew: held.whatsnew, next: held.next, released: followsRelease(env) });
};

// Tests hand it a shared/ folder of their own, or only another folder of
// unreleased files (server/test/fineprint-fixture.mjs, for the browser
// suite); null puts the repository's own back. Read again at the next ask.
export const _setSharedForTest = (to) => {
  where = { shared: to?.shared || SHARED, next: to?.next || null };
  held = null;
};

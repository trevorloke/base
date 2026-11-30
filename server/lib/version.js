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
import { versionOf } from '@base-win/shared/version';
import { envName } from './org.js';
import { running } from './running.js';
import { SHARED, readHeld } from './notes-held.js';

let where = { shared: SHARED, next: null };
let held = null;

export const currentVersion = (env = process.env) => {
  held ||= readHeld(where);
  return versionOf({ env: envName(env), ...running(env), whatsnew: held.whatsnew, next: held.next });
};

// Tests hand it a shared/ folder of their own, or only another folder of
// unreleased files (server/test/fineprint-fixture.mjs, for the browser
// suite); null puts the repository's own back. Read again at the next ask.
export const _setSharedForTest = (to) => {
  where = { shared: to?.shared || SHARED, next: to?.next || null };
  held = null;
};

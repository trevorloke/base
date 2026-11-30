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
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEXT_NAME, cleanItems, versionOf } from '@base-win/shared/version';
import { envName } from './org.js';
import { running } from './running.js';

const SHARED = fileURLToPath(new URL('../../shared/', import.meta.url));
let where = { shared: SHARED, next: null };
let held = null;

// → { whatsnew, next }: the notes as parsed (or null), and the unreleased
// items of every well-named file, in file-name order.
export const readHeld = ({ shared = SHARED, next = null } = {}) => {
  let whatsnew = null;
  try {
    const parsed = JSON.parse(readFileSync(join(shared, 'whatsnew.json'), 'utf8'));
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.releases)) whatsnew = parsed;
  } catch { /* not there, or not JSON: no note held */ }
  const items = [];
  const dir = next || join(shared, 'whatsnew-next');
  let names = [];
  try { names = readdirSync(dir).sort(); } catch { /* no folder: nothing unreleased */ }
  for (const name of names) {
    if (!name.endsWith('.json') || !NEXT_NAME.test(name.slice(0, -5))) continue;
    try { items.push(...cleanItems(JSON.parse(readFileSync(join(dir, name), 'utf8')))); } catch { /* a broken file says nothing */ }
  }
  return { whatsnew, next: items };
};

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

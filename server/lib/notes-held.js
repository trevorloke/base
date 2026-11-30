// The notes a checkout holds, read from its shared/ folder: the compiled
// release notes, and the changes in no note yet. Files only: no setting, no
// database, no network. Read by the server (lib/version.js) and by the
// control centre (apps/platform/version.mjs), each from its own checkout.
//
//   shared/whatsnew.json          as scripts/whatsnew-build.mjs compiled it
//   shared/whatsnew-next/*.json   one small file per pull request; only
//                                 files named as a branch is, and of each
//                                 only its good items (shared/version.js)
//
// A missing or broken file is "nothing held": it never throws.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEXT_NAME, cleanItems } from '../../shared/version.js';

export const SHARED = fileURLToPath(new URL('../../shared/', import.meta.url));

// → { whatsnew, next }: the notes as parsed (or null), and the unreleased
// items in file-name order.
export const readHeld = ({ shared = SHARED, next = null } = {}) => {
  let whatsnew = null;
  try {
    const parsed = JSON.parse(readFileSync(join(shared, 'whatsnew.json'), 'utf8'));
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.releases)) whatsnew = parsed;
  } catch { /* not there, or not JSON: no note held */ }
  const items = [];
  let names = [];
  const dir = next || join(shared, 'whatsnew-next');
  try { names = readdirSync(dir).sort(); } catch { /* no folder: nothing unreleased */ }
  for (const name of names) {
    if (!name.endsWith('.json') || !NEXT_NAME.test(name.slice(0, -5))) continue;
    try { items.push(...cleanItems(JSON.parse(readFileSync(join(dir, name), 'utf8')))); } catch { /* a broken file says nothing */ }
  }
  return { whatsnew, next: items };
};

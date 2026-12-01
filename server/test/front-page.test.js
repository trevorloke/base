// The front page (apps/front/index.html, https://base.win) frames the public
// demo, https://demo.base.win: the address the release gate knows as the
// demo (release-gate.json's demoUrl), never staging. The page's own script
// hears the framed app's click count from that same address and no other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FRONT = `${ROOT}apps/front/`;
const page = readFileSync(`${FRONT}index.html`, 'utf8');
const DEMO = 'https://demo.base.win';

const frameSrc = () => page.match(/<iframe\b[^>]*\bid="demo-frame"[^>]*>/)?.[0].match(/\bsrc="([^"]*)"/)?.[1];

test('the front page frames the demo’s no-password door at demo.base.win', () => {
  assert.equal(frameSrc(), `${DEMO}/api/auth/demo`);
  assert.equal(page.match(/<iframe\b/g).length, 1, 'one frame on the page');
});

test('the frame is the demo the release gate checks', () => {
  const gate = JSON.parse(readFileSync(`${ROOT}release-gate.json`, 'utf8'));
  assert.equal(new URL(frameSrc()).origin, new URL(gate.demoUrl).origin);
});

test('the account offer hears clicks from the framed demo and nowhere else', () => {
  const origins = [...page.matchAll(/const DEMO_ORIGIN = '([^']*)'/g)].map((m) => m[1]);
  assert.deepEqual(origins, [new URL(frameSrc()).origin]);
  assert.match(page, /e\.origin === DEMO_ORIGIN/);
});

// Not its address, not its service's name, not the word: the public page
// has no reason to say it. The What changed page (whats-new.html, built
// from docs/releases/ by scripts/whatsnew-build.mjs) is the release notes'
// own public words, and a note may say that a release ran on a staging
// copy first: there the word is allowed, the address and the service's
// name never.
const NOTES_PAGE = 'whats-new.html';
const STAGING_PLACE = /staging\.base\.win|base-win-staging|staging[\w.-]*\.onrender\.com/i;
test('nothing on the front page points at staging', () => {
  const seen = [];
  for (const name of readdirSync(FRONT, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())) {
    const text = readFileSync(`${name.parentPath ?? name.path}/${name.name}`, 'utf8');
    seen.push(name.name);
    assert.doesNotMatch(text, name.name === NOTES_PAGE ? STAGING_PLACE : /staging/i, name.name);
  }
  assert.ok(seen.includes('index.html') && seen.includes(NOTES_PAGE), seen.join(', '));
});

test('the rule for the notes’ page still catches staging’s address and its service’s name', () => {
  for (const text of ['https://staging.base.win/login', 'base-win-staging', 'https://base-win-staging-x1.onrender.com']) assert.match(text, STAGING_PLACE);
  assert.doesNotMatch('every release runs on a staging copy for a full day', STAGING_PLACE);
});

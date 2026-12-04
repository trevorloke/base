// The public website (apps/front, https://base.win) says nothing about
// which version it is. The owner's rule: version information is not for the
// public. The line at the foot of every screen stays inside the app, on the
// control centre and on staging (server/test/version.test.js,
// apps/platform/test/version.test.mjs); nothing of it is on the website:
//   · no file under apps/front names a version, a commit or a build, a
//     release or its date, or links to a What changed page;
//   · the folder holds no such page, so /whats-new.html is the host's own
//     "not found";
//   · scripts/whatsnew-build.mjs makes shared/whatsnew.json and nothing
//     else: it neither writes nor reads apps/front.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { build, write, check, OUTPUTS } from '../../scripts/whatsnew-build.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FRONT = join(ROOT, 'apps/front');
const files = readdirSync(FRONT, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile())
  .map((f) => relative(FRONT, join(f.parentPath ?? f.path, f.name)));

const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?';
// What the public website never says, each with the reason a failure prints.
const NEVER = [
  // (A white-label version of the software is a kind of product, not a release.)
  ['a version', /(?<!white-label )\bversion|\bv\d+\.\d+/i],
  // (A press release is news sent to reporters, not a release of the software.)
  ['a release', /(?<!press )\breleas/i],
  ['a build or a commit', /\bcommit|\bbuild(?: (?:id|number|no\b|#)|:|[ -]?\d)|\bsha\b|\brevision\b/i],
  // A commit's letters: 7 to 40 of 0-9 and a-f with a digit and a letter
  // among them, not a colour (#14253a80).
  ['a commit’s letters', /(?<![#\w])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}(?!\w)/],
  ['a release date line', /\bupdated\b|<time\b|\bdatetime=|\bdata-when\b/i],
  ['a date', new RegExp(`\\b20\\d\\d-\\d\\d-\\d\\d\\b|\\b${MONTH} \\d{1,2},? 20\\d\\d\\b|\\b\\d{1,2} ${MONTH} 20\\d\\d\\b`, 'i')],
  ['a What changed page', /whats?-?new|what(?:’|'|&rsquo;|&#39;)?s[ -]new|what[ -](?:has |is )?changed|change-?log|\bpreview ·/i],
];
const found = (text) => NEVER.filter(([, re]) => re.test(text)).map(([what]) => what);

test('the rule catches the line and the page that were on the website, and lets the page’s own words by', () => {
  for (const [text, what] of [
    ['<span class="version" data-release="2026-12-04">', 'a version'],
    ['<span>Version 2026-12-04 ·</span>', 'a version'],
    ['running v1.4 today', 'a version'],
    ['<!-- written by scripts/whatsnew-build.mjs -->', 'a What changed page'],
    ['<a href="whats-new.html#2026-12-04">What changed</a>', 'a What changed page'],
    ['<a href="/whatsnew">What’s new</a>', 'a What changed page'],
    ['See the changelog', 'a What changed page'],
    ['<span>Preview ·</span>', 'a What changed page'],
    ['(754770c)', 'a commit’s letters'],
    ['754770c0123456789abcdef0123456789abcdef0', 'a commit’s letters'],
    ['build number 412', 'a build or a commit'],
    ['Build: 20261204.3', 'a build or a commit'],
    ['at commit abc', 'a build or a commit'],
    ['<span data-when>Updated</span>', 'a release date line'],
    ['<time datetime="2026-12-04">', 'a release date line'],
    ['Dec 4, 2026', 'a date'],
    ['December 4, 2026', 'a date'],
    ['4 Dec 2026', 'a date'],
    ['2026-12-04', 'a date'],
    ['Release day', 'a release'],
    ['Released on Friday', 'a release'],
    ['the newest version of our software', 'a version'],
  ]) assert.ok(found(text).includes(what), `“${text}” is ${what}`);
  for (const text of ['&copy; 2026 base.win', '--paper: #0d1a2b; --card: #14253a; color: #14253a80;', 'Built by campaigners for campaigners.', 'Build your list.', 'Already a client? Sign in at your own base.win address.', 'your campaign hub: people, map, field work, money', 'const SECONDS_BEFORE_OFFER = 20;', 'Add 1234567 doors', 'a decade of defaced signs', 'including white-label versions of our software', 'Built on base.win', 'send press releases to reporters', 'Press release']) {
    assert.deepEqual(found(text), [], text);
  }
});

test('nothing under apps/front names a version, a commit, a release or its date, or links to a What changed page', () => {
  assert.ok(files.includes('index.html'), files.join(', '));
  for (const file of files) {
    assert.deepEqual(found(file), [], `apps/front/${file}: the file’s name`);
    const lines = readFileSync(join(FRONT, file), 'utf8').split('\n');
    const bad = lines.flatMap((line, k) => found(line).map((what) => `apps/front/${file}:${k + 1} names ${what}: ${line.trim().slice(0, 120)}`));
    assert.deepEqual(bad, [], 'version information is not for the public website');
  }
});

test('the website has no What changed page: /whats-new.html is the host’s own “not found”', () => {
  assert.equal(existsSync(join(FRONT, 'whats-new.html')), false);
  // The front page, base.win's privacy policy (Dec 3, 2026) and the pages
  // built from scripts/site-pages (front-pages.test.js), none of them a
  // What changed page.
  const pages = ['index.html', 'privacy.html', 'about/index.html', 'features/index.html',
    'for/local-candidates/index.html', 'for/nomination-races/index.html', 'for/organizations/index.html',
    'guides/door-knocking-script/index.html', 'guides/election-day-checklist/index.html', 'guides/index.html',
    'guides/lawn-sign-program/index.html', 'pricing/index.html', 'start/index.html', 'start/status/index.html',
    'terms/index.html', 'trust/index.html'];
  assert.deepEqual(files.filter((f) => f.endsWith('.html')).sort(), pages.sort(), 'the front page, the privacy policy and the built pages');
});

test('the front page’s footer is its links and its plain lines, and no script on the page reads the footer', () => {
  const page = readFileSync(join(FRONT, 'index.html'), 'utf8');
  const footer = /<footer\b[^>]*>([\s\S]*?)<\/footer>/.exec(page)?.[1] ?? '';
  // The links to every page (Dec 4, 2026), then the lines.
  const nav = /<nav class="cols" aria-label="All pages">[\s\S]*?<\/nav>/.exec(footer)?.[0] ?? '';
  assert.ok(nav, 'the links to every page');
  // Each line's words, without the drawing beside the last one.
  const lines = [...footer.replace(nav, '').matchAll(/<span\b[^>]*>([\s\S]*?)<\/span>/g)].map((m) => m[1].replace(/<svg\b[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, '').trim());
  assert.deepEqual(lines, ['&copy; 2026 base.win', 'Already a client? Sign in at your own base.win address.', 'Made and run from Vancouver, Canada']);
  // Only links to base.win's own pages, its email and the booking page; no marker.
  for (const [a, href] of footer.matchAll(/<a\b[^>]*\bhref="([^"]*)"[^>]*>/g)) assert.match(href, /^\/[\w/.#-]*$|^mailto:go@base\.win$|^https:\/\/calendar\.app\.google\//, a);
  assert.match(footer, /<a class="pv" href="\/privacy\.html">Privacy policy<\/a>/);
  assert.doesNotMatch(footer, /<!--/, 'no marker in the footer');
  for (const [, src] of page.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotMatch(src, /footer|location\.hostname/);
});

// ── The script that compiles the notes leaves the website alone ──
const NOTE = `\`\`\`json\n${JSON.stringify({ release: '2026-12-04', items: [{ kind: 'fix', text: 'A fix.' }] }, null, 2)}\n\`\`\`\n\nLonger words.\n`;
// A front page as the script once wrote into: the two markers in its footer.
const MARKED = '<!DOCTYPE html>\n<html lang="en">\n<head>\n<style>\n  body { margin: 0; }\n</style>\n</head>\n<body>\n<footer class="wrap">\n  <span>&copy; 2026 base.win</span>\n  <!-- version:begin (written by scripts/whatsnew-build.mjs) -->\n  <!-- version:end -->\n</footer>\n</body>\n</html>\n';

test('the notes’ script makes shared/whatsnew.json and nothing else', () => {
  assert.deepEqual(OUTPUTS, ['shared/whatsnew.json']);
  assert.deepEqual(Object.keys(build(ROOT).files), ['shared/whatsnew.json']);
  assert.doesNotMatch(readFileSync(join(ROOT, 'scripts/whatsnew-build.mjs'), 'utf8'), /apps\/front|whats-new\.html/, 'the script does not know the website’s folder');
});

test('on a copy with a front page, even one with the old markers, the script writes nothing under apps/front', () => {
  const dir = mkdtempSync(join(tmpdir(), 'front-no-version-'));
  mkdirSync(join(dir, 'docs/releases'), { recursive: true });
  mkdirSync(join(dir, 'shared/whatsnew-next'), { recursive: true });
  mkdirSync(join(dir, 'apps/front'), { recursive: true });
  writeFileSync(join(dir, 'docs/releases/2026-12-04.md'), NOTE);
  writeFileSync(join(dir, 'apps/front/index.html'), MARKED);
  assert.deepEqual(Object.keys(build(dir).files), ['shared/whatsnew.json']);
  assert.deepEqual(write(dir), { errors: [], wrote: ['shared/whatsnew.json'] });
  assert.equal(readFileSync(join(dir, 'apps/front/index.html'), 'utf8'), MARKED, 'the page is as it was');
  assert.deepEqual(readdirSync(join(dir, 'apps/front')), ['index.html']);
  assert.equal(check(dir).ok, true);
});

// The release notes and what is made from them (FINEPRINT 3, GATE.md 5.2):
//   · every docs/releases/*.md is a note the gate's own parser accepts, its
//     name once, and nothing but notes sits directly in that folder (the
//     gate reads every .md there: a README would stop Promote);
//   · no item says a word from the neutral lists;
//   · every shared/whatsnew-next/*.json (the changes in no note yet, one
//     file per pull request) has a good name and good items;
//   · shared/whatsnew.json is what scripts/whatsnew-build.mjs makes from
//     the notes now, and so are the base.win front page's line and its
//     What's new page: a stale file fails here; a note's longer words,
//     wrapped in its file, read as flowing paragraphs on that page; at
//     base.win a version held before its release day says "Release day";
//   · --cut, on a copy: the note holds the files' items (fixes, then new,
//     then changes), the files are gone, a second run refuses; --only
//     leaves the others on the list.
// (GATE G4 adds the weekly limits and the switch checks to this file.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseNote } from '../../scripts/release-gate-lib.mjs';
import { build, cut, check, stale, OUTPUTS } from '../../scripts/whatsnew-build.mjs';
import { NEXT_NAME, cleanItems, compareIds, parseId } from '../../shared/version.js';
import { loadWords, findIn } from '../../scripts/neutral-bundle.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (f) => readFileSync(join(ROOT, f), 'utf8');
const NOTES = existsSync(join(ROOT, 'docs/releases')) ? readdirSync(join(ROOT, 'docs/releases')).sort() : [];
const NEXT = readdirSync(join(ROOT, 'shared/whatsnew-next')).sort();

test('every release note is one the gate accepts, and nothing else sits in docs/releases', () => {
  assert.ok(NOTES.length, 'at least one note');
  const ids = [];
  for (const name of NOTES) {
    assert.match(name, /\.md$/, `docs/releases/${name}: only notes sit here (the gate reads every file in it)`);
    const p = parseNote(`docs/releases/${name}`, read(`docs/releases/${name}`));
    assert.deepEqual(p.errors, [], name);
    const id = name.replace(/\.md$/, '');
    assert.ok(parseId(id), `${name}: a name the version line understands`);
    assert.equal(parseId(id).date, p.release, `${name}: release is the file's date`);
    ids.push(id);
  }
  assert.equal(new Set(ids).size, ids.length, 'each name once');
});

test('no item, in a note or waiting for one, says a word from the neutral lists', () => {
  const texts = [];
  for (const name of NOTES) {
    const { note } = parseNote(`docs/releases/${name}`, read(`docs/releases/${name}`));
    for (const it of [...(note.items || []), ...(note.next || [])]) texts.push([`docs/releases/${name}`, it.text]);
  }
  for (const name of NEXT.filter((n) => n.endsWith('.json'))) {
    for (const it of JSON.parse(read(`shared/whatsnew-next/${name}`))) texts.push([`shared/whatsnew-next/${name}`, it.text]);
  }
  const words = loadWords();
  assert.ok(texts.length, 'something to read');
  for (const [file, text] of texts) assert.deepEqual(findIn(text, file, words).map((f) => f.word), [], `${file}: “${text}”`);
});

test('every file waiting for a note has a good name and good items', () => {
  for (const name of NEXT) {
    if (name === 'README.md') continue;
    assert.match(name, /\.json$/, `shared/whatsnew-next/${name}: one .json file per pull request, and the README`);
    assert.match(name.replace(/\.json$/, ''), NEXT_NAME, `shared/whatsnew-next/${name}: lower-case letters, digits and hyphens`);
    const list = JSON.parse(read(`shared/whatsnew-next/${name}`));
    assert.ok(Array.isArray(list) && list.length, `${name}: a list of items`);
    assert.deepEqual(cleanItems(list), list, `${name}: each item is { kind: fix | new | change, text: one line of 90 characters or fewer } (a new item names its feature)`);
  }
  assert.ok(NEXT.includes('README.md'), 'the README keeps the folder and says the rule');
});

test('the compiled copy, the front page’s line and its What’s new page are what the script makes now', () => {
  const made = build(ROOT);
  assert.deepEqual(made.errors, []);
  assert.ok(made.files['shared/whatsnew.json'], 'the compiled copy');
  for (const file of Object.keys(made.files)) assert.ok(OUTPUTS.includes(file), file);
  for (const [file, text] of Object.entries(made.files)) {
    assert.equal(read(file), text, `${file} is stale: run node scripts/whatsnew-build.mjs and commit it`);
  }
  assert.deepEqual(stale(ROOT), []);
  const compiled = JSON.parse(read('shared/whatsnew.json'));
  const ids = NOTES.map((n) => n.replace(/\.md$/, '')).sort(compareIds).reverse();
  assert.equal(compiled.latest, ids[0]);
  assert.deepEqual(compiled.releases.map((r) => r.id), ids.slice(0, 8), 'the newest 8, newest first');
  for (const r of compiled.releases) {
    assert.equal(r.release, parseId(r.id).date);
    assert.equal(r.fix, parseId(r.id).fix);
    assert.ok(!('ok' in r), 'the owner’s OK stays in the note');
    // What the gate looks for (scripts/release-gate-lib.mjs, check "note").
    assert.ok(read('shared/whatsnew.json').includes(`"${r.release}"`));
  }
  assert.equal(read('shared/whatsnew.json'), `${JSON.stringify(compiled, null, 2)}\n`, 'two spaces and a last newline: the same on every machine');
});

test('the base.win front page carries its line between the two markers, and links to its What’s new page', () => {
  const made = build(ROOT);
  assert.deepEqual(Object.keys(made.files).sort(), [...OUTPUTS].sort(), 'the front page has its markers, so both of its outputs are made');
  const front = read('apps/front/index.html');
  const compiled = JSON.parse(read('shared/whatsnew.json'));
  const between = front.slice(front.indexOf('<!-- version:begin'), front.indexOf('<!-- version:end -->'));
  assert.ok(front.indexOf('<footer') < front.indexOf('<!-- version:begin') && front.indexOf('<!-- version:end -->') < front.indexOf('</footer>'), 'in the footer');
  assert.match(between, new RegExp(`data-release="${compiled.latest}"`));
  assert.match(between, new RegExp(`<a href="whats-new\\.html#${compiled.latest}" aria-label="What changed in version [^"]+">What changed</a>`));
  assert.match(between, /<span data-when>Updated<\/span> <time datetime="\d{4}-\d\d-\d\d">[A-Z][a-z]{2} \d{1,2}, \d{4}<\/time>/);
  assert.doesNotMatch(between, /\([0-9a-f]{7}\)/, 'no commit: a file cannot name the commit that holds it');
  // Off base.win (the preview) the page says the version is not released yet.
  assert.match(front, /location\.hostname/);
  assert.match(front, /<span>Preview <span aria-hidden="true">·<\/span><\/span>/);
  assert.match(front, /Release day/);
  const page = read('apps/front/whats-new.html');
  for (const name of NOTES) {
    const id = name.replace(/\.md$/, '');
    assert.match(page, new RegExp(`<article id="${id}">`), `${id} is on the public page`);
    const { note } = parseNote(`docs/releases/${name}`, read(`docs/releases/${name}`));
    for (const it of note.items) assert.ok(page.includes(it.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')), `${id}: “${it.text}”`);
    if (typeof note.ok === 'string') assert.ok(!page.includes(note.ok), 'the owner’s written OK is not public words');
  }
  assert.doesNotMatch(page, /<script/i, 'the page runs nothing');
  assert.match(page, /<a class="back" href="\.\/">/);
  // A note's file is wrapped at about 76 columns; the page's paragraphs are not.
  const longer = [...page.matchAll(/<div class="words">([\s\S]*?)<\/div>/g)].map((m) => m[1]);
  assert.ok(longer.length, 'this week’s note has longer words');
  for (const words of longer) assert.doesNotMatch(words, /<br\b/i, 'no line break in the middle of a sentence');
});

// The front page's own few lines of script, run here with a stand-in page.
const frontScript = () => {
  const found = [...read('apps/front/index.html').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((src) => src.includes('footer .version'));
  assert.equal(found.length, 1, 'one script draws the version line');
  return found[0];
};
// → { when, added }: the word before the date, and what was put in front of the line.
const frontAt = (hostname, [y, m, d], release = '2026-12-04') => {
  const when = { textContent: 'Updated' };
  const added = [];
  const line = {
    querySelector: (sel) => (sel === '[data-when]' ? when : sel === 'time' ? { getAttribute: (name) => (name === 'datetime' ? release : null), dateTime: release } : null),
    insertAdjacentHTML: (where, html) => added.push([where, html]),
  };
  // Noon on that day where this runs: the page reads the reader's own calendar.
  class At extends Date { constructor(...args) { if (args.length) super(...args); else super(y, m - 1, d, 12); } }
  new Function('document', 'location', 'Date', frontScript())({ querySelector: (sel) => (sel === 'footer .version' ? line : null) }, { hostname }, At);
  return { when: when.textContent, added };
};

test('the front page: “Updated” at base.win from the release day on; before it, and on the preview, “Release day”', () => {
  for (const host of ['base.win', 'www.base.win']) {
    assert.deepEqual(frontAt(host, [2026, 12, 4]), { when: 'Updated', added: [] }, `${host}, on the day`);
    assert.deepEqual(frontAt(host, [2026, 12, 9]), { when: 'Updated', added: [] }, `${host}, after it`);
    assert.deepEqual(frontAt(host, [2027, 1, 2]), { when: 'Updated', added: [] }, `${host}, the next year`);
    // The page went out before its release day: never "Updated" with a day still to come.
    assert.deepEqual(frontAt(host, [2026, 12, 2]), { when: 'Release day', added: [] }, `${host}, two days before`);
    assert.deepEqual(frontAt(host, [2026, 12, 3]), { when: 'Release day', added: [] }, `${host}, the day before`);
    assert.deepEqual(frontAt(host, [2026, 2, 10]), { when: 'Release day', added: [] }, `${host}, months before (compared as dates, not as text of another length)`);
  }
  for (const host of ['base-win-preview.onrender.com', '127.0.0.1', 'staging.base.win', 'base.win.example']) {
    for (const day of [[2026, 12, 2], [2026, 12, 9]]) {
      const got = frontAt(host, day);
      assert.equal(got.when, 'Release day', host);
      assert.deepEqual(got.added, [['afterbegin', '<span>Preview <span aria-hidden="true">·</span></span> ']], host);
    }
  }
  // A front page with no line (no note yet): the script leaves it alone.
  new Function('document', 'location', 'Date', frontScript())({ querySelector: () => null }, { hostname: 'base.win' }, Date);
});

// ── On a copy ──
const NOTE = (release, items, more = {}) => `\`\`\`json\n${JSON.stringify({ release, items, ...more }, null, 2)}\n\`\`\`\n\nLonger words for ${release}.\n`;
// A front page as small as one can be: its look, and the two markers in its footer.
const FRONT_PAGE = `<!DOCTYPE html>\n<html lang="en">\n<head>\n<style>\n  body { margin: 0; }\n</style>\n</head>\n<body>\n<footer class="wrap">\n  <span>&copy; 2026 base.win</span>\n  <!-- version:begin (written by scripts/whatsnew-build.mjs) -->\n  <!-- version:end -->\n</footer>\n</body>\n</html>\n`;
const copy = () => {
  const dir = mkdtempSync(join(tmpdir(), 'whatsnew-'));
  mkdirSync(join(dir, 'docs/releases'), { recursive: true });
  mkdirSync(join(dir, 'shared/whatsnew-next'), { recursive: true });
  mkdirSync(join(dir, 'apps/front'), { recursive: true });
  writeFileSync(join(dir, 'apps/front/index.html'), FRONT_PAGE);
  writeFileSync(join(dir, 'shared/whatsnew-next/README.md'), 'The rule.\n');
  return dir;
};
const put = (dir, file, text) => writeFileSync(join(dir, file), text);
const has = (dir, file) => existsSync(join(dir, file));
const readIn = (dir, file) => readFileSync(join(dir, file), 'utf8');

test('build: newest first by date, then the weekly note, then -fix, -fix-2 … -fix-10; the newest 8 only', () => {
  const dir = copy();
  const fix = [{ kind: 'fix', text: 'A fix.' }];
  const names = ['2026-12-04', '2026-12-08-fix', '2026-12-08-fix-2', '2026-12-08-fix-9', '2026-12-08-fix-10', '2026-12-11', '2026-12-18', '2027-01-08', '2027-01-15', '2027-01-22'];
  for (const n of names) put(dir, `docs/releases/${n}.md`, NOTE(n.slice(0, 10), fix, n === '2026-12-11' ? { showFrom: '2026-12-15T10:00', next: [{ text: 'Next thing.' }], ok: 'yes' } : {}));
  const made = build(dir);
  assert.deepEqual(made.errors, []);
  const compiled = JSON.parse(made.files['shared/whatsnew.json']);
  assert.equal(compiled.latest, '2027-01-22');
  assert.deepEqual(compiled.releases.map((r) => r.id), ['2027-01-22', '2027-01-15', '2027-01-08', '2026-12-18', '2026-12-11', '2026-12-08-fix-10', '2026-12-08-fix-9', '2026-12-08-fix-2']);
  const dec11 = compiled.releases.find((r) => r.id === '2026-12-11');
  assert.deepEqual(dec11, { id: '2026-12-11', release: '2026-12-11', fix: 0, showFrom: '2026-12-15T10:00', items: fix, next: [{ text: 'Next thing.' }] });
  assert.equal(compiled.releases.find((r) => r.id === '2026-12-08-fix-10').fix, 10);
  // Every note is on the public page, the older ones too.
  for (const n of names) assert.match(made.files['apps/front/whats-new.html'], new RegExp(`id="${n}"`));
  assert.match(made.files['apps/front/whats-new.html'], /Longer words for 2026-12-04\./);
  assert.ok(!made.files['apps/front/whats-new.html'].includes('"ok"') && !/>yes</.test(made.files['apps/front/whats-new.html']), 'the owner’s OK is not public words');
});

// A made-up release, written the way a real note is (docs/releases/): its
// own title, sections and sub-sections, paragraphs and list items wrapped at
// about 76 columns, a list item's later lines indented under its first.
const LONGER = [
  '# Release of Friday, March 5, 2027',
  '',
  'One change and two fixes. The change takes effect when the release goes',
  'out on Friday. There is nothing to turn on, and nothing you have saved is',
  'altered.',
  '',
  '## Changes',
  '',
  '### A list reads "Shift lead"',
  '',
  'A second paragraph, with **bold** words and a [link](https://example.org/a)',
  'that runs on.',
  '',
  '- Shifts',
  '- the report "Hours by week": the column that names who led each shift,',
  '  where it showed a number',
  '',
  '## Fixes',
  '',
  '- **Shifts.** A shift that ends after midnight is counted on the day it',
  '  began. It was counted on the next day.',
  '- **Print.** A walking list prints its last page.',
  '',
  '> A quoted line',
  '> and its second half.',
  '',
  'Last words.',
].join('\n');

test('build: the longer words, wrapped in the note’s file, are flowing paragraphs on the public page', () => {
  const dir = copy();
  put(dir, 'docs/releases/2027-03-05.md', `\`\`\`json\n${JSON.stringify({ release: '2027-03-05', items: [{ kind: 'fix', text: 'A fix.' }], next: [{ text: 'A next thing.' }], ok: null }, null, 2)}\n\`\`\`\n\n${LONGER}\n`);
  const made = build(dir);
  assert.deepEqual(made.errors, []);
  const page = made.files['apps/front/whats-new.html'];
  const longer = /<div class="words">([\s\S]*?)<\/div>/.exec(page)?.[1] ?? '';
  assert.doesNotMatch(longer, /<br\b/i, 'no line break in the middle of a sentence');
  assert.ok(longer.includes('<p>One change and two fixes. The change takes effect when the release goes out on Friday. There is nothing to turn on, and nothing you have saved is altered.</p>'), longer);
  assert.ok(longer.includes('<p>A second paragraph, with <strong>bold</strong> words and a <a href="https://example.org/a" rel="noopener">link</a> that runs on.</p>'), 'a blank line still parts two paragraphs, and their words keep their marks');
  assert.ok(longer.includes('<ul><li>Shifts</li><li>the report &quot;Hours by week&quot;: the column that names who led each shift, where it showed a number</li></ul>'), 'a list keeps one item to a line, and an item wrapped in the file is whole');
  assert.ok(longer.includes('<li><strong>Shifts.</strong> A shift that ends after midnight is counted on the day it began. It was counted on the next day.</li><li><strong>Print.</strong> A walking list prints its last page.</li>'), longer);
  assert.match(longer, /<blockquote>[\s\S]*A quoted line and its second half\.[\s\S]*<\/blockquote>/, 'a quote flows too');
  assert.ok(longer.includes('<p>Last words.</p>'));
});

test('build: a note’s own title, sections and sub-sections sit beside the release’s lists, one level apart, none skipped', () => {
  const dir = copy();
  put(dir, 'docs/releases/2027-03-05.md', `\`\`\`json\n${JSON.stringify({ release: '2027-03-05', items: [{ kind: 'fix', text: 'A fix.' }], next: [{ text: 'A next thing.' }], ok: null }, null, 2)}\n\`\`\`\n\n${LONGER}\n`);
  const page = build(dir).files['apps/front/whats-new.html'];
  const article = /<article id="2027-03-05">([\s\S]*?)<\/article>/.exec(page)[1];
  const outline = [...article.matchAll(/<h([1-6])>([\s\S]*?)<\/h\1>/g)].map((m) => `${m[1]} ${m[2]}`);
  // The release's own heading and lists, then the note's words: its title is
  // a heading beside "Next week", not one inside it.
  assert.deepEqual(outline, [
    '2 Version 2027-03-05',
    '3 Fixed',
    '3 Next week',
    '3 Release of Friday, March 5, 2027',
    '4 Changes',
    '5 A list reads &quot;Shift lead&quot;',
    '4 Fixes',
  ]);
  // No level is skipped on the way down, in this note or in this week's.
  for (const text of [page, read('apps/front/whats-new.html')]) {
    const levels = [...text.matchAll(/<h([1-6])[ >]/g)].map((m) => Number(m[1]));
    assert.ok(levels.length > 2);
    levels.forEach((level, k) => assert.ok(k === 0 || level <= levels[k - 1] + 1, `h${levels[k - 1]} is followed by h${level}`));
  }
  // The three levels of a note's words are told apart on the page, largest first.
  const size = (h) => Number(new RegExp(`\\.notes \\.words ${h} \\{[^}]*font-size: (\\d+)px`).exec(page)?.[1]);
  assert.ok(size('h3') > size('h4') && size('h4') > size('h5') && size('h5') >= 15, `${size('h3')} / ${size('h4')} / ${size('h5')}`);
});

test('build: a broken note is named, and nothing is written over', () => {
  const dir = copy();
  put(dir, 'docs/releases/2026-12-04.md', NOTE('2026-12-04', [{ kind: 'fix', text: 'A fix.' }]));
  put(dir, 'docs/releases/next.md', '# not a note\n');
  const made = build(dir);
  assert.equal(made.errors.length > 0, true);
  assert.match(made.errors.join('\n'), /next\.md/);
  assert.equal(check(dir).ok, false);
});

test('build with no note at all: an empty list, and a front page that names no version', () => {
  const dir = copy();
  const made = build(dir);
  assert.deepEqual(made.errors, []);
  assert.deepEqual(JSON.parse(made.files['shared/whatsnew.json']).releases, []);
  assert.equal(JSON.parse(made.files['shared/whatsnew.json']).latest, null);
  assert.doesNotMatch(made.files['apps/front/index.html'], /Version \d/);
});

test('--cut: the files become the note (fixes, new, changes), they go, and a second run refuses', () => {
  const dir = copy();
  put(dir, 'docs/releases/2026-12-04.md', NOTE('2026-12-04', [{ kind: 'fix', text: 'An older fix.' }]));
  put(dir, 'shared/whatsnew-next/b-maps.json', JSON.stringify([{ kind: 'change', text: 'A change.' }, { kind: 'fix', text: 'Fix two.' }]));
  put(dir, 'shared/whatsnew-next/a-calendar.json', JSON.stringify([{ kind: 'fix', text: 'Fix one.' }, { kind: 'new', feature: 'maps.choice', text: 'A new thing.' }]));
  const done = cut(dir, '2026-12-11');
  assert.deepEqual(done.errors, []);
  assert.deepEqual(done.used, ['a-calendar', 'b-maps']);
  const p = parseNote('docs/releases/2026-12-11.md', readIn(dir, 'docs/releases/2026-12-11.md'));
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.note.items, [
    { kind: 'fix', text: 'Fix one.' }, { kind: 'fix', text: 'Fix two.' },
    { kind: 'new', feature: 'maps.choice', text: 'A new thing.' },
    { kind: 'change', text: 'A change.' },
  ]);
  assert.equal(p.note.release, '2026-12-11');
  assert.ok(!has(dir, 'shared/whatsnew-next/a-calendar.json') && !has(dir, 'shared/whatsnew-next/b-maps.json'), 'the files are gone');
  assert.ok(has(dir, 'shared/whatsnew-next/README.md'), 'the README stays');
  assert.equal(JSON.parse(readIn(dir, 'shared/whatsnew.json')).latest, '2026-12-11', 'the compiled copy is rebuilt');
  assert.match(readIn(dir, 'apps/front/index.html'), /data-release="2026-12-11"/);
  assert.deepEqual(stale(dir), []);
  // Again: the note is there.
  put(dir, 'shared/whatsnew-next/c-late.json', JSON.stringify([{ kind: 'fix', text: 'Late.' }]));
  const again = cut(dir, '2026-12-11');
  assert.match(again.errors.join(' '), /already/);
  assert.ok(has(dir, 'shared/whatsnew-next/c-late.json'), 'a refused run deletes nothing');
});

test('--cut --only: an urgent fix takes its own file and leaves the rest on the list', () => {
  const dir = copy();
  put(dir, 'docs/releases/2026-12-04.md', NOTE('2026-12-04', [{ kind: 'fix', text: 'An older fix.' }]));
  put(dir, 'shared/whatsnew-next/ptw-blank.json', JSON.stringify([{ kind: 'fix', text: 'Path to win shows its numbers again.' }]));
  put(dir, 'shared/whatsnew-next/maps.json', JSON.stringify([{ kind: 'change', text: 'A change.' }]));
  const done = cut(dir, '2026-12-08-fix', { only: ['ptw-blank'] });
  assert.deepEqual(done.errors, []);
  const p = parseNote('docs/releases/2026-12-08-fix.md', readIn(dir, 'docs/releases/2026-12-08-fix.md'));
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.note.items, [{ kind: 'fix', text: 'Path to win shows its numbers again.' }]);
  assert.ok(has(dir, 'shared/whatsnew-next/maps.json'), 'the rest stay');
  assert.ok(!has(dir, 'shared/whatsnew-next/ptw-blank.json'));
  assert.equal(JSON.parse(readIn(dir, 'shared/whatsnew.json')).latest, '2026-12-08-fix');
});

test('--cut refuses: a name that is no version, nothing to cut, a file that is not there, an urgent fix holding a change', () => {
  const dir = copy();
  assert.match(cut(dir, 'next').errors.join(' '), /yyyy-mm-dd/);
  assert.match(cut(dir, '2026-12-11').errors.join(' '), /nothing/i);
  put(dir, 'shared/whatsnew-next/maps.json', JSON.stringify([{ kind: 'change', text: 'A change.' }]));
  assert.match(cut(dir, '2026-12-11', { only: ['calendar'] }).errors.join(' '), /calendar/);
  assert.match(cut(dir, '2026-12-08-fix').errors.join(' '), /fixes only/);
  assert.ok(has(dir, 'shared/whatsnew-next/maps.json') && !has(dir, 'docs/releases/2026-12-08-fix.md'), 'nothing written, nothing deleted');
  put(dir, 'shared/whatsnew-next/bad.json', '[{ "kind": "fix", "text": "" }]');
  assert.match(cut(dir, '2026-12-11').errors.join(' '), /bad\.json/);
});

test('run as a program: writes, --check says what is stale and exits 1', () => {
  const dir = copy();
  put(dir, 'docs/releases/2026-12-04.md', NOTE('2026-12-04', [{ kind: 'fix', text: 'A fix.' }]));
  const run = (...args) => spawnSync(process.execPath, [join(ROOT, 'scripts/whatsnew-build.mjs'), '--root', dir, ...args], { encoding: 'utf8' });
  const first = run('--check');
  assert.equal(first.status, 1, first.stdout + first.stderr);
  assert.match(first.stdout + first.stderr, /shared\/whatsnew\.json/);
  assert.equal(run().status, 0);
  assert.equal(run('--check').status, 0);
  put(dir, 'docs/releases/2026-12-11.md', NOTE('2026-12-11', [{ kind: 'fix', text: 'Another.' }]));
  assert.equal(run('--check').status, 1);
});

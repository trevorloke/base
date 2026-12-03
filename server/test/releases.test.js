// The release notes and what is made from them (FINEPRINT 3, GATE.md 5.2):
//   · every docs/releases/*.md is a note the gate's own parser accepts, its
//     name once, and nothing but notes sits directly in that folder (the
//     gate reads every .md there: a README would stop Promote);
//   · no item says a word from the neutral lists;
//   · every shared/whatsnew-next/*.json (the changes in no note yet, one
//     file per pull request) has a good name and good items;
//   · shared/whatsnew.json is what scripts/whatsnew-build.mjs makes from
//     the notes now: a stale file fails here. It is the script's one
//     output; the public website holds none of it
//     (server/test/front-no-version.test.js);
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

test('a note’s heading names the day of its file, the day it reached production, and no note names a planned day', () => {
  for (const name of NOTES) {
    const text = read(`docs/releases/${name}`);
    const { date } = parseId(name.replace(/\.md$/, ''));
    const day = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
    const heading = /^# (.+)$/m.exec(text.replace(/^```json[\s\S]*?```/, ''))?.[1];
    if (heading) assert.match(heading, new RegExp(`${day.replace(/,/g, ',?')}$`), `${name}: its heading says ${day}`);
    // The words the line no longer has: a note is never "before its day".
    assert.doesNotMatch(text, /Release day|before its day/i, `${name}: a note's day is the day it shipped`);
  }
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

test('the compiled copy is what the script makes now, and it is the script’s one output', () => {
  const made = build(ROOT);
  assert.deepEqual(made.errors, []);
  assert.ok(made.files['shared/whatsnew.json'], 'the compiled copy');
  assert.deepEqual(Object.keys(made.files), OUTPUTS);
  assert.deepEqual(OUTPUTS, ['shared/whatsnew.json']);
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

// ── On a copy ──
const NOTE = (release, items, more = {}) => `\`\`\`json\n${JSON.stringify({ release, items, ...more }, null, 2)}\n\`\`\`\n\nLonger words for ${release}.\n`;
const copy = () => {
  const dir = mkdtempSync(join(tmpdir(), 'whatsnew-'));
  mkdirSync(join(dir, 'docs/releases'), { recursive: true });
  mkdirSync(join(dir, 'shared/whatsnew-next'), { recursive: true });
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
  // The owner's OK and a note's longer words stay in the note.
  assert.deepEqual(Object.keys(made.files), ['shared/whatsnew.json']);
  assert.ok(!made.files['shared/whatsnew.json'].includes('"ok"') && !made.files['shared/whatsnew.json'].includes('Longer words'));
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

test('build with no note at all: an empty list', () => {
  const dir = copy();
  const made = build(dir);
  assert.deepEqual(made.errors, []);
  assert.deepEqual(JSON.parse(made.files['shared/whatsnew.json']).releases, []);
  assert.equal(JSON.parse(made.files['shared/whatsnew.json']).latest, null);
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
  assert.deepEqual(done.wrote, ['shared/whatsnew.json']);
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

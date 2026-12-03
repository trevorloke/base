// What is made from the release notes (FINEPRINT 3; GATE.md 5.2).
//
//   node scripts/whatsnew-build.mjs                    write the outputs
//   node scripts/whatsnew-build.mjs --check            exit 1 when one is stale (server/test/releases.test.js asks the same)
//   node scripts/whatsnew-build.mjs --cut 2026-12-11   Wednesday: the unreleased list becomes that release's note,
//                                                      named for the day it will be promoted (the gate
//                                                      refuses a note dated any other day: docs/PROMOTE.md)
//   node scripts/whatsnew-build.mjs --cut 2026-12-08-fix --only <name> [--only <name>]
//                                                      an urgent fix: only its own file becomes the note
//     --root <dir>   another checkout (tests)
//
// In:  docs/releases/<yyyy-mm-dd>[-fix[-n]].md   the notes, each parsed by the
//                                                release gate's own parseNote, so the
//                                                gate and this script never disagree
//      shared/whatsnew-next/<name>.json          one small file per pull request:
//                                                what a client or tester would notice,
//                                                in no note yet
// Out: shared/whatsnew.json        the newest 8 notes, newest first (the app's What changed
//                                  page, the server's and the control centre's version line;
//                                  the gate looks in it for "<the newest release's date>")
// Nothing else. The public website names no version and has no What changed
// page (server/test/front-no-version.test.js): this script neither reads nor
// writes its folder. A note's longer words stay in the note's own file.
//
// --cut writes docs/releases/<id>.md from the files (fixes, then new, then
// changes), deletes them and rebuilds. It refuses when the note is there
// already. Then it lists the merges since the last note that added no file,
// so nothing ships unsaid. The editor trims the words, adds showFrom, next
// and ok, and runs this script again with no argument.
import { readFileSync, writeFileSync, readdirSync, existsSync, unlinkSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNote } from './release-gate-lib.mjs';
import { NEXT_NAME, cleanItems, compareIds, goodItem, inNoteOrder, parseId } from '../shared/version.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KEEP = 8;
const NOTES_DIR = 'docs/releases';
const NEXT_DIR = 'shared/whatsnew-next';
const COMPILED = 'shared/whatsnew.json';
export const OUTPUTS = [COMPILED];
const HEAD = 'Built by scripts/whatsnew-build.mjs from docs/releases/. Do not edit; run the script.';

const ls = (dir) => (existsSync(dir) ? readdirSync(dir).sort() : []);
const readOr = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null);

// Every note, newest first: [{ id, date, fix, note }], and what is wrong.
const readNotes = (root) => {
  const errors = [];
  const notes = [];
  for (const name of ls(join(root, NOTES_DIR))) {
    const path = `${NOTES_DIR}/${name}`;
    // The gate reads every .md here; anything else in the folder is as wrong.
    if (!name.endsWith('.md')) { errors.push(`${path}: only release notes sit in ${NOTES_DIR}/`); continue; }
    const text = readFileSync(join(root, path), 'utf8');
    const p = parseNote(path, text);
    if (!p.ok) { errors.push(...p.errors); continue; }
    const id = parseId(name.slice(0, -3));
    notes.push({ ...id, note: p.note });
  }
  notes.sort((a, b) => compareIds(b.id, a.id));
  return { notes, errors };
};

// One entry of the compiled copy. The owner's OK and the longer words stay in the note.
const entryOf = ({ id, date, fix, note }) => {
  const out = { id, release: date, fix };
  if (typeof note.showFrom === 'string' && note.showFrom) out.showFrom = note.showFrom;
  out.items = cleanItems(note.items);
  const next = (Array.isArray(note.next) ? note.next : []).filter((n) => typeof n?.text === 'string' && n.text.trim()).map((n) => ({ text: n.text }));
  if (next.length) out.next = next;
  return out;
};

// Files in, outputs out: nothing is read but the checkout at `root`, nothing written.
// → { files: { path: text }, errors: [...] }
export const build = (root = ROOT) => {
  const { notes, errors } = readNotes(root);
  const releases = notes.slice(0, KEEP).map(entryOf);
  const compiled = { _: HEAD, latest: releases[0]?.id ?? null, releases };
  const files = { [COMPILED]: `${JSON.stringify(compiled, null, 2)}\n` };
  return { files, errors };
};

// The outputs that are not what build() makes now.
export const stale = (root = ROOT) => {
  const made = build(root);
  return Object.entries(made.files).filter(([file, text]) => readOr(join(root, file)) !== text).map(([file]) => file);
};
export const check = (root = ROOT) => {
  const made = build(root);
  const old = made.errors.length ? [] : stale(root);
  return { ok: !made.errors.length && !old.length, errors: made.errors, stale: old };
};
export const write = (root = ROOT) => {
  const made = build(root);
  if (made.errors.length) return { errors: made.errors, wrote: [] };
  const wrote = [];
  for (const [file, text] of Object.entries(made.files)) {
    if (readOr(join(root, file)) === text) continue;
    writeFileSync(join(root, file), text);
    wrote.push(file);
  }
  return { errors: [], wrote };
};

// ── The unreleased list ──
// → { files: [{ name, items }], errors }
export const readNext = (root = ROOT) => {
  const files = [];
  const errors = [];
  for (const file of ls(join(root, NEXT_DIR))) {
    if (file === 'README.md') continue;
    const path = `${NEXT_DIR}/${file}`;
    const name = file.replace(/\.json$/, '');
    if (!file.endsWith('.json') || !NEXT_NAME.test(name)) { errors.push(`${path}: name it <branch>.json (lower-case letters, digits, hyphens)`); continue; }
    let list;
    try { list = JSON.parse(readFileSync(join(root, path), 'utf8')); } catch (e) { errors.push(`${path}: not valid JSON (${e.message})`); continue; }
    if (!Array.isArray(list) || !list.length || !list.every(goodItem)) { errors.push(`${path}: a list of { "kind": "fix" | "new" | "change", "text": one line of 90 characters or fewer } (a new item also names its "feature")`); continue; }
    files.push({ name, items: cleanItems(list) });
  }
  return { files, errors };
};

// → { errors, used: [names], note: path, wrote: [...] }
export const cut = (root = ROOT, id, { only = [] } = {}) => {
  const p = parseId(id);
  if (!p) return { errors: [`“${id}” is not a release’s name: use <yyyy-mm-dd>, or <yyyy-mm-dd>-fix for an urgent fix (-fix-2 for a second one that day)`], used: [] };
  const path = `${NOTES_DIR}/${p.id}.md`;
  if (existsSync(join(root, path))) return { errors: [`${path} is already there: edit it by hand, then run this script with no argument`], used: [] };
  const before = build(root);
  if (before.errors.length) return { errors: before.errors, used: [] };
  const { files, errors } = readNext(root);
  if (errors.length) return { errors, used: [] };
  const missing = only.filter((n) => !files.some((f) => f.name === n));
  if (missing.length) return { errors: missing.map((n) => `${NEXT_DIR}/${n}.json is not there (--only ${n})`), used: [] };
  const chosen = only.length ? files.filter((f) => only.includes(f.name)) : files;
  if (!chosen.length) return { errors: [`Nothing to cut: ${NEXT_DIR}/ holds no file. A release with nothing to say still needs its note; write ${path} by hand (docs/PROMOTE.md shows one).`], used: [] };
  const items = inNoteOrder(chosen.flatMap((f) => f.items));
  const text = `\`\`\`json\n${JSON.stringify({ release: p.date, items, next: [], ok: null }, null, 2)}\n\`\`\`\n`;
  const parsed = parseNote(path, text);
  if (!parsed.ok) return { errors: parsed.errors, used: [] };
  mkdirSync(join(root, NOTES_DIR), { recursive: true });
  writeFileSync(join(root, path), text);
  for (const f of chosen) unlinkSync(join(root, NEXT_DIR, `${f.name}.json`));
  const done = write(root);
  return { errors: done.errors, used: chosen.map((f) => f.name), note: path, wrote: done.wrote };
};

// The merges on this branch since the newest note before `id` was added
// that brought no file for the list: read from git on the builder's
// machine, for a person to look over. null when git cannot say.
export const unsaidMerges = (root = ROOT, id = null) => {
  const git = (...args) => {
    const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  const older = ls(join(root, NOTES_DIR)).map((n) => n.replace(/\.md$/, '')).filter((n) => parseId(n) && n !== id).sort(compareIds).pop();
  const since = older ? git('log', '-1', '--format=%H', '--diff-filter=A', '--', `${NOTES_DIR}/${older}.md`) : null;
  const log = git('log', '--first-parent', '--merges', '--format=%H\t%s', since ? `${since}..HEAD` : 'HEAD', ...(since ? [] : ['-30']));
  if (log === null) return null;
  const out = [];
  for (const row of log.split('\n').filter(Boolean)) {
    const [sha, subject] = row.split('\t');
    const changed = git('diff', '--name-only', `${sha}^1`, sha, '--', NEXT_DIR, NOTES_DIR);
    if (changed === null || changed === '') out.push({ sha: sha.slice(0, 7), subject });
  }
  return out;
};

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const args = process.argv.slice(2);
  const take = (flag) => { const out = []; for (let i = args.indexOf(flag); i >= 0; i = args.indexOf(flag)) { out.push(args[i + 1]); args.splice(i, 2); } return out; };
  const root = take('--root').pop() || ROOT;
  const cutId = take('--cut').pop();
  const only = take('--only').filter(Boolean);
  const say = (lines) => { for (const l of lines) console.error(l); };
  if (cutId !== undefined) {
    const done = cut(root, cutId, { only });
    if (done.errors.length) { say(done.errors); process.exit(1); }
    console.log(`Wrote ${done.note} from ${done.used.map((n) => `${n}.json`).join(', ')}, and deleted ${done.used.length === 1 ? 'it' : 'them'}.`);
    for (const f of done.wrote) console.log(`Rebuilt ${f}`);
    const unsaid = unsaidMerges(root, parseId(cutId).id);
    if (unsaid === null) console.log('git could not list the merges since the last note: look them over by hand.');
    else if (unsaid.length) {
      console.log(`\nMerged since the last note with no file in ${NEXT_DIR}/ (say it in the note if a client or tester would notice):`);
      for (const m of unsaid) console.log(`  ${m.sha}  ${m.subject}`);
    } else console.log('Every merge since the last note brought its file.');
    console.log(`\nNow trim the words in ${done.note}, add showFrom, next and ok, write the longer words under the block, and run: node scripts/whatsnew-build.mjs`);
  } else if (args.includes('--check')) {
    const r = check(root);
    if (r.errors.length) say(r.errors);
    for (const f of r.stale) console.error(`${f} is stale: run node scripts/whatsnew-build.mjs and commit it`);
    process.exit(r.ok ? 0 : 1);
  } else {
    const r = write(root);
    if (r.errors.length) { say(r.errors); process.exit(1); }
    console.log(r.wrote.length ? r.wrote.map((f) => `Wrote ${f}`).join('\n') : 'Nothing to write: every output is current.');
  }
}

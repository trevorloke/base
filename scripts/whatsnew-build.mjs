// What is made from the release notes (FINEPRINT 3; GATE.md 5.2).
//
//   node scripts/whatsnew-build.mjs                    write the outputs
//   node scripts/whatsnew-build.mjs --check            exit 1 when one is stale (server/test/releases.test.js asks the same)
//   node scripts/whatsnew-build.mjs --cut 2026-12-11   Wednesday: the unreleased list becomes that release's note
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
//      apps/front/index.html       the version line, between its two markers in the footer
//      apps/front/whats-new.html   every note, items and longer words, each under id="<id>"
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
import { NEXT_NAME, cleanItems, compareIds, dateWords, goodItem, idLabel, inNoteOrder, lineOf, parseId, versionOf } from '../shared/version.js';
import { blocksOf, drawBlocks, escapeHtml } from '../shared/markdown.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KEEP = 8;
const NOTES_DIR = 'docs/releases';
const NEXT_DIR = 'shared/whatsnew-next';
const COMPILED = 'shared/whatsnew.json';
const FRONT = 'apps/front/index.html';
const FRONT_NOTES = 'apps/front/whats-new.html';
export const OUTPUTS = [COMPILED, FRONT, FRONT_NOTES];
const BEGIN = '<!-- version:begin (written by scripts/whatsnew-build.mjs) -->';
const END = '<!-- version:end -->';
const HEAD = 'Built by scripts/whatsnew-build.mjs from docs/releases/. Do not edit; run the script.';

const ls = (dir) => (existsSync(dir) ? readdirSync(dir).sort() : []);
const readOr = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null);

// Every note, newest first: [{ id, date, fix, note, words }], and what is wrong.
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
    const words = text.trimStart().replace(/^```json[ \t]*\r?\n[\s\S]*?\r?\n```[ \t]*\r?\n?/, '').trim();
    notes.push({ ...id, note: p.note, words });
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

// ── The front page (a static file: no server, no build step) ──
// The version's name and date, without a commit: a file cannot name the
// commit that holds it.
const frontLine = (compiled) => {
  const line = lineOf(versionOf({ env: 'production', whatsnew: compiled }));
  if (!line.version) return '';
  const { id, label } = line.version;
  // Each part keeps the dot after it, so a wrapped row never starts with one.
  const dot = '<span aria-hidden="true">·</span>';
  return `<span class="version" data-release="${escapeHtml(id)}"><span>Version ${escapeHtml(label)} ${dot}</span> <span><span data-when>Updated</span> <time datetime="${line.when.date}">${dateWords(line.when.date)}</time> ${dot}</span> <a href="whats-new.html#${escapeHtml(id)}" aria-label="What changed in version ${escapeHtml(label)}">What changed</a></span>`;
};
const withLine = (html, line) => {
  const a = html.indexOf(BEGIN);
  const b = html.indexOf(END);
  if (a < 0 || b < a) return null;
  return `${html.slice(0, a + BEGIN.length)}\n${line ? `  ${line}\n` : ''}  ${html.slice(b)}`;
};

const HEADINGS = { fix: 'Fixed', change: 'Changed', new: 'New' };
const ORDER = ['fix', 'change', 'new'];
const noteHtml = ({ id, date, note, words }) => {
  const items = cleanItems(note.items);
  const groups = ORDER.filter((k) => items.some((it) => it.kind === k)).map((k) => `    <h3>${HEADINGS[k]}</h3>
    <ul>
${items.filter((it) => it.kind === k).map((it) => `      <li>${escapeHtml(it.text)}${k === 'new' ? ' <span class="off">Off until a manager turns it on.</span>' : ''}</li>`).join('\n')}
    </ul>`);
  const next = (Array.isArray(note.next) ? note.next : []).filter((n) => typeof n?.text === 'string' && n.text.trim());
  // The longer words. A note has its own title (#), sections (##) and
  // sub-sections (###): the title is a heading beside the release's lists
  // (h3, as "Fixed" is), never one inside "Next week", and the rest follow
  // one level apart. A note's file is wrapped at about 76 columns; on the
  // page a paragraph (and a quote) flows as one, so a line's end in the file
  // is a space, never a break in the middle of a sentence. A blank line
  // still parts paragraphs.
  const flow = (b) => (b.t === 'h' ? { ...b, level: Math.min(b.level + 1, 6) }
    : b.t === 'p' || b.t === 'quote' ? { ...b, lines: [b.lines.map((l) => l.trim()).filter(Boolean).join(' ')] } : b);
  const long = words ? drawBlocks(blocksOf(words).map(flow)) : '';
  return `  <article id="${escapeHtml(id)}">
    <h2>Version ${escapeHtml(idLabel(id))}</h2>
    <p class="when"><time datetime="${date}">${dateWords(date)}</time></p>
${groups.join('\n')}${next.length ? `
    <h3>Next week</h3>
    <ul>
${next.map((n) => `      <li>${escapeHtml(n.text)}</li>`).join('\n')}
    </ul>` : ''}${long ? `
    <div class="words">
${long}
    </div>` : ''}
  </article>`;
};
// The page wears the front page's own look: its <style> is read from
// apps/front/index.html, so the two never drift.
const notesPage = (notes, front) => {
  const style = /<style>([\s\S]*?)<\/style>/.exec(front || '')?.[1] ?? '';
  return `<!DOCTYPE html>
<!-- ${HEAD} -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>What changed · base.win</title>
<meta name="description" content="What changed in each base.win release: fixes, changes and new things, in plain words.">
<style>${style}
  .notes.wrap { max-width: 860px; padding-top: clamp(24px, 5vw, 56px); padding-bottom: clamp(40px, 7vw, 88px); }
  .notes h1 { font-size: clamp(32px, 4.4vw, 52px); max-width: none; }
  .notes article { border-top: 1px solid var(--line); padding: 28px 0 8px; }
  .notes article h2 { font-size: clamp(22px, 3vw, 30px); margin: 0 0 4px; max-width: none; }
  .notes .when { color: var(--muted); margin: 0 0 16px; font-size: 15px; }
  .notes h3 { font-family: var(--display); font-size: 17px; margin: 20px 0 6px; }
  .notes h4, .notes h5, .notes h6 { font-family: var(--display); font-size: 16px; margin: 16px 0 6px; }
  .notes .words h3 { font-size: 20px; margin-top: 28px; }
  .notes .words h4 { font-size: 17px; margin-top: 22px; }
  .notes .words h5 { font-size: 15px; }
  .notes ul { margin: 0 0 12px; padding-left: 22px; }
  .notes li { margin: 0 0 6px; }
  .notes .off { color: var(--muted); }
  .notes .words { color: var(--muted); max-width: 68ch; }
  .notes .back { display: inline-block; min-height: 24px; margin: 0 0 20px; }
  @media print { header.wrap, footer.wrap, .notes .back { display: none; } }
</style>
</head>
<body>

<header class="wrap">
  <a class="mark" href="./" aria-label="base.win home">base<span>.</span>win</a>
</header>

<main class="notes wrap">
  <a class="back" href="./">Back to base.win</a>
  <h1>What changed</h1>
${notes.length ? notes.map(noteHtml).join('\n') : '  <p>No release yet.</p>'}
</main>

<footer class="wrap">
  <span>&copy; 2026 base.win</span>
</footer>

</body>
</html>
`;
};

// Files in, outputs out: nothing is read but the checkout at `root`, nothing written.
// → { files: { path: text }, errors: [...] }
export const build = (root = ROOT) => {
  const { notes, errors } = readNotes(root);
  const releases = notes.slice(0, KEEP).map(entryOf);
  const compiled = { _: HEAD, latest: releases[0]?.id ?? null, releases };
  const files = { [COMPILED]: `${JSON.stringify(compiled, null, 2)}\n` };
  // The front page takes its line once its footer has the two markers
  // (server/test/releases.test.js says they are there).
  const front = readOr(join(root, FRONT));
  const lined = front === null ? null : withLine(front, frontLine(compiled));
  if (lined !== null) {
    files[FRONT] = lined;
    files[FRONT_NOTES] = notesPage(notes, front);
  }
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

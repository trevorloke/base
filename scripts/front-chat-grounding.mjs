// The front page chat's grounding: everything the chat may say, made from the
// public website's own words and nothing else (server/lib/frontchat/).
//   · the front page, apps/front/index.html: its main part and its footer,
//     as plain text with its headings, lists and questions kept;
//   · the links on it (Book a call, the email address, the demo, and the
//     site's own pages such as /pricing/, written out as https://base.win/…);
//   · the newest note in docs/releases/, what it says is new or changed,
//     without its title, its date or its opening lines (the website never
//     names a version or a release date: front-no-version.test.js).
// The server's image holds neither apps/ nor docs/ (.dockerignore, the
// Dockerfile), so the result is written into the server's folder and kept in
// git: server/lib/frontchat/grounding.md. It is made the same way every time
// (no date, no clock, no random order), so the chat's system prompt is the
// same bytes on every request and the API's cache holds it.
//   node scripts/front-chat-grounding.mjs           write it
//   node scripts/front-chat-grounding.mjs --check   exit 1 if it is out of date
// server/test/front-chat.test.js fails while the file in git is out of date.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const OUTPUT = `${ROOT}server/lib/frontchat/grounding.md`;

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'use', 'wbr', 'path', 'rect', 'circle']);
const BLOCK = new Set(['p', 'div', 'section', 'ul', 'ol', 'li', 'details', 'summary', 'figure', 'figcaption', 'blockquote', 'footer', 'header', 'nav', 'h1', 'h2', 'h3', 'h4', 'br', 'dl', 'dt', 'dd']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', mdash: '—', ndash: '–', hellip: '…', times: '×', middot: '·', copy: '©' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENTITIES[e.toLowerCase()] ?? m;
});

// HTML → plain text with light marks: "## " for a heading, "- " for a list
// item, "### " for a question's summary. Anything aria-hidden, a drawing, a
// script or a style is left out; words only a screen reader hears are kept
// ("/mo" is drawn, " a month" is said).
export const textOf = (html) => {
  const out = [];
  const stack = [];
  const hidden = () => stack.some((f) => f.hidden);
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)/g;
  for (let m; (m = re.exec(html));) {
    if (m[4] != null) { if (!hidden()) out.push(decode(m[4]).replace(/\s+/g, ' ')); continue; }
    if (!m[2]) continue;
    const tag = m[2].toLowerCase();
    const attrs = m[3] || '';
    if (m[1]) { // closing
      const i = stack.map((f) => f.tag).lastIndexOf(tag);
      if (i >= 0) stack.length = i;
      if (BLOCK.has(tag) && !hidden()) out.push('\n');
      else if ((tag === 'a' || tag === 'button') && !hidden()) out.push(' ');
      continue;
    }
    const selfClosing = /\/\s*$/.test(attrs) || VOID.has(tag);
    const hide = /\baria-hidden="true"/.test(attrs) || ['svg', 'script', 'style', 'template'].includes(tag) || /\bhidden\b(?!=)/.test(attrs.replace(/"[^"]*"/g, ''));
    if (!hidden() && BLOCK.has(tag)) {
      out.push('\n');
      if (/^h[1-4]$/.test(tag)) out.push('## ');
      else if (tag === 'li') out.push('- ');
      else if (tag === 'summary') out.push('### ');
    }
    if (!selfClosing) stack.push({ tag, hidden: hide });
  }
  return out.join('')
    .replace(/ \(opens in a new tab\)/g, '')
    .replace(/: see it in the demo/g, '')
    .split('\n').map((l) => l.replace(/\s+/g, ' ').replace(/ ([,.;:!?])/g, '$1').trim())
    .filter((l, i, all) => l && !(/^(##|###|-)$/.test(l)))
    .join('\n')
    .replace(/^(- )?## /gm, '## ')
    .replace(/^- ### /gm, '### ');
};

// The page's links, each once, in the order they first appear. The site's own
// pages (href="/pricing/") are written out in full, so the chat can give them.
export const linksOf = (html) => {
  const seen = new Map();
  for (const m of html.matchAll(/<a\b[^>]*\bhref="((?:https?:|mailto:|\/(?!\/))[^"]*)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const href = decode(m[1]).replace(/^\//, 'https://base.win/');
    if (seen.has(href)) continue;
    const words = textOf(m[2]).replace(/\n/g, ' ').trim();
    seen.set(href, words);
  }
  return [...seen].map(([href, words]) => `- ${words || href}: ${href.replace(/^mailto:/, '')}`);
};

// The newest note: what it says is new or changed, from its first "## "
// section on. Its title, date line, opening paragraph and the JSON block
// above them are left out.
export const newestNote = (dir = `${ROOT}docs/releases`) => {
  const names = readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f)).sort();
  if (!names.length) return '';
  const md = readFileSync(`${dir}/${names.at(-1)}`, 'utf8');
  const from = md.search(/^## /m);
  return from < 0 ? '' : md.slice(from).trim().replace(/^## /gm, '## ').replace(/^### /gm, '### ');
};

export const build = (html = readFileSync(`${ROOT}apps/front/index.html`, 'utf8'), note = newestNote()) => {
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? '';
  const footer = html.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/)?.[1] ?? '';
  const parts = [
    '# The base.win website (https://base.win), word for word',
    textOf(main),
    '# The website’s footer',
    textOf(footer),
    '# Links on the website',
    linksOf(html).join('\n'),
  ];
  if (note) parts.push('# Recent changes to the app, as told to campaigns that use it', note.replace(/^## /gm, '## ').replace(/^# /gm, '## '));
  return `${parts.join('\n\n').trim()}\n`;
};

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const text = build();
  if (process.argv.includes('--check')) {
    let now = '';
    try { now = readFileSync(OUTPUT, 'utf8'); } catch { /* missing */ }
    if (now !== text) { console.error('server/lib/frontchat/grounding.md is out of date: run node scripts/front-chat-grounding.mjs'); process.exit(1); }
    console.log('grounding.md is up to date');
  } else {
    writeFileSync(OUTPUT, text);
    console.log(`wrote ${OUTPUT} (${text.length} characters)`);
  }
}

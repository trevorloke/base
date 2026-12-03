// The control centre's own version line (FINEPRINT 7). It deploys apart
// from clients, so it says its own version, from its own checkout: the
// release notes this checkout holds (shared/whatsnew.json), the changes in
// no note yet (shared/whatsnew-next/), and the commit Render says it runs.
// No git, no network, no database.
//
// Which place it is: on Render, the branch `main` is the staging copy (it
// runs ahead of releases); any other branch there is released; off Render
// it is a developer's machine. /healthz shows which it decided (env), so the
// first deploy of the staging copy confirms Render names its branch.
//
// The line is on every page (pages/layout.mjs). "What changed" is a link
// only when signed in: /whats-new sits behind the sign-in like every other
// page, so the control centre gains no open route.
import { dateWords, dayIn, idLabel, lineOf, versionOf } from '../../shared/version.js';
import { running } from '../../server/lib/running.js';
import { SHARED, readHeld } from '../../server/lib/notes-held.js';
import { cfg } from './config.mjs';
import { html } from './pages/html.mjs';

let where = { shared: SHARED };
let held = null;
// Tests hand it a shared/ folder of their own; null puts the checkout's back.
export const _setSharedForTest = (to) => { where = { shared: to?.shared || SHARED }; held = null; };
// The notes this checkout holds, read once.
export const notesHeld = () => { held ||= readHeld(where); return held; };

export const opsPlace = ({ onRender, gitBranch }) => (onRender ? (gitBranch === 'main' ? 'staging' : 'production') : 'local');

// → { env, commit, sha, startedAt, state, release, upcoming? } (shared/version.js versionOf)
export const opsVersion = (settings = cfg()) => {
  const { commit, sha, startedAt } = running({ RENDER_GIT_COMMIT: settings.gitCommit || '' });
  const { whatsnew, next } = notesHeld();
  return { ...versionOf({ env: opsPlace(settings), commit, startedAt, whatsnew, next }), sha };
};

// The owner's calendar (Vancouver). Today on it: a release candidate says
// "not yet" until its day, and no line shows a day still to come. "Since" is a day on it too: a copy
// started at 5 pm there started that day, not the next (the UTC day).
const HERE = 'America/Vancouver';
const todayHere = () => dayIn(new Date().toISOString(), HERE);

const PLACE = { staging: 'Staging', local: 'Local' };
const WHEN = { released: 'Released', notYet: 'Not yet released' };
// The line in words: parts (each { text } or { text, date } or the link),
// the whole as plain text, and where its link goes.
export const lineWords = (v, today = todayHere()) => {
  const line = lineOf(v, today, HERE);
  const parts = [{ text: 'base.win control centre' }];
  if (line.place) parts.push({ text: PLACE[line.place] });
  if (line.version) parts.push({ text: `Version ${line.version.label}${line.version.commit ? ` (${line.version.commit})` : ''}` });
  else if (line.build) parts.push({ text: `Build ${line.build}` });
  if (line.link?.to === 'next') parts.push({ text: 'Not yet released' });
  if (line.when) parts.push(line.when.date ? { text: WHEN[line.when.kind], date: line.when.date } : { text: WHEN[line.when.kind] });
  // Not released: since when this copy has run this build.
  if (line.since) parts.push({ text: line.place === 'staging' ? 'On staging since' : 'Running here since', date: line.since });
  let link = null;
  if (line.link?.to === 'next') link = { href: '/whats-new#upcoming', text: 'Upcoming changes', name: 'Upcoming changes, not yet released' };
  else if (line.link) link = { href: '/whats-new', text: 'What changed', name: `What changed in version ${idLabel(line.link.id)}` };
  const words = [...parts.map((p) => (p.date ? `${p.text} ${dateWords(p.date)}` : p.text)), ...(link ? [link.text] : [])];
  return { state: line.state, parts, link, text: words.join(' · ') };
};

// The line as the page's foot. signedIn: the link is there only then.
export const fineLine = (signedIn, v = opsVersion(), today = todayHere()) => {
  const { state, parts, link } = lineWords(v, today);
  const texts = parts.map((p) => (p.date ? html`${p.text} <time datetime="${p.date}">${dateWords(p.date)}</time>` : p.text));
  const last = link && signedIn ? html`<a href="${link.href}" aria-label="${link.name}">${link.text}</a>` : null;
  // Each part keeps the dot after it, so a wrapped row never starts with one.
  const dot = html` <span class="oc-dot" aria-hidden="true">·</span>`;
  const cells = texts.map((t, i) => html`<span>${t}${i < texts.length - 1 || last ? dot : ''}</span>`);
  return html`<footer class="oc-fine" data-fineprint="${state}">${[...cells, ...(last ? [last] : [])].map((c, i) => (i ? [' ', c] : c))}</footer>`;
};

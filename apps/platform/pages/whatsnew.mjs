// What changed, release by release: the page the control centre's version
// line links to (version.mjs). Signed in only, like every page here. The
// notes are this checkout's own (shared/whatsnew.json, the newest 8); off
// production, the changes in no release note yet are listed first.
import { html } from './html.mjs';
import { page } from './layout.mjs';
import { dateWords, dayIn, idLabel, isReleased, noteDay, saysOff } from '../../../shared/version.js';

const KINDS = [['fix', 'Fixed'], ['change', 'Changed'], ['new', 'New']];
const groups = (items, h) => KINDS.filter(([k]) => items.some((it) => it.kind === k)).map(([k, title]) => html`
  ${h === 3 ? html`<h3>${title}</h3>` : html`<h4>${title}</h4>`}
  <ul>${items.filter((it) => it.kind === k).map((it) => html`<li>${it.text}${k === 'new' && !saysOff(it) ? html` <span class="oc-help">Off until a manager turns it on</span>` : ''}</li>`)}</ul>`);

// A note's day (shared/version.js noteDay): "Released <day>" where this copy
// is released, the bare day where it is not, never a day still to come
// ("Not yet released" only where this copy is not released).
const DAY = { released: 'Released', notYet: 'Not yet released' };
const when = (r, released, today) => {
  const d = noteDay(r.release, today, released);
  if (!d) return '';
  if (d.kind === 'notYet') return html`<p class="oc-help">${DAY.notYet}</p>`;
  const day = html`<time datetime="${d.date}">${dateWords(d.date)}</time>`;
  return html`<p class="oc-help">${d.kind === 'released' ? html`${DAY.released} ${day}` : day}</p>`;
};

const note = (r, released, today) => html`
<section class="oc-note" id="${r.id}">
  <h2>Version ${idLabel(r.id)}</h2>
  ${when(r, released, today)}${groups(r.items || [], 3)}${(r.next || []).length ? html`
  <h3>Coming in a later release:</h3>
  <ul>${r.next.map((n) => html`<li>${n.text}</li>`)}</ul>` : ''}
</section>`;

// version: opsVersion(); releases: the notes held, newest first; today: the
// day in Vancouver (the owner's calendar, as the line's).
export const whatsNewPage = ({ version, releases, today = dayIn(new Date().toISOString(), 'America/Vancouver') }) => page({
  title: 'What changed', nav: true,
  body: html`<h1>What changed</h1>${version.upcoming?.length ? html`
<section class="oc-note">
  <h2 id="upcoming">Upcoming changes</h2>
  <p class="oc-help">Not yet released. These are in no release note yet.</p>${groups(version.upcoming, 3)}
</section>` : ''}
${releases.length ? releases.map((r) => note(r, isReleased(version), today)) : html`<p>No release yet.</p>`}`,
});

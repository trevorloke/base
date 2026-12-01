// What changed, release by release: the page the control centre's version
// line links to (version.mjs). Signed in only, like every page here. The
// notes are this checkout's own (shared/whatsnew.json, the newest 8); off
// production, the changes in no release note yet are listed first.
import { html } from './html.mjs';
import { page } from './layout.mjs';
import { dateWords, idLabel } from '../../../shared/version.js';

const KINDS = [['fix', 'Fixed'], ['change', 'Changed'], ['new', 'New']];
const groups = (items, h) => KINDS.filter(([k]) => items.some((it) => it.kind === k)).map(([k, title]) => html`
  ${h === 3 ? html`<h3>${title}</h3>` : html`<h4>${title}</h4>`}
  <ul>${items.filter((it) => it.kind === k).map((it) => html`<li>${it.text}${k === 'new' ? html` <span class="oc-help">Off until a manager turns it on</span>` : ''}</li>`)}</ul>`);

const note = (r) => html`
<section class="oc-note" id="${r.id}">
  <h2>Version ${idLabel(r.id)}</h2>
  <p class="oc-help"><time datetime="${r.release}">${dateWords(r.release)}</time></p>${groups(r.items || [], 3)}${(r.next || []).length ? html`
  <h3>Next week:</h3>
  <ul>${r.next.map((n) => html`<li>${n.text}</li>`)}</ul>` : ''}
</section>`;

// version: opsVersion(); releases: the notes held, newest first.
export const whatsNewPage = ({ version, releases }) => page({
  title: 'What changed', nav: true,
  body: html`<h1>What changed</h1>${version.upcoming?.length ? html`
<section class="oc-note">
  <h2 id="upcoming">Upcoming changes</h2>
  <p class="oc-help">Not yet released. These are in no release note yet.</p>${groups(version.upcoming, 3)}
</section>` : ''}
${releases.length ? releases.map(note) : html`<p>No release yet.</p>`}`,
});

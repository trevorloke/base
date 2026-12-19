// Campaigns (/), one campaign (/c/:name) and its Edit page.
import { html, raw, num, clock, ago, dayClock } from './html.mjs';
import { page, field, status, codeField } from './layout.mjs';
import { logLine } from './log.mjs';
import { openForm, inviteForm, checklist } from './desk.mjs';
import { publicHost, publicState, isLive } from '../campaigns.mjs';
import { RULE_WORDS, RACES } from '../snippets.mjs';
import { cfg } from '../config.mjs';

const ENV_WORD = { production: 'Production', staging: 'Staging' };
// Beside Archive. Archiving changes this campaign's row and nothing
// else: its server, its address in Render and its DNS record are as they
// were, and the control centre never removes a DNS record.
export const OFFBOARD_WORDS = 'Before you delete a campaign’s server in Render, remove its address there and delete its DNS record. Nothing here removes a DNS record: Archive only puts the campaign away on this page.';
const VALUE_WORDS = { city: 'City', province: 'Province', rules: 'Rules', tz: 'Time zone', races: 'Races', bounds: 'Map area' };

// "Production · Answering · d9130ae · checked 2 min ago" (or "Not answering since 3:10 pm").
export const statusLine = (v, now = Date.now()) => {
  if (!v.envRow.server_url) return 'No address yet';
  if (!v.server) return 'Not checked yet';
  const parts = [];
  if (isLive(v.campaign)) parts.push(ENV_WORD[v.env]);
  if (v.server.answering) {
    parts.push('Answering');
    if (v.server.commit) parts.push(v.server.commit);
  } else {
    parts.push(v.since ? `Not answering since ${clock(v.since)}` : 'Not answering');
  }
  parts.push(`checked ${ago(v.server.at, now)}`);
  return parts.join(' · ');
};

const chips = (list) => (list.length ? html`<ul class="oc-chips" aria-label="Needs a look">${list.map((t) => html`<li class="chip chip-warn">${t}</li>`)}</ul>` : '');

// A campaign given to someone who signed up at base.win/start
// (signup-runner.mjs): a badge, and until its own address answers from its
// server (its sign-up's live_at), that address is the next step, not a fault.
const SELF_SERVE = html`<span class="chip">Self-serve</span>`;
const NOT_CONNECTED = 'Address not connected yet';
const selfServe = (v) => v.campaign.selfserve === true;
const notConnected = (v) => selfServe(v) && !v.signup?.live_at;

// The sample's address, set from the list (POST /sample).
const sampleForm = ({ stale = false, value = '', message = '' }) => html`<form method="post" action="/sample" class="oc-form">
  ${field({ label: 'Its Render address', name: 'server_url', type: 'url', inputmode: 'url', value, required: true, id: 'sample-url', help: 'At the top of base-win-staging’s Render page.' })}
  ${codeField(stale)}
  ${status(message, message ? 'warn' : '')}
  <button class="btn btn-quiet" type="submit">Set its address</button>
</form>`;

// HQ's address, set from its card (POST /hq).
const hqForm = ({ stale = false, value = '', message = '' }) => html`<form method="post" action="/hq" class="oc-form">
  ${field({ label: 'Its Render address', name: 'server_url', type: 'url', inputmode: 'url', value, required: true, id: 'hq-url', help: 'At the top of base-win-hq’s Render page.' })}
  ${codeField(stale)}
  ${status(message, message ? 'warn' : '')}
  <button class="btn btn-quiet" type="submit">Set its address</button>
</form>`;

// base.win HQ, on its own card above the campaigns: not one of them, but a
// production server with real people, so the same desk buttons as a client.
// Each is quiet here: New campaign is this screen's one primary.
// invited: whether its first manager has been invited (its checklist).
const hqCard = (v, { invited = false, stale = false, value = '', message = '' }) => html`<section class="oc-hq card" aria-label="base.win HQ">
      <a class="oc-name" href="/c/${v.campaign.name}">base.win HQ</a>
      <span class="oc-line">Company CRM</span>
      <span class="oc-line">${statusLine(v)}</span>
      ${chips(v.chips)}
      ${!v.envRow.server_url ? hqForm({ stale, value, message })
    : v.block ? ''
      : invited ? openForm(v) : html`<h2>Invite the first manager</h2>${inviteForm(v)}<p>${openForm(v)}</p>`}
    </section>`;

export const campaignsPage = ({ views, sampleStale = false, sampleValue = '', sampleMessage = '', hqInvited = false, hqStale = false, hqValue = '', hqMessage = '' }) => {
  const hq = views.find((v) => v.campaign.kind === 'hq');
  const sample = views.find((v) => v.campaign.kind === 'sample');
  const clients = views.filter((v) => v.campaign.kind === 'client' && !v.campaign.archived_at);
  const archived = views.filter((v) => v.campaign.kind === 'client' && v.campaign.archived_at);
  return page({
    title: 'Campaigns', nav: true, here: 'campaigns',
    body: html`<div class="oc-head"><h1>Campaigns</h1><a class="btn btn-primary" href="/new">New campaign</a></div>
    ${hq ? hqCard(hq, { invited: hqInvited, stale: hqStale, value: hqValue, message: hqMessage }) : ''}
    ${sample ? html`<section class="oc-sample card" aria-label="${sample.campaign.display}">
      <a class="oc-name" href="/c/sample">${sample.campaign.display}</a>
      <span class="oc-line">${statusLine(sample)}</span>
      ${chips(sample.chips)}
      ${sample.envRow.server_url ? (sample.block ? '' : openForm(sample)) : sampleForm({ stale: sampleStale, value: sampleValue, message: sampleMessage })}
    </section>` : ''}
    ${clients.length ? html`<ul class="oc-cards">${clients.map((v) => html`<li class="card oc-card">
        <a class="oc-name" href="/c/${v.campaign.name}">${v.campaign.display}</a>${selfServe(v) ? html`
        ${SELF_SERVE}` : ''}
        <span class="oc-line">${statusLine(v)}</span>${notConnected(v) ? html`
        <span class="oc-line">${NOT_CONNECTED}</span>` : ''}
        ${chips(v.chips)}
        ${v.block ? '' : openForm(v)}
      </li>`)}</ul>
      <details class="oc-more"><summary class="btn btn-quiet">More</summary>
        <p><a href="/existing">Add a campaign that’s already running</a></p>
        ${archived.length ? html`<h2>Archived</h2><ul>${archived.map((v) => html`<li><a href="/c/${v.campaign.name}">${v.campaign.display}</a></li>`)}</ul>` : ''}
      </details>`
    : html`<p>No campaigns yet.</p>
      <p><a class="btn btn-quiet" href="/existing">Add a campaign that’s already running</a></p>
      ${archived.length ? html`<details class="oc-more"><summary class="btn btn-quiet">More</summary><h2>Archived</h2><ul>${archived.map((v) => html`<li><a href="/c/${v.campaign.name}">${v.campaign.display}</a></li>`)}</ul></details>` : ''}`}`,
  });
};

const valueWords = (k, val) => {
  if (k === 'rules') return RULE_WORDS[val] || val;
  if (k === 'bounds') return String(val).split('|').map((corner) => corner.replace(',', ', ')).join(' to ');
  if (k === 'races' && Array.isArray(val)) return val.map((r) => RACES.find(([code]) => code === r)?.[1] || r).join(', ');
  return Array.isArray(val) ? val.join(', ') : val;
};

const ENTRY_WORDS = { ready: 'Ready', 'not-set-up': 'Not set up', 'wrong-key': 'Key in Render is wrong', 'old-release': 'Not in this release' };

// Why the desk can't be opened, in one line.
export const BLOCK_WORDS = {
  archived: 'Archived — bring it back under More to open the desk.',
  'no-address': 'No Render address saved yet — add it under More → Edit.',
  'not-checked': 'Not checked yet — press Check now.',
  'not-answering': 'Not answering — can’t open the desk.',
  'old-release': 'This campaign is on a release from before base.win sign-in, so its desk can’t be opened from here yet. Run Promote to production (GitHub → Actions), wait for ‘Live’ in Render, then press Check now.',
  'not-set-up': 'base.win sign-in isn’t set up there: add BASE_PLATFORM_PUBKEY in Render (copy it from base.win’s key), Save and deploy. If you just did, wait for ‘Live’, then press Check now.',
  'wrong-key': 'Key in Render is wrong: copy base.win’s key again, then Save and deploy.',
  elsewhere: 'This server says it is somewhere else — check the Render address saved here.',
  changed: 'This server has changed since it was added.',
  'ready-server': 'A ready server waits for the next person who signs up. It has no desk to open from here.',
};

// The campaign's own address on the Health list (campaigns.mjs publicState).
const PUBLIC_WORDS = {
  'not-checked': 'Not checked yet',
  'not-answering': 'Not answering',
  answering: 'Answering',
  elsewhere: 'Answering from another server',
  unknown: 'Answering (not confirmed as this server yet)',
};

// Whether the campaign requires two-step sign-in of its desk roles (its
// Settings → Members); a release too old to say shows a dash.
export const twoStepWords = (s) => {
  if (!s?.answering || s.two_step_required == null) return '—';
  return s.two_step_required ? 'Required for managers, treasurers and staff' : 'Not required';
};

// The nightly check of the campaign's books (its lib/bookcheck.js); a
// release too old to say, or none checked yet, shows a dash.
export const booksWords = (s) => {
  if (!s?.answering || s.books == null) return '—';
  return s.books === 'ok' ? 'Checked last night: they check out' : 'Don’t check out: open its desk, Data → Check the records';
};

const health = (v, entry) => {
  const s = v.server;
  const rows = [
    ['Answering', !s ? 'Not checked yet' : s.answering ? 'Yes' : (v.since ? `No, since ${clock(v.since)}` : 'No')],
    ['Version', s?.commit || '—'],
    ['Database', !s?.answering ? '—' : s.database !== 'ok' ? 'Not reachable' : s.store === 'embedded' ? 'Built in: not a real database' : 'Fine'],
    ['Time zone data', !s?.answering || s.tz_current == null ? '—' : s.tz_current ? 'Current' : 'Old'],
    ['base.win sign-in', entry ? ENTRY_WORDS[entry] : '—'],
    ['Two-step sign-in', twoStepWords(s)],
    ['Books', booksWords(s)],
    ['Render address', v.envRow.server_url || 'Not saved'],
    ['base.win address', s?.address || '—'],
    ...(isLive(v.campaign) ? [[publicHost(v.campaign.name), notConnected(v) ? NOT_CONNECTED : PUBLIC_WORDS[publicState(v)]]] : []),
    ['Last checked', s ? dayClock(s.at) : 'Not yet'],
  ];
  return html`<dl class="oc-dl">${rows.map(([k, val]) => html`<div><dt>${k}</dt><dd>${val}</dd></div>`)}</dl>`;
};

const strip = (hist) => html`<div class="oc-strip" role="img" aria-label="The last 24 hours, hour by hour">${hist.strip.map((s) => html`<span class="oc-hour oc-hour-${s}"></span>`)}</div>
  <p class="oc-help">${hist.total ? `Answered ${num(hist.answered)} of ${num(hist.total)} ${hist.total === 1 ? 'check' : 'checks'} today` : 'No checks yet today'}</p>`;

// stale: which form's code window passed ('archive' | 'confirm'), so it shows a Code field.
// The desk's buttons: Invite the first manager is the primary until it is
// done (a client's or HQ's production answering), then Open desk.
const deskSlot = (v, done) => {
  if (!isLive(v.campaign)) return openForm(v, { primary: true });
  if (!done.has('first-manager-invited')) {
    return html`<section class="card"><h2>Invite the first manager</h2>${inviteForm(v, { primary: true })}<p>${openForm(v)}</p></section>`;
  }
  return openForm(v, { primary: true });
};

export const campaignPage = ({ v, entry, logRows, names, done = new Map(), stale = '', message = '' }) => {
  const c = v.campaign;
  const values = Object.entries(c.values || {});
  const client = c.kind === 'client';
  // A client or HQ: a production server whose people are real.
  const live = isLive(c);
  return page({
    title: c.display, nav: true, here: 'campaigns',
    body: html`<h1>${c.display}</h1>${selfServe(v) ? html`
    <p>${SELF_SERVE}</p>` : ''}
    ${chips(v.chips)}
    ${status(message, message ? 'warn' : '')}
    ${v.block ? html`<p class="oc-block">${BLOCK_WORDS[v.block] || ''}</p>` : deskSlot(v, done)}
    ${v.block === 'changed' ? html`<form method="post" action="/c/${c.name}/confirm-server" class="oc-form">
      <input type="hidden" name="env" value="${v.env}">
      ${codeField(stale === 'confirm')}
      <button class="btn" type="submit">Confirm it’s the same campaign</button>
    </form>` : ''}
    <section class="card"><h2>Health</h2>
      ${health(v, entry)}
      ${strip(v.history)}
      <form method="post" action="/c/${c.name}/check-now" data-busy="Checking…"><button class="btn btn-quiet" type="submit">Check now</button></form>${cfg().render ? html`
      <p><a class="btn btn-quiet" href="/c/${c.name}/render">Render: service, deploys, database</a></p>` : ''}
    </section>
    ${live ? html`<section class="card"><h2>Checklist</h2>${checklist(c.name, done, { stale: stale.startsWith('tick:') ? stale.slice(5) : '' })}</section>` : ''}
    <details class="oc-more"${stale === 'archive' ? raw(' open') : ''}><summary class="btn btn-quiet">More</summary>
      <p><a class="btn btn-quiet" href="/c/${c.name}/edit">Edit</a>${client ? html` <a class="btn btn-quiet" href="/c/${c.name}/setup">Set-up steps</a>` : ''}</p>
      ${live && done.has('first-manager-invited') && !v.block ? html`<h2>Invite another manager</h2>${inviteForm(v, { help: 'Opens the desk on Settings → Members with the invite made.' })}` : ''}
      ${c.kind === 'client' ? html`<form method="post" action="/c/${c.name}/${c.archived_at ? 'unarchive' : 'archive'}" class="oc-form">
        ${codeField(stale === 'archive')}
        <button class="btn btn-quiet" type="submit">${c.archived_at ? 'Bring it back' : 'Archive'}</button>
      </form>
      <p class="oc-help">${OFFBOARD_WORDS}</p>` : ''}
      ${values.length ? html`<h2>Its values</h2><dl class="oc-dl">${values.map(([k, val]) => html`<div><dt>${VALUE_WORDS[k] || k}</dt><dd>${valueWords(k, val)}</dd></div>`)}</dl>` : ''}
      <h2>Its log</h2>
      ${logRows.length ? html`<ol class="oc-log">${logRows.map((r) => logLine(r, names))}</ol>` : html`<p>Nothing yet.</p>`}
    </details>`,
  });
};

export const editPage = ({ c, serverUrl = '', display = c.display, stale = false, message = '' }) => page({
  title: `Edit ${c.display}`, nav: true, here: 'campaigns',
  body: html`<section class="card oc-narrow"><h1>Edit ${c.display}</h1>
  <form method="post" action="/c/${c.name}/edit" class="oc-form">
    ${field({ label: 'Campaign name', name: 'display', value: display, required: true })}
    ${field({ label: 'Render address', name: 'server_url', type: 'url', value: serverUrl, inputmode: 'url', help: `The address at the top of its Render page, like https://base-win-${c.name}.onrender.com` })}
    ${codeField(stale)}
    ${status(message, message ? 'warn' : '')}
    <button class="btn btn-primary oc-wide" type="submit">Save</button>
  </form>
  <p><a class="btn btn-quiet" href="/c/${c.name}">Back</a></p></section>`,
});

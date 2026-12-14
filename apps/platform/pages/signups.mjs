// The Sign-ups page (/signups): whether people can sign up at
// base.win/start, how many, what HQ's sign-up desk last said, the ready
// servers, today's preview link (in Preview only), the sign-ups HQ holds
// for review, and each sign-up given a server, with its times. Every
// change takes a code typed for it. No person's name, email or phone is
// ever on this page: only the name they chose, their organization's name
// and its kind.
import { html, raw, num, ago, dayClock } from './html.mjs';
import { page, field, status } from './layout.mjs';

export const MODE_WORDS = {
  off: 'Sign-ups are off.',
  preview: 'Preview: only someone with today’s link can sign up.',
  open: 'Open: anyone can sign up at base.win/start.',
};
export const PAUSED_WORDS = 'Sales are paused after two set-ups failed. Look at the rows below, then resume.';
const MODE_CHOICES = [['off', 'Off'], ['preview', 'Preview: today’s link only'], ['open', 'Open to anyone']];
const KIND_WORDS = { candidate: 'Candidate', slate: 'Slate', nomination: 'Nomination', organization: 'Organization', fundraising: 'Fundraising' };
const STRIPE_WORDS = { live: 'Stripe: live key', test: 'Stripe: test key, so no real payments', missing: 'Stripe: no key' };
// Why the last call to HQ didn't go through.
const HQ_PROBLEMS = {
  'no-address': 'HQ’s Render address isn’t saved on its card.',
  'not-signed': 'PLATFORM_SIGNING_KEY isn’t set here, so nothing can be signed.',
  'http-401': 'HQ says the call wasn’t signed by base.win: check BASE_PLATFORM_PUBKEY on base-win-hq.',
  'http-404': 'HQ’s desk is off (START_DESK isn’t on at base-win-hq).',
  timeout: 'HQ didn’t answer in time.',
};
const hqProblem = (p) => HQ_PROBLEMS[p] || `The last call to HQ didn’t go through (${p}).`;
export const CODE_WORDS = {
  missing: 'Sign-up changes take a code every time.',
  recovery: 'Use the code from your app. A recovery code signs you in; it doesn’t change sign-ups.',
  wrong: 'That code didn’t work. Type the one your app shows now.',
};

const codeField = (id) => field({ label: 'Code', name: 'code', id, inputmode: 'numeric', autocomplete: 'one-time-code', required: true, help: 'From your app, typed for this change. Sign-up changes take a code every time.' });
// A one-button form for one sign-up, with its own code field.
const rowForm = (action, id, words, key) => html`<form method="post" action="${action}" class="oc-form">
    <input type="hidden" name="id" value="${id}">
    ${codeField(`${key}-${id}`)}
    <button class="btn btn-quiet" type="submit">${words}</button>
  </form>`;

// ── Now: the mode, the limits and the settings form ──
const nowSection = ({ s, n, told }) => html`<section class="card" aria-labelledby="now">
  <h2 id="now">Now</h2>
  <p>${MODE_WORDS[s.mode]}</p>
  ${s.breaker_at ? html`<p class="oc-warn">${PAUSED_WORDS}</p>
  <form method="post" action="/signups/resume" class="oc-form">
    ${codeField('resume-code')}
    <button class="btn btn-primary" type="submit">Resume sales</button>
  </form>` : ''}
  <dl class="oc-dl">
    <div><dt>In the last day</dt><dd>${num(n.day)} of ${num(s.per_day)}</dd></div>
    <div><dt>In all</dt><dd>${num(n.kept)} of ${num(s.total)}</dd></div>
    <div><dt>In the last hour</dt><dd>${num(n.hour)} of 6 at most</dd></div>
    <div><dt>HQ was told</dt><dd>${told ? `${told.mode === 'off' ? 'Off' : `${told.mode === 'open' ? 'Open' : 'Preview'}, ${num(told.capacity)} more now`}, ${ago(told.at)}` : 'Nothing yet since this control centre started'}</dd></div>
  </dl>
  <form method="post" action="/signups/settings" class="oc-form">
    <fieldset class="oc-fieldset"><legend>Who can sign up</legend>
      ${MODE_CHOICES.map(([value, words]) => html`<label class="oc-check-label"><input type="radio" name="mode" value="${value}"${s.mode === value ? raw(' checked') : ''}> ${words}</label>`)}
      <p class="oc-help">Open needs HQ’s desk to have said, in the last 2 minutes, that its Stripe key is live.</p>
    </fieldset>
    ${field({ label: 'New sign-ups a day (0 to 10)', name: 'per_day', type: 'number', inputmode: 'numeric', value: String(s.per_day), id: 'per-day', required: true })}
    ${field({ label: 'Self-serve organizations in all (0 to 25)', name: 'total', type: 'number', inputmode: 'numeric', value: String(s.total), id: 'total', required: true })}
    <label class="oc-check-label"><input type="checkbox" name="temp_link" value="on"${s.temp_link ? raw(' checked') : ''}> Send the first link to the server’s Render address until its own address is connected</label>
    ${codeField('settings-code')}
    <button class="btn btn-primary" type="submit">Save</button>
  </form>
</section>`;

// ── HQ's desk, as it last answered ──
// Its counts: the sign-ups HQ holds that have paid but have no link yet
// (paid, or being given a server), and the ones that wait on the owner.
// Someone who paid while sign-ups are off or sales are paused is given
// nothing until they are on again, so the page says so.
const COUNT_WORDS = [['paid', 'paid, without their link yet'], ['review', 'held for review'], ['problem', 'with a problem'], ['waitlist', 'on the waitlist']];
const WAITING_WORDS = 'Someone has paid and is waiting at HQ. No server is given while sign-ups are off or sales are paused.';
export const countsOf = (counts) => {
  const c = counts || {};
  const n = (k) => (Number.isInteger(c[k]) && c[k] > 0 ? c[k] : 0);
  return { paid: n('paid') + n('claiming'), review: n('review'), problem: n('problem'), waitlist: n('waitlist') };
};
const deskSection = ({ desk, pulled, told }, s) => {
  const fresh = desk && Date.now() - desk.at < 120_000;
  const problem = told && !told.ok ? told.problem : pulled && !pulled.ok ? pulled.problem : null;
  const counts = desk ? countsOf(desk.counts) : null;
  return html`<section class="card" aria-labelledby="desk">
  <h2 id="desk">HQ’s sign-up desk</h2>
  <p>${!desk ? 'It hasn’t answered since this control centre started.' : fresh ? `Answering: ${num(Math.round((Date.now() - desk.at) / 1000))} s ago.` : `Not answering: it last answered ${ago(desk.at)}.`}</p>
  ${desk ? html`<ul>
    <li>${STRIPE_WORDS[desk.stripe] || STRIPE_WORDS.missing}</li>
    <li>Turnstile: ${desk.turnstile ? 'on' : 'off'}</li>
    <li>Email: ${desk.email ? 'on' : 'off'}</li>
  </ul>
  <p>At HQ: ${COUNT_WORDS.map(([k, words]) => `${num(counts[k])} ${words}`).join(' · ')}.</p>` : ''}
  ${counts?.paid && (s.mode === 'off' || s.breaker_at) ? html`<p class="oc-warn">${WAITING_WORDS}</p>` : ''}
  ${problem ? html`<p class="oc-warn">${hqProblem(problem)}</p>` : ''}
</section>`;
};

// ── Today's preview link (Preview only) ──
const previewSection = (link) => html`<section class="card" aria-labelledby="preview">
  <h2 id="preview">Today’s preview link</h2>
  <div class="oc-copy">
    <pre class="oc-pre" id="preview-link">${link}</pre>
    <button class="btn btn-quiet oc-copy-btn" type="button" data-copy="preview-link">Copy the link</button>
  </div>
  <p class="oc-help">Anyone with it can sign up today. It changes at midnight, Vancouver time.</p>
</section>`;

// ── Ready servers (pool.mjs's rows, and the ones given to sign-ups) ──
const readySection = (rows) => html`<section class="card" aria-labelledby="ready">
  <h2 id="ready">Ready servers</h2>
  ${rows.length ? html`<ul class="oc-cards">${rows.map((r) => html`<li class="oc-card">
    <span class="oc-name">${r.name}</span>
    <span class="oc-line">${r.size} · ${r.words}</span>
  </li>`)}</ul>` : html`<p>None yet.</p>`}
  <p><a class="btn btn-quiet" href="/render#ready-servers">Render: Ready servers</a></p>
</section>`;

// ── Held for review at HQ ──
const reviewSection = (rows) => html`<section class="card" aria-labelledby="review">
  <h2 id="review">Held for review at HQ</h2>
  ${rows.length ? html`<ul class="oc-cards">${rows.map((r) => html`<li class="oc-card">
    <span class="oc-name">${r.slug || 'No name'}</span>
    <span class="oc-line">${[r.org_name, KIND_WORDS[r.kind], r.paid_at ? `paid ${dayClock(r.paid_at)}` : null].filter(Boolean).join(' · ')}</span>
    ${r.why ? html`<span class="oc-line">Why: ${r.why}</span>` : ''}
    ${rowForm('/signups/approve', r.id, 'Approve', 'approve')}
    ${rowForm('/signups/refuse', r.id, 'Refuse (then refund it in Stripe)', 'refuse')}
  </li>`)}</ul>` : html`<p>None.</p>`}
</section>`;

// ── Each sign-up given a server ──
const STATE_WORDS = {
  claimed: 'Given a server: setting it up',
  bootstrapped: 'Set up: sending the link to HQ',
  reported: 'Link sent: waiting for its own address',
  live: 'Connected',
};
const stateLine = (r) => {
  if (r.state === 'needs_person') return `Needs you: ${r.problem || 'its set-up stopped'}`;
  const parts = [STATE_WORDS[r.state]];
  if (r.state === 'claimed' && !r.details) parts.push('waiting for its details from HQ');
  if (['claimed', 'bootstrapped'].includes(r.state) && r.tries) parts.push(`try ${num(r.tries + 1)}${r.next_try_at ? ` at ${dayClock(r.next_try_at)}` : ''}${r.problem ? ` (${r.problem})` : ''}`);
  return parts.join(' · ');
};
const TIMES = [['paid_at', 'Paid'], ['claimed_at', 'Given a server'], ['bootstrapped_at', 'Set up'], ['reported_at', 'Link sent'], ['live_at', 'Connected']];
const signupCard = (r) => html`<li class="oc-card">
    <a class="oc-name" href="/c/${r.slug}">${r.slug}</a>
    <span class="oc-line">${[r.org, KIND_WORDS[r.kind]].filter(Boolean).join(' · ')}</span>
    <span class="oc-line">${stateLine(r)}</span>
    <dl class="oc-dl">${TIMES.map(([k, words]) => html`<div><dt>${words}</dt><dd>${r[k] ? dayClock(r[k]) : '—'}</dd></div>`)}</dl>
    ${r.state !== 'live' && r.host ? html`<p class="oc-help">Its address: press Add its address on ${r.slug}’s page, then add a DNS record: ${r.slug} CNAME ${r.host}</p>` : ''}
    ${r.state === 'needs_person' ? rowForm('/signups/retry', r.signup_id, 'Try again', 'retry') : ''}
    ${['reported', 'live'].includes(r.state) ? (r.details ? rowForm('/signups/link', r.signup_id, 'New link', 'link')
    : html`<p class="oc-help">A new link needs the sign-up’s details, which this control centre keeps in memory only: they are gone since it restarted.</p>`) : ''}
  </li>`;

const minutes = (n) => `${num(n)} ${n === 1 ? 'minute' : 'minutes'}`;
const median = (list) => {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
// Medians, once there are three sign-ups or more.
export const medians = (rows) => {
  if (rows.length < 3) return null;
  const span = (from, to) => rows.filter((r) => r[from] && r[to]).map((r) => (new Date(r[to]) - new Date(r[from])) / 60_000);
  const link = median(span('paid_at', 'reported_at'));
  const live = median(span('paid_at', 'live_at'));
  return { link: link == null ? null : Math.round(link), live: live == null ? null : Math.round(live) };
};

const signupsSection = (rows) => {
  const m = medians(rows);
  return html`<section class="card" aria-labelledby="signups">
  <h2 id="signups">Sign-ups given a server</h2>
  ${m ? html`<dl class="oc-dl">
    <div><dt>Paid to link sent (median)</dt><dd>${m.link == null ? '—' : minutes(m.link)}</dd></div>
    <div><dt>Paid to connected (median)</dt><dd>${m.live == null ? '—' : minutes(m.live)}</dd></div>
  </dl>` : ''}
  ${rows.length ? html`<ul class="oc-cards">${rows.map(signupCard)}</ul>` : html`<p>None yet.</p>`}
</section>`;
};

// view: { s (signup_settings), n (takenSoFar), said (runnerSaid), preview
// (today's link, or null), ready (rows), signups (rows) }
export const signupsPage = ({ s, n, said, preview = null, ready = [], signups = [], message = '' }) => page({
  title: 'Sign-ups', nav: true, here: 'signups',
  body: html`<h1>Sign-ups</h1>
  ${status(message, message ? 'warn' : '')}
  ${nowSection({ s, n, told: said.told })}
  ${deskSection(said, s)}
  ${s.mode === 'preview' && preview ? previewSection(preview) : ''}
  ${readySection(ready)}
  ${reviewSection(said.review)}
  ${signupsSection(signups)}`,
});

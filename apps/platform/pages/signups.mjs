// The Sign-ups page (/signups): whether people can sign up at
// base.win/start, how many, what HQ's sign-up desk last said, the ready
// servers, today's preview link (in Preview only), the sign-ups HQ holds
// for review, and each sign-up given a server, with its times. Every
// change takes a code typed for it. No person's name, email or phone is
// ever on this page: only the name they chose, their organization's name
// and its kind. A sign-up part-way through its set-up whose details this
// control centre no longer holds (memory only: gone at a restart) says
// what it waits on, and what to do where HQ can't send them again. HQ's
// desk box warns when HQ reads visitors' addresses from the wrong place.
// With base.win's DNS in Cloudflare: "Add addresses by
// themselves" on or off, and for each sign-up where its own address has
// got to (words.mjs has the words). In Preview or Open, at the top,
// whenever a new sign-up would not get a place: that nobody can sign up
// at all (the form shows no form), or that new sign-ups go on the
// waitlist, each with why and what to do about it. The words name a few
// of HQ's desk's own numbers (how long it goes without word from here,
// how long an unpaid payment page holds a place, what the waitlist
// holds): signup-claim.mjs has them, checked against the desk by a test.
// An HQ whose desk is older than those numbers (signup-claim.mjs
// olderDesk) is told of without them.
import { html, raw, num, ago, dayClock } from './html.mjs';
import { page, field, status } from './layout.mjs';
import { addressProblem, ADDRESS_WORDS } from '../words.mjs';
import { publicHost } from '../campaigns.mjs';
import { SAID_FRESH_MS, SAID_GONE_MS, DESK, olderDesk } from '../signup-claim.mjs';

// The desk's numbers, as the words say them.
const FRESH_MIN = num(SAID_FRESH_MS / 60_000);
const GONE_MIN = num(SAID_GONE_MS / 60_000);
const HOLD_MIN = num(DESK.holdMs / 60_000);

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
// What every paid sign-up needs of HQ, when its desk says it doesn't have
// it: the setting to set there, by name, and what happens until it is. An
// HQ that doesn't say (an older one) is never shown as missing it.
const DESK_NEEDS = [
  ['seal', 'BASE_TWO_STEP_KEY isn’t set on base-win-hq, or is shorter than 32 characters: HQ can’t seal a new sign-up’s first sign-in link. Until it is set, every new sign-up goes on the waitlist, where nobody is charged, and one who has already paid gets no link.'],
  ['origins', 'BASE_FORM_ORIGINS isn’t set on base-win-hq, or names no https address: no page is allowed to send HQ the sign-up form or read its answers. Until it names the site the form is on, the form at base.win/start says “Sign-ups open soon” and nobody can sign up or join the waitlist.'],
];
// Why a new sign-up would not get a place now (signup-claim.mjs waitlistWhy
// has the reasons): each with what to do about it. First, why nobody can
// sign up at all: HQ's desk answers nothing the form can use, so the form
// stays as it is before sign-ups open.
const SHUT_WORDS = {
  'desk-off': () => 'HQ’s sign-up desk is off (HQ’s sign-up desk, below, says what to set)',
  never: () => 'HQ has never taken what this control centre tells it (HQ’s sign-up desk, below, says why)',
  'not-told': () => 'HQ still goes by Off, the last thing it took from here (it is told every 15 seconds: look again in a moment)',
  origins: () => 'no page is allowed to send HQ the form or read its answers, so the form can’t reach it: set BASE_FORM_ORIGINS on base-win-hq',
  'no-code': () => 'Preview has no link today, because OPS_SECRET here is too short to make its code: set it on this control centre, or choose Open under Now',
  gone: () => `HQ hasn’t taken what this control centre told it in the last ${GONE_MIN} minutes (HQ’s sign-up desk, below, says why)`,
};
// What HQ's desk does once it has gone that long without word from here,
// said after the line above. It closes payment pages only while its server
// runs and someone asks its sign-up pages for something.
export const GONE_WORDS = `After ${GONE_MIN} minutes without word from this control centre, HQ’s desk keeps nothing sent from the form. While HQ’s server is up, it also closes the payment pages still open, a few a minute, as people visit the sign-up pages. A payment that still lands is kept as a paid sign-up.`;
// Open here, and HQ still on Preview: today's link still works, and nobody else gets the form.
const STILL_PREVIEW_WORDS = 'Only someone with today’s preview link can sign up yet: HQ still goes by Preview, the last thing it took from here (it is told every 15 seconds: look again in a moment). For anyone else the form at base.win/start says “Sign-ups open soon”.';
// Then, why HQ's desk would put one on the waitlist. older: HQ's last
// answer came from a desk older than this release's (signup-claim.mjs
// olderDesk), which has no ten-minute end and holds a place for every
// payment page still open.
const WAITLIST_WORDS = {
  paused: () => 'sales are paused after two set-ups failed: look at the rows below, then press Resume sales under Now',
  'day-zero': () => 'the limit for a day is 0: set it under Now',
  'day-reached': (s, n) => `the limit for a day is reached (${num(n.day)} of ${num(s.per_day)} in the last day): ${s.per_day >= 10 ? '10 a day is the most there can be, so wait' : 'raise it under Now, or wait'}`,
  'total-zero': () => 'the limit in all is 0: set it under Now',
  'total-reached': (s, n) => `the limit in all is reached (${num(n.kept)} of ${num(s.total)}): ${s.total >= 25 ? '25 is the most there can be' : 'raise it under Now (25 at most)'}`,
  hour: () => '6 sign-ups were given a server in the last hour, the most in an hour: the next is taken within the hour',
  'no-ready': () => 'no ready server answered as ready on the last look (Ready servers, below, says how each is): make one on the Render page',
  'not-told-room': () => 'there is room again, but HQ still goes by none, the last thing it took from here (it is told every 15 seconds: look again in a moment)',
  held: (s, n, older) => `every place open now is taken by a sign-up that ${older ? 'is under way at HQ and has no link yet (on its payment page, paid, held for review, or being set up)' : 'has paid at HQ and has no link yet (paid, held for review, or being set up)'}: to take more at once, make another ready server on the Render page or raise the limits under Now`,
  'stripe-missing': () => 'HQ has no Stripe key it can use: set START_STRIPE_KEY on base-win-hq',
  'stripe-test': () => 'HQ’s Stripe key is a test key, and Open needs the live one: set START_STRIPE_KEY on base-win-hq to the live key, or choose Preview under Now',
  seal: () => 'HQ can’t seal the first sign-in link: set BASE_TWO_STEP_KEY on base-win-hq',
  'not-taken': (s, n, older) => `HQ hasn’t taken what this control centre told it in the last ${FRESH_MIN} minutes (HQ’s sign-up desk, below, says why)${older ? '' : `; ${GONE_MIN} minutes after the last thing it took, nobody can sign up at all`}`,
  'not-answering': (s, n, older) => `HQ hasn’t answered this control centre in the last ${FRESH_MIN} minutes (HQ’s sign-up desk, below, says why); if it isn’t answering anyone, the form says “Sign-ups open soon” instead${older ? '' : `, and ${GONE_MIN} minutes after the last thing HQ took it says so to everyone`}`,
};
// The waitlist itself has an end, so "going on the waitlist" is said with
// it (an older desk's has none, and nothing is said of it).
const LIST_WORDS = `The waitlist holds ${num(DESK.waitlistMax)} and takes ${num(DESK.listDayMax)} new in a day; past either, HQ keeps nothing from someone new.`;
// Every place is taken only if each unpaid payment page open at HQ still
// holds one: HQ's count of them doesn't say how old each is.
const HELD_PAYING_WORDS = `every place open now is taken if each payment page open at HQ still holds one. An unpaid payment page holds a place for its first ${HOLD_MIN} minutes; a payment made on it later is still taken. To take more at once, make another ready server on the Render page or raise the limits under Now`;
// Nothing is wrong for a new sign-up yet, but will be if it goes on.
const failingWords = (older) => `HQ didn’t take the last thing this control centre told it (HQ’s sign-up desk, below, says why). If the next tries fail too, new sign-ups go on the waitlist ${FRESH_MIN} minutes after the last thing it took${older ? '' : `, and ${GONE_MIN} minutes after it nobody can sign up at all`}; if HQ isn’t answering anyone, the form says “Sign-ups open soon”.`;
// HQ counts each visitor's tries at the form, and each visitor's unpaid
// payment pages, by the visitor's address, which it reads from the list of
// addresses its proxies add to a request:
// the entry as many from the end as it is set to trust. This control
// centre's own call comes to HQ's server through Render, and HQ says how
// many entries it came with (hops) and how many it trusts (proxies). One
// line when both are known, the call came through a proxy at all, and the
// two differ; nothing otherwise. The call goes to HQ's Render address and
// a visitor's to hq.base.win: the two come the same way only while
// hq.base.win has no proxy of its own in front, so the line says "may",
// and says what to do if it has one.
export const proxyWarning = (desk) => (Number.isInteger(desk?.hops) && Number.isInteger(desk?.proxies) && desk.hops > 0 && desk.hops !== desk.proxies
  ? `HQ may be counting visitors by the wrong address: this control centre’s call reached it through ${num(desk.hops)} ${desk.hops === 1 ? 'proxy' : 'proxies'}, and it is set for ${num(desk.proxies)}. If so, its limits by address (tries at the form, and ${num(DESK.openPages)} unpaid payment pages at once) hit everyone at once, or nobody. Set BASE_TRUSTED_PROXIES to ${num(desk.hops)} on base-win-hq. (If hq.base.win has a proxy of its own in front of Render, visitors pass through that one too: add it to the number.)`
  : null);
// The lines at the top, or none when a new sign-up would get a place: that
// nobody can sign up at all (or nobody without today's link), and what
// HQ's desk does once it has had no word from here for ten minutes; that
// new sign-ups go on the waitlist (or would, once somebody can sign up),
// or may be going on it; and a call to HQ that wasn't taken.
// Only someone on the waitlist is promised no charge. One who was on the
// payment page already can pay until HQ closes that page: it closes the
// open ones when it is told Off, paused or no place, and by itself after
// ten minutes without word. A payment that lands first is kept as paid.
const waitlistLines = (why, s, n, older = false) => {
  const has = (k) => (why || []).includes(k);
  const said = (words) => (why || []).map((k) => (Object.hasOwn(words, k) ? words[k](s, n, older) : null)).filter(Boolean).join('; ');
  const shut = said(SHUT_WORDS);
  const wait = said(WAITLIST_WORDS);
  const list = older ? '' : ` ${LIST_WORDS}`;
  return [
    shut ? `Nobody can sign up now: ${shut}. The form at base.win/start says “Sign-ups open soon”.` : '',
    has('gone') ? GONE_WORDS : '',
    has('still-preview') ? STILL_PREVIEW_WORDS : '',
    wait ? `${shut ? 'Once somebody can, new sign-ups would go' : 'New sign-ups are going'} on the waitlist: ${wait}. Nobody on the waitlist is charged.${list}` : '',
    !wait && has('held-paying') ? `${shut ? 'Once somebody can, new sign-ups may go' : 'New sign-ups may be going'} on the waitlist: ${HELD_PAYING_WORDS}. Nobody on the waitlist is charged.${list}` : '',
    has('failing') ? failingWords(older) : '',
  ].filter(Boolean);
};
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

// "Add addresses by themselves", in the settings box: on or off with a
// code of its own, or why it can't be here.
const NO_ADDRESS = { 'no-dns': 'Cloudflare isn’t set up here', 'no-render': 'Render isn’t connected here' };
// While it is off, what it does is said as what it would do.
const AUTO_ADDRESS_WORDS = {
  on: 'on. Once a sign-up’s link is sent, its address is added in Render and then its DNS record is made in Cloudflare with no press: 6 an hour at most, each step on the log.',
  off: 'off, so each new address is added by hand. Turned on, once a sign-up’s link is sent its address is added in Render and then its DNS record is made in Cloudflare with no press: 6 an hour at most, each step on the log.',
};
const addressBox = (s, address) => (address.why
  ? html`<p class="oc-help">Add addresses by themselves: ${NO_ADDRESS[address.why]}, so each new address is added by hand.</p>`
  : html`<form method="post" action="/signups/auto-address" class="oc-form">
    <p>Add addresses by themselves: ${AUTO_ADDRESS_WORDS[s.auto_address ? 'on' : 'off']}</p>
    <input type="hidden" name="auto_address" value="${s.auto_address ? 'off' : 'on'}">
    ${codeField('auto-address-code')}
    <button class="btn btn-quiet" type="submit">${s.auto_address ? 'Turn it off' : 'Turn it on'}</button>
  </form>`);

// ── Now: the mode, the limits and the settings form ──
const nowSection = ({ s, n, told, address }) => html`<section class="card" aria-labelledby="now">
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
    <div><dt>HQ was told</dt><dd>${told ? `${told.mode === 'off' ? 'Off' : `${told.mode === 'open' ? 'Open' : 'Preview'}, ${num(told.capacity)} more now`}, ${ago(told.at)}${told.ok === false ? ', but HQ didn’t take it' : ''}` : 'Nothing yet since this control centre started'}</dd></div>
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
  ${addressBox(s, address)}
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
  <p>At HQ: ${COUNT_WORDS.map(([k, words]) => `${num(counts[k])} ${words}`).join(' · ')}.</p>
  ${DESK_NEEDS.filter(([k]) => desk[k] === false).map(([, words]) => html`<p class="oc-warn">${words}</p>`)}${proxyWarning(desk) ? html`
  <p class="oc-warn">${proxyWarning(desk)}</p>` : ''}` : ''}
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
// Its address alone needs a person: its set-up is done and its link sent.
const needsAddress = (r) => r.state === 'needs_person' && Boolean(r.address_problem);
// A sign-up's set-up needs its details, which this control centre keeps in
// memory only. After a restart HQ is asked for them again. Where HQ, as
// it runs now, can't answer that: what the owner can do.
export const DETAILS_GONE = 'Its details are gone since this control centre restarted, and HQ as it runs now can’t send them again, so its set-up can’t go on yet. You can refund it in Stripe’s dashboard, or wait for HQ’s next release: HQ then sends them again, and its set-up can go on.';
// Try again, before HQ has answered this process at all.
export const DETAILS_NOT_KNOWN = 'Its details are gone since this control centre restarted, and HQ hasn’t answered since, so it isn’t known yet whether HQ can send them again. Try again in a minute. Nothing was changed.';
// HQ answered, and sends no details for it: its own word for where the
// sign-up stands there (or that it has none with that id).
const HQ_STATE_WORDS = {
  waitlist: 'on the waitlist', checkout: 'not paid yet', paid: 'paid, and not given out yet', review: 'held for review',
  refused: 'refused', cancelled: 'cancelled', expired: 'expired',
};
const heldBack = (from) => (from === 'hq-unknown' ? 'HQ says it has no sign-up with this one’s id, so it sent no details.'
  : Object.hasOwn(HQ_STATE_WORDS, from.slice(3)) ? `HQ has this sign-up as ${HQ_STATE_WORDS[from.slice(3)]}, and sends details only for one whose set-up it still waits on.`
    : 'HQ sent no details for this sign-up, and didn’t say why in words this control centre knows.');
const HELD_BACK_REST = 'Its set-up waits here, and takes no turn from the ones behind it.';
// Part-way through its set-up (or stopped, and needing its details to be
// tried again) with no details here: 'older', "hq-…", or nothing to say.
const noDetails = (r) => (['claimed', 'bootstrapped'].includes(r.state) || (r.state === 'needs_person' && !r.address_problem)) && !r.details ? String(r.details_from || '') : '';
const stateLine = (r) => {
  if (needsAddress(r)) return 'Link sent: its own address isn’t connected';
  if (r.state === 'needs_person') return `Needs you: ${r.problem || 'its set-up stopped'}`;
  const parts = [STATE_WORDS[r.state]];
  const from = noDetails(r);
  if (from === 'older') parts.push('its details are gone');
  else if (from.startsWith('hq-')) parts.push('HQ sent no details for it');
  else if (['claimed', 'bootstrapped'].includes(r.state) && !r.details) parts.push('waiting for its details from HQ');
  else if (r.state === 'claimed' && r.heard === false) parts.push('waiting until HQ has taken the new number of places');
  if (['claimed', 'bootstrapped'].includes(r.state) && r.tries) parts.push(`try ${num(r.tries + 1)}${r.next_try_at ? ` at ${dayClock(r.next_try_at)}` : ''}${r.problem ? ` (${r.problem})` : ''}`);
  return parts.join(' · ');
};
// Where its own address has got to, while addresses are added by
// themselves (on), or why it needs a person. Nothing (the step by hand
// shows, as ever) while that is off, and for a sign-up given its server
// more than a day ago whose address was never begun.
const addressLine = (r, on) => {
  if (needsAddress(r)) return `Needs you: ${addressProblem(r.address_problem)}`;
  if (!on || r.state === 'needs_person') return null;
  if (r.state === 'live' || r.live_at) return ADDRESS_WORDS.connected;
  if (r.state !== 'reported') return ADDRESS_WORDS.later;
  if (!r.address_begun && !r.address_fresh) return null;
  const words = ADDRESS_WORDS[r.address_step || 'dns'];
  return r.address_problem ? `${words} (the last try: ${addressProblem(r.address_problem)})` : words;
};
const AGAIN_WORDS = {
  off: 'Addresses aren’t added by themselves now.',
  used: 'Its address was tried again once already.',
};
// Render has the address and has confirmed it (its step is done, or it
// needs a person because it never answered): there is no Add its address
// to press on its page any more, so the page doesn't send anyone to it.
const confirmed = (r) => r.address_step === 'done' || r.address_problem === 'silent';
const confirmedWords = (r) => `Render has its address and has confirmed it, so nothing is left to add by hand. Look at what answers at ${publicHost(r.slug)}, and at how its server is on ${r.slug}’s page. It shows as Connected here by itself once its address answers from its server.`;
// The step by hand. With base.win's DNS in Cloudflare and Render connected
// here (the settings box's own word for it: no reason why not), the press
// makes the DNS record too; otherwise the record is added by hand as well.
// A name base.win keeps for itself gets no record from the press, and this
// page can't tell which those are: the press's own page says so, with the
// record to add, before anything is changed.
const byHand = (r, address) => (confirmed(r) ? `Its address: ${confirmedWords(r)}`
  : address.why
    ? `Its address: press Add its address on ${r.slug}’s page, then add a DNS record: ${r.slug} CNAME ${r.host}`
    : `Its address: press Add its address on ${r.slug}’s page. That press makes its DNS record in Cloudflare too, so there is nothing to add by hand unless that page says so.`);
const TIMES = [['paid_at', 'Paid'], ['claimed_at', 'Given a server'], ['bootstrapped_at', 'Set up'], ['reported_at', 'Link sent'], ['live_at', 'Connected']];
// How a new link reaches the person who signed up, by whether HQ's desk
// last said it can send email (the desk box's own "Email: on" or "off").
// The progress page hands a link over once; where HQ emails links it then
// lets go of what it needs to show another, so a later link comes by email
// alone. Where HQ can't email, the page keeps it and shows each new link.
// Said once under the cards when a card offers New link, and after a press.
export const NEW_LINK_WORDS = {
  on: 'HQ emails each new link to the person who signed up (Email: on, above). Their progress page shows it too, in the browser they paid in, unless that page handed over a link before while HQ could email: it then says the link was handed over, and the email is the only way to the new one.',
  off: 'HQ can’t send email (Email: off, above), so a new link is not emailed: it shows only on the progress page of the person who signed up, in the browser they paid in. If that page handed over a link before while HQ could email, it shows no new one, and the new link reaches nobody.',
  unknown: 'HQ hasn’t answered since this control centre started, so it isn’t known here whether HQ emails a new link.',
  // An HQ from before this release emails a sign-up's first link only,
  // whatever it says of its email.
  older: 'HQ as it runs now is an older release, which emails only a sign-up’s first link. A new link is not emailed: it shows only on the progress page of the person who signed up, in the browser they paid in. If that page handed over a link before while HQ could email, it shows no new one, and the new link reaches nobody.',
};
export const newLinkWords = (desk) => NEW_LINK_WORDS[!desk ? 'unknown' : olderDesk(desk) ? 'older' : desk.email ? 'on' : 'off'];
// Whether its card offers New link.
const linkOffered = (r) => (['reported', 'live'].includes(r.state) || needsAddress(r)) && Boolean(r.details);
const signupCard = (r, address) => {
  const where = addressLine(r, address.on);
  const again = !needsAddress(r) ? null : !address.on ? 'off' : r.address_again_at ? 'used' : 'press';
  const gone = noDetails(r);
  return html`<li class="oc-card">
    <a class="oc-name" href="/c/${r.slug}">${r.slug}</a>
    <span class="oc-line">${[r.org, KIND_WORDS[r.kind]].filter(Boolean).join(' · ')}</span>
    <span class="oc-line">${stateLine(r)}</span>${where ? html`
    <span class="oc-line">Address: ${where}</span>` : ''}
    <dl class="oc-dl">${TIMES.map(([k, words]) => html`<div><dt>${words}</dt><dd>${r[k] ? dayClock(r[k]) : '—'}</dd></div>`)}</dl>
    ${r.state !== 'live' && r.host && !where ? html`<p class="oc-help">${byHand(r, address)}</p>` : ''}${gone === 'older' ? html`
    <p class="oc-warn">${DETAILS_GONE}</p>` : gone.startsWith('hq-') ? html`
    <p class="oc-warn">${heldBack(gone)} ${HELD_BACK_REST}</p>` : ''}
    ${r.state === 'needs_person' && !again && gone !== 'older' ? rowForm('/signups/retry', r.signup_id, 'Try again', 'retry') : ''}${again === 'press' ? rowForm('/signups/address-again', r.signup_id, 'Try the address again', 'address-again') : ''}${again ? html`
    <p class="oc-help">${again === 'press' ? 'Try the address again can be pressed once. ' : `${AGAIN_WORDS[again]} `}${confirmed(r) ? confirmedWords(r) : `To add it by hand: press Add its address on ${r.slug}’s page.`}</p>` : ''}
    ${['reported', 'live'].includes(r.state) || again ? (r.details ? rowForm('/signups/link', r.signup_id, 'New link', 'link')
    : html`<p class="oc-help">A new link needs the sign-up’s details, which this control centre keeps in memory only: they are gone since it restarted.</p>`) : ''}
  </li>`;
};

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

const signupsSection = (rows, address, desk) => {
  const m = medians(rows);
  return html`<section class="card" aria-labelledby="signups">
  <h2 id="signups">Sign-ups given a server</h2>
  ${m ? html`<dl class="oc-dl">
    <div><dt>Paid to link sent (median)</dt><dd>${m.link == null ? '—' : minutes(m.link)}</dd></div>
    <div><dt>Paid to connected (median)</dt><dd>${m.live == null ? '—' : minutes(m.live)}</dd></div>
  </dl>` : ''}
  ${rows.length ? html`<ul class="oc-cards">${rows.map((r) => signupCard(r, address))}</ul>` : html`<p>None yet.</p>`}
  ${rows.some(linkOffered) ? html`<p class="oc-help">New link: ${newLinkWords(desk)}</p>` : ''}
</section>`;
};

// view: { s (signup_settings), n (takenSoFar), said (runnerSaid), preview
// (today's link, or null), ready (rows), signups (rows), address ({ why:
// why an address can't be added by itself here, or null; on: whether
// addresses are being added by themselves now }), waitlist (why a new
// sign-up would not get a place now: waitlistWhy's keys, or none) }
export const signupsPage = ({ s, n, said, preview = null, ready = [], signups = [], message = '', address = { why: 'no-dns', on: false }, waitlist = [] }) => {
  const waiting = waitlistLines(waitlist, s, n, olderDesk(said.desk));
  return page({
    title: 'Sign-ups', nav: true, here: 'signups',
    body: html`<h1>Sign-ups</h1>
  ${status(message, message ? 'warn' : '')}
  ${waiting.map((words) => html`<p class="oc-warn">${words}</p>`)}
  ${nowSection({ s, n, told: said.told, address })}
  ${deskSection(said, s)}
  ${s.mode === 'preview' && preview ? previewSection(preview) : ''}
  ${readySection(ready)}
  ${reviewSection(said.review)}
  ${signupsSection(signups, address, said.desk)}`,
  });
};

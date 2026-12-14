// What each line of the operator log says, in plain words. Every action the
// console writes has words here (a test checks). A setting named in a line
// sealed by an older release is said by its name today (shared/old-names.js).
import { newNameOf } from '../../shared/old-names.js';
import { REFUSALS } from './render-guard.mjs';
const ENV = { production: 'production', staging: 'staging' };
const envWord = (p) => ENV[p?.env] || 'the';

// What a Render change was, as the log says it ("Asked Render to …").
const SIZES = { small: 'Small', standard: 'Standard' };
const RENDER_ASKED = {
  deploy: () => 'deploy the latest version',
  restart: () => 'restart the server',
  key: () => 'set base.win’s key',
  // base.win's DNS is in Cloudflare, so the press makes the record too.
  // dns 'after': once Render lists the address. ('ask': a line from a
  // release that made the record first.)
  domain: (p) => `${p.host ? `add ${p.host}` : 'add its address'}${p.dns === 'after' ? ', then make its DNS record in Cloudflare' : p.dns === 'ask' ? ', after its DNS record in Cloudflare' : ''}`,
  'close-db': () => 'close the database to the internet',
  set: (p) => `add ${p.setting ? newNameOf(String(p.setting)) : 'a missing setting'}`,
  make: (p) => ({ database: `make the database${p.label ? ` ${p.label}` : ''}`, service: `make the service${p.label ? ` ${p.label}` : ''}`, domain: `add ${p.host || 'its address'}` }[p.step] || 'make the campaign'),
  // Make a ready server (pool.mjs): the press, before its own steps.
  pool: (p) => `make a ready server (${SIZES[p.plan] || 'size not saved'})${p.label ? `: ${p.label}` : ''}`,
};
const RENDER_DENIED = { code: 'wrong code', old: 'old page', target: 'not this campaign’s service', caps: 'too many changes', busy: 'another change was still running', state: 'nothing to change', gate: 'Check Render’s answers hasn’t opened it', wait: 'wait two minutes after a make with no answer' };
// Add its address with base.win's DNS in Cloudflare: what became of the record.
const DNS_STOPPED = {
  'dns-taken': 'the name already has a DNS record that points somewhere else',
  'dns-refused': 'Cloudflare refused the token',
  'dns-unreachable': 'Cloudflare didn’t answer',
  'dns-bad-answer': 'Cloudflare’s answer couldn’t be read',
  'dns-unknown': 'Cloudflare couldn’t say what is at the name',
};
const DNS_DONE = { made: ' (DNS record made in Cloudflare)', there: ' (its DNS record was already in Cloudflare)' };
// How a Render change ended, with nothing about its DNS record.
const renderEnded = (p) => (p.unsure ? 'No answer from Render' : p.status ? `Render didn’t do it (answer ${p.status})` : 'Render didn’t do it');
const renderResult = (p) => {
  if (p.found) return 'Found what Render had already made';
  // Add its address: Render has the address, and its record wasn't made;
  // or Render doesn't have it, so no record was asked for.
  if (p.dns === 'not-made') return `Render has the address. ${p.unsure ? 'No answer from Cloudflare about its DNS record' : `Its DNS record wasn’t made: ${DNS_STOPPED[p.problem] || 'Cloudflare didn’t do it'}`}`;
  if (p.dns === 'none' && !p.ok) return `${renderEnded(p)}. No DNS record was made`;
  // ('failed': a line from a release that made the record first.)
  if (p.dns === 'failed') return `${p.unsure ? 'No answer from Cloudflare about the DNS record' : `Didn’t make the DNS record: ${DNS_STOPPED[p.problem] || 'Cloudflare didn’t do it'}`}. Render was asked nothing`;
  if (p.ok && DNS_DONE[p.dns]) return `Render did it${DNS_DONE[p.dns]}`;
  if (p.what === 'pool') return p.ok ? 'Render made the ready server' : p.unsure ? 'No answer from Render' : 'Making the ready server stopped';
  if (p.ok) return 'Render did it';
  return renderEnded(p);
};

// Self-serve sign-ups (signup-runner.mjs, the Sign-ups page).
const SIGNUP_MODES = { off: 'off', preview: 'preview (today’s link only)', open: 'open to anyone' };
const SIGNUP_DENIED = { code: 'wrong code', values: 'values out of range', stripe: 'HQ’s Stripe key isn’t live', secret: 'no OPS_SECRET for a preview code', state: 'nothing to change', details: 'its details aren’t here, and HQ hasn’t sent them again' };
const signupSettings = (p) => {
  const a = p.after || {};
  return `Changed sign-ups: ${SIGNUP_MODES[a.mode] || 'settings'}${Number.isInteger(a.per_day) ? `, ${a.per_day} a day` : ''}${Number.isInteger(a.total) ? `, ${a.total} in all` : ''}`;
};

// A sign-up's own address, added by itself (signup-address.mjs): its
// address in Render first, then its DNS record. Each
// line of the log: which step, and what became of it. (A fourth step,
// 'answer', is the wait for the address to answer from its server once
// Render has confirmed it: its one line is that it needs a person.)
const ADDRESS_LINES = {
  dns: {
    asked: 'Asked Cloudflare for a sign-up’s DNS record',
    made: 'Cloudflare made the sign-up’s DNS record',
    there: 'The sign-up’s DNS record was already in Cloudflare',
    taken: 'The sign-up’s name has a DNS record that points somewhere else. No record was made or changed',
    'no-service': 'Render couldn’t confirm the sign-up’s service. Cloudflare was asked nothing',
    'bad-target': 'The sign-up’s Render address isn’t one a DNS record may point at. Cloudflare was asked nothing',
    off: 'Adding addresses by themselves was turned off. Cloudflare was asked nothing',
  },
  'render-add': {
    asked: 'Asked Render to add the sign-up’s address',
    added: 'Render added the sign-up’s address',
    'no-answer': 'No answer from Render about adding the sign-up’s address',
    refused: 'Render didn’t add the sign-up’s address',
    'not-read': 'Render didn’t say which addresses the sign-up’s service has. No DNS record was made',
    'not-listed': 'Render doesn’t list the sign-up’s address yet. No DNS record was made',
    'no-service': 'Render couldn’t confirm the sign-up’s service. Nothing was added',
    off: 'Adding addresses by themselves was turned off. Render was asked nothing',
  },
  'render-check': {
    verified: 'Render has confirmed the sign-up’s address',
    waiting: 'Asked Render to check the sign-up’s address: not confirmed yet',
    missing: 'Render doesn’t list the sign-up’s address',
    failed: 'Render didn’t check the sign-up’s address',
    'no-service': 'Render couldn’t confirm the sign-up’s service. Its address wasn’t checked',
  },
};
const addressLine = (p) => {
  if (p.result === 'needs-person') return 'A sign-up’s address needs a person';
  const words = ADDRESS_LINES[p.step]?.[p.result];
  if (words) return words;
  if (p.step === 'dns') return `Cloudflare didn’t make the sign-up’s DNS record: ${DNS_STOPPED[`dns-${p.result}`] || 'Cloudflare didn’t do it'}`;
  return 'A step of a sign-up’s address';
};
// The Sign-ups page: why a sign-up's address needs a person, or what its
// last try said, from the word kept on its row.
const ADDRESS_PROBLEMS = {
  taken: 'The name has a DNS record that points somewhere else',
  unconfirmed: 'Render has not confirmed the address',
  silent: 'Render confirmed the address, but a day on it still hasn’t answered from its server',
  late: 'Its address wasn’t added within a day of its server being given',
  name: 'base.win keeps this name for itself, so no DNS record is made for it here',
  'dns-refused': 'Cloudflare refused the token',
  'dns-unreachable': 'Cloudflare didn’t answer',
  'dns-bad-answer': 'Cloudflare’s answer couldn’t be read',
  'dns-unknown': 'Cloudflare couldn’t say what is at the name',
  'dns-bad-target': 'Its Render address isn’t one a DNS record may point at',
  'render-quiet': 'Render didn’t answer',
  'render-refused': 'Render didn’t add the address',
  'render-unlisted': 'Render doesn’t list the address yet',
  'render-no': 'Render refused the address, so no DNS record was made for it',
  'render-missing': 'Render doesn’t list the address any more',
  error: 'The control centre couldn’t finish the step',
};
export const addressProblem = (key) => {
  const k = String(key || '');
  if (ADDRESS_PROBLEMS[k]) return ADDRESS_PROBLEMS[k];
  // Render's service isn't this campaign's to change: the words the Render page uses.
  const refusal = k.startsWith('svc-') ? REFUSALS[k.slice(4)] : null;
  return refusal ? refusal.replace(/\.$/, '') : 'its address couldn’t be added';
};
// The Sign-ups page: where a sign-up's address has got to.
export const ADDRESS_WORDS = {
  connected: 'Connected',
  later: 'Added by itself once its link is sent',
  dns: 'Connecting: adding its address in Render, then making its DNS record',
  check: 'Connecting: DNS record made, Render checking',
  done: 'Connecting: Render has confirmed it, waiting for it to answer',
};

export const WORDS = {
  setup: (p) => (p.reopened ? 'Set up again (new password and authenticator)' : 'Set up the control centre'),
  signin: (p) => (p.via === 'recovery' ? 'Signed in with a recovery code' : 'Signed in'),
  'signin.locked': () => 'Too many wrong codes: app codes locked until a recovery code is used',
  'recovery.used': (p) => `Used a recovery code (${p.left} left)`,
  stepup: () => 'Typed a fresh code',
  'campaign.create': () => 'Made the campaign',
  'campaign.add-existing': () => 'Added a campaign that was already running',
  'campaign.edit': () => 'Edited the campaign',
  'campaign.archive': () => 'Archived the campaign',
  'campaign.unarchive': () => 'Brought the campaign back',
  // A ready server's row: made by an operator's press (pool.mjs).
  'pool.make': () => 'Started making a ready server',
  'environment.pin': (p) => `Recognised the ${envWord(p)} server`,
  'environment.repin': (p) => `Confirmed the ${envWord(p)} server changed`,
  'checklist.tick': (p) => `Ticked “${p.words || p.item}”`,
  'checklist.untick': (p) => `Unticked “${p.words || p.item}”`,
  'desk.open': (p) => (p.purpose === 'invite' ? `Invited the first manager and opened the ${envWord(p)} desk` : `Opened the ${envWord(p)} desk`),
  'render.link': (p) => `Connected to Render: ${p.label || 'its service'}${p.database ? ` and ${p.database}` : ''}`,
  'render.start': (p) => `Asked Render to ${(RENDER_ASKED[p.what] || (() => 'make a change'))(p)}`,
  'render.result': (p) => renderResult(p),
  'render.denied': (p) => `Refused a Render change: ${RENDER_DENIED[p.problem] || 'not allowed'}`,
  'render.check': (p) => `Checked Render’s answers: ${p.make ? 'New campaign can make things in Render' : 'New campaign walks you through Render by hand'}`,
  // Self-serve sign-ups: the runner's steps (no operator), then the Sign-ups page's changes.
  'signup.claim': (p) => `Gave a ready server${p.pool ? ` (${p.pool})` : ''} to a sign-up${p.slug ? `: ${p.slug}` : ''}`,
  'signup.setup': () => 'Set up the sign-up’s organization on its server',
  'signup.sent': (p) => (p.held ? 'HQ already had the sign-up’s first link: nothing was sent again' : 'Sent the sign-up’s first link to HQ'),
  'signup.live': () => 'The sign-up’s own address answers from its server',
  'signup.failed': (p) => `A sign-up’s set-up needs a person${p.problem ? `: ${p.problem}` : ''}`,
  'signup.refused': (p) => `Told HQ a sign-up can’t go ahead${p.problem ? `: ${p.problem}` : ''}`,
  'signup.breaker': () => 'Paused sales: two set-ups failed within a day',
  'signup.settings': (p) => signupSettings(p),
  'signup.approve': () => 'Approved a sign-up HQ held for review',
  'signup.refuse': () => 'Refused a sign-up HQ held for review',
  'signup.retry': () => 'Tried a sign-up’s set-up again',
  'signup.link': (p) => (p.ok ? 'Sent a new link for a sign-up to HQ' : 'Asked for a new link for a sign-up; none went to HQ'),
  'signup.resume': () => 'Resumed sales',
  'signup.denied': (p) => `Refused a sign-up change: ${SIGNUP_DENIED[p.problem] || 'not allowed'}`,
  // A sign-up's own address, added by itself: the runner's steps (no operator), then the Sign-ups page's two changes.
  'signup.address': (p) => addressLine(p),
  'signup.address-again': () => 'Tried a sign-up’s address again',
  'signup.auto-address': (p) => `Turned adding addresses by themselves ${p.on ? 'on' : 'off'}`,
};

export const ACTIONS = Object.keys(WORDS);
export const wordsFor = (action, payload = {}) => (WORDS[action] ? WORDS[action](payload || {}) : action);

// What each line of the operator log says, in plain words. Every action the
// console writes has words here (a test checks). A setting named in a line
// sealed by an older release is said by its name today (shared/old-names.js).
import { newNameOf } from '../../shared/old-names.js';
const ENV = { production: 'production', staging: 'staging' };
const envWord = (p) => ENV[p?.env] || 'the';

// What a Render change was, as the log says it ("Asked Render to …").
const SIZES = { small: 'Small', standard: 'Standard' };
const RENDER_ASKED = {
  deploy: () => 'deploy the latest version',
  restart: () => 'restart the server',
  key: () => 'set base.win’s key',
  // dns 'ask': base.win's DNS is in Cloudflare, so the record is made first.
  domain: (p) => `${p.host ? `add ${p.host}` : 'add its address'}${p.dns === 'ask' ? ', after its DNS record in Cloudflare' : ''}`,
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
const renderResult = (p) => {
  if (p.found) return 'Found what Render had already made';
  if (p.dns === 'failed') return `${p.unsure ? 'No answer from Cloudflare about the DNS record' : `Didn’t make the DNS record: ${DNS_STOPPED[p.problem] || 'Cloudflare didn’t do it'}`}. Render was asked nothing`;
  if (p.ok && DNS_DONE[p.dns]) return `Render did it${DNS_DONE[p.dns]}`;
  if (p.what === 'pool') return p.ok ? 'Render made the ready server' : p.unsure ? 'No answer from Render' : 'Making the ready server stopped';
  if (p.ok) return 'Render did it';
  if (p.unsure) return 'No answer from Render';
  return p.status ? `Render didn’t do it (answer ${p.status})` : 'Render didn’t do it';
};

// Self-serve sign-ups (signup-runner.mjs, the Sign-ups page).
const SIGNUP_MODES = { off: 'off', preview: 'preview (today’s link only)', open: 'open to anyone' };
const SIGNUP_DENIED = { code: 'wrong code', values: 'values out of range', stripe: 'HQ’s Stripe key isn’t live', secret: 'no OPS_SECRET for a preview code', state: 'nothing to change' };
const signupSettings = (p) => {
  const a = p.after || {};
  return `Changed sign-ups: ${SIGNUP_MODES[a.mode] || 'settings'}${Number.isInteger(a.per_day) ? `, ${a.per_day} a day` : ''}${Number.isInteger(a.total) ? `, ${a.total} in all` : ''}`;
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
  // A ready server's row: made by a press, or (a later release) to keep enough waiting.
  'pool.make': () => 'Started making a ready server',
  'pool.refill': () => 'Started making a ready server, to keep enough waiting',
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
  'signup.sent': () => 'Sent the sign-up’s first link to HQ',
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
};

export const ACTIONS = Object.keys(WORDS);
export const wordsFor = (action, payload = {}) => (WORDS[action] ? WORDS[action](payload || {}) : action);

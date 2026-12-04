// The front page chat's switch, its limits and who may ask.
//
// Settings (Render → the service → Environment; TESTING.md "The front page
// chat"). Off unless all three of the first are set:
//   FRONT_CHAT=on                  the switch. Anything else, or unset: off.
//   GEMINI_API_KEY                 the Gemini API key (Google AI Studio). Read
//                                  by the server only, never sent to a
//                                  browser, never logged.
//   GEMINI_MODEL                   the Gemini model to ask, by the name the
//                                  owner's Google account offers. No default:
//                                  unset, the chat stays off and says so.
//   FRONT_CHAT_DAILY_MAX           questions a day from everyone together (300)
//   FRONT_CHAT_PER_ADDRESS         questions a day from one address (20)
//   FRONT_CHAT_DAILY_OUTPUT_TOKENS output tokens a day, as Gemini's usage
//                                  metadata counts them: the answer's tokens
//                                  and any thinking tokens (250,000)
//   FRONT_CHAT_MAX_OUTPUT_TOKENS   the ceiling on one answer (800)
//   FRONT_CHAT_TURNS               questions in one conversation (6)
// It answers only on base.win's own servers: the demo and staging by
// name, and a developer's machine. A client's server (production) never
// answers, whatever is set. Where every demo visitor has a private sample
// (DEMO_SANDBOXES=on, lib/demoguard.js), nothing may leave the server, so
// the chat is off there too.
//
// The counts are kept in memory, per day (midnight in this server's time
// zone, lib/gusage.js dayOf): a restart or a deploy starts them again. They
// hold numbers only: never a question, an answer or an address beyond the
// day's per-address tally.
import { envName } from '../envname.js';
import { demoOn } from '../demoguard.js';
import { dayOf } from '../gusage.js';
import { makeLimiter } from '../guard.js';

export const QUESTION_MAX = 500;      // characters in one question
export const ANSWER_MAX = 4000;       // characters in an earlier answer sent back
const PER_MINUTE = 5;                 // questions a minute from one address
const ADDRESS_TABLE_MAX = 20_000;     // addresses kept in a day's tally, at most

const DEFAULTS = Object.freeze({ dailyMax: 300, perAddress: 20, dailyTokens: 250_000, maxOutputTokens: 800, turns: 6 });
const ON_ENVS = Object.freeze(['demo', 'staging', 'local']);

const whole = (v, d) => {
  const n = Number(String(v ?? '').trim());
  return String(v ?? '').trim() !== '' && Number.isInteger(n) && n >= 0 ? n : d;
};

export const chatSettings = (env = process.env) => ({
  dailyMax: whole(env.FRONT_CHAT_DAILY_MAX, DEFAULTS.dailyMax),
  perAddress: whole(env.FRONT_CHAT_PER_ADDRESS, DEFAULTS.perAddress),
  dailyTokens: whole(env.FRONT_CHAT_DAILY_OUTPUT_TOKENS, DEFAULTS.dailyTokens),
  maxOutputTokens: Math.max(64, whole(env.FRONT_CHAT_MAX_OUTPUT_TOKENS, DEFAULTS.maxOutputTokens)),
  turns: Math.max(1, whole(env.FRONT_CHAT_TURNS, DEFAULTS.turns)),
});

// The model's name as set, or '' when unset or not a name (letters, digits,
// dots, dashes, underscores, and a "/" as in models/…): it goes into the
// address the SDK asks at.
export const modelOf = (env = process.env) => {
  const m = String(env.GEMINI_MODEL || '').trim();
  return /^[A-Za-z0-9][A-Za-z0-9._\-/]{0,99}$/.test(m) && !m.includes('..') ? m : '';
};
export const keyOf = (env = process.env) => String(env.GEMINI_API_KEY || '').trim();

// Whether the chat answers on this server, and if not, why (for the log,
// /api/health and the tests; a visitor is only ever told "not here").
//   switch       FRONT_CHAT is not "on"
//   key          no GEMINI_API_KEY
//   model        no GEMINI_MODEL (or not a model's name)
//   environment  a client's server
//   locked       the demo with a private sample for every visitor
export const chatState = (env = process.env) => {
  if (String(env.FRONT_CHAT || '').trim().toLowerCase() !== 'on') return { on: false, why: 'switch' };
  if (!keyOf(env)) return { on: false, why: 'key' };
  if (!modelOf(env)) return { on: false, why: 'model' };
  if (!ON_ENVS.includes(envName(env))) return { on: false, why: 'environment' };
  if (demoOn()) return { on: false, why: 'locked' };
  return { on: true, why: null };
};

// The pages that may ask: the website, and on a developer's machine only,
// a page served from that machine.
const SITE_ORIGINS = Object.freeze(['https://base.win', 'https://www.base.win']);
export const originAllowed = (origin, env = process.env) => {
  if (!origin) return false;
  if (SITE_ORIGINS.includes(origin)) return true;
  if (envName(env) !== 'local') return false;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin);
};

// Today's counts.
let day = null;
let questions = 0;
let tokens = 0;
let byAddress = new Map();
let inFlight = new Set();
let burst = makeLimiter({ windowMs: 60_000, max: PER_MINUTE });

const roll = () => {
  const today = dayOf();
  if (today !== day) { day = today; questions = 0; tokens = 0; byAddress = new Map(); }
};

// The address the limits count by: an IPv4 address as it is; an IPv6
// address by its first 64 bits (one home or phone is usually given a whole
// /64, so its addresses count as one); an IPv4 address written as IPv6 as
// the IPv4 address it is.
export const addressKey = (ip) => {
  const raw = String(ip || '').trim().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (!raw.includes(':')) return raw;
  const mapped = /^(?:0*:)*:?ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(raw);
  if (mapped) return mapped[1];
  const [head, tail] = raw.includes('::') ? raw.split('::') : [raw, null];
  const front = head ? head.split(':') : [];
  const back = tail ? tail.split(':') : [];
  if (tail != null && back.at(-1)?.includes('.')) back.splice(-1, 1, '0', '0');
  const fill = tail == null ? [] : Array(Math.max(0, 8 - front.length - back.length)).fill('0');
  const groups = [...front, ...fill, ...back];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return raw.slice(0, 64);
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
};

// One more question from an address: null when it may be asked (and it is
// counted), else what stops it: 'busy' (one at a time from an address),
// 'minute', 'address' or 'day' (its limits) or 'tokens' (the day's budget).
export const takeQuestion = (address, settings = chatSettings()) => {
  roll();
  if (inFlight.has(address)) return 'busy';
  if (tokens >= settings.dailyTokens) return 'tokens';
  if (questions >= settings.dailyMax) return 'day';
  if ((byAddress.get(address) || 0) >= settings.perAddress) return 'address';
  if (byAddress.size >= ADDRESS_TABLE_MAX && !byAddress.has(address)) return 'day';
  if (burst(address)) return 'minute';
  questions += 1;
  byAddress.set(address, (byAddress.get(address) || 0) + 1);
  inFlight.add(address);
  return null;
};

// The answer is over (or failed): the address may ask again, and the
// tokens it used count against the day.
export const doneQuestion = (address, used = 0) => {
  inFlight.delete(address);
  roll();
  tokens += Math.max(0, Number(used) || 0);
};

// Output tokens Gemini's usage metadata says an answer used: the answer's
// own (candidatesTokenCount) and any thinking (thoughtsTokenCount), both
// billed as output.
export const tokensOf = (usage) => {
  if (!usage) return 0;
  return ['candidatesTokenCount', 'thoughtsTokenCount']
    .reduce((n, k) => n + Math.max(0, Number(usage[k]) || 0), 0);
};

export const today = () => { roll(); return { day, questions, tokens, addresses: byAddress.size }; };

export const _resetForTest = () => {
  day = null; questions = 0; tokens = 0; byAddress = new Map(); inFlight = new Set();
  burst = makeLimiter({ windowMs: 60_000, max: PER_MINUTE });
};

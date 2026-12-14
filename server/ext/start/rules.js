// What base.win/start takes (ext/start): the fee, the User Agreement's
// version, the plans and kinds on offer, the addresses no one may choose,
// the words that hold a paid sign-up for the owner to look at, and the check
// of everything the form sends. Ported from the first sign-up worker
// (apps/signup-worker/src/lib.js and config.js). The server's image doesn't
// carry apps/, so its lists are copied here, and start-desk.test.js checks
// the copies against theirs. Nothing here reads a setting or the database.
import { z } from 'zod';
import { W } from './words.js';

export const TERMS_VERSION = '2026-12-04';
// The one-time setup fee, charged on the payment page: $19 US.
export const FEE = Object.freeze({ cents: 1900, currency: 'usd' });
// The plans on offer now. Paid plans come later.
export const PLANS = Object.freeze(['free']);
// What the form's "What are you running?" sends (words.js KIND_WORDS says
// each in words).
export const KINDS = Object.freeze(['candidate', 'slate', 'nomination', 'organization', 'fundraising']);
// The three kinds of election campaign: they have an office and an election day.
export const ELECTION_KINDS = Object.freeze(['candidate', 'slate', 'nomination']);
// "What will you do first?" (pick up to three).
export const FIRST_USES = Object.freeze(['people', 'website', 'events', 'donations', 'volunteers', 'email']);

// ── Addresses ──
// <slug>.base.win. Addresses no one may choose: the first worker's list
// (apps/signup-worker/src/config.js), every name the control centre keeps
// (apps/platform/campaigns.mjs), and four more: signup, pool (the ready
// servers are named pool-…), start and ready.
const WORKER_RESERVED = [
  'www', 'demo', 'ops', 'api', 'app', 'admin', 'mail', 'email', 'smtp', 'staging', 'status', 'help', 'support',
  'docs', 'blog', 'start', 'base', 'basewin', 'login', 'signin', 'signup', 'account', 'accounts', 'billing',
  'pay', 'payments', 'static', 'assets', 'cdn', 'dev', 'test', 'preview', 'news', 'about', 'pricing', 'trust',
  'guides', 'features', 'compare', 'terms', 'privacy', 'security', 'root', 'system', 'official', 'election',
  'elections', 'vote', 'voting', 'hq', 'hub', 'platform', 'door', 'desk', 'field', 'site', 'sample',
];
const CONTROL_CENTRE_RESERVED = [
  'ops', 'hub', 'api', 'admin', 'platform', '_ops', '_hooks', 'www', 'door', 'status', 'help', 'mail', 'app',
  'desk', 'field', 'site', 'login', 'assets', 'sample', 'staging', 'demo', 'hq',
];
export const RESERVED = new Set([...WORKER_RESERVED, ...CONTROL_CENTRE_RESERVED, 'signup', 'pool', 'start', 'ready']);
// Nor may an address start with one of these: the ready servers' names,
// base.win's own name, and the prefix of a name in another alphabet.
export const RESERVED_STARTS = Object.freeze(['pool-', 'base-win', 'xn--']);
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

export const normalizeSlug = (s) => (typeof s === 'string' ? s.trim().toLowerCase() : '');

// What is wrong with an address, in the applicant's words, or null.
export const slugProblem = (slug) => {
  if (slug.length < 3 || slug.length > 40) return W.field.slugLength;
  if (!SLUG_RE.test(slug)) return W.field.slugShape;
  if (slug.includes('--')) return W.field.slugHyphens;
  if (RESERVED.has(slug) || RESERVED_STARTS.some((p) => slug.startsWith(p))) return W.reserved;
  return null;
};

// ── Held for the owner ──
// Words that hold a paid sign-up for the owner to look at before its server
// is set up: a name that could pass for a government, an election office, a
// bank, a sign-in page or a well-known company. They count as whole words
// of the address or the organization's name, alone or run together, with
// or without a space or hyphen between them (bank, pay-pal, sign in,
// applesupport), and never as a piece of an ordinary word: "Applegate",
// "Governor" and "Supporters" don't count. Some count anywhere in a word,
// since no ordinary word has them inside and an address is most often
// written run together with a place (electionsbc, officialsurrey,
// citylogin): paypal, google, microsoft, base-win, elections, official,
// login and verify. Three count at the end of a word (bcgov,
// surreygovernment, mysignin), where no ordinary word ends with them,
// though many start with them (Governor, signing). "party" and "election"
// aren't here: they are ordinary words in the names of the slates and
// campaigns base.win is for.
export const REVIEW_WORDS = Object.freeze([
  'government', 'gov', 'official', 'elections', 'bank', 'login', 'signin', 'verify', 'secure', 'support',
  'paypal', 'stripe', 'google', 'apple', 'microsoft', 'base-win',
]);
const lettersOf = (w) => w.replace(/[^a-z0-9]/g, '');
const REVIEW_BY_LETTERS = new Map(REVIEW_WORDS.map((w) => [lettersOf(w), w]));
const INSIDE_ANY_WORD = Object.freeze(['paypal', 'google', 'microsoft', 'base-win', 'elections', 'official', 'login', 'verify']);
const ENDS_A_WORD = Object.freeze(['gov', 'government', 'signin']);
const plainLetters = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// A name's words: letters and numbers, split where letters meet numbers too
// (gov2026 is gov and 2026).
const wordsOf = (s) => plainLetters(s).split(/[^a-z0-9]+|(?<=[a-z])(?=[0-9])|(?<=[0-9])(?=[a-z])/).filter(Boolean);
// The review words that, run together, make up all of these letters
// (applesupport → apple, support), or none when they don't.
const madeOf = (letters) => {
  // upTo[i]: the review words that make up letters.slice(0, i), if any do.
  const upTo = [[]];
  for (let i = 1; i <= letters.length; i++) {
    for (const [word, listed] of REVIEW_BY_LETTERS) {
      const from = i - word.length;
      if (from >= 0 && upTo[from] && letters.slice(from, i) === word) {
        upTo[i] = [...upTo[from], listed];
        break;
      }
    }
  }
  return upTo[letters.length] || [];
};

// The review words in these names, as listed above, each once.
export const reviewHits = (...names) => {
  const hits = new Set();
  for (const name of names) {
    const words = wordsOf(name);
    for (let i = 0; i < words.length; i++) {
      // A word alone, or with the one or two after it (pay pal, sign in).
      let joined = '';
      for (let j = i; j < Math.min(words.length, i + 3); j++) {
        joined += words[j];
        for (const hit of madeOf(joined)) hits.add(hit);
      }
      for (const brand of INSIDE_ANY_WORD) if (words[i].includes(lettersOf(brand))) hits.add(brand);
      for (const last of ENDS_A_WORD) if (words[i].endsWith(lettersOf(last))) hits.add(last);
    }
  }
  return [...hits];
};

// Why a paid sign-up waits for the owner (start_signups.review_why), or null
// when it doesn't: the card's risk is anything but normal (or wasn't given),
// the payment was a test, or the name has a review word. For the owner's
// eyes only.
export const reviewWhy = ({ risk, livemode, slug, org_name: orgName }) => {
  const why = [];
  if (risk !== 'normal') why.push(`card risk: ${risk || 'not given'}`);
  if (livemode !== true) why.push('a test payment');
  const hits = reviewHits(slug, orgName);
  if (hits.length) why.push(`the name has: ${hits.join(', ')}`);
  return why.length ? why.join('; ') : null;
};

// ── Place ──
// A Canadian province or territory as typed (BC, B.C., British Columbia,
// Colombie-Britannique) → its two-letter code, or null. Canada's rules
// differ by province (B.C. municipal campaigns have their own limits), so a
// Canadian sign-up must name one the desk can read.
const PROVINCE_NAMES = {
  AB: ['Alberta', 'Alta'],
  BC: ['British Columbia', 'Colombie-Britannique'],
  MB: ['Manitoba', 'Man'],
  NB: ['New Brunswick', 'Nouveau-Brunswick'],
  NL: ['Newfoundland and Labrador', 'Newfoundland', 'Labrador', 'Terre-Neuve-et-Labrador', 'Nfld', 'NF'],
  NS: ['Nova Scotia', 'Nouvelle-Écosse'],
  NT: ['Northwest Territories', 'NWT', 'Territoires du Nord-Ouest'],
  NU: ['Nunavut'],
  ON: ['Ontario', 'Ont'],
  PE: ['Prince Edward Island', 'PEI', 'Île-du-Prince-Édouard'],
  QC: ['Quebec', 'Que', 'PQ'],
  SK: ['Saskatchewan', 'Sask'],
  YT: ['Yukon', 'Yukon Territory'],
};
const lettersOnly = (s) => plainLetters(s).replace(/[^a-z]/g, '');
const PROVINCE_OF = new Map(Object.entries(PROVINCE_NAMES).flatMap(([code, names]) => [code, ...names].map((n) => [lettersOnly(n), code])));
export const provinceOf = (region) => PROVINCE_OF.get(lettersOnly(region)) || null;

// The rules a new organization's server starts with: B.C.'s municipal
// rules for an election campaign in B.C., else none.
export const jurisdictionOf = ({ country, region, kind }) => (country === 'CA' && region === 'BC' && ELECTION_KINDS.includes(kind) ? 'bc-municipal' : 'none');

// ── Time ──
// A real calendar day, written YYYY-MM-DD.
export const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export const LAST_DAY = '2100-12-31';
// A time zone's name as the server's own clock library knows it (America/Vancouver), or null.
export const timeZoneOf = (tz) => {
  if (typeof tz !== 'string' || !tz.trim() || tz.length > 64) return null;
  try { return new Intl.DateTimeFormat('en', { timeZone: tz.trim() }).resolvedOptions().timeZone; } catch { return null; }
};
// Today's date where the applicant is (else in UTC), YYYY-MM-DD.
export const dayIn = (tz, at) => {
  const zone = timeZoneOf(tz);
  if (!zone) return new Date(at).toISOString().slice(0, 10);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};

// ── The form ──
// Line breaks and other control characters out of everything typed: it goes
// into emails and onto the owner's page. So are the marks that turn the
// direction of the text around, which could make a name read on screen as
// something other than what it is.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;
const TURNS = /[\u202a-\u202e\u2066-\u2069]/g;
const text = (v) => (typeof v === 'string' ? v.replace(TURNS, '').replace(CONTROL, ' ').trim() : '');
const emailOk = z.email().max(254);

// What the form sent → { ok, data, errors }. data is the row's fields, as
// saved; errors maps each field to the words shown beside it. Fields the
// desk doesn't keep (the honeypot, the preview code, the Turnstile answer,
// Analytics' ids) are read elsewhere or not at all. `at` is now, in ms.
export const checkSignup = (body, at) => {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const errors = {};
  const within = (k, max, { need = true } = {}) => {
    const v = text(b[k]);
    if ((need && !v) || v.length > max) errors[k] = W.field[k];
    return v || null;
  };
  const name = within('name', 120);
  const email = text(b.email).toLowerCase();
  if (!emailOk.safeParse(email).success) errors.email = W.field.email;
  const phone = within('phone', 40, { need: false });
  const orgName = within('org_name', 120);
  const kind = KINDS.includes(b.kind) ? b.kind : null;
  if (!kind) errors.kind = W.field.kind;
  const election = ELECTION_KINDS.includes(kind);
  // An office and an election day for an election campaign; neither for anyone else.
  const office = election ? within('office', 120, { need: false }) : null;
  const tz = timeZoneOf(b.tz);
  if (!tz) errors.tz = W.field.tz;
  let electionDate = null;
  if (election) {
    const day = text(b.election_date);
    if (!isDay(day) || day < dayIn(tz, at) || day > LAST_DAY) errors.election_date = W.field.election_date;
    else electionDate = day;
  }
  const country = typeof b.country === 'string' && /^[A-Z]{2}$/.test(b.country) ? b.country : null;
  if (!country) errors.country = W.field.country;
  let region = within('region', 80, { need: false });
  if (country === 'CA' && !errors.region) {
    region = provinceOf(region);
    if (!region) errors.region = W.field.province;
  }
  const city = within('city', 80);
  const slug = normalizeSlug(b.slug);
  const problem = slugProblem(slug);
  if (problem) errors.slug = problem;
  if (b.agree !== true) errors.agree = W.field.agree;
  if (b.terms_version !== TERMS_VERSION) errors.terms_version = W.field.terms;
  if (b.plan !== undefined && !PLANS.includes(b.plan)) errors.plan = W.field.plan;
  // Up to three, of those on offer; anything else is left out.
  const firstUse = Array.isArray(b.first_use) ? [...new Set(b.first_use.filter((u) => FIRST_USES.includes(u)))].slice(0, 3) : [];
  const ok = Object.keys(errors).length === 0;
  const data = ok ? {
    name, email, phone, org_name: orgName, kind, office, election_date: electionDate, country, region, city, tz, slug,
    first_use: firstUse, terms_version: TERMS_VERSION, jurisdiction: jurisdictionOf({ country, region, kind }),
  } : null;
  return { ok, data, errors };
};

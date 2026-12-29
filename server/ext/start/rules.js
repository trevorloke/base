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
// The level of government an election campaign runs for. A form that
// doesn't ask sends none, and is taken as before (municipal in B.C.).
export const LEVELS = Object.freeze(['municipal', 'provincial', 'federal']);
// "What will you do first?" (pick up to three).
export const FIRST_USES = Object.freeze(['people', 'website', 'events', 'donations', 'volunteers', 'email']);

// ── Addresses ──
// <slug>.base.win. Addresses no one may choose: the first worker's list
// (apps/signup-worker/src/config.js), every name the control centre keeps
// (apps/platform/campaigns.mjs), every name its DNS client keeps for
// base.win itself and so never connects (apps/platform/dns-api.mjs), four
// more (signup, pool — the ready servers are named pool-… — start and
// ready), and names that read as a service of base.win's own.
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
const DNS_RESERVED = [
  'www', 'mail', 'smtp', 'imap', 'pop', 'pop3', 'mx', 'ns', 'ns1', 'ns2', 'send', 'bounce', 'bounces', 'email', 'ftp',
  'autodiscover', 'autoconfig', 'webmail', 'hq', 'ops', 'demo', 'staging', 'api', 'app', 'admin', 'status', 'help', 'support', 'docs', 'blog',
  'shop', 'store', 'start', 'try', 'door', 'base', 'root', 'dev', 'test',
];
export const SERVICE_RESERVED = Object.freeze([
  'payment', 'checkout', 'auth', 'sso', 'password', 'reset', 'invoice', 'refund', 'portal', 'dashboard', 'console', 'mta-sts',
  'www1', 'wwww', 'ops1', 'ops-team', 'hq-ops', 'opsbase', 'sign-up', 'openpgpkey', 'wpad', 'postmaster', 'abuse', 'noreply', 'webhooks',
]);
export const RESERVED = new Set([...WORKER_RESERVED, ...CONTROL_CENTRE_RESERVED, ...DNS_RESERVED, ...SERVICE_RESERVED, 'signup', 'pool', 'start', 'ready']);
// Nor may an address start with one of these: the ready servers' names,
// base.win's own name, and the prefix of a name in another alphabet.
export const RESERVED_STARTS = Object.freeze(['pool-', 'base-win', 'xn--']);
// Nor may its first or last word be one of these, which name base.win's
// own servers and pages (ops-team, www-login, pay-hq, admin-team).
export const RESERVED_WORDS = Object.freeze(['ops', 'hq', 'www', 'auth', 'pay', 'billing', 'admin', 'password', 'payment', 'payments',
  'login', 'signin', 'signup', 'webmail', 'smtp']);
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

export const normalizeSlug = (s) => (typeof s === 'string' ? s.trim().toLowerCase() : '');

// A name with one or two numbers after it reads as the name (www2, ops1).
const numberless = (word) => word.replace(/\d{1,2}$/, '');
// Numbers that stand in for letters (0ps, adm1n, he1p). A 1 may be an l or
// an i.
const AS_LETTERS = [{ 0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b' }, { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b' }];
const asLetters = (name) => AS_LETTERS.map((as) => name.replace(/[0134578]/g, (d) => as[d]));
const reservedAsRead = (slug) => {
  const words = slug.split('-');
  return RESERVED.has(slug) || RESERVED.has(numberless(slug)) || RESERVED_STARTS.some((p) => slug.startsWith(p))
    || [words[0], words.at(-1)].some((w) => RESERVED_WORDS.includes(numberless(w)));
};
// As it is written, and with its numbers read as the letters they stand for.
const reserved = (slug) => [slug, ...asLetters(slug)].some(reservedAsRead);

// What is wrong with an address, in the applicant's words, or null.
export const slugProblem = (slug) => {
  if (slug.length < 3 || slug.length > 40) return W.field.slugLength;
  if (!SLUG_RE.test(slug)) return W.field.slugShape;
  if (slug.includes('--')) return W.field.slugHyphens;
  if (reserved(slug)) return W.reserved;
  return null;
};

// ── Held for the owner ──
// Words that hold a paid sign-up for the owner to look at before its server
// is set up: a name that could pass for a government, an election office, a
// tax or benefits office, a bank, a sign-in page or a well-known company.
// The address and the organization's name are read the same way:
//
//   · Small letters, accents off, and letters that only look Latin (a
//     Cyrillic о, a Greek ο) read as the letters they look like; marks no
//     one sees are taken out. A number standing in for a letter is read as
//     that letter too (g00gle, e1ections, paypa1).
//   · ANYWHERE: these count anywhere in a word, since an address is most
//     often written run together (tdbank, govbc, securelogin, appleid).
//     Ordinary words that happen to hold one are set aside first
//     (ORDINARY): Governor, Supporters, Riverbank, Applegate, Stripes, and
//     a food bank, which no one takes for a bank.
//   · Run together or spelled apart, the same words count (pay-pal,
//     sign in, base win).
//   · signin counts at the end of a word (mysignin), where no ordinary word
//     ends with it, though many hold it (signing, designing).
//   · WHOLE: short names of institutions count only as a word of their own
//     (cra, bmo), or at the start or end of one (rbc, cibc).
//   · JOINED: an institution's name of several words counts however it is
//     broken up (canada-revenue, canadarevenue).
//   · An election, a vote, a service or a revenue office next to the name
//     of a country or province (election-bc, votecanada, service ontario).
//   · A name that starts "City of", "Town of" and the like.
//   · In the organization's name, a word that mixes two alphabets.
//
// "party" and "election" alone aren't here: they are ordinary words in the
// names of the slates and campaigns base.win is for.
export const REVIEW_WORDS = Object.freeze([
  'government', 'gov', 'official', 'elections', 'bank', 'login', 'signin', 'verify', 'secure', 'support',
  'paypal', 'stripe', 'google', 'apple', 'microsoft', 'amazon', 'interac', 'base-win',
  // The same in French, and two more ways to say "verify".
  'gouvernement', 'gouv', 'banque', 'verification', 'verified',
]);
const lettersOf = (w) => w.replace(/[^a-z0-9]/g, '');
const REVIEW_BY_LETTERS = new Map(REVIEW_WORDS.map((w) => [lettersOf(w), w]));
// Longest first: where government is, gov isn't said as well.
const ANYWHERE = REVIEW_WORDS.filter((w) => w !== 'signin').sort((a, b) => b.length - a.length);
const ENDS_A_WORD = Object.freeze(['signin']);
const WHOLE = Object.freeze(['cra', 'irs', 'bmo', 'account', 'accounts']);
const STARTS_OR_ENDS = Object.freeze(['rbc', 'cibc', 'hsbc']);
const JOINED = Object.freeze(['canadarevenue', 'revenuquebec', 'tdcanada', 'tdtrust']);
// Ordinary words and names that hold a review word ("-?" where a hyphen or
// a space may fall). Standing as words of their own they are set aside
// before the look; run into a longer word, the review word inside them
// isn't counted. Either way the rest of the name is still read
// (governor-bank, riverbanklogin).
const ORDINARY_WORDS = Object.freeze([
  'governors?', 'governance', 'governing', 'governed', 'mcgovern', 'govan', 'non-?governmental', 'ungoverned', 'self-?governing',
  'supporters?', 'supporting', 'supportive', 'supported',
  'in-?secure', 'secured', 'securely',
  'pineapples?', 'crabapples?', 'grapple[sd]?', 'dappled?', 'applegate', 'appleton', 'appleby', 'applewood', 'appleyard', 'applebaum',
  'applewhite', 'appledale', 'appleseed', 'applesauce', 'apple-?trees?', 'apple-?valley',
  'pinstripes?',
  'food-?banks?', 'blood-?banks?', 'seed-?banks?', 'tool-?banks?', 'diaper-?banks?', 'time-?banks?',
  'river-?banks?', 'fairbanks?', 'burbank', 'eubanks?', 'sand-?banks?', 'snow-?banks?', 'west-?bank', 'east-?bank', 'north-?bank', 'south-?bank',
  'bankhead', 'bankside', 'embankments?',
  'interact(?:ed|ing|ive|ions?)', 'amazonians?', 'amazonia',
  'gouverneure?s?', 'gouvernance', 'banques?-?alimentaires?',
]);
// These only as words of their own (tdbanks, interactransfer and
// amazonaccount are still read).
const ORDINARY_ALONE = Object.freeze(['banks', 'apples', 'stripes', 'striped', 'governs?', 'interacts?', 'amazonas']);
const ORDINARY = new RegExp(`(?<![a-z0-9])(?:${[...ORDINARY_WORDS, ...ORDINARY_ALONE].join('|')})(?![a-z0-9])`, 'g');
const ORDINARY_INSIDE = new RegExp(ORDINARY_WORDS.map((w) => w.replaceAll('-?', '')).join('|'), 'g');
// Next to a place, these read as its office: an election or a vote on
// either side of it, a service or a revenue office before it.
const OFFICE_WORDS = Object.freeze(['election', 'vote', 'votes', 'voter', 'voters', 'voting', 'services', 'service', 'revenue']);
const BEFORE_A_PLACE_ONLY = Object.freeze(['services', 'service', 'revenue']);
const PLACES = new Set(['canada', 'bc', 'britishcolumbia', 'ab', 'alberta', 'sk', 'saskatchewan', 'mb', 'manitoba', 'ontario', 'qc', 'quebec',
  'nb', 'newbrunswick', 'ns', 'novascotia', 'pei', 'princeedwardisland', 'nl', 'newfoundland', 'labrador', 'yt', 'yukon', 'nt', 'nwt',
  'northwestterritories', 'nu', 'nunavut', 'usa', 'america', 'unitedstates', 'uk', 'britain', 'england', 'scotland', 'wales', 'ireland',
  'australia', 'nz', 'newzealand']);
// "City of Surrey", city-of-surrey, cityofsurrey.
const STARTS_AS_A_PLACE = /^(?:(?:city|town|township|village|district|municipality|county|province)-of(?:-|$)|(?:city|town|village)of(?!f)[a-z]{3})/;

// Letters of other alphabets that look like Latin ones, as the letter they
// look like.
const LOOKS_LIKE = new Map(Object.entries({
  а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', ѕ: 's', і: 'i', ї: 'i', ј: 'j',
  ԁ: 'd', һ: 'h', ԛ: 'q', ԝ: 'w', ӏ: 'l', ɡ: 'g', ı: 'i',
  α: 'a', β: 'b', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x',
}));
const plainLetters = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// A name as it is read here: plain letters, look-alikes as what they look
// like, unseen marks out, and a hyphen for anything else between words.
const readable = (s) => [...plainLetters(s).replace(/\p{Cf}/gu, '')].map((ch) => LOOKS_LIKE.get(ch) ?? ch).join('')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// A name's words: letters and numbers, split where letters meet numbers too
// (gov2026 is gov and 2026).
const wordsOf = (name) => name.split(/-|(?<=[a-z])(?=[0-9])|(?<=[0-9])(?=[a-z])/).filter(Boolean);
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
// The review words anywhere in one word, in the order they stand, the
// longest at each place.
const inside = (word) => {
  const within = (spans, at, length) => spans.some((f) => at >= f.at && at + length <= f.at + f.length);
  const ordinary = [...word.matchAll(ORDINARY_INSIDE)].map((m) => ({ at: m.index, length: m[0].length }));
  const found = [];
  for (const listed of ANYWHERE) {
    const letters = lettersOf(listed);
    for (let at = word.indexOf(letters); at >= 0; at = word.indexOf(letters, at + 1)) {
      if (!within(ordinary, at, letters.length) && !within(found, at, letters.length)) found.push({ at, length: letters.length, listed });
    }
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.listed);
};
// An office word and a place run together as one word (electionbc, bcvotes) → "election + bc".
const officeOf = (word) => {
  for (const office of OFFICE_WORDS) {
    if (word.startsWith(office) && PLACES.has(word.slice(office.length))) return `${office} + ${word.slice(office.length)}`;
    if (!BEFORE_A_PLACE_ONLY.includes(office) && word.endsWith(office) && PLACES.has(word.slice(0, -office.length))) return `${office} + ${word.slice(0, -office.length)}`;
  }
  return null;
};

// What holds one reading of a name (readable, with or without its numbers
// read as letters), each once, in the order it stands.
const hitsIn = (name) => {
  const hits = new Set();
  const place = STARTS_AS_A_PLACE.exec(name);
  if (place) hits.add(`${/^[a-z]+?(?=-?of)/.exec(place[0])[0]} of`);
  const kept = name.replace(ORDINARY, '');
  const words = wordsOf(kept);
  for (let i = 0; i < words.length; i++) {
    // A word alone, or with the one or two after it (pay pal, sign in).
    let joined = '';
    for (let j = i; j < Math.min(words.length, i + 3); j++) {
      joined += words[j];
      for (const hit of madeOf(joined)) hits.add(hit);
    }
    for (const hit of inside(words[i])) hits.add(hit);
    for (const last of ENDS_A_WORD) if (words[i].endsWith(last)) hits.add(last);
    if (WHOLE.includes(words[i])) hits.add(words[i]);
    for (const code of STARTS_OR_ENDS) if (words[i].startsWith(code) || words[i].endsWith(code)) hits.add(code);
    const office = officeOf(words[i]);
    if (office) hits.add(office);
    // An office word with a place before or after it, of up to three words (election british columbia).
    if (OFFICE_WORDS.includes(words[i])) {
      for (let k = 1; k <= 3; k++) {
        const after = words.slice(i + 1, i + 1 + k).join('');
        const before = BEFORE_A_PLACE_ONLY.includes(words[i]) ? '' : words.slice(Math.max(0, i - k), i).join('');
        for (const where of [after, before]) if (PLACES.has(where)) hits.add(`${words[i]} + ${where}`);
      }
    }
  }
  const letters = lettersOf(kept);
  for (const whole of JOINED) if (letters.includes(whole)) hits.add(whole);
  // base.win's own name at the end of a longer word (thebase-win).
  if (/base-win(?![a-z0-9])/.test(kept)) hits.add('base-win');
  return hits;
};

// The review words in these names, as listed above, each once.
export const reviewHits = (...names) => {
  const hits = new Set();
  for (const name of names) {
    const read = readable(name);
    const readings = [read, ...asLetters(read)];
    for (const reading of new Set(readings)) for (const hit of hitsIn(reading)) hits.add(hit);
  }
  return [...hits];
};

// Whether a word of the organization's name mixes Latin letters with
// another alphabet's: a name made to read as one it isn't.
const LATIN = /\p{Script=Latin}/u;
const OTHER_LETTER = /(?!\p{Script=Latin})\p{L}/u;
export const mixedAlphabets = (name) => String(name ?? '').normalize('NFKC').split(/[^\p{L}\p{M}\p{N}]+/u)
  .some((word) => LATIN.test(word) && OTHER_LETTER.test(word));

// Why a paid sign-up waits for the owner (start_signups.review_why), or null
// when it doesn't: the card's risk is anything but normal (or wasn't given),
// the payment was a test, or the name has a review word. For the owner's
// eyes only.
export const reviewWhy = ({ risk, livemode, slug, org_name: orgName }) => {
  const why = [];
  if (risk !== 'normal') why.push(`card risk: ${risk || 'not given'}`);
  if (livemode !== true) why.push('a test payment');
  const hits = reviewHits(slug, orgName);
  if (mixedAlphabets(orgName)) hits.push('two alphabets in one word');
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

// The rules a new organization's server starts with (server/lib/org.js
// JURISDICTIONS), for an election campaign in Canada, by its level:
//
//   federal, anywhere in Canada    → federal (the Canada Elections Act's limits)
//   provincial, in B.C.            → bc-provincial
//   municipal or not said, in B.C. → bc-municipal
//
// Anything else starts with none: base.win carries no other province's
// rules yet, and saying none is better than applying B.C.'s to Ontario.
export const jurisdictionOf = ({ country, region, kind, level }) => {
  if (country !== 'CA' || !ELECTION_KINDS.includes(kind)) return 'none';
  if (level === 'federal') return 'federal';
  if (region !== 'BC') return 'none';
  return level === 'provincial' ? 'bc-provincial' : 'bc-municipal';
};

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
// A web address or an email address inside a name.
const ADDRESS_IN = /:\/\/|www\.|@/i;

// What the form sent → { ok, data, errors }. data is the row's fields, as
// saved; errors maps each field to the words shown beside it. Fields the
// desk doesn't keep (the honeypot, the preview code, the Turnstile answer,
// the email typed again, an earlier sign-up's id and token, Analytics' ids)
// are read elsewhere or not at all. `at` is now, in ms.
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
  // Typed twice on the form, so a slip is caught before the link is sent
  // to it. A form that asks once sends none, and is taken as before.
  else if (b.email2 !== undefined && text(b.email2).toLowerCase() !== email) errors.email2 = W.field.email2;
  const phone = within('phone', 40, { need: false });
  const orgName = within('org_name', 120);
  // Both names go into emails as they are: no address to follow in either.
  for (const [k, v] of [['name', name], ['org_name', orgName]]) if (!errors[k] && ADDRESS_IN.test(v)) errors[k] = W.field.noAddress;
  const kind = KINDS.includes(b.kind) ? b.kind : null;
  if (!kind) errors.kind = W.field.kind;
  const election = ELECTION_KINDS.includes(kind);
  // An office and an election day for an election campaign; neither for anyone else.
  const office = election ? within('office', 120, { need: false }) : null;
  // The level only an election campaign has. Not asked, it is null; asked, it is one of the three.
  let level = null;
  if (election && b.level !== undefined && b.level !== null && b.level !== '') {
    if (LEVELS.includes(b.level)) level = b.level;
    else errors.level = W.field.level;
  }
  // A municipal seat elected by ward (the map then starts as one ward:
  // server/ext/blocks SCOPES). Said only with a municipal level; else no.
  const ward = level === 'municipal' && b.ward === true;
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
    name, email, phone, org_name: orgName, kind, office, level, ward, election_date: electionDate, country, region, city, tz, slug,
    first_use: firstUse, terms_version: TERMS_VERSION, jurisdiction: jurisdictionOf({ country, region, kind, level }),
  } : null;
  return { ok, data, errors };
};

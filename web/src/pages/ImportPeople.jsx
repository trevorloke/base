// Import people — three steps, one button each: choose a CSV (or paste it),
// match its columns to base.win fields and check it (a dry run: nothing is
// saved), then import it in chunks of 1,000 and place everyone on the map.
// The CSV is parsed here in the browser; the server validates, dedupes against
// people already on file (email → name+phone → name+address; a row with none
// of those matches a person of the same name who has none either) and merges
// by filling blanks only — so importing the same file again adds no one twice.
// Desk roles only — volunteers are sent back to People.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { readXlsx, toCsv } from '../components/xlsx.js';
import {
  readTable as readCsvTable, shapeTable, decodeBytes, isSpreadsheetBinary, breathe, DELIM_NAMES,
} from '../components/csv.js';
import { Link, Navigate, useOutletContext } from 'react-router-dom';
import '../pages/gotv.css';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { matchRating, offeredCandidates, offeredCodes } from '@base-win/shared/scale';
import { VOLUNTEER_ROLES } from '@base-win/shared/canvass';
import { splitFirst } from '@base-win/shared/names';
import { looksLikeContacts } from '@base-win/shared/contactsfile';
import { t as wt } from '../imports-words.js';
import { apiPost, apiGet, action } from '../api.js';
import { newClientId } from '../offline.js';
import GeocodeButton from '../components/GeocodeButton.jsx';
import DriveImport from '../components/DriveImport.jsx';
import { ImportUse, NO_USE, useBody, useReady } from '../components/UseLimits.jsx';
import { RatingChip, useScale } from '../components/RatingButtons.jsx';
import { invalidatePersonData, tagWord } from './People.jsx';
import { FIELD_KEY, FIELDS_QUERY, fieldCell, useImportFields } from '../components/FieldsBits.jsx';
import { choiceKey, guessChoice } from '@base-win/shared/fieldlists';
import { ex } from '../brand.js';
import './import.css';
import '../components/voter-number.css';
import { doorLine, splitUnit } from '@base-win/shared/units';

const DESK = ['manager', 'treasurer', 'staff'];
const CHECK_CHUNK = 2000; // server max per call
const IMPORT_CHUNK = 1000;
// A whole voter file (~500,000 rows, 250 MB) fits; the cap keeps the text
// well under what a browser can hold as one string (~512 million characters).
const MAX_FILE_BYTES = 300 * 1024 * 1024;
const TAG_MAX = 40;

const fmtN = (n) => Number(n || 0).toLocaleString('en-CA');
const fmtMB = (bytes) => `${fmtN(Math.max(1, Math.round(bytes / (1024 * 1024))))} MB`;
const plural = (n, one, many) => `${fmtN(n)} ${n === 1 ? one : many}`;
// "3 rows" and "12 columns", in the reader's language.
const rowsWord = (n) => wt('imports.rows', { n, count: fmtN(n) });
const colsWord = (n) => wt('imports.columns', { n, count: fmtN(n) });
// What a paste is called where a file's name would be.
const PASTED = 'Pasted text';
const sourceName = (name) => (name === PASTED ? wt('imports.file.pasted') : name);

// Does the first row hold a person rather than column names? People paste
// rows with no header line. Data: an email, a phone number, a postal code or
// a house number in it — and no cell that is a column name we know.
const HOUSE_RE = /^\d{1,6}[a-z]?\s+\S/i;
const isHeaderWord = (cell) => {
  const n = normHeader(cell);
  return Boolean(n) && EXACT.some(([, re]) => re.test(n));
};
export function looksLikeData(cells) {
  const vals = cells.map((c) => String(c ?? '').trim()).filter(Boolean);
  if (!vals.length || vals.some(isHeaderWord)) return false;
  return vals.some((v) => EMAIL_RE.test(v) || PHONE_RE.test(v) || POSTAL_RE.test(v) || HOUSE_RE.test(v));
}

// The shared reader (components/csv.js), with this screen's guess at a
// header-less paste.
const readTable = (text, progress, what) => readCsvTable(text, progress, what, looksLikeData);

// ─────────────────────────────────────────────────────────────────────────────
// Column mapping
// ─────────────────────────────────────────────────────────────────────────────

const FIELDS = [
  { key: 'name', get label() { return wt('imports.field.name'); } },
  { key: 'first', get label() { return wt('imports.field.first'); } },
  { key: 'middle', get label() { return wt('imports.field.middle'); } },
  { key: 'last', get label() { return wt('imports.field.last'); } },
  { key: 'email', get label() { return wt('imports.field.email'); } },
  { key: 'phone', get label() { return wt('imports.field.phone'); } },
  { key: 'house_number', get label() { return wt('imports.field.houseNumber'); } },
  { key: 'address', get label() { return wt('imports.field.address'); } },
  { key: 'unit', get label() { return wt('imports.field.unit'); } },
  { key: 'city', get label() { return wt('imports.field.city'); } },
  { key: 'postal', get label() { return wt('imports.field.postal'); } },
  { key: 'voter_number', get label() { return wt('imports.field.voterNumber'); } },
  { key: 'tags', get label() { return wt('imports.field.tags'); } },
  { key: 'rating', get label() { return wt('imports.field.rating'); } },
  { key: 'lat', get label() { return wt('imports.field.lat'); } },
  { key: 'lng', get label() { return wt('imports.field.lng'); } },
  { key: 'volunteer', get label() { return wt('imports.field.volunteer'); } },
  { key: 'donor', get label() { return wt('imports.field.donor'); } },
  { key: 'voted', get label() { return wt('imports.field.voted'); } },
  { key: 'instagram', label: 'Instagram' },
  { key: 'x', label: 'X (Twitter)' },
  { key: 'tiktok', label: 'TikTok' },
  { key: 'reddit', label: 'Reddit' },
  { key: 'facebook', label: 'Facebook' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'bluesky', label: 'Bluesky' },
  { key: 'threads', label: 'Threads' },
  { key: 'social', get label() { return wt('imports.field.social'); } },
];
const SKIP = '';
const fieldLabel = (key) => FIELDS.find((f) => f.key === key)?.label || key;
// The same, inside a sentence ("adds phone, postal code"). A network's name is its own word.
const WORD_KEYS = { socials: 'socials', email: 'email', phone: 'phone', address: 'address', house_number: 'houseNumber', unit: 'unit', city: 'city', postal: 'postal', voter_number: 'voterNumber', tags: 'tags', rating: 'rating', lat: 'lat', lng: 'lng', volunteer: 'volunteer', donor: 'donor', voted: 'voted', social: 'social' };
const NETWORK_WORD = { instagram: 'Instagram', x: 'X', tiktok: 'TikTok', reddit: 'Reddit', facebook: 'Facebook', linkedin: 'LinkedIn', youtube: 'YouTube', bluesky: 'Bluesky', threads: 'Threads' };
const fieldWord = (key) => (WORD_KEYS[key] ? wt(`imports.word.${WORD_KEYS[key]}`) : NETWORK_WORD[key]) || key;
const MULTI = new Set(['tags']); // several columns can feed tags; every other field takes one column

const normHeader = (h) =>
  String(h || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
// A profile field's name against a column's, in any script ("语言", "ਭਾਸ਼ਾ"):
// every language's letters, digits and vowel signs count, Latin accents
// fold as above; a name of only symbols is empty and matches nothing.
const fieldKey = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

// Exact header names first, then looser "contains" rules, then the values.
const EXACT = [
  ['email', /^(e?mail|emailaddress|emailaddr|primaryemail|personalemail|homeemail|email\d|courriel)$/],
  ['first', /^(first|firstname|fname|given|givenname|forename|firstnames)$/],
  ['middle', /^(middle|middlename|middlenames|middleinitial|mi|mname|secondname)$/],
  ['last', /^(last|lastname|lname|surname|familyname)$/],
  ['name', /^(name|fullname|contactname|displayname|votername|membername|donorname|person|contact|names)$/],
  ['phone', /^(phone|phonenumber|phoneno|tel|telephone|mobile|mobilephone|mobilenumber|cell|cellphone|cellnumber|primaryphone|phone\d)$/],
  ['house_number', /^(housenumber|houseno|housenum|hsenum|civicnumber|civicno|streetnumber|streetno|stnum|number|no)$/],
  ['lat', /^(lat|latitude|ylat|y)$/],
  ['lng', /^(lng|lon|long|longitude|xlong|x)$/],
  ['volunteer', /^(volunteer|isvolunteer|volunteerflag|vol)$/],
  ['donor', /^(donor|isdonor|donorflag)$/],
  ['voted', /^(voted|hasvoted|didvote|votedyn|voted10)$/],
  ['unit', /^(unit|unitnumber|unitno|houseunit|apt|aptno|aptnumber|apartment|suite|suiteno|address2|addressline2|street2)$/],
  ['address', /^(address|streetaddress|streetaddress1|address1|addressline1|street|street1|streetname|civicaddress|homeaddress|residentialaddress|mailingaddress|addr)$/],
  ['city', /^(city|town|municipality|locality|cityname)$/],
  ['postal', /^(postal|postalcode|postcode|zip|zipcode|pc)$/],
  // The list of electors' own number for each voter (never a bare "ID": that is the rating's).
  ['voter_number', /^(voternumber|voterno|voternum|voterid|votersid|voteridnumber|electorid|electornumber|electorno)$/],
  ['tags', /^(tags?|groups?|labels?|lists?|segments?|categories|category)$/],
  ['rating', /^(rating|supportlevel|supportid|id|idlevel|supportscore|canvassid|canvassrating|doorrating)$/],
  ['instagram', /^(instagram|insta|ig|instagramhandle|instagramusername)$/],
  ['x', /^(twitter|xhandle|twitterhandle|twitterusername|xtwitter|twitterx)$/],
  ['tiktok', /^(tiktok|tiktokhandle|tiktokusername)$/],
  ['reddit', /^(reddit|reddithandle|redditusername|redditname)$/],
  ['facebook', /^(facebook|fb|facebookurl)$/],
  ['linkedin', /^(linkedin|linkedinurl)$/],
  ['youtube', /^(youtube|youtubechannel)$/],
  ['bluesky', /^(bluesky|bsky)$/],
  ['threads', /^threads$/],
  ['social', /^(social|socials|socialmedia)$/],
];
const CONTAINS = [
  ['email', /e?mail/],
  ['first', /firstname|givenname|forename/],
  ['middle', /middlename|middleinitial/],
  ['last', /lastname|surname|familyname/],
  ['phone', /^(?!home).*(phone|mobile|cellular)|^cell|^tel/],
  ['house_number', /housenumber|civicnumber|streetnumber/],
  ['lat', /latitude/],
  ['lng', /longitude/],
  ['postal', /postal|postcode|zip/],
  ['voter_number', /voterid|voternumber|electorid|electornumber/],
  ['unit', /^(unit|apt|suite)|(house|home|suite|apt)unit$/],
  ['address', /address|street/],
  ['city', /(^|home|mailing|mail|res|residential|billing|primary|registered)city|^town|municipal/],
  ['tags', /^tags?|tags?$|groups?$|labels?$|segments?$/],
  ['rating', /support|rating/],
  ['instagram', /instagram/],
  ['x', /twitter/],
  ['tiktok', /tiktok/],
  ['reddit', /reddit/],
  ['facebook', /facebook/],
  ['linkedin', /linkedin/],
  ['youtube', /youtube/],
  ['bluesky', /bluesky/],
  ['voted', /^voted/],
  ['name', /^(?!.*(user|file|middle|nick)).*name/],
];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// With no column names, a column of "Mira Chen"s is the name (2–4 words, letters only).
const NAME_RE = /^\p{L}[\p{L}'’.-]*(?:\s+\p{L}[\p{L}'’.-]*){1,3}$/u;
const POSTAL_RE = /^[a-z]\d[a-z][ -]?\d[a-z]\d$/i;
const PHONE_RE = /^\+?1?[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(\s*(x|ext\.?)\s*\d+)?$/i;

// The campaign's scale (its codes and words, any case): "4d " → 4D, "4 D" →
// 4D, "1.0" → 1 (spreadsheets love a trailing .0), "Strong yes" → 1,
// "locke" → 4B. A new rating must be on the list (off it: comes in unrated).
// share: a "Support" column may hold the odd typo; a bare "ID" column must be all ratings.
const looksLikeRatings = (scale, values, share = 1) =>
  values.length > 0 && values.filter((v) => matchRating(scale, v)).length / values.length >= share;
const mostly = (values, re, share = 0.8) => values.length > 0 && values.filter((v) => re.test(v)).length / values.length >= share;
// Loose header guesses must also look right ("Email opt-in" holding yes/no is not an email column).
const COORD_RE = /^-?\d{1,3}(\.\d+)?$/;
const VALUE_CHECK = { email: EMAIL_RE, phone: PHONE_RE, postal: POSTAL_RE, lat: COORD_RE, lng: COORD_RE };

const columnValues = (records, i, limit = 200) => {
  const out = [];
  for (const r of records) {
    const v = String(r.cells[i] ?? '').trim();
    if (v) out.push(v);
    if (out.length >= limit) break;
  }
  return out;
};

// custom: the campaign's profile fields ({ key, label }), matched by name.
function guessMapping(scale, headers, records, noHeader = false, custom = []) {
  const out = headers.map(() => SKIP);
  const taken = new Set();
  const values = headers.map((_, i) => columnValues(records, i));
  const claim = (i, key, loose = false) => {
    if (out[i] !== SKIP) return;
    if (!MULTI.has(key) && taken.has(key)) return;
    if (key === 'rating' && !looksLikeRatings(scale, values[i], /^(id|idlevel)$/.test(normHeader(headers[i])) ? 1 : 0.9)) return; // "ID" only if it holds 1/2/3/4/4D…
    if (loose && VALUE_CHECK[key] && values[i].length && !mostly(values[i], VALUE_CHECK[key], 0.6)) return;
    if (key === 'name' && mostly(values[i], EMAIL_RE)) return; // a "Contact" column of emails isn't a name
    // A voter's own number: different on every row, with digits. A "Voter ID
    // verified" column of yes/no (or any number that repeats) is not it —
    // read as one, everyone who shares a value would be made one person.
    if (key === 'voter_number' && values[i].length && (new Set(values[i].map((v) => v.toUpperCase())).size < values[i].length || !mostly(values[i], /\d/))) return;
    out[i] = key;
    taken.add(key);
  };
  const pass = (rules, loose) => headers.forEach((h, i) => {
    if (out[i] !== SKIP) return;
    const n = normHeader(h);
    const hit = rules.find(([, re]) => re.test(n));
    if (hit) claim(i, hit[0], loose);
  });
  pass(EXACT, false);
  headers.forEach((h, i) => {
    const k = fieldKey(h);
    const hit = k ? custom.find((x) => fieldKey(x.label) === k) : null;
    if (hit) claim(i, hit.key);
  });
  pass(CONTAINS, true);
  headers.forEach((_, i) => {
    if (out[i] !== SKIP || !values[i].length) return;
    if (mostly(values[i], EMAIL_RE)) claim(i, 'email');
    else if (mostly(values[i], POSTAL_RE)) claim(i, 'postal');
    else if (mostly(values[i], PHONE_RE)) claim(i, 'phone');
  });
  // No column names at all: guess the name and street from the values too.
  if (noHeader) {
    headers.forEach((_, i) => {
      if (out[i] !== SKIP || !values[i].length) return;
      if (mostly(values[i], HOUSE_RE)) claim(i, 'address');
      else if (!taken.has('first') && !taken.has('last') && mostly(values[i], NAME_RE)) claim(i, 'name');
    });
  }
  return out;
}

// What a value in the rating column means: what the person picked for it
// under "What each rating means" (ratingMap: the value, lower-cased → a
// code, or '' for unrated), else the scale's own reading, else nothing.
// A list's 5 can be this campaign's 1 — the scale has no way to know.
const resolveRating = (scale, ratingMap, v) => {
  const k = v.toLowerCase();
  if (ratingMap && Object.hasOwn(ratingMap, k)) return ratingMap[k] || null;
  const m = matchRating(scale, v);
  return m && !m.off ? m.code : null;
};
// The rating column's distinct values, most common first (capped: a column
// that is really free text would list thousands).
const RATING_VALUES_MAX = 40;
const ratingValuesOf = (records, col) => {
  const counts = new Map();
  if (col === -1) return { values: [], more: 0 };
  for (const r of records) {
    const v = String(r.cells[col] ?? '').trim();
    if (!v) continue;
    const k = v.toLowerCase();
    const cur = counts.get(k);
    if (cur) cur.n += 1; else counts.set(k, { value: v, n: 1 });
  }
  const all = [...counts.values()].sort((a, b) => b.n - a.n || a.value.localeCompare(b.value));
  return { values: all.slice(0, RATING_VALUES_MAX), more: Math.max(0, all.length - RATING_VALUES_MAX) };
};

// One CSV record → the server's row shape (only filled fields are sent).
// A rating that isn't on the scale is left off: the server rejects the whole
// row for it, and losing the person is worse than losing a bad rating.
// A phone number Excel turned into "1.6047E+10": its last digits are gone,
// so it is never imported as a number (the check step says which column).
export const SCI_RE = /^\d(\.\d+)?e\+?\d+$/i;
// Volunteer roles carried as tags: "Vol: Door Knocker", "Volunteer - GOTV",
// or any value of a Tags column whose heading says volunteer ("Volunteer
// Lists"). Each one found is offered under "Volunteer roles", where the
// person importing says which role it is (or keeps it a tag only); the
// tags themselves come in as they are.
const ROLE_TAG_RE = /^\s*vol(?:unteer)?\s*[:\-–]\s*(.+)$/i;
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
// A first reading of the words: "Door Knocker" → Doorknocking; nothing
// sure → a tag only.
const ROLE_WORDS = [
  [/door|knock|canvass/, 'doorknocking'], [/phon|call/, 'phoning'], [/driv|ride/, 'driver'],
  [/scrut/, 'scrutineer'], [/runner/, 'runner'], [/greet/, 'poll_greeter'], [/dataentry|data/, 'data_entry'],
  [/event|host/, 'event_hosting'], [/zone|housecaptain/, 'zone_house_captain'], [/hirise|highrise|building/, 'highrise_captain'],
  [/food|cook/, 'food'], [/transl|interpret/, 'translation'], [/burma/, 'burmashave'], [/committee/, 'community_committee'],
  [/aide|candidate/, 'candidate_aide'], [/social|instagram|tiktok/, 'social_media'], [/photo|video|camera/, 'photo_video'],
  [/policy/, 'policy'], [/admin|office/, 'administration'], [/mainstreet|street/, 'mainstreeting'],
];
export const guessRole = (word) => {
  const w = squash(word);
  if (!w) return '';
  const exact = VOLUNTEER_ROLES.find((r) => squash(r.label) === w || squash(r.code) === w);
  if (exact) return exact.code;
  return ROLE_WORDS.find(([re]) => re.test(w))?.[1] || '';
};
// The role words a tag carries, or null: from a "Vol:" tag, or any tag in a
// volunteer column (volCol).
const roleWord = (tag, volCol) => { const m = ROLE_TAG_RE.exec(tag); return m ? m[1].trim() : (volCol ? tag : null); };
const resolveRole = (roleMap, word) => (Object.hasOwn(roleMap || {}, word.toLowerCase()) ? roleMap[word.toLowerCase()] : guessRole(word));

// A list's own record of each person's last interaction (Interaction Status
// + Interaction Date) and its Sign column. Under "Past conversations" each
// status is read as a knock or a call ("Not Home" → at the door, not home)
// or left a profile field only; under "Signs" each Sign value as a lawn sign
// to put up, one that's up, or the field only. Read, they come in as that
// day's knock (or call) and a sign on the sign list (ext/importhistory).
const STATUS_HEADS = ['interactionstatus', 'contactstatus', 'canvassstatus', 'doorstatus', 'laststatus'];
const DATE_HEADS = ['interactiondate', 'contactdate', 'canvassdate', 'lastcontact', 'lastcontacted', 'lastinteraction'];
const SIGN_HEADS = ['sign', 'signs', 'lawnsign', 'signrequest', 'wantssign'];
export const HISTORY_CHOICES = [
  ['door', [['door:contacted', 'imports.history.talked'], ['door:no_answer', 'imports.history.notHome'], ['door:refused', 'imports.history.refused'], ['door:moved', 'imports.history.moved'], ['door:inaccessible', 'imports.history.noAccess'], ['door:left_lit', 'imports.history.leftLit']]],
  ['phone', [['phone:contacted', 'imports.history.talked'], ['phone:no_answer', 'imports.history.noAnswer'], ['phone:refused', 'imports.history.refused'], ['phone:left_message', 'imports.history.leftMessage'], ['phone:moved', 'imports.history.wrongNumber']]],
];
export const guessHistory = (value) => {
  const w = squash(value);
  if (!w) return '';
  if (/nothome|notin|noanswer|^nh$|^na$|away/.test(w)) return 'door:no_answer';
  if (/refus|hostile|declin|slam|donotcall|dnc/.test(w)) return 'door:refused';
  if (/moved|deceased|wrongaddress|vacant/.test(w)) return 'door:moved';
  if (/inaccess|noaccess|locked|gated|nosolicit/.test(w)) return 'door:inaccessible';
  if (/lit|flyer|leaflet|literature|dropped/.test(w)) return 'door:left_lit';
  if (/voicemail|message|^vm$/.test(w)) return 'phone:left_message';
  if (/wrongnumber|badnumber/.test(w)) return 'phone:moved';
  if (/talk|spoke|contacted|reached|conversation|answered|home/.test(w)) return 'door:contacted';
  return '';
};
const NO_RE = /^(no|n|false|f|0|none|-)$/i;
export const guessSign = (value) => {
  const w = squash(value);
  if (/up|installed|placed|planted|has/.test(w)) return 'installed';
  if (/request|wants|deliver|pending|toputup/.test(w)) return 'requested';
  return '';
};
const resolveIn = (map, value, guess) => (Object.hasOwn(map || {}, value.toLowerCase()) ? map[value.toLowerCase()] : guess(value));
const headCol = (headers, names) => (headers ? headers.findIndex((h) => names.includes(normHeader(h))) : -1);

// homeCol: a Home Phone column — the number to call when the row has no
// other (it still fills the Home phone profile field too); not when the
// column is set to Don't import.
// A list's word in the mapping step: kept as written, or left blank.
const LIST_KEEP = '\u0001keep';
const LIST_BLANK = '\u0001blank';
const AS_WRITTEN = 'as_written:'; // server/routes/data.js AS_WRITTEN_KEY
const LIST_ROWS = 40;
const FIELDS_MAX = 40;

function toRow(scale, cells, mapping, ratingMap, homeCol = -1, roleMap = null, volCols = null, more = {}) {
  const row = {};
  const roles = new Set();
  mapping.forEach((key, i) => {
    if (!key) return;
    const v = String(cells[i] ?? '').trim();
    if (!v) return;
    if (key === 'tags') {
      for (const t of splitTags(v)) {
        const word = roleWord(t, volCols?.has(i));
        const code = word ? resolveRole(roleMap, word) : '';
        if (code) roles.add(code);
      }
    }
    if (key.startsWith(FIELD_KEY)) {
      // A Pick one list's words, as the mapping step says: a choice, blank,
      // or kept as written ("<name> as written", made by the import).
      const id = key.slice(FIELD_KEY.length);
      const to = more.lists?.get(id)?.(v);
      if (to === LIST_KEEP) { fieldCell(row, key, ''); row.fields[`${AS_WRITTEN}${id}`] = v; return; }
      if (to !== undefined) { fieldCell(row, key, to === LIST_BLANK ? '' : to); return; }
      fieldCell(row, key, SCI_RE.test(v) && i === homeCol ? '' : v);
      return;
    }
    if (key === 'tags') row.tags = row.tags ? `${row.tags};${v}` : v;
    else if (key === 'rating') { const code = resolveRating(scale, ratingMap, v); if (code) row.rating = code; }
    else if ((key === 'phone' || key === 'voter_number') && SCI_RE.test(v)) { /* digits lost in Excel */ }
    else row[key] = v;
  });
  if (!row.phone && homeCol >= 0 && mapping[homeCol]) {
    const h = String(cells[homeCol] ?? '').trim();
    if (h && !SCI_RE.test(h)) row.phone = h;
  }
  if (roles.size) row.roles = [...roles];
  const { statusCol = -1, dateCol = -1, signCol = -1, historyMap, signMap, splitFirsts = false } = more;
  // "Mary Anne" in First name, nothing in Middle: Mary · Anne (shared/names.js).
  const cut = splitFirsts && !row.middle ? splitFirst(row.first) : null;
  if (cut) { row.first = cut.first; row.middle = cut.middle; }
  // Only columns that are coming in (not set to Don't import).
  const st = statusCol >= 0 && mapping[statusCol] ? String(cells[statusCol] ?? '').trim() : '';
  const day = dateCol >= 0 && mapping[dateCol] ? String(cells[dateCol] ?? '').trim() : '';
  const how = st ? resolveIn(historyMap, st, guessHistory) : '';
  if (how && day) { const [channel, outcome] = how.split(':'); row.history = { channel, outcome, date: day }; }
  const sg = signCol >= 0 && mapping[signCol] ? String(cells[signCol] ?? '').trim() : '';
  const sign = sg && !NO_RE.test(sg) ? resolveIn(signMap, sg, guessSign) : '';
  if (sign) row.sign = sign;
  return row;
}

// fetch/ApiError → one plain sentence that says what to do.
function errText(e) {
  if (!e?.status) return wt('imports.err.offline');
  if (e.status === 401) return wt('imports.err.signedOut');
  if (e.status === 403) return wt('imports.err.staffOnly');
  const m = String(e.message || '').trim();
  return m ? wt('imports.err.said', { message: m }) : wt('imports.err.other', { status: e.status });
}

const displayName = (r) => r.name || [r.first, r.middle, r.last].filter(Boolean).join(' ');
const displayAddress = (r) =>
  [r.address ? doorLine(r, 'door') : r.unit, r.city, r.postal].filter(Boolean).join(', ');
// How many rows to read for "rows have a suite or unit written in the address".
const SUITE_SAMPLE = 20000;
const splitTags = (s) => String(s || '').split(/[;,|]/).map((t) => t.trim()).filter(Boolean);

// Tag suggestion from the file name: "Voters List 2026.csv" → "voters-list-2026".
const slugTag = (fileName) => {
  const base = String(fileName || '').replace(/\.[a-z0-9]+$/i, '');
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug && slug.length <= TAG_MAX ? slug : '';
};

// ─────────────────────────────────────────────────────────────────────────────
// Server messages → spreadsheet row numbers and plain words
// ─────────────────────────────────────────────────────────────────────────────

// "1, 2, 3, 4, 4D, 4B, 4F, 4N, 4C" — what a rating column may hold (or the words).
const scaleCodes = (scale) => offeredCodes(scale).join(', ');

function friendly(text, scale) {
  const SCALE = scaleCodes(scale);
  const said = String(text || '').trim();
  if (said === 'no name') return wt('imports.row.noName');
  let m = /^invalid email “(.*)”$/.exec(said);
  if (m) return wt('imports.row.badEmail', { value: m[1] });
  m = /^rating “(.*)” is not on the scale$/.exec(said);
  if (m) return wt('imports.row.ratingOffScale', { value: m[1], codes: SCALE });
  m = /^rating “(.*)” is off the list$/.exec(said);
  if (m) return wt('imports.row.ratingOffList', { value: m[1] });
  m = /^([a-z]+)(?:\.\d+)?\s+(.*)$/.exec(said);
  if (m && FIELDS.some((f) => f.key === m[1])) {
    if (m[1] === 'rating') return wt('imports.row.ratingBad', { codes: SCALE });
    const big = /Too big:.*?(\d+)\s*(characters|items)/i.exec(m[2]);
    if (big) return wt(big[2].toLowerCase() === 'items' ? 'imports.row.tooLongItems' : 'imports.row.tooLongChars', { field: fieldLabel(m[1]), max: big[1] });
    return `${fieldLabel(m[1])}: ${m[2]}`;
  }
  return said ? said[0].toUpperCase() + said.slice(1) : wt('imports.row.unreadable');
}

// "row 3: no name" (3 = position in the chunk sent) → { row: 1042, text }.
function remapInvalid(msg, part, scale) {
  const m = /^row (\d+):\s*(.*)$/s.exec(String(msg));
  if (!m) return { row: null, text: friendly(msg, scale) };
  return { row: part[Number(m[1]) - 1]?.row ?? null, text: friendly(m[2], scale) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Small pieces
// ─────────────────────────────────────────────────────────────────────────────

function Step({ n, title, line, state, children }) {
  // state: 'todo' | 'now' | 'done'. A step that isn't reached yet is just its title.
  return (
    <section className={`imp-step is-${state}`} aria-labelledby={`imp-step-${n}`}>
      <div className="imp-step__num" aria-hidden="true">{state === 'done' ? '✓' : n}</div>
      <div className="imp-step__body">
        <h2 id={`imp-step-${n}`}><span className="imp-sr">{wt('imports.step.sr', { n })} </span>{title}</h2>
        {state === 'now' && line && <p className="imp-line">{line}</p>}
        {state !== 'todo' && children}
      </div>
    </section>
  );
}

function Bar({ value, max, label }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="imp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label}>
      <div className="imp-bar__fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

function Counts({ items }) {
  return (
    <dl className="imp-counts">
      {items.map(([label, value, tone]) => (
        <div key={label} className={`imp-count${tone ? ` is-${tone}` : ''}`}>
          <dt className="eyebrow">{label}</dt>
          <dd><span className="imp-count__n mono">{fmtN(value)}</span></dd>
        </div>
      ))}
    </dl>
  );
}

// A quiet "Label +" toggle (the shared .disclose look); the body is only rendered when open.
function Reveal({ label, children, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="imp-reveal">
      <button type="button" className="imp-reveal__btn disclose disclose--inline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {label}
      </button>
      {open && <div className="imp-reveal__body">{children}</div>}
    </div>
  );
}

function InvalidList({ invalid, intro }) {
  const [all, setAll] = useState(false);
  if (!invalid.length) return null;
  const shown = all ? invalid : invalid.slice(0, 12);
  return (
    <div className="imp-invalid">
      <p className="imp-invalid__intro">{intro}</p>
      <ul className="imp-invalid__list">
        {shown.map((x, i) => (
          <li key={i}>
            {x.row != null && <span className="imp-invalid__row mono">{wt('imports.rowN', { n: fmtN(x.row) })}</span>}
            <span>{x.text}</span>
          </li>
        ))}
      </ul>
      {invalid.length > shown.length && (
        <button type="button" className="btn btn-quiet imp-tap" onClick={() => setAll(true)}>
          {wt('imports.showAll', { count: fmtN(invalid.length) })}
        </button>
      )}
    </div>
  );
}

// Rows the check found (by email, or by name with phone or street) on someone
// with another voter number: a list numbered afresh, or a number typed wrong.
// The person says what they are; a new answer checks again — with the
// question left where it is, so an answer picked by keyboard keeps its place
// and the next arrow key goes on from it. A row with the same email is that
// person whatever the answer (routes/data.js).
const OTHER_ANSWERS = [
  ['keep', 'imports.other.keep'],
  ['take', 'imports.other.take'],
  ['new', 'imports.other.new'],
];
function OtherNumbers({ count, rows, answer, onAnswer }) {
  return (
    <fieldset className="vn-other">
      <legend className="vn-other__head">
        {wt('imports.other.head', { n: count, count: fmtN(count) })}
      </legend>
      {OTHER_ANSWERS.map(([v, words]) => (
        <label key={v} className={`vn-other__pick${answer === v ? ' is-on' : ''}`}>
          <input type="radio" name="vn-other" value={v} checked={answer === v} onChange={() => onAnswer(v)} />
          <span>{wt(words)}</span>
        </label>
      ))}
      {answer === 'new' && <p className="imp-hint imp-hint--sm">{wt('imports.other.sameEmail')}</p>}
      <Reveal label={wt('imports.seeThem')}>
        <ul className="imp-matches__list">
          {rows.map((x) => (
            <li key={x.row}>
              <span className="mono muted">{wt('imports.rowN', { n: fmtN(x.row) })}</span> {x.name}
              {x.person && x.person !== x.name ? <span className="muted"> · {wt('imports.other.onFileAs', { name: x.person })}</span> : null}
              <span className="muted"> — {wt('imports.other.numbers', { kept: <span key="on" className="mono vn-num">{x.on_file}</span>, here: <span key="here" className="mono vn-num">{x.in_file}</span> })}</span>
            </li>
          ))}
        </ul>
        {count > rows.length && <p className="imp-hint imp-hint--sm">{wt('imports.firstOf', { shown: fmtN(rows.length), count: fmtN(count) })}</p>}
      </Reveal>
    </fieldset>
  );
}

// People your team marked moved (ext/moves) whose row still has the old
// address: the import keeps what the team found, and says so.
function MovedKept({ count, rows }) {
  return (
    <div className="vn-other">
      <p className="vn-other__head">
        {wt('imports.moved.head', { n: count, count: fmtN(count) })}
      </p>
      <Reveal label={wt('imports.show')}>
        <ul className="imp-matches__list">
          {rows.map((x) => (
            <li key={`${x.row}-${x.id}`}>
              <Link to={`/people/${x.id}`}>{x.name}</Link>
              <span className="muted"> · {wt('imports.moved.line', { list: x.in_file, kept: x.on_file || wt('imports.moved.unknown') })}</span>
            </li>
          ))}
        </ul>
        {count > rows.length && <p className="imp-hint imp-hint--sm">{wt('imports.firstOf', { shown: fmtN(rows.length), count: fmtN(count) })}</p>}
      </Reveal>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// The screen: 1 Choose a file · 2 Match columns (then check) · 3 Import
// ─────────────────────────────────────────────────────────────────────────────

export default function ImportPeople() {
  const { me } = useOutletContext() ?? {};
  if (!DESK.includes(me?.role)) return <Navigate to="/people" replace />;
  return <ImportFlow />;
}

const ZERO = { created: 0, merged: 0, unchanged: 0, handles: 0 };
// The cells under the social columns that weren't a handle or a profile link
// (shared/socials.js): left out of the person, said with the first few.
function HandlesLeftOut({ count, rows = [] }) {
  if (!count) return null;
  return (
    <div className="imp-invalid">
      <p className="imp-invalid__intro">
        {wt('imports.handles.leftOut', { n: count, count: fmtN(count) })}
      </p>
      {rows.length > 0 && (
        <ul className="imp-invalid__list">
          {rows.map((x, i) => (
            <li key={i}><span className="imp-invalid__row mono">{wt('imports.rowN', { n: fmtN(x.row) })}</span> {fieldWord(x.column)}: “{x.value}”</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ImportFlow() {
  const queryClient = useQueryClient();
  const scale = useScale();
  const custom = useImportFields(); // the campaign's profile fields, as columns
  const allFields = [...FIELDS, ...custom];

  // Step 1 — the source
  const [source, setSource] = useState(null); // { name, headers, records, delimiter }
  const [loadError, setLoadError] = useState(null);
  const [reading, setReading] = useState(null); // what it's doing, e.g. Reading 182 MB… 40%
  const [dragOver, setDragOver] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');

  // Step 2 — mapping, then the check (a dry run). Any mapping/tag change throws the check away.
  const [mapping, setMapping] = useState([]);
  // GOTV's hold on a voting day (GET /gotv/setup): a Voted column waits for polls to close.
  const votedSetup = useQuery({ queryKey: ['gotv', 'setup'], queryFn: () => apiGet('/gotv/setup'), staleTime: 30_000, retry: false });
  const votedHeld = Boolean(votedSetup.data?.voting_day && votedSetup.data?.held_today && votedSetup.data?.send === 'after_close');
  const [ratingMap, setRatingMap] = useState({}); // the rating column's values → codes ('' unrated), by choice
  const [roleMap, setRoleMap] = useState({}); // volunteer-role tags (lower-cased words) → role codes ('' a tag only), by choice
  const [historyMap, setHistoryMap] = useState({}); // Interaction Status values → 'door:no_answer'… ('' a field only), by choice
  const [signMap, setSignMap] = useState({}); // Sign values → 'requested' | 'installed' ('' a field only), by choice
  const [listMap, setListMap] = useState({}); // Pick one field id → { choiceKey(word): choice | LIST_KEEP | LIST_BLANK }, by choice
  const [splitFirsts, setSplitFirsts] = useState(true); // a first name's second word or initial → Middle name
  // A list from a past election: its support, signs, voting and volunteering
  // come in as tags with the year ("Strong support 2022"), not as today's.
  const [past, setPast] = useState(false);
  const [pastYear, setPastYear] = useState(String(new Date().getFullYear()));
  const pastY = Number(pastYear);
  const pastOk = !past || (/^\d{4}$/.test(pastYear) && pastY >= 1950 && pastY <= 2100);
  // Profile fields from that election: each a year tag ("Support 5 2022",
  // "Sign 2022") or the field as it is. Yes/No, Number and Pick-one are tags
  // unless you say; text and dates (notes, a province) stay fields.
  const [fieldTagPick, setFieldTagPick] = useState({}); // field id → true | false, by choice
  const tagByDefault = (kind) => kind === 'yesno' || kind === 'number' || kind === 'choice' || kind === 'choices';
  const pastFieldCols = useMemo(() => (source ? mapping.map((k, i) => {
    if (!k || !k.startsWith(FIELD_KEY)) return null;
    const f = custom.find((c) => c.key === k);
    return { id: k.slice(FIELD_KEY.length), head: source.headers[i], name: f?.label || source.headers[i], kind: f?.kind, sensitive: Boolean(f?.f?.sensitive) };
  }).filter(Boolean) : []), [source, mapping, custom]);
  // A Private field (Faith) is never a tag: volunteers see tags.
  const tagsField = (c) => !c.sensitive && (Object.hasOwn(fieldTagPick, c.id) ? fieldTagPick[c.id] : tagByDefault(c.kind));
  // The limits the list came with (components/UseLimits.jsx, ext/uselimits).
  const [use, setUse] = useState(NO_USE);
  const pastBody = past && pastOk ? { past: { year: pastY, field_tags: pastFieldCols.filter(tagsField).map((c) => c.id) } } : {};
  const [bumped, setBumped] = useState(null); // { col, key } — a column switched off by a pick
  const [tag, setTag] = useState('');
  const [check, setCheck] = useState(null); // { phase, done, total, created, merged, unchanged, invalid, matches, otherNumbers, others, parts, error, again }
  const checkRun = useRef(0); // the check under way: an older one, overtaken by a new answer, says nothing more
  // Rows found on someone with another voter number: 'keep' theirs, 'take'
  // the file's, or 'new' people (found by name only). Asked after the check.
  const [otherNumber, setOtherNumber] = useState('keep');
  // Step 3 — import (then place on the map)
  const [imp, setImp] = useState(null); // { phase, sent, total, created, merged, unchanged, invalid, error, resumeAt }

  const busy = Boolean(reading) || check?.phase === 'running' || Boolean(check?.again) || imp?.phase === 'running';
  const locked = busy || imp?.phase === 'done' || imp?.phase === 'error';

  // Don't lose a half-sent import to a stray tab close.
  useEffect(() => {
    if (imp?.phase !== 'running') return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [imp?.phase]);

  const resetAfterSource = () => { setCheck(null); setImp(null); setBumped(null); setOtherNumber('keep'); };

  const loadText = async (text, name, size = text.length) => {
    const what = `Reading ${fmtMB(size)}…`;
    let shown = -1;
    const t = await readTable(text, (share) => {
      const pct = Math.floor(share * 100);
      if (pct !== shown) { shown = pct; setReading(`${what} ${pct}%`); }
    });
    if (t.error) { setLoadError(t.error); return; }
    const shaped = shapeTable(t.all, t.header);
    if (shaped.error) { setLoadError(shaped.error); return; }
    setLoadError(null);
    setSource({ name, ...t, ...shaped });
    setMapping(guessMapping(scale, shaped.headers, shaped.records, !t.header, custom));
    setRatingMap({});
    setRoleMap({});
    setHistoryMap({});
    setSignMap({});
    setTag('');
    resetAfterSource();
  };
  // "First row is column names": on or off, then guess the columns again.
  const setHeader = (on) => {
    if (!source) return;
    const shaped = shapeTable(source.all, on);
    if (shaped.error) return;
    setSource({ ...source, header: on, ...shaped });
    setMapping(guessMapping(scale, shaped.headers, shaped.records, !on, custom));
    resetAfterSource();
  };

  const loadFile = async (file) => {
    if (!file) return;
    setLoadError(null);
    if (file.size > MAX_FILE_BYTES) {
      setLoadError(wt('imports.file.tooBig', { size: fmtMB(MAX_FILE_BYTES) }));
      return;
    }
    // A big file takes a few seconds to read: say so before the work starts.
    setReading(wt('imports.file.reading', { size: fmtMB(file.size) }));
    await breathe();
    try {
      let buf = await file.arrayBuffer();
      if (isSpreadsheetBinary(buf, file.name)) {
        // An Excel workbook (.xlsx): its first sheet, read here. An old .xls,
        // Numbers or OpenDocument file still needs saving as CSV.
        if (!/\.(xlsx|xlsm)$/i.test(file.name) && new Uint8Array(buf.slice(0, 2))[0] !== 0x50) {
          setLoadError(wt('imports.file.oldSheet'));
          return;
        }
        let book;
        try {
          book = await readXlsx(buf);
        } catch (err) {
          setLoadError(err.message || wt('imports.file.badWorkbook'));
          return;
        }
        buf = null;
        await loadText(toCsv(book.rows), `${file.name} · ${book.sheet}`, file.size);
        return;
      }
      const text = decodeBytes(buf);
      buf = null; // the bytes can go once they're text
      await loadText(text, file.name, file.size);
    } catch {
      setLoadError(wt('imports.file.unreadable'));
    } finally {
      setReading(null);
    }
  };

  const onPick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // choosing the same file again still fires
    loadFile(file);
  };
  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    if (locked) return;
    loadFile(e.dataTransfer?.files?.[0]);
  };
  const usePaste = async () => {
    if (!pasteText.trim()) { setLoadError(wt('imports.file.pasteFirst')); return; }
    setReading(wt('imports.file.readingPlain'));
    try {
      await loadText(pasteText, PASTED);
    } finally {
      setReading(null);
    }
    setPasteOpen(false);
  };
  const startOver = () => {
    setSource(null);
    setMapping([]);
    setRatingMap({});
    setRoleMap({});
    setHistoryMap({});
    setSignMap({});
    setTag('');
    setLoadError(null);
    setPasteText('');
    resetAfterSource();
  };

  const setField = (col, key) => {
    let bump = null;
    const next = mapping.map((k, j) => {
      if (j === col) return key;
      if (key && !MULTI.has(key) && k === key) { bump = { col: j, key }; return SKIP; }
      return k;
    });
    setMapping(next);
    setBumped(bump);
    setCheck(null);
  };
  const onTag = (v) => { setTag(v.slice(0, TAG_MAX)); setCheck(null); };

  // ── Derived ──
  // Rows take the server's shape a chunk at a time, as they're sent: a voter
  // file is never held twice. The preview shapes only its first few.
  const records = source?.records || [];
  const total = records.length;
  // A Home Phone column (by its name): the number to call when there's no other.
  const homeCol = source ? source.headers.findIndex((h) => normHeader(h) === 'homephone') : -1;
  // Columns whose heading says volunteer ("Volunteer Lists"): mapped to
  // Tags, every value in them is a role to place.
  const statusCol = headCol(source?.headers, STATUS_HEADS);
  const dateCol = headCol(source?.headers, DATE_HEADS);
  const signCol = headCol(source?.headers, SIGN_HEADS);
  // The campaign's fields as GET /fields has them, read again every 2 s
  // while one is being turned into a list (its import waits for that).
  const fieldsQ = useQuery({
    ...FIELDS_QUERY,
    refetchInterval: (q) => ((q.state.data?.fields || []).some((f) => f.converting) ? 2000 : false),
  });
  const allLive = (fieldsQ.data?.fields || []).filter((f) => !f.retired);
  // Columns matched to a Pick one field (not one coming in as a past
  // election's tag): what each of their words means.
  const listCols = useMemo(() => (source ? mapping.map((k, i) => {
    if (!k || !k.startsWith(FIELD_KEY)) return null;
    const f = allLive.find((x) => x.id === k.slice(FIELD_KEY.length));
    if (!f || f.kind !== 'choice') return null;
    if (past && tagsField({ id: f.id, kind: f.kind, sensitive: f.sensitive })) return null;
    const seen = new Map();
    for (const r of source.records) {
      const v = String(r.cells[i] ?? '').trim();
      if (!v) continue;
      const key = choiceKey(v);
      const cur = seen.get(key) || { value: v, key, n: 0 };
      cur.n += 1;
      seen.set(key, cur);
    }
    const words = [...seen.values()].sort((a, b) => b.n - a.n || a.value.localeCompare(b.value));
    return { i, f, head: source.headers[i], words };
  }).filter(Boolean) : []), [source, mapping, fieldsQ.data, past, fieldTagPick]); // eslint-disable-line react-hooks/exhaustive-deps
  // A word → its choice, LIST_BLANK or LIST_KEEP: what a person picked, else
  // the choice itself in any spelling, else a guess, else kept as written.
  // Beyond the 40 shown, never a guess: the choice itself, or kept.
  const listTo = (f, word, shown = true) => {
    const k = choiceKey(word);
    const own = listMap[f.id]?.[k];
    if (own !== undefined && shown) return own;
    const exact = f.choices.find((c) => choiceKey(c) === k);
    if (exact) return exact;
    return (shown && guessChoice(f.name, word, f.choices, fieldsQ.data?.guesses)) || LIST_KEEP;
  };
  const lists = useMemo(() => new Map(listCols.map(({ f, words }) => {
    const shown = new Set(words.slice(0, LIST_ROWS).map((w) => w.key));
    return [f.id, (v) => listTo(f, v, shown.has(choiceKey(v)))];
  })), [listCols, listMap]); // eslint-disable-line react-hooks/exhaustive-deps
  // The lists with words kept as written, and whether each has room for its field.
  const keeps = listCols.filter(({ f, words }) => words.some((w, n) => listTo(f, w.value, n < LIST_ROWS) === LIST_KEEP));
  const hasWritten = (f) => allLive.some((x) => x.as_written_of === f.id && x.kind === 'text');
  const noRoom = keeps.filter(({ f }) => !hasWritten(f) && allLive.length >= FIELDS_MAX);
  const asWrittenBody = keeps.length ? { as_written: keeps.map(({ f }) => f.id) } : {};
  // A matched field being turned into a list: import when it's done.
  const convertingCol = source ? allLive.find((f) => f.converting && mapping.includes(`${FIELD_KEY}${f.id}`)) : null;
  const listsBlocked = noRoom.length > 0 || Boolean(convertingCol);
  const setListMeaning = (fid, word, to) => { setListMap((m) => ({ ...m, [fid]: { ...(m[fid] || {}), [choiceKey(word)]: to } })); setCheck(null); };
  const more = useMemo(() => ({ statusCol, dateCol, signCol, historyMap, signMap, splitFirsts, lists }), [statusCol, dateCol, signCol, historyMap, signMap, splitFirsts, lists]);
  const volCols = useMemo(
    () => new Set(source ? source.headers.map((h, i) => (/volunteer/i.test(h) ? i : -1)).filter((i) => i >= 0) : []),
    [source],
  );
  const partAt = (start, size) => records.slice(start, start + size)
    .map((r) => ({ data: toRow(scale, r.cells, mapping, ratingMap, homeCol, roleMap, volCols, more), row: r.row }));
  const preview = useMemo(
    () => (source ? source.records.slice(0, 5).map((r) => ({ data: toRow(scale, r.cells, mapping, ratingMap, homeCol, roleMap, volCols, more), row: r.row, cells: r.cells })) : []),
    [source, mapping, scale, ratingMap, homeCol, roleMap, volCols, more],
  );
  // Rows with a suite or a unit written inside the address ("Bsmt 10388
  // 134 St", "1203-13450 104 Ave"): each is its own door. Only a message;
  // what the list says stays as typed.
  const suitesInAddress = useMemo(() => {
    const col = mapping.indexOf('address');
    if (!source || col < 0) return null;
    let n = 0;
    let example = null;
    const rows = source.records.slice(0, SUITE_SAMPLE);
    for (const r of rows) {
      const a = String(r.cells[col] ?? '').trim();
      if (!a || !splitUnit(a)) continue;
      n += 1;
      if (!example) example = doorLine({ address: a }, 'door');
    }
    return n ? { n, example, of: source.records.length > SUITE_SAMPLE ? rows.length : null } : null;
  }, [source, mapping]);
  // Phone columns Excel cut short ("1.6047E+10"), by column: how many.
  const sciByCol = useMemo(() => {
    const out = {};
    if (!source) return out;
    source.headers.forEach((_, i) => {
      if (mapping[i] !== 'phone' && mapping[i] !== 'voter_number' && i !== homeCol) return;
      const n = source.records.reduce((m, r) => m + (SCI_RE.test(String(r.cells[i] ?? '').trim()) ? 1 : 0), 0);
      if (n) out[i] = n;
    });
    return out;
  }, [source, mapping, homeCol]);
  // Rows whose voter number another row of the file has: the same number
  // is the same person, so a column that isn't each voter's own would fold
  // people together — said under the column before anything is checked.
  const voterCol = mapping.indexOf('voter_number');
  const sharedVoters = useMemo(() => {
    if (!source || voterCol < 0) return 0;
    const seen = new Set();
    let n = 0;
    for (const r of source.records) {
      const v = String(r.cells[voterCol] ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
      if (v.length < 3 || !/\d/.test(v)) continue;
      if (seen.has(v)) n += 1; else seen.add(v);
    }
    return n;
  }, [source, voterCol]);
  const ratingCol = mapping.indexOf('rating');
  const hasName = mapping.some((k) => k === 'name' || k === 'first' || k === 'middle' || k === 'last');
  const usedCount = mapping.filter(Boolean).length;
  const usedFields = allFields.filter((f) => mapping.includes(f.key)).map((f) => f.label);
  const tagClean = tag.trim();
  // The file's own name (a paste has none): the tag suggested from it, and
  // what the import keeps on record with the fields the columns went to.
  const fileName = source && source.name !== PASTED ? source.name : '';
  const fileTag = fileName ? slugTag(fileName) : '';

  const examples = useMemo(
    () => (source ? source.headers.map((_, i) => columnValues(source.records, i, 3)) : []),
    [source],
  );
  // A column mapped to Rating whose values aren't on the scale (or are off
  // the list): those people come in unrated. Which values, said once each.
  const ratingValues = useMemo(() => ratingValuesOf(source?.records || [], ratingCol), [source, ratingCol]);
  const { badRatings, badValues } = useMemo(() => {
    const col = ratingCol;
    const seen = new Map();
    let n = 0;
    if (source && col !== -1) {
      for (const r of source.records) {
        const v = String(r.cells[col] ?? '').trim();
        if (!v || resolveRating(scale, ratingMap, v)) continue;
        n += 1;
        if (!seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), `“${v}”${matchRating(scale, v)?.off ? ` (${wt('imports.offList')})` : ''}`);
      }
    }
    const vals = [...seen.values()];
    return { badRatings: n, badValues: vals.length > 3 ? `${vals.slice(0, 3).join(', ')}…` : vals.join(', ') };
  }, [source, ratingCol, scale, ratingMap]);
  // Volunteer-role tags in the Tags columns, most common first.
  const roleWords = useMemo(() => {
    const seen = new Map();
    if (source) {
      mapping.forEach((key, i) => {
        if (key !== 'tags') return;
        for (const r of source.records) {
          for (const t of splitTags(r.cells[i])) {
            const word = roleWord(t, volCols.has(i));
            if (!word) continue;
            const k = word.toLowerCase();
            const cur = seen.get(k) || { word, tag: t, n: 0 };
            cur.n += 1;
            seen.set(k, cur);
          }
        }
      });
    }
    return [...seen.values()].sort((a, b) => b.n - a.n || a.word.localeCompare(b.word)).slice(0, 40);
  }, [source, mapping, volCols]);
  // A column's values, most common first: [{ value, n }] (and how many
  // rows have no day, for the statuses).
  const valuesIn = (col, keep = () => true) => {
    const seen = new Map();
    if (source && col >= 0 && mapping[col]) {
      for (const r of source.records) {
        const v = String(r.cells[col] ?? '').trim();
        if (!v || !keep(v)) continue;
        const k = v.toLowerCase();
        const cur = seen.get(k) || { value: v, n: 0 };
        cur.n += 1;
        seen.set(k, cur);
      }
    }
    return [...seen.values()].sort((a, b) => b.n - a.n || a.value.localeCompare(b.value)).slice(0, 40);
  };
  const statusValues = useMemo(() => valuesIn(statusCol), [source, mapping, statusCol]); // eslint-disable-line react-hooks/exhaustive-deps
  const signValues = useMemo(() => valuesIn(signCol, (v) => !NO_RE.test(v)), [source, mapping, signCol]); // eslint-disable-line react-hooks/exhaustive-deps
  const undated = useMemo(() => {
    if (!source || statusCol < 0 || !mapping[statusCol]) return 0;
    return source.records.filter((r) => String(r.cells[statusCol] ?? '').trim()
      && !(dateCol >= 0 && mapping[dateCol] && String(r.cells[dateCol] ?? '').trim())).length;
  }, [source, mapping, statusCol, dateCol]);
  // First names with a second word or an initial (no Middle name column
  // value beside them): how many, and one for the example.
  const firstSplits = useMemo(() => {
    const fc = mapping.indexOf('first');
    const mc = mapping.indexOf('middle');
    if (!source || fc < 0) return { n: 0, example: null };
    let n = 0; let example = null;
    for (const r of source.records) {
      if (mc >= 0 && String(r.cells[mc] ?? '').trim()) continue;
      const c = splitFirst(r.cells[fc]);
      if (c) { n += 1; if (!example) example = { from: String(r.cells[fc]).trim(), ...c }; }
    }
    return { n, example };
  }, [source, mapping]);
  const setHistoryMeaning = (value, code) => { setHistoryMap((m) => ({ ...m, [value.toLowerCase()]: code })); setCheck(null); };
  const setSignMeaning = (value, code) => { setSignMap((m) => ({ ...m, [value.toLowerCase()]: code })); setCheck(null); };
  const setRoleMeaning = (word, code) => {
    setRoleMap((m) => ({ ...m, [word.toLowerCase()]: code }));
    setCheck(null);
  };
  const setRatingMeaning = (value, code) => {
    setRatingMap((m) => ({ ...m, [value.toLowerCase()]: code }));
    setCheck(null);
  };

  const previewCols = [
    hasName && ['name', wt('imports.preview.name')],
    mapping.includes('email') && ['email', wt('imports.preview.email')],
    mapping.includes('phone') && ['phone', wt('imports.preview.phone')],
    mapping.some((k) => ['address', 'unit', 'city', 'postal'].includes(k)) && ['address', wt('imports.preview.address')],
    (mapping.includes('tags') || tagClean) && ['tags', wt('imports.preview.tags')],
    mapping.includes('rating') && ['rating', wt('imports.preview.rating')],
  ].filter(Boolean);

  // ── Check (dry run: nothing is saved) ──
  // numbers: the answer about other voter numbers. A new answer checks again
  // (again): the last check stays on screen, its counts giving way to
  // "Checking…", so the question — and the keyboard's place in it — stays put.
  const runCheck = async (numbers = otherNumber, { again = false } = {}) => {
    const acc = { ...ZERO, invalid: [], matches: [], otherNumbers: 0, others: [], handleRows: [], movedKept: 0, movedRows: [] };
    const parts = Math.ceil(total / CHECK_CHUNK);
    const run = (checkRun.current += 1);
    const show = (next) => { if (run === checkRun.current) setCheck(next); };
    const going = (done) => show(again ? (c) => c && { ...c, again: { done, total } } : { phase: 'running', done, total, parts, ...acc });
    going(0);
    try {
      for (let start = 0; start < total; start += CHECK_CHUNK) {
        if (run !== checkRun.current) return; // a newer answer is being checked
        const part = partAt(start, CHECK_CHUNK);
        const r = await apiPost('/data/import', { rows: part.map((x) => x.data), tag: tagClean || undefined, dryRun: true, otherNumber: numbers, ...pastBody, ...asWrittenBody });
        acc.created += r.created || 0;
        acc.merged += r.merged || 0;
        acc.unchanged += r.unchanged || 0;
        for (const msg of r.invalid || []) acc.invalid.push(remapInvalid(msg, part, scale));
        for (const d of r.decisions || []) {
          if (d.action === 'merged' && acc.matches.length < 50) {
            acc.matches.push({ ...d, row: part[d.row - 1]?.row ?? d.row });
          }
        }
        acc.otherNumbers += r.other_numbers || 0;
        acc.movedKept += r.moved_kept || 0;
        for (const x of r.moved_rows || []) {
          if (acc.movedRows.length < 50) acc.movedRows.push({ ...x, row: part[x.row - 1]?.row ?? x.row });
        }
        acc.handles += r.handles_left_out || 0;
        for (const x of r.handles_left_out_rows || []) {
          if (acc.handleRows.length < 5) acc.handleRows.push({ ...x, row: part[x.row - 1]?.row ?? x.row });
        }
        for (const x of r.other_number_rows || []) {
          if (acc.others.length < 50) acc.others.push({ ...x, row: part[x.row - 1]?.row ?? x.row });
        }
        going(start + part.length);
      }
      show({ phase: 'done', done: total, total, parts, ...acc });
    } catch (e) {
      show({ phase: 'error', done: 0, total, parts, ...acc, error: errText(e) });
    }
  };

  // ── Import, 1,000 rows a call; each call is its own transaction ──
  const accRef = useRef(null);
  const batchRef = useRef(null);
  const runImport = async (from = 0) => {
    // One id for every part of this file, so the import is on record as one
    // (Data → Imports), with the file's name and the fields its columns went to.
    if (from === 0 || !batchRef.current) batchRef.current = newClientId();
    if (from === 0) accRef.current = { ...ZERO, invalid: [] };
    const acc = accRef.current;
    setImp({ phase: 'running', sent: from, total, ...acc });
    let start = from;
    try {
      for (; start < total; start += IMPORT_CHUNK) {
        const part = partAt(start, IMPORT_CHUNK);
        const r = await apiPost('/data/import', {
          rows: part.map((x) => x.data), tag: tagClean || undefined, otherNumber, batch: batchRef.current,
          file_name: fileName || undefined, mapped: [...new Set(mapping.filter(Boolean))], ...pastBody, ...asWrittenBody, ...useBody(use),
        });
        acc.created += r.created || 0;
        acc.merged += r.merged || 0;
        acc.unchanged += r.unchanged || 0;
        for (const msg of r.invalid || []) acc.invalid.push(remapInvalid(msg, part, scale));
        acc.handles += r.handles_left_out || 0;
        setImp({ phase: 'running', sent: start + part.length, total, ...acc });
      }
      setImp({ phase: 'done', sent: total, total, ...acc });
    } catch (e) {
      setImp({ phase: 'error', sent: start, total, ...acc, error: errText(e), resumeAt: start });
    } finally {
      invalidatePersonData(queryClient);
      // Merges can fill a rating or phone on people already inside a turf.
      queryClient.invalidateQueries({ queryKey: ['turfs'] });
      queryClient.invalidateQueries({ queryKey: ['turf'] });
    }
  };

  const checked = check?.phase === 'done';
  const willWrite = checked ? check.created + check.merged : 0;
  const nothingNew = checked && willWrite === 0;
  // Nothing to write because everyone is already on file (vs. every row failed).
  const nothingToDo = nothingNew && check.unchanged > 0;
  const nothingValid = nothingNew && check.unchanged === 0;
  const hasAddress = mapping.includes('address');
  const imported = imp?.phase === 'done';
  const peopleLink = tagClean ? `/people?tag=${encodeURIComponent(tagClean)}` : '/people';

  const at = !source ? 1 : !checked ? 2 : 3;
  const stepState = (n) => (n < at ? 'done' : n === at ? 'now' : 'todo');

  return (
    <div className="imp-page">
      <div className="page-head imp-head">
        <div>
          <Link to="/people" className="eyebrow imp-back">{wt('imports.back')}</Link>
          <h1>{wt('imports.title')}</h1>
        </div>
      </div>

      {/* ── 1. Choose ── */}
      <Step n={1} title={wt('imports.step1.title')} line={wt('imports.step1.line')} state={stepState(1)}>
        {source ? (
          <div className="imp-source">
            <p>
              <strong>{sourceName(source.name)}</strong>
              <span className="muted"> · {rowsWord(source.records.length)}</span>
            </p>
            <button type="button" className="btn btn-quiet imp-tap" onClick={startOver} disabled={busy}
              title={wt('imports.file.shape', { columns: colsWord(source.headers.length), delimiter: DELIM_NAMES[source.delimiter] })}>
              {imported ? wt('imports.file.another') : wt('imports.file.change')}
            </button>
          </div>
        ) : (
          <>
            <label
              htmlFor="imp-file"
              className={`imp-drop${dragOver ? ' is-over' : ''}${reading ? ' is-busy' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
            >
              <input
                id="imp-file"
                className="imp-file-input"
                type="file"
                accept=".csv,.tsv,.txt,.xlsx,text/csv,text/tab-separated-values,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={onPick}
                disabled={Boolean(reading)}
              />
              {/* The paste box's "Use this text" is the yellow button while it's open. */}
              <span className={`btn ${pasteOpen ? 'btn-quiet' : 'btn-primary'} imp-tap imp-drop__btn`}>
                {reading || wt('imports.file.choose')}
              </span>
              <span className="imp-drop__or">{wt('imports.file.drop')}</span>
            </label>
            {!pasteOpen ? (
              <div className="imp-actions">
                <button type="button" className="btn btn-quiet imp-tap" onClick={() => setPasteOpen(true)}>
                  {wt('imports.paste.open')}
                </button>
                <DriveImport busy={busy} setReading={setReading} setLoadError={setLoadError} loadText={loadText} loadFile={loadFile} />
              </div>
            ) : (
              <div className="imp-paste">
                <div className="field">
                  <label htmlFor="imp-paste">{wt('imports.paste.label')}</label>
                  <textarea
                    id="imp-paste"
                    className="input mono imp-paste__text"
                    rows={7}
                    spellCheck={false}
                    placeholder={`Jane Doe, jane@example.com, ${ex('phone.2', '555-555-0101')}\nSam Lee, sam@example.com, ${ex('phone.3', '555-555-0102')}`}
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                  />
                </div>
                <div className="imp-actions">
                  <button type="button" className="btn btn-primary imp-tap" onClick={usePaste} disabled={busy}>{wt('imports.paste.use')}</button>
                  <button type="button" className="btn btn-quiet imp-tap" onClick={() => setPasteOpen(false)}>{wt('imports.cancel')}</button>
                </div>
              </div>
            )}
          </>
        )}
        {loadError && <p className="error" role="alert">{loadError}</p>}
      </Step>

      {/* ── 2. Match columns, then check ── */}
      <Step n={2} title={wt('imports.step2.title')} line={wt('imports.step2.line')} state={stepState(2)}>
        {source && (checked ? (
          <div className="imp-source">
            <p className="imp-summary">
              {usedFields.join(' · ')}
              {tagClean ? <> · <span className="chip imp-chip">{tagWord(tagClean)}</span></> : null}
            </p>
            {!imp && (
              <button type="button" className="btn btn-quiet imp-tap" onClick={() => { checkRun.current += 1; setCheck(null); }}>{wt('imports.change')}</button>
            )}
          </div>
        ) : (
          <>
            {/* A Google or Outlook contacts export: My people's own screen fits it better (the import still works). */}
            {source.header && looksLikeContacts(source.headers) && (
              <p className="imp-line muted imp-contacts">{wt('imports.contacts', { link: <Link key="link" to="/my-people/contacts">{wt('imports.contactsLink')}</Link> })}</p>
            )}
            <label className="imp-headrow">
              <input
                type="checkbox"
                checked={source.header}
                disabled={locked || (!source.header && source.all.length < 2)}
                onChange={(e) => setHeader(e.target.checked)}
              />
              {wt('imports.headerRow')}
            </label>
            {/* A voting day, names held until polls close (GOTV): a Voted list waits too. */}
            {mapping.includes('voted') && votedHeld && (
              <p className="gv-under gv-flag" role="status">
                {wt('imports.votedHeld')}{' '}
                {me?.role === 'manager' && (
                  <button type="button" className="btn" onClick={async () => { try { await action('vote.settings', { release: true }); } catch { /* the import says why */ } votedSetup.refetch(); }}>
                    {wt('imports.pollsClosed')}
                  </button>
                )}
              </p>
            )}
            <ul className="imp-map">
              {source.headers.map((h, i) => {
                const id = `imp-col-${i}`;
                const ex = examples[i] || [];
                return (
                  <li key={i} className={`imp-map__row${mapping[i] ? ' is-used' : ''}`}>
                    <div className="imp-map__src">
                      <label htmlFor={id} className="imp-map__head">{h}</label>
                      <span className="imp-map__ex">{ex.length ? ex.join(' · ') : wt('imports.col.empty')}</span>
                    </div>
                    <span className="imp-map__arrow" aria-hidden="true">→</span>
                    <select
                      id={id}
                      className="input imp-map__select"
                      value={mapping[i] || SKIP}
                      disabled={locked}
                      onChange={(e) => setField(i, e.target.value)}
                    >
                      <option value={SKIP}>{wt('imports.col.skip')}</option>
                      {FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                      {custom.length > 0 && (
                        <optgroup label={wt('imports.col.profileFields')}>
                          {custom.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                        </optgroup>
                      )}
                    </select>
                    {bumped?.col === i && (
                      <p className="imp-map__note" role="status">
                        {wt('imports.col.bumped', { field: allFields.find((f) => f.key === bumped.key)?.label })}
                      </p>
                    )}
                    {sciByCol[i] > 0 && (
                      <p className="imp-map__note is-warn">
                        {wt('imports.col.sci', { n: sciByCol[i], count: fmtN(sciByCol[i]) })}
                      </p>
                    )}
                    {mapping[i] === 'voter_number' && sharedVoters > 0 && (
                      <p className="imp-map__note is-warn">
                        {wt('imports.col.sharedVoters', { n: sharedVoters, count: fmtN(sharedVoters) })}
                      </p>
                    )}
                    {i === homeCol && mapping[i] !== 'phone' && mapping[i] && !sciByCol[i] && (
                      <p className="imp-map__note">{wt('imports.col.homePhone')}</p>
                    )}
                    {mapping[i] === 'rating' && badRatings > 0 && (
                      <p className="imp-map__note is-warn">
                        {wt('imports.col.badRatings', { n: badRatings, count: fmtN(badRatings), values: badValues })}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
            {ratingCol !== -1 && ratingValues.values.length > 0 && (
              <section className="imp-rmap" aria-labelledby="imp-rmap-h">
                <h3 id="imp-rmap-h" className="imp-rmap__h">{wt('imports.rmap.title')}</h3>
                <p className="imp-hint imp-hint--sm">
                  {wt('imports.rmap.hint')}
                </p>
                <ul className="imp-rmap__list">
                  {ratingValues.values.map(({ value, n }) => {
                    const cur = resolveRating(scale, ratingMap, value) || '';
                    const own = Object.hasOwn(ratingMap, value.toLowerCase());
                    return (
                      <li key={value.toLowerCase()} className={`imp-rmap__row${cur ? ' is-used' : ''}`}>
                        <span className="imp-rmap__val"><span className="imp-rmap__word">{value}</span> <span className="mono muted">{rowsWord(n)}</span></span>
                        <span className="imp-map__arrow" aria-hidden="true">→</span>
                        <select className="input imp-rmap__select" value={cur} disabled={locked}
                          aria-label={wt('imports.rmap.aria', { value })} onChange={(e) => setRatingMeaning(value, e.target.value)}>
                          <option value="">{wt('imports.rmap.unrated')}</option>
                          <optgroup label={wt('imports.rmap.steps')}>
                            {scale.steps.map((st) => <option key={st.code} value={st.code}>{st.code} · {st.word}</option>)}
                          </optgroup>
                          {offeredCandidates(scale).length > 0 && (
                            <optgroup label={wt('imports.rmap.votingFor')}>
                              {offeredCandidates(scale).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                            </optgroup>
                          )}
                        </select>
                        {own && <span className="imp-rmap__own mono" aria-hidden="true">{wt('imports.yours')}</span>}
                      </li>
                    );
                  })}
                </ul>
                {ratingValues.more > 0 && (
                  <p className="imp-hint imp-hint--sm">{wt('imports.rmap.more', { n: ratingValues.more, count: fmtN(ratingValues.more) })}</p>
                )}
                {Object.keys(ratingMap).length > 0 && !locked && (
                  <button type="button" className="btn btn-quiet imp-rmap__reset" onClick={() => { setRatingMap({}); setCheck(null); }}>{wt('imports.rmap.reset')}</button>
                )}
              </section>
            )}
            {firstSplits.n > 0 && (
              <label className="imp-split">
                <input type="checkbox" checked={splitFirsts} disabled={locked}
                  onChange={(e) => { setSplitFirsts(e.target.checked); setCheck(null); }} />
                <span>
                  {wt('imports.split.line', {
                    n: firstSplits.n,
                    count: fmtN(firstSplits.n),
                    title: <strong key="title">{wt('imports.split.title')}</strong>,
                    example: <Fragment key="example">“{firstSplits.example.from}” → {firstSplits.example.first} · <em>{firstSplits.example.middle}</em></Fragment>,
                  })}
                </span>
              </label>
            )}
            {roleWords.length > 0 && (
              <section className="imp-rmap" aria-labelledby="imp-roles-h">
                <h3 id="imp-roles-h" className="imp-rmap__h">{wt('imports.roles.title')}</h3>
                <p className="imp-hint imp-hint--sm">
                  {wt('imports.roles.hint')}
                </p>
                <ul className="imp-rmap__list">
                  {roleWords.map(({ word, tag: tagText, n }) => {
                    const cur = resolveRole(roleMap, word);
                    const own = Object.hasOwn(roleMap, word.toLowerCase());
                    return (
                      <li key={word.toLowerCase()} className={`imp-rmap__row${cur ? ' is-used' : ''}`}>
                        <span className="imp-rmap__val"><span className="imp-rmap__word">{tagText}</span> <span className="mono muted">{rowsWord(n)}</span></span>
                        <span className="imp-map__arrow" aria-hidden="true">→</span>
                        <select className="input imp-rmap__select" value={cur} disabled={locked}
                          aria-label={wt('imports.roles.aria', { tag: tagText })} onChange={(e) => setRoleMeaning(word, e.target.value)}>
                          <option value="">{wt('imports.roles.tagOnly')}</option>
                          {VOLUNTEER_ROLES.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
                        </select>
                        {own && <span className="imp-rmap__own mono" aria-hidden="true">{wt('imports.yours')}</span>}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {statusValues.length > 0 && (
              <section className="imp-rmap" aria-labelledby="imp-hist-h">
                <h3 id="imp-hist-h" className="imp-rmap__h">{wt('imports.hist.title')}</h3>
                <p className="imp-hint imp-hint--sm">
                  {dateCol >= 0 ? wt('imports.hist.hintDated', { column: source.headers[statusCol], date: source.headers[dateCol] }) : wt('imports.hist.hint', { column: source.headers[statusCol] })}{past && ` ${wt('imports.hist.past')}`}
                </p>
                <ul className="imp-rmap__list">
                  {statusValues.map(({ value, n }) => {
                    const cur = resolveIn(historyMap, value, guessHistory);
                    const own = Object.hasOwn(historyMap, value.toLowerCase());
                    return (
                      <li key={value.toLowerCase()} className={`imp-rmap__row${cur ? ' is-used' : ''}`}>
                        <span className="imp-rmap__val"><span className="imp-rmap__word">{value}</span> <span className="mono muted">{rowsWord(n)}</span></span>
                        <span className="imp-map__arrow" aria-hidden="true">→</span>
                        <select className="input imp-rmap__select" value={cur} disabled={locked}
                          aria-label={wt('imports.hist.aria', { value })} onChange={(e) => setHistoryMeaning(value, e.target.value)}>
                          <option value="">{wt('imports.fieldOnly')}</option>
                          {HISTORY_CHOICES.map(([ch, opts]) => (
                            <optgroup key={ch} label={ch === 'door' ? wt('imports.history.atDoor') : wt('imports.history.onPhone')}>
                              {opts.map(([code, label]) => <option key={code} value={code}>{wt(label)}</option>)}
                            </optgroup>
                          ))}
                        </select>
                        {own && <span className="imp-rmap__own mono" aria-hidden="true">{wt('imports.yours')}</span>}
                      </li>
                    );
                  })}
                </ul>
                {undated > 0 && (
                  <p className="imp-hint imp-hint--sm">{wt('imports.hist.undated', { n: undated, count: fmtN(undated) })}</p>
                )}
              </section>
            )}
            {signValues.length > 0 && (
              <section className="imp-rmap" aria-labelledby="imp-sign-h">
                <h3 id="imp-sign-h" className="imp-rmap__h">{wt('imports.signs.title')}</h3>
                <p className="imp-hint imp-hint--sm">
                  {wt('imports.signs.hint', { column: source.headers[signCol] })}{past && ` ${wt('imports.signs.past')}`}
                </p>
                <ul className="imp-rmap__list">
                  {signValues.map(({ value, n }) => {
                    const cur = resolveIn(signMap, value, guessSign);
                    const own = Object.hasOwn(signMap, value.toLowerCase());
                    return (
                      <li key={value.toLowerCase()} className={`imp-rmap__row${cur ? ' is-used' : ''}`}>
                        <span className="imp-rmap__val"><span className="imp-rmap__word">{value}</span> <span className="mono muted">{rowsWord(n)}</span></span>
                        <span className="imp-map__arrow" aria-hidden="true">→</span>
                        <select className="input imp-rmap__select" value={cur} disabled={locked}
                          aria-label={wt('imports.signs.aria', { value })} onChange={(e) => setSignMeaning(value, e.target.value)}>
                          <option value="">{wt('imports.fieldOnly')}</option>
                          <option value="requested">{wt('imports.signs.toPutUp')}</option>
                          <option value="installed">{wt('imports.signs.up')}</option>
                        </select>
                        {own && <span className="imp-rmap__own mono" aria-hidden="true">{wt('imports.yours')}</span>}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {listCols.map(({ f, head, words }) => {
              const rest = words.slice(LIST_ROWS);
              const restKept = rest.filter((w) => listTo(f, w.value, false) === LIST_KEEP);
              const full = noRoom.some((x) => x.f.id === f.id);
              return (
                <section key={f.id} className="imp-rmap imp-rmap--list" aria-labelledby={`imp-list-${f.id}`}>
                  <h3 id={`imp-list-${f.id}`} className="imp-rmap__h">{f.name}</h3>
                  <p className="imp-hint imp-hint--sm">{wt('imports.list.hint', { column: head })}</p>
                  {full && (
                    <p className="imp-need" role="alert">
                      {wt('imports.list.noRoom', { name: f.name, max: FIELDS_MAX })}
                    </p>
                  )}
                  <ul className="imp-rmap__list">
                    {words.slice(0, LIST_ROWS).map(({ value, key, n }) => {
                      const cur = listTo(f, value);
                      return (
                        <li key={key} className={`imp-rmap__row${cur !== LIST_KEEP && cur !== LIST_BLANK ? ' is-used' : ''}`}>
                          <span className="imp-rmap__val"><span className="imp-rmap__word">{value}</span> <span className="mono muted">{rowsWord(n)}</span></span>
                          <span className="imp-map__arrow" aria-hidden="true">→</span>
                          <select className="input imp-rmap__select" value={cur} disabled={locked} title={cur === LIST_KEEP ? wt('imports.list.keep') : cur === LIST_BLANK ? wt('imports.list.blank') : cur}
                            aria-label={wt('imports.list.aria', { value, name: f.name })} onChange={(e) => setListMeaning(f.id, value, e.target.value)}>
                            {f.choices.map((c) => <option key={c} value={c}>{c}</option>)}
                            <option value={LIST_KEEP}>{wt('imports.list.keep')}</option>
                            <option value={LIST_BLANK}>{wt('imports.list.blank')}</option>
                          </select>
                        </li>
                      );
                    })}
                  </ul>
                  {restKept.length > 0 && (
                    <p className="imp-hint imp-hint--sm">
                      {wt('imports.list.restKept', { n: restKept.length, count: fmtN(restKept.length), rows: rowsWord(restKept.reduce((m, w) => m + w.n, 0)), name: f.name })}
                    </p>
                  )}
                </section>
              );
            })}
            {convertingCol && (
              <p className="imp-wait" role="status">{wt('imports.converting', { name: convertingCol.name })}</p>
            )}
            {!hasName && (
              <p className="imp-need" role="alert">
                {wt('imports.needName', { full: <strong key="full">{wt('imports.field.name')}</strong>, first: <strong key="first">{wt('imports.needFirst')}</strong>, last: <strong key="last">{wt('imports.field.last')}</strong> })}
              </p>
            )}

            <ImportUse value={use} onChange={setUse} disabled={locked} />

            <section className={`imp-past${past ? ' is-on' : ''}`} aria-labelledby="imp-past-h">
              <label className="imp-past__toggle">
                <input type="checkbox" checked={past} disabled={locked} onChange={(e) => { setPast(e.target.checked); setCheck(null); }} />
                <span id="imp-past-h"><strong>{wt('imports.past.title')}</strong></span>
                {past && (
                  <input className="input mono imp-past__year" inputMode="numeric" maxLength={4} aria-label={wt('imports.past.yearAria')}
                    value={pastYear} disabled={locked} onChange={(e) => { setPastYear(e.target.value.replace(/\D/g, '')); setCheck(null); }} />
                )}
              </label>
              <p className="imp-hint imp-hint--sm">
                {past
                  ? wt('imports.past.on', {
                    support: <em key="support">Strong support {pastOk ? pastY : '…'}</em>,
                    voting: <em key="voting">{ex('import.pastTag', 'Voting Avendrel')} {pastOk ? pastY : '…'}</em>,
                    sign: <em key="sign">Lawn sign {pastOk ? pastY : '…'}</em>,
                    voted: <em key="voted">Voted {pastOk ? pastY : '…'}</em>,
                  })
                  : wt('imports.past.off')}
              </p>
              {past && pastFieldCols.length > 0 && (
                <div className="imp-past__fields">
                  <p className="imp-hint imp-hint--sm">{wt('imports.past.fields')}</p>
                  <ul className="imp-past__list">
                    {pastFieldCols.filter((c) => !c.sensitive).map((c) => (
                      <li key={c.id}>
                        <label>
                          <input type="checkbox" checked={tagsField(c)} disabled={locked}
                            onChange={(e) => { setFieldTagPick((m) => ({ ...m, [c.id]: e.target.checked })); setCheck(null); }} />
                          <span>{c.head}</span>
                          <span className="mono muted">{tagsField(c) ? `→ ${c.kind === 'yesno' ? `${c.name} ${pastOk ? pastY : '…'}` : `${c.name} … ${pastOk ? pastY : '…'}`}` : `→ ${wt('imports.past.theField')}`}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {!pastOk && <p className="imp-need" role="alert">{wt('imports.past.needYear')}</p>}
            </section>

            <Reveal label={tagClean ? wt('imports.tag.set', { tag: tagWord(tagClean) }) : wt('imports.tag.everyone')} defaultOpen={Boolean(tagClean)}>
              <div className="field imp-tagfield">
                <label htmlFor="imp-tag">{wt('imports.tag.label')}</label>
                <div className="imp-tagrow">
                  <input
                    id="imp-tag"
                    className="input"
                    maxLength={TAG_MAX}
                    placeholder={wt('imports.tag.placeholder')}
                    value={tag}
                    disabled={locked}
                    onChange={(e) => onTag(e.target.value)}
                  />
                  {fileTag && tagClean !== fileTag && !locked && (
                    <button type="button" className="btn btn-quiet imp-tap" onClick={() => onTag(fileTag)}>
                      {wt('imports.tag.use', { tag: tagWord(fileTag) })}
                    </button>
                  )}
                </div>
              </div>
            </Reveal>

            {suitesInAddress && (
              <p className="imp-line" role="status">
                {wt(suitesInAddress.of ? 'imports.suitesOf' : 'imports.suites', {
                  n: suitesInAddress.n,
                  count: fmtN(suitesInAddress.n),
                  of: fmtN(suitesInAddress.of),
                  example: <em key="example">{suitesInAddress.example}</em>,
                })}
              </p>
            )}
            {hasName && preview.length > 0 && (
              <Reveal label={wt('imports.preview.title')}>
                <div className="imp-preview__scroll">
                  <table className="table imp-preview__table">
                    <thead>
                      <tr>
                        <th className="mono">{wt('imports.rowHead')}</th>
                        {previewCols.map(([k, label]) => <th key={k}>{label}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.map(({ data, row, cells }) => {
                        const tags = [...new Set([...splitTags(data.tags), ...(tagClean ? [tagClean] : [])])];
                        const rawRating = ratingCol === -1 ? '' : String(cells[ratingCol] ?? '').trim();
                        return (
                          <tr key={row}>
                            <td className="mono muted">{row}</td>
                            {previewCols.map(([k]) => (
                              <td key={k}>
                                {k === 'name' ? (displayName(data) || <span className="danger-text">{wt('imports.preview.noName')}</span>)
                                  : k === 'address' ? (displayAddress(data) || <span className="muted">—</span>)
                                  : k === 'tags' ? (tags.length
                                    ? <span className="imp-tags">{tags.map((t) => <span key={t} className="chip">{tagWord(t)}</span>)}</span>
                                    : <span className="muted">—</span>)
                                  : k === 'rating' ? (data.rating
                                    ? <RatingChip code={data.rating} who />
                                    : rawRating
                                      ? <span className="muted" title={wt('imports.preview.offScale')}><s>{rawRating}</s> {wt('imports.preview.unrated')}</span>
                                      : <span className="muted">—</span>)
                                  : (data[k] || <span className="muted">—</span>)}
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Reveal>
            )}

            {check?.phase === 'running' ? (
              <div className="imp-running" role="status" aria-live="polite">
                <Bar value={check.done} max={check.total} label={wt('imports.check.bar')} />
                <p className="imp-line mono">{wt('imports.check.progress', { done: fmtN(check.done), total: fmtN(check.total) })}</p>
              </div>
            ) : (
              <div className="imp-actions">
                <button type="button" className="btn btn-primary imp-tap" onClick={() => runCheck()} disabled={!hasName || !pastOk || !useReady(use) || busy || locked || listsBlocked}>
                  {wt('imports.check.button', { n: total, count: fmtN(total) })}
                </button>
                <span className="imp-line imp-line--inline">{wt('imports.check.columns', { used: fmtN(usedCount), total: fmtN(source.headers.length) })}</span>
              </div>
            )}
            {check?.phase === 'error' && <p className="error" role="alert">{wt('imports.check.failed', { error: check.error })}</p>}
          </>
        ))}
      </Step>

      {/* ── 3. Import, then place on the map ── */}
      <Step n={3} title={imported ? wt('imports.step3.done') : wt('imports.step3.title')} line={!imp && !nothingNew ? wt('imports.step3.line') : null} state={imported ? 'done' : stepState(3)}>
        {checked && (
          <>
            {!imp && (
              <div className="imp-result" role="status">
                {check.again ? (
                  <p className="imp-line mono">{wt('imports.check.progress', { done: fmtN(check.again.done), total: fmtN(check.again.total) })}</p>
                ) : (
                  <Counts
                    items={[
                      [wt('imports.count.new'), check.created, 'ok'],
                      [wt('imports.count.update'), check.merged],
                      [wt('imports.count.same'), check.unchanged],
                      [wt('imports.count.cant'), check.invalid.length, check.invalid.length ? 'danger' : null],
                    ]}
                  />
                )}
                {check.parts > 1 && <p className="imp-hint imp-hint--sm">{wt('imports.check.parts')}</p>}
                {check.otherNumbers > 0 && (
                  <OtherNumbers count={check.otherNumbers} rows={check.others} answer={otherNumber}
                    onAnswer={(v) => { setOtherNumber(v); runCheck(v, { again: true }); }} />
                )}
                {check.movedKept > 0 && <MovedKept count={check.movedKept} rows={check.movedRows} />}
                {!check.again && check.matches.length > 0 && (
                  <Reveal label={wt('imports.seeMatches')}>
                    <p className="imp-hint imp-hint--sm">
                      {otherNumber === 'take' && check.otherNumbers > 0
                        ? wt('imports.fill.take')
                        : wt('imports.fill.plain')}
                    </p>
                    {check.merged > check.matches.length && (
                      <p className="imp-hint imp-hint--sm">{wt('imports.firstOf', { shown: fmtN(check.matches.length), count: fmtN(check.merged) })}</p>
                    )}
                    <ul className="imp-matches__list">
                      {check.matches.map((d) => (
                        <li key={`${d.row}-${d.id}`}>
                          <span className="mono muted">{wt('imports.rowN', { n: fmtN(d.row) })}</span> {d.name}
                          {d.fields?.length ? <span className="muted"> — {wt('imports.adds', { fields: d.fields.map((f) => fieldWord(f)).join(', ') })}</span> : null}
                        </li>
                      ))}
                    </ul>
                  </Reveal>
                )}
                {!check.again && <HandlesLeftOut count={check.handles} rows={check.handleRows} />}
                {!check.again && (
                  <InvalidList
                    invalid={check.invalid}
                    intro={wt('imports.invalid.check', { n: check.invalid.length, count: fmtN(check.invalid.length) })}
                  />
                )}
                {!check.again && nothingToDo && <p className="imp-line">{wt('imports.upToDate')}</p>}
                {!check.again && nothingValid && <p className="imp-line">{wt('imports.nothingYet')}</p>}
                {!check.again && !nothingNew && (
                  <div className="imp-actions">
                    <button type="button" className="btn btn-primary imp-tap" onClick={() => runImport(0)} disabled={listsBlocked}>
                      {wt('imports.run.button', { n: willWrite, count: fmtN(willWrite) })}
                    </button>
                  </div>
                )}
              </div>
            )}

            {imp && (
              <div className="imp-running" role="status" aria-live="polite">
                {imp.phase !== 'done' && <Bar value={imp.sent} max={imp.total} label={wt('imports.run.bar')} />}
                {imp.phase === 'running' && (
                  <p className="imp-line mono">{wt('imports.run.progress', { sent: fmtN(imp.sent), total: fmtN(imp.total) })}</p>
                )}
                {imp.phase === 'error' && (
                  <>
                    <p className="error" role="alert">
                      {wt('imports.run.stopped', { row: fmtN(source.records[imp.resumeAt]?.row ?? imp.resumeAt + 1), error: imp.error })}
                      {imp.sent > 0 ? (imp.invalid.length
                        ? ` ${wt('imports.run.savedExcept', { n: imp.invalid.length, count: fmtN(imp.invalid.length) })}`
                        : ` ${wt('imports.run.saved')}`) : ''}
                    </p>
                    <div className="imp-actions">
                      <button type="button" className="btn btn-primary imp-tap" onClick={() => runImport(imp.resumeAt)}>
                        {wt('imports.run.tryRest')}
                      </button>
                    </div>
                  </>
                )}
                {imp.phase === 'done' && (
                  <>
                    <Counts
                      items={[
                        [wt('imports.count.added'), imp.created, 'ok'],
                        [wt('imports.count.updated'), imp.merged],
                        [wt('imports.count.same'), imp.unchanged],
                      ]}
                    />
                    <HandlesLeftOut count={imp.handles} />
                    <InvalidList
                      invalid={imp.invalid}
                      intro={wt('imports.invalid.skipped', { n: imp.invalid.length, count: fmtN(imp.invalid.length) })}
                    />
                  </>
                )}
              </div>
            )}

            {(imported || (nothingToDo && !imp)) && (
              <div className="imp-place">
                <h3 className="imp-place__title">{wt('imports.place.title')}</h3>
                {hasAddress
                  ? <GeocodeButton />
                  : <p className="imp-line">{wt('imports.place.none')}</p>}
              </div>
            )}

            {/* Two ways on: place them (above) and see them. Map and Turfs are in the nav. */}
            {(imported || imp?.phase === 'error') && (imp?.created || 0) + (imp?.merged || 0) > 0 && (
              <div className="imp-actions imp-next">
                <Link className="btn imp-tap" to={peopleLink}>{tagClean ? wt('imports.seeTag', { tag: tagWord(tagClean) }) : wt('imports.seeThem')}</Link>
              </div>
            )}
          </>
        )}
      </Step>
    </div>
  );
}

// The pieces Donations → Import donations shares (pages/ImportGifts.jsx): how a
// file is read, and the steps’ small parts. (Which column is what is its
// own: components/GiftColumns.js.)
export {
  readTable, shapeTable, decodeBytes, isSpreadsheetBinary,
  fmtN, fmtMB, plural, breathe, DELIM_NAMES, MAX_FILE_BYTES,
  Step, Bar, Reveal, InvalidList,
  rowsWord, colsWord, sourceName, PASTED,
};

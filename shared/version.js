// Which version a place runs, and whether it is released (FINEPRINT 2-4).
// Pure: no file, no network, no git. The server (server/lib/version.js),
// the control centre (apps/platform/version.mjs), the app's line
// (web/src/components/Fineprint.jsx) and the notes' build script
// (scripts/whatsnew-build.mjs) all read it, so they never disagree.
//
// A version's name is its release note's file name without .md, and its
// date is the day (in Vancouver) the release reached production: the
// release gate refuses a note dated any other day (docs/PROMOTE.md).
//   2026-12-07          a release
//   2026-12-08-fix      an urgent fix; a second that day is -fix-2
// Order: by date, then the weekly note, then -fix, -fix-2 … -fix-10.
//
// Nothing here is about people: notes are words written to be read by
// anyone.

import { CAMPAIGN_TZ, wallClock } from './dayparts.js';

// '2026-12-08-fix-2' → { id, date: '2026-12-08', fix: 2 }; a weekly note's
// fix is 0, -fix is 1. null when it is not a version's name (the same
// names scripts/release-gate-lib.mjs parseNote accepts).
export const parseId = (id) => {
  const m = /^(\d{4}-\d\d-\d\d)(-fix(?:-([2-9]|[1-9]\d+))?)?$/.exec(String(id ?? ''));
  if (!m) return null;
  return { id: m[0], date: m[1], fix: m[2] ? Number(m[3] || 1) : 0 };
};

// Older first. A name that is no version sorts before every version.
export const compareIds = (a, b) => {
  const x = parseId(a);
  const y = parseId(b);
  if (!x || !y) return (x ? 1 : 0) - (y ? 1 : 0);
  if (x.date !== y.date) return x.date < y.date ? -1 : 1;
  return x.fix - y.fix;
};

// As a person reads it: '2026-12-08 fix', '2026-12-08 fix 2'.
export const idLabel = (id) => {
  const p = parseId(id);
  if (!p) return String(id ?? '');
  return p.fix === 0 ? p.date : `${p.date} fix${p.fix > 1 ? ` ${p.fix}` : ''}`;
};

// ── Items: a note's, and those waiting for a note ──
export const KINDS = ['fix', 'new', 'change'];
// shared/whatsnew-next/<name>.json: the branch's short name.
export const NEXT_NAME = /^[a-z0-9][a-z0-9-]{1,60}$/;
export const goodItem = (it) => Boolean(it) && typeof it === 'object' && !Array.isArray(it)
  && KINDS.includes(it.kind)
  && typeof it.text === 'string' && it.text.trim() !== '' && !/[\r\n]/.test(it.text) && it.text.length <= 90
  && (it.kind !== 'new' || (typeof it.feature === 'string' && it.feature !== ''));
// The good items of a list, each with only the fields a note's item has
// (anything else a file holds is never handed on).
export const cleanItems = (list) => (Array.isArray(list) ? list : []).filter(goodItem)
  .map((it) => (it.kind === 'new' ? { kind: it.kind, feature: it.feature, text: it.text } : { kind: it.kind, text: it.text }));
// A new item's "Off until a manager turns it on": not where the item's own
// words already say when it is off (paid tickets also wait for a release,
// which no manager can turn on).
export const saysOff = (it) => /\boff (until|for)\b/i.test(String(it?.text || ''));
// Fixes, then new, then changes: a note's order.
export const inNoteOrder = (items) => KINDS.flatMap((k) => items.filter((it) => it.kind === k));

// ── The version of a place ──
//   env        'production', 'staging', 'demo' or 'local'
//   commit     the short commit, or null
//   startedAt  when this process started (ISO)
//   whatsnew   shared/whatsnew.json as parsed (or nothing: no note held)
//   next       the items held that are in no note yet (shared/whatsnew-next)
//   released   true where the service follows the branch only Promote moves,
//              whatever the place calls itself (today the demo follows it
//              under staging's name: server/lib/version.js)
// → { env, commit, startedAt, state, release, upcoming? }
//   state      'released'   production; the demo, by its name (the public
//                           copy of what every client runs: it moves with
//                           them at Promote and reads as a client's does);
//                           or a place Promote alone moves. Promote refuses
//                           without a new note, so the newest note held is
//                           the release it runs
//              'candidate'  not released, nothing unreleased: the build is
//                           exactly that release's content; whether Promote
//                           has run cannot be known here, and is not claimed
//              'ahead'      not released, and it holds work in no note
//              'unknown'    no note held at all
//   release    { id, date, fix } of the newest note held, or null
//   upcoming   the unreleased items; never present on a released place, so
//              a client's server (and the demo beside it) has nothing
//              unreleased to show
// 'demo' is the server's own name for the public demo
// (server/lib/envname.js): BASE_ENV=demo answers env 'demo'. A release from
// before that name treats a hosted server so named as production, and its
// line is the same.
export const newestRelease = (whatsnew) => {
  const ids = (Array.isArray(whatsnew?.releases) ? whatsnew.releases : []).map((r) => r?.id).filter((id) => parseId(id));
  if (!ids.length) return null;
  const { id, date, fix } = parseId(ids.sort(compareIds).pop());
  return { id, date, fix };
};
const PLACES = ['production', 'staging', 'demo', 'local'];
// Released by name: a client's server, and the demo beside it.
const RELEASED_PLACES = ['production', 'demo'];
export const versionOf = ({ env, commit = null, startedAt = null, whatsnew = null, next = [], released = false } = {}) => {
  const place = PLACES.includes(env) ? env : 'local';
  const live = RELEASED_PLACES.includes(place) || released === true;
  const release = newestRelease(whatsnew);
  const upcoming = cleanItems(next);
  const state = !release ? 'unknown' : live ? 'released' : upcoming.length ? 'ahead' : 'candidate';
  const out = { env: place, commit: commit || null, startedAt: startedAt || null, state, release };
  if (!live) out.upcoming = upcoming;
  return out;
};

// ── Days ──
// '2026-12-04…' → '2026-12-04': the day as it is written (UTC for an
// instant). Right for a date alone; for an instant use dayIn.
export const dayOf = (iso) => (/^\d{4}-\d\d-\d\d/.test(String(iso ?? '')) ? String(iso).slice(0, 10) : null);
// The calendar day of an instant in a time zone (an IANA name): a server
// started at 01:05 UTC started the evening before in Vancouver. With no
// zone named it is this machine's own calendar: in a browser, the reader's.
// A date alone is a calendar day already and is never moved. null when it
// is no date; a zone it does not know gives the UTC day, never an error.
// Vancouver's day is B.C.'s current rule (UTC-7 all year since March 2026,
// shared/dayparts.js), not this runtime's copy of the zone rules: a browser
// whose copy is older still falls back to UTC-8, and from 07:00 to 08:00
// UTC would say yesterday.
const ownZone = () => { try { return new Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } };
export const dayIn = (iso, timeZone) => {
  const text = String(iso ?? '');
  if (/^\d{4}-\d\d-\d\d$/.test(text)) return text;
  if (!dayOf(text)) return null;
  const at = new Date(text);
  if (Number.isNaN(at.getTime())) return null;
  if ((timeZone || ownZone()) === CAMPAIGN_TZ) return wallClock(at, CAMPAIGN_TZ).day;
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  } catch { return at.toISOString().slice(0, 10); }
};

// ── The line's parts, without words ──
// Each surface writes them in its own words (the app:
// web/src/components/FineprintWords.js; the control centre and the front
// page: their own files), but which parts there are is decided once, here.
//   today   'yyyy-mm-dd' where the reader is (a candidate says "Not yet
//           released" until its day)
//   zone    the reader's time zone (an IANA name), for "since"; none: this
//           machine's own (a browser: the reader's)
// → { state, place, version, build, when, since, link }
//   place      'staging' | 'local'; null on production and on the demo,
//              whose line is a client's, part for part
//   version    { id, label, commit } when the line names a version
//   build      the commit when it names only the build
//   when       { kind: 'released', date } | { kind: 'notYet' } | null.
//              A note is named for the day it reached production (the
//              release gate refuses any other day: docs/PROMOTE.md), so a
//              note's date is a day that happened, never a plan.
//              released: a released place, on or after that day. A date
//              still to come is never shown: should a released place ever
//              hold one, the line names no day at all.
//              notYet: a place that is not released, before the note's
//              day: Promote cannot have run it yet (no day is claimed).
//              On or after that day a place that is not released claims
//              nothing: whether Promote has run cannot be known here.
//   since      the day this server started this build, on the reader's
//              calendar: every line that is not released says it (that is
//              when this place was updated)
//   link       { to: 'note', id } | { to: 'next' } | null
// An answer that names the demo is read as released whatever state it
// gives: the demo never says "not yet", and never links to the unreleased
// list (FINEPRINT FD4).
const toCome = (date, today) => Boolean(today) && today < date;
export const lineOf = (v, today = null, zone = undefined) => {
  const out = { state: v?.state || 'none', place: null, version: null, build: null, when: null, since: null, link: null };
  if (!v) return out;
  const r = v.release;
  if (v.state === 'unknown' || !r) { out.state = 'unknown'; out.build = v.commit || null; return out; }
  const byName = RELEASED_PLACES.includes(v.env);
  if (!byName) out.place = v.env;
  const version = { id: r.id, label: idLabel(r.id), commit: v.commit || null };
  if (v.state === 'released' || byName) {
    return { ...out, state: 'released', version, when: toCome(r.date, today) ? null : { kind: 'released', date: r.date }, link: { to: 'note', id: r.id } };
  }
  const since = dayIn(v.startedAt, zone);
  if (v.state === 'candidate') {
    return { ...out, version, when: toCome(r.date, today) ? { kind: 'notYet' } : null, since, link: { to: 'note', id: r.id } };
  }
  // Ahead: the build, and the list of what is in no note yet.
  return { ...out, build: v.commit || null, since, link: { to: 'next' } };
};

// A note's day on the What changed pages (the app's and the control
// centre's), from the same rule as the line:
//   { kind: 'notYet' }           a place that is not released, before the
//                                note's day where the reader is
//   { kind: 'released', date }   a released place: the day it reached production
//   null                         a released place, before the note's day where
//                                the reader is (no day is named, as the line)
//   { kind: 'date', date }       a place that is not released: the note's day,
//                                with no claim that Promote has run
// released: the place is released (versionOf's state, or the demo/production by name).
export const noteDay = (date, today = null, released = false) => {
  const d = dayOf(date);
  if (!d) return null;
  // A released place never says "not yet" about what it runs, and never
  // names a day still to come: no day at all (as the line).
  if (released) return toCome(d, today) ? null : { kind: 'released', date: d };
  return toCome(d, today) ? { kind: 'notYet' } : { kind: 'date', date: d };
};
// Whether an answer of versionOf (or the server's) is a released place.
export const isReleased = (v) => Boolean(v) && (v.state === 'released' || RELEASED_PLACES.includes(v.env));

// 'Dec 4, 2026', from the date alone (never moved by a time zone).
export const dateWords = (date, locale = 'en-US') => {
  const d = dayOf(date);
  if (!d) return '';
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
};

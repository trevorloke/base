// Which version a place runs, and whether it is released (FINEPRINT 2-4).
// Pure: no file, no network, no git. The server (server/lib/version.js),
// the control centre (apps/platform/version.mjs), the app's line
// (web/src/components/Fineprint.jsx) and the notes' build script
// (scripts/whatsnew-build.mjs) all read it, so they never disagree.
//
// A version's name is its release note's file name without .md:
//   2026-12-04          the weekly release
//   2026-12-08-fix      an urgent fix; a second that day is -fix-2
// Order: by date, then the weekly note, then -fix, -fix-2 … -fix-10.
//
// Nothing here is about people: notes are public words in a public
// repository.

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
// Fixes, then new, then changes: a note's order.
export const inNoteOrder = (items) => KINDS.flatMap((k) => items.filter((it) => it.kind === k));

// ── The version of a place ──
//   env        'production', 'staging', 'demo' or 'local'
//   commit     the short commit, or null
//   startedAt  when this process started (ISO)
//   whatsnew   shared/whatsnew.json as parsed (or nothing: no note held)
//   next       the items held that are in no note yet (shared/whatsnew-next)
// → { env, commit, startedAt, state, release, upcoming? }
//   state      'released'   production: it moves only by Promote, which
//                           refuses without a new note, so the newest note
//                           held is the release it runs
//              'candidate'  not production, nothing unreleased: the build is
//                           exactly that release's content; whether Promote
//                           has run cannot be known here, and is not claimed
//              'ahead'      not production, and it holds work in no note
//              'unknown'    no note held at all
//   release    { id, date, fix } of the newest note held, or null
//   upcoming   the unreleased items; never present on production, so a
//              client's server has nothing unreleased to show
export const newestRelease = (whatsnew) => {
  const ids = (Array.isArray(whatsnew?.releases) ? whatsnew.releases : []).map((r) => r?.id).filter((id) => parseId(id));
  if (!ids.length) return null;
  const { id, date, fix } = parseId(ids.sort(compareIds).pop());
  return { id, date, fix };
};
const PLACES = ['production', 'staging', 'demo', 'local'];
export const versionOf = ({ env, commit = null, startedAt = null, whatsnew = null, next = [] } = {}) => {
  const place = PLACES.includes(env) ? env : 'local';
  const release = newestRelease(whatsnew);
  const upcoming = cleanItems(next);
  const state = !release ? 'unknown' : place === 'production' ? 'released' : upcoming.length ? 'ahead' : 'candidate';
  const out = { env: place, commit: commit || null, startedAt: startedAt || null, state, release };
  if (place !== 'production') out.upcoming = upcoming;
  return out;
};

// ── The line's parts, without words ──
// Each surface writes them in its own words (the app:
// web/src/components/FineprintWords.js; the control centre and the front
// page: their own files), but which parts there are is decided once, here.
//   today   'yyyy-mm-dd' where the reader is (a candidate says "Not yet
//           released" until its release day)
// → { state, place, version, build, when, link, newerThan }
//   place      'staging' | 'demo' | 'local', or null on production
//   version    { id, label, commit } when the line names a version
//   build      the commit when it names only the build
//   when       { kind: 'updated' | 'day' | 'due' | 'since', date }
//              updated: the release's date (released); day / due: the
//              release day, reached or still to come (candidate); since:
//              the day this server started this build (ahead)
//   link       { to: 'note', id } | { to: 'next' } | null
//   newerThan  the newest note's id, where a build ahead of it links to
//              that note and not to the unreleased list (the demo)
export const dayOf = (iso) => (/^\d{4}-\d\d-\d\d/.test(String(iso ?? '')) ? String(iso).slice(0, 10) : null);
export const lineOf = (v, today = null) => {
  const out = { state: v?.state || 'none', place: null, version: null, build: null, when: null, link: null, newerThan: null };
  if (!v) return out;
  const r = v.release;
  if (v.state === 'unknown' || !r) { out.state = 'unknown'; out.build = v.commit || null; return out; }
  if (v.env !== 'production') out.place = v.env;
  const version = { id: r.id, label: idLabel(r.id), commit: v.commit || null };
  if (v.state === 'released') {
    return { ...out, version, when: { kind: 'updated', date: r.date }, link: { to: 'note', id: r.id } };
  }
  if (v.state === 'candidate') {
    return { ...out, version, when: { kind: today && today < r.date ? 'due' : 'day', date: r.date }, link: { to: 'note', id: r.id } };
  }
  // Ahead. The demo never links to the unreleased list (FINEPRINT FD4).
  if (v.env === 'demo') return { ...out, build: v.commit || null, newerThan: r.id, link: { to: 'note', id: r.id } };
  const since = dayOf(v.startedAt);
  return { ...out, build: v.commit || null, when: since ? { kind: 'since', date: since } : null, link: { to: 'next' } };
};

// 'Dec 4, 2026', from the date alone (never moved by a time zone).
export const dateWords = (date, locale = 'en-US') => {
  const d = dayOf(date);
  if (!d) return '';
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
};

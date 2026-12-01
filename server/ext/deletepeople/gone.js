// A write that names a deleted person (a phone's queued knock, tag or sign,
// or a queued "new person" with that id) is answered 410, and never brings
// the person back. Only the ids are kept (erased_persons).
export const GONE = 'This person was deleted from the campaign';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Every id a write's input carries, wherever it sits (bounded).
const idsIn = (v, out = new Set(), depth = 0) => {
  if (out.size > 2000 || depth > 6) return out;
  if (typeof v === 'string') { if (v.length === 36 && UUID.test(v)) out.add(v.toLowerCase()); } else if (Array.isArray(v)) for (const x of v) idsIn(x, out, depth + 1);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) idsIn(x, out, depth + 1);
  return out;
};

// What a write names of deleted people.
//   subject   the write is about one (its own id, a person_id): 410
//   input     the write as it may go on: where it named several people (a
//             list of ids, or of rows that each name one), the deleted ones
//             are left out and the rest goes on. A list left empty has
//             nothing to do: that is 410 too.
//   leftOut   how many were left out
// A campaign that never deleted anyone (no settings.peopleDeletedAt) pays nothing.
export const withoutDeleted = async (db, ctx, input) => {
  const same = { subject: false, input, leftOut: 0 };
  if (!ctx.workspace?.settings?.peopleDeletedAt) return same;
  const ids = [...idsIn(input)];
  if (!ids.length) return same;
  const gone = new Set((await db.query('select person_id from erased_persons where workspace_id = $1 and person_id = any($2::uuid[])', [ctx.workspaceId, ids])).rows.map((r) => String(r.person_id).toLowerCase()));
  if (!gone.size) return same;
  const isGone = (v) => typeof v === 'string' && gone.has(v.toLowerCase());
  let subject = false;
  let leftOut = 0;
  // Does this value name a deleted person outside any list of its own?
  const names = (v, depth = 0) => {
    if (depth > 6) return false;
    if (isGone(v)) return true;
    if (Array.isArray(v)) return false;
    if (v && typeof v === 'object') return Object.values(v).some((x) => !Array.isArray(x) && names(x, depth + 1));
    return false;
  };
  const strip = (v, depth = 0) => {
    if (depth > 6) return v;
    if (Array.isArray(v)) {
      const kept = v.filter((x) => !names(x, depth + 1));
      leftOut += v.length - kept.length;
      if (v.length && !kept.length) subject = true;
      return kept.map((x) => strip(x, depth + 1));
    }
    if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(x, depth + 1)]));
    return v;
  };
  if (names(input)) return { subject: true, input, leftOut: 0 };
  const next = strip(input);
  return { subject, input: next, leftOut };
};
export const wasDeleted = async (db, ws, id) => (await db.query('select 1 from erased_persons where workspace_id = $1 and person_id = $2', [ws, id])).rows.length > 0;

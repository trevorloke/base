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

// A campaign that never deleted anyone (no settings.peopleDeletedAt) pays nothing.
export const namesDeleted = async (db, ctx, input) => {
  if (!ctx.workspace?.settings?.peopleDeletedAt) return false;
  const ids = [...idsIn(input)];
  if (!ids.length) return false;
  return (await db.query('select 1 from erased_persons where workspace_id = $1 and person_id = any($2::uuid[]) limit 1', [ctx.workspaceId, ids])).rows.length > 0;
};
export const wasDeleted = async (db, ws, id) => (await db.query('select 1 from erased_persons where workspace_id = $1 and person_id = $2', [ws, id])).rows.length > 0;

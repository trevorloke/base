// A draft's rows, its hash, and the one gate a send goes through.
import { createHash } from 'node:crypto';
import { httpError } from '../../actions/util.js';

const parseJ = (v, d) => { try { return typeof v === 'string' ? JSON.parse(v) : (v ?? d); } catch { return d; } };
// Key order never changes a hash: the same words are the same words.
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`
    : JSON.stringify(v ?? null));
// What an approval is an approval of: the kind, the words and who gets them.
export const hashOf = ({ kind, content, audience, person_id: personId }) =>
  createHash('sha256').update(canon({ kind, content, audience: audience || {}, person_id: personId || null })).digest('hex');

export const shaped = (r) => (r ? { ...r, content: parseJ(r.content, {}), audience: parseJ(r.audience, {}), checks: parseJ(r.checks, []), result: parseJ(r.result, null) } : null);
// As the desk reads it: with whether its approval still stands.
export const shown = (r) => {
  const d = shaped(r);
  return { ...d, approval_stands: d.status === 'approved' && d.decided_hash === d.content_hash };
};

export const loadDraft = async (q, ws, id, { lock = false } = {}) => shaped((await q.query(
  `select d.*, m.name as made_by_name, a.name as decided_by_name, p.name as person_name
     from drafts d left join users m on m.id = d.made_by left join users a on a.id = d.decided_by
     left join persons p on p.id = d.person_id and p.workspace_id = d.workspace_id and p.deleted_at is null
    where d.id = $1 and d.workspace_id = $2${lock ? ' for update of d' : ''}`, [id, ws],
)).rows[0]);
export const listDrafts = async (q, ws, status) => (await q.query(
  `select d.*, m.name as made_by_name, a.name as decided_by_name, p.name as person_name
     from drafts d left join users m on m.id = d.made_by left join users a on a.id = d.decided_by
     left join persons p on p.id = d.person_id and p.workspace_id = d.workspace_id and p.deleted_at is null
    where d.workspace_id = $1 and d.status = $2
    order by d.created_at ${status === 'pending' ? 'asc' : 'desc'} limit 200`, [ws, status],
)).rows;

// THE GATE. The only code that moves a draft to "sending". It claims a
// draft only when a person approved it, and approved the words it holds
// now (the hash they named is the hash of the row). Anything else is
// refused, with why. Two sends of one draft: the first claims it, the
// second finds it gone.
export const claimApproved = async (tx, ws, id) => {
  const d = await loadDraft(tx, ws, id, { lock: true });
  if (!d) throw httpError(404, 'draft not found');
  if (d.status === 'sending' || d.status === 'sent') throw httpError(409, 'This draft has already been sent');
  if (d.status !== 'approved') throw httpError(409, 'This draft has not been approved');
  if (!d.decided_by || !d.decided_at) throw httpError(409, 'This draft has not been approved');
  if (d.decided_hash !== d.content_hash || hashOf(d) !== d.content_hash) throw httpError(409, 'This draft changed after it was approved: it needs a new yes');
  const row = (await tx.query(
    `update drafts set status = 'sending', updated_at = now()
      where id = $1 and workspace_id = $2 and status = 'approved' and decided_hash = content_hash returning id`, [id, ws],
  )).rows[0];
  if (!row) throw httpError(409, 'This draft has not been approved');
  return { ...d, status: 'sending' };
};

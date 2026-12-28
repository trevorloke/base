// The writes on a draft (index.js says the whole of it).
import { z } from 'zod';
import { newId, runAction } from '../../lib/events.js';
import { httpError } from '../../actions/util.js';
import { draftKind, guardAgentDraft } from './kinds.js';
import { claimApproved, hashOf, loadDraft, shown } from './store.js';

const DESK = ['manager', 'treasurer', 'staff'];
const json = z.record(z.string(), z.unknown());
const title = z.string().trim().min(1).max(200);
const OPEN = ['pending', 'approved'];
// As small as what it can hold: a draft is words and who gets them.
const MAX_BYTES = 200_000;
const fits = (v) => Buffer.byteLength(JSON.stringify(v ?? null), 'utf8') <= MAX_BYTES;

// A draft, kept. Everything that makes one comes through here: a person at
// the desk (draft.create), and an agent's run (agent: its name; by: the
// person it ran for). Its kind must be registered and must take its words.
export const makeDraft = async (tx, emit, ws, { kind, title: t, content, audience = {}, personId = null, checks = [], costCents = 0, by, agent = null }) => {
  const k = draftKind(kind);
  if (!k) throw httpError(400, 'That kind of draft can’t be made here yet');
  // What an agent helped write passes the platform's guards first (kinds.js).
  if (agent) {
    const g = await guardAgentDraft(tx, ws, kind, content);
    if (g.wrong) throw httpError(400, g.wrong);
    content = g.content;
  }
  if (!fits(content) || !fits(audience) || !fits(checks)) throw httpError(413, 'That draft is too long');
  const wrong = await k.check(content, audience);
  if (wrong) throw httpError(400, String(wrong));
  if (k.needsPerson && !personId) throw httpError(400, 'Say who it is for');
  if (personId) {
    const p = (await tx.query('select 1 from persons where id = $1 and workspace_id = $2 and deleted_at is null', [personId, ws])).rows[0];
    if (!p) throw httpError(404, 'person not found');
  }
  const id = newId();
  const hash = hashOf({ kind, content, audience, person_id: personId });
  await tx.query(
    `insert into drafts (id, workspace_id, kind, title, content, audience, person_id, checks, cost_cents, content_hash, maker_kind, made_by, agent)
     values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8::jsonb, $9, $10, $11, $12, $13)`,
    [id, ws, kind, t, JSON.stringify(content), JSON.stringify(audience), personId, JSON.stringify(checks), costCents, hash, agent ? 'agent' : 'person', by, agent],
  );
  // The log says a draft was made and by what, never its words.
  emit('draft', id, 'create', { kind, title: t, maker_kind: agent ? 'agent' : 'person', agent, content_hash: hash, cost_cents: costCents });
  return shown(await loadDraft(tx, ws, id));
};

export const actions = {
  'draft.create': {
    roles: DESK,
    input: z.object({
      kind: z.string().max(60), title, content: json, audience: json.default({}),
      person_id: z.uuid().nullish(), cost_cents: z.number().int().min(0).max(100_000_000).default(0),
    }),
    handler: async (tx, ctx, input, emit) => ({
      draft: await makeDraft(tx, emit, ctx.workspaceId, {
        kind: input.kind, title: input.title, content: input.content, audience: input.audience,
        personId: input.person_id || null, costCents: input.cost_cents, by: ctx.user.id,
      }),
    }),
  },

  'draft.edit': {
    roles: DESK,
    input: z.object({ id: z.uuid(), title: title.optional(), content: json.optional(), audience: json.optional() }),
    handler: async (tx, ctx, input, emit) => {
      const d = await loadDraft(tx, ctx.workspaceId, input.id, { lock: true });
      if (!d) throw httpError(404, 'draft not found');
      if (!OPEN.includes(d.status)) throw httpError(409, 'This draft can’t be changed any more');
      const next = { ...d, title: input.title ?? d.title, content: input.content ?? d.content, audience: input.audience ?? d.audience };
      // An agent's draft keeps its guards through every later change.
      if (d.agent) {
        const g = await guardAgentDraft(tx, ctx.workspaceId, d.kind, next.content);
        if (g.wrong) throw httpError(400, g.wrong);
        next.content = g.content;
      }
      if (!fits(next.content) || !fits(next.audience)) throw httpError(413, 'That draft is too long');
      const wrong = await draftKind(d.kind)?.check(next.content, next.audience);
      if (wrong) throw httpError(400, String(wrong));
      const hash = hashOf(next);
      const changed = hash !== d.content_hash;
      // New words: the yes it had was for the old ones.
      await tx.query(
        `update drafts set title = $3, content = $4::jsonb, audience = $5::jsonb, content_hash = $6, updated_at = now()
           ${changed ? ", status = 'pending', decided_by = null, decided_at = null, decided_hash = null, decision_note = null" : ''}
          where id = $1 and workspace_id = $2`,
        [d.id, ctx.workspaceId, next.title, JSON.stringify(next.content), JSON.stringify(next.audience), hash],
      );
      emit('draft', d.id, 'update', { title: next.title, content_hash: hash, ...(changed && d.status === 'approved' ? { approval: 'void' } : {}) });
      return { draft: shown(await loadDraft(tx, ctx.workspaceId, d.id)) };
    },
  },

  'draft.decide': {
    roles: ['manager'],
    input: z.object({ id: z.uuid(), decision: z.enum(['approve', 'decline']), hash: z.string().length(64), note: z.string().trim().max(500).nullish() }),
    handler: async (tx, ctx, input, emit) => {
      // The campaign's own yes: a person signed in as themselves.
      if (ctx.entry) throw httpError(403, 'base.win support can’t approve a draft: a manager of the campaign does');
      if (ctx.candidate) throw httpError(403, 'not for you');
      const d = await loadDraft(tx, ctx.workspaceId, input.id, { lock: true });
      if (!d) throw httpError(404, 'draft not found');
      if (d.status !== 'pending') throw httpError(409, 'This draft is not waiting for a decision');
      if (input.hash !== d.content_hash) throw httpError(409, 'This draft changed since you read it. Read it again, then decide');
      const status = input.decision === 'approve' ? 'approved' : 'declined';
      await tx.query(
        `update drafts set status = $3, decided_by = $4, decided_at = now(), decided_hash = $5, decision_note = $6, updated_at = now()
          where id = $1 and workspace_id = $2`,
        [d.id, ctx.workspaceId, status, ctx.user.id, d.content_hash, input.note || null],
      );
      emit('draft', d.id, 'update', { decision: status, decided_by: ctx.user.id, content_hash: d.content_hash });
      return { draft: shown(await loadDraft(tx, ctx.workspaceId, d.id)) };
    },
  },

  'draft.withdraw': {
    roles: DESK,
    input: z.object({ id: z.uuid() }),
    handler: async (tx, ctx, input, emit) => {
      const d = await loadDraft(tx, ctx.workspaceId, input.id, { lock: true });
      if (!d) throw httpError(404, 'draft not found');
      if (ctx.role !== 'manager' && d.made_by !== ctx.user.id) throw httpError(403, 'Only its maker or a manager can take a draft back');
      if (!OPEN.includes(d.status)) throw httpError(409, 'This draft can’t be taken back any more');
      await tx.query(`update drafts set status = 'withdrawn', updated_at = now() where id = $1 and workspace_id = $2`, [d.id, ctx.workspaceId]);
      emit('draft', d.id, 'update', { status: 'withdrawn' });
      return { draft: shown(await loadDraft(tx, ctx.workspaceId, d.id)) };
    },
  },

  'draft.send': {
    roles: DESK,
    input: z.object({ id: z.uuid() }),
    // The write: the gate claims it, or refuses. Nothing is sent in here.
    handler: async (tx, ctx, input, emit) => {
      const d = await claimApproved(tx, ctx.workspaceId, input.id);
      if (!draftKind(d.kind)) throw httpError(409, 'That kind of draft can’t be sent here');
      emit('draft', d.id, 'update', { status: 'sending', content_hash: d.content_hash, approved_by: d.decided_by });
      return { claimed: d };
    },
    // After it commits: the kind's send, for the draft just claimed, and
    // what it said. A send that throws is a failed draft, never a lost one.
    after: async (db, ctx, result) => {
      const d = result.claimed;
      let res;
      try { res = await draftKind(d.kind).send(db, ctx, d); } catch (e) { res = { ok: false, detail: String(e?.message || e).slice(0, 300) }; }
      const status = res?.ok ? 'sent' : 'failed';
      const detail = res?.detail ? String(res.detail).slice(0, 300) : null;
      const done = await runAction(db, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'draft.sent' }, async (tx, emit) => {
        await tx.query(
          `update drafts set status = $3, sent_at = case when $3 = 'sent' then now() else null end, result = $4::jsonb, updated_at = now()
            where id = $1 and workspace_id = $2 and status = 'sending'`,
          [d.id, ctx.workspaceId, status, JSON.stringify({ ok: Boolean(res?.ok), detail })],
        );
        emit('draft', d.id, 'update', { status, detail });
        return shown(await loadDraft(tx, ctx.workspaceId, d.id));
      });
      return { result: { draft: done.result }, lastSeq: done.lastSeq };
    },
  },
};

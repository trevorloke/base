// The tools every campaign's agents can be given. Each reads or writes
// only the run's own campaign (ctx.workspaceId is in every query), and
// none of them sends, posts, spends or deletes: the one write is a draft,
// which waits in Decide for a manager's yes (ext/drafts).
import { z } from 'zod';
import { runAction } from '../../lib/events.js';
import { makeDraft } from '../drafts/actions.js';
import { registerAgentTool } from './registry.js';

registerAgentTool('person.read', {
  about: 'One person on file, by id: their name and tags.',
  input: z.object({ person_id: z.uuid() }),
  run: async (db, ctx, input) => {
    const p = (await db.query(
      'select id, name, tags from persons where id = $1 and workspace_id = $2 and deleted_at is null',
      [input.person_id, ctx.workspaceId],
    )).rows[0];
    if (!p) throw new Error('person not found');
    return { id: p.id, name: p.name, tags: p.tags ?? [] };
  },
});

registerAgentTool('draft.make', {
  about: 'Write a draft for a manager to approve. Nothing is sent: it waits in Decide.',
  input: z.object({
    kind: z.string().max(60),
    title: z.string().trim().min(1).max(200),
    content: z.record(z.string(), z.unknown()),
    person_id: z.uuid().nullish(),
  }),
  run: async (db, ctx, input) => {
    const out = await runAction(db, { workspaceId: ctx.workspaceId, actorId: ctx.userId, action: 'agent.draft' }, (tx, emit) =>
      makeDraft(tx, emit, ctx.workspaceId, {
        kind: input.kind, title: input.title, content: input.content, personId: input.person_id || null,
        by: ctx.userId, agent: ctx.agent,
      }));
    const d = out.result;
    return { draft_id: d.id, status: d.status };
  },
});

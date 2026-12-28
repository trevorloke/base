// The first kind of draft (ext/drafts): one text to one person, sent only
// after a manager's yes to its words.
//
//   kind 'text.one'   content { body } · the draft's person_id is who gets it
//
// Its send IS text.send (actions.js), run as the person who pressed Send:
// every rule of one text holds at that moment, whatever held when the
// draft was written — the do-not tags, STOP, a never-contact block, quiet
// hours, the campaign named in a first text, one a minute. A rule that
// refuses it makes a failed draft that says why; nothing is half sent.
import { runAction } from '../../lib/events.js';
import { registerDraftKind } from '../drafts/kinds.js';
import { MAX_BODY, hasBlanks } from './rules.js';
import { actions } from './actions.js';

export const TEXT_ONE = 'text.one';

registerDraftKind(TEXT_ONE, {
  label: 'A text to one person',
  needsPerson: true,
  check: (content) => {
    const keys = Object.keys(content || {});
    if (keys.length !== 1 || keys[0] !== 'body' || typeof content.body !== 'string') return 'A text draft is its words and nothing else';
    const body = content.body.trim();
    if (!body) return 'Write a message first';
    if (body.length > MAX_BODY) return `A text is ${MAX_BODY} characters at most`;
    if (hasBlanks(body)) return 'Fill in the {{…}} parts first';
    return null;
  },
  // The campaign's AI disclosure line, as the text's last words (ext/agents/rules.js).
  disclose: (content, line) => {
    const body = String(content?.body || '').trim();
    return body.toLowerCase().endsWith(line.toLowerCase()) ? content : { ...content, body: `${body} ${line}` };
  },
  send: async (db, ctx, draft) => {
    try {
      const out = await runAction(db, { workspaceId: ctx.workspaceId, actorId: ctx.user.id, action: 'text.send' }, (tx, emit) =>
        actions['text.send'].handler(tx, ctx, { person_id: draft.person_id, body: draft.content.body }, emit));
      const m = out.result?.message;
      return m?.status === 'sent' ? { ok: true, detail: 'Sent' } : { ok: false, detail: m?.error || 'Twilio did not take it' };
    } catch (e) {
      // A rule's refusal (it has a status) is the reason, in its own words.
      if (e?.status && e.status < 500) return { ok: false, detail: e.message };
      throw e;
    }
  },
});

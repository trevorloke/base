// The kinds of draft, and what each can do once a person has said yes.
// A kind is registered by the feature that owns the send (a text, an
// email, a post); none is registered here. Until a feature registers one,
// no draft of that kind can be made, so nothing can be sent.
//
//   registerDraftKind(kind, {
//     label,                           'A text to one person'
//     needsPerson,                     true: a draft of this kind is about
//                                      one person on file (its person_id)
//     check(content, audience) → null | 'what is wrong' (before it is kept)
//     send(db, ctx, draft) → { ok, detail? }   called from ONE place: the
//                           after-step of draft.send (actions.js), and only
//                           for a draft claimApproved has just claimed
//     disclose(content, line) → content   optional: the same content
//                           carrying the campaign's AI disclosure line
//                           (see guards below); it must not add it twice
//   })
//
// Guards: rules every draft an agent helped write must pass, whoever
// changes it later. They run where a draft is kept (makeDraft and
// draft.edit, actions.js), so no agent and no screen can skip them.
//   registerDraftGuard(async (q, ws, { kind, content, def }) →
//     { wrong: 'why not' } | { content } | null)
const KINDS = new Map();
const GUARDS = [];
export const registerDraftGuard = (fn) => { GUARDS.push(fn); };
export const guardAgentDraft = async (q, ws, kind, content) => {
  let cur = content;
  for (const g of GUARDS) {
    const r = await g(q, ws, { kind, content: cur, def: KINDS.get(kind) || null });
    if (r?.wrong) return { wrong: String(r.wrong) };
    if (r?.content) cur = r.content;
  }
  return { content: cur };
};
const KIND_RE = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)*$/;

export const registerDraftKind = (kind, def) => {
  if (!KIND_RE.test(kind)) throw new Error(`not a draft kind: ${kind}`);
  if (KINDS.has(kind)) throw new Error(`draft kind registered twice: ${kind}`);
  if (typeof def?.send !== 'function' || typeof def?.check !== 'function' || !def.label) throw new Error(`draft kind ${kind} needs label, check and send`);
  KINDS.set(kind, Object.freeze({ ...def }));
};
export const draftKind = (kind) => KINDS.get(kind) || null;
export const draftKinds = () => [...KINDS.entries()].map(([kind, d]) => ({ kind, label: d.label }));
export const _forgetDraftKindForTest = (kind) => KINDS.delete(kind);

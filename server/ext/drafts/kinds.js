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
//   })
const KINDS = new Map();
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

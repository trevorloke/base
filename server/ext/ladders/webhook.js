// "Send to a web address" — the leaf pieces of that ladder step: the
// campaign's signing secret, what is sent, and the one call that sends it,
// signed. engine.js runs the step.
//
// Which addresses the step may be pointed at, and the sender itself, are
// lib/outhook.js: the address is typed by the desk, so it is treated as
// hostile to the server's own network — https only, never an address inside
// a private network, checked when the step is saved and again each time it
// sends; a redirect is never followed, and only the answer's number is
// read. Those names are handed on from here, so the rest of the ladder
// asks this file as it always has.
//
//   LADDER_WEBHOOK_API_BASE   tests only: a stand-in that receives every
//                             step's message instead (server/test/fake-receiver.js);
//                             no name is looked up while it is set
import { hkdfSync } from 'node:crypto';
import { signPayload } from '../../lib/signature.js';
import { isMoneyTag } from '../../lib/viewer.js';
import { e164 } from '../texting/rules.js';
import { siteSecret } from '../site/tokens.js';
import { TRIGGERS, tagsOf } from './shape.js';
import { preset } from '../../lib/preset.js';
import { lookupProblem as nameProblem, send } from '../../lib/outhook.js';

export {
  HOOK_TIMEOUT_MS, addressProblem, cleanAddress, isPublicAddress, notAnswering, silentUntil,
  _setResolverForTest, _setTimeoutForTest, _silentForTest,
} from '../../lib/outhook.js';

const standIn = () => process.env.LADDER_WEBHOOK_API_BASE;

// When a step is saved: why the name behind this address can't be used — it
// points inside a private network, or there is no such name — or null
// (lib/outhook.js).
export const lookupProblem = (typed) => nameProblem(typed, { standIn: standIn() });

// ── The campaign's signing secret ──
// Made from the server's own secret (the website's: SITE_SECRET, or the one
// base.win keeps), the campaign, and how many times the campaign has made a
// new one (its settings: ladderSecretNo) — so it is never stored, is the
// same every time it is asked for, and "Make a new secret" replaces it at
// once without touching the server's secret, which also signs the links in
// every email already sent. Through HKDF: showing it to the desk says
// nothing about the server's secret, another campaign's, or the one before.
const SECRET_INFO = 'base.win/ladder-webhook/v1';
export const secretNo = (settings) => Math.max(0, Math.floor(Number(settings?.ladderSecretNo) || 0));
// A campaign's secrets by number, with the server's own secret in hand: it
// may come from the database, so this is asked for before a write and the
// answer used inside it.
export const secretsFor = async (workspaceId) => {
  const key = await siteSecret();
  return (n = 0) => `sbw_${Buffer.from(
    hkdfSync('sha256', key, String(workspaceId), n ? `${SECRET_INFO}/${n}` : SECRET_INFO, 32),
  ).toString('hex')}`;
};
export const signingSecret = async (workspaceId, n = 0) => (await secretsFor(workspaceId))(n);

// ── What is sent ──
// Who they are and what started the ladder. An email or a mobile only when
// a ladder email or text could go to it (emailOk, textOk: engine.js); never
// a tag that gives money away, a rating, a note or an address. `text` says
// it in one line (what a chat tool shows); `id` is the same on every try.
// The tag that started the ladder is named there — unless it gives money
// away: then the line says only "Got a tag".
const eventWords = (event, ref) => `${TRIGGERS[event]?.label || event}${event === 'tag' && ref && !isMoneyTag(ref) ? ` · ${ref}` : ''}`;
// In that one line a name is only ever a name: it can come from a website
// form, and a chat tool reads <…> as its own marks (Slack: a link, @channel).
const plain = (name) => String(name || '').replace(/[<>]/g, '');
export const hookBody = ({ id, test = false, event, ref = null, ladder, step, at, campaign, person, emailOk, textOk }) => JSON.stringify({
  id,
  ...(test ? { test: true } : {}),
  event,
  ladder,
  step,
  at,
  campaign,
  text: `${test ? 'Test · ' : ''}${ladder}: ${plain(person.name)} — ${eventWords(event, ref)}`,
  person: {
    id: person.id,
    first_name: person.first_name || null,
    last_name: person.last_name || null,
    email: emailOk ? person.email || null : null,
    phone: textOk ? e164(person.phone) : null,
    postal: person.postal || null,
    tags: tagsOf(person).filter((t) => !isMoneyTag(t)),
  },
});

// "Send a test": the same message, marked `test: true`, about nobody — so
// the other tool can be set up (a Zapier catch hook wants one request
// first) before anyone real reaches the step.
// The made-up phone and postal code are the campaign's own examples where
// its set-up brings any (read when the test is sent), else neutral ones.
const testPerson = () => {
  const ex = preset().examples;
  return {
    id: '00000000-0000-4000-8000-000000000000', name: 'Sam Example', first_name: 'Sam', last_name: 'Example',
    email: 'sam@example.org', phone: ex.phone ?? '555-555-0100', postal: ex.postal ?? 'A1A 1A1', tags: ['test'],
  };
};
export const testBody = (about) => hookBody({
  ...about, test: true, at: new Date().toISOString(), person: testPerson(), emailOk: true, textOk: true,
});

// What an address's answer is noted as — on a run's log, on the event log,
// and in what "Send a test" answers: sent, with the answer's number; or
// failed, with the number or why there was none, and whether it is tried
// again ('will_retry'), never will be ('redirect', 'refused': postHook's
// final answers) or has had its tries ('gave_up').
export const answerEntry = (res, { retry = false, tries = 1 } = {}) => (res.ok ? { result: 'sent', status: res.status } : {
  result: 'failed', reason: retry ? 'will_retry' : !res.final ? 'gave_up' : res.status ? 'redirect' : 'refused',
  ...(res.status ? { status: res.status } : { why: res.why }), tries,
});

// ── Sending ──
// Send `body` to `url`, signed with the campaign's secret, once
// (lib/outhook.js says what comes back: sent with the answer's number, or
// why not, and whether trying again could help). `key` is the same on every
// try of one step, so the other tool can tell a repeat. An address that
// stops answering is left alone for five minutes (silentUntil): whoever
// reaches the step meanwhile isn't called, and waits for the five minutes
// to end with none of their tries used up (engine.js). On the demo nothing
// is sent and no name is looked up: the step is noted "Demo: not sent".
export const postHook = ({ url, body, secret, key, timeoutMs }) => send({
  url,
  body,
  timeoutMs,
  standIn: standIn(),
  // Signed as the call is made, with the time it is made at.
  headers: () => ({
    'Content-Type': 'application/json',
    'User-Agent': 'base.win',
    'Base-Signature': signPayload(body, secret),
    'Idempotency-Key': key,
  }),
});

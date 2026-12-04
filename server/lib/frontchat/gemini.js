// The front page chat's one call to Google Gemini, through Google's Gen AI
// SDK (@google/genai), on the server only. Each question is one streamed
// request: the frozen system instruction (prompt.js), the conversation so
// far as the visitor's browser keeps it, and the new question. No tools, no
// files, no search: the request carries none, so the model can call none.
//
// What the SDK is asked, as its README and types (dist/node/node.d.ts)
// document it:
//   new GoogleGenAI({ apiKey, enterprise: false, httpOptions })
//       the Gemini Developer API with an API key; enterprise: false so no
//       GOOGLE_GENAI_USE_* setting on the server can move it elsewhere.
//       httpOptions.timeout (ms) and httpOptions.retryOptions.attempts: 1
//       (no retries: the visitor is waiting, and each retry costs).
//   ai.models.generateContentStream({ model, contents, config })
//       → an async generator of GenerateContentResponse chunks.
//   config: systemInstruction, temperature, maxOutputTokens, candidateCount,
//       abortSignal (stops the request when the visitor leaves).
//   chunk.text                 the chunk's text (thought parts left out)
//   chunk.candidates[0].finishReason   FinishReason: STOP, MAX_TOKENS,
//       SAFETY, RECITATION, BLOCKLIST, PROHIBITED_CONTENT, SPII, LANGUAGE …
//   chunk.promptFeedback.blockReason   the question itself was blocked
//   chunk.usageMetadata        candidatesTokenCount, thoughtsTokenCount …
//   ApiError (status)          what the API refused, with its HTTP status
import { ApiError, GoogleGenAI } from '@google/genai';
import { SYSTEM_INSTRUCTION } from './prompt.js';

const TIMEOUT_MS = 30_000;
const TEMPERATURE = 0.2;

// The SDK's client, made once per key; tests hand in their own.
export const clientOptions = (apiKey) => ({
  apiKey,
  enterprise: false,
  httpOptions: { timeout: TIMEOUT_MS, retryOptions: { attempts: 1 } },
});
const realClient = (apiKey) => new GoogleGenAI(clientOptions(apiKey));
let makeClient = realClient;
let client = null;
let clientKey = null;
const clientFor = (apiKey) => {
  if (!client || clientKey !== apiKey) { client = makeClient(apiKey); clientKey = apiKey; }
  return client;
};
export const _setClientFactoryForTest = (fn) => { makeClient = fn || realClient; client = null; clientKey = null; };

// The request's config: the same system instruction every time.
export const requestConfig = ({ maxOutputTokens, signal }) => ({
  systemInstruction: SYSTEM_INSTRUCTION,
  temperature: TEMPERATURE,
  candidateCount: 1,
  maxOutputTokens,
  ...(signal ? { abortSignal: signal } : {}),
});

// The conversation as Gemini takes it: { role: 'user' | 'model', parts }.
export const contentsOf = (turns) => turns.map((t) => ({ role: t.role === 'model' ? 'model' : 'user', parts: [{ text: t.text }] }));

// Finish reasons that end an answer normally.
const ENDS = Object.freeze({ STOP: 'stop', MAX_TOKENS: 'length' });

// One question, streamed. Yields { type: 'text', text } as the answer
// comes, then one { type: 'end', finish, usage }, where finish is
//   'stop'     the answer is whole
//   'length'   it reached the ceiling on one answer
//   'blocked'  Gemini blocked the question or the answer (a safety rule,
//              recitation, a block list, a language it won't answer in, or
//              any other reason it gives); what came before is withdrawn
//   'empty'    it ended with nothing said (also when the ceiling was
//              reached before any words: thinking can use it all)
// An error the SDK throws is thrown on to the caller (see errorKind).
export async function* streamAnswer({ apiKey, model, turns, maxOutputTokens, signal }) {
  const ai = clientFor(apiKey);
  const stream = await ai.models.generateContentStream({
    model,
    contents: contentsOf(turns),
    config: requestConfig({ maxOutputTokens, signal }),
  });
  let usage = null;
  let finish = null;
  let said = false;
  for await (const chunk of stream) {
    if (chunk?.usageMetadata) usage = chunk.usageMetadata;
    if (chunk?.promptFeedback?.blockReason) { finish = 'blocked'; break; }
    const reason = chunk?.candidates?.[0]?.finishReason;
    // A chunk's text, read only when it ends normally or not yet at all: a
    // blocked chunk's words are not shown.
    if (!reason || ENDS[reason]) {
      const text = typeof chunk?.text === 'string' ? chunk.text : '';
      if (text) { said = true; yield { type: 'text', text }; }
    }
    if (reason && reason !== 'FINISH_REASON_UNSPECIFIED') {
      finish = ENDS[reason] || 'blocked';
      if (finish === 'blocked') break;
    }
  }
  if (!finish) finish = 'stop';
  if (!said && finish !== 'blocked') finish = 'empty';
  yield { type: 'end', finish, usage };
}

// An error, as a word for the log and the visitor: never its message (it
// may echo what was asked).
//   'aborted'   the visitor left (the caller's own signal was aborted)
//   'refused'   the API said no (400, 401, 403, 404: a bad key or model)
//   'busy'      the API's own limit (429) or it is down (5xx)
//   'timeout'   no whole answer in time: the SDK's httpOptions.timeout stays
//               armed while the stream is read, and when it fires the error
//               is an AbortError, so any abort the caller did not ask for is
//               a timeout
//   'failed'    anything else
export const errorKind = (e, signal) => {
  if (signal?.aborted) return 'aborted';
  if (e instanceof ApiError || Number.isInteger(e?.status)) {
    const s = Number(e.status);
    if (s === 429 || s >= 500) return 'busy';
    if (s >= 400) return 'refused';
  }
  if (e?.name === 'AbortError' || /timeout|timed out/i.test(String(e?.name || ''))) return 'timeout';
  return 'failed';
};
export const statusOf = (e) => (Number.isInteger(e?.status) ? e.status : null);

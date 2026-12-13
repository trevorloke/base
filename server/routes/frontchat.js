// /api/front-chat: the "Ask a question" chat on the public front page
// (apps/front/index.html, https://base.win), answered by Google Gemini from
// the website's own words (lib/frontchat/). Off unless FRONT_CHAT=on, a
// GEMINI_API_KEY and a GEMINI_MODEL are all set, and only on base.win's own
// servers (lib/frontchat/limits.js chatState). Off, GET / answers
// { on: false } (200, so the front page's one question at load is no error
// in a visitor's console), every other address "not found", and the front
// page shows no chat.
//
//   GET   /    { on: true, turns, questionMax }: the page shows its button;
//              { on: false } while the chat is off: it shows none
//   POST  /    { messages: [{ role: 'user' | 'model', text }, …] }, the
//              last one the new question → a stream of server-sent events:
//                event: text  data: {"text":"…"}         part of the answer
//                event: done  data: {"finish":"stop"}    stop | length |
//                                                        blocked | empty
//                event: error data: {"message":"…"}      it could not answer
//   OPTIONS /  the browser's check before a POST from the website
//
// Asked from the website's own addresses only (Origin), with no cookies.
// The conversation is kept in the visitor's browser and sent back each
// turn; the server keeps none of it. Nothing a visitor writes, and no
// answer, is logged or stored: the log gets counts only.
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { clientIp } from '../lib/guard.js';
import { addressKey, chatSettings, chatState, doneQuestion, keyOf, modelOf, originAllowed, QUESTION_MAX, ANSWER_MAX, takeQuestion, today, tokensOf } from '../lib/frontchat/limits.js';
import { errorKind, statusOf, streamAnswer } from '../lib/frontchat/gemini.js';
import { BOOK_URL, EMAIL, FALLBACK_TEXT } from '../lib/frontchat/prompt.js';

const NEXT = `book a call (${BOOK_URL}) or email ${EMAIL}`;
export const SAY = Object.freeze({
  address: `That's all the questions I can take from you today. To ask more, ${NEXT}.`,
  minute: 'One moment, please: that was a lot of questions in a minute. Try again shortly.',
  busy: 'One question at a time, please: the last answer is still coming.',
  day: `The chat has had all the questions it can take today. Please ${NEXT}.`,
  turns: `That's as long as one conversation can go. Start a new one, or ${NEXT}.`,
  providerBusy: `Lots of questions right now. Please try again in a minute, or ${NEXT}.`,
  failed: `Sorry, something went wrong. Please try again, or ${NEXT}.`,
  blocked: FALLBACK_TEXT,
});

const cors = (c) => {
  const origin = c.req.header('origin');
  if (!originAllowed(origin)) return false;
  c.header('Access-Control-Allow-Origin', origin);
  c.header('Vary', 'Origin');
  return true;
};

// The conversation as sent, checked: → { turns } or { status, error }.
export const readConversation = (body, settings = chatSettings()) => {
  const list = body?.messages;
  if (!Array.isArray(list) || !list.length) return { status: 400, error: 'no question' };
  if (list.length > settings.turns * 2 - 1) return { status: 400, error: 'too long', say: SAY.turns };
  const turns = [];
  for (let i = 0; i < list.length; i += 1) {
    const m = list[i];
    const role = i % 2 === 0 ? 'user' : 'model';
    if (!m || m.role !== role || typeof m.text !== 'string') return { status: 400, error: 'not a conversation' };
    const text = m.text.trim();
    if (!text) return { status: 400, error: 'an empty message' };
    if (role === 'user' && text.length > QUESTION_MAX) return { status: 413, error: `a question is at most ${QUESTION_MAX} characters` };
    if (role === 'model' && text.length > ANSWER_MAX) return { status: 413, error: 'an earlier answer is too long' };
    turns.push({ role, text });
  }
  if (turns.at(-1).role !== 'user') return { status: 400, error: 'no question' };
  return { turns };
};

const log = (what, extra = {}) => {
  const t = today();
  const bits = Object.entries(extra).filter(([, v]) => v != null).map(([k, v]) => `${k}=${v}`);
  console.log(`front chat: ${what}${bits.length ? ` ${bits.join(' ')}` : ''} (today: ${t.questions} questions, ${t.tokens} output tokens)`);
};

const app = new Hono();

app.use('*', async (c, next) => {
  // Off: the page's question "is it on?" is answered no, plainly (200);
  // anything else is not found. Both told to the website's own pages with
  // its Origin allowed, so their browser notes an answer and not a blocked
  // request.
  if (!chatState().on) {
    cors(c);
    if (c.req.method === 'GET' && /\/front-chat\/?$/.test(c.req.path)) return c.json({ on: false }, 200, { 'Cache-Control': 'no-store' });
    return c.json({ error: 'not found' }, 404, { 'Cache-Control': 'no-store' });
  }
  c.header('Cache-Control', 'no-store');
  return next();
});

app.options('/', (c) => {
  if (!cors(c)) return c.body(null, 403);
  c.header('Access-Control-Allow-Methods', 'GET, POST');
  c.header('Access-Control-Allow-Headers', 'Content-Type');
  c.header('Access-Control-Max-Age', '600');
  return c.body(null, 204);
});

app.get('/', (c) => {
  if (!cors(c)) return c.json({ error: 'not from the website' }, 403);
  const s = chatSettings();
  return c.json({ on: true, turns: s.turns, questionMax: QUESTION_MAX });
});

app.post('/', async (c) => {
  if (!cors(c)) return c.json({ error: 'not from the website' }, 403);
  if (!/^application\/json\b/i.test(c.req.header('content-type') || '')) return c.json({ error: 'send JSON (Content-Type: application/json)' }, 415);
  const settings = chatSettings();
  const body = await c.req.json().catch(() => null);
  const read = readConversation(body, settings);
  if (read.error) return c.json({ error: read.error, ...(read.say ? { say: read.say } : {}) }, read.status);

  const address = addressKey(clientIp(c));
  const stop = takeQuestion(address, settings);
  if (stop) {
    log(`refused (${stop})`);
    const daily = stop === 'day' || stop === 'tokens';
    return c.json({ error: stop, say: daily ? SAY.day : SAY[stop] }, daily ? 503 : 429);
  }

  const controller = new AbortController();
  const leave = () => controller.abort();
  c.req.raw.signal?.addEventListener?.('abort', leave);
  c.header('X-Accel-Buffering', 'no');
  return streamSSE(c, async (stream) => {
    stream.onAbort(leave);
    let usage = null;
    let finish = null;
    let failed = null;
    try {
      for await (const ev of streamAnswer({
        apiKey: keyOf(), model: modelOf(), turns: read.turns, maxOutputTokens: settings.maxOutputTokens, signal: controller.signal,
      })) {
        if (controller.signal.aborted) break;
        if (ev.type === 'text') await stream.writeSSE({ event: 'text', data: JSON.stringify({ text: ev.text }) });
        else if (ev.type === 'end') { usage = ev.usage; finish = ev.finish; }
      }
      if (!controller.signal.aborted && finish) {
        await stream.writeSSE({ event: 'done', data: JSON.stringify({ finish, ...(finish === 'blocked' || finish === 'empty' ? { say: SAY.blocked } : {}) }) });
      }
    } catch (e) {
      failed = { kind: errorKind(e, controller.signal), status: statusOf(e) };
      if (failed.kind !== 'aborted') {
        await stream.writeSSE({ event: 'error', data: JSON.stringify({ message: failed.kind === 'busy' ? SAY.providerBusy : SAY.failed }) }).catch(() => {});
      }
    } finally {
      // With no usage, the answer is counted at the ceiling on one answer
      // (the visitor left, it timed out, or the stream broke: Gemini may
      // have written it all the same), unless the API said no before
      // answering (refused or busy).
      const declined = failed?.kind === 'refused' || failed?.kind === 'busy';
      const used = usage ? tokensOf(usage) : (declined ? 0 : settings.maxOutputTokens);
      doneQuestion(address, used);
      if (failed) log(`error (${failed.kind})`, { status: failed.status });
      else log(controller.signal.aborted ? 'left' : `answered (${finish})`, { in: usage?.promptTokenCount ?? null, out: used });
    }
  });
});

export default app;

// A stand-in for the Anthropic API in tests: it answers POST /v1/messages
// with the next answer of a script, and keeps every request it was sent.
//
//   const fake = await startFakeAnthropic();
//   Object.assign(process.env, fake.env);      // ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL
//   fake.script([toolUse('person__read', {...}), text('Done')]);
//   fake.requests   every body it was sent, in order
import { createServer } from 'node:http';

let n = 0;
const usage = (u = {}) => ({ input_tokens: 1000, output_tokens: 200, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...u });
const message = (content, stop_reason, extra = {}) => ({
  id: `msg_test_${n += 1}`, type: 'message', role: 'assistant', model: 'claude-opus-5-6', content, stop_reason, stop_sequence: null, usage: usage(extra.usage), ...(extra.model ? { model: extra.model } : {}),
});
export const toolUse = (name, input, extra) => message([{ type: 'tool_use', id: `toolu_test_${n += 1}`, name, input }], 'tool_use', extra);
export const toolUses = (calls, extra) => message(calls.map(([name, input]) => ({ type: 'tool_use', id: `toolu_test_${n += 1}`, name, input })), 'tool_use', extra);
export const text = (words, extra) => message([{ type: 'text', text: words }], 'end_turn', extra);
export const refusal = (extra) => message([], 'refusal', extra);

export const startFakeAnthropic = async ({ key = 'sk-ant-test-key' } = {}) => {
  const requests = [];
  const headers = [];
  let answers = [];
  let status = null;
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) return send(404, { type: 'error', error: { type: 'not_found_error', message: 'not found' } });
      // The SDK sends the key as a bearer token; older ones as x-api-key.
      if (req.headers['x-api-key'] !== key && req.headers.authorization !== `Bearer ${key}`) return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
      requests.push(JSON.parse(raw || '{}'));
      headers.push(req.headers);
      if (status) return send(status, { type: 'error', error: { type: 'api_error', message: 'the stand-in was told to fail' } });
      const next = answers.shift();
      if (!next) return send(400, { type: 'error', error: { type: 'invalid_request_error', message: 'the script has no more answers' } });
      return send(200, next);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, requests, headers,
    env: { ANTHROPIC_API_KEY: key, ANTHROPIC_BASE_URL: url },
    script: (list) => { answers = [...list]; },
    fail: (code) => { status = code; },
    reset: () => { requests.length = 0; headers.length = 0; answers = []; status = null; },
    close: () => new Promise((r) => server.close(r)),
  };
};

// A stand-in for Twilio's REST API, so texting and calling tests run with no
// account and no network — built like fake-mail.js. Point base.win at it with
// TWILIO_API_BASE = fake.url (fake.env has every setting a test needs). It
// answers the calls base.win makes, keeps what was asked, and posts Twilio's
// callbacks signed exactly as Twilio signs them.
//
//   const fake = await startFakeTwilio({ deliver })
//     deliver(path, form, headers) → { status, body } posts one callback to
//     the app (in-process tests use app.request); without it callbacks go to
//     the callback's own address with fetch.
//
// What it answers (what base.win calls):
//   POST /2010-04-01/Accounts/:sid/Messages.json   201 { sid: 'SM…', status: 'queued' }
//   POST /2010-04-01/Accounts/:sid/Calls.json      201 { sid: 'CA…', status: 'queued' }
//   GET  /2010-04-01/Accounts/:sid/IncomingPhoneNumbers.json?PhoneNumber=
//   Any call with another account SID or token answers 401, as Twilio does.
// For tests:
//   texts · calls        what was taken: { sid, to, from, body, form, auth }
//   requests             every request: { method, path, kind, form, auth }
//   fail(status | false, { code, message })   sends answer that refusal
//   hang(true | false)   sends never answer (until the request gives up)
//   numbers(list)        the numbers on the account: [{ phone_number, sms_url }]
//   signed(url, form)    the X-Twilio-Signature Twilio would put on that post
//   status(sid, state)   Twilio's delivery or call report for one it took,
//                        signed and posted to the StatusCallback it was given
//   reset()              forget what was taken and any fail or hang
import http from 'node:http';
import { twilioSignature } from '../ext/texting/twilio.js';

export const startFakeTwilio = async ({
  port = 0, accountSid = 'ACfake0000000000000000000000000000', token = 'fake-twilio-token',
  from = '+16045550100', deliver = null,
} = {}) => {
  let n = 0;
  const next = (p) => `${p}fake${(++n).toString().padStart(6, '0')}`;
  const texts = [];
  const calls = [];
  const requests = [];
  let failWith = false;
  let failBody = {};
  let hanging = false;
  let numberList = [{ phone_number: from, sms_url: '' }];
  const wantAuth = `Basic ${Buffer.from(`${accountSid}:${token}`).toString('base64')}`;

  const signed = (url, form) => twilioSignature(token, url, new URLSearchParams(form));
  const post = async (url, form) => {
    const headers = { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signed(url, form) };
    if (deliver) return deliver(url, form, headers);
    const r = await fetch(url, { method: 'POST', headers, body: new URLSearchParams(form).toString() });
    return { status: r.status, body: await r.text() };
  };

  const json = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://fake');
      const m = /^\/2010-04-01\/Accounts\/([^/]+)\/(Messages|Calls|IncomingPhoneNumbers)\.json$/.exec(u.pathname);
      const form = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf-8')));
      const auth = req.headers.authorization || '';
      const kind = !m ? 'other' : m[2] === 'Messages' ? 'sms' : m[2] === 'Calls' ? 'call' : 'numbers';
      requests.push({ method: req.method, path: u.pathname + u.search, kind, form, auth });
      if (!m) return json(res, 404, { code: 20404, message: 'The requested resource was not found', status: 404 });
      if (decodeURIComponent(m[1]) !== accountSid || auth !== wantAuth) {
        return json(res, 401, { code: 20003, message: 'Authenticate', status: 401 });
      }
      if (kind === 'numbers') {
        if (req.method !== 'GET') return json(res, 405, { code: 20004, message: 'Method not allowed', status: 405 });
        const want = u.searchParams.get('PhoneNumber');
        return json(res, 200, { incoming_phone_numbers: numberList.filter((x) => !want || x.phone_number === want) });
      }
      if (req.method !== 'POST') return json(res, 405, { code: 20004, message: 'Method not allowed', status: 405 });
      if (hanging) return undefined;
      if (failWith) return json(res, failWith, { status: failWith, ...failBody });
      if (!form.To) return json(res, 400, { code: 21604, message: "A 'To' phone number is required.", status: 400 });
      if (!form.From) return json(res, 400, { code: 21603, message: "A 'From' phone number is required.", status: 400 });
      if (kind === 'sms' && !form.Body) return json(res, 400, { code: 21602, message: 'Message body is required.', status: 400 });
      if (kind === 'call' && !form.Url) return json(res, 400, { code: 21205, message: 'Url parameter is required.', status: 400 });
      const sid = next(kind === 'sms' ? 'SM' : 'CA');
      (kind === 'sms' ? texts : calls).push({ sid, to: form.To, from: form.From, body: form.Body ?? null, form, auth });
      return json(res, 201, { sid, status: 'queued', to: form.To, from: form.From });
    });
  });
  await new Promise((resolve) => { server.listen(port, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}`;

  return {
    url, accountSid, token, from, texts, calls, requests, signed,
    // Every setting that points base.win at this stand-in.
    env: { TWILIO_ACCOUNT_SID: accountSid, TWILIO_AUTH_TOKEN: token, TWILIO_FROM: from, TWILIO_API_BASE: url },
    fail: (status, body = {}) => { failWith = status || false; failBody = body; },
    hang: (on = true) => { hanging = Boolean(on); },
    numbers: (list) => { numberList = list; },
    status: async (sid, state, extra = {}) => {
      const text = texts.find((t) => t.sid === sid);
      const call = calls.find((c) => c.sid === sid);
      const took = text || call;
      if (!took) throw new Error(`fake Twilio never took ${sid}`);
      if (!took.form.StatusCallback) throw new Error(`${sid} was sent with no StatusCallback`);
      const form = text
        ? { MessageSid: sid, MessageStatus: state, To: took.to, From: took.from, ...extra }
        : { CallSid: sid, CallStatus: state, To: took.to, From: took.from, ...extra };
      return post(took.form.StatusCallback, form);
    },
    reset: () => { texts.length = 0; calls.length = 0; requests.length = 0; failWith = false; failBody = {}; hanging = false; },
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }),
  };
};

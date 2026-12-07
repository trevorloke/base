// Standard Webhooks signing (server/lib/standardwebhooks.js): the three
// headers, one signature per secret, the five-minute window and the whsec_
// secret, held against two published vectors (Svix's, the one the Resend
// check has always used, and the one in the Standard Webhooks reference
// libraries' own tests) with node:crypto alone. Nothing sends with it yet;
// Resend's delivery events are checked through it (mail-providers.test.js,
// and the last test here).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { TOLERANCE_S, secretFromBytes, sign, verify } from '../lib/standardwebhooks.js';
import resend, { signPayload } from '../lib/mail/resend.js';

// https://docs.svix.com/receiving/verifying-payloads/how-manual
const SVIX = {
  secret: 'whsec_plJ3nmyCDGBKInavdOK15jsl',
  raw: Buffer.from('{"event_type":"ping","data":{"success":true}}'),
  id: 'msg_loFOjxBNrRLzqYUf',
  t: 1731705121,
  signature: 'v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=',
};
// https://github.com/standard-webhooks/standard-webhooks (the libraries' tests)
const REFERENCE = {
  secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
  raw: '{"test": 2432232314}',
  id: 'msg_p5jXN8AQM9LWM0D4loKWxJek',
  t: 1614265330,
  signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
};
const given = (v, over = {}) => ({ id: v.id, timestamp: String(v.t), signature: v.signature, ...over });
const at = (v, plus = 60) => ({ nowS: v.t + plus });
const whsec = (words) => `whsec_${Buffer.from(words).toString('base64')}`;

test('the published vectors: checked, and signed the same way, under the standard header names', () => {
  for (const v of [SVIX, REFERENCE]) {
    assert.deepEqual(verify(v.raw, given(v), [v.secret], at(v)), { ok: true, t: v.t });
    assert.deepEqual(sign(v.raw, [v.secret], { id: v.id, t: v.t }), {
      'webhook-id': v.id, 'webhook-timestamp': String(v.t), 'webhook-signature': v.signature,
    });
    // The same bytes as a string or as a buffer; one secret alone or in a list.
    assert.equal(verify(v.raw.toString(), given(v), v.secret, at(v)).ok, true);
    assert.equal(verify(new Uint8Array(Buffer.from(v.raw)), given(v), [v.secret], at(v)).ok, true);
    assert.equal(sign(Buffer.from(v.raw), v.secret, { id: v.id, t: v.t })['webhook-signature'], v.signature);
  }
});

test('what is signed is "<id>.<timestamp>.<body>", with the secret’s bytes, in base64', () => {
  const secret = whsec('a-secret-of-twenty-four-b');
  const raw = '{"type":"person.created","data":{"id":"p1"}}';
  const h = sign(raw, secret, { id: 'msg_1', t: 1800000000 });
  const want = createHmac('sha256', Buffer.from('a-secret-of-twenty-four-b')).update(`msg_1.1800000000.${raw}`).digest('base64');
  assert.equal(h['webhook-signature'], `v1,${want}`);
  assert.deepEqual(Object.keys(h), ['webhook-id', 'webhook-timestamp', 'webhook-signature'], 'the three headers and nothing else');
  // No time given: now, in whole seconds — so a retry is signed afresh under the same id.
  const before = Math.floor(Date.now() / 1000);
  const now = sign(raw, secret, { id: 'msg_1' });
  assert.match(now['webhook-timestamp'], /^\d{10}$/);
  assert.ok(Number(now['webhook-timestamp']) >= before && Number(now['webhook-timestamp']) <= before + 2);
  assert.equal(verify(raw, { id: 'msg_1', timestamp: now['webhook-timestamp'], signature: now['webhook-signature'] }, secret).ok, true, 'and checked against the clock');
});

test('two secrets give two signatures, and either one checks: a secret can be rolled', () => {
  const older = whsec('the-secret-in-use-until-now');
  const newer = whsec('the-secret-that-replaces-it');
  const raw = '{"type":"person.created"}';
  const h = sign(raw, [newer, older], { id: 'msg_roll', t: 1800000000 });
  const sigs = h['webhook-signature'].split(' ');
  assert.equal(sigs.length, 2);
  assert.ok(sigs.every((s) => /^v1,[A-Za-z0-9+/]{43}=$/.test(s)), 'each a v1 signature, a space between');
  assert.notEqual(sigs[0], sigs[1]);
  assert.equal(sigs[0], sign(raw, newer, { id: 'msg_roll', t: 1800000000 })['webhook-signature'], 'in the order the secrets were given');
  assert.equal(sigs[1], sign(raw, older, { id: 'msg_roll', t: 1800000000 })['webhook-signature']);
  const sent = { id: h['webhook-id'], timestamp: h['webhook-timestamp'], signature: h['webhook-signature'] };
  const now = { nowS: 1800000000 };
  assert.equal(verify(raw, sent, [older], now).ok, true, 'a receiver still holding the old one');
  assert.equal(verify(raw, sent, [newer], now).ok, true, 'a receiver that has the new one');
  assert.equal(verify(raw, sent, [whsec('a-secret-nobody-was-given'), older], now).ok, true, 'a receiver holding several');
  assert.deepEqual(verify(raw, sent, [whsec('a-secret-nobody-was-given')], now), { ok: false, why: 'signature doesn’t match' });
  // Either signature alone is enough, among others that mean nothing here.
  assert.equal(verify(raw, { ...sent, signature: sigs[1] }, [older], now).ok, true);
  assert.equal(verify(raw, { ...sent, signature: `v1,AAAA v2,zzz v1a,abc ${sigs[0]}` }, [newer], now).ok, true);
  assert.equal(verify(raw, { ...sent, signature: sigs[0] }, [older], now).ok, false, 'signed with the other secret only');
});

test('a changed body, a wrong id and a time more than five minutes off are refused', () => {
  const v = SVIX;
  assert.equal(TOLERANCE_S, 300);
  const no = { ok: false, why: 'signature doesn’t match' };
  assert.deepEqual(verify(Buffer.from('{"event_type":"ping","data":{"success":false}}'), given(v), [v.secret], at(v)), no, 'other bytes');
  assert.deepEqual(verify(Buffer.concat([v.raw, Buffer.from(' ')]), given(v), [v.secret], at(v)), no, 'one byte more');
  assert.deepEqual(verify(v.raw, given(v, { id: 'msg_other' }), [v.secret], at(v)), no, 'another id');
  assert.deepEqual(verify(v.raw, given(v, { timestamp: String(v.t + 1) }), [v.secret], at(v)), no, 'another time than the one signed');
  assert.deepEqual(verify(v.raw, given(v), [whsec('another-secret-altogether')], at(v)), no);
  assert.deepEqual(verify(v.raw, given(v, { signature: 'v1,AAAAW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=' }), [v.secret], at(v)), no);
  assert.deepEqual(verify(v.raw, given(v, { signature: 'v1,rAvf' }), [v.secret], at(v)), no, 'a short signature is refused, not an error');
  // The window, either way: a captured delivery can't be replayed later.
  const old = { ok: false, why: 'too old (or the server clock is wrong)' };
  assert.equal(verify(v.raw, given(v), [v.secret], at(v, 300)).ok, true, 'five minutes exactly');
  assert.deepEqual(verify(v.raw, given(v), [v.secret], at(v, 301)), old);
  assert.equal(verify(v.raw, given(v), [v.secret], at(v, -300)).ok, true);
  assert.deepEqual(verify(v.raw, given(v), [v.secret], at(v, -301)), old, 'nor one from the future');
  assert.deepEqual(verify(v.raw, given(v), [v.secret]), old, 'against the clock: years old');
  assert.equal(verify(v.raw, given(v), [v.secret], { nowS: v.t + 3000, toleranceS: 3600 }).ok, true, 'a wider window when the caller asks');
  // Something missing: each named, none an error.
  assert.deepEqual(verify(v.raw, given(v), [], at(v)), { ok: false, why: 'no webhook secret is set' });
  assert.deepEqual(verify(v.raw, given(v), undefined, at(v)), { ok: false, why: 'no webhook secret is set' });
  assert.deepEqual(verify(v.raw, given(v, { id: '' }), [v.secret], at(v)), { ok: false, why: 'no id' });
  assert.deepEqual(verify(v.raw, given(v, { id: null }), [v.secret], at(v)), { ok: false, why: 'no id' });
  for (const timestamp of [null, '', 'soon', '-5', '1731705121.5', '1731705121000000']) {
    assert.deepEqual(verify(v.raw, given(v, { timestamp }), [v.secret], at(v)), { ok: false, why: 'no timestamp' }, String(timestamp));
  }
  for (const signature of [null, '', 'rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=', 'v2,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=']) {
    assert.deepEqual(verify(v.raw, given(v, { signature }), [v.secret], at(v)), { ok: false, why: 'no v1 signature' }, String(signature));
  }
  assert.deepEqual(verify(v.raw, undefined, [v.secret], at(v)), { ok: false, why: 'no id' }, 'no headers at all');
});

test('a whsec_ secret from bytes: base64 after the prefix, 24 to 64 bytes, and it signs', () => {
  const bytes = Buffer.from('0123456789abcdefghijklmnopqrstuv');
  assert.equal(secretFromBytes(bytes), 'whsec_MDEyMzQ1Njc4OWFiY2RlZmdoaWprbG1ub3BxcnN0dXY=');
  assert.equal(secretFromBytes(new Uint8Array(bytes)), secretFromBytes(bytes), 'any bytes, however they are held');
  const made = secretFromBytes(randomBytes(32));
  assert.match(made, /^whsec_[A-Za-z0-9+/]{43}=$/);
  const h = sign('{}', made, { id: 'msg_made', t: 1800000000 });
  assert.equal(verify('{}', { id: 'msg_made', timestamp: '1800000000', signature: h['webhook-signature'] }, [made], { nowS: 1800000000 }).ok, true);
  assert.equal(secretFromBytes(randomBytes(24)).length, 6 + 32);
  assert.equal(secretFromBytes(randomBytes(64)).length, 6 + 88);
  for (const bad of [randomBytes(23), randomBytes(65), Buffer.alloc(0), 'MDEyMzQ1Njc4OWFiY2RlZmdoaWprbG1ub3BxcnN0dXY=', null, undefined, [1, 2, 3]]) {
    assert.throws(() => secretFromBytes(bad), /24 to 64 bytes/);
  }
});

test('nothing is signed without an id, a whole-second time and a secret with bytes in it', () => {
  const secret = whsec('a-secret-of-twenty-four-b');
  for (const id of [undefined, null, '', 7, 'two words', 'a\nb']) assert.throws(() => sign('{}', secret, { id, t: 1800000000 }), /needs an id/, String(id));
  assert.throws(() => sign('{}', secret), /needs an id/);
  for (const t of [null, '', 'now', -1, 1.5, 1800000000000000]) assert.throws(() => sign('{}', secret, { id: 'msg_1', t }), /whole seconds/, String(t));
  for (const none of [undefined, null, '', [], ['whsec_'], [secret, '']]) assert.throws(() => sign('{}', none, { id: 'msg_1', t: 1800000000 }), /needs a secret/);
  // …and a secret with no bytes in it is never checked against.
  const forged = `v1,${createHmac('sha256', Buffer.alloc(0)).update('msg_1.1800000000.{}').digest('base64')}`;
  const sent = { id: 'msg_1', timestamp: '1800000000', signature: forged };
  assert.deepEqual(verify('{}', sent, ['whsec_'], { nowS: 1800000000 }), { ok: false, why: 'no webhook secret is set' });
  assert.deepEqual(verify('{}', sent, ['', secret], { nowS: 1800000000 }), { ok: false, why: 'signature doesn’t match' });
});

test('a body is text or bytes, a secret is text, an id is plain: nothing else is guessed at', () => {
  const secret = whsec('a-secret-of-twenty-four-b');
  const opts = { id: 'msg_1', t: 1800000000 };
  const now = { nowS: 1800000000 };
  const macOf = (key, body) => `v1,${createHmac('sha256', key).update(`msg_1.1800000000.${body}`).digest('base64')}`;
  // A body that is neither: never signed as the words it would make as text.
  for (const body of [undefined, null, { type: 'person.created' }, 7, true, ['{}'], new TextEncoder().encode('{}').buffer]) {
    assert.throws(() => sign(body, secret, opts), /needs its body/, String(body));
    const sent = { id: 'msg_1', timestamp: '1800000000', signature: macOf(Buffer.from('a-secret-of-twenty-four-b'), String(body)) };
    assert.deepEqual(verify(body, sent, secret, now), { ok: false, why: 'no body' }, String(body));
  }
  // An empty body is a body.
  assert.equal(sign('', secret, opts)['webhook-signature'], macOf(Buffer.from('a-secret-of-twenty-four-b'), ''));
  assert.equal(verify(Buffer.alloc(0), { id: 'msg_1', timestamp: '1800000000', signature: sign('', secret, opts)['webhook-signature'] }, secret, now).ok, true);
  // A secret that isn't text (an answer nobody waited for, a list in a list,
  // a set): not signed with, and never checked against, whatever it reads as.
  for (const odd of [Promise.resolve(secret), { secret }, new Set([secret]), [[secret]], 12345678, true, Buffer.from('a-secret-of-twenty-four-b')]) {
    const name = Object.prototype.toString.call(odd);
    assert.throws(() => sign('{}', odd, opts), /needs a secret/, name);
    assert.throws(() => sign('{}', [secret, odd], opts), /needs a secret/, `${name}, beside a real one`);
    const reads = Buffer.from(String(Array.isArray(odd) ? odd[0] : odd), 'base64');
    const forged = { id: 'msg_1', timestamp: '1800000000', signature: `${macOf(reads, '{}')} ${macOf(Buffer.alloc(0), '{}')}` };
    assert.deepEqual(verify('{}', forged, odd, now), { ok: false, why: 'no webhook secret is set' }, name);
    assert.deepEqual(verify('{}', forged, [odd, secret], now), { ok: false, why: 'signature doesn’t match' }, name);
    const real = { ...forged, signature: sign('{}', secret, opts)['webhook-signature'] };
    assert.equal(verify('{}', real, [odd, secret], now).ok, true, 'the real secret beside it still checks');
  }
  // An id a header can't carry unchanged is not signed.
  for (const id of ['msg_é', 'msg_✓', 'msg_\u00a0x', 'msg_\u007f', ' msg_1', 'msg_1 ']) assert.throws(() => sign('{}', secret, { id, t: 1800000000 }), /needs an id/, JSON.stringify(id));
  for (const id of ['msg_1', '0b9f7c1e-5a52-4f0e-9d0a-3f6f1f6f2a11', 'evt:1/2~3']) assert.equal(sign('{}', secret, { id, t: 1800000000 })['webhook-id'], id);
});

test('the window is never off: a clock or a width that isn’t a number refuses', () => {
  const v = SVIX;
  const old = { ok: false, why: 'too old (or the server clock is wrong)' };
  for (const nowS of [NaN, 'soon', String(v.t), {}, [], null, Infinity, BigInt(v.t), Symbol('now')]) assert.deepEqual(verify(v.raw, given(v), [v.secret], { nowS }), old, `clock: ${String(nowS)}`);
  for (const toleranceS of [NaN, 'five minutes', '300', {}, null, -1, 300n, Symbol('wide')]) assert.deepEqual(verify(v.raw, given(v), [v.secret], { nowS: v.t + 60, toleranceS }), old, `width: ${String(toleranceS)}`);
  assert.equal(verify(v.raw, given(v), [v.secret], { nowS: v.t + 60, toleranceS: undefined }).ok, true, 'not given: five minutes');
  assert.equal(verify(v.raw, given(v), [v.secret], { nowS: v.t, toleranceS: 0 }).ok, true, 'no width: the very second only');
  assert.deepEqual(verify(v.raw, given(v), [v.secret], { nowS: v.t + 1, toleranceS: 0 }), old);
});

test('checking never throws, whatever it is handed', () => {
  const v = SVIX;
  assert.deepEqual(verify(v.raw, given(v), [v.secret], null), { ok: false, why: 'too old (or the server clock is wrong)' }, 'no options: the clock');
  for (const id of [Symbol('id'), {}, [v.id], 7, true]) assert.deepEqual(verify(v.raw, given(v, { id }), [v.secret], at(v)), { ok: false, why: 'no id' }, String(id));
  for (const timestamp of [Symbol('t'), {}, [v.t], true, 1.5, -1]) assert.deepEqual(verify(v.raw, given(v, { timestamp }), [v.secret], at(v)), { ok: false, why: 'no timestamp' }, String(timestamp));
  assert.equal(verify(v.raw, given(v, { timestamp: v.t }), [v.secret], at(v)).ok, true, 'the time as a number');
  for (const signature of [Symbol('s'), {}, [v.signature], 7]) assert.deepEqual(verify(v.raw, given(v, { signature }), [v.secret], at(v)), { ok: false, why: 'no v1 signature' }, String(signature));
  assert.deepEqual(verify(Symbol('body'), given(v), [v.secret], at(v)), { ok: false, why: 'no body' });
  for (const headers of [null, 'webhook-id', 7, []]) assert.deepEqual(verify(v.raw, headers, [v.secret], at(v)), { ok: false, why: 'no id' }, String(headers));
});

test('Resend’s check is this one, under svix-* names: the same refusals reach it', () => {
  const v = SVIX;
  const had = process.env.RESEND_WEBHOOK_SECRET;
  try {
    process.env.RESEND_WEBHOOK_SECRET = v.secret;
    const h = signPayload(v.raw, v.secret, { id: v.id, t: v.t });
    assert.deepEqual(h, { 'svix-id': v.id, 'svix-timestamp': String(v.t), 'svix-signature': v.signature });
    const hdr = (o) => (name) => o[name] ?? null;
    assert.equal(resend.verify(v.raw, hdr(h), at(v)), true);
    assert.equal(resend.verify(v.raw, hdr(h), { nowS: NaN }), false, 'a clock that isn’t a number');
    assert.equal(resend.verify(undefined, hdr(h), at(v)), false, 'no body');
    assert.throws(() => signPayload(v.raw, v.secret, { t: v.t }), /needs an id/);
    // A setting with no key in it is no secret, alone or beside a real one.
    const forged = { ...h, 'svix-signature': `v1,${createHmac('sha256', Buffer.alloc(0)).update(`${v.id}.${v.t}.`).update(v.raw).digest('base64')}` };
    for (const setting of ['whsec_', 'whsec_, whsec_', 'whsec_!!!', `whsec_, ${v.secret}`]) {
      process.env.RESEND_WEBHOOK_SECRET = setting;
      assert.equal(resend.verify(v.raw, hdr(forged), at(v)), false, setting);
    }
    assert.equal(resend.verify(v.raw, hdr(h), at(v)), true, 'the real one beside it still checks');
  } finally {
    if (had === undefined) delete process.env.RESEND_WEBHOOK_SECRET; else process.env.RESEND_WEBHOOK_SECRET = had;
  }
});

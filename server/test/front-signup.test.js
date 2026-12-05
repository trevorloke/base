// The email sign-up on the front page (apps/front/index.html, https://base.win):
// news from base.win, kept by base.win's own CRM at https://hq.base.win.
//   · The card posts to hq's website newsletter form and nowhere else, by
//     a public path that can only add someone to the list (no key, nothing
//     read back); without the script the form still posts there.
//   · It asks plainly: an email, a box that is not ticked, the exact words
//     hq records with the yes (shared/site/wording.js), how to unsubscribe,
//     who is asking (base.win and go@base.win) and a link to base.win's
//     privacy policy (apps/front/privacy.html). A hidden field catches bots.
//   · It is live once it links that policy; without the link the script
//     stops before anything shows. No mailing address is needed (the owner's
//     call, Dec 3, 2026); one shows beside base.win if it is ever filled in.
//   · It is never on the page at first paint, never over the cookie choice
//     or the invitation to book a call, never in a visit that showed the
//     invitation or pressed Book a call, and once per visitor; the button
//     in the last block opens it again. The invitation, in turn, waits
//     while the card is open.
//   · Each answer is said where a screen reader hears it: done, what to
//     fix, too many tries, and a friendly line when hq can't be reached.
//   · No policy on the page stops it reaching hq, and the page stays light.
//   · Joining is Analytics' generate_lead only after a yes to cookies (this
//     browser's own answer for base.win; never a cookie another *.base.win
//     site could plant), with nothing but how they joined: never the address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { consentWords } from '../../shared/site/wording.js';

const FRONT = fileURLToPath(new URL('../../apps/front/', import.meta.url));
const page = readFileSync(`${FRONT}index.html`, 'utf8');
const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const signup = scripts.find((s) => s.includes("'bw-signup'"));
const card = /<div class="cookies signup" id="signup"[^>]*>[\s\S]*?\n<\/div>/.exec(page)?.[0] ?? '';
const FORM = 'https://hq.base.win/site/api/forms/newsletter';
const tagOf = (re) => re.exec(card)?.[0] ?? '';

test('the card posts to hq’s newsletter form, and the page holds no key and names no other way in', () => {
  assert.ok(signup, 'the sign-up script');
  assert.ok(card, 'the card');
  assert.match(card, new RegExp(`<form id="su-f" method="post" action="${FORM.replace(/[./]/g, '\\$&')}">`));
  assert.equal(page.split('hq.base.win').length - 1, 1, 'hq named once: the form’s address, which the script reads');
  assert.match(signup, /fetch\(form\.action,/);
  // Every file under the website, in its folders too (the pages added Dec 4, 2026).
  for (const f of readdirSync(FRONT, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath ?? e.path, e.name))) {
    const text = readFileSync(f, 'utf8');
    assert.doesNotMatch(text, /sbk_|\bintake\b|\/in\/v1/i, `${f}: no intake key or path`);
  }
});

test('it asks plainly: an email, a box nobody ticked for them, the words hq records, and who is asking', () => {
  assert.match(card, /role="dialog" aria-modal="false" aria-labelledby="su-h" aria-describedby="su-d"/);
  assert.match(card, /<h2 id="su-h">Get base\.win news<\/h2>/);
  assert.match(card, /<p id="su-d">News about base\.win, by email\.<\/p>/);
  assert.match(card, /<label for="su-e">Email<\/label>/);
  const input = tagOf(/<input id="su-e"[^>]*>/);
  for (const a of ['name="email"', 'type="email"', 'autocomplete="email"', 'inputmode="email"', 'required', 'aria-describedby="su-err"']) assert.ok(input.includes(a), a);
  const box = tagOf(/<input id="su-c"[^>]*>/);
  assert.match(box, /type="checkbox" name="consent_email" value="1" required/);
  assert.doesNotMatch(box, /\bchecked\b/, 'never ticked for them');
  assert.match(card, /<label class="tick"><input id="su-c"[^>]*>Yes, email me news from base\.win\.<\/label>/);
  // The exact words base.win's CRM records with the yes (its website is
  // named base.win), as the line beside the button.
  const words = consentWords('base.win').newsletter;
  assert.equal(words, 'By signing up you agree to get email from base.win. Unsubscribe at any time.');
  assert.ok(card.includes(`<p class="fine">${words}</p>`));
  // Who is asking: base.win and its email (a mailing address, if one is
  // ever filled in, between the two), and a link to base.win's privacy
  // policy (who, what for, where it is stored, how to see or delete it).
  assert.match(card, /<p class="fine">base\.win<span id="su-addr">[^<]*<\/span> · <a href="mailto:go@base\.win">go@base\.win<\/a><\/p>/);
  assert.match(card, /<p class="fine"><a id="su-pv" href="\/privacy\.html">How base\.win keeps your address<\/a><\/p>/);
  assert.match(page, /#su-addr:not\(:empty\)::before\{content:" · "\}/, 'an address, once filled in, is set off like the rest');
  // The bots' field: off screen, out of the tab order, unheard.
  assert.match(card, /<div class="sr" aria-hidden="true"><input id="su-w" name="website" tabindex="-1" autocomplete="off"><\/div>/);
  assert.match(card, /<input type="hidden" name="source" value="base\.win-website">/);
  assert.match(card, /<p id="su-err" role="alert"><\/p>/);
  assert.match(card, /<p id="su-ok" role="status"><\/p>/);
  assert.match(card, /<button class="btn main small" id="su-go">Sign up<\/button><button type="button" class="btn small" id="su-no">No thanks<\/button>/);
  assert.match(card, /<button type="button" class="x" id="su-x" aria-label="Close">&times;<\/button>/);
  assert.match(page, /<p class="news" hidden><button type="button" class="linkish" id="su-open">Get base\.win news by email<\/button><\/p>/);
});

test('its place: bottom right on a wide screen, a sheet with a 16px gutter on a phone, never printed, still in forced colours', () => {
  assert.match(page, /\.signup\{left:auto;right:16px;width:min\(400px,calc\(100% - 32px\)\)/);
  assert.match(page, /@media \(max-width:719px\),\(pointer:coarse\)\{[^@]*\.signup\{left:16px;width:auto\}/);
  assert.match(page, /\.cookies\{[^}]*left:16px;bottom:16px/, 'the cookie choice keeps the bottom left');
  assert.match(page, /@media print\{[\s\S]*\.news,\.cookies\{display:none!important\}/);
  assert.match(page, /@media \(forced-colors:active\)\{[^}]*\.cookies\{box-shadow:none\}/);
  assert.match(page, /@media \(prefers-reduced-motion:no-preference\)\{\s*\.offer:not\(\[hidden\]\),\.signup:not\(\[hidden\]\),\.chat\[open\]\{animation:rise/);
});

test('no policy on the page stops the post: no CSP of its own, or one that lets hq in', () => {
  const csp = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i.exec(page)?.[1];
  if (csp) {
    assert.match(csp, /connect-src[^;]*https:\/\/hq\.base\.win/);
    assert.match(csp, /form-action[^;]*https:\/\/hq\.base\.win/);
  }
  assert.doesNotMatch(page, /<script\b[^>]*\bsrc=/i, 'no script loaded from elsewhere');
});

test('the page stays light with the card: under the front page’s 112 KB (front-more.test.js)', () => {
  assert.ok(Buffer.byteLength(page) < 112 * 1024, `${Buffer.byteLength(page)} bytes`);
});

// The card is live once it links base.win's privacy policy, a page on
// base.win itself; a mailing address is not needed.
const privacy = /<a id="su-pv" href="([^"]+)"/.exec(card)?.[1] ?? '';

test('the card is live once it links base.win’s privacy policy, which is on base.win itself', () => {
  assert.equal(privacy, '/privacy.html');
  assert.ok(existsSync(`${FRONT}privacy.html`), 'the policy page is there');
  assert.match(signup, /if \(!\$\('su-pv'\)\?\.getAttribute\('href'\)\) return;/);
  assert.doesNotMatch(signup, /\$\('su-addr'\)/, 'the address is not asked for');
});

test('the invitation to book a call waits while the card is open, so the two never overlap', () => {
  const offerScript = scripts.find((x) => x.includes("'bw-call-offer'") && x.includes('DEMO_ORIGIN'));
  assert.ok(offerScript);
  const show = /const show = \(\) => \{[^}]*\n\s*if \((.*)\) return;/.exec(offerScript)?.[1] ?? '';
  assert.ok(show.includes("!document.getElementById('signup')?.hidden"), show);
});

// ── The script, on a stand-in page ──
const visit = ({ kept = null, offerSeen = false, cookies = false, offer = false, storage = true, live = true, cookie = '', said = null } = {}) => {
  const els = {};
  const el = (id, more = {}) => (els[id] ??= {
    id, hidden: false, textContent: '', value: '', checked: false, disabled: false, handlers: {}, isConnected: true,
    addEventListener(t, f) { this.handlers[t] = f; }, focus() { doc.activeElement = this; },
    contains(x) { return x === this || (this.id === 'signup' && x?.inCard); }, ...more,
  });
  const doc = { activeElement: null, hidden: false, handlers: {}, documentElement: { scrollTop: 0, scrollHeight: 20000 }, cookie };
  for (const id of ['su-f', 'su-e', 'su-c', 'su-err', 'su-ok', 'su-go', 'su-no', 'su-x', 'su-w', 'status', 'after-demo', 'cookie-choice']) el(id);
  // The policy link as the page has it; `live: false` is the page without it.
  el('su-addr', { textContent: '' });
  el('su-pv', { getAttribute: (a) => (a === 'href' && live ? '/privacy.html' : null) });
  el('signup', { hidden: true });
  el('cookies', { hidden: !cookies });
  el('call-offer', { hidden: !offer });
  el('su-open', { parentElement: { hidden: true } });
  for (const id of ['su-e', 'su-c', 'su-go', 'su-no', 'su-x', 'su-w']) els[id].inCard = true;
  els['su-f'].action = FORM;
  els['after-demo'].getBoundingClientRect = () => ({ bottom: doc.afterBottom ?? 600 });
  doc.getElementById = (id) => els[id] ?? null;
  doc.addEventListener = (t, f) => { doc.handlers[t] = f; };
  const local = new Map([...(kept ? [['bw-signup', kept]] : []), ...(said ? [['bw-cookies', said]] : [])]);
  const session = new Map(offerSeen ? [['bw-call-offer', '1']] : []);
  const store = (m) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) });
  const win = { innerHeight: 800, handlers: {}, addEventListener(t, f) { this.handlers[t] = f; }, crypto: { randomUUID: () => `key-${(win.keys += 1)}` }, keys: 0 };
  const bad = { get() { throw new Error('blocked'); } };
  if (storage) Object.assign(win, { localStorage: store(local), sessionStorage: store(session) });
  else Object.defineProperties(win, { localStorage: bad, sessionStorage: bad });
  let tick = null;
  const sent = [];
  let answer = { status: 200, json: { ok: true, ref_code: 'abcd2345' } };
  const fetch = async (url, opts) => {
    sent.push({ url, ...opts, body: Object.fromEntries(opts.body) });
    if (answer === 'down') throw new TypeError('Failed to fetch');
    return { ok: answer.status === 200, status: answer.status, json: async () => answer.json };
  };
  new Function('window', 'document', 'setInterval', 'fetch', signup)(win, doc, (f) => { tick = f; }, fetch);
  const wait = (s) => { for (let i = 0; i < s; i += 1) tick?.(); };
  const scroll = (y, afterBottom) => { doc.documentElement.scrollTop = y; doc.afterBottom = afterBottom; win.handlers.scroll?.(); };
  const submit = async () => { await els['su-f'].handlers.submit({ preventDefault() {} }); };
  const click = (target) => doc.handlers.click({ target: { closest: (sel) => (sel === target ? {} : null) } });
  return { els, doc, win, local, sent, wait, scroll, submit, click, answer: (a) => { answer = a; } };
};

test('never at first paint; after 40 seconds in front, or a scroll past the demo or halfway down, it shows without taking focus', () => {
  const v = visit();
  assert.equal(v.els.signup.hidden, true, 'not at first paint');
  assert.equal(v.els['su-open'].parentElement.hidden, false, 'the way back to it shows with the script');
  v.doc.hidden = true;
  v.wait(60);
  assert.equal(v.els.signup.hidden, true, 'time in another tab does not count');
  v.doc.hidden = false;
  v.wait(39);
  assert.equal(v.els.signup.hidden, true);
  v.wait(1);
  assert.equal(v.els.signup.hidden, false, 'shown after 40 seconds in front');
  assert.equal(v.doc.activeElement, null, 'it does not take focus');
  assert.match(v.els.status.textContent, /Get base\.win news/, 'announced');
  assert.equal(v.local.get('bw-signup'), 'seen');
  const past = visit();
  past.scroll(900, 600);
  assert.equal(past.els.signup.hidden, true, 'not before the demo is passed');
  past.scroll(1400, -10);
  assert.equal(past.els.signup.hidden, false, 'past the demo');
  const half = visit();
  half.scroll(9200, 600);
  assert.equal(half.els.signup.hidden, false, 'halfway down');
});

test('without the address and the privacy link it never shows, not even from the button, which stays hidden', () => {
  const v = visit({ live: false });
  v.wait(120);
  v.scroll(19000, -10);
  assert.equal(v.els.signup.hidden, true);
  assert.equal(v.els['su-open'].parentElement.hidden, true, 'no way to open it');
  assert.equal(v.local.get('bw-signup'), undefined, 'nothing kept');
});

test('never over the cookie choice or the invitation, never in a visit that had either the invitation or Book a call, once per visitor', () => {
  const c = visit({ cookies: true });
  c.wait(60);
  assert.equal(c.els.signup.hidden, true, 'the cookie choice comes first');
  c.els.cookies.hidden = true;
  c.wait(1);
  assert.equal(c.els.signup.hidden, false, 'then the card');
  const o = visit({ offer: true });
  o.wait(60);
  assert.equal(o.els.signup.hidden, true, 'not over the invitation');
  // The invitation's script keeps that it showed (or Book a call was
  // pressed) for the visit: then no card, even once it is closed.
  const seen = visit({ offerSeen: true });
  seen.wait(60);
  assert.equal(seen.els.signup.hidden, true, 'the invitation showed this visit');
  const b = visit();
  b.click('[data-book]');
  b.wait(60);
  assert.equal(b.els.signup.hidden, true, 'Book a call pressed this visit');
  for (const kept of ['seen', 'no', 'done']) {
    const v = visit({ kept });
    v.wait(60);
    v.scroll(19000, -10);
    assert.equal(v.els.signup.hidden, true, kept);
  }
  // A private window, where nothing can be kept: the page still works.
  const p = visit({ storage: false });
  p.wait(40);
  assert.equal(p.els.signup.hidden, false);
});

test('opened from its button while the cookie choice is still asked: the choice steps aside, never both at once, and comes back unanswered when the card closes', () => {
  for (const how of ['su-no', 'su-x', 'Escape']) {
    const v = visit({ cookies: true });
    v.els['su-open'].handlers.click();
    assert.equal(v.els.signup.hidden, false, how);
    assert.equal(v.els.cookies.hidden, true, `${how}: not both at once`);
    if (how === 'Escape') v.doc.handlers.keydown({ key: 'Escape' }); else v.els[how].handlers.click();
    assert.equal(v.els.signup.hidden, true, how);
    assert.equal(v.els.cookies.hidden, false, `${how}: the cookie choice is back`);
  }
  // Already answered: closing the card does not bring the choice back.
  const a = visit();
  a.els['su-open'].handlers.click();
  a.els['su-x'].handlers.click();
  assert.equal(a.els.cookies.hidden, true);
  // Change your cookie choice, with the card open: the card closes, the choice alone.
  const c = visit();
  c.els['su-open'].handlers.click();
  c.els.cookies.hidden = false; // the cookie script's own answer to the button
  c.click('#cookie-choice');
  assert.equal(c.els.signup.hidden, true);
  assert.equal(c.els.cookies.hidden, false);
});

test('No thanks, × and Esc close it and keep the no; the button opens it again with the email box focused, and closing gives focus back', () => {
  for (const how of ['su-no', 'su-x', 'Escape']) {
    const v = visit();
    v.wait(40);
    if (how === 'Escape') v.doc.handlers.keydown({ key: 'Escape' }); else v.els[how].handlers.click();
    assert.equal(v.els.signup.hidden, true, how);
    assert.equal(v.local.get('bw-signup'), 'no', how);
  }
  const v = visit({ kept: 'no' });
  v.els['su-open'].focus();
  v.els['su-open'].handlers.click();
  assert.equal(v.els.signup.hidden, false);
  assert.equal(v.doc.activeElement, v.els['su-e'], 'focus in the email box');
  v.doc.handlers.keydown({ key: 'Escape' });
  assert.equal(v.els.signup.hidden, true);
  assert.equal(v.doc.activeElement, v.els['su-open'], 'focus back where it was');
  // Changing the cookie choice closes the card, so the two never overlap.
  const w = visit();
  w.wait(40);
  w.click('#cookie-choice');
  assert.equal(w.els.signup.hidden, true);
});

test('sending: a plain form body to hq, asking for JSON, with no cookies, the box’s yes, a retry key, the source and the empty bots’ field', async () => {
  const v = visit();
  v.wait(40);
  v.els['su-e'].value = '  reader@example.org ';
  v.els['su-c'].checked = true;
  await v.submit();
  assert.equal(v.sent.length, 1);
  const [s] = v.sent;
  assert.equal(s.url, FORM);
  assert.equal(s.method, 'POST');
  assert.equal(s.credentials, 'omit');
  assert.deepEqual(s.headers, { Accept: 'application/json' });
  assert.deepEqual(s.body, { email: 'reader@example.org', consent_email: '1', client_key: 'key-1', source: 'base.win-website', website: '' });
  assert.equal(v.els['su-ok'].textContent, 'Thanks, you’re on the list.');
  assert.equal(v.els['su-f'].hidden, true);
  assert.equal(v.els['su-err'].textContent, '');
  assert.equal(v.local.get('bw-signup'), 'done');
  // Done: closing it keeps done, and it never shows by itself again.
  v.els['su-x'].handlers.click();
  assert.equal(v.local.get('bw-signup'), 'done');
});

test('joining is Analytics’ generate_lead only after a yes to cookies, and never carries the address', async () => {
  const lead = (v) => (v.win.dataLayer ?? []).map((x) => [...x]).filter((x) => x[0] === 'event' && x[1] === 'generate_lead');
  const join = async (o) => {
    const v = visit(o);
    v.wait(40);
    v.els['su-e'].value = 'reader@example.org';
    v.els['su-c'].checked = true;
    await v.submit();
    return v;
  };
  for (const o of [{ said: 'yes' }, { cookie: 'bw_consent=no', said: 'yes' }]) {
    const v = await join(o);
    assert.deepEqual(lead(v), [['event', 'generate_lead', { method: 'newsletter' }]], JSON.stringify(o));
    assert.doesNotMatch(JSON.stringify(v.win.dataLayer.map((x) => [...x])), /reader|example\.org|abcd2345/, 'no address, no referral code');
  }
  for (const o of [{}, { said: 'no' }, { cookie: 'bw_consent=yes' }, { cookie: 'a=1; bw_consent=yes; b=2', said: 'no' }, { storage: false, cookie: 'bw_consent=yes' }, { said: 'maybe' }]) {
    assert.deepEqual(lead(await join(o)), [], `no yes: nothing (${JSON.stringify(o)})`);
  }
  // Only when it went through.
  const v = visit({ said: 'yes' });
  v.wait(40);
  v.answer({ status: 400, json: { error: 'Enter an email' } });
  await v.submit();
  assert.deepEqual(lead(v), []);
});

test('each answer in its live region: what to fix, too many tries, and a friendly line while hq can’t be reached; a retry keeps its key', async () => {
  const v = visit();
  v.wait(40);
  v.els['su-e'].value = 'reader@example.org';
  v.answer({ status: 400, json: { error: 'Tick the box to get the newsletter', field: 'consent_email' } });
  await v.submit();
  assert.equal(v.els['su-err'].textContent, 'Tick the box to get the newsletter.');
  assert.equal(v.sent[0].body.consent_email, '', 'an unticked box is sent as no');
  v.answer({ status: 429, json: { error: 'Too many tries from here — wait a minute and try again' } });
  await v.submit();
  assert.equal(v.els['su-err'].textContent, 'Too many tries from here. Wait a minute and try again.');
  v.answer('down');
  await v.submit();
  assert.equal(v.els['su-err'].textContent, 'We couldn’t reach the sign-up just now. Try again later, or write to go@base.win.');
  v.answer({ status: 503, json: null });
  await v.submit();
  assert.match(v.els['su-err'].textContent, /go@base\.win/);
  assert.equal(new Set(v.sent.map((x) => x.body.client_key)).size, 1, 'one key for every try, so a post that did land is never doubled');
  assert.equal(v.els['su-go'].disabled, false, 'the button works again');
  assert.equal(v.els['su-ok'].textContent, '');
  assert.notEqual(v.local.get('bw-signup'), 'done');
  v.els['su-c'].checked = true;
  v.answer({ status: 200, json: { ok: true, ref_code: 'abcd2345' } });
  await v.submit();
  assert.equal(v.els['su-err'].textContent, '', 'the old message goes');
  assert.equal(v.local.get('bw-signup'), 'done');
});

test('the card and the chat: it does not open by itself while the chat is open, and Escape in the chat is the chat’s own', () => {
  assert.match(page, /const busy = \(\) => [^\n]*\|\| !!\$\('chat'\)\?\.open;/);
  assert.match(page, /if \(e\.key === 'Escape' && !\$\('chat'\)\?\.open\) close\(\);/);
});

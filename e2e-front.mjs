// The public website (apps/front/index.html, https://base.win) in a real
// browser. The page is one static file; this suite serves it as a static
// host does and answers for the two outside addresses it names: the demo
// in the frame (a stand-in page that says "a click" the way the app does,
// web/src/demoframe.js) and the booking page. Google's tag, which the
// page's own script adds, is the one outside script: its exact address is
// answered with a stand-in that sets Google's _ga cookie only once the
// page has granted it (as Google's consent mode does). Any other outside
// script, from Google's host or anywhere else, is refused and fails the
// checks. Nothing else is asked for.
//
//   1. At 1440, 1024, 900, 820, 720, 390 and 320 wide, light and dark, with
//      reduced motion on and off: no sideways scroll, no page error, nothing
//      overlapping or cut off, the top bar on one row.
//   2. One h1, "Campaigns win here". Every "Book a call" opens the booking
//      page in a new tab that cannot reach back; the address is a mail link;
//      the price only in the owner's words in its answer, and no line about
//      which build this is.
//   3. Wide screens load the demo in the frame: its door, then the manager's
//      dashboard (/admin), and "See what volunteers see" swaps to the field
//      app (/) and back. Phones and touch screens do not load it at all: one
//      "Try the demo" button opens it instead.
//   4. The invitation to book a call, over the demo. The page cannot see
//      inside the frame, so it goes by the demo's own click count (from the
//      demo's address only) and by how long the pointer rests over the
//      frame: after 3 clicks and 45 seconds, or 60 seconds over the frame;
//      only time in front counts; once a visit; never on a phone; it does
//      not take focus; Esc, "Not now" and the × close it; pressing any
//      "Book a call" first means it is never shown; with reduced motion
//      nothing moves. With the demo out of sight it waits until it is back;
//      clicks from any window but its own frame are not counted.
//   5. The tape of words moves only as the page scrolls, and not at all
//      with reduced motion; at 2560 wide, scrolled to the very bottom, it
//      still has words to the right edge (twice the speed, six copies).
//   6. A ring round the demo when the keyboard is in it, and in dark mode
//      the cards on the colour blocks keep their ink shadow.
//   7. What the owner added: the campaign manager's words, the three groups
//      base.win serves first, made and run from Vancouver with its maple leaf, the
//      Website tile on its own domain, the Events tile and the integrations
//      tile last, side by side on a wide screen,
//      Events on the tape, six or more checkmarks, the three
//      new questions, and the
//      drawings behind the blocks. At every width, light and dark: the new
//      words pass AA contrast (on their card and on any drawing behind
//      them), the six cards sit 3+3, 2+2+2 or one by one, the drawings
//      stay behind the words and inside the screen, and with reduced
//      motion nothing on the page moves as it scrolls.
//   8. The email sign-up (base.win news, kept by base.win's own CRM at
//      hq.base.win): not at first paint and not over the cookie choice;
//      after 40 seconds in front it shows in the corner (a sheet on a
//      phone) without taking focus, in every width, light and dark, still
//      and moving, with no sideways scroll; Esc and the × close it and keep
//      the no; the button in the last block opens it with the email box
//      focused and gives focus back on closing; a sign-up sends the box's
//      yes with no cookies and says thanks; hq not answering is a friendly
//      line, never a broken page. Opened from its button while the
//      cookie choice is still asked, the choice steps aside and comes back
//      when the card closes: never both at once, at any width.
//      8c. The privacy policy: the card and the footer link /privacy.html;
//      it fits 320, 390 and 1440, light and dark, asks nothing from
//      outside and sets no cookie.
//   9. Google's tag: the one outside script, from its one address; no _ga
//      cookie before a yes (not at first paint, not after a while, not
//      after No thanks, not after a reload); after a yes the stand-in sets
//      it, and changing the choice to No thanks clears it.
//
//   8. The "Ask a question" chat, against a stand-in for its server at
//      demo.base.win/api/front-chat (the real one: server/routes/frontchat.js).
//      Off (the stand-in says "not found"), no button. On: the button sits
//      clear of the cookie choice at 720 and wider, and under 720 waits
//      until it is made and while it would sit on the first screen's
//      buttons; it never covers a link or button of the page's
//      at 320, 360, 390 and 720; it opens a dialog that
//      takes the keyboard; Enter asks; the answer comes in, its links are
//      base.win's own; Escape closes and the keyboard goes back to the
//      button; a refused question gets the server's polite no; an answer
//      with no words gets the polite no; a click on the panel's blank
//      space keeps it open; its focus ring shows in dark mode; with no
//      cookie sent. CHAT_SHOTS=<dir> also saves the button and a
//      conversation at 1440 and 390, light and dark, at twice the pixels.
//
// Needs no build and no server of the app's.
//   PORT=5720 SHOTS=/tmp/front node e2e-front.mjs
// Time is the browser's own clock, wound forward by the suite, so the 45
// and 60 seconds take no real time.
import { launchChromium } from './scripts/e2e-browser.mjs';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT) || 5720;
const SHOTS = process.env.SHOTS || '';
const AT = `http://127.0.0.1:${PORT}/`;
const DEMO = 'https://demo.base.win/api/auth/demo';
// Where the frame goes once the door has signed the visitor in: the
// manager's dashboard, and the volunteers' app for the toggle.
const DEMO_DESK = 'https://demo.base.win/admin';
const DEMO_FIELD = 'https://demo.base.win/';
const BOOKING = 'https://calendar.app.google/UmrChmWmgmzM3AAf9';
const HQ_FORM = 'https://hq.base.win/site/api/forms/newsletter';
// Google's tag, exactly as the page's script asks for it.
const GTAG = 'https://www.googletagmanager.com/gtag/js?id=G-8MMHXZZ7DT';
// Its stand-in: reads the page's dataLayer as Google's tag does, and sets
// _ga only while analytics_storage is granted.
const GTAG_STAND_IN = `(() => {
  const dl = window.dataLayer = window.dataLayer || [];
  let granted = false;
  const see = (a) => {
    if (a && a[0] === 'consent' && a[2] && 'analytics_storage' in a[2]) granted = a[2].analytics_storage === 'granted';
    if (granted && !/(?:^|; )_ga=/.test(document.cookie)) document.cookie = '_ga=GA1.1.1.1; path=/; max-age=3600';
  };
  for (const a of dl) see(a);
  const push = dl.push.bind(dl);
  dl.push = (...xs) => { for (const a of xs) see(a); return push(...xs); };
  window.__gtag = (window.__gtag || 0) + 1;
})();`;
const CHAT = 'https://demo.base.win/api/front-chat';
const CHAT_SHOTS = process.env.CHAT_SHOTS || '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
if (CHAT_SHOTS) mkdirSync(CHAT_SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = '') => {
  results.push(!!ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== '' && !ok ? '  — ' + String(extra).slice(0, 500) : ''}`);
};

// The page's files, as a static host serves them.
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const file = `${ROOT}apps/front/${path === '/' ? 'index.html' : path.slice(1)}`;
  if (!/^\/[\w.-]*$/.test(path) || path.includes('..') || !existsSync(file)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found'); return; }
  let body = readFileSync(file);
  // The page as it is, with the sign-up card live, only with ?signup=on
  // (section 8). Every other visit gets the page without the card's link to
  // the privacy policy, which keeps the card off, so the other sections
  // see the page they were written for.
  if (path === '/' && new URL(req.url, 'http://x').searchParams.get('signup') !== 'on') {
    body = String(body).replace('<a id="su-pv" href="/privacy.html">', '<a id="su-pv">');
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(body);
});
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

// The demo's stand-in: one button, and the app's own way of saying it was
// clicked (the real one says it to https://base.win only).
const STAND_IN = `<!doctype html><meta charset="utf-8"><title>stand-in</title>
<body style="margin:0;font:16px system-ui;background:#fffaf0"><button id="b" style="margin:24px;padding:16px 24px">A button in the demo</button>
<script>let clicks = 0; document.addEventListener('click', () => { clicks += 1; parent.postMessage({ source: 'base.win-demo', clicks }, '*'); }, true);</script>`;

const browser = await launchChromium();

// One visit: a fresh browser profile at a size, a colour scheme and a
// motion setting. `asked` is everything the page asked for outside itself,
// but Google's tag at its one address, which is kept in `tag`; `scripts` is
// every outside script asked for, that one included.
// hq: how base.win's CRM answers the sign-up ('down' by default: not
// reached), and `sent` is what the page sent it.
// The chat's server, standing in: `chat` is off (not found, as the real one
// says while its switch is off) or a function (request) → its answer.
// `chatAsked` is what the page sent it, apart from `asked`.
const visit = async ({ width = 1440, height = 900, dark = false, still = false, touch = false, clock = true, hq = 'down', signup = false, chat = null, scale = 1 } = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? 'dark' : 'light', reducedMotion: still ? 'reduce' : 'no-preference', hasTouch: touch, isMobile: touch, deviceScaleFactor: scale });
  const asked = [];
  const chatAsked = [];
  const errors = [];
  const sent = [];
  const tag = [];
  const scripts = [];
  const errorsAt = [];
  await ctx.route((url) => !url.href.startsWith(AT), (route) => {
    const url = route.request().url();
    if (route.request().resourceType() === 'script') scripts.push(url);
    if (url === GTAG && route.request().method() === 'GET') {
      tag.push(url);
      return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: GTAG_STAND_IN });
    }
    if (url === CHAT) {
      const req = route.request();
      chatAsked.push({ method: req.method(), body: req.postData(), headers: req.headers() });
      const cors = { 'Access-Control-Allow-Origin': new URL(AT).origin, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' };
      if (!chat) return route.fulfill({ status: 404, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: '{"error":"not found"}' });
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({ on: true, turns: 6, questionMax: 500 }) });
      const { status = 200, body } = chat(JSON.parse(req.postData() || '{}'));
      return route.fulfill({ status, headers: { ...cors, 'Content-Type': status === 200 ? 'text/event-stream' : 'application/json' }, body });
    }
    asked.push(url);
    if (url === HQ_FORM) {
      const r = route.request();
      sent.push({ method: r.method(), headers: r.headers(), body: Object.fromEntries(new URLSearchParams(r.postData() || '')) });
      if (hq === 'down') return route.abort();
      const [status, json] = hq === 'ok' ? [200, { ok: true, ref_code: 'abcd2345' }] : [hq, { error: hq === 429 ? 'Too many tries from here — wait a minute and try again' : 'Enter a valid email', field: 'email' }];
      return route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': AT.replace(/\/$/, ''), vary: 'Origin' }, body: JSON.stringify(json) });
    }
    if (url === DEMO || url === DEMO_DESK || url === DEMO_FIELD) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: STAND_IN });
    if (url === BOOKING) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>booking stand-in</title><p>Booking</p>' });
    return route.abort();
  });
  // The browser's own frames, kept from before the suite's clock takes the
  // page's requestAnimationFrame (page.clock.install, below): `__frame` is
  // the next one, whatever the page's clock says.
  await ctx.addInitScript(() => {
    const frame = window.requestAnimationFrame.bind(window);
    window.__frame = () => new Promise((next) => { frame(next); });
  });
  // The suite's own ear, beside the page's: how many clicks have reached
  // the page, so a step waits for them instead of guessing how long the
  // message takes from the frame.
  await ctx.addInitScript(() => {
    window.__heard = 0;
    window.addEventListener('message', (e) => { if (e.data?.source === 'base.win-demo' && e.origin === 'https://demo.base.win') window.__heard += 1; });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  // The chat's "not found" while it is off is the browser's to note, not a fault.
  // `errorsAt` names where each came from, so the chat's checks can leave
  // out the Google tag this suite never loads (it is refused, above).
  page.on('console', (m) => { if (m.type() === 'error' && !(m.location()?.url || '').startsWith(CHAT)) { errors.push(m.text()); errorsAt.push(m.location()?.url || ''); } });
  if (clock) await page.clock.install();
  await page.goto(signup ? `${AT}?signup=on` : AT, { waitUntil: 'load' });
  // Where the frame is shown, it opens the door and then goes to the
  // manager's dashboard: each step below starts once it is there.
  if (!touch && width >= 720) for (let k = 0; k < 100 && !page.frames().some((f) => f.url() === DEMO_DESK); k += 1) await sleep(50);
  return { ctx, page, asked, chatAsked, errors, errorsAt, sent, tag, scripts };
};
// A visit seen through to its end, or made again. Now and then the browser
// stops drawing a page that a script is scrolling down: its workers go idle
// with tiles of the next frame still to draw, that frame never becomes the
// one shown, and the page's next scripted scroll waits on it with no time
// limit. (A trace of one, Dec 29, 2026: the page's main thread sat in
// LayerTreeHost::WaitForCommitCompletion while the compositor said "pending
// tree not ready" until the browser was closed.) The page's own script is
// not running then, and the same browser draws a new visit as it should.
// That, not the page, is what stood this suite still until its ten minutes
// were up on nights of December 2026: the 16th, 23rd, 25th and 27th, and
// most likely the 9th.
// It was seen only with reduced motion on, and only when the page was
// scrolled a step at a time with a pause of about two frames between the
// steps, which is how this suite walked it. Scrolled a screen every frame
// it has not been seen, and both walks now go that way (section 1).
// A visit that walks the page down also has a time limit: twenty seconds,
// for a second or two of work. One still silent then is closed and made
// again, up to three times; three silent visits out of three fail a check
// of their own and the suite goes on. `during` is handed the visit and a
// `check` of its own: what it says is kept, and said only when the visit
// has answered to its end, so a visit made again says nothing twice. The
// visit is closed here.
const QUIET = Symbol('quiet');
let quietVisits = 0;
const answered = async (where, opts, during) => {
  for (let go = 1; go <= 3; go += 1) {
    const seen = await visit(opts);
    const said = [];
    let limit;
    let out;
    let threw = null;
    try {
      out = await Promise.race([
        during(seen, (...words) => { said.push(words); }),
        new Promise((resolve) => { limit = setTimeout(resolve, 20000, QUIET); }),
      ]);
    } catch (err) {
      threw = err;
    } finally {
      clearTimeout(limit);
    }
    if (threw || out !== QUIET) {
      for (const words of said) check(...words);
      if (threw) throw threw;
      await seen.ctx.close();
      return out;
    }
    quietVisits += 1;
    console.log(`NOTE  ${where}: the browser stopped answering (visit ${go} of 3); it is closed${go < 3 ? ' and made again' : ''}`);
    // Closing it ends what `during` was waiting on, which nobody is waiting for any more.
    await Promise.race([seen.ctx.close().catch(() => {}), sleep(5000)]);
  }
  check(`${where}: the browser answers to the end of a visit, in three visits`, false, 'silent for 20 seconds in each');
  return undefined;
};
// The clock wound forward. First a real moment, so that what was just done
// (a click said by the frame, the pointer entering it) has reached the
// page: the winding itself is one step, and nothing arrives during it.
const seconds = async (page, n) => { await sleep(250); await page.clock.runFor(n * 1000); };
const offerShown = (page) => page.evaluate(() => !document.getElementById('call-offer').hidden);
// A click inside the framed demo, then the pointer and the keyboard back
// on the page itself, so only the click rule is running.
const clickInDemo = async (page, n = 1) => {
  for (let k = 0; k < n; k += 1) {
    // One click at a time, each waited for until the page has heard it.
    // Now and then this headless browser drops a click on a frame from
    // another site; that one is clicked again (a real hand would too).
    const want = (await page.evaluate(() => window.__heard)) + 1;
    for (let tries = 0; tries < 3; tries += 1) {
      await page.frameLocator('#demo-frame').locator('#b').click();
      // Waited for from here, not in the page: the page's timers are the
      // suite's wound clock.
      for (let w = 0; w < 40 && (await page.evaluate(() => window.__heard)) < want; w += 1) await sleep(50);
      if ((await page.evaluate(() => window.__heard)) >= want) break;
    }
  }
};
// The pointer is moved in steps, as a hand moves it: a pointer that jumps
// is not always said to have entered or left the frame.
const pointerAway = (page) => page.mouse.move(5, 5, { steps: 8 });
const leaveFrame = async (page) => {
  await pointerAway(page);
  await page.evaluate(() => { document.activeElement?.blur(); window.focus(); });
};

// What overlaps or is cut off, as a list of words (empty: nothing).
const layoutFaults = (page) => page.evaluate(() => {
  const faults = [];
  const seen = (el) => { const r = el.getBoundingClientRect(); return el.offsetParent !== null && r.width > 2 && r.height > 2; };
  const name = (el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ').join('.') : ''}`;
  const cross = (a, b) => { const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(); return x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5; };
  // Things that sit side by side or one under another, never on each other.
  for (const sel of ['.bar .wrap > *', '.bar nav li', '.top > *', '.pitch > *', '.pitch .acts > *', '.phonecard > *', '.phonecard .acts > *', '.chrome > *', '.chips > li', '.bento > li', '.two > *', '.cards > li', '.why > li', '.say .wrap > *', '.steps > li', '.qs > details', '.qgrid > *', '.final .wrap > *', '.final .acts > *', 'footer .wrap > *', '.offer .acts > *']) {
    const els = [...document.querySelectorAll(sel)].filter(seen);
    for (let i = 0; i < els.length; i += 1) for (let j = i + 1; j < els.length; j += 1) {
      if (cross(els[i], els[j])) faults.push(`${name(els[i])} overlaps ${name(els[j])}`);
    }
  }
  // In a tile: the words and the drawing.
  for (const tile of document.querySelectorAll('.tile')) {
    const [words, art] = [tile.querySelector('.in > div'), tile.querySelector('.art')];
    if (cross(words, art)) faults.push(`${tile.className}: the words overlap the drawing`);
    const t = tile.getBoundingClientRect(), a = art.getBoundingClientRect();
    if (a.left < t.left || a.right > t.right || a.bottom > t.bottom) faults.push(`${tile.className}: the drawing leaves the tile`);
  }
  // Words that do not fit their own box, and anything past the screen's edge.
  for (const el of document.querySelectorAll('h1, h2, h3, .btn, .chips li, .addr, .url, summary, .bar nav a, .mark, .quote p, .quote figcaption, footer .made')) {
    if (seen(el) && el.scrollWidth > el.clientWidth + 1) faults.push(`${name(el)} is cut off (${el.scrollWidth} in ${el.clientWidth})`);
  }
  for (const el of document.querySelectorAll('.wrap *')) {
    if (!seen(el) || el.closest('.tape') || el.closest('svg')) continue;
    const r = el.getBoundingClientRect();
    if (r.right > window.innerWidth + 0.5 || r.left < -0.5) faults.push(`${name(el)} runs past the screen's edge`);
  }
  // The drawings behind a block stay behind its words: the middle of every
  // line of words is the words', not a drawing's.
  for (const el of document.querySelectorAll('h1, h2, h3, p, figcaption, summary')) {
    if (!seen(el) || el.closest('.tape, .offer, .deco')) continue;
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) continue;
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (top?.closest('.deco')) faults.push(`a drawing covers ${name(el)}`);
  }
  return faults;
});

// Contrast (WCAG) of the words the owner added, and of every heading on a
// block with drawings behind it: on the colour behind them, and on each
// drawing their box crosses. The lowest ratio found, with what it was.
const newWordsContrast = (page) => page.evaluate(() => {
  const rgb = (c) => { const m = c.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]; return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; };
  const lum = ({ r, g, b }) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const behind = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.a > 0.5) return c; } return { r: 255, g: 255, b: 255 }; };
  const cross = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const words = [...document.querySelectorAll('.quote p, .quote figcaption, .who h3, .who p, footer .made, .deco ~ .wrap h1, .deco ~ .wrap h2, .deco ~ .wrap > p, .two p, .under, .mail, .why h3, .why p, .lede, footer .vow')].filter((el) => el.offsetParent !== null);
  let low = { ratio: 99, what: '' };
  for (const el of words) {
    const fg = rgb(getComputedStyle(el).color);
    const r = el.getBoundingClientRect();
    const grounds = [behind(el)];
    const deco = el.closest('section, footer')?.querySelector(':scope > .deco');
    if (deco && !el.closest('.who, .quote, .mail, .url')) {
      for (const d of deco.querySelectorAll('i')) {
        const c = rgb(getComputedStyle(d).backgroundColor);
        if (c.a > 0.5 && cross(r, d.getBoundingClientRect())) grounds.push(c);
      }
    }
    for (const g of grounds) {
      const k = ratio(fg, g);
      if (k < low.ratio) low = { ratio: Math.round(k * 100) / 100, what: `${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 30)}" rgb(${fg.r},${fg.g},${fg.b}) on rgb(${g.r},${g.g},${g.b})` };
    }
  }
  return { ...low, count: words.length };
});
// How the six cards sit: the number of cards on each row, top to bottom.
// Who it's for, as drawn: the cards in each row, and whether the last one
// reaches the right edge.
const cardRows = (page) => page.evaluate(() => {
  const rows = new Map();
  for (const el of document.querySelectorAll('.cards > li')) { const t = Math.round(el.getBoundingClientRect().top); rows.set(t, (rows.get(t) ?? 0) + 1); }
  const all = [...document.querySelectorAll('.cards > li')].map((el) => el.getBoundingClientRect());
  return { rows: [...rows.keys()].sort((a, b) => a - b).map((k) => rows.get(k)), flush: Math.abs(Math.max(...all.map((r) => r.right)) - all[all.length - 1].right) < 1 };
});

// Why base.win as drawn: no card left alone beside an empty half; the large
// drawing's words at 12 px or more as drawn, and the drawing not taller than
// a screen; in dark mode its panel is not a glaring white.
const whyLayout = (page) => page.evaluate(() => {
  const list = document.querySelector('.why');
  const box = list.getBoundingClientRect();
  const lis = [...list.children].map((el) => el.getBoundingClientRect());
  const rows = new Map();
  for (const r of lis) rows.set(Math.round(r.top), Math.max(rows.get(Math.round(r.top)) ?? 0, r.right));
  const art = document.querySelector('.big-art');
  const sizes = [...art.querySelectorAll('svg')].flatMap((svg) => {
    if (!svg.viewBox?.baseVal?.width) return [];
    const k = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
    return [...svg.querySelectorAll('text')].filter((t) => getComputedStyle(t).display !== 'none').map((t) => +(parseFloat(getComputedStyle(t).fontSize) * k).toFixed(1));
  });
  const [r, g, b] = getComputedStyle(art).backgroundColor.match(/\d+/g).map(Number);
  return {
    rowsFull: [...rows.values()].every((right) => Math.abs(right - box.right) < 2),
    smallest: Math.min(...sizes),
    tall: Math.round(art.getBoundingClientRect().height),
    lum: +((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255).toFixed(2),
  };
});

try {
  // ── 1. Every width, light and dark, moving and still ──
  for (const width of [1440, 1024, 900, 820, 720, 390, 320]) {
    for (const dark of [false, true]) {
      for (const still of [false, true]) {
        const phone = width < 720;
        const where = `${width} wide, ${dark ? 'dark' : 'light'}, ${still ? 'reduced motion' : 'motion'}`;
        await answered(where, { width, height: phone ? 844 : 900, dark, still, touch: phone }, async ({ page, errors }, check) => {
          const fold = await page.evaluate(() => ({ wide: document.documentElement.scrollWidth, screen: window.innerWidth }));
          const faults = await layoutFaults(page);
          // The whole page, a screen at a time, as a visitor scrolling sees it.
          // The walk is made inside the page, a screen every frame of the
          // browser's (`__frame`, in visit): scroll, a frame on, read, and
          // scroll again in that same frame, so the browser is never left a
          // frame or two between steps. Stepped from out here with such a
          // pause, it now and then stopped drawing the page (`answered`).
          // Every scroll in this suite is instant and hands nothing back: the
          // browser's scrollTo returns a promise that settles when the scroll
          // is done, and page.evaluate would wait on it — half a second a
          // screen while the page scrolls smoothly
          // (server/test/e2e-suites.test.js).
          const tall = await page.evaluate(() => document.documentElement.scrollHeight);
          const side = await page.evaluate(async ([to, screen]) => {
            let seen = false;
            for (let y = 0; y < to; y += screen) {
              window.scrollTo({ top: y, behavior: 'instant' });
              await window.__frame();
              seen ||= document.documentElement.scrollWidth > window.innerWidth || window.scrollX !== 0;
            }
            return seen;
          }, [tall, 700]);
          const sideways = fold.wide > fold.screen || side;
          faults.push(...(await layoutFaults(page)).filter((f) => !faults.includes(f)));
          await page.evaluate(() => { window.scrollTo({ top: 0, behavior: 'instant' }); });
          check(`${where}: no sideways scroll`, !sideways, `${fold.wide} in ${fold.screen}`);
          check(`${where}: nothing overlaps, is cut off or leaves the screen`, faults.length === 0, faults.join(' | '));
          const bar = await page.evaluate(() => {
            const kids = [...document.querySelectorAll('.bar .wrap > *')].filter((el) => el.offsetParent !== null).map((el) => el.getBoundingClientRect());
            const mid = kids.map((r) => (r.top + r.bottom) / 2);
            return { height: document.querySelector('.bar').getBoundingClientRect().height, rows: Math.max(...mid) - Math.min(...mid) };
          });
          check(`${where}: the top bar is one row`, bar.height <= 76 && bar.rows < 6, JSON.stringify(bar));
          const contrast = await newWordsContrast(page);
          check(`${where}: the new words, and the headings over the drawings, pass AA contrast`, contrast.count >= 15 && contrast.ratio >= 4.5, JSON.stringify(contrast));
          const cards = await cardRows(page);
          const want = width >= 1040 ? '3' : width >= 640 ? '2,1' : '1,1,1';
          check(`${where}: the three groups sit ${want}, the last row reaching the edge`, cards.rows.join() === want && cards.flush, JSON.stringify(cards));
          const why = await whyLayout(page);
          check(`${where}: Why base.win's cards fill every row, none left alone beside an empty half`, why.rowsFull, JSON.stringify(why));
          check(`${where}: the large drawing's words are 12 px or more as drawn, and it is no taller than 720 px`, why.smallest >= 12 && why.tall <= 720, JSON.stringify(why));
          if (dark) check(`${where}: the large drawing sits on a pastel, not a glaring white`, why.lum < 0.95, JSON.stringify(why));
          if (dark) {
            // The bar's button is seen on the dark bar: its fill is far from the bar's.
            const lum = await page.evaluate(() => {
              const l = (el) => { const [r, g, b] = getComputedStyle(el).backgroundColor.match(/\d+/g).map(Number); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
              return [l(document.querySelector('.bar .btn')), l(document.querySelector('.bar'))];
            });
            check(`${where}: the bar's Start your campaign stands out from the bar`, lum[0] - lum[1] > 0.5, lum.join(' on '));
          }
          check(`${where}: no page error`, errors.length === 0, errors.join(' | '));
          if (SHOTS && !still) {
            await page.screenshot({ path: `${SHOTS}/fold-${width}-${dark ? 'dark' : 'light'}.png` });
            if (width === 1440 || width === 390) await page.screenshot({ path: `${SHOTS}/full-${width}-${dark ? 'dark' : 'light'}.png`, fullPage: true });
          }
        });
      }
    }
  }

  // ── 2. What the page says and where its links go ──
  {
    const { ctx, page, asked, scripts } = await visit();
    const says = await page.evaluate(() => ({
      h1: [...document.querySelectorAll('h1')].map((h) => h.textContent.replace(/\s+/g, ' ').trim()),
      book: [...document.querySelectorAll('a')].filter((a) => /book a call/i.test(a.textContent)).map((a) => `${a.href} ${a.target} ${a.rel}`),
      mail: [...document.querySelectorAll('a')].filter((a) => /@/.test(a.textContent)).map((a) => `${a.getAttribute('href')} ${a.textContent.trim()}`),
      text: document.body.innerText,
      scripts: [...document.scripts].filter((s) => s.src).map((s) => s.src),
      sheets: document.querySelectorAll('link[rel~="stylesheet"]').length,
    }));
    check('one h1: Campaigns win here', says.h1.length === 1 && says.h1[0] === 'Campaigns win here', says.h1.join(' | '));
    check('every Book a call is the booking page, in a new tab that cannot reach back', says.book.length >= 4 && says.book.every((b) => b === `${BOOKING} _blank noopener noreferrer`), says.book.join(' | '));
    check('the address is a mail link, shown as itself', says.mail.length >= 2 && says.mail.every((m) => m === 'mailto:go@base.win go@base.win'), says.mail.join(' | '));
    const PRICE = 'Plans open in early 2027 and start at $0 a month. See all plans, with setup and donation fees in the small print.';
    const cost = await page.evaluate(() => [...document.querySelectorAll('details')].find((d) => /cost/i.test(d.querySelector('summary').textContent)).querySelector('p').textContent);
    // The price's other places: its card under Why base.win, in the answer's words, and the plans strip.
    const WHY_PRICE = `Every dollar you raise should go to the race, not to software. ${PRICE}`;
    const whyPrice = await page.evaluate(() => [...document.querySelectorAll('#why .why li')].filter((li) => /\$\d/.test(li.textContent)).map((li) => [[...li.querySelector('.num').childNodes].filter((n) => !n.classList?.contains('sr')).map((n) => n.textContent).join(''), li.querySelector('p').textContent]));
    check('the price\'s card under Why base.win: $0/mo, and the answer\'s words', JSON.stringify(whyPrice) === JSON.stringify([['$0/mo', WHY_PRICE]]), JSON.stringify(whyPrice));
    const plans = await page.evaluate(() => {
      const strip = document.querySelector('section[aria-labelledby="plans-h"]');
      return { cards: [...strip.querySelectorAll('li:not(.all)')].map((li) => li.innerText.replace(/\s+/g, ' ').trim()), all: strip.querySelector('.all a')?.getAttribute('href'), fees: [strip.querySelector('.fees a')?.getAttribute('href'), strip.querySelector('.fees a')?.textContent], before: !!(strip.compareDocumentPosition(document.getElementById('questions')) & Node.DOCUMENT_POSITION_FOLLOWING) };
    });
    check('the plans strip above the questions: Free $0/mo, Starter $19/mo, See all plans, and the fees in small print', JSON.stringify(plans) === JSON.stringify({ cards: ['Free $0/mo a month Any candidate starting out.', 'Starter $19/mo a month Campaigns that want the basics, with lower fees.'], all: '/pricing/', fees: ['/pricing/#fees', 'Setup and donation fees apply'], before: true }), JSON.stringify(plans));
    // Everywhere else, no price: the page's words without the answer, the card, the strip and the links named Pricing.
    const rest = await page.evaluate(() => {
      const copy = document.body.cloneNode(true);
      copy.querySelector('section[aria-labelledby="plans-h"]')?.remove();
      for (const el of copy.querySelectorAll('a[href="/pricing/"], script')) el.remove();
      for (const d of copy.querySelectorAll('details')) if (/cost/i.test(d.querySelector('summary').textContent) || /\$\d/.test(d.querySelector('summary').textContent)) d.remove();
      return copy.textContent.replace(/\s+/g, ' ');
    });
    check('the price is the owner\'s words in its answer, and no other price on the page', cost === PRICE && !/[$€£¥]\s?\d|\bpric|(?<!hands-)\bfree\b|per month|\bfees?\b|\d\s?%|0\.99|tell you on the call/i.test(rest), `${cost} || ${(rest.match(/.{0,40}(?:[$€£¥]\s?\d|\bpric|(?<!hands-)\bfree\b|\bfees?\b|\d\s?%).{0,40}/i) || [''])[0]}`);
    check('no line about which build this is, and no date', !/(?<!white-label )version|what changed|updated|(?<!press )release|\bbuild \d|\b20\d\d-\d\d/i.test(says.text));
    check('no style sheet, and no script from anywhere else but Google’s tag at its one address, added by the page’s script', JSON.stringify(says.scripts) === JSON.stringify([GTAG]) && says.sheets === 0, JSON.stringify(says));
    check('the only outside script asked for is Google’s tag, once', JSON.stringify(scripts) === JSON.stringify([GTAG]), scripts.join(' | '));
    check('the tag stand-in ran (the tag was answered, not refused)', (await page.evaluate(() => window.__gtag)) === 1);
    // The frame at work.
    await page.frameLocator('#demo-frame').locator('#b').waitFor();
    check('a wide screen loads the demo in the frame: its door, then the manager’s dashboard, and asks for nothing else', asked.join() === [DEMO, DEMO_DESK].join(), asked.join(' | '));
    // See what volunteers see, and back.
    const frameAt = async (want) => { for (let k = 0; k < 100 && !page.frames().some((f) => f.url() === want); k += 1) await sleep(50); return page.frames().some((f) => f.url() === want); };
    await page.locator('#demo-view').click();
    const field = [await frameAt(DEMO_FIELD), await page.locator('#demo-view').innerText()];
    await page.locator('#demo-view').click();
    const desk = [await frameAt(DEMO_DESK), await page.locator('#demo-view').innerText()];
    check('See what volunteers see shows the field app, and the toggle goes back to the manager’s dashboard', JSON.stringify([field, desk]) === JSON.stringify([[true, 'See the manager’s dashboard'], [true, 'See what volunteers see']]), JSON.stringify([field, desk, asked]));
    // Start your campaign: the main button, in the bar and the first block, to /start/.
    const start = await page.evaluate(() => [...document.querySelectorAll('.bar .btn.main, .hero .pitch .btn.main, .final .btn.main')].map((a) => `${a.getAttribute('href')} ${a.textContent.trim()}`));
    check('Start your campaign is the main button in the bar, the first block and the last', JSON.stringify(start) === JSON.stringify(Array(3).fill('/start/ Start your campaign')), JSON.stringify(start));
    const frame = await page.evaluate(() => { const r = document.getElementById('demo-frame').getBoundingClientRect(); return { h: r.height, title: document.getElementById('demo-frame').title }; });
    check('the frame has a title and a height kept for it', frame.title.length > 10 && frame.h >= 480, JSON.stringify(frame));
    // Book a call: a new tab, with no way back to this page.
    await page.locator('#questions a[data-book]').scrollIntoViewIfNeeded();
    const [tab] = await Promise.all([ctx.waitForEvent('page'), page.locator('#questions a[data-book]').click()]);
    await tab.waitForLoadState();
    check('Book a call opens the booking page in a new tab', tab.url() === BOOKING && (await tab.evaluate(() => window.opener === null)), tab.url());
    await tab.close();
    // Try the demo: down to the frame, and the keyboard with it.
    await page.locator('.final a.wide-only').click();
    await sleep(1500);
    const at = await page.evaluate(() => ({ id: document.activeElement.id, top: document.getElementById('demo').getBoundingClientRect().top }));
    check('Try the demo goes to the demo and takes the keyboard there', at.id === 'demo' && at.top >= 0 && at.top < 400, JSON.stringify(at));
    // A whole tile is the link.
    await page.evaluate(() => { history.replaceState(null, '', location.pathname); document.getElementById('can').scrollIntoView({ behavior: 'instant' }); });
    await sleep(1500);
    const tile = page.locator('.tile.t5');
    await tile.scrollIntoViewIfNeeded();
    await sleep(600);
    const box = await tile.boundingBox();
    await page.mouse.click(box.x + box.width - 30, box.y + box.height - 20);
    await sleep(100);
    check('a tile is a link anywhere on it', (await page.evaluate(() => location.hash)) === '#demo');
    await ctx.close();
  }

  // ── 3. Phones and touch screens: no frame ──
  for (const [what, opts] of [['a phone (390 wide)', { width: 390, height: 844, touch: true }], ['a small phone (320 wide)', { width: 320, height: 640, touch: true }], ['a wide touch screen', { width: 1024, height: 768, touch: true }]]) {
    const { ctx, page, asked, scripts } = await visit(opts);
    const says = await page.evaluate(() => {
      const seen = (el) => el.offsetParent !== null;
      return {
        frame: seen(document.getElementById('demo-frame')),
        tryInHero: [...document.querySelectorAll('.hero a')].filter((a) => seen(a) && a.textContent.trim() === 'Try the demo').map((a) => a.href),
        tryAll: [...document.querySelectorAll('a')].filter((a) => seen(a) && /^(Try|Open) the demo$/.test(a.textContent.trim())).map((a) => a.getAttribute('href')),
        bookInHero: [...document.querySelectorAll('.hero a[data-book]')].filter(seen).length,
        small: [...document.querySelectorAll('a, button, summary')].filter(seen).filter((el) => { const r = el.getBoundingClientRect(); return r.height < 44 && !el.closest('p') && !el.closest('.tile'); }).map((el) => el.textContent.trim().slice(0, 30)),
      };
    });
    await page.evaluate(() => { window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }); });
    await sleep(150);
    await seconds(page, 300);
    check(`${what}: the frame is not shown and the demo is not loaded`, !says.frame && asked.length === 0, asked.join(' | '));
    check(`${what}: the only outside script is Google’s tag`, JSON.stringify(scripts) === JSON.stringify([GTAG]), scripts.join(' | '));
    check(`${what}: one Try the demo in the first block, and it opens the demo; Book a call is further down`, says.tryInHero.length === 1 && says.tryInHero[0] === DEMO && says.bookInHero === 0, JSON.stringify(says));
    check(`${what}: every Try the demo opens the demo itself`, says.tryAll.length >= 3 && says.tryAll.every((h) => h === DEMO), says.tryAll.join(' | '));
    check(`${what}: every button is 44 px tall or more`, says.small.length === 0, says.small.join(' | '));
    check(`${what}: no invitation, however long the visit`, !(await offerShown(page)));
    await ctx.close();
  }

  // ── 4. The invitation over the demo ──
  {
    // After 3 clicks and 45 seconds.
    const { ctx, page, errors } = await visit();
    await page.frameLocator('#demo-frame').locator('#b').waitFor();
    check('not shown as the page opens', !(await offerShown(page)));
    await page.mouse.move(700, 300); // over the headline, not the frame
    await seconds(page, 200);
    await pointerAway(page);
    await page.mouse.wheel(0, 1200);
    await seconds(page, 100);
    check('not shown for reading or scrolling the page, however long', !(await offerShown(page)));
    await page.evaluate(() => { window.scrollTo({ top: 0, behavior: 'instant' }); });
    await sleep(1200);
    await clickInDemo(page, 2);
    await leaveFrame(page);
    await seconds(page, 50);
    check('two clicks in the demo are not enough', !(await offerShown(page)));
    await clickInDemo(page, 1);
    // The keyboard is in the demo; the pointer goes elsewhere.
    await pointerAway(page);
    await seconds(page, 1);
    const shown = await page.evaluate(() => {
      const o = document.getElementById('call-offer').getBoundingClientRect(), f = document.getElementById('demo-frame').getBoundingClientRect();
      const acts = [...document.querySelectorAll('#call-offer .acts > *')].map((el) => el.getBoundingClientRect());
      return {
        open: !document.getElementById('call-offer').hidden,
        focus: document.activeElement.id || document.activeElement.tagName,
        status: document.getElementById('status').textContent,
        inFrame: o.left >= f.left && o.right <= f.right && o.bottom <= f.bottom && o.top >= f.top + 96,
        height: o.height, frame: f.height, width: o.width,
        oneRow: Math.abs(acts[0].top - acts[1].top) < 2,
        small: [...document.querySelectorAll('#call-offer a, #call-offer button')].filter((el) => { const r = el.getBoundingClientRect(); return r.height < 44 || r.width < 44; }).length,
        role: document.getElementById('call-offer').getAttribute('role') + ' ' + document.getElementById('call-offer').getAttribute('aria-modal'),
      };
    });
    check('shown after the third click, once 45 seconds have passed since the first', shown.open);
    check('it does not take focus: the keyboard stays in the demo', shown.focus === 'demo-frame', shown.focus);
    check('it is said once, politely, to a screen reader', /^Want to see it with your own campaign\? Book a call\./.test(shown.status), shown.status);
    check('it sits in the lower corner of the frame, clear of the demo\'s own top bar', shown.inFrame, JSON.stringify(shown));
    check('it is small: 360 px wide at most, 40% of the frame\'s height at most, its two buttons on one row', shown.width <= 360 && shown.height <= shown.frame * 0.4 && shown.height <= 200 && shown.oneRow, JSON.stringify(shown));
    check('its buttons are 44 px or more each way; it is a dialog that does not block the page', shown.small === 0 && shown.role === 'dialog false', JSON.stringify(shown));
    check('with motion on it rises once', (await page.evaluate(() => { const c = getComputedStyle(document.getElementById('call-offer')); return `${c.animationName} ${c.animationIterationCount}`; })) === 'rise 1');
    if (SHOTS) { await page.evaluate(() => { document.querySelector('.demo').scrollIntoView({ block: 'end', behavior: 'instant' }); }); await sleep(200); await page.screenshot({ path: `${SHOTS}/popup-light.png` }); await page.locator('.demo').screenshot({ path: `${SHOTS}/popup-light-close.png` }); }
    // Tab from the frame reaches Book a call first, then Not now, then Close.
    await page.evaluate(() => document.getElementById('demo-frame').focus());
    const order = [];
    for (let k = 0; k < 6 && order.length < 3; k += 1) {
      await page.keyboard.press('Tab');
      const on = await page.evaluate(() => (document.activeElement.id === 'demo-frame' ? '' : (document.activeElement.id || document.activeElement.textContent.trim().slice(0, 11))));
      if (on) order.push(on);
    }
    check('Tab from the demo: Book a call, Not now, Close', order.join(' > ') === 'Book a call > offer-no > offer-x', order.join(' > '));
    await page.keyboard.press('Escape');
    const after = await page.evaluate(() => ({ open: !document.getElementById('call-offer').hidden, focus: document.activeElement.id, status: document.getElementById('status').textContent }));
    check('Esc closes it, hands the keyboard back to the demo and empties the spoken line', !after.open && after.focus === 'demo-frame' && after.status === '', JSON.stringify(after));
    await clickInDemo(page, 4);
    await seconds(page, 400);
    check('once closed it does not come back in the visit', !(await offerShown(page)));
    await page.reload({ waitUntil: 'load' });
    await page.frameLocator('#demo-frame').locator('#b').waitFor();
    await clickInDemo(page, 4);
    await seconds(page, 400);
    check('nor after a reload', !(await offerShown(page)));
    check('no page error with the invitation', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  for (const [what, press] of [['Not now', '#offer-no'], ['the ×', '#offer-x']]) {
    const { ctx, page } = await visit({ dark: true });
    await page.frameLocator('#demo-frame').locator('#b').waitFor();
    await clickInDemo(page, 3);
    await leaveFrame(page);
    await seconds(page, 40);
    const early = await offerShown(page);
    await seconds(page, 6);
    check(`three clicks: not at 40 seconds, shown by 46 (${what})`, !early && (await offerShown(page)), `at 40: ${early}; ${await page.evaluate(() => [document.hidden, document.activeElement.tagName, sessionStorage.getItem('bw-call-offer')].join())}`);
    if (SHOTS && press === '#offer-no') { await page.evaluate(() => { document.querySelector('.demo').scrollIntoView({ block: 'end', behavior: 'instant' }); }); await sleep(200); await page.screenshot({ path: `${SHOTS}/popup-dark.png` }); }
    await page.locator(press).click();
    check(`${what} closes it`, !(await offerShown(page)));
    await seconds(page, 400);
    check(`and it stays closed (${what})`, !(await offerShown(page)));
    await ctx.close();
  }
  {
    // Its own Book a call: the booking page, and the invitation goes.
    const { ctx, page } = await visit();
    await page.frameLocator('#demo-frame').locator('#b').waitFor();
    await clickInDemo(page, 3);
    await seconds(page, 46);
    const [tab] = await Promise.all([ctx.waitForEvent('page'), page.locator('#call-offer a[data-book]').click()]);
    check('the invitation\'s Book a call opens the booking page and closes the invitation', tab.url() === BOOKING && !(await offerShown(page)), tab.url());
    await ctx.close();
  }
  {
    // 60 seconds over the frame, with no click heard (an older demo, or a
    // copy of this page at another address, which the demo does not tell).
    // This headless browser does not always tell the page that the pointer
    // crossed into a frame from another site (a real one does), so the
    // suite says it the way the browser would: pointerenter and
    // pointerleave on the frame.
    const { ctx, page } = await visit();
    await page.frameLocator('#demo-frame').locator('#b').waitFor();
    const pointerOverFrame = (p) => p.evaluate(() => document.getElementById('demo-frame').dispatchEvent(new PointerEvent('pointerenter')));
    const pointerAway = (p) => p.evaluate(() => document.getElementById('demo-frame').dispatchEvent(new PointerEvent('pointerleave')));
    await pointerOverFrame(page);
    await seconds(page, 30);
    await pointerAway(page);
    await seconds(page, 300);
    check('the pointer over the frame for 30 seconds, then away: not shown', !(await offerShown(page)));
    await pointerOverFrame(page);
    await seconds(page, 25);
    const early = await offerShown(page);
    await seconds(page, 6);
    check('the pointer over the frame for 60 seconds in all: shown', !early && (await offerShown(page)));
    // The frame scrolled out of sight closes it.
    await page.evaluate(() => { window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }); });
    await page.waitForFunction(() => document.getElementById('call-offer').hidden, null, { timeout: 5000 }).catch(() => {});
    check('it closes when the frame is scrolled out of sight', !(await offerShown(page)));
    await ctx.close();
  }
  {
    // One click, then the keyboard stays in the demo for a minute: the
    // page can see that its frame holds the focus.
    const { ctx, page } = await visit();
    await page.frameLocator('#demo-frame').locator('#b').waitFor();
    await clickInDemo(page, 1);
    await pointerAway(page);
    await seconds(page, 50);
    const early = await offerShown(page);
    await seconds(page, 12);
    check('one click, then the keyboard in the demo for 60 seconds: shown', !early && (await offerShown(page)), `at 50: ${early}`);
    await ctx.close();
  }
  {
    // Words from anywhere but the demo's address are not heard.
    const { ctx, page } = await visit();
    await page.frameLocator('#demo-frame').locator('#b').waitFor();
    await page.evaluate(() => { for (let k = 1; k < 9; k += 1) window.postMessage({ source: 'base.win-demo', clicks: k }, '*'); });
    await seconds(page, 300);
    check('a "click" said from another address is not heard', !(await offerShown(page)));
    // Time with the page behind another tab does not count.
    await clickInDemo(page, 3);
    await leaveFrame(page);
    await page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }));
    await seconds(page, 300);
    check('time with the page behind another tab does not count', !(await offerShown(page)));
    await page.evaluate(() => { delete document.hidden; });
    await seconds(page, 46);
    check('and counts again once it is in front', await offerShown(page));
    await ctx.close();
  }
  {
    // The demo scrolled out of sight when the time comes: the invitation
    // waits for it, unspent and unsaid, and shows once it is back.
    const { ctx, page } = await visit();
    await page.frameLocator('#demo-frame').locator('#b').waitFor();
    await clickInDemo(page, 3);
    await leaveFrame(page);
    await page.evaluate(() => { window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }); });
    await sleep(600);
    await seconds(page, 120);
    const away = await page.evaluate(() => ({ open: !document.getElementById('call-offer').hidden, spent: sessionStorage.getItem('bw-call-offer'), said: document.getElementById('status').textContent }));
    check('with the demo out of sight it waits: not shown, not spent, not said', !away.open && away.spent === null && away.said === '', JSON.stringify(away));
    await page.evaluate(() => { document.querySelector('.demo').scrollIntoView({ block: 'center', behavior: 'instant' }); });
    await sleep(600);
    await seconds(page, 1);
    check('and it shows once the demo is back in sight', await offerShown(page));
    await ctx.close();
  }
  {
    // Clicks said by another demo window, not this page's own frame, are
    // not counted.
    const { ctx, page } = await visit();
    await page.frameLocator('#demo-frame').locator('#b').waitFor();
    await page.evaluate((src) => { const f = document.createElement('iframe'); f.id = 'other'; f.src = src; f.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:120px;z-index:99'; document.body.append(f); }, DEMO);
    const other = page.frameLocator('#other').locator('#b');
    await other.waitFor();
    for (let k = 0; k < 3; k += 1) {
      const want = (await page.evaluate(() => window.__heard)) + 1;
      for (let tries = 0; tries < 3 && (await page.evaluate(() => window.__heard)) < want; tries += 1) {
        await other.click();
        for (let w = 0; w < 40 && (await page.evaluate(() => window.__heard)) < want; w += 1) await sleep(50);
      }
    }
    const heard = await page.evaluate(() => window.__heard);
    await leaveFrame(page);
    await page.evaluate(() => document.getElementById('other').remove());
    await seconds(page, 120);
    check('clicks from another demo window are not counted', heard >= 3 && !(await offerShown(page)), `heard ${heard}`);
    await ctx.close();
  }
  {
    // The keyboard in the demo frame shows a ring round the demo, as every
    // other stop on the page has one.
    const { ctx, page } = await visit();
    await page.frameLocator('#demo-frame').locator('#b').waitFor();
    const ring = () => page.evaluate(() => { const c = getComputedStyle(document.querySelector('.demo')); return `${c.outlineStyle} ${c.outlineWidth}`; });
    const before = await ring();
    await page.evaluate(() => document.querySelector('.chrome a[target]').focus());
    await page.keyboard.press('Tab');
    await seconds(page, 0.5);
    const at = await page.evaluate(() => document.activeElement.id);
    const during = await ring();
    await page.keyboard.press('Shift+Tab');
    await seconds(page, 0.5);
    const after = await ring();
    check('Tab into the demo: a ring round it, none before and none after', at === 'demo-frame' && before.startsWith('none') && during === 'solid 3px' && after.startsWith('none'), `${at}: ${before}, then ${during}, then ${after}`);
    await ctx.close();
  }
  {
    // Dark: the cards on the colour blocks keep their ink shadow, as in light.
    const { ctx, page } = await visit({ dark: true });
    const drops = await page.evaluate(() => [...document.querySelectorAll('.block .tile, .block .who, .block .quote')].map((el) => getComputedStyle(el).boxShadow));
    check('dark: the cards on the colour blocks cast an ink shadow', drops.length >= 12 && drops.every((d) => d.startsWith('rgb(27, 24, 56)')), [...new Set(drops)].join(' | '));
    await ctx.close();
  }
  {
    // Book a call pressed first: never asked.
    const { ctx, page } = await visit();
    await page.frameLocator('#demo-frame').locator('#b').waitFor();
    const [tab] = await Promise.all([ctx.waitForEvent('page'), page.locator('footer a[data-book]').click()]);
    await tab.close();
    await page.evaluate(() => { window.scrollTo({ top: 0, behavior: 'instant' }); });
    await clickInDemo(page, 5);
    await seconds(page, 400);
    check('someone who already pressed Book a call is never asked', !(await offerShown(page)));
    await ctx.close();
  }
  {
    // Reduced motion: it is simply there, and gone.
    const { ctx, page } = await visit({ still: true });
    await page.frameLocator('#demo-frame').locator('#b').waitFor();
    await clickInDemo(page, 3);
    await seconds(page, 46);
    const moving = await page.evaluate(() => ({ open: !document.getElementById('call-offer').hidden, running: document.getAnimations().length, name: getComputedStyle(document.getElementById('call-offer')).animationName, smooth: getComputedStyle(document.documentElement).scrollBehavior }));
    check('with reduced motion it appears with no animation, and nothing on the page moves', moving.open && moving.running === 0 && moving.smooth === 'auto' && moving.name === 'none', JSON.stringify(moving));
    await ctx.close();
  }

  // ── 7. What the owner added ──
  for (const dark of [false, true]) {
    const { ctx, page, errors } = await visit({ dark, clock: false });
    const mode = dark ? 'dark' : 'light';
    const says = await page.evaluate(() => ({
      quote: document.querySelector('.quote blockquote')?.innerText.trim(),
      by: document.querySelector('.quote figcaption')?.innerText.trim(),
      quotes: document.querySelectorAll('blockquote').length,
      who: [...document.querySelectorAll('.who h3')].map((h) => h.innerText.trim()),
      site: document.querySelector('.tile.t6 h3 a').childNodes[0].firstChild.textContent.trim(),
      siteArt: [...document.querySelectorAll('.tile.t6 .art text')].map((t) => t.textContent),
      tape: document.querySelector('.tape p').textContent,
      chips: [...document.querySelectorAll('.chips li')].filter((li) => li.querySelector('svg') && li.offsetParent !== null).length,
      qs: [...document.querySelectorAll('.qs summary')].map((q) => q.textContent.trim()),
      made: document.querySelector('footer .made')?.innerText.trim(),
    }));
    check(`${mode}: the campaign manager's words, said by a municipal campaign manager, and no other quote`, says.quote === 'base.win helped us to more than triple our support in just weeks' && says.by === 'Municipal campaign manager' && says.quotes === 1, JSON.stringify(says));
    check(`${mode}: who it's for: local candidates and slates, nomination and leadership races, organizations`, says.who.join(' | ') === 'Local candidates and slates | Nomination and leadership races | Organizations', says.who.join(' | '));
    check(`${mode}: the Website tile shows a site on its own domain, built on base.win`, says.site === 'Website' && says.siteArt.join() === 'yourcampaign.org,Built on base.win', JSON.stringify([says.site, says.siteArt]));
    check(`${mode}: the tape says Website, Email, Texts, Social and Training, and never Your website`, ['Website', 'Email', 'Texts', 'Social', 'Training'].every((w) => says.tape.includes(w)) && !/your website/i.test(says.tape), says.tape.slice(0, 120));
    // The address and badge on the Website tile, as drawn on screen, at every width.
    const drawn = [];
    for (const width of [1440, 1280, 1024, 900, 820, 720, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      drawn.push(await page.evaluate((w) => {
        const svg = document.querySelector('.tile.t6 .art');
        const k = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
        return [w, ...[...svg.querySelectorAll('text')].map((t) => +(parseFloat(getComputedStyle(t).fontSize) * k).toFixed(1))];
      }, width));
    }
    // The Events tile (b15) and, after it, the integrations tile (Dec 3,
    // 2026): the last two, side by side and the same size wherever there are
    // columns (half the row each), one above the other on a phone; no tile
    // left alone on a row at any width.
    const events = [];
    for (const width of [1440, 1024, 720, 390]) {
      await page.setViewportSize({ width, height: 900 });
      events.push(await page.evaluate((w) => {
        const tiles = [...document.querySelectorAll('.bento > .tile')];
        const [ev, mix] = tiles.slice(-2), e = ev.getBoundingClientRect(), m = mix.getBoundingClientRect();
        const b = document.querySelector('.bento').getBoundingClientRect();
        const rows = {};
        for (const t of tiles) { const r = t.getBoundingClientRect(); rows[Math.round(r.top)] = (rows[Math.round(r.top)] ?? 0) + r.width; }
        return { w, last: ev.classList.contains('t11') && mix.classList.contains('t12'), h: [ev, mix].map((t) => t.querySelector('h3').innerText.trim()),
          paired: w >= 680 ? Math.abs(e.top - m.top) < 1 && Math.abs(e.width - m.width) < 1 && e.width < b.width / 2 : m.top > e.bottom,
          full: Object.values(rows).every((x) => x > b.width - 41) };
      }, width));
    }
    check(`${mode}: Events and tickets then Calendar, files and other integrations close the list, side by side wherever there are columns, every row full`, events.every((e) => e.last && e.paired && e.full && /^Events and tickets/.test(e.h[0]) && /^Calendar, files and other integrations/.test(e.h[1])), JSON.stringify(events));
    check(`${mode}: the tape says Events`, says.tape.includes('Events'), says.tape.slice(0, 120));
    await page.setViewportSize({ width: 1440, height: 900 });
    check(`${mode}: yourcampaign.org and Built on base.win are drawn at 12 px or more at every width`, drawn.every(([, ...z]) => z.length === 2 && z.every((v) => v >= 12)), JSON.stringify(drawn));
    const plain = await page.evaluate(() => ({
      hero: document.querySelector('.hero .pitch p').innerText.trim(),
      url: document.querySelector('.url').innerText.replace(/\s+/g, ' ').trim(),
      region: document.querySelector('.proof').getAttribute('aria-label'),
      your: /your website/i.test(document.body.innerText),
    }));
    check(`${mode}: the hero says a website, the sign-in address says it is for signing in, the checkmarks are At a glance`, plain.hero === 'The operating system for your campaign: your people, map, field, money, and message in one walled workspace.' && /^Team sign-in yourcampaign\.base\.win$/.test(plain.url) && plain.region === 'At a glance' && !plain.your, JSON.stringify(plain));
    check(`${mode}: six or more checkmarks under the tape`, says.chips >= 6, String(says.chips));
    check(`${mode}: the three new questions`, ['How long does it take to get started?', 'Do you offer customized solutions?', 'Do you work worldwide?'].every((q) => says.qs.includes(q)), says.qs.join(' | '));
    // The leaf: red, on its white disc, seen on the footer, the last thing on the page.
    const leaf = await page.evaluate(() => {
      const svg = document.querySelector('footer .made .leaf');
      const r = svg.getBoundingClientRect();
      // Every block above the footer (the drawings behind a block are clipped to it).
      const lows = [...document.querySelectorAll('main > *, body > header')].map((el) => el.getBoundingClientRect().bottom + window.scrollY);
      return {
        hidden: svg.getAttribute('aria-hidden'), w: r.width, h: r.height,
        fill: getComputedStyle(svg.querySelector('path')).fill, disc: getComputedStyle(svg).backgroundColor, footer: getComputedStyle(document.querySelector('footer')).backgroundColor,
        last: r.top + window.scrollY > Math.max(...lows) && document.querySelector('footer .wrap').lastElementChild.classList.contains('made')
          && [...document.querySelectorAll('footer .wrap > *')].every((el) => el.classList.contains('made') || el.getBoundingClientRect().bottom <= r.top),
      };
    });
    check(`${mode}: made and run from Vancouver, Canada, the last line, with a red maple leaf on a white disc, kept from screen readers`, says.made === 'Made and run from Vancouver, Canada' && leaf.hidden === 'true' && leaf.w >= 32 && leaf.fill === 'rgb(216, 6, 33)' && leaf.disc === 'rgb(255, 255, 255)' && leaf.last, JSON.stringify(leaf));
    // The drawings never take a click or the keyboard.
    const deco = await page.evaluate(() => ({
      blocks: document.querySelectorAll('.deco').length,
      all: [...document.querySelectorAll('.deco')].every((d) => d.getAttribute('aria-hidden') === 'true' && getComputedStyle(d).pointerEvents === 'none' && !d.querySelector('a, button, [tabindex]')),
    }));
    check(`${mode}: the drawings behind the blocks are hidden from screen readers and take no click`, deco.blocks >= 6 && deco.all, JSON.stringify(deco));
    check(`${mode}: no page error`, errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  // Reduced motion: scrolling the whole page, nothing moves but the page.
  // Walked as section 1 walks it: inside the page, a screen every frame, in
  // a visit that is made again if the browser stops answering.
  await answered('reduced motion, the whole page scrolled', { still: true, clock: false }, async ({ page }, check) => {
    const where = () => page.evaluate(() => [...document.querySelectorAll('.deco > *, .ico, .crowd, .quote, .leaf, .who')].map((el) => { const r = el.getBoundingClientRect(); return `${Math.round(r.left)},${Math.round(r.top + window.scrollY)}`; }).join(' '));
    const before = await where();
    const tall = await page.evaluate(() => document.documentElement.scrollHeight);
    const running = await page.evaluate(async ([to, screen]) => {
      let count = 0;
      for (let y = 0; y < to; y += screen) {
        window.scrollTo({ top: y, behavior: 'instant' });
        await window.__frame();
        count += document.getAnimations().length;
      }
      return count;
    }, [tall, 500]);
    const after = await where();
    check('reduced motion: scrolling the page, no drawing, card or quote moves, and nothing animates', running === 0 && before === after, `animations ${running}`);
  });
  {
    // Every 20 px from 320 to 1440: no drawing behind a block sits on a
    // line of its words. Each line's own box (not the element's) is set
    // against each drawing's box; the soft circles are left out, as their
    // colour is checked for contrast above.
    const clash = (page) => page.evaluate(() => {
      const out = [];
      const cross = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
      for (const deco of document.querySelectorAll('.deco')) {
        const art = [...deco.querySelectorAll(':scope > svg')].filter((s) => getComputedStyle(s).display !== 'none').map((s) => ({ s, r: s.getBoundingClientRect() }));
        const walk = document.createTreeWalker(deco.parentElement, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent.trim() || n.parentElement.closest('svg, .deco, .tape, .offer, .sr, [hidden]') || n.parentElement.offsetParent === null) continue;
          // Words on their own card (the quote, a kind of campaign) are over it, not over the drawings.
          let card = false;
          for (let e = n.parentElement; e && e !== deco.parentElement; e = e.parentElement) if ((getComputedStyle(e).backgroundColor.match(/[\d.]+/g)?.[3] ?? 1) > 0.5 && getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)') card = true;
          if (card) continue;
          const range = document.createRange(); range.selectNodeContents(n);
          for (const line of range.getClientRects()) {
            for (const { s, r } of art) if (cross(line, r)) out.push(`${deco.parentElement.className.split(' ')[1] ?? deco.parentElement.className}: a drawing (${s.getAttribute('style').slice(0, 40)}) on "${n.textContent.trim().slice(0, 24)}"`);
          }
        }
      }
      return [...new Set(out)];
    });
    const found = [];
    for (const touch of [true, false]) {
      const { ctx, page } = await visit({ width: touch ? 320 : 720, still: true, clock: false, touch });
      for (let width = touch ? 320 : 720; width <= (touch ? 700 : 1440); width += 20) {
        await page.setViewportSize({ width, height: 900 });
        await sleep(20);
        for (const f of await clash(page)) found.push(`${width}: ${f}`);
      }
      await ctx.close();
    }
    check('every 20 px from 320 to 1440: no drawing behind a block sits on its words', found.length === 0, found.join(' | '));
    // The quote card is fitted to its words: no wide empty end.
    const empty = [];
    for (const width of [980, 1100, 1280, 1440]) {
      const { ctx, page } = await visit({ width, still: true, clock: false });
      const gap = await page.evaluate(() => {
        const card = document.querySelector('.quote'); const cs = getComputedStyle(card);
        const inner = card.getBoundingClientRect().right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
        const range = document.createRange(); range.selectNodeContents(card.querySelector('blockquote p'));
        const right = Math.max(...[...range.getClientRects()].map((r) => r.right));
        return { gap: Math.round(inner - right), width: Math.round(card.getBoundingClientRect().width) };
      });
      if (gap.gap > gap.width * 0.15) empty.push(`${width}: ${JSON.stringify(gap)}`);
      await ctx.close();
    }
    check('the quote card is fitted to its words (its empty end under 15% of it), 980 to 1440', empty.length === 0, empty.join(' | '));
  }

  // ── 8. The email sign-up ──
  {
    const card = (page) => page.evaluate(() => {
      const el = document.getElementById('signup');
      const r = el.getBoundingClientRect();
      const offer = document.getElementById('call-offer').getBoundingClientRect();
      const cookies = document.getElementById('cookies');
      const cross = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return {
        open: !el.hidden,
        inside: r.left >= 15.5 && r.right <= window.innerWidth - 15.5 && r.top >= 0 && r.bottom <= window.innerHeight,
        right: Math.round(window.innerWidth - r.right), left: Math.round(r.left), width: Math.round(r.width),
        overCookies: !cookies.hidden && cross(r, cookies.getBoundingClientRect()),
        overOffer: !document.getElementById('call-offer').hidden && cross(r, offer),
        small: [...el.querySelectorAll('button, input:not([type=checkbox]):not([tabindex="-1"]), label.tick')].filter((x) => x.offsetParent !== null).filter((x) => x.getBoundingClientRect().height < 44).map((x) => x.id || x.textContent.trim().slice(0, 20)),
        cut: [...el.querySelectorAll('h2, p, label, button')].filter((x) => x.offsetParent !== null && x.scrollWidth > x.clientWidth + 1).map((x) => x.id || x.tagName),
        focus: document.activeElement.id || document.activeElement.tagName,
        status: document.getElementById('status').textContent,
        anim: getComputedStyle(el).animationName,
        sideways: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    for (const [width, height, touch] of [[1440, 900, false], [720, 900, false], [390, 844, true], [320, 640, true]]) {
      for (const dark of [false, true]) {
        for (const still of [false, true]) {
          const where = `sign-up, ${width} wide, ${dark ? 'dark' : 'light'}, ${still ? 'reduced motion' : 'motion'}`;
          const { ctx, page, errors } = await visit({ width, height, dark, still, touch, signup: true });
          await seconds(page, 60);
          const first = await card(page);
          check(`${where}: not while the cookie choice is asked`, !first.open && !first.overCookies, JSON.stringify(first));
          await page.locator('#cookies-no').click();
          await seconds(page, 41);
          const c = await card(page);
          check(`${where}: shown after 40 seconds in front, without taking focus, and said once`, c.open && c.focus === 'BODY' && /^Get base\.win news/.test(c.status), JSON.stringify(c));
          check(`${where}: inside the screen with a 16 px gutter, ${touch || width < 720 ? 'a sheet across it' : 'in the bottom right corner'}`, c.inside && (touch || width < 720 ? c.left === 16 && c.right === 16 : c.right === 16 && c.width <= 400), JSON.stringify(c));
          check(`${where}: no sideways scroll, nothing cut off, nothing under 44 px, over neither the cookie choice nor the invitation`, !c.sideways && c.cut.length === 0 && c.small.length === 0 && !c.overCookies && !c.overOffer, JSON.stringify(c));
          check(`${where}: ${still ? 'nothing moves' : 'it rises once'}`, still ? c.anim === 'none' : c.anim === 'rise', c.anim);
          if (SHOTS && width !== 720 && !still) await page.screenshot({ path: `${SHOTS}/signup-${width}-${dark ? 'dark' : 'light'}.png` });
          check(`${where}: no page error`, errors.length === 0, errors.join(' | '));
          await ctx.close();
        }
      }
    }
    {
      // The page without the card's link to the privacy policy: no card,
      // however long or far the visit, and no button for it.
      const { ctx, page } = await visit();
      await page.locator('#cookies-no').click();
      await seconds(page, 120);
      await page.mouse.wheel(0, 20000);
      await seconds(page, 2);
      const off = await page.evaluate(() => [document.getElementById('signup').hidden, document.getElementById('su-open').offsetParent === null, localStorage.getItem('bw-signup')].join());
      check('sign-up: off without its link to the privacy policy', off === 'true,true,', off);
      await ctx.close();
    }
    {
      // The card first, then the invitation's conditions met: the invitation
      // waits while the card is open, and comes once it is closed.
      const { ctx, page } = await visit({ signup: true });
      await page.locator('#cookies-no').click();
      await seconds(page, 41);
      const first = await card(page);
      await page.frameLocator('#demo-frame').locator('#b').waitFor();
      await page.evaluate(() => document.getElementById('demo-frame').dispatchEvent(new PointerEvent('pointerenter')));
      await seconds(page, 62);
      const both = await page.evaluate(() => [!document.getElementById('signup').hidden, !document.getElementById('call-offer').hidden].join());
      check('sign-up open first: the invitation does not come over it or under it', first.open && both === 'true,false', `${first.open} ${both}`);
      await page.locator('#su-x').click();
      await seconds(page, 1);
      const after = await page.evaluate(() => [!document.getElementById('signup').hidden, !document.getElementById('call-offer').hidden].join());
      check('sign-up closed: then the invitation shows, alone', after === 'false,true', after);
      await ctx.close();
    }
    {
      // Esc, and the × , close it and keep the no: not again, even after a reload.
      const { ctx, page } = await visit({ signup: true });
      await page.locator('#cookies-no').click();
      await seconds(page, 41);
      await page.keyboard.press('Escape');
      const after = await page.evaluate(() => [document.getElementById('signup').hidden, localStorage.getItem('bw-signup')].join());
      check('sign-up: Esc closes it and keeps the no', after === 'true,no', after);
      await page.reload({ waitUntil: 'load' });
      await seconds(page, 120);
      await page.mouse.wheel(0, 20000);
      await seconds(page, 2);
      check('sign-up: not again after a no, however long or far the visit', !(await card(page)).open);
      // The button in the last block opens it, the email box focused; the × gives focus back.
      await page.locator('#su-open').scrollIntoViewIfNeeded();
      await page.locator('#su-open').focus();
      await page.keyboard.press('Enter');
      const opened = await card(page);
      check('sign-up: Get base.win news by email opens it, the email box focused', opened.open && opened.focus === 'su-e', JSON.stringify(opened));
      await page.locator('#su-x').click();
      const back = await card(page);
      check('sign-up: the × closes it and gives focus back to the button', !back.open && back.focus === 'su-open', JSON.stringify(back));
      await ctx.close();
    }
    {
      // A sign-up: the box must be ticked (the browser asks first), then the
      // yes is sent with no cookies, and thanks is said where it is heard.
      const { ctx, page, sent, errors } = await visit({ hq: 'ok', signup: true });
      await page.locator('#cookies-no').click();
      await page.evaluate(() => { document.cookie = 'bw_test=1; path=/'; });
      await page.locator('#su-open').click();
      await page.locator('#su-e').fill('reader@example.org');
      await page.locator('#su-go').click();
      await sleep(200);
      check('sign-up: an unticked box is never sent', sent.length === 0, JSON.stringify(sent));
      await page.locator('#su-c').check();
      await page.locator('#su-go').click();
      await page.waitForFunction(() => document.getElementById('su-ok').textContent !== '', null, { timeout: 5000 }).catch(() => {});
      const s = sent[0] || { headers: {}, body: {} };
      check('sign-up: posted to hq’s newsletter form, a plain form body asking for JSON, with no cookies', sent.length === 1 && s.method === 'POST' && /application\/x-www-form-urlencoded/.test(s.headers['content-type'] || '') && s.headers.accept === 'application/json' && !s.headers.cookie, JSON.stringify(s));
      check('sign-up: the box’s yes, a retry key, where it came from, and an empty bots’ field', s.body.email === 'reader@example.org' && s.body.consent_email === '1' && /^[0-9a-f-]{36}$/.test(s.body.client_key || '') && s.body.source === 'base.win-website' && s.body.website === '', JSON.stringify(s.body));
      const done = await page.evaluate(() => [document.getElementById('su-ok').textContent, document.getElementById('su-f').hidden, localStorage.getItem('bw-signup')].join('|'));
      check('sign-up: thanks, said where a screen reader hears it, and kept as done', done === 'Thanks, you’re on the list.|true|done', done);
      check('sign-up: no page error', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
    for (const [hq, want] of [['down', /^We couldn’t reach the sign-up just now\. Try again later, or write to go@base\.win\.$/], [429, /^Too many tries from here\. Wait a minute and try again\.$/], [400, /^Enter a valid email\.$/]]) {
      // hq not there yet (or busy, or refusing): a friendly line, and the page carries on.
      const { ctx, page, errors, sent } = await visit({ hq, signup: true });
      await page.locator('#cookies-no').click();
      await page.locator('#su-open').click();
      await page.locator('#su-e').fill('reader@example.org');
      await page.locator('#su-c').check();
      await page.locator('#su-go').click();
      await page.waitForFunction(() => document.getElementById('su-err').textContent !== '', null, { timeout: 5000 }).catch(() => {});
      const said = await page.evaluate(() => ({ err: document.getElementById('su-err').textContent, role: document.getElementById('su-err').getAttribute('role'), form: !document.getElementById('su-f').hidden, kept: localStorage.getItem('bw-signup') }));
      check(`sign-up, hq ${hq}: ${want.source.slice(1, 30)}…, in an alert, the form still there`, want.test(said.err) && said.role === 'alert' && said.form && said.kept !== 'done', JSON.stringify(said));
      await page.locator('#su-go').click();
      await sleep(300);
      check(`sign-up, hq ${hq}: a retry sends the same key`, sent.length === 2 && sent[0].body.client_key === sent[1].body.client_key, JSON.stringify(sent.map((x) => x.body.client_key)));
      check(`sign-up, hq ${hq}: no page error`, errors.filter((e) => !/Failed to load resource|net::ERR_/.test(e)).length === 0, errors.join(' | '));
      await ctx.close();
    }
  }

  // ── 8b. The sign-up and the cookie choice: never both at once ──
  {
    const both = (page) => page.evaluate(() => {
      const seen = (id) => { const el = document.getElementById(id); return !el.hidden && el.getBoundingClientRect().height > 0; };
      return { signup: seen('signup'), cookies: seen('cookies'), kept: localStorage.getItem('bw-cookies'), ga: /(?:^|; )_ga=/.test(document.cookie) };
    });
    for (const [width, height, touch] of [[1440, 900, false], [390, 844, true]]) {
      const where = `sign-up and cookie choice, ${width} wide`;
      const { ctx, page, errors } = await visit({ width, height, touch, signup: true });
      // Never by itself while the choice is asked, however long or far.
      await seconds(page, 120);
      await page.mouse.wheel(0, 20000);
      await seconds(page, 2);
      const waiting = await both(page);
      check(`${where}: while the cookie choice is asked, the card waits, however long or far the visit`, waiting.cookies && !waiting.signup, JSON.stringify(waiting));
      // Opened from its button: the choice steps aside, unanswered.
      await page.locator('#su-open').scrollIntoViewIfNeeded();
      await page.locator('#su-open').click();
      const opened = await both(page);
      check(`${where}: opened from its button, the card alone; the choice steps aside unanswered`, opened.signup && !opened.cookies && opened.kept === null && !opened.ga, JSON.stringify(opened));
      await page.locator('#su-no').click();
      const closed = await both(page);
      check(`${where}: the card closed, the cookie choice is back, still unanswered`, !closed.signup && closed.cookies && closed.kept === null && !closed.ga, JSON.stringify(closed));
      // Change your cookie choice with the card open: the card closes, the choice alone.
      await page.locator('#cookies-no').click();
      await page.locator('#su-open').click();
      await page.evaluate(() => { const b = document.getElementById('cookie-choice'); b.closest('details').open = true; b.scrollIntoView({ block: 'start', behavior: 'instant' }); window.scrollBy({ top: -120, behavior: 'instant' }); });
      await page.locator('#cookie-choice').click({ timeout: 5000 });
      const changed = await both(page);
      check(`${where}: Change your cookie choice with the card open: the card closes, the choice alone`, !changed.signup && changed.cookies, JSON.stringify(changed));
      check(`${where}: no page error`, errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
  }

  // ── 8c. The privacy policy: reached from the card and the footer ──
  {
    for (const [width, touch] of [[1440, false], [390, true], [320, true]]) {
      for (const dark of [false, true]) {
        const where = `privacy policy, ${width} wide, ${dark ? 'dark' : 'light'}`;
        const { ctx, page, asked, errors, tag } = await visit({ width, height: touch ? 844 : 900, dark, touch, clock: false, signup: true });
        const links = await page.evaluate(() => [document.getElementById('su-pv')?.getAttribute('href'), document.querySelector('footer a.pv')?.getAttribute('href')]);
        check(`${where}: the card and the footer link it`, links.every((h) => h === '/privacy.html'), JSON.stringify(links));
        const before = asked.length + tag.length;
        await page.goto(`${AT}privacy.html`, { waitUntil: 'load' });
        const p = await page.evaluate(() => ({
          title: document.title,
          h1: document.querySelector('h1')?.textContent,
          sideways: document.documentElement.scrollWidth > window.innerWidth,
          small: [...document.querySelectorAll('.toc a, header a, footer a')].filter((a) => { const r = a.getBoundingClientRect(); return r.width && r.height < 44; }).map((a) => a.textContent.trim()).slice(0, 5),
          ink: getComputedStyle(document.body).color,
          ground: getComputedStyle(document.body).backgroundColor,
          home: document.querySelector('.mark')?.getAttribute('href'),
          cookies: document.cookie,
        }));
        check(`${where}: its title and heading`, p.title === 'Privacy policy · base.win' && p.h1 === 'Privacy policy', JSON.stringify(p));
        check(`${where}: no sideways scroll, every link outside the text 44 px tall or more, back to the front page`, !p.sideways && p.small.length === 0 && p.home === '/', JSON.stringify(p));
        check(`${where}: ${dark ? 'light words on the dark ground' : 'dark words on the light ground'}`, dark ? p.ground === 'rgb(21, 19, 43)' : p.ground === 'rgb(255, 250, 240)', JSON.stringify(p));
        check(`${where}: it asks nothing from outside and sets no cookie`, asked.length + tag.length === before && p.cookies === '', JSON.stringify(asked.slice(before)));
        if (SHOTS && width !== 390) await page.screenshot({ path: `${SHOTS}/privacy-${width}-${dark ? 'dark' : 'light'}.png`, fullPage: true });
        check(`${where}: no page error`, errors.length === 0, errors.join(' | '));
        await ctx.close();
      }
    }
  }

  // ── 9. Google's tag, and no _ga cookie before a yes ──
  {
    const ga = async (ctx, page) => ({ page: await page.evaluate(() => /(?:^|; )_ga=/.test(document.cookie)), jar: (await ctx.cookies()).filter((c) => /^_ga/.test(c.name)).map((c) => c.name) });
    const none = (g) => !g.page && g.jar.length === 0;
    {
      const { ctx, page, tag, scripts, errors } = await visit();
      await page.waitForFunction(() => window.__gtag === 1, null, { timeout: 5000 }).catch(() => {});
      check('Google’s tag: asked for once, at its one address, and the only outside script', tag.length === 1 && JSON.stringify(scripts) === JSON.stringify([GTAG]), scripts.join(' | '));
      const first = await ga(ctx, page);
      check('no _ga cookie at first paint, before any answer', none(first), JSON.stringify(first));
      await seconds(page, 60);
      const later = await ga(ctx, page);
      check('no _ga cookie a minute on, the cookie choice unanswered', none(later), JSON.stringify(later));
      await page.locator('#cookies-no').click();
      await seconds(page, 5);
      const no = await ga(ctx, page);
      check('no _ga cookie after No thanks', none(no), JSON.stringify(no));
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => window.__gtag === 1, null, { timeout: 5000 }).catch(() => {});
      await seconds(page, 5);
      const back = await ga(ctx, page);
      check('no _ga cookie after a reload with the no kept', none(back), JSON.stringify(back));
      check('Google’s tag: no page error', errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
    {
      // The stand-in can set it: a yes does, and so the checks above can see one.
      const { ctx, page } = await visit();
      await page.waitForFunction(() => window.__gtag === 1, null, { timeout: 5000 }).catch(() => {});
      const before = await ga(ctx, page);
      await page.locator('#cookies-yes').click();
      await seconds(page, 1);
      const yes = await ga(ctx, page);
      check('after a yes, _ga is set (the check can see one), and not before', none(before) && yes.page && yes.jar.includes('_ga'), JSON.stringify({ before, yes }));
      await page.evaluate(() => { document.getElementById('cookie-choice').closest('details').open = true; });
      await page.locator('#cookie-choice').click();
      await page.locator('#cookies-no').click();
      await seconds(page, 1);
      const no = await ga(ctx, page);
      check('changing the choice to No thanks clears _ga', none(no), JSON.stringify(no));
      await ctx.close();
    }
  }

  // ── 5. The tape ──
  {
    const tapeAt = (page) => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.tape p')).transform).m41);
    const { ctx, page } = await visit({ clock: false });
    const hidden = await page.evaluate(() => document.querySelector('.tape').getAttribute('aria-hidden') === 'true' && document.querySelector('.tape').getBoundingClientRect().height > 30);
    check('the tape is on the page and kept from screen readers', hidden);
    if (await page.evaluate(() => CSS.supports('animation-timeline: scroll()'))) {
      const a = await tapeAt(page);
      await sleep(600);
      const b = await tapeAt(page);
      await page.evaluate(() => { window.scrollTo({ top: 900, behavior: 'instant' }); });
      await sleep(300);
      const c = await tapeAt(page);
      await sleep(600);
      const d = await tapeAt(page);
      check('the tape stays still while the page is still, and moves as it scrolls', a === b && c < b - 5 && c === d, [a, b, c, d].join(', '));
    } else console.log('INFO  this browser has no scroll-driven animation: the tape stays still');
    await ctx.close();
    const quiet = await visit({ still: true, clock: false });
    const a = await tapeAt(quiet.page);
    await quiet.page.evaluate(() => { window.scrollTo({ top: 900, behavior: 'instant' }); });
    await sleep(300);
    check('with reduced motion the tape never moves', a === 0 && (await tapeAt(quiet.page)) === 0);
    await quiet.ctx.close();
    // Twice the speed: at 2560 wide, scrolled to the very bottom, the words still reach the right edge.
    const wide = await visit({ width: 2560, height: 1440, clock: false });
    if (await wide.page.evaluate(() => CSS.supports('animation-timeline: scroll()'))) {
      await wide.page.evaluate(() => { window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }); });
      await sleep(400);
      const end = await wide.page.evaluate(() => ({ right: document.querySelector('.tape p').getBoundingClientRect().right, screen: window.innerWidth, bottom: Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight }));
      check('at 2560 wide, scrolled to the very bottom, the tape has words to the right edge', end.bottom && end.right >= end.screen, JSON.stringify(end));
    }
    await wide.ctx.close();
  }
  // ── 8. The chat ──
  {
    // Server-sent events, as the chat's server writes them.
    const sse = (...events) => events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
    const ANSWER = ['Yes. It is the real base.win app, running a sample campaign, and the sample data is not real. ', 'To see it with your own campaign, book a call (https://calendar.app.google/UmrChmWmgmzM3AAf9) or email go@base.win.'];
    const GTAG = 'https://www.googletagmanager.com/';
    const ownErrors = (errors, errorsAt) => errors.filter((e, i) => !errorsAt[i].startsWith(GTAG));
    const answers = (body) => {
      const q = body.messages?.at(-1)?.text || '';
      if (/too many/i.test(q)) return { status: 429, body: JSON.stringify({ error: 'address', say: "That's all the questions I can take from you today." }) };
      if (/blocked/i.test(q)) return { body: sse(['done', { finish: 'blocked', say: "Sorry, I can't help with that one." }]) };
      if (/no words/i.test(q)) return { body: sse(['done', { finish: 'length' }]) };
      if (/elsewhere/i.test(q)) return { body: sse(['text', { text: 'See https://evil.example/x for more.' }], ['done', { finish: 'stop' }]) };
      return { body: sse(['text', { text: ANSWER[0] }], ['text', { text: ANSWER[1] }], ['done', { finish: 'stop' }]) };
    };
    // The page's own links and buttons the chat button would sit on.
    const covers = (page) => page.evaluate(() => {
      const ask = document.getElementById('ask');
      if (ask.hidden) return [];
      const a = ask.getBoundingClientRect();
      return [...document.querySelectorAll('a, button, summary')].filter((el) => {
        if (el === ask || el.closest('#chat, #cookies')) return false;
        return [...el.getClientRects()].some((r) => r.width && r.height && r.left < a.right && a.left < r.right && r.top < a.bottom && a.top < r.bottom);
      }).map((el) => (el.getAttribute('aria-label') || el.textContent).trim().slice(0, 40));
    });
    const askShown = (page) => page.evaluate(() => !document.getElementById('ask').hidden && document.getElementById('ask').getBoundingClientRect().width > 0);
    const waitAsk = async (page) => { for (let i = 0; i < 60 && !(await askShown(page)); i += 1) await sleep(50); };
    const overlap = (page) => page.evaluate(() => {
      const a = document.getElementById('ask').getBoundingClientRect();
      const c = document.getElementById('cookies');
      const r = c.hidden ? null : c.getBoundingClientRect();
      const inside = a.left >= 0 && a.right <= innerWidth && a.top >= 0 && a.bottom <= innerHeight;
      return { crosses: !!r && r.left < a.right && a.left < r.right && r.top < a.bottom && a.top < r.bottom, inside, cookies: !!r };
    });

    // Off: no button, ever.
    {
      const { ctx, page, chatAsked, errors, errorsAt } = await visit({ clock: false });
      await sleep(1200);
      check('chat off: the server says not found, and there is no button', !(await askShown(page)) && chatAsked.length === 1 && chatAsked[0].method === 'GET', JSON.stringify(chatAsked));
      check('chat off: no page error (the Google tag aside)', ownErrors(errors, errorsAt).length === 0, errors.join(' | '));
      await ctx.close();
    }

    // On: the button clear of the cookie choice at 720 and wider; under
    // 720 not shown until the choice is made; never on the page's own
    // links and buttons.
    for (const [width, height] of [[1440, 900], [720, 900], [390, 844], [360, 740], [320, 640]]) {
      const { ctx, page, chatAsked } = await visit({ width, height, clock: false, chat: answers, touch: width < 720 });
      if (width >= 720) {
        await waitAsk(page);
        const at = await overlap(page);
        check(`chat on, ${width} wide: the button is shown, on screen, and clear of the cookie choice`, (await askShown(page)) && at.inside && !at.crosses && at.cookies, JSON.stringify(at));
      } else {
        for (let i = 0; i < 60 && !chatAsked.length; i += 1) await sleep(50);
        await sleep(300);
        check(`chat on, ${width} wide: with the cookie choice up, the button waits`, chatAsked.length === 1 && !(await askShown(page)), JSON.stringify(chatAsked.map((r) => r.method)));
      }
      const under = await covers(page);
      check(`chat on, ${width} wide, cookie choice up: the button covers none of the page's links or buttons`, under.length === 0, under.join(' | '));
      await page.locator('#cookies-no').click();
      await sleep(300);
      const underAfter = await covers(page);
      check(`chat on, ${width} wide, cookie choice made: the button covers none of the page's links or buttons`, underAfter.length === 0, underAfter.join(' | '));
      // Under 720 it may wait while it would sit on the first screen's buttons; past them, it shows.
      if (width < 720 && !(await askShown(page))) await page.evaluate(() => { window.scrollTo({ top: document.querySelector('.hero').getBoundingClientRect().bottom + scrollY, behavior: 'instant' }); });
      await waitAsk(page);
      await sleep(100);
      const after = await overlap(page);
      check(`chat on, ${width} wide: with the cookie choice made, the button is shown in its corner`, (await askShown(page)) && after.inside && !after.crosses && (await page.evaluate(() => document.getElementById('ask').style.bottom === '')), JSON.stringify(after));
      await ctx.close();
    }

    // A conversation, by keyboard.
    for (const dark of [false, true]) {
      const { ctx, page, chatAsked, errors, errorsAt } = await visit({ clock: false, chat: answers, dark });
      const mode = dark ? 'dark' : 'light';
      await waitAsk(page);
      await page.locator('#ask').focus();
      await page.keyboard.press('Enter');
      await sleep(150);
      const opened = await page.evaluate(() => ({ open: document.getElementById('chat').open, modal: document.getElementById('chat').matches(':modal'), focus: document.activeElement.id, name: document.getElementById('chat').getAttribute('aria-labelledby') }));
      check(`${mode}: Enter on the button opens the chat as a dialog, with the keyboard in the question box`, opened.open && opened.modal && opened.focus === 'chat-q' && opened.name === 'chat-title', JSON.stringify(opened));
      await page.keyboard.type('Is the demo real?');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.querySelector('#chat-log [aria-busy]') && document.querySelectorAll('#chat-log li').length === 3, null, { timeout: 5000 }).catch(() => {});
      const said = await page.evaluate(() => ({
        lis: [...document.querySelectorAll('#chat-log li')].map((li) => [li.className, li.textContent]),
        links: [...document.querySelectorAll('#chat-log li a')].map((a) => [a.getAttribute('href'), a.target, a.rel]),
        live: document.getElementById('chat-log').getAttribute('aria-live'),
        box: document.getElementById('chat-q').value,
        again: !document.getElementById('chat-again').hidden,
      }));
      check(`${mode}: the question, then the answer as it came, in a live log`, said.lis.length === 3 && said.lis[1][0] === 'me' && said.lis[1][1] === 'Is the demo real?' && said.lis[2][1] === ANSWER.join('') && said.live === 'polite' && said.box === '' && said.again, JSON.stringify(said));
      check(`${mode}: the booking page and the email address in the answer are links`, JSON.stringify(said.links) === JSON.stringify([[BOOKING, '_blank', 'noopener noreferrer'], ['mailto:go@base.win', '', '']]), JSON.stringify(said.links));
      const posts = chatAsked.filter((r) => r.method === 'POST');
      check(`${mode}: one question sent, as JSON, with no cookie`, posts.length === 1 && JSON.stringify(JSON.parse(posts[0].body)) === JSON.stringify({ messages: [{ role: 'user', text: 'Is the demo real?' }] }) && !posts[0].headers.cookie && /application\/json/.test(posts[0].headers['content-type']), JSON.stringify(posts));
      // A second question carries the first and its answer.
      await page.keyboard.type('And the blocked one?');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelectorAll('#chat-log li').length === 5 && !document.querySelector('#chat-log [aria-busy]'), null, { timeout: 5000 }).catch(() => {});
      const second = JSON.parse(chatAsked.filter((r) => r.method === 'POST')[1]?.body || '{}');
      const blockedSaid = await page.evaluate(() => document.querySelector('#chat-log li:last-child').textContent);
      check(`${mode}: the conversation goes back with the next question, and a blocked answer is the server's polite no`, second.messages?.length === 3 && second.messages[1].role === 'model' && second.messages[1].text === ANSWER.join('') && blockedSaid === "Sorry, I can't help with that one.", JSON.stringify([second, blockedSaid]));
      await page.keyboard.type('An answer with no words?');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelectorAll('#chat-log li').length === 7 && !document.querySelector('#chat-log [aria-busy]'), null, { timeout: 5000 }).catch(() => {});
      const noWords = await page.evaluate(() => document.querySelector('#chat-log li:last-child').textContent);
      check(`${mode}: an answer that ends with no words gets the polite no, not an empty bubble`, noWords.length > 10 && noWords !== '…', noWords);
      await page.locator('#chat-again').click();
      await page.keyboard.type('Somewhere elsewhere?');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelectorAll('#chat-log li').length === 3 && !document.querySelector('#chat-log [aria-busy]'), null, { timeout: 5000 }).catch(() => {});
      check(`${mode}: an address that is not base.win's stays words`, await page.evaluate(() => document.querySelector('#chat-log li:last-child').textContent === 'See https://evil.example/x for more.' && !document.querySelector('#chat-log li:last-child a')));
      await page.keyboard.type('Too many?');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelectorAll('#chat-log li').length === 5 && !document.querySelector('#chat-log [aria-busy]'), null, { timeout: 5000 }).catch(() => {});
      check(`${mode}: a question refused (too many) gets the server's words`, await page.evaluate(() => document.querySelector('#chat-log li:last-child').textContent === "That's all the questions I can take from you today."));
      // Escape closes; the keyboard goes back to the button.
      await page.keyboard.press('Escape');
      await sleep(150);
      const closed = await page.evaluate(() => ({ open: document.getElementById('chat').open, focus: document.activeElement.id }));
      check(`${mode}: Escape closes the chat and the keyboard is back on its button`, !closed.open && closed.focus === 'ask', JSON.stringify(closed));
      // Open again: the conversation is still there; the × closes it too.
      await page.locator('#ask').click();
      await sleep(100);
      const kept = await page.evaluate(() => document.querySelectorAll('#chat-log li').length);
      await page.locator('#chat-x').click();
      await sleep(100);
      check(`${mode}: opened again, the conversation is kept; the × closes it`, kept === 5 && !(await page.evaluate(() => document.getElementById('chat').open)), String(kept));
      // Start over.
      await page.locator('#ask').click();
      await page.locator('#chat-again').click();
      check(`${mode}: Start over clears the conversation`, await page.evaluate(() => document.querySelectorAll('#chat-log li').length === 1 && document.getElementById('chat-again').hidden && document.activeElement.id === 'chat-q'));
      // The focus ring on the panel's own buttons stands out from the panel.
      await page.keyboard.press('Shift+Tab');
      const ring = await page.evaluate(() => {
        const el = document.activeElement; const cs = getComputedStyle(el);
        const rgb = (c) => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
        const lum = (c) => { const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const panel = getComputedStyle(document.getElementById('chat')).backgroundColor;
        const [hi, lo] = [lum(cs.outlineColor), lum(panel)].sort((x, y) => y - x);
        return { id: el.id, outline: cs.outlineColor, style: cs.outlineStyle, panel, ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 10) / 10 };
      });
      check(`${mode}: the focus ring inside the chat stands out from the panel (3:1 or more)`, ring.style !== 'none' && ring.ratio >= 3, JSON.stringify(ring));
      // A click on the panel's own blank space (beside the Ask button's row) keeps it open; the backdrop closes it.
      await page.locator('#chat-q').focus();
      await page.keyboard.type('Is the demo real?');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelectorAll('#chat-log li').length === 3 && !document.querySelector('#chat-log [aria-busy]'), null, { timeout: 5000 }).catch(() => {});
      const blank = await page.evaluate(() => { const r = document.getElementById('chat-again').getBoundingClientRect(); const p = document.getElementById('chat').getBoundingClientRect(); return { x: Math.round((r.right + p.right) / 2), y: Math.round(r.top + r.height / 2) }; });
      await page.mouse.click(blank.x, blank.y);
      await sleep(100);
      check(`${mode}: a click on the panel's blank space keeps it open`, await page.evaluate(() => document.getElementById('chat').open), JSON.stringify(blank));
      await page.mouse.click(8, 8);
      await sleep(100);
      check(`${mode}: a click on the backdrop closes it`, !(await page.evaluate(() => document.getElementById('chat').open)));
      check(`${mode}: no page error in the chat (the Google tag aside)`, ownErrors(errors, errorsAt).length === 0, errors.join(' | '));
      await ctx.close();
    }

    // 320 wide, reduced motion: the panel fits, nothing moves.
    {
      const { ctx, page } = await visit({ width: 320, height: 640, clock: false, chat: answers, still: true, touch: true });
      await page.locator('#cookies-no').click();
      await page.evaluate(() => { window.scrollTo({ top: document.querySelector('.hero').getBoundingClientRect().bottom + scrollY, behavior: 'instant' }); });
      await waitAsk(page);
      await page.locator('#ask').click();
      await sleep(100);
      const fit = await page.evaluate(() => { const r = document.getElementById('chat').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: innerWidth, h: innerHeight, scroll: document.documentElement.scrollWidth, anim: getComputedStyle(document.getElementById('chat')).animationName }; });
      check('320 wide: the open chat fits the screen, with no sideways scroll', fit.left >= 0 && fit.right <= fit.w && fit.top >= 0 && fit.bottom <= fit.h && fit.scroll <= fit.w, JSON.stringify(fit));
      check('with reduced motion the chat opens with no animation', fit.anim === 'none', fit.anim);
      await ctx.close();
    }

    // The pictures: the button, and a conversation, at 1440 and 390, light and dark.
    if (CHAT_SHOTS) {
      for (const [width, height] of [[1440, 900], [390, 844]]) {
        for (const dark of [false, true]) {
          const mode = dark ? 'dark' : 'light';
          const { ctx, page } = await visit({ width, height, dark, clock: false, chat: answers, scale: 2, touch: width < 720 });
          await waitAsk(page);
          await page.screenshot({ path: `${CHAT_SHOTS}/button-${width}-${mode}-cookie-card.png` });
          await page.locator('#cookies-no').click();
          await page.evaluate(() => { window.scrollTo({ top: 1400, behavior: 'instant' }); });
          await sleep(300);
          await page.screenshot({ path: `${CHAT_SHOTS}/button-${width}-${mode}.png` });
          await page.locator('#ask').click();
          await page.locator('#chat-q').fill('Is the demo real?');
          await page.keyboard.press('Enter');
          await page.waitForFunction(() => document.querySelectorAll('#chat-log li').length === 3 && !document.querySelector('#chat-log [aria-busy]'), null, { timeout: 5000 }).catch(() => {});
          await page.locator('#chat-q').fill('What does it cost?');
          await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.target?.id === 'chat').map((a) => a.finished)));
          await sleep(300);
          await page.screenshot({ path: `${CHAT_SHOTS}/open-${width}-${mode}.png` });
          await ctx.close();
        }
      }
    }
  }
} catch (err) {
  check(`the suite ran to its end (${err.message.split('\n')[0]})`, false);
  console.log(err.stack);
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

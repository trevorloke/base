// A throwaway look at why e2e-front's first section stops answering at 820
// wide with reduced motion on the nightly's machines. Never merged: it lives
// on a diag/ branch with its workflow, and both go when the cause is known.
//
// It runs section 1 of e2e-front.mjs as written (the same visits, scrolls and
// screenshots), with every page.evaluate watched. When one has no answer
// after LIMIT ms it says where, what the browser's processes are doing, what
// the page's own script is in the middle of, and the last things said
// between the suite and the browser; then exit 3.
//
//   VARIANT=base|noshots|noclock|noframe|only820|shell SHOTS=<dir> node diag-front-hang.mjs
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const VARIANT = (process.env.VARIANT || 'base').replace(/\d+$/, '');

// The last lines the launcher wrote (DEBUG=pw:protocol,pw:browser), kept
// here and not printed unless a page hangs.
const ring = [];
const realWrite = process.stderr.write.bind(process.stderr);
process.stderr.write = (chunk, ...rest) => {
  const text = String(chunk);
  if (/pw:(protocol|browser)/.test(text)) {
    for (const line of text.split('\n')) if (line) { ring.push(`${Date.now() % 1000000} ${line.replace(/^\S+ /, '').slice(0, 330)}`); if (ring.length > 2500) ring.shift(); }
    const cb = rest.find((x) => typeof x === 'function');
    if (cb) cb();
    return true;
  }
  return realWrite(chunk, ...rest);
};
globalThis.__diag = { ring, VARIANT, execSync };

const src = readFileSync(`${ROOT}e2e-front.mjs`, 'utf8').split('\n');
const tryAt = src.findIndex((l) => l === 'try {');
const s2 = src.findIndex((l) => l.includes('── 2. What the page says'));
if (tryAt < 0 || s2 < 0) throw new Error('e2e-front.mjs is not shaped as expected');
let head = src.slice(0, tryAt).join('\n');
const swap = (from, to) => { if (!head.includes(from)) throw new Error(`not found: ${from}`); head = head.replace(from, to); };

swap('const browser = await launchChromium();', `const browser = await launchChromium(${VARIANT === 'shell' ? "{ channel: 'chromium-headless-shell' }" : ''});`);
swap('  const page = await ctx.newPage();', `  const page = await ctx.newPage();
  __watch(page, ctx, { width, dark, still });`);
swap('  if (clock) await page.clock.install();', `  if (clock && __diag.VARIANT !== 'noclock') await page.clock.install();`);
swap('    if (url === DEMO || url === DEMO_DESK || url === DEMO_FIELD) return', `    if (__diag.VARIANT === 'noframe' && (url === DEMO || url === DEMO_DESK || url === DEMO_FIELD)) return route.abort();
    if (url === DEMO || url === DEMO_DESK || url === DEMO_FIELD) return`);
swap('  if (!touch && width >= 720) for (', `  if (__diag.VARIANT !== 'noframe' && !touch && width >= 720) for (`);

const watch = String.raw`
const __diag = globalThis.__diag;
const LIMIT = Number(process.env.LIMIT) || 20000;
const __t0 = Date.now();
let __now = null;   // the evaluate waited for
let __visits = 0;
let __events = [];  // what the page of this visit has said
const __within = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('no answer in ' + ms + ' ms: ' + what)), ms))]);
const __sh = (cmd) => { try { return __diag.execSync(cmd, { timeout: 60000 }).toString(); } catch (e) { return 'failed: ' + String(e.message).slice(0, 200) + '\n' + String(e.stdout || '').slice(0, 4000); } };
const __watch = (page, ctx, how) => {
  __visits += 1;
  const n = __visits;
  const began = Date.now();
  __events = [];
  const say = (what) => { __events.push((Date.now() - began) + ' ' + what); if (__events.length > 400) __events.shift(); };
  say('visit ' + n + ' ' + JSON.stringify(how));
  page.on('crash', () => { say('CRASH'); console.log('!! the page crashed (visit ' + n + ')'); });
  page.on('close', () => say('close'));
  page.on('framenavigated', (f) => say('navigated ' + (f === page.mainFrame() ? 'main ' : 'child ') + f.url().slice(0, 80)));
  page.on('frameattached', () => say('frame attached'));
  page.on('framedetached', () => say('frame detached'));
  page.on('load', () => say('load'));
  page.on('domcontentloaded', () => say('domcontentloaded'));
  page.on('requestfailed', (r) => say('request failed ' + r.url().slice(0, 80) + ' ' + (r.failure()?.errorText || '')));
  page.on('console', (m) => say('console.' + m.type() + ' ' + m.text().slice(0, 160)));
  const real = page.evaluate.bind(page);
  page.evaluate = (fn, arg) => {
    const at = (new Error().stack.split('\n')[2] || '').trim().replace(/^at /, '').slice(-60);
    const mine = { at, arg, since: Date.now(), page, ctx, how, n };
    __now = mine;
    say('evaluate ' + at + (arg === undefined ? '' : ' ' + JSON.stringify(arg)));
    const fake = process.env.FAKE_HANG && n === 2 && arg === 1400;
    return (fake ? real(() => { for (;;) { /* stand-in for a page that spins */ } }) : real(fn, arg)).finally(() => { if (__now === mine) __now = null; say('answered ' + at); });
  };
};
const __look = async (stuck) => {
  const out = (s) => console.log(s);
  out('!! HUNG: visit ' + stuck.n + ' ' + JSON.stringify(stuck.how) + ' at ' + stuck.at + ' arg ' + JSON.stringify(stuck.arg) + ', ' + Math.round((Date.now() - stuck.since) / 1000) + ' s with no answer; ' + Math.round((Date.now() - __t0) / 1000) + ' s into the round; variant ' + __diag.VARIANT);
  out('-- this visit, as the page said it (ms from its start):');
  out(__events.slice(-70).join('\n'));
  out('-- the browser\'s processes, busiest first:');
  out(__sh("ps -eo pid,ppid,pcpu,pmem,rss,etimes,stat,args --sort=-pcpu | grep -E '[c]hrome|[h]eadless' | cut -c1-210 | head -14"));
  out('-- their threads, busiest first:');
  out(__sh("ps -eLo pid,tid,pcpu,stat,comm --sort=-pcpu | grep -E -i 'chrom|render|compositor|gpu|viz|thread|headless' | head -16"));
  out('-- frames of the page: ' + JSON.stringify(stuck.page.frames().map((f) => f.url().slice(0, 70))) + ' closed: ' + stuck.page.isClosed());
  // What the page's own script is doing, if it is running script at all.
  try {
    const cdp = await __within(stuck.ctx.newCDPSession(stuck.page), 5000, 'a second session on the page');
    out('-- a second session on the page: attached');
    const one = await __within(cdp.send('Runtime.evaluate', { expression: '1+1', returnByValue: true }), 4000, 'Runtime.evaluate 1+1').then((r) => 'answered ' + JSON.stringify(r.result), (e) => e.message);
    out('   1+1 on the page: ' + one);
    let paused = null;
    cdp.on('Debugger.paused', (p) => { paused = p; });
    out('   Debugger.enable: ' + await __within(cdp.send('Debugger.enable'), 4000, 'Debugger.enable').then(() => 'ok', (e) => e.message));
    out('   Debugger.pause: ' + await __within(cdp.send('Debugger.pause'), 4000, 'Debugger.pause').then(() => 'ok', (e) => e.message));
    for (let k = 0; k < 40 && !paused; k += 1) await sleep(100);
    out('   paused: ' + (paused ? 'yes, in\n' + paused.callFrames.slice(0, 14).map((f) => '     ' + (f.functionName || '(anonymous)') + ' ' + String(f.url).slice(-50) + ':' + (f.location.lineNumber + 1) + ':' + f.location.columnNumber).join('\n') : 'no (not running script, or not answering)'));
    out('   Page.getLayoutMetrics: ' + await __within(cdp.send('Page.getLayoutMetrics'), 4000, 'Page.getLayoutMetrics').then((r) => JSON.stringify(r.cssContentSize || r.contentSize), (e) => e.message));
  } catch (e) { out('   a second session on the page: ' + e.message.split('\n')[0]); }
  try {
    const b = await __within(browser.newBrowserCDPSession(), 5000, 'a session on the browser');
    const t = await __within(b.send('Target.getTargets'), 4000, 'Target.getTargets');
    out('-- the browser\'s targets: ' + t.targetInfos.map((i) => i.type + ' ' + String(i.url).slice(0, 50) + (i.attached ? '' : ' (not attached)')).join(' | '));
    const p = await __within(b.send('SystemInfo.getProcessInfo'), 4000, 'SystemInfo.getProcessInfo').then((r) => r.processInfo.map((i) => i.type + ' ' + i.id + ' cpu ' + Math.round(i.cpuTime * 10) / 10).join(' | '), (e) => e.message);
    out('-- its processes: ' + p);
  } catch (e) { out('-- the browser itself: ' + e.message.split('\n')[0]); }
  // Does another page still work?
  try {
    const c2 = await __within(browser.newContext({ viewport: { width: 820, height: 900 } }), 5000, 'a new context');
    const p2 = await __within(c2.newPage(), 5000, 'a new page');
    await __within(p2.goto(AT, { waitUntil: 'load' }), 15000, 'the new page loading');
    const tall = await __within(p2.evaluate.call(p2, () => document.documentElement.scrollHeight), 5000, 'an evaluate on the new page');
    out('-- another page, opened now: loads and answers (page is ' + tall + ' px tall)');
  } catch (e) { out('-- another page, opened now: ' + e.message.split('\n')[0]); }
  out('-- where each process is (gdb), renderers first:');
  const pids = __sh("pgrep -f -- '--type=renderer' | head -4; pgrep -f -- '--type=gpu-process' | head -1").split('\n').filter((x) => /^\d+$/.test(x));
  for (const pid of pids) {
    out('   pid ' + pid + ' ' + __sh('ps -o pcpu=,stat=,etimes= -p ' + pid).trim() + ' ' + __sh("tr '\\0' ' ' < /proc/" + pid + '/cmdline').replace(/--(?!type|renderer-client-id)\S+/g, '').replace(/\s+/g, ' ').slice(0, 120));
    out(__sh('sudo -n gdb -p ' + pid + " -batch -ex 'set pagination off' -ex 'info threads' -ex 'thread 1' -ex 'bt 30' 2>&1 | grep -v -E '^\\[New LWP|^\\[Thread debugging|^Using host|warning:|^Reading|^Loaded|No such file|^\\[Inferior|detached' | cut -c1-170 | head -75"));
  }
  out('-- the last things said between the suite and the browser:');
  const quiet = /Network\.(dataReceived|loadingFinished|responseReceivedExtraInfo|requestWillBeSentExtraInfo|resourceChangedPriority|policyUpdated)|Page\.screencastFrame/;
  out(__diag.ring.filter((l) => !quiet.test(l)).slice(-420).join('\n'));
};
let __looking = false;
setInterval(async () => {
  if (__looking || !__now || Date.now() - __now.since < LIMIT) return;
  __looking = true;
  try { await __look(__now); } catch (e) { console.log('the look itself failed: ' + e.stack); }
  try { __diag.execSync("pkill -9 -f -- '[r]emote-debugging-pipe' || true"); } catch { /* gone */ }
  process.exit(3);
}, 1000).unref();
`;

let sect1 = src.slice(tryAt, s2).join('\n');
if (VARIANT === 'only820') {
  const widths = '[1440, 1024, 900, 820, 720, 390, 320]';
  if (!sect1.includes(widths)) throw new Error('the widths are not as expected');
  sect1 = sect1.replace(widths, '[820, 820, 820, 820, 820, 820, 820]');
}
const tail = String.raw`
} catch (err) {
  check('the suite ran to its end (' + err.message.split('\n')[0] + ')', false);
  console.log(err.stack);
} finally {
  await Promise.race([browser.close(), sleep(5000)]);
  server.close();
}
const failed = results.filter((ok) => !ok).length;
console.log((results.length - failed) + ' passed, ' + failed + ' failed, ' + __visits + ' visits, ' + Math.round((Date.now() - __t0) / 1000) + ' s');
process.exit(failed ? 1 : 0);
`;
// The helpers go in after the suite's own (they use its sleep, AT and browser).
const made = `${ROOT}diag-front-hang.generated.mjs`;
writeFileSync(made, `${head}\n${watch}\n${sect1}\n${tail}`);
await import(made);

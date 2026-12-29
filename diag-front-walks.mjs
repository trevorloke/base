// A throwaway measure of how often the browser stops drawing apps/front
// while e2e-front's first section walks it down, on the nightly's own kind
// of machine, and whether the pace of the walk matters. Never merged: it
// lives on a diag/ branch with its workflow, and both go once it has said.
//
// It runs section 1 of e2e-front.mjs as written (the same visits, checks and
// screenshots, each visit inside the suite's own `answered`), round after
// round for MINUTES, with the walk down the page swapped for one of:
//   new      the suite's own: a drawn screen at a time (two frames)
//   old      what it was: scroll, sleep 30 ms, read
//   gap100   as old, sleeping 100 ms
//   frames1  as new, one frame a screen
//   inpage1  the whole walk inside the page, one frame a screen
// and counts the visits `answered` had to make again (its NOTE lines).
//
//   VARIANT=new MINUTES=12 SHOTS=<dir> node diag-front-walks.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const VARIANT = (process.env.VARIANT || 'new').replace(/-\d+$/, '');
const src = readFileSync(`${ROOT}e2e-front.mjs`, 'utf8');
const tryAt = src.indexOf('\ntry {\n');
const s2 = src.indexOf('\n  // ── 2. What the page says');
if (tryAt < 0 || s2 < 0) throw new Error('e2e-front.mjs is not shaped as expected');
let head = src.slice(0, tryAt);
let one = src.slice(tryAt + '\ntry {\n'.length, s2);
const swap = (text, from, to) => { if (text.split(from).length !== 2) throw new Error(`not found once: ${from.slice(0, 80)}`); return text.replace(from, to); };

// One frame, beside the suite's two.
head = swap(head, 'window.__drawn = () => new Promise((done) => { frame(() => frame(done)); });',
  'window.__drawn = () => new Promise((done) => { frame(() => frame(done)); });\n    window.__one = () => new Promise((done) => { frame(done); });');

const NEW = `          for (let y = 0; y < tall; y += 700) {
            const side = await page.evaluate(async (to) => {
              window.scrollTo({ top: to, behavior: 'instant' });
              await window.__drawn();
              return document.documentElement.scrollWidth > window.innerWidth || window.scrollX !== 0;
            }, y);
            sideways ||= side;
          }
`;
const bySleep = (ms) => `          for (let y = 0; y < tall; y += 700) {
            await page.evaluate((to) => { window.scrollTo({ top: to, behavior: 'instant' }); }, y);
            await sleep(${ms});
            sideways ||= await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth || window.scrollX !== 0);
          }
`;
const WALKS = {
  new: NEW,
  old: bySleep(30),
  gap100: bySleep(100),
  frames1: NEW.replace('await window.__drawn();', 'await window.__one();'),
  inpage1: `          sideways ||= await page.evaluate(async ([to, step]) => {
            let side = false;
            for (let y = 0; y < to; y += step) {
              await window.__one();
              window.scrollTo({ top: y, behavior: 'instant' });
              side ||= document.documentElement.scrollWidth > window.innerWidth || window.scrollX !== 0;
            }
            await window.__drawn();
            return side;
          }, [tall, 700]);
`,
};
if (!WALKS[VARIANT]) throw new Error(`no such walk: ${VARIANT}`);
one = swap(one, NEW, WALKS[VARIANT]);

const out = `${head}
const __until = Date.now() + (Number(process.env.MINUTES) || 12) * 60000;
const __most = Number(process.env.ROUNDS) || 1000;
let __rounds = 0;
let __visits = 0;
const __t0 = Date.now();
try {
  for (; __rounds < __most && Date.now() < __until; __rounds += 1) {
    const __before = quietVisits;
${one}
    __visits += 28;
    console.log('ROUND ' + (__rounds + 1) + ': ' + (quietVisits - __before) + ' visit(s) made again, ' + quietVisits + ' so far, ' + Math.round((Date.now() - __t0) / 1000) + ' s');
  }
} catch (err) {
  check('the rounds ran to their end (' + err.message.split('\\n')[0] + ')', false);
  console.log(err.stack);
} finally {
  await Promise.race([browser.close(), sleep(10000)]);
  server.close();
}
const __failed = results.filter((ok) => !ok).length;
console.log('SUMMARY variant=${VARIANT} rounds=' + __rounds + ' visits=' + __visits + ' made_again=' + quietVisits + ' checks=' + results.length + ' failed=' + __failed + ' seconds=' + Math.round((Date.now() - __t0) / 1000));
process.exit(0);
`;
const file = `${ROOT}zz-front-walks.generated.mjs`;
writeFileSync(file, out);
await import(pathToFileURL(file).href);

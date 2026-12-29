// A throwaway measure of how often the browser stops drawing apps/front
// while e2e-front walks it down, on the nightly's own kind of machine, and
// whether the pace of the walk matters. Never merged: it lives on a diag/
// branch with its workflow, and both go once it has said.
//
// It runs section 1 of e2e-front.mjs as written (the same visits, checks and
// screenshots, each visit inside the suite's own `answered`), round after
// round for MINUTES, with the walk down the page being one of:
//   new   the suite's own: inside the page, a screen every frame; each round
//         also makes section 7's walk (reduced motion, 500 px a step)
//   old   what it was: a step at a time from the suite, sleeping 30 ms
//   two   a step at a time from the suite, waiting two frames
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
const s7a = src.indexOf('\n  // Reduced motion: scrolling the whole page, nothing moves but the page.\n');
const s7b = src.indexOf('\n  });\n', s7a) + '\n  });\n'.length;
if (tryAt < 0 || s2 < 0 || s7a < 0 || s7b < s7a) throw new Error('e2e-front.mjs is not shaped as expected');
const head = src.slice(0, tryAt);
let one = src.slice(tryAt + '\ntry {\n'.length, s2);
const seven = src.slice(s7a, s7b);
const swap = (text, from, to) => { if (text.split(from).length !== 2) throw new Error(`not found once: ${from.slice(0, 80)}`); return text.replace(from, to); };

const NEW = `          const side = await page.evaluate(async ([to, screen]) => {
            let seen = false;
            for (let y = 0; y < to; y += screen) {
              window.scrollTo({ top: y, behavior: 'instant' });
              await window.__frame();
              seen ||= document.documentElement.scrollWidth > window.innerWidth || window.scrollX !== 0;
            }
            return seen;
          }, [tall, 700]);
`;
const WALKS = {
  new: NEW,
  old: `          let side = false;
          for (let y = 0; y < tall; y += 700) {
            await page.evaluate((to) => { window.scrollTo({ top: to, behavior: 'instant' }); }, y);
            await sleep(30);
            side ||= await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth || window.scrollX !== 0);
          }
`,
  two: `          let side = false;
          for (let y = 0; y < tall; y += 700) {
            const now = await page.evaluate(async (to) => {
              window.scrollTo({ top: to, behavior: 'instant' });
              await window.__frame();
              await window.__frame();
              return document.documentElement.scrollWidth > window.innerWidth || window.scrollX !== 0;
            }, y);
            side ||= now;
          }
`,
};
if (!WALKS[VARIANT]) throw new Error(`no such walk: ${VARIANT}`);
one = swap(one, NEW, WALKS[VARIANT]);
const each = VARIANT === 'new' ? 29 : 28;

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
${VARIANT === 'new' ? seven : ''}
    __visits += ${each};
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

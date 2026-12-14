// base.win should be easy to find, and its pages should not lead search
// engines to the hosts kept out of search (the app on hq, demo, staging and
// each client's <name>.base.win, the control centre on ops, and their
// onrender.com addresses):
//   · every link to another base.win host is rel="nofollow" (only the demo
//     is linked, and the demo itself is noindex);
//   · hq.base.win appears only as the news sign-up form's action (a POST,
//     not a link), as the sign-up desk that /start/ and its progress page
//     (both noindex) ask from their script, and as plain text in the privacy
//     notice; ops, staging and onrender.com appear nowhere;
//   · robots.txt allows everything and points at the sitemap; the sitemap
//     lists only https://base.win/ pages that exist and are indexable;
//   · every page has a canonical https://base.win/ address for itself, and
//     only the drafts (terms, start and its progress page) are noindex.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FRONT = join(ROOT, 'apps/front');
const SOURCES = join(ROOT, 'scripts/site-pages');

const walk = (dir, ext) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(join(dir, e.name), ext) : ext.some((x) => e.name.endsWith(x)) ? [join(dir, e.name)] : []);
const HTML = walk(FRONT, ['.html']);
const TEXT = walk(FRONT, ['.html', '.js', '.css', '.txt', '.xml', '.webmanifest', '.json']);
const pathOf = (f) => {
  const r = relative(FRONT, f).split('\\').join('/');
  return r === 'index.html' ? '/' : r.endsWith('/index.html') ? `/${r.slice(0, -'index.html'.length)}` : `/${r}`;
};
const NOINDEX = ['/start/', '/start/status/', '/terms/'];
// Any base.win host but the apex (www is the apex's own alias).
const HIDDEN_HOST = /^(?!www\.)[a-z0-9-]+(\.[a-z0-9-]+)*\.base\.win$|\.onrender\.com$/i;
const anchors = (html) => [...html.matchAll(/<a\b[^>]*>/gi)].map((m) => {
  const href = /\bhref="([^"]*)"/i.exec(m[0])?.[1];
  const rel = /\brel="([^"]*)"/i.exec(m[0])?.[1] ?? '';
  return { tag: m[0], href, rel: rel.toLowerCase().split(/\s+/) };
});

test('every link to another base.win host (or onrender.com) is nofollow', () => {
  let seen = 0;
  for (const f of HTML) {
    for (const a of anchors(readFileSync(f, 'utf8'))) {
      if (!a.href || !/^(https?:)?\/\//i.test(a.href)) continue;
      const host = new URL(a.href, 'https://base.win/').hostname;
      if (!HIDDEN_HOST.test(host)) continue;
      seen += 1;
      assert.equal(host, 'demo.base.win', `${pathOf(f)}: only the demo is linked, not ${host}`);
      assert.ok(a.rel.includes('nofollow'), `${pathOf(f)}: ${a.tag}`);
    }
  }
  assert.ok(seen > 0, 'the demo links are found');
});

test('the page templates write the demo links nofollow too', () => {
  for (const f of walk(SOURCES, ['.py', '.html'])) {
    const s = readFileSync(f, 'utf8');
    for (const m of s.matchAll(/<a\b[^>]*(DEMO|demo\.base\.win)[^>]*>/g)) {
      assert.match(m[0], /rel=\\?"[^"\\]*\bnofollow\b/, `${relative(ROOT, f)}: ${m[0]}`);
    }
  }
});

test('hq shows only as the sign-up form action, as the sign-up desk /start/ asks, and as text; ops, staging and onrender.com not at all', () => {
  for (const f of TEXT) {
    const s = readFileSync(f, 'utf8');
    const p = pathOf(f);
    assert.doesNotMatch(s, /ops\.base\.win|staging\.base\.win|onrender\.com/i, p);
    assert.doesNotMatch(s, /href="[^"]*hq\.base\.win/i, `${p}: no link to hq`);
    for (const m of s.matchAll(/(?:https?:)?\/\/hq\.base\.win[^\s"'<)]*/gi)) {
      // The sign-up page and its progress page ask hq's sign-up desk
      // (server/ext/start) from their script: an address to fetch, not a link.
      if (p === '/start/' || p === '/start/status/') {
        assert.equal(m[0], 'https://hq.base.win/start/api', `${p}: only the desk`);
        assert.match(s, /\n {2}const API = "https:\/\/hq\.base\.win\/start\/api";\n/, `${p}: in the script, once`);
        assert.equal(s.split('hq.base.win/start/api').length, 2, `${p}: named once`);
        continue;
      }
      assert.equal(p, '/', `${p}: ${m[0]}`);
      assert.match(s, new RegExp(`<form[^>]*\\baction="${m[0].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}"`), `${p}: ${m[0]} is the form action`);
    }
  }
  assert.match(readFileSync(join(FRONT, 'privacy.html'), 'utf8'), /It lives in hq\.base\.win,/, 'plain text in the privacy notice');
});

test('robots.txt lets everything be crawled and names the sitemap', () => {
  const robots = readFileSync(join(FRONT, 'robots.txt'), 'utf8');
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.doesNotMatch(robots, /^Disallow:\s*\S/m);
  assert.match(robots, /^Sitemap: https:\/\/base\.win\/sitemap\.xml$/m);
});

test('the sitemap lists only indexable base.win pages that exist', () => {
  const locs = [...readFileSync(join(FRONT, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.includes('https://base.win/'));
  const pages = new Map(HTML.map((f) => [pathOf(f), f]));
  for (const loc of locs) {
    const u = new URL(loc);
    assert.equal(u.origin, 'https://base.win', loc);
    assert.ok(pages.has(u.pathname), `${loc}: a page in apps/front`);
    assert.ok(!NOINDEX.includes(u.pathname), `${loc}: not a draft`);
  }
  for (const [p] of pages) if (!NOINDEX.includes(p)) assert.ok(locs.includes(`https://base.win${p}`), `${p}: in the sitemap`);
});

test('each page has its own canonical base.win address; only the drafts are noindex', () => {
  for (const f of HTML) {
    const p = pathOf(f);
    const s = readFileSync(f, 'utf8');
    const canon = [...s.matchAll(/<link rel="canonical" href="([^"]*)">/g)].map((m) => m[1]);
    assert.deepEqual(canon, [`https://base.win${p}`], `${p}: canonical`);
    const robots = /<meta name="robots" content="([^"]*)"/i.exec(s)?.[1] ?? '';
    assert.equal(/noindex/i.test(robots), NOINDEX.includes(p), `${p}: robots "${robots}"`);
    assert.doesNotMatch(s, /<meta name="googlebot"/i, p);
  }
  for (const p of NOINDEX) assert.ok(existsSync(join(FRONT, p.slice(1), 'index.html')), p);
});

// On the demo, one visitor's sample is never shown to another visitor, nor
// to anyone with no sign-in (DEMO.md 3.5, 3.6.6, 4.1). This walks the
// server's own table of addresses: every GET the app answers, the routes
// files' and every feature's, asked as visitor A and as nobody, with the
// ids, names and links of visitor B's sample in every place an address
// takes one. Nothing of B may come back. A new address is walked the day it
// is added.
//
// Then the pages a client's campaign shows the public: on the demo they
// answer only to their own sample's sign-in; and each reader that asks for
// "this server's campaign" (the first one made) answers with the caller's
// own sample or with nothing, never with somebody else's.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

const { emptyServer, restore, asDemo, visitor, Browser } = await import('./demo-helpers.js');
const { app } = await import('../index.js');
const { EXTENSIONS } = await import('../ext.js');
const { RIBBON } = await import('../demo/private.js');

let db; let A; let B; let secretsB; let secretsA;
const MARK = 'Zyxquill';
before(async () => {
  db = await emptyServer();
  await asDemo(db, { BASE_ORG_NAME: 'Sample Organization', DEMO_WRITES_PER_10S: '1000' });
  A = await visitor(db, { ip: '203.0.113.1' });
  B = await visitor(db, { ip: '203.0.113.2' });
  assert.equal(A.res.status, 201);
  assert.equal(B.res.status, 201);
  // B's sample holds what only B has: a name, a person, a look, a website.
  assert.equal((await B.c.action('person.create', { first_name: MARK, last_name: 'Private', email: 'zyxquill.private@example.org' })).status, 200);
  await db.query('update workspaces set name = $2 where id = $1', [B.id, `${MARK} Private Sample`]);
  const one = async (sql) => (await db.query(sql, [B.id])).rows[0];
  const row = await one('select * from demo_sandboxes where workspace_id = $1');
  const ws = await one('select slug from workspaces where id = $1');
  const ids = {
    workspace: B.id, slug: ws.slug, manager: row.manager_id, volunteer: row.volunteer_id,
    person: (await one('select id from persons where workspace_id = $1 order by created_at desc limit 1')).id,
    turf: (await one('select id from turfs where workspace_id = $1 limit 1')).id,
    shift: (await one('select id from shifts where workspace_id = $1 limit 1')).id,
  };
  const emails = (await db.query('select email from users where id = any ($1::uuid[])', [[row.manager_id, row.volunteer_id]])).rows.map((r) => r.email);
  secretsB = { ...ids, emails, mark: MARK };
  const wsA = (await db.query('select slug from workspaces where id = $1', [A.id])).rows[0];
  secretsA = { workspace: A.id, slug: wsA.slug };
});
after(restore);

// Everything that would show a sample was read: its ids, its address, its accounts, its marked name.
const needles = (s) => [s.workspace, s.slug, s.manager, s.volunteer, s.person, s.turf, s.shift, ...(s.emails || []), s.mark].filter(Boolean).map(String);
const leaked = (text, s) => needles(s).filter((n) => text.includes(n));

// The GET addresses, each with every way to fill what it takes.
const getRoutes = () => {
  const seen = new Set();
  for (const r of app.routes) if ((r.method === 'GET' || r.method === 'ALL') && !seen.has(r.path)) seen.add(r.path);
  return [...seen];
};
const fill = (path, value) => path
  .replace(/:[A-Za-z_]+\{[^}]*\}/g, value) // a part with a pattern of its own
  .replace(/:[A-Za-z_]+\??/g, value)
  .replace(/\/\*$/, `/${value}`).replace(/\*/g, value);
const urlsFor = (path, s) => {
  if (!/[:*]/.test(path)) return [path];
  return [...new Set([s.workspace, s.slug, s.person, s.turf, s.shift, s.manager].map((v) => fill(path, encodeURIComponent(v))))];
};
const firstOf = async (res) => {
  const reader = res.body.getReader();
  let text = '';
  const end = Date.now() + 300;
  try {
    while (Date.now() < end) {
      const r = await Promise.race([reader.read(), new Promise((done) => setTimeout(() => done({ late: true }), Math.max(1, end - Date.now())))]);
      if (r.late || r.done) break;
      text += new TextDecoder().decode(r.value);
    }
  } finally { reader.cancel().catch(() => {}); }
  return text;
};
const ask = async (browser, url) => {
  const res = await app.request(url, { headers: browser?.cookie ? { cookie: browser.cookie } : {} });
  // A stream never ends (GET /api/live): what it says first is read, then it is let go.
  const text = /text\/event-stream/.test(res.headers.get('content-type') || '') ? await firstOf(res) : await res.text().catch(() => '');
  return { status: res.status, text, location: res.headers.get('location') || '' };
};

test('the walk covers the routes files and every feature’s addresses', () => {
  const routes = getRoutes();
  assert.ok(routes.length > 200, `only ${routes.length} addresses found`);
  for (const must of ['/api/persons', '/api/export', '/api/auth/me', '/site/*', '/learn/:ws', '/u/:id', '/api/demo/choices']) assert.ok(routes.includes(must), must);
  // Every feature that answers anything has at least one address in the walk.
  const withRoutes = EXTENSIONS.filter((e) => e.api || e.publicRoutes);
  assert.ok(withRoutes.length > 20);
  for (const e of withRoutes) {
    const own = [...(e.api?.routes || []), ...(e.publicRoutes?.routes || [])].filter((r) => r.method === 'GET' || r.method === 'ALL');
    for (const r of own) {
      assert.ok(routes.some((p) => p === r.path || p === `/api${r.path}` || p.endsWith(r.path)), `${e.name}: ${r.path} is not in the walk`);
    }
  }
});

test('visitor A, asking every address with B’s ids, names and links in it, is never shown anything of B’s sample', async () => {
  const bad = []; const broke = []; let asked = 0;
  for (const path of getRoutes()) {
    for (const url of urlsFor(path, secretsB)) {
      // One more with B's ids as the things a list is asked for.
      for (const u of [url, `${url}${url.includes('?') ? '&' : '?'}workspace_id=${secretsB.workspace}&workspace=${secretsB.slug}&ws=${secretsB.slug}&person_id=${secretsB.person}&id=${secretsB.person}&turf_id=${secretsB.turf}&slug=${secretsB.slug}`]) {
        const r = await ask(A.c, u);
        asked += 1;
        // An id A typed comes back in an error's words or a redirect's address: that is A's own typing, not B's data.
        const said = leaked(r.text, { ...secretsB, ...(r.status >= 400 || r.status === 302 || r.status === 301 ? { workspace: null, slug: null, person: null, turf: null, shift: null, manager: null } : {}) });
        if (said.length) bad.push(`${u} → ${r.status} shows ${said.join(', ')}`);
        if (r.status >= 500) broke.push(`${u} → ${r.status} ${r.text.slice(0, 120)}`);
      }
    }
  }
  assert.ok(asked > 800, `asked ${asked}`);
  assert.deepEqual(bad, []);
  assert.deepEqual(broke, [], 'and no address broke');
});

test('a visitor with no sign-in is never shown anything of anyone’s sample, at any address', async () => {
  const bad = []; let asked = 0;
  for (const path of getRoutes()) {
    for (const s of [secretsB, secretsA]) {
      for (const url of urlsFor(path, s)) {
        const r = await ask(null, url);
        asked += 1;
        const both = [...leaked(r.text, { ...secretsB, ...(r.status >= 400 ? { workspace: null, slug: null, person: null, turf: null, shift: null, manager: null } : {}) }),
          ...leaked(r.text, r.status >= 400 ? {} : secretsA)];
        // The id in the address is echoed by a page that is not there: only a 200 counts for ids; the name and the accounts count always.
        if (both.length && !(r.status >= 300 && r.status < 400)) bad.push(`${url} → ${r.status} shows ${both.join(', ')}`);
        if (r.status >= 500) bad.push(`${url} → ${r.status}`);
      }
    }
  }
  assert.ok(asked > 400, `asked ${asked}`);
  assert.deepEqual(bad, []);
});

test('what A is shown at those addresses is A’s own: the same walk finds A’s sample where it should', async () => {
  const me = await ask(A.c, '/api/auth/me');
  assert.ok(me.text.includes(secretsA.workspace));
  const people = await ask(A.c, '/api/persons');
  assert.equal(people.status, 200);
  assert.ok(!people.text.includes(MARK));
  assert.ok((await ask(B.c, '/api/persons')).text.includes(MARK), 'and B is shown B’s');
});

test('a sample’s website and public pages answer only to its own sign-in: nobody else gets them, and they say they are a sample', async () => {
  // B's own website, to B.
  const mine = await app.request('/site/', { headers: { cookie: B.c.cookie } });
  assert.equal(mine.status, 200);
  const html = await mine.text();
  assert.ok(html.includes(RIBBON), 'the ribbon');
  assert.equal(mine.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  assert.match(mine.headers.get('cache-control') || '', /no-store/);
  // A is shown A's own site at the same address, never B's.
  const theirs = await app.request('/site/', { headers: { cookie: A.c.cookie } });
  assert.equal(theirs.status, 200);
  assert.ok(!(await theirs.text()).includes(MARK));
  // With no sign-in: not found, whatever the address names.
  for (const path of ['/site', '/site/', `/site/sites/${secretsB.slug}`, `/learn/${secretsB.slug}`, `/learn/${secretsA.slug}`, '/u/anything', '/bu/anything', '/lu/anything', '/r/anything', '/cal/x.ics', '/media/x', '/brand/x', '/go/x', '/c/x/1', '/o/x', '/learn-files/x', '/site-assets/x']) {
    const r = await app.request(path);
    assert.equal(r.status, 404, path);
    assert.equal(await r.text(), 'Not found', path);
  }
  // A, with B's address for training: not B's.
  const learn = await ask(A.c, `/learn/${secretsB.slug}`);
  assert.ok(!learn.text.includes(MARK) && learn.status !== 500, `${learn.status}`);
  // A link with its own id in it: B's unsubscribe page, asked for by A, is not there; B sees it.
  await db.query("insert into subscriptions (id, workspace_id, email) values (gen_random_uuid(), $1, 'zyxquill.private@example.org') on conflict do nothing", [B.id]);
  const sub = (await db.query('select id from subscriptions where workspace_id = $1 limit 1', [B.id])).rows[0];
  assert.ok(sub);
  {
    const asA = await ask(A.c, `/u/${sub.id}`);
    assert.ok(!asA.text.includes(MARK), 'A is not shown B’s unsubscribe page');
    assert.ok((await ask(B.c, `/u/${sub.id}`)).text.includes(MARK), 'B is');
    assert.equal((await ask(null, `/u/${sub.id}`)).status, 404);
  }
  // The doors other services knock on are closed, and search engines are told to keep out.
  for (const [method, path] of [['POST', '/stripe/webhook'], ['POST', '/hooks/mail/resend'], ['POST', '/hooks/callhub/x'], ['POST', '/hooks/mailchimp/x'], ['GET', '/tiles/1/1/1'], ['POST', '/api/public/twilio/sms']]) {
    assert.equal((await app.request(path, { method })).status, 404, path);
  }
  // As at every app address (lib/noindex.js): crawlers are let in to see the noindex.
  const robots = await app.request('/robots.txt');
  assert.match(await robots.text(), /^# Every page here carries noindex[^]*^User-agent: \*\nAllow: \/\n$/m);
  assert.equal((await app.request('/api/health')).headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
});

test('“this server’s campaign” is never somebody’s sample: the six readers that ask for the first campaign made', async () => {
  // B's sample is the first made after A's; make B's look its own, so a leak would show.
  await db.query(`update workspaces set settings = settings || '{"brand": {"v": 1, "color": "#123abc", "shortName": "Zyxquill Look"}}'::jsonb where id = $1`, [B.id]);
  await db.query(`update workspaces set settings = settings || '{"brand": {"v": 1, "color": "#abc123", "shortName": "Other Look"}}'::jsonb, created_at = now() - interval '1 day' where id = $1`, [A.id]);
  const { campaignBrand } = await import('../lib/brand.js');
  const { withPack } = await import('../lib/demoscope.js');
  const { siteWorkspace } = await import('../ext/site/store.js');
  // 1. The look of the signed-out pages (lib/brand.js): with no sign-in it is base.win's own, however often it is asked.
  const none = await campaignBrand();
  assert.ok(!JSON.stringify(none).includes('Look'), 'no sample’s look with no sign-in');
  const asB = await withPack(B.id, {}, () => campaignBrand());
  assert.ok(JSON.stringify(asB).includes('Zyxquill Look'));
  const asA = await withPack(A.id, {}, () => campaignBrand());
  assert.ok(JSON.stringify(asA).includes('Other Look') && !JSON.stringify(asA).includes('Zyxquill'), 'nothing kept from one visitor to the next');
  assert.ok(!JSON.stringify(await campaignBrand()).includes('Look'));
  // 2. The website with no campaign named (ext/site/store.js): the caller's own, or none.
  assert.equal(await siteWorkspace(db), null);
  process.env.SITE_WORKSPACE = secretsB.slug; // a setting never names a sample either
  assert.equal(await siteWorkspace(db), null);
  assert.equal((await withPack(A.id, {}, () => siteWorkspace(db))).id, A.id);
  assert.equal(await withPack(A.id, {}, () => siteWorkspace(db, B.id)), null, 'B’s by its id, asked as A: none');
  delete process.env.SITE_WORKSPACE;
  // 3. Google sign-in's rule (ext/google/routes.js): off, and no campaign's settings are read.
  const g = await app.request('/api/auth/google/start');
  assert.ok([302, 400, 404, 503].includes(g.status), String(g.status));
  assert.ok(!(g.headers.get('location') || '').includes('accounts.google.com'));
  // The reader itself, asked with no sign-in: B's rule (sign-in on, its own domain) is never read.
  await db.query(`update workspaces set settings = settings || '{"google": {"signin": true, "domain": "zyxquill.example"}}'::jsonb`);
  const { firstCampaignSettings } = await import('../ext/google/routes.js');
  assert.equal(await firstCampaignSettings(db), null);
  assert.equal(await withPack(B.id, {}, () => firstCampaignSettings(db)), null, 'not even as B: a visitor with no sign-in is asking');
  // 4. base.win support's way in (ext/operator/enter.js): there is none on the demo.
  const { enter } = await import('../ext/operator/enter.js');
  assert.deepEqual(await enter(db, { operatorId: 'op_1', email: 'support@base.win', nonce: 'n', kid: 'k', iat: 0, exp: 0 }), { refused: 'off' });
  const op = await app.request('/api/auth/operator', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'x' }) });
  assert.notEqual(op.status, 200);
  // 5. A text that arrives (ext/texting/public.js): closed.
  assert.equal((await app.request('/api/public/twilio/sms', { method: 'POST' })).status, 404);
  // The reader itself: a number nobody texted belongs to no sample, with one sample or many,
  // and whatever TWILIO_WORKSPACE names.
  const { routeInbound } = await import('../ext/texting/public.js');
  assert.equal(await routeInbound(db, '+16045550100'), null);
  process.env.TWILIO_WORKSPACE = secretsB.slug;
  assert.equal(await routeInbound(db, '+16045550100'), null);
  delete process.env.TWILIO_WORKSPACE;
  // 6. The sign-in page's name (routes/auth.js): the server's own, not the first sample's.
  const setup = await (await app.request('/api/auth/setup')).json();
  assert.equal(setup.organization, 'Sample Organization');
  assert.ok(!JSON.stringify(setup).includes('Zyxquill'));
});

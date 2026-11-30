// The hosts the site answers on, and the ones it must never take
// (ext/site/public.js, actions.js, store.js): the "one address per page"
// redirect stays on this site whatever the path looks like ('//other.host/'
// is a path here, never another site); the app's own address — the host a
// save comes in on, BASE_PUBLIC_URL's, the host's own name
// (RENDER_EXTERNAL_HOSTNAME), base.win — is never saved as a website domain,
// not by a manager and not by someone a manager granted Website; and one
// saved before this check is ignored, so the app can't be locked out of its
// own address (and the save that undoes it still answers there). The
// server's other addresses (APP_HOSTS) are the same; an address people used
// the app at (app_hosts, noted by the API) is refused too, unless the site
// has it already, and the screen has those to refuse as they're typed, in
// the save's words. On a website domain the webhooks (Stripe's, Twilio's, the
// email sender's delivery events, Mailchimp's) and the unsubscribe
// links in emails still answer, each only in its own shape and case; a tab,
// a line break or a backslash in the address is the site's 404, never a
// redirect. A host written with a final dot (imaginesurrey.ca.) is the same
// host, in a request and in the server's own lists.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';

process.env.SITE_HOSTS = 'campaign.example.org,site.test';

const { hit, ok, campaign, member } = await import('./site-helpers.js');
const { freshDb, fromNothing } = await import('./helpers.js');
const { app } = await import('../index.js');
const { mountAt } = await import('../lib/mount.js');
const { forgetDomains } = await import('../ext/site/store.js');
const { twilioSignature } = await import('../ext/texting/twilio.js');
const { signPayload: resendSignature } = await import('../lib/mail/resend.js');
const { pathKey } = await import('../ext/mailchimp/mailchimp.js');
const { serve } = await import('@hono/node-server');

const SITE = 'campaign.example.org';
let db, mgr, ws, user;
before(async () => {
  // Where the app answers, and the domains, are the server's: from nothing on
  // a database a run before this one used (test:pg --twice; helpers.js fromNothing).
  await fromNothing(await freshDb());
  ({ db, mgr, ws, user } = await campaign());
  ok(await mgr.get('/api/site'));
});

test('the trailing-slash redirect never leaves the site: //host/ and /\\host/ are paths here', async () => {
  for (const [path, want] of [
    ['//evil.example/', '/evil.example'],
    ['/\\evil.example/', '/evil.example'],
    ['///evil.example/x/', '/evil.example/x'],
    ['/\\/evil.example/', '/evil.example'],
    ['//', '/'],
    ['/donate/?ref=abc123', '/donate?ref=abc123'],
  ]) {
    const r = await hit(path, { host: SITE });
    assert.equal(r.status, 301, path);
    assert.equal(r.location, want, `${path} → ${r.location}`);
    assert.ok(!/^[/\\]{2}/.test(r.location), `${path}: never protocol-relative`);
  }
  // On the app's own address, and under a client's path, the same.
  assert.equal((await hit('/site//evil.example/')).location, '/site//evil.example');
  const mounted = mountAt(app, '/imaginesurrey');
  const r = await mounted(new Request('http://localhost/imaginesurrey/site//evil.example/', { redirect: 'manual', headers: { 'x-forwarded-for': '192.0.2.77' } }));
  assert.equal(r.headers.get('location'), '/imaginesurrey/site//evil.example');
});

const APP = 'app-review.example.com';
const at = (host, path) => `http://${host}${path}`;

test('the host a save comes in on is refused as a website domain — the app keeps answering there', async () => {
  assert.equal((await mgr.get(at(APP, '/api/auth/me'))).status, 200);
  const r = await mgr.post(at(APP, '/api/actions/site.settings.save'), { domains: [APP] });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /base\.win itself answers/);
  assert.deepEqual(ok(await mgr.get(at(APP, '/api/site'))).settings.domains, [], 'nothing saved');
  assert.equal((await mgr.get(at(APP, '/api/auth/me'))).status, 200, 'still the app there');
  assert.equal((await hit('/api/auth/login', { host: APP, method: 'POST', body: { email: 'x@example.org', password: 'whatever-1234' } })).status, 401, 'sign-in still answers');
});

test('someone granted Website can’t take the app’s address either', async () => {
  const vol = await member(mgr, 'volunteer');
  ok(await mgr.action('permission.member.set', { user_id: vol.id, grant: ['site'], deny: [] }));
  const r = await vol.client.post(at(APP, '/api/actions/site.settings.save'), { domains: [APP] });
  assert.equal(r.status, 400, JSON.stringify(r.json));
  assert.equal((await mgr.get(at(APP, '/api/auth/me'))).status, 200);
  // …while the campaign's own domain saves as before.
  ok(await vol.client.post(at(APP, '/api/actions/site.settings.save'), { domains: ['vote.example.net'] }));
  assert.equal((await hit('/', { host: 'vote.example.net' })).status, 200);
  ok(await mgr.post(at(APP, '/api/actions/site.settings.save'), { domains: [] }));
});

test('the app’s own addresses are refused whichever host the save comes from: BASE_PUBLIC_URL, the host’s name, base.win', async () => {
  process.env.BASE_PUBLIC_URL = 'https://base-win.imaginesurrey.example/';
  process.env.RENDER_EXTERNAL_HOSTNAME = 'base-win-test.onrender.com';
  try {
    for (const d of ['base-win.imaginesurrey.example', 'https://BASE-WIN-TEST.onrender.com/', 'base.win', 'imaginesurrey.base.win']) {
      const r = await mgr.action('site.settings.save', { domains: ['vote.example.net', d] });
      assert.equal(r.status, 400, d);
      assert.match(r.json.error, /base\.win itself answers/, d);
    }
    assert.deepEqual(ok(await mgr.get('/api/site')).settings.domains, []);
  } finally {
    delete process.env.BASE_PUBLIC_URL;
    delete process.env.RENDER_EXTERNAL_HOSTNAME;
  }
});

test('a domain saved before that is the app’s own is ignored: the app still answers there, and the undo goes through', async () => {
  process.env.RENDER_EXTERNAL_HOSTNAME = 'base-win-test.onrender.com';
  try {
    // As a save before this release could have left it.
    await db.query('update site_settings set domains = $2 where workspace_id = $1', [ws, JSON.stringify(['base-win-test.onrender.com', 'vote.example.net'])]);
    forgetDomains();
    const host = 'base-win-test.onrender.com';
    assert.equal((await mgr.get(at(host, '/api/auth/me'))).status, 200, 'the app, not the site');
    assert.equal((await hit('/', { host: 'vote.example.net' })).status, 200, 'the campaign’s domain still has the site');
    const site = ok(await mgr.get(at(host, '/api/site')));
    assert.deepEqual(site.settings.domains, ['base-win-test.onrender.com', 'vote.example.net'], 'the screen shows it, to be taken off');
    assert.deepEqual(site.urls.app_hosts.includes('base-win-test.onrender.com'), true, 'and says it is the app’s');
    ok(await mgr.post(at(host, '/api/actions/site.settings.save'), { domains: ['vote.example.net'] }));
    assert.deepEqual(ok(await mgr.get('/api/site')).settings.domains, ['vote.example.net']);
    ok(await mgr.action('site.settings.save', { domains: [] }));
  } finally {
    delete process.env.RENDER_EXTERNAL_HOSTNAME;
    forgetDomains();
  }
});

// Back to no domains, whatever a test before left.
const noDomains = async () => {
  await db.query("update site_settings set domains = '[]' where workspace_id = $1", [ws]);
  forgetDomains();
};
const UPSTREAM = 'imagine-surrey-verify.onrender.com'; // the door's upstream (RENDER_EXTERNAL_HOSTNAME)
const OLD = 'base-win.imaginesurrey-verify.example'; // the app's address from before base.win

test('an address people use the app at is never a website domain: the old one, saved from base.win', async () => {
  process.env.BASE_PUBLIC_URL = 'https://base.win/imaginesurrey';
  process.env.RENDER_EXTERNAL_HOSTNAME = UPSTREAM;
  try {
    // Someone still opens the app at its old address (a bookmark, a phone's installed app).
    assert.equal((await mgr.get(at(OLD, '/api/auth/me'))).status, 200);
    // A manager at base.win (the door's upstream host) can't make it the website.
    const r = await mgr.post(at(UPSTREAM, '/api/actions/site.settings.save'), { domains: [OLD] });
    assert.equal(r.status, 400, JSON.stringify(r.json));
    assert.match(r.json.error, /^People used base\.win at base-win\.imaginesurrey-verify\.example \(last on [A-Z][a-z]+ \d{1,2}, \d{4}\), so the app still answers there\. If it should now be only the website, ask whoever runs the server to add it to SITE_HOSTS\.$/);
    forgetDomains();
    // The app still answers there: the API, sign-in, Twilio's replies.
    assert.equal((await mgr.get(at(OLD, '/api/auth/me'))).status, 200);
    assert.equal((await hit('/api/auth/login', { host: OLD, method: 'POST', body: { email: 'x@example.org', password: 'whatever-1234' } })).status, 401);
    assert.deepEqual((await hit('/api/public/twilio/sms', { host: OLD, method: 'POST', form: { From: '+16045550100', Body: 'STOP' } })).json, { error: 'bad signature' });
    assert.deepEqual(ok(await mgr.get(at(UPSTREAM, '/api/site'))).settings.domains, [], 'nothing saved');
  } finally {
    delete process.env.BASE_PUBLIC_URL;
    delete process.env.RENDER_EXTERNAL_HOSTNAME;
    await noDomains();
  }
});

test('the server’s other addresses (APP_HOSTS) are refused too, and one saved before is ignored', async () => {
  process.env.APP_HOSTS = ' https://Base-Win.Old-Campaign.example/ ,second.example.net:443';
  try {
    for (const d of ['base-win.old-campaign.example', 'https://SECOND.example.net/']) {
      const r = await mgr.action('site.settings.save', { domains: ['vote.example.net', d] });
      assert.equal(r.status, 400, d);
      assert.match(r.json.error, /base\.win itself answers/, d);
    }
    const site = ok(await mgr.get('/api/site'));
    assert.deepEqual(site.settings.domains, [], 'nothing saved');
    for (const h of ['base-win.old-campaign.example', 'second.example.net']) assert.ok(site.urls.app_hosts.includes(h), `the screen refuses ${h} as it’s typed`);
    // As a save before this release could have left it: the app answers there, and the undo goes through.
    await db.query('update site_settings set domains = $2 where workspace_id = $1', [ws, JSON.stringify(['base-win.old-campaign.example', 'vote.example.net'])]);
    forgetDomains();
    assert.equal((await mgr.get(at('base-win.old-campaign.example', '/api/auth/me'))).status, 200, 'the app, not the site');
    assert.equal((await hit('/', { host: 'vote.example.net' })).status, 200, 'the campaign’s domain still has the site');
    ok(await mgr.action('site.settings.save', { domains: ['vote.example.net'] }));
  } finally {
    delete process.env.APP_HOSTS;
    await noDomains();
  }
});

test('an address already the site’s stays the site’s: saved before anyone was noted there, or in SITE_HOSTS', async () => {
  try {
    ok(await mgr.action('site.settings.save', { domains: ['vote2.example.net'] }));
    // Someone signed in there in the half minute before the site took it.
    await db.query("insert into app_hosts (host) values ('vote2.example.net'), ('campaign.example.org') on conflict (host) do nothing");
    ok(await mgr.action('site.settings.save', { domains: ['vote2.example.net', 'www.vote2.example.net'] }), 'still the site’s');
    ok(await mgr.action('site.settings.save', { domains: [] }));
    const r = await mgr.action('site.settings.save', { domains: ['vote2.example.net'] });
    assert.equal(r.status, 400, 'taken off, the app answers there again');
    assert.match(r.json.error, /^People used base\.win at vote2\.example\.net \(last on /);
    // SITE_HOSTS is the operator's word that the site has it now.
    ok(await mgr.action('site.settings.save', { domains: ['campaign.example.org'] }));
  } finally {
    await db.query("delete from app_hosts where host in ('vote2.example.net', 'campaign.example.org')");
    await noDomains();
  }
});

test('the Website screen’s order: added here first, the site answers there from the first request; one people used the app at is refused as it’s typed, in the save’s words', async () => {
  const noted = async (h) => (await db.query('select 1 from app_hosts where host = $1', [h])).rows.length > 0;
  const FIRST = 'www.added-first.example';
  const LATE = 'www.dns-first.example';
  try {
    // Added before its DNS points here: nobody can sign in there first.
    ok(await mgr.action('site.settings.save', { domains: [FIRST] }));
    assert.match((await hit('/', { host: FIRST })).text, /data-skin=/, 'the site');
    assert.equal((await mgr.get(at(FIRST, '/api/auth/me'))).status, 404, 'no sign-in there');
    assert.equal(await noted(FIRST), false);
    // Its DNS pointed here first, and someone checked it worked by signing in there.
    assert.equal((await mgr.get(at(LATE, '/api/auth/me'))).status, 200);
    const used = ok(await mgr.get('/api/site')).urls.used_hosts?.find((u) => u.host === LATE);
    assert.ok(used, 'the screen has it, to refuse it as it’s typed');
    const r = await mgr.action('site.settings.save', { domains: [FIRST, LATE] });
    assert.equal(r.status, 400);
    assert.equal(used.why, r.json.error, 'in the save’s own words');
    assert.match(used.why, /^People used base\.win at www\.dns-first\.example \(last on [A-Z][a-z]+ \d{1,2}, \d{4}\), so the app still answers there\. If it should now be only the website, ask whoever runs the server to add it to SITE_HOSTS\.$/);
    // Never one the save takes (the site's already: saved, or SITE_HOSTS), nor the app's own (refused in its own words).
    await db.query("insert into app_hosts (host) values ($1), ('campaign.example.org') on conflict (host) do nothing", [FIRST]);
    const site = ok(await mgr.get(at(APP, '/api/site')));
    const hosts = site.urls.used_hosts.map((u) => u.host);
    assert.ok(hosts.includes(LATE));
    for (const h of [FIRST, 'campaign.example.org', APP]) assert.ok(!hosts.includes(h), h);
    assert.ok(site.urls.app_hosts.includes(APP));
  } finally {
    await db.query('delete from app_hosts where host in ($1, $2, $3)', [FIRST, LATE, 'campaign.example.org']);
    await noDomains();
  }
});

test('where the app answers is noted before the answer, once an hour; a note that fails never fails the request', async () => {
  const seen = async (h) => (await db.query('select last_seen from app_hosts where host = $1', [h])).rows[0]?.last_seen || null;
  ok(await mgr.get(at('desk.example.org', '/api/site')));
  assert.ok(await seen('desk.example.org'), 'noted by the API');
  assert.equal(await seen('desk2.example.org'), null);
  ok(await mgr.get(at('desk2.example.org', '/api/auth/me')));
  assert.ok(await seen('desk2.example.org'), 'and by the app’s first call, opening');
  await db.query("update app_hosts set last_seen = now() - interval '2 days' where host = 'desk.example.org'");
  ok(await mgr.get(at('desk.example.org', '/api/site')));
  assert.ok(Date.now() - new Date(await seen('desk.example.org')).getTime() > 86400_000, 'not again within the hour');
  // Never without a sign-in.
  assert.equal((await hit('/api/site', { host: 'nobody.example.org' })).status, 401);
  assert.equal(await seen('nobody.example.org'), null);
  // A note that fails: the request answers all the same, and it is logged once.
  const logged = [];
  const real = console.error;
  await db.query('alter table app_hosts rename to app_hosts_away');
  console.error = (...a) => { logged.push(a.join(' ')); };
  try {
    // The read of where people used the app fails too: the screen gets none to refuse as they're typed (the save checks them all).
    assert.deepEqual(ok(await mgr.get(at('one.example.org', '/api/site'))).urls.used_hosts, []);
    ok(await mgr.get(at('two.example.org', '/api/site')));
  } finally {
    console.error = real;
    await db.query('alter table app_hosts_away rename to app_hosts');
  }
  assert.equal(logged.filter((l) => /where the app answers/.test(l)).length, 1, logged.join('\n'));
});

test('a note that fails is written by the next request there, not an hour on: the site can’t take the address meanwhile', async () => {
  const OLD2 = 'base-win.old-verify.example';
  const noted = async () => (await db.query('select 1 from app_hosts where host = $1', [OLD2])).rows.length > 0;
  const was = { BASE_PUBLIC_URL: process.env.BASE_PUBLIC_URL, RENDER_EXTERNAL_HOSTNAME: process.env.RENDER_EXTERNAL_HOSTNAME };
  process.env.BASE_PUBLIC_URL = 'https://base.win/imaginesurrey';
  process.env.RENDER_EXTERNAL_HOSTNAME = UPSTREAM;
  const real = console.error;
  try {
    // The one write fails (the database, for a moment)…
    console.error = () => {};
    await db.query('alter table app_hosts rename to app_hosts_away');
    try {
      ok(await mgr.get(at(OLD2, '/api/site')));
    } finally {
      console.error = real;
      await db.query('alter table app_hosts_away rename to app_hosts');
    }
    assert.equal(await noted(), false);
    // …the database is back, and people keep using the app there.
    ok(await mgr.get(at(OLD2, '/api/site')));
    assert.equal(await noted(), true, 'noted by the next request');
    const r = await mgr.post(at(UPSTREAM, '/api/actions/site.settings.save'), { domains: [OLD2] });
    assert.equal(r.status, 400, JSON.stringify(r.json));
    assert.match(r.json.error, /^People used base\.win at base-win\.old-verify\.example \(last on /);
    forgetDomains();
    assert.equal((await mgr.get(at(OLD2, '/api/auth/me'))).status, 200, 'the app still answers there');
  } finally {
    console.error = real;
    for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await noDomains();
  }
});

const notedHosts = async () => (await db.query('select host from app_hosts order by host')).rows.map((r) => r.host);

test('a website domain with a final dot is the same domain: only the site answers there, and it is never noted as the app’s', async () => {
  const SAVED = 'vote3.example.net';
  try {
    ok(await mgr.action('site.settings.save', { domains: [SAVED] }));
    const was = await notedHosts();
    // A browser sends imaginesurrey.ca. as it was typed: SITE_HOSTS's and a saved one, in any case
    // (and with two dots, which the noting would otherwise read as the domain itself).
    for (const host of [`${SITE}.`, `${SAVED}.`, 'VOTE3.Example.NET.', `${SAVED}..`]) {
      const home = await hit('/', { host });
      assert.equal(home.status, 200, host);
      assert.match(home.text, /data-skin=/, `${host}: the site’s page`);
      // Signed in or not, nothing of the app: the site's 404, and no cookie.
      for (const [method, path, body] of [['GET', '/api/auth/me'], ['GET', '/api/site'], ['GET', '/desk'],
        ['POST', '/api/auth/login', { email: user.email, password: 'northshore2026' }]]) {
        const r = await hit(path, { host, method, body, headers: { cookie: mgr.cookie } });
        assert.equal(r.status, 404, `${method} ${host}${path}`);
        assert.match(r.headers.get('content-type'), /text\/html/, `${method} ${host}${path}: the site’s 404 page`);
        assert.equal(r.headers.get('set-cookie'), null, `${method} ${host}${path}: no sign-in cookie`);
      }
    }
    assert.deepEqual(await notedHosts(), was, 'no website domain noted as where the app answers');
    // So it can be taken off and put back.
    ok(await mgr.action('site.settings.save', { domains: [] }));
    ok(await mgr.action('site.settings.save', { domains: [SAVED] }));
  } finally {
    await db.query('delete from app_hosts where host in ($1, $2)', [SAVED, SITE]);
    await noDomains();
  }
});

test('the app’s own address with a final dot is still the app’s, as itself: refused as a website domain in its own words', async () => {
  const DESK = 'desk3.example.org';
  try {
    assert.equal((await mgr.get(at(`${DESK}.`, '/api/auth/me'))).status, 200, 'the app answers');
    assert.equal((await hit('/api/auth/login', { host: `${DESK}.`, method: 'POST', body: { email: 'x@example.org', password: 'whatever-1234' } })).status, 401, 'sign-in answers');
    const site = ok(await mgr.get(at(`${DESK}.`, '/api/site')));
    assert.ok(site.urls.app_hosts.includes(DESK), JSON.stringify(site.urls.app_hosts));
    assert.ok(!site.urls.used_hosts.some((u) => u.host === DESK), 'refused in words of its own, not as one people used');
    const r = await mgr.post(at(`${DESK}.`, '/api/actions/site.settings.save'), { domains: [DESK] });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /^desk3\.example\.org is where base\.win itself answers/);
    assert.ok((await notedHosts()).includes(DESK), 'noted as people write it');
  } finally {
    await db.query('delete from app_hosts where host = $1', [DESK]);
    await noDomains();
  }
});

test('the server’s own lists with a final dot are the same hosts: SITE_HOSTS, APP_HOSTS, BASE_PUBLIC_URL', async () => {
  const was = { SITE_HOSTS: process.env.SITE_HOSTS, APP_HOSTS: process.env.APP_HOSTS, BASE_PUBLIC_URL: process.env.BASE_PUBLIC_URL };
  process.env.SITE_HOSTS = `${was.SITE_HOSTS},dotted.example.org.`;
  process.env.APP_HOSTS = 'base-win.dotted.example.';
  process.env.BASE_PUBLIC_URL = 'https://public.dotted.example./';
  try {
    assert.match((await hit('/', { host: 'dotted.example.org' })).text, /data-skin=/, 'the site');
    assert.equal((await mgr.get(at('dotted.example.org', '/api/auth/me'))).status, 404, 'nothing of the app');
    for (const d of ['base-win.dotted.example', 'public.dotted.example']) {
      const r = await mgr.action('site.settings.save', { domains: [d] });
      assert.equal(r.status, 400, d);
      assert.match(r.json.error, /base\.win itself answers/, d);
    }
  } finally {
    for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await db.query("delete from app_hosts where host = 'dotted.example.org'");
    await noDomains();
  }
});

test('on a website domain Twilio still reaches base.win: a STOP is never lost', async () => {
  const before = process.env.TWILIO_AUTH_TOKEN;
  process.env.TWILIO_AUTH_TOKEN = 'site-hosts-twilio-token';
  try {
    const fields = { From: '+16045550142', To: '+16045550199', Body: 'STOP', MessageSid: 'SMsitehosts1' };
    const sig = twilioSignature(process.env.TWILIO_AUTH_TOKEN, `http://${SITE}/api/public/twilio/sms`, new URLSearchParams(fields));
    const r = await hit('/api/public/twilio/sms', { host: SITE, method: 'POST', form: fields, headers: { 'x-twilio-signature': sig } });
    assert.equal(r.status, 200, r.text.slice(0, 200));
    assert.match(r.headers.get('content-type'), /text\/xml/);
    const optout = (await db.query('select opted_out from texting_optouts where workspace_id = $1 and phone = $2', [ws, '+16045550142'])).rows[0];
    assert.equal(optout?.opted_out, true, 'the number opted out');
    // Every other address Twilio calls back answers there too: the texting handler's answer, not the site's 404.
    for (const p of ['/sms-status/x', '/voice/tok', '/voice/tok/connect', '/voice-dial/x', '/voice-status/x']) {
      const res = await hit(`/api/public/twilio${p}`, { host: SITE, method: 'POST', form: { CallSid: 'CA1' } });
      assert.deepEqual([res.status, res.json], [403, { error: 'bad signature' }], p);
    }
    // Only those, and only as Twilio and Stripe send them: anything else there is the site's.
    for (const [method, p] of [['GET', '/api/public/twilio/sms'], ['POST', '/api/public/twilio/other'], ['POST', '/api/public/twilio/voice/tok/x'], ['GET', '/stripe/webhook'],
      ['POST', '/API/public/twilio/sms'], ['POST', '/api/public/twilio/sms/'], ['POST', '/Stripe/webhook'], ['POST', '/stripe/webhook/']]) {
      const res = await hit(p, { host: SITE, method });
      assert.equal(res.status, 404, `${method} ${p}`);
      assert.match(res.headers.get('content-type'), /text\/html/, `${method} ${p}: the site’s 404 page`);
    }
  } finally {
    if (before === undefined) delete process.env.TWILIO_AUTH_TOKEN; else process.env.TWILIO_AUTH_TOKEN = before;
  }
});

test('on a website domain the email sender’s delivery events still reach base.win: a bounce is never lost', async () => {
  const KEYS = ['MAIL_PROVIDER', 'RESEND_API_KEY', 'RESEND_WEBHOOK_SECRET'];
  const before = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const secret = `whsec_${Buffer.from('site-hosts-mail-secret').toString('base64')}`;
  delete process.env.MAIL_PROVIDER;
  Object.assign(process.env, { RESEND_API_KEY: 're_site_hosts', RESEND_WEBHOOK_SECRET: secret });
  try {
    ok(await mgr.action('subscription.add', { name: 'Bo Example', email: 'bo.bounce@example.org' }));
    const raw = JSON.stringify({ type: 'email.bounced', created_at: new Date().toISOString(),
      data: { email_id: 'em_site_1', to: ['bo.bounce@example.org'], bounce: { type: 'Permanent', subType: 'General', message: 'No such mailbox' } } });
    const signed = { 'content-type': 'application/json', ...resendSignature(raw, secret, { id: 'msg_site_hosts_1' }) };
    const r = await hit('/hooks/mail/resend', { host: SITE, method: 'POST', body: raw, headers: signed });
    assert.deepEqual([r.status, r.json], [200, { received: true, events: 1 }], r.text.slice(0, 200));
    const sup = (await db.query('select reason, source from email_suppressions where workspace_id = $1 and email = $2', [ws, 'bo.bounce@example.org'])).rows;
    assert.deepEqual(sup, [{ reason: 'bounce', source: 'resend' }], 'the address is on the suppression list');
    // Unsigned there: the webhook's own refusal, not the site's page.
    const forged = await hit('/hooks/mail/resend', { host: SITE, method: 'POST', body: raw });
    assert.deepEqual([forged.status, forged.json], [400, { error: 'signature refused' }]);
    // Only that address, only by POST, only as the sender calls it: anything else there is the site's.
    for (const [method, p] of [['GET', '/hooks/mail/resend'], ['POST', '/hooks/mail/resend/'], ['POST', '/Hooks/mail/resend'], ['POST', '/hooks/mail/resend/x'], ['POST', '/hooks/mail'], ['POST', '/hooks/other/resend']]) {
      const res = await hit(p, { host: SITE, method });
      assert.equal(res.status, 404, `${method} ${p}`);
      assert.match(res.headers.get('content-type'), /text\/html/, `${method} ${p}: the site’s 404 page`);
    }
  } finally {
    for (const k of KEYS) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; }
  }
});

test('on a website domain Mailchimp’s webhook still reaches base.win: an unsubscribe there is never lost', async () => {
  const KEYS = ['MAILCHIMP_API_KEY', 'MAILCHIMP_API_BASE', 'MAILCHIMP_AUDIENCE_ID', 'MAILCHIMP_WEBHOOK_SECRET'];
  const before = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, { MAILCHIMP_API_KEY: 'site-hosts-key-us19', MAILCHIMP_AUDIENCE_ID: 'aud-site-hosts' });
  try {
    ok(await mgr.action('subscription.add', { name: 'Mo Example', email: 'mo.mailchimp@example.org' }));
    const path = `/hooks/mailchimp/${pathKey()}`;
    const form = new URLSearchParams({ type: 'unsubscribe', 'data[email]': 'mo.mailchimp@example.org', 'data[list_id]': 'aud-site-hosts' }).toString();
    const r = await hit(path, { host: SITE, method: 'POST', body: form, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    assert.deepEqual([r.status, r.json], [200, { received: true }], r.text.slice(0, 200));
    // Taken as a hint: a job to read Mo's record from Mailchimp is waiting.
    const jobs = (await db.query("select payload from jobs where workspace_id = $1 and kind = 'mailchimp.member' and status = 'pending'", [ws])).rows;
    assert.deepEqual(jobs.map((j) => (typeof j.payload === 'string' ? JSON.parse(j.payload) : j.payload)), [{ email: 'mo.mailchimp@example.org' }]);
    // Mailchimp asks the address before it saves a webhook to it.
    assert.equal((await hit(path, { host: SITE })).status, 200);
    // Another key there: the webhook's own "not found", not the site's page.
    const wrong = await hit('/hooks/mailchimp/0123456789abcdef0123456789abcdef', { host: SITE, method: 'POST', body: form });
    assert.deepEqual([wrong.status, wrong.json], [404, { error: 'not found' }]);
    // Only that shape: anything else there is the site's.
    for (const [method, p] of [['POST', `${path}/`], ['POST', `${path}/x`], ['POST', '/hooks/mailchimp'], ['POST', `/Hooks/mailchimp/${pathKey()}`], ['PUT', path], ['POST', `/hooks/mailchimp/${pathKey().toUpperCase()}`]]) {
      const res = await hit(p, { host: SITE, method });
      assert.equal(res.status, 404, `${method} ${p}`);
      assert.match(res.headers.get('content-type'), /text\/html/, `${method} ${p}: the site’s 404 page`);
    }
  } finally {
    await db.query("delete from jobs where workspace_id = $1 and kind = 'mailchimp.member'", [ws]);
    for (const k of KEYS) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; }
  }
});

test('on a website domain the unsubscribe links in emails still work; /r/… there is the site’s referral link', async () => {
  const { id } = ok(await mgr.action('subscription.add', { name: 'Ada Example', email: 'ada@example.org' }));
  const ask = await hit(`/u/${id}`, { host: SITE });
  assert.equal(ask.status, 200);
  assert.match(ask.text, /Unsubscribe from Imagine Surrey\?/);
  const done = await hit(`/u/${id}`, { host: SITE, method: 'POST' });
  assert.equal(done.status, 200);
  assert.match(done.text, /Unsubscribed/);
  assert.equal((await db.query('select status from subscriptions where id = $1', [id])).rows[0].status, 'unsubscribed');
  for (const p of ['/bu/', '/lu/']) {
    const r = await hit(`${p}00000000-0000-4000-8000-000000000000`, { host: SITE });
    assert.equal(r.status, 404, p);
    assert.match(r.text, /This unsubscribe link isn't valid/, `${p}: base.win’s own page, not the site’s 404`);
  }
  // The id in capitals is still the link (as some mail apps send it)…
  const upper = await hit(`/u/${id.toUpperCase()}`, { host: SITE });
  assert.equal(upper.status, 200);
  assert.match(upper.text, /Unsubscribed/);
  // …but only a link's own shape: anything else there is the site's (the links' routes are lower-case).
  const ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  for (const [method, p] of [['GET', '/u/not-a-link'], ['GET', `/U/${ID}`], ['HEAD', `/U/${ID}`], ['POST', `/U/${ID}`], ['GET', `/BU/${ID}`], ['GET', `/Lu/${ID}`], ['GET', `/%55/${ID}`]]) {
    const other = await hit(p, { host: SITE, method });
    assert.equal(other.status, 404, `${method} ${p}`);
    assert.match(other.headers.get('content-type'), /text\/html/, `${method} ${p}`);
    if (method !== 'HEAD') assert.match(other.text, /data-skin=/, `${method} ${p}: the site’s 404 page`);
  }
  const ref = await hit('/r/abc123', { host: SITE });
  assert.deepEqual([ref.status, ref.location], [302, '/'], 'the site’s referral link, never a receipt');
});

const TRICKY = ['/%09/evil.example/', '/%09%09/evil.example/', '/%09%5Cevil.example/', '/%5C%09/evil.example/',
  '/%0A/evil.example/', '/%0D/evil.example/', '/%0D%0A/evil.example/', '/%0A%09/evil.example/', '/%5C/evil.example/', '/%5C%5Cevil.example/'];

test('the redirect never leaves the site: a tab, a line break or a backslash, encoded, is the site’s 404', async () => {
  const HOST = 'site.test';
  for (const path of [...TRICKY, '//evil.example/', '/\\evil.example/', '///evil.example/', '//evil.example/x/', '/%2F%2Fevil.example/', '/%E2%98%83/']) {
    for (const method of ['GET', 'HEAD']) {
      const r = await hit(path, { host: HOST, method });
      assert.ok([301, 404].includes(r.status), `${method} ${path} → ${r.status}`);
      if (r.location !== null) assert.equal(new URL(r.location, 'http://site.test/').host, HOST, `${method} ${path} → ${JSON.stringify(r.location)}`);
    }
  }
  for (const path of TRICKY) {
    const r = await hit(path, { host: HOST });
    assert.deepEqual([r.status, r.location], [404, null], path);
    assert.match(r.headers.get('content-type'), /text\/html/, `${path}: the site’s 404 page`);
  }
  for (const [path, want] of [['//evil.example/', '/evil.example'], ['/\\evil.example/', '/evil.example'], ['///evil.example/', '/evil.example'], ['//evil.example/x/', '/evil.example/x']]) {
    assert.equal((await hit(path, { host: HOST })).location, want, path);
  }
  // A form sent without JavaScript goes back to its page: on this site too, whatever the page's path.
  for (const referer of ['http://site.test//evil.example', 'http://site.test/\\evil.example/x']) {
    const r = await hit('/api/forms/newsletter', { host: HOST, method: 'POST', form: { email: 'not-an-email' }, headers: { referer } });
    assert.equal(r.status, 303, referer);
    assert.equal(new URL(r.location, 'http://site.test/').host, HOST, `${referer} → ${JSON.stringify(r.location)}`);
  }
  // An ordinary address still loses its slash: here, on the app's /site/, under a client's path.
  assert.equal((await hit('/donate/?a=1', { host: HOST })).location, '/donate?a=1');
  assert.equal((await hit('/site/donate/?a=1')).location, '/site/donate?a=1');
  const tab = await hit('/site/%09/evil.example/');
  assert.deepEqual([tab.status, tab.location], [404, null]);
  const mounted = mountAt(app, '/imaginesurrey');
  const m = await mounted(new Request('http://localhost/imaginesurrey/site/donate/?a=1', { redirect: 'manual', headers: { 'x-forwarded-for': '192.0.2.78' } }));
  assert.equal(m.headers.get('location'), '/imaginesurrey/site/donate?a=1');
});

test('the same through Node’s own server, as the host runs it', async () => {
  const server = await new Promise((resolve) => { const s = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, () => resolve(s)); });
  const ask = (target, host = 'site.test') => new Promise((resolve, reject) => {
    const s = connect(server.address().port, '127.0.0.1', () => s.write(`GET ${target} HTTP/1.1\r\nHost: ${host}\r\nX-Forwarded-For: 192.0.2.79\r\nConnection: close\r\n\r\n`));
    let out = '';
    s.on('data', (d) => { out += d; });
    s.on('end', () => resolve([Number(out.split(' ')[1]), /\r\nlocation: ([^\r]*)/i.exec(out)?.[1] ?? null]));
    s.on('error', reject);
  });
  try {
    assert.deepEqual(await ask('/%09/evil.example/'), [404, null]);
    assert.deepEqual(await ask('/%09%5Cevil.example/'), [404, null]);
    assert.deepEqual(await ask('//evil.example/'), [301, '/evil.example']);
    assert.deepEqual(await ask('/donate/?a=1'), [301, '/donate?a=1']);
    // The website's domain with a final dot, as a browser sends it: the site's 404, not the app.
    assert.deepEqual(await ask('/api/auth/me', 'site.test.'), [404, null]);
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});

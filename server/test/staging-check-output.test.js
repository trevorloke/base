// The daily staging check posts its output to a public Actions log and a
// public GitHub issue. So what it prints says what kind of thing it found
// and where, never the thing itself: a phone number, an email address or
// the text around a listed name that a demo visitor typed stays on staging.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { wrongIn, findReal } from './real-names.js';

// Made-up for this test, but in the shapes the check must not repeat.
const PHONE = '250-387-1715';
const EMAIL = 'jo.visitor@gmail.com';
const NEARBY = 'lives at 77 Quiet Lane';
const person = { first_name: 'Jo', phone: PHONE, email: EMAIL, notes: `Simon Fraser ${NEARBY}` };

test('wrongIn says the kind and where, never the value', () => {
  const lines = wrongIn('GET /api/persons', JSON.stringify({ persons: [person, { phone: '250-387-1716' }] }), { json: true });
  const all = lines.join('\n');
  for (const secret of [PHONE, '250-387-1716', EMAIL, 'jo.visitor', NEARBY, 'Quiet Lane']) assert.ok(!all.includes(secret), `not printed: ${secret}`);
  assert.ok(lines.includes('GET /api/persons: 2 phone numbers outside 604-555-01xx'), all);
  assert.ok(lines.includes('GET /api/persons: 1 email outside example.org, example.com and base.win'), all);
  assert.ok(lines.includes('GET /api/persons: a listed real name, “Simon Fraser”'), all);
  // The made-up range and addresses are still fine, and findReal still
  // gives the text around a name for a test's own message.
  assert.deepEqual(wrongIn('x', JSON.stringify({ phone: '604-555-0123', email: 'a@example.org' }), { json: true }), []);
  assert.match(findReal(`x Simon Fraser ${NEARBY}`)[0].near, /Quiet Lane/);
});

// A stand-in staging: the demo's door works, and every read holds a
// visitor's real-looking details, in its fields' names and on its scale too.
const fakeStaging = (doorWorks = true) => createServer((req, res) => {
  const send = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  const path = req.url.split('?')[0];
  if (path === '/api/auth/demo') {
    if (!doorWorks) return send(500, { error: `could not sign in ${EMAIL} ${PHONE}` });
    return send(302, {}, { location: '/', 'set-cookie': 'sid=fake; Path=/' });
  }
  if (path === '/api/health') return send(200, { env: 'staging', commit: 'abc' });
  if (path === '/api/scale') return send(200, { scale: { candidates: [{ name: `Jo ${NEARBY}` }] } });
  if (path === '/api/fields') return send(200, { fields: [{ name: `jo ${EMAIL}` }] });
  if (path === '/api/persons') return send(200, { persons: [person] });
  return send(200, { item: person });
});

// env: what the workflow hands the script (the test-keys switch); none by default.
const runCheck = (server, env = {}) => new Promise((resolve) => {
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    const script = fileURLToPath(new URL('../../scripts/staging-check.mjs', import.meta.url));
    execFile(process.execPath, [script, `http://127.0.0.1:${port}`], { timeout: 60_000, env: { ...process.env, STAGING_TEST_KEYS: '', ...env } }, (err, stdout, stderr) => {
      server.close();
      resolve({ code: err?.code ?? 0, out: `${stdout}${stderr}` });
    });
  });
});

for (const doorWorks of [true, false]) {
  test(`scripts/staging-check.mjs prints no value a visitor typed (${doorWorks ? 'the walk' : 'the door fails'})`, async () => {
    const { code, out } = await runCheck(fakeStaging(doorWorks));
    assert.equal(code, 1, 'it fails');
    assert.match(out, /FAIL {2}/);
    for (const secret of [PHONE, EMAIL, 'jo.visitor', NEARBY, 'Quiet Lane']) assert.ok(!out.includes(secret), `not printed: ${secret}\n${out.slice(0, 2000)}`);
    if (doorWorks) assert.match(out, /phone number outside 604-555-01xx/);
    else assert.match(out, /the demo’s door answered 500/);
  });
}

// The pins: each sample person's dot is in the roadway, on their street's
// piece of centreline (server/lib/samplecast.js SEGMENTS). The deployed
// check reads them back and fails on one more than a few metres off it,
// naming only the street (the cast's), never the person.
const { samplePeople, pinFor, AREAS } = await import('../lib/samplecampaign.js');
const { metresOffStreet, PIN_METRES } = await import('./sample-pins.js');

test('metresOffStreet: on the piece is 0, beside it is its distance, past its ends counts too, and other addresses are not the sample’s', () => {
  // E 10th Ave runs east and west: a step north is straight off it.
  const at = (n) => ({ address: `${n} E 10th Ave`, ...pinFor(AREAS[0], n, 'E 10th Ave') });
  const p = at(9950);
  assert.ok(metresOffStreet(p) < 0.5, 'on its piece');
  const beside = metresOffStreet({ ...p, lat: p.lat + 0.0009 });
  assert.ok(beside > 95 && beside < 105, `about 100 m beside it: ${beside}`);
  assert.ok(metresOffStreet({ ...p, lat: p.lat + 0.00003 }) < PIN_METRES, 'a few metres is fine');
  // Along the street past its piece's first end, still on the street's line.
  const first = at(9900);
  const past = metresOffStreet({ ...first, lng: first.lng - 0.002 });
  assert.ok(past > 100, `past the end of the piece: ${past}`);
  assert.equal(metresOffStreet({ ...p, lat: null, lng: null }), Infinity, 'no pin at all');
  assert.equal(metresOffStreet({ address: '9950 Nowhere Rd', lat: 49.2, lng: -123.1 }), null);
  assert.equal(metresOffStreet({ address: '123 Main St', lat: 49.2, lng: -123.1 }), null);
  for (const q of samplePeople(320)) assert.ok(metresOffStreet(q) < 0.5, q.address);
});

const stagingWithPins = (moved) => createServer((req, res) => {
  const send = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  const path = req.url.split('?')[0];
  if (path === '/api/auth/demo') return send(302, {}, { location: '/', 'set-cookie': 'sid=fake; Path=/' });
  if (path === '/api/health') return send(200, { env: 'staging', commit: 'abc' });
  if (path === '/api/persons') {
    const persons = samplePeople(320).map(({ area: _a, knock: _k, gift: _g, ...p }, i) => (moved.includes(i) ? { ...p, lat: p.lat + 0.002, lng: p.lng + 0.002 } : p));
    return send(200, { persons });
  }
  return send(200, {});
});

test('scripts/staging-check.mjs fails when a sample person’s pin is off their street, and names only the street', async () => {
  const people = samplePeople(320);
  const { out } = await runCheck(stagingWithPins([3]));
  const street = people[3].address.slice(5);
  assert.match(out, new RegExp(`FAIL {2}1 of the sample’s 320 people has a pin more than ${PIN_METRES} m from their street’s piece of centreline \\(${street}\\)`), out.slice(0, 3000));
  assert.ok(!out.includes(people[3].address), 'no address');
  assert.ok(!out.includes(people[3].last_name), 'no name');

  const good = await runCheck(stagingWithPins([]));
  assert.ok(!/pin more than/.test(good.out), good.out.slice(0, 3000));
});

// ── Classes (GATE.md 3.3): which findings may hold up a release ──
import { readFileSync } from 'node:fs';
import { API_PATHS, PAGES, ANON, GONE } from './staging-paths.js';
import { STARTING_FIELDS } from './sample-prints.js';
import { OPPONENTS } from '../lib/samplecast.js';
import { OLD_WORD } from '../../shared/old-names.js';

const SCRIPT = readFileSync(new URL('../../scripts/staging-check.mjs', import.meta.url), 'utf8');
const SHA = '34a4194f2c2b6936bec15092e1070ae90b11a7fe';

test('every fail() call in scripts/staging-check.mjs names its class: code, content, setting or owner', () => {
  const calls = [...SCRIPT.matchAll(/\bfail\(/g)].length;
  const classed = [...SCRIPT.matchAll(/\bfail\((?:[^;]|\n)*?,\s*'(code|content|setting|owner)'\)/g)].length;
  assert.ok(calls >= 12, `${calls} calls`);
  // One is the definition itself (const fail = (line, cls) => …).
  assert.equal(classed, calls - 1, 'each call site passes a class');
});

// A staging that is right in every way the check reads, with `change` making one thing wrong.
const cleanStaging = (change = {}) => {
  const expected = new Map([...API_PATHS, ...PAGES, ...ANON].map(([p, s]) => [p, s]));
  const persons = Array.from({ length: 320 }, (_, i) => ({ id: i, first_name: 'Sam', address: `99${String(i % 100).padStart(2, '0')} Example St`, city: 'Vancouver', phone: '604-555-0123', email: 'sam@example.org' }));
  return createServer((req, res) => {
    const send = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    const path = req.url.split('?')[0];
    if (change[req.url] || change[path]) { const [st, body] = change[req.url] || change[path]; return send(st, body); }
    if (path === '/api/auth/demo') return send(302, {}, { location: '/', 'set-cookie': 'sid=fake; Path=/' });
    if (path === '/api/health') return send(200, { env: 'staging', commit: SHA.slice(0, 7), sha: SHA, address: null });
    if (path === '/api/persons') return send(200, { persons });
    if (path === '/api/turfs') return send(200, { turfs: [1, 2, 3, 4] });
    if (path === '/api/shifts') return send(200, { shifts: [1, 2, 3, 4, 5] });
    if (path === '/api/scale') return send(200, { scale: { candidates: OPPONENTS.map((o) => ({ name: o.name })) } });
    if (path === '/api/fields') return send(200, { fields: STARTING_FIELDS.map((name) => ({ name })) });
    if (path === '/api/site') return send(200, { skins: [{ key: 'base' }] });
    if (GONE.includes(path)) return send(404, {});
    const want = expected.get(req.url) ?? expected.get(path) ?? 200;
    return send(want, {});
  });
};
const resultOf = (out) => JSON.parse(/^RESULT (.*)$/m.exec(out)?.[1] || 'null');

test('a clean staging passes, and its RESULT line names the commit and nothing else', async () => {
  const { code, out } = await runCheck(cleanStaging());
  assert.equal(code, 0, out.slice(-1500));
  assert.deepEqual(resultOf(out), { sha: SHA, commit: '34a4194', code: 0, content: 0, setting: 0, owner: 0, notes: 0 });
});

test('a visitor’s real-looking name gives code 0, content 1, and RESULT holds no value they typed', async () => {
  const { code, out } = await runCheck(cleanStaging({ '/api/lists': [200, { lists: [{ name: `Simon Fraser ${NEARBY}`, note: `${EMAIL} ${PHONE}` }] }] }));
  assert.equal(code, 1);
  const r = resultOf(out);
  assert.equal(r.code, 0);
  assert.ok(r.content >= 1, JSON.stringify(r));
  const line = /^RESULT .*$/m.exec(out)[0];
  for (const secret of [PHONE, EMAIL, 'Simon', NEARBY, 'Quiet Lane']) assert.ok(!line.includes(secret), secret);
  assert.match(out, /FAIL {2}GET \/api\/lists: a listed real name, “Simon Fraser” \[content\]/);
});

test('NEUTRAL’s removals answering (GONE paths) gives code findings', async () => {
  const { code, out } = await runCheck(cleanStaging({ [GONE[0]]: [200, {}], '/api/membership/form': [200, {}] }));
  assert.equal(code, 1);
  assert.ok(resultOf(out).code >= 2, out.slice(-800));
});

test('a live texting key is a setting; too few shifts is content', async () => {
  const { out } = await runCheck(cleanStaging({ '/api/texting/settings': [200, { sms: true }], '/api/shifts': [200, { shifts: [1, 2, 3] }] }));
  const r = resultOf(out);
  assert.equal(r.setting, 1);
  assert.equal(r.content, 1);
  assert.equal(r.code, 0);
});

test('staging’s own address still on its old name is one owner step: printed, counted, and it fails nothing', async () => {
  const old = `${OLD_WORD}-staging.onrender.com`; // the service's machine name, which Render never changes
  const { code, out } = await runCheck(cleanStaging({
    '/api/health': [200, { env: 'staging', commit: SHA.slice(0, 7), sha: SHA, address: `https://${old}` }],
    '/api/site/guide': [200, { url: `https://${old}/site/` }],
    '/api/connections': [200, { back: `https://${old}/api/auth/google/back` }],
  }));
  assert.equal(code, 0, out.slice(-1500));
  assert.deepEqual(resultOf(out), { sha: SHA, commit: '34a4194', code: 0, content: 0, setting: 0, owner: 1, notes: 0 });
  assert.ok(out.includes(`OWNER staging’s own address is set to ${old}, not 127.0.0.1:`), out.slice(-800));
  assert.match(out, /Render → base-win-staging → Environment → BASE_PUBLIC_URL = http:\/\/127\.0\.0\.1:\d+ \(and remove the same setting under its older name/);
  assert.doesNotMatch(out, /FAIL/);
});

// ── The demo (demo.base.win): the same walk and the same rules ──
// .github/workflows/demo-check.yml runs it daily. BASE_ENV there is "demo".
// Both "staging" and "demo" are names that hold the sample, so the walk
// passes either; production never does. At the demo's own address any name
// but "demo" is a setting to fix (scripts/demo-env-rule.mjs).
const saying = (env) => ({ '/api/health': [200, { env, commit: SHA.slice(0, 7), sha: SHA, address: null }] });

test('the check walks the demo too: env "demo" passes, and its lines say the demo', async () => {
  const { code, out } = await runCheck(cleanStaging(saying('demo')));
  assert.equal(code, 0, out.slice(-1500));
  assert.match(out, /^the demo: commit 34a4194, build unknown, env demo$/m);
  assert.deepEqual(resultOf(out), { sha: SHA, commit: '34a4194', code: 0, content: 0, setting: 0, owner: 0, notes: 0 });
  const staging = await runCheck(cleanStaging());
  assert.match(staging.out, /^staging: commit 34a4194, build unknown, env staging$/m);
});

test('a server that says production, or nothing, is a code finding: the check is only for staging and the demo', async () => {
  for (const env of ['production', 'local', 'Demo', undefined]) {
    const { code, out } = await runCheck(cleanStaging(saying(env)));
    assert.equal(code, 1, String(env));
    assert.ok(out.includes(`FAIL  /api/health says env ${env}, not staging or demo [code]`), out.slice(0, 600));
    assert.equal(resultOf(out).code, 1);
  }
});

test('a live email or texting key on the demo is a setting finding that names the demo’s service', async () => {
  const { code, out } = await runCheck(cleanStaging({ ...saying('demo'), '/api/senders': [200, { system: true }], '/api/texting/settings': [200, { sms: true, voice: true }] }));
  assert.equal(code, 1);
  assert.deepEqual([resultOf(out).setting, resultOf(out).code, resultOf(out).content], [1, 0, 0]);
  assert.match(out, /FAIL {2}the demo has an email key \(a system sender is set up\), a texting key \(texting is on\), a calling key \(calls are on\): any demo visitor could email or text real people\. Unset it in Render → base-win-demo → Environment/);
  // Staging's own line still names staging's service.
  const staging = await runCheck(cleanStaging({ '/api/senders': [200, { system: true }] }));
  assert.match(staging.out, /FAIL {2}staging has an email key \(a system sender is set up\): any demo visitor could email or text real people\. Unset it in Render → base-win-staging → Environment/);
});

// Test keys only, on the demo as on staging (GOING-LIVE.md section 0). The
// check cannot tell a test key from a live one, so each has its own switch
// to say a key is there on purpose: the remedy a failure names must be the
// one its own workflow reads.
test('test keys on the demo: its failure names the demo’s own switch, and with the switch on they are a note', async () => {
  const keys = { '/api/senders': [200, { system: true }], '/api/texting/settings': [200, { sms: true }] };
  const off = await runCheck(cleanStaging({ ...saying('demo'), ...keys }));
  assert.equal(off.code, 1);
  assert.match(off.out, /Unset it in Render → base-win-demo → Environment, or set the repository variable DEMO_TEST_KEYS to 1 if they are test keys\./);
  assert.doesNotMatch(off.out, /STAGING_TEST_KEYS/, 'staging’s switch is not the demo’s: demo-check.yml never reads it');
  const on = await runCheck(cleanStaging({ ...saying('demo'), ...keys }), { STAGING_TEST_KEYS: '1' });
  assert.equal(on.code, 0, on.out.slice(-1500));
  assert.equal(resultOf(on.out).setting, 0);
  assert.match(on.out, /note {2}an email key \(a system sender is set up\), a texting key \(texting is on\): allowed as test keys \(DEMO_TEST_KEYS=1\)/);
  // Staging's own words are as they were.
  const staging = await runCheck(cleanStaging(keys));
  assert.match(staging.out, /Unset it in Render → base-win-staging → Environment, or set STAGING_TEST_KEYS=1 in the workflow if they are test keys\./);
  const stagingOn = await runCheck(cleanStaging(keys), { STAGING_TEST_KEYS: '1' });
  assert.equal(stagingOn.code, 0);
  assert.match(stagingOn.out, /allowed as test keys \(STAGING_TEST_KEYS=1\)/);
});

test('the demo’s own address set to another name is its owner step, on the demo’s service', async () => {
  const { code, out } = await runCheck(cleanStaging({
    '/api/health': [200, { env: 'demo', commit: SHA.slice(0, 7), sha: SHA, address: 'https://base-win-demo.onrender.com' }],
  }));
  assert.equal(code, 0, out.slice(-1500));
  assert.equal(resultOf(out).owner, 1);
  assert.match(out, /OWNER the demo’s own address is set to base-win-demo\.onrender\.com, not 127\.0\.0\.1:\d+: Render → base-win-demo → Environment → BASE_PUBLIC_URL = http:\/\/127\.0\.0\.1:\d+/);
});

test('demo-check.yml: daily and by hand, the demo’s address, the release the demo runs, one issue when it fails, and no status the gate reads', () => {
  const flow = readFileSync(new URL('../../.github/workflows/demo-check.yml', import.meta.url), 'utf8');
  assert.match(flow, /^name: Demo check$/m);
  assert.match(flow, /schedule:\n\s+- cron: '\d+ \d+ \* \* \*'/);
  assert.match(flow, /workflow_dispatch:/);
  assert.match(flow, /ref: production\b/, 'the demo runs the production branch: it is walked with that release’s own check');
  assert.match(flow, /shell: bash\n(?:.*\n)*?\s+run: node scripts\/staging-check\.mjs https:\/\/demo\.base\.win \| tee demo-check\.txt/, 'bash, so a failing check fails the step through tee');
  assert.match(flow, /if: failure\(\)/);
  assert.match(flow, /labels: 'demo-check'/);
  assert.match(flow, /labels: \['demo-check'\]/);
  // It never writes the commit status Promote's gate reads for staging, and never asks for more than it needs.
  assert.doesNotMatch(flow, /commit-status|statuses:/);
  assert.match(flow, /permissions:\n {2}contents: read\n {2}issues: write\n/);
  // Test keys on the demo, on purpose, are said with the demo's own
  // repository variable: staging's switch never lets a key pass on the demo.
  assert.match(flow, /- name: Walk the demo\n\s+shell: bash\n\s+env:\n\s+STAGING_TEST_KEYS: \$\{\{ vars\.DEMO_TEST_KEYS \}\}\n\s+run: node scripts\/staging-check\.mjs/);
  assert.doesNotMatch(flow, /vars\.STAGING_TEST_KEYS/);
  // Plain YAML like the other workflows: no tab, that one expression and never one inside a command, and it pushes nothing.
  assert.ok(!flow.includes('\t'));
  assert.deepEqual(flow.match(/\$\{\{.*?\}\}/g), ['${{ vars.DEMO_TEST_KEYS }}']);
  assert.doesNotMatch(flow, /^\s*run:.*\$\{\{/m);
  assert.doesNotMatch(flow, /git push/);
  // The staging check is as it was: its own address, its own status.
  const staging = readFileSync(new URL('../../.github/workflows/staging-check.yml', import.meta.url), 'utf8');
  assert.match(staging, /run: node scripts\/staging-check\.mjs https:\/\/staging\.base\.win \| tee staging-check\.txt/);
  assert.match(staging, /node scripts\/commit-status\.mjs staging-check staging-check\.txt/);
  // Each names its own server: with two checks, "the demo" is demo.base.win alone.
  assert.match(staging, /- name: Walk staging\n/);
  assert.match(staging, /const title = 'Staging check: something on staging needs a look';/);
  assert.match(flow, /const title = 'Demo check: something on demo\.base\.win needs a look';/);
  assert.match(staging, /labels: 'staging-check'/, 'the open issue is found by its label, so the title may change');
});

test('the door failing prints RESULT with no commit, so the workflow reads staging’s commit itself', async () => {
  const { code, out } = await runCheck(fakeStaging(false));
  assert.equal(code, 1);
  assert.deepEqual(resultOf(out), { sha: null, commit: null, code: 1, content: 0, setting: 0, owner: 0, notes: 0 });
});

// ── The demo with private samples (DEMO_SANDBOXES=on) ──
// No shared sample to walk: the door opens the chooser and signs nobody in.
// The check reads what it can from outside and does not fail on the door.
const sandboxDemo = (state = {}, door = [302, '/try', null]) => createServer((req, res) => {
  const send = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  const path = req.url.split('?')[0];
  if (path === '/api/health') return send(200, { env: 'demo', commit: SHA.slice(0, 7), sha: SHA, demo: { sandboxes: true, locked: true, keys: 0, refused: 0, map: 'google', ...state } });
  if (path === '/api/auth/demo') return send(door[0], {}, { location: door[1], ...(door[2] ? { 'set-cookie': door[2] } : {}) });
  return send(500, { error: `walked ${path}` });
});

test('the demo with private samples passes without a shared sample to walk, and reads nothing past the door', async () => {
  const { code, out } = await runCheck(sandboxDemo());
  assert.equal(code, 0, out.slice(-1500));
  assert.deepEqual(resultOf(out), { sha: SHA, commit: '34a4194', code: 0, content: 0, setting: 0, owner: 0, notes: 1 });
  assert.match(out, /the demo: commit 34a4194, .*env demo, private samples/);
  assert.ok(!/walked/.test(out));
});

test('the demo with private samples: a key that sends is a setting, an unlocked demo or a door that signs in is code', async () => {
  const keys = resultOf((await runCheck(sandboxDemo({ keys: 2 }))).out);
  assert.equal(keys.setting, 1);
  assert.equal(keys.code, 0);
  const unlocked = resultOf((await runCheck(sandboxDemo({ locked: false }))).out);
  assert.equal(unlocked.code, 1);
  const signsIn = await runCheck(sandboxDemo({}, [302, '/', 'sid=fake; Path=/']));
  assert.equal(signsIn.code, 1);
  assert.match(signsIn.out, /the demo’s door answered 302, not the chooser \[code\]/);
});

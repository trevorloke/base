// The daily staging check: walks the deployed demo the way a visitor does
// and says whether anything on it is real.
//
//   node scripts/staging-check.mjs https://staging.base.win
//   node scripts/staging-check.mjs https://demo.base.win     the public demo: the same walk, the same rules
//
// It is for the two servers that hold the sample campaign, staging and the
// demo (BASE_ENV "staging" or "demo"): a server that says anything else at
// /api/health is a `code` finding. What it prints names the one it walked,
// and that one's service in Render (base-win-staging, base-win-demo).
// At the demo's address (demo.<domain>) it fails first, as a setting, when
// /api/health says any name but "demo" (scripts/demo-env-rule.mjs). On the
// demo with private samples (DEMO_SANDBOXES=on) there is no shared sample:
// it checks that the demo locked itself with no key that sends set, and
// that its door opens the chooser, and walks nothing more.
// It enters by the demo's own door (/api/auth/demo), reads what the demo
// walk test reads (server/test/staging-paths.js), and fails when:
//   - a read answers a status other than the one recorded (a page of the
//     public website is only reported: visitors can publish pages);
//   - an answer holds a listed real name (server/test/real-names.js), a
//     phone outside 604-555-01xx, an email outside example.org,
//     example.com and base.win, or a link to a host other than staging
//     itself, base.win, example.org, example.com, schema.org, the free
//     map's tiles or the map's own tile host (/api/map/config);
//   - the sample is not the current one, or what NEUTRAL took away is back;
//   - a sample person's pin is more than 5 m from their street's piece of
//     centreline (server/test/sample-pins.js), so it could sit on a lot;
//   - there are fewer than 320 people, 4 turfs or 5 shifts (more is
//     reported, not failed: visitors add things);
//   - a live email or texting key is set (a system sender, or texting or
//     calls on), unless STAGING_TEST_KEYS=1 says test keys are wanted. The
//     check cannot tell a test key from a live one, so each workflow hands
//     it that switch from its own repository variable: STAGING_TEST_KEYS
//     for staging, DEMO_TEST_KEYS for the demo. What it prints names the
//     variable of the server it walked.
// It changes nothing on staging: every request is a read, apart from the
// demo's own sign-in.
//
// Each finding has a class (GATE.md 3.3), which the release gate reads:
//   code     the door, health, a read's status, an older sample, NEUTRAL's
//            removals back: a visitor's typing cannot cause these. They
//            always hold up a release.
//   content  a real-looking name, phone, email or link; too few people,
//            turfs or shifts; a sample pin off its street: a visitor can
//            cause these. A release may
//            accept them with a reason.
//   setting  a live email, texting or calling key: unset it in Render. A
//            release may accept it with a reason.
//   owner    a known step only the owner can take in Render, such as
//            staging's own address still set to its old .onrender.com name.
//            Printed as OWNER, counted, and never a failure: it holds
//            nothing up.
// At the end it prints one machine line for the workflow:
//   RESULT {"sha":"<40 hex or null>","commit":"<7>","code":n,"content":n,"setting":n,"owner":n,"notes":n}
//
// .github/workflows/staging-check.yml runs it daily and by hand, and
// staging-suite.yml after each deploy; each sets the commit status
// staging-check from the RESULT line, and opens or updates one issue when it
// fails. .github/workflows/demo-check.yml runs it daily against
// https://demo.base.win, from the production branch the demo runs, and opens
// or updates its own issue; it sets no status. The log and the issue are written as if anyone could read them
// (public repository or private): what it
// prints says the kind of thing found and where, never a value a visitor
// typed (no phone, email, name they gave or words around a listed name).
import { API_PATHS, PAGES, ANON, GONE } from '../server/test/staging-paths.js';
import { wrongIn } from '../server/test/real-names.js';
import { STARTING_FIELDS } from '../server/test/sample-prints.js';
import { OPPONENTS } from '../server/lib/samplecast.js';
import { metresOffStreet, PIN_METRES } from '../server/test/sample-pins.js';
import { demoEnvWrong } from './demo-env-rule.mjs';

const base = String(process.argv[2] || '').replace(/\/+$/, '');
if (!/^https?:\/\/[^/]+$/.test(base)) {
  console.error('usage: node scripts/staging-check.mjs https://staging.base.win');
  process.exit(2);
}
const testKeys = process.env.STAGING_TEST_KEYS === '1';
const failures = [];
const notes = [];
const counts = { code: 0, content: 0, setting: 0, owner: 0 };
const CLASSES = Object.keys(counts);
const fail = (line, cls) => {
  if (!CLASSES.includes(cls)) throw new Error(`staging-check: fail() needs a class, not ${cls}`);
  counts[cls] += 1;
  if (cls === 'owner') { console.log(`OWNER ${line}`); return; }
  failures.push(line);
  console.log(`FAIL  ${line} [${cls}]`);
};
const note = (line) => { notes.push(line); console.log(`note  ${line}`); };
let health = {};
// The one machine line: counts and commits only, never a value from an answer.
const result = () => {
  const sha = /^[0-9a-f]{40}$/.test(health.sha || '') ? health.sha : null;
  const commit = /^[0-9a-f]{7}$/.test(health.commit || '') ? health.commit : null;
  console.log(`RESULT ${JSON.stringify({ sha, commit, ...counts, notes: notes.length })}`);
};

// Which of the two it walks: the demo when the address is the demo's, or
// the server says so; staging otherwise. Only for the words it prints.
let demo = /^demo\./i.test(new URL(base).hostname);
const where = () => (demo ? 'the demo' : 'staging');
const service = () => (demo ? 'base-win-demo' : 'base-win-staging');
// The repository variable that says test keys are there on purpose: each
// workflow reads its own (staging-check.yml, demo-check.yml).
const keysSwitch = () => (demo ? 'DEMO_TEST_KEYS' : 'STAGING_TEST_KEYS');
// The environments that hold the sample (server/lib/envname.js SAMPLE_ENVS).
const SAMPLE_ENVS = ['staging', 'demo'];

// What to do when the sample was not made again (STAGING.md 4d).
const resetWord = () => `If the ${demo ? 'demo' : 'staging'} server’s log says “this database’s first campaign is not the demo account’s” or “could not be made in 3 tries”: `
  + `make up one new word (for example fresh-2026-11) and set it as BASE_SAMPLE_RESET in Render → ${service()} → Environment. `
  + 'Nobody issues the word and it is not a secret.';

// One read; a read that breaks off is a status of 0, with the reason.
const request = async (path, cookie, extra = {}) => {
  try {
    const res = await fetch(`${base}${path}`, {
      redirect: 'manual', headers: { ...(cookie ? { cookie } : {}), ...extra }, signal: AbortSignal.timeout(30_000),
    });
    const type = res.headers.get('content-type') || '';
    const body = Buffer.from(await res.arrayBuffer());
    const text = /^(text\/|application\/(json|javascript|xml|manifest\+json))|\+xml|charset=/i.test(type) ? body.toString('utf8') : '';
    return { status: res.status, type, text, headers: res.headers };
  } catch (e) {
    return { status: 0, type: '', text: '', headers: new Headers(), error: e.cause?.message || e.message };
  }
};
const json = (r) => { try { return JSON.parse(r.text); } catch { return null; } };

// ── What the server says it is, before the door ──
// The demo's address must say the demo's own name: under any other it
// wears no "Demo · made-up data" label (staging's would say Staging), so
// this is read first and holds whatever the door answers.
const first = json(await request('/api/health')) || {};
const wrongName = demoEnvWrong(new URL(base).hostname, first.env);
if (wrongName) fail(wrongName, 'setting');

// ── The demo with private samples (DEMO_SANDBOXES=on, server/lib/demoguard.js) ──
// Every visitor gets a sample of their own, so there is no shared sample to
// walk: the door opens the chooser and signs nobody in. What can be checked
// from outside is checked: the server locked itself as the demo, with no
// setting that sends or connects. A private sample is walked in a browser
// by e2e-demo-web.mjs.
if (first.env === 'demo' && first.demo?.sandboxes) {
  health = first;
  demo = true;
  console.log(`${where()}: commit ${health.commit || 'unknown'}, build ${health.build || 'unknown'}, env ${health.env}, private samples`);
  if (!first.demo.locked) fail('the demo is asked for private samples but did not lock itself as the demo (its log says why)', 'code');
  if (Number(first.demo.keys) > 0) fail(`${first.demo.keys} setting${first.demo.keys === 1 ? '' : 's'} that send or connect ${first.demo.keys === 1 ? 'is' : 'are'} set on the demo: unset ${first.demo.keys === 1 ? 'it' : 'them'} in Render → ${service()} → Environment`, 'setting');
  const chooser = await request('/api/auth/demo');
  const to = chooser.headers.get('location') || '';
  if (chooser.status !== 302 || !/\/try$/.test(to.split('?')[0]) || chooser.headers.get('set-cookie')) {
    fail(`the demo’s door answered ${chooser.status}${chooser.error ? ` (${chooser.error})` : ''}, not the chooser`, 'code');
  }
  note('private samples: each visitor’s sample is their own, so the shared sample’s walk does not apply');
  console.log(`\n${failures.length} failed, ${notes.length} noted.`);
  result();
  process.exit(failures.length ? 1 : 0);
}

// ── In by the demo's door ──
const door = await request('/api/auth/demo');
const cookie = (door.headers.get('set-cookie') || '').split(';')[0];
if (door.status !== 302 || !cookie) {
  // Only the status: its words could hold what a visitor typed.
  fail(`the demo’s door answered ${door.status}${door.error ? ` (${door.error})` : ''}`, 'code');
  if (door.status === 503) console.log(`\n${resetWord()}`);
  console.log(`\n${failures.length} failed.`);
  result();
  process.exit(1);
}

health = json(await request('/api/health', cookie)) || {};
if (health.env === 'demo') demo = true;
console.log(`${where()}: commit ${health.commit || 'unknown'}, build ${health.build || 'unknown'}, env ${health.env}`);
if (!SAMPLE_ENVS.includes(health.env)) fail(`/api/health says env ${health.env}, not staging or demo`, 'code');

// The map's own tile host may be named in answers.
const tiles = json(await request('/api/map/config', cookie))?.tiles?.url || '';
const own = [new URL(base).host];
try { own.push(new URL(tiles.replace(/\{[a-z]\}/g, 'a')).host); } catch { /* no tiles */ }
// Staging's own address (BASE_PUBLIC_URL, in every link it makes) should be
// the address walked here. When it still names another host — the old
// .onrender.com name — that is one owner step in Render, said once; the
// links to it in each answer are that same step, not one finding each.
let ownAddress = null;
try { ownAddress = health.address ? new URL(health.address).host.toLowerCase() : null; } catch { /* not an address */ }
if (ownAddress && ownAddress !== own[0].toLowerCase()) {
  own.push(ownAddress);
  fail(`${where()}’s own address is set to ${ownAddress}, not ${own[0]}: Render → ${service()} → Environment → BASE_PUBLIC_URL = ${base} (and remove the same setting under its older name, if it is there)`, 'owner');
}

// ── The walk ──
const reads = [
  ...API_PATHS.map(([path, status]) => ({ name: `GET ${path}`, path, status, signedIn: true })),
  ...PAGES.map(([path, status]) => ({ name: `GET ${path}`, path, status, signedIn: true })),
  ...ANON.map(([path, status]) => ({ name: `GET ${path} (signed out)`, path, status, signedIn: false })),
];
for (const r of reads) {
  const got = await request(r.path, r.signedIn ? cookie : '');
  if (got.status !== r.status) {
    if (/^\/site\//.test(r.path) && got.status < 500) note(`${r.name}: ${got.status}, not ${r.status} (a visitor may have changed the website)`);
    else fail(`${r.name}: ${got.status}${got.error ? ` (${got.error})` : ''}, not ${r.status}`, 'code');
  }
  for (const line of wrongIn(r.name, got.text, { json: /json/.test(got.type), own })) fail(line, 'content');
}

// ── The sample is the current one, and NEUTRAL's removals hold ──
const { persons = [] } = json(await request('/api/persons?limit=2000', cookie)) || {};
const sample = persons.filter((p) => /^99\d\d /.test(p.address || '') && p.city === 'Vancouver');
const turfs = (json(await request('/api/turfs', cookie))?.turfs || []).length;
const shifts = (json(await request('/api/shifts', cookie))?.shifts || []).length;
for (const [what, n, least] of [['people', persons.length, 320], ['turfs', turfs, 4], ['shifts', shifts, 5]]) {
  if (n < least) fail(`${n} ${what}, fewer than the sample’s ${least}`, 'content');
  else if (n > least) note(`${n} ${what}: ${n - least} more than the sample’s ${least} (added by visitors)`);
}
let old = false;
if (sample.length < 320) { old = true; fail(`only ${sample.length} people at the sample’s 99xx addresses: ${where()} still holds an older sample`, 'code'); }
// Each pin on its street's piece of centreline, in the roadway (server/test/
// sample-pins.js). Only the streets are named: they are the cast's. A
// visitor can move a pin, so this is content, not code.
const offStreet = sample.filter((p) => (metresOffStreet(p) ?? 0) > PIN_METRES);
if (offStreet.length) {
  const streets = [...new Set(offStreet.map((p) => p.address.slice(5)))].sort();
  fail(`${offStreet.length} of the sample’s ${sample.length} people ${offStreet.length === 1 ? 'has a pin' : 'have pins'} more than ${PIN_METRES} m from their street’s piece of centreline (${streets.join(', ')}): a dot may sit on somebody’s house. A visitor may have moved it. A new BASE_SAMPLE_RESET word makes the sample again.`, 'content');
}
const scale = json(await request('/api/scale', cookie))?.scale;
const names = (scale?.candidates || []).filter((c) => !c.off).map((c) => c.name);
// The cast's names are in this repository; a visitor's are not printed.
const cast = OPPONENTS.map((o) => o.name);
if (JSON.stringify(names) !== JSON.stringify(cast)) note(`the rating scale does not name just the cast’s three (${cast.join(', ')}): a visitor may have saved the Rating scale screen`);
const fields = (json(await request('/api/fields', cookie))?.fields || []).map((f) => f.name);
const missing = STARTING_FIELDS.filter((f) => !fields.includes(f));
const extra = fields.filter((f) => !STARTING_FIELDS.includes(f));
if (missing.length) note(`fields missing from the ten a campaign starts with: ${missing.join(', ')}`);
if (extra.length) note(`${extra.length} field${extra.length === 1 ? '' : 's'} beyond the ten (a visitor’s, or an older sample’s)`);
for (const path of GONE) {
  const s = (await request(path)).status;
  if (s !== 404) { old = true; fail(`${path} answers ${s}: Imagine Surrey’s pictures are served`, 'code'); }
}
if ((await request('/api/membership/form', cookie)).status !== 404) { old = true; fail(`/api/membership/form answers: the membership form is on ${where()}`, 'code'); }
const reports = json(await request('/api/quick-reports-menu', cookie))?.reports || [];
if (reports.some((r) => /member/i.test(`${r.name} ${r.title}`))) { old = true; fail('the quick reports offer Members', 'code'); }
const skins = (json(await request('/api/site', cookie))?.skins || []).map((s) => s.key);
if (JSON.stringify(skins) !== '["base"]') { old = true; fail(`the website offers the looks ${JSON.stringify(skins)}, not base.win’s alone`, 'code'); }

// ── Keys that would reach real people ──
const senders = json(await request('/api/senders', cookie)) || {};
const texting = json(await request('/api/texting/settings', cookie)) || {};
const live = [];
if (senders.system) live.push('an email key (a system sender is set up)');
if (texting.sms) live.push('a texting key (texting is on)');
if (texting.voice) live.push('a calling key (calls are on)');
if (live.length && !testKeys) fail(`${where()} has ${live.join(', ')}: any demo visitor could email or text real people. Unset it in Render → ${service()} → Environment, or ${demo ? 'set the repository variable DEMO_TEST_KEYS to 1' : 'set STAGING_TEST_KEYS=1 in the workflow'} if they are test keys.`, 'setting');
else if (live.length) note(`${live.join(', ')}: allowed as test keys (${keysSwitch()}=1)`);

// A payment key that isn't a test key: the server holds it and does not use
// it (server/lib/sandbox.js), and says which setting it is, never its value.
const heldKeys = Array.isArray(health.heldKeys) ? health.heldKeys.filter((k) => /^[A-Z_]{3,40}$/.test(k)) : [];
if (heldKeys.length) fail(`${where()} has a payment key that is not a test key (${heldKeys.join(', ')}). It is not used there, and it should not be there: take it out in Render → ${service()} → Environment, or put a Stripe test key in its place.`, 'setting');

if (old) console.log(`\n${resetWord()}`);
console.log(`\n${reads.length} reads; ${failures.length} failed, ${notes.length} noted${counts.owner ? `, ${counts.owner} owner step${counts.owner === 1 ? '' : 's'} waiting` : ''}.`);
result();
process.exit(failures.length ? 1 : 0);

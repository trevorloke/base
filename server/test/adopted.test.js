// The six settings a new organization's own server keeps in its own
// database (lib/adopted.js): only those six, each value checked, Render's
// own value always winning, and the saved ones taken again at every start.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb } from './helpers.js';
import { settingNames } from '../../shared/old-names.js';
import { JURISDICTIONS, timeZone, jurisdiction, city, province, orgName } from '../lib/org.js';
import { publicBase } from '../ext/passwords/reset.js';
import { ADOPTABLE, PROVINCE_CODES, checkAdoptable, saveAdopted, adoptSaved, adoptedNames } from '../lib/adopted.js';

const SIX = ['BASE_PUBLIC_URL', 'BASE_ORG_NAME', 'BASE_TZ', 'BASE_CITY', 'BASE_PROVINCE', 'BASE_JURISDICTION'];
// Each of the six under its name today and its older one.
const NAMES = SIX.flatMap((n) => settingNames(n));
const saved = Object.fromEntries(NAMES.map((k) => [k, process.env[k]]));
const clearEnv = () => { for (const k of NAMES) delete process.env[k]; };
const VALUES = {
  BASE_PUBLIC_URL: 'https://riverton-forward.base.win',
  BASE_ORG_NAME: 'Riverton Forward — Ward 3',
  BASE_TZ: 'America/Toronto',
  BASE_CITY: 'Riverton',
  BASE_PROVINCE: 'ON',
  BASE_JURISDICTION: 'federal',
};
let db;
const rows = async () => (await db.query('select setting, value, request_id from server_settings order by setting')).rows;
const fresh = async () => { await db.query('delete from server_settings'); clearEnv(); };

before(async () => {
  db = await freshDb();
  await fresh();
});
after(() => {
  for (const k of NAMES) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
});

test('only the six: every other name is refused, whatever its value', () => {
  assert.deepEqual([...ADOPTABLE], SIX);
  assert.ok(Object.isFrozen(ADOPTABLE));
  // BASE_SLATES is read once, when shared/canvass.js loads: never one of them.
  for (const name of ['BASE_SLATES', 'BASE_BRAND', 'BOOTSTRAP_FROM', 'BOOTSTRAP_SECRET', 'BASE_PLATFORM_PUBKEY', 'BASE_OWN_URL', 'DATABASE_URL',
    'BASE_OPEN_SIGNUP', 'BASE_ENV', 'base_tz', 'BASE_TZ ', '', 'constructor', '__proto__', 'toString', 'hasOwnProperty', ...settingNames('BASE_TZ').slice(1)]) {
    assert.equal(checkAdoptable(name, 'x'), false, name);
    assert.equal(checkAdoptable(name, 'America/Vancouver'), false, name);
  }
});

test('BASE_PUBLIC_URL: exactly https://<name>.base.win', () => {
  for (const ok of ['https://jane-for-council.base.win', 'https://abc.base.win', 'https://a1-b2-c3.base.win', `https://${'a'.repeat(40)}.base.win`, 'https://123.base.win']) {
    assert.equal(checkAdoptable('BASE_PUBLIC_URL', ok), true, ok);
  }
  for (const no of [
    'http://jane.base.win', 'https://jane.base.win/', 'https://jane.base.win/x', 'https://jane.base.win?x=1', 'https://jane.base.win#x',
    'https://jane.base.win:443', 'https://ab.base.win', `https://${'a'.repeat(41)}.base.win`, 'https://-jane.base.win', 'https://jane-.base.win',
    'https://ja--ne.base.win', 'https://Jane.base.win', 'https://www.jane.base.win', 'https://jane.base.win.example.org', 'https://jane.example.org',
    'https://base.win', 'https://user@jane.base.win', ' https://jane.base.win', 'https://jane.base.win ', 'jane.base.win', '', null, 42,
  ]) {
    assert.equal(checkAdoptable('BASE_PUBLIC_URL', no), false, String(no));
  }
});

test('BASE_ORG_NAME and BASE_CITY: words a person could type, 1 to 120 and 1 to 80', () => {
  for (const [name, max] of [['BASE_ORG_NAME', 120], ['BASE_CITY', 80]]) {
    for (const ok of ['A', 'Riverton Forward — Ward 3', 'Saint-Jean-sur-Richelieu', 'Île-des-Chênes', 'x'.repeat(max)]) assert.equal(checkAdoptable(name, ok), true, `${name} ${ok}`);
    for (const no of ['', '   ', 'x'.repeat(max + 1), 'a\nb', 'a\r\nb', 'a\tb', 'a\u0000b', 'a\u007fb', 'a\u0085b', 'a b', 'a b', null, 7, ['a']]) {
      assert.equal(checkAdoptable(name, no), false, `${name} ${JSON.stringify(no)}`);
    }
  }
});

test('BASE_TZ: a time zone this server knows', () => {
  for (const ok of ['America/Vancouver', 'America/Toronto', 'America/St_Johns', 'America/Halifax', 'UTC', 'Europe/London']) assert.equal(checkAdoptable('BASE_TZ', ok), true, ok);
  for (const no of ['Mars/Olympus', 'America/Vancouver ', ' UTC', '', `America/${'x'.repeat(60)}`, null, -8]) assert.equal(checkAdoptable('BASE_TZ', no), false, String(no));
});

test('BASE_PROVINCE: one of the thirteen, as two capital letters', () => {
  assert.deepEqual([...PROVINCE_CODES], ['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT']);
  for (const ok of PROVINCE_CODES) assert.equal(checkAdoptable('BASE_PROVINCE', ok), true, ok);
  for (const no of ['bc', 'B.C.', 'BC ', 'WA', 'CA', 'British Columbia', '', null]) assert.equal(checkAdoptable('BASE_PROVINCE', no), false, String(no));
});

test('BASE_JURISDICTION: the rules this server knows (lib/org.js), and only those', () => {
  for (const ok of JURISDICTIONS) assert.equal(checkAdoptable('BASE_JURISDICTION', ok), true, ok);
  // 'none' once the rules for an organization with no election are known here, and not before.
  assert.equal(checkAdoptable('BASE_JURISDICTION', 'none'), JURISDICTIONS.includes('none'));
  for (const no of ['BC-MUNICIPAL', 'bc-municipal ', 'us-federal', 'municipal', '', null]) assert.equal(checkAdoptable('BASE_JURISDICTION', no), false, String(no));
});

test('saveAdopted: each value in place of the one before, with the set-up that saved it; a bad one saves nothing and names only the setting', async () => {
  await fresh();
  await db.transaction((tx) => saveAdopted(tx, VALUES, 'run-one-0001'));
  assert.deepEqual(await rows(), Object.entries(VALUES).sort(([a], [b]) => (a < b ? -1 : 1)).map(([setting, value]) => ({ setting, value, request_id: 'run-one-0001' })));
  await db.transaction((tx) => saveAdopted(tx, { BASE_TZ: 'America/Halifax' }, 'run-two-0002'));
  const tz = (await rows()).find((r) => r.setting === 'BASE_TZ');
  assert.deepEqual(tz, { setting: 'BASE_TZ', value: 'America/Halifax', request_id: 'run-two-0002' });
  assert.equal((await rows()).length, 6);

  const before = await rows();
  for (const bad of [{ BASE_CITY: 'Lakeview', BASE_TZ: 'Mars/Olympus' }, { BASE_CITY: 'Lakeview', BASE_SLATES: 'council' }, { BASE_PUBLIC_URL: 'https://evil.example.org' }]) {
    await assert.rejects(
      db.transaction((tx) => saveAdopted(tx, bad, 'run-bad-0003')),
      (e) => {
        assert.match(e.message, /^saveAdopted: BASE_[A-Z_]+ is not a value this server keeps$/);
        assert.ok(!/Mars|evil|council/.test(e.message), 'never the value');
        return true;
      },
    );
  }
  assert.deepEqual(await rows(), before, 'the whole write undone: nothing saved');
});

test('adoptSaved: nothing saved changes nothing', async () => {
  await fresh();
  assert.deepEqual(await adoptSaved(db), { adopted: [], render: [] });
  for (const k of SIX) assert.equal(process.env[k], undefined, k);
  assert.deepEqual(adoptedNames(), []);
});

test('adoptSaved: the saved values into this process at once, and every reader uses them now', async () => {
  await fresh();
  await db.transaction((tx) => saveAdopted(tx, VALUES, 'run-one-0001'));
  const r = await adoptSaved(db);
  assert.deepEqual(r, { adopted: SIX, render: [] });
  for (const [k, v] of Object.entries(VALUES)) assert.equal(process.env[k], v, k);
  assert.deepEqual(adoptedNames(), SIX);
  // Each reader reads when it is needed (lib/org.js, ext/passwords/reset.js).
  assert.equal(timeZone(), 'America/Toronto');
  assert.equal(jurisdiction(), 'federal');
  assert.equal(city(), 'Riverton');
  assert.equal(province(), 'ON');
  assert.equal(orgName(), 'Riverton Forward — Ward 3');
  assert.equal(publicBase(), 'https://riverton-forward.base.win');
  // Saved again with a new value (the same set-up, carried on): this process takes it too.
  await db.transaction((tx) => saveAdopted(tx, { BASE_CITY: 'Lakeview' }, 'run-one-0001'));
  assert.deepEqual((await adoptSaved(db)).adopted, SIX);
  assert.equal(city(), 'Lakeview');
});

test('Render\'s own value wins, under its name today or its older one, and is reported; the same value is neither', async () => {
  await fresh();
  await db.transaction((tx) => saveAdopted(tx, VALUES, 'run-one-0001'));
  // Render's settings are there when a process starts (a change to them
  // starts a new one): a process that has taken nothing yet.
  process.env.BASE_TZ = 'America/Vancouver';
  process.env[settingNames('BASE_CITY')[1]] = 'Hope';
  process.env.BASE_PROVINCE = 'ON';
  const started = await import('../lib/adopted.js?render=1');
  const r = await started.adoptSaved(db);
  assert.deepEqual(r.render, ['BASE_TZ', 'BASE_CITY']);
  assert.deepEqual(r.adopted, ['BASE_PUBLIC_URL', 'BASE_ORG_NAME', 'BASE_JURISDICTION']);
  assert.equal(process.env.BASE_TZ, 'America/Vancouver', 'Render\'s, untouched');
  assert.equal(process.env.BASE_CITY, undefined, 'never set over an older name');
  assert.equal(city(), 'Hope');
  assert.equal(process.env.BASE_PROVINCE, 'ON', 'the same value as saved: in neither list');
  assert.deepEqual(started.adoptedNames(), ['BASE_PUBLIC_URL', 'BASE_ORG_NAME', 'BASE_JURISDICTION']);

  // A value this process took, changed since by anything else, is that one's now.
  process.env.BASE_JURISDICTION = 'bc-provincial';
  const again = await started.adoptSaved(db);
  assert.deepEqual(again.render, ['BASE_TZ', 'BASE_CITY', 'BASE_JURISDICTION']);
  assert.equal(process.env.BASE_JURISDICTION, 'bc-provincial');
  assert.deepEqual(started.adoptedNames(), ['BASE_PUBLIC_URL', 'BASE_ORG_NAME']);
});

test('a saved row that is not one of the six, or not a value it may hold, is never taken', async () => {
  await fresh();
  await db.query("insert into server_settings (setting, value, request_id) values ('BASE_SLATES', 'council', 'by-hand-01'), ('DATABASE_URL', 'postgres://x', 'by-hand-01'), ('BASE_TZ', 'Mars/Olympus', 'by-hand-01'), ('BASE_PUBLIC_URL', 'https://evil.example.org', 'by-hand-01')");
  const slates = process.env.BASE_SLATES;
  const url = process.env.DATABASE_URL;
  assert.deepEqual(await adoptSaved(db), { adopted: [], render: [] });
  assert.equal(process.env.BASE_SLATES, slates);
  assert.equal(process.env.DATABASE_URL, url);
  assert.equal(process.env.BASE_TZ, undefined);
  assert.equal(process.env.BASE_PUBLIC_URL, undefined);
});

test('after a restart (a fresh module over the same database), the saved values come back; Render\'s still win', async () => {
  await fresh();
  await db.transaction((tx) => saveAdopted(tx, VALUES, 'run-one-0001'));
  assert.deepEqual((await adoptSaved(db)).adopted, SIX);
  // A new process starts with Render's settings only, and this file knows nothing yet.
  clearEnv();
  const restarted = await import('../lib/adopted.js?restart=1');
  assert.deepEqual(restarted.adoptedNames(), []);
  const r = await restarted.adoptSaved(db);
  assert.deepEqual(r, { adopted: SIX, render: [] });
  for (const [k, v] of Object.entries(VALUES)) assert.equal(process.env[k], v, k);
  assert.deepEqual(restarted.adoptedNames(), SIX);
  assert.equal(timeZone(), 'America/Toronto');

  clearEnv();
  process.env.BASE_ORG_NAME = 'Named on Render';
  const again = await import('../lib/adopted.js?restart=2');
  const r2 = await again.adoptSaved(db);
  assert.deepEqual(r2.render, ['BASE_ORG_NAME']);
  assert.equal(process.env.BASE_ORG_NAME, 'Named on Render');
  assert.equal(process.env.BASE_TZ, 'America/Toronto');
});

test('a ready server reads them again every minute: a set-up saved after this process started is taken without a restart', async () => {
  await fresh();
  // This process started first and found nothing (Render runs the old one
  // and the new one side by side while it deploys)...
  const started = await import('../lib/adopted.js?restart=3');
  assert.deepEqual(await started.adoptSaved(db), { adopted: [], render: [] });
  // ...then the set-up landed on the other one, and was saved.
  await db.transaction((tx) => saveAdopted(tx, VALUES, 'run-one-0001'));
  assert.equal(process.env.BASE_TZ, undefined);
  const stop = started.keepAdopting(() => db, { everyMs: 20 });
  try {
    for (let i = 0; i < 100 && process.env.BASE_TZ === undefined; i += 1) await new Promise((ok) => setTimeout(ok, 20));
  } finally { stop(); }
  for (const [k, v] of Object.entries(VALUES)) assert.equal(process.env[k], v, k);
  assert.deepEqual(started.adoptedNames(), SIX);
  assert.equal(timeZone(), 'America/Toronto');
  // A database not answering, or not there at all, is tried again next time, never a throw.
  let asked = 0;
  const down = started.keepAdopting(() => { asked += 1; if (asked % 2) throw new Error('not there'); return Promise.reject(new Error('down')); }, { everyMs: 10 });
  await new Promise((ok) => setTimeout(ok, 80));
  down();
  assert.ok(asked >= 2, String(asked));
  // Only a ready server does it (index.js), so every other server is as it was.
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(index, /if \(bootstrapMode\(\) === 'signed'\) keepAdopting\(getDb\);/);
  assert.equal(index.match(/keepAdopting\(/g).length, 1);
});

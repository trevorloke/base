// Rules 'none' (lib/org.js JURISDICTIONS): for an organization that isn't
// in a B.C. election, no contribution limit is checked. The setting names
// it, the first sign-up takes it (or names it itself), and a gift over
// B.C.'s limit goes in neither flagged nor refused: cap_rules has no row
// for it, so lib/cap.js finds no rule and never guesses one. Any value the
// list doesn't have is still B.C. municipal, as before.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client } from './helpers.js';
import { JURISDICTIONS, jurisdiction, orgOut } from '../lib/org.js';
import { checkCap } from '../lib/cap.js';
import { roomFor, fits } from '../ext/payments/limits.js';
import { paymentsData } from '../ext/payments/checkout.js';
import { settingNames } from '@base-win/shared/old-names';

// The setting under its name today and its older one (shared/old-names.js).
const NAMES = settingNames('BASE_JURISDICTION');
const kept = Object.fromEntries(NAMES.map((k) => [k, process.env[k]]));
const setRules = (value) => {
  for (const k of NAMES) delete process.env[k];
  if (value !== undefined) process.env.BASE_JURISDICTION = value;
};
let db;

before(async () => {
  db = await freshDb();
  setRules(undefined);
});
after(() => {
  for (const [k, v] of Object.entries(kept)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

const workspaceOf = async (id) => (await db.query('select id, name, jurisdiction, settings from workspaces where id = $1', [id])).rows[0];
// A campaign of its own, signed up with these rules (none named: the server's).
const campaignWith = async (rules) => {
  const c = new Client();
  const r = await c.signup({ workspaceName: `Rules ${rules ?? 'unnamed'}`, jurisdiction: rules });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { c, ws: await workspaceOf(r.json.workspace.id) };
};
// $2,000 on one day of 2026: over B.C.'s municipal limit for 2026 ($1,429.70).
const OVER_BC = 200000;
const DAY = '2026-03-02';

test('the rules a setting may name: the three there were, and none', () => {
  assert.deepEqual(JURISDICTIONS, ['bc-municipal', 'bc-provincial', 'federal', 'none']);
  for (const j of JURISDICTIONS) assert.equal(typeof j, 'string', String(j));
});

test('BASE_JURISDICTION=none: the server says none, and so does what the app is told', async () => {
  setRules('none');
  try {
    assert.equal(jurisdiction(), 'none');
    assert.equal(orgOut().jurisdiction, 'none');
    const setup = await new Client().get('/api/auth/setup');
    assert.equal(setup.status, 200);
    assert.equal(setup.json.org.jurisdiction, 'none');
  } finally { setRules(undefined); }
});

test('any value the list doesn’t have is still B.C. municipal, as before', () => {
  try {
    for (const value of [undefined, '', 'moon', 'None', 'NONE', 'no', 'nothing', 'bc', 'sample-vancouver']) {
      setRules(value);
      assert.equal(jurisdiction(), 'bc-municipal', String(value));
      assert.equal(orgOut().jurisdiction, 'bc-municipal', String(value));
    }
  } finally { setRules(undefined); }
});

test('the first sign-up (routes/auth.js) takes none: named in the sign-up, or the server’s own', async () => {
  const named = await campaignWith('none');
  assert.equal(named.ws.jurisdiction, 'none');
  const me = await named.c.get('/api/auth/me');
  assert.equal(me.json.workspace.jurisdiction, 'none');
  // Named by the server: a sign-up that names no rules gets its rules.
  setRules('none');
  try {
    const fromServer = await campaignWith(undefined);
    assert.equal(fromServer.ws.jurisdiction, 'none');
  } finally { setRules(undefined); }
  // Rules the server doesn't know are still refused.
  const bad = await new Client().signup({ workspaceName: 'Rules moon', jurisdiction: 'moon' });
  assert.equal(bad.status, 400);
});

test('none: a gift over B.C.’s limit goes in, never flagged, and nothing checks or refuses it', async () => {
  // No limit is kept for none, so none is ever found.
  assert.equal((await db.query("select count(*)::int as n from cap_rules where jurisdiction = 'none'")).rows[0].n, 0);
  // The same gift in a B.C. municipal campaign is over its limit and flagged.
  const bc = await campaignWith('bc-municipal');
  const bcDonor = await bc.c.createPerson('Dana Over');
  const bcGift = await bc.c.action('gift.log', { person_id: bcDonor.id, amount_cents: OVER_BC, date: DAY, method: 'card' });
  assert.equal(bcGift.status, 200, JSON.stringify(bcGift.json));
  assert.equal(bcGift.json.gift.flagged, true);
  assert.equal(bcGift.json.compliance.checked, true);
  assert.equal(bcGift.json.compliance.over, true);

  const { c, ws } = await campaignWith('none');
  const donor = await c.createPerson('Dana Over');
  const first = await c.action('gift.log', { person_id: donor.id, amount_cents: OVER_BC, date: DAY, method: 'card' });
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(first.json.gift.flagged, false);
  assert.equal(first.json.gift.flag_reason, null);
  assert.equal(first.json.compliance.checked, false);
  const more = await c.action('gift.log', { person_id: donor.id, amount_cents: OVER_BC, date: DAY, method: 'card' });
  assert.equal(more.status, 200);
  assert.equal(more.json.gift.flagged, false, 'a total of $4,000 is not checked either');
  // The engine itself: no rule, so nothing is checked.
  const cap = await checkCap(db, { workspaceId: ws.id, personId: donor.id, date: DAY, jurisdiction: ws.jurisdiction, settings: ws.settings });
  assert.equal(cap.checked, false);
  // Nothing refuses a gift online either: no room to run out of, no limit to show.
  assert.deepEqual(fits(await roomFor(db, ws, donor.id), { cadence: 'once', amountCents: OVER_BC }), { ok: true, unchecked: true });
  assert.equal((await paymentsData(db, ws)).limit_cents, null);
  // None of its gifts is flagged.
  const flagged = (await db.query('select count(*)::int as n from gifts where workspace_id = $1 and flagged', [ws.id])).rows[0].n;
  assert.equal(flagged, 0);
});

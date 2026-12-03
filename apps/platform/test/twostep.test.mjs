// Whether each campaign requires two-step sign-in of its managers,
// treasurers and staff: read from its health (twoStepRequired), kept with
// each check, shown on the campaign's page, and a chip on a client's
// production that doesn't. A release too old to say shows a dash, no chip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, setUp, baseEnv } from './helpers.mjs';
import { makeApp } from '../server.mjs';
import { createCampaign, chipsFor } from '../campaigns.mjs';
import { fieldsOf } from '../poller.mjs';
import { twoStepWords } from '../pages/campaigns.mjs';
import { currentKid } from '../keys.mjs';

baseEnv();
const INST = 'EBESExQVFhcYGRobHB0eHw';
const A = 'https://base-win-a.onrender.com';
const answers = new Map();
const fetcher = async (url) => {
  const a = answers.get(url);
  if (!a) throw Object.assign(new Error('x'), { name: 'ECONNREFUSED' });
  return { status: 200, body: JSON.stringify(a), ms: 4 };
};
const health = (over = {}) => ({
  ok: true, database: 'ok', service: 'base.win', env: 'production', commit: 'd9130ae', tzdataCurrent: true, ownOrigin: A, instance: INST,
  address: 'https://a.base.win', entry: 'ready', platformKids: [currentKid()], setupOpen: false, campaignMade: true, store: 'postgres', ...over,
});

test('the health field: a boolean or nothing', () => {
  assert.equal(fieldsOf(health({ twoStepRequired: true })).two_step_required, true);
  assert.equal(fieldsOf(health({ twoStepRequired: false })).two_step_required, false);
  assert.equal(fieldsOf(health()).two_step_required, null, 'an older release says nothing');
  assert.equal(fieldsOf(health({ twoStepRequired: 'yes' })).two_step_required, null);
});

test('the words and the chip', () => {
  assert.equal(twoStepWords({ answering: true, two_step_required: true }), 'Required for managers, treasurers and staff');
  assert.equal(twoStepWords({ answering: true, two_step_required: false }), 'Not required');
  assert.equal(twoStepWords({ answering: true, two_step_required: null }), '—');
  assert.equal(twoStepWords({ answering: false, two_step_required: true }), '—');
  assert.equal(twoStepWords(null), '—');
  const server = { answering: true, database: 'ok', store: 'postgres', tz_current: true, entry: 'ready', platform_kids: [currentKid()], own_origin: A, env_reported: 'production', instance: INST, setup_open: false, campaign_made: true, commit: 'd9130ae' };
  const envRow = { env: 'production', server_url: A, instance: INST };
  const client = { name: 'a', kind: 'client' };
  assert.deepEqual(chipsFor({ campaign: client, envRow, server: { ...server, two_step_required: false } }), ['Two-step sign-in not required']);
  assert.deepEqual(chipsFor({ campaign: client, envRow, server: { ...server, two_step_required: true } }), []);
  assert.deepEqual(chipsFor({ campaign: client, envRow, server: { ...server, two_step_required: null } }), []);
  assert.deepEqual(chipsFor({ campaign: { name: 'sample', kind: 'sample' }, envRow: { ...envRow, env: 'staging' }, server: { ...server, env_reported: 'staging', two_step_required: false } }), []);
});

test('Check now keeps it, and the campaign’s page says it', async () => {
  const { db } = await freshApp();
  const app = makeApp({ db, fetcher });
  const { b } = await setUp(app, db);
  await db.transaction((tx) => createCampaign(tx, { name: 'a', display: 'Example A', serverUrl: A }));
  answers.set(`${A}/api/health`, health({ twoStepRequired: true }));
  answers.set('https://a.base.win/api/health', health());
  await b.post('/c/a/check-now', {});
  const kept = (await db.query("select two_step_required from checks where campaign = 'a' and via = 'server' order by id desc limit 1")).rows[0];
  assert.equal(kept.two_step_required, true);
  let page = await (await b.get('/c/a')).text();
  assert.match(page, /<dt>Two-step sign-in<\/dt><dd>Required for managers, treasurers and staff<\/dd>/);
  answers.set(`${A}/api/health`, health({ twoStepRequired: false }));
  await b.post('/c/a/check-now', {});
  page = await (await b.get('/c/a')).text();
  assert.match(page, /<dt>Two-step sign-in<\/dt><dd>Not required<\/dd>/);
  assert.match(page, /Two-step sign-in not required/);
});

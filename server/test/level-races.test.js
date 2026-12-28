// The races a campaign is shown follow its rules (shared/canvass.js
// racesFor): city council and school board are a municipal campaign's; a
// provincial or federal campaign is shown its one race, under the same
// first code, so nothing kept against that code moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, Client, runTag } from './helpers.js';
import { SLATES, DEFAULT_SLATE, racesFor, LEVEL_RACE } from '@base-win/shared/canvass';

const ok = (r) => { assert.equal(r.status, 200, `${r.status} ${JSON.stringify(r.json)}`); return r.json; };

test('the rule: one race for a provincial or federal campaign, the server’s list for every other', () => {
  assert.deepEqual(racesFor('bc-provincial'), [{ code: DEFAULT_SLATE, label: 'Provincial election' }]);
  assert.deepEqual(racesFor('federal'), [{ code: DEFAULT_SLATE, label: 'Federal election' }]);
  for (const j of ['bc-municipal', 'none', undefined, null, 'somewhere']) assert.equal(racesFor(j), SLATES, String(j));
  assert.deepEqual(Object.keys(LEVEL_RACE), ['bc-provincial', 'federal']);
});

test('what the app is told, Path to win and the map’s meter all name the campaign’s own race', async () => {
  await freshDb();
  for (const [jurisdiction, labels] of [['bc-provincial', ['Provincial election']], ['federal', ['Federal election']], ['bc-municipal', SLATES.map((s) => s.label)]]) {
    const c = new Client();
    await c.signup({ workspaceName: `Races ${jurisdiction} ${runTag}`, jurisdiction });
    const me = ok(await c.get('/api/auth/me'));
    assert.deepEqual(me.org.slates.map((s) => s.label), labels, jurisdiction);
    assert.equal(me.org.slates[0].code, DEFAULT_SLATE, `${jurisdiction}: the first code stays`);
    const ptw = ok(await c.get('/api/pathtowin'));
    assert.deepEqual(ptw.races.map((r) => r.label), labels, `${jurisdiction}: Path to win`);
    // A number saved for the race is the one the map's meter reads, in its words.
    ok(await c.action('pathtowin.save', { races: { [DEFAULT_SLATE]: { how: 'direct', votes: 3 } } }));
    assert.equal(ok(await c.get('/api/blocks?fresh=1')).race.label, labels[0], `${jurisdiction}: the meter`);
  }
});

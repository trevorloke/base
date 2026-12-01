// The public demo's service in Render (base-win-demo, demo.base.win) is
// base.win's own, like staging's: the control centre never takes it for a
// client's, never connects the sample to it (the sample is staging), and
// never makes a service or database under its names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guard, makeRefusal, makeNames, REFUSALS, STAGING_NAME, DEMO_NAME } from '../render-guard.mjs';
import { RESERVED } from '../campaigns.mjs';

const OWNER = 'tea-000000000000000000aa';
const REPO = 'https://github.com/example/base';
const self = { ownerId: OWNER, repo: REPO };
const svcOf = (name, more = {}) => ({
  id: `srv-${name}`, name, ownerId: OWNER, repo: REPO, type: 'web_service', url: `https://${name}.onrender.com`, branch: 'production', suspended: false, ...more,
});
const envRowFor = (svc, env) => ({ server_url: svc.url, instance: 'inst-1', env });
const ask = (campaign, svc, env, more = {}) => guard({ campaign, envRow: envRowFor(svc, env), self, svc, ownId: 'srv-base-platform', phase: 'link', ...more });

test('the demo’s service is never a client’s, whatever its address and branch say', () => {
  assert.equal(DEMO_NAME, 'base-win-demo');
  const client = { name: 'riverton', kind: 'client' };
  const demo = svcOf(DEMO_NAME);
  assert.equal(ask(client, demo, 'production'), 'demo');
  assert.equal(REFUSALS.demo, 'This is the demo’s service. It can’t be a client’s.');
  // Later, on any page: the same refusal, not "connect again".
  assert.equal(ask(client, demo, 'production', { phase: 'use' }), 'demo');
  // A campaign that somehow carried the reserved name is refused the same way.
  assert.equal(ask({ name: 'demo', kind: 'client' }, demo, 'production'), 'demo');
  // Staging's is as it was, and a client's own service still passes.
  assert.equal(ask(client, svcOf(STAGING_NAME, { branch: 'main' }), 'production'), 'staging');
  assert.equal(ask(client, svcOf('base-win-riverton'), 'production'), null);
});

test('the sample connects to staging’s service only: not to the demo’s', () => {
  const sample = { name: 'sample', kind: 'sample' };
  assert.equal(ask(sample, svcOf(DEMO_NAME), 'staging'), 'not-staging');
  assert.equal(ask(sample, svcOf(STAGING_NAME, { branch: 'main' }), 'staging'), null);
});

test('nothing is ever made under the demo’s names, and demo is not a client’s short name', () => {
  assert.deepEqual(makeNames('demo'), { service: 'base-win-demo', database: 'base-win-demo-db' });
  assert.match(makeRefusal('demo'), /base-win-demo is kept for base\.win/);
  assert.match(makeRefusal('staging'), /base-win-staging is kept for base\.win/);
  assert.ok(RESERVED.includes('demo'));
  assert.equal(makeRefusal('riverton'), null);
});

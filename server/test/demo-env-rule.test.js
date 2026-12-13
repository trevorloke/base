// The daily demo check fails when https://demo.base.win says any name but
// "demo" at /api/health: under staging it wears the Staging badge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoEnvWrong } from '../../scripts/demo-env-rule.mjs';

test('the demo’s address must say env demo', () => {
  assert.equal(demoEnvWrong('demo.base.win', 'demo'), null);
  for (const env of ['staging', 'production', 'local', undefined]) {
    const line = demoEnvWrong('demo.base.win', env);
    assert.ok(line, String(env));
    assert.match(line, /not demo/);
    assert.match(line, /base-win-demo/);
  }
  assert.ok(demoEnvWrong('DEMO.example.org', 'staging'));
});

test('any other address keeps its own name', () => {
  for (const host of ['staging.base.win', 'localhost', 'demos.example.org', 'my-demo.example.org']) {
    assert.equal(demoEnvWrong(host, 'staging'), null, host);
  }
});

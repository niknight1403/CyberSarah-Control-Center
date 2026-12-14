import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { verifyRevenueSchemaBridge } from './revenue-readiness-bridge.mjs';

const contract = JSON.parse(readFileSync(new URL('../modules/revenue-os/artifacts/api-server/src/lib/readiness-contract.json', import.meta.url), 'utf8'));
const expected = [
  'hara_proposals', 'hara_performance', 'subscription_plans', 'customer_subscriptions',
  'subscription_invoices', 'cross_sell_rules', 'cross_sell_recommendations', 'expansion_chancen',
];
const input = { origin: 'https://revenue.example', key: 'x'.repeat(32), contract };
const ready = { status: 'ready', version: 1, tables: expected };
const denied = () => new Response(null, { status: 403 });
const verify = (payload, anonymous = denied) => {
  let count = 0;
  return verifyRevenueSchemaBridge(input, async () => ++count === 1 ? anonymous() : Response.json(payload));
};

test('fixed contract contains all eight zero-row SELECT probes', () => {
  assert.deepEqual(Object.keys(contract.queries), expected);
  for (const [table, statement] of Object.entries(contract.queries)) {
    assert.match(statement, new RegExp(`^SELECT [a-z_, ]+ FROM public\\.${table} LIMIT 0$`));
  }
});

test('requires anonymous rejection and a non-redirected authenticated GET', async () => {
  let calls = 0;
  const result = await verifyRevenueSchemaBridge(input, async (url, opts) => {
    assert.equal(url.href, 'https://revenue.example/api/internal/revenue-readiness');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.method, 'GET');
    if (++calls === 1) {
      assert.equal(opts.headers, undefined);
      return denied();
    }
    assert.equal(opts.headers['X-Revenue-Internal-Key'], input.key);
    return Response.json(ready);
  });
  assert.equal(calls, 2);
  assert.deepEqual(result, { ok: true, code: 'READY_ALL_EIGHT_TABLES' });
});

test('does not trust a public proof, a 404, or a redirect', async () => {
  for (const status of [200, 302, 404]) {
    const result = await verify(ready, () => new Response(null, { status }));
    assert.equal(result.code, 'AUTH_NOT_ENFORCED');
  }
});
test('rejects partial, duplicated, stale and oversized proofs', async () => {
  for (const payload of [
    { ...ready, tables: expected.slice(1) },
    { ...ready, tables: [...expected.slice(1), expected[1]] },
    { ...ready, version: 0 },
    { ...ready, filler: 'x'.repeat(2100) },
  ]) assert.equal((await verify(payload)).code, 'INVALID_SCHEMA_PROOF');
});
test('refuses non-HTTPS/ambiguous origins and missing keys before requesting', async () => {
  const invalid = [
    { ...input, origin: 'http://revenue.example' },
    { ...input, origin: 'https://user@revenue.example' },
    { ...input, origin: 'https://revenue.example/path' },
    { ...input, key: undefined },
  ];
  for (const value of invalid) {
    let calls = 0;
    assert.equal((await verifyRevenueSchemaBridge(value, async () => { calls++; return denied(); })).code, 'INVALID_CONFIGURATION');
    assert.equal(calls, 0);
  }
});

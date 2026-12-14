import test from 'node:test';
import assert from 'node:assert/strict';
import { hostedRevenueBridge, hostedRevenueDatabase } from '../lib/db/src/revenue-bridge-hosting.ts';

test('legacy bridge never opens a public listener by default', () => {
  assert.equal(hostedRevenueBridge({}), false);
  assert.throws(() => hostedRevenueBridge({ REVENUE_OS_INTEGRATION_HOSTED: '1' }));
  assert.throws(() => hostedRevenueBridge({ REVENUE_OS_INTEGRATION_HOSTED: '1', RENDER: 'true' }));
  assert.equal(hostedRevenueBridge({
    REVENUE_OS_INTEGRATION_HOSTED: '1', RENDER: 'true', REVENUE_OS_INTEGRATION_ONLY: '1'
  }), true);
});

const endpoint = 'postgresql://test:fixture@db.example.invalid/revenue';
test('uses explicit verified TLS without connection-string override', () => {
  assert.deepEqual(hostedRevenueDatabase(endpoint + '?sslmode=verify-full', {}), {
    connectionString: endpoint, ssl: { rejectUnauthorized: true }
  });
});

test('rejects insecure, competing TLS options and secret-bearing invalid URLs without logging them', () => {
  for (const raw of [
    undefined, endpoint, endpoint + '?sslmode=require', endpoint + '?sslmode=disable',
    endpoint + '?sslmode=verify-full&sslmode=disable', endpoint + '?sslmode=verify-full&sslrootcert=x',
    endpoint + '?sslmode=verify-full#fragment', 'https://test:fixture@db.example.invalid/revenue?sslmode=verify-full'
  ]) {
    assert.throws(() => hostedRevenueDatabase(raw, {}), error => !/fixture|db\.example\.invalid/.test(error.message));
  }
});

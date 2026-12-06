import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createBridge, productionDbOptions } from './bridge.mjs';

const key = 'a'.repeat(43);
async function run(t, reader, now) {
  const server = createBridge({ key, reader, now });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return (path, options) => fetch('http://127.0.0.1:' + server.address().port + path, options);
}
const headers = { 'x-revenue-internal-key': key };

test('only strict verified TLS DSNs can configure hosted Postgres', () => {
  const good = productionDbOptions('postgresql://standby:userpass@db.example.org/db?sslmode=verify-full');
  assert.equal(good.ssl.rejectUnauthorized, true);
  assert.equal(good.ssl.servername, 'db.example.org');
  assert.equal(good.connectionString.includes('sslmode'), false);
  for (const raw of [
    'postgresql://u:p@db.example.org/db?sslmode=require',
    'postgresql://u:p@db.example.org/db?sslmode=verify-full&sslmode=disable',
    'postgresql://u:p@127.0.0.1/db?sslmode=verify-full',
    'postgresql://u:p@db.example.org:1234/db?sslmode=verify-full',
    'postgresql://u:p@db.internal/db?sslmode=verify-full',
  ]) assert.throws(() => productionDbOptions(raw));
});

test('public health is rate-bounded and does not claim full release readiness', async t => {
  let checks = 0, time = 0;
  const get = await run(t, { check: async () => ++checks === 1 }, () => time);
  const responses = await Promise.all([get('/api/healthz'), get('/api/healthz')]);
  for (const res of responses) {
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'read_only', mode: 'read_only' });
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
  assert.equal(checks, 1);
  time += 11000;
  assert.equal((await get('/api/healthz')).status, 503);
});

test('authorization occurs before all protected reads; writes refuse even a valid key', async t => {
  const reads = [];
  const get = await run(t, { read: async path => { reads.push(path); return { proposals: [] }; } });
  assert.equal((await get('/api/hara/overview')).status, 403);
  assert.equal((await get('/api/hara/overview', { headers: { 'x-revenue-internal-key': ['a'.repeat(43), 'a'.repeat(43)] } })).status, 403);
  assert.equal((await get('/api/hara/scan', { method: 'POST' })).status, 403);
  assert.equal((await get('/api/hara/scan', { method: 'POST', headers })).status, 405);
  assert.equal((await get('/api/hara/overview', { method: 'POST', headers })).status, 405);
  assert.equal((await get('/api/expansion/chancen?anything=else', { headers })).status, 404);
  assert.deepEqual(reads, []);
  const res = await get('/api/hara/overview', { headers });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { proposals: [] });
  assert.deepEqual(reads, ['/api/hara/overview']);
});

test('database details and oversize responses do not leak', async t => {
  const get = await run(t, { read: async path => {
    if (path === '/api/hara/overview') throw new Error('test credential must never be shown');
    return 'x'.repeat(98 * 1024);
  } });
  for (const path of ['/api/hara/overview', '/api/expansion/chancen']) {
    const res = await get(path, { headers });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'unavailable' });
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { probeEngine } from './revenue-readiness-bridge.mjs';

const key = 'fixture-bridge-key';
const json = (body, status = 200) => Response.json(body, { status });

function fixture({ state = 'ready', readStatus = 200, scanStatus = 403 } = {}) {
  const calls = [];
  return {
    calls,
    fetch: async (url, options) => {
      calls.push({ path: url.pathname, redirect: options.redirect, method: options.method, headers: options.headers });
      if (url.pathname.endsWith('/healthz')) return json({ status: state });
      if (url.pathname.endsWith('/overview')) return json({}, readStatus);
      if (url.pathname.endsWith('/scan')) return json({}, scanStatus);
      throw new Error('unexpected path');
    },
  };
}

for (const [base, prefix] of [
  ['https://bridge.example.invalid/revenue-api', '/revenue-api'],
  ['https://bridge.example.invalid/revenue-api/', '/revenue-api'],
  ['http://127.0.0.1:18741', ''],
]) {
  test(`preserves the bridge prefix for all three checks: ${base}`, async () => {
    const f = fixture();
    assert.equal(await probeEngine(base, key, f.fetch), true);
    assert.deepEqual(f.calls, [
      { path: prefix + '/api/healthz', redirect: 'error', method: undefined, headers: { 'X-Revenue-Internal-Key': key } },
      { path: prefix + '/api/hara/overview', redirect: 'error', method: undefined, headers: { 'X-Revenue-Internal-Key': key } },
      { path: prefix + '/api/hara/scan', redirect: 'error', method: 'POST', headers: undefined },
    ]);
  });
}

test('rejects insecure or ambiguous base URLs before any request', async () => {
  const f = fixture();
  for (const raw of [
    'not a URL', 'http://bridge.example.invalid/revenue-api', 'http://127.0.0.1:8080',
    'https://someone:password@bridge.example.invalid', 'https://bridge.example.invalid/?debug=1',
    'https://bridge.example.invalid/#fragment',
  ]) {
    assert.equal(await probeEngine(raw, key, f.fetch), false);
  }
  assert.equal(await probeEngine('https://bridge.example.invalid', '', f.fetch), false);
  assert.deepEqual(f.calls, []);
});

test('does not weaken the gate for standby, rejected read, or unprotected scan', async () => {
  for (const config of [{ state: 'read_only' }, { readStatus: 403 }, { readStatus: 302 }, { scanStatus: 200 }, { scanStatus: 405 }]) {
    const f = fixture(config);
    assert.equal(await probeEngine('https://bridge.example.invalid/revenue-api', key, f.fetch), false);
  }
});

test('a network error or rejected redirect fails closed', async () => {
  assert.equal(await probeEngine('https://bridge.example.invalid/revenue-api', key, async () => {
    throw new Error('redirect rejected');
  }), false);
});

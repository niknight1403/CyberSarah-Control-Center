import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import pg from 'pg';
import { createReadinessServer, endpoint, inspectAsReader } from './bridge.mjs';
import { probeEngine } from '../../scripts/revenue-readiness-bridge.mjs';
import { requiredTables } from '../../scripts/revenue-readiness-schema.mjs';

const REVENUE_RO_PASSWORD = process.env.REVENUE_RO_PASSWORD;
const REVENUE_OS_API_KEY = process.env.REVENUE_OS_API_KEY;
const REVENUE_DB_CA_FILE = process.env.REVENUE_DB_CA_FILE;
assert.match(REVENUE_RO_PASSWORD ?? '', /^[0-9a-f]{64}$/);
assert.match(REVENUE_OS_API_KEY ?? '', /^[0-9a-f]{64}$/);
const baseDb = { host: '127.0.0.1', port: 15443, database: 'revenue_contract', user: 'revenue_os_ro', password: REVENUE_RO_PASSWORD, connectionTimeoutMillis: 2500 };
const plaintext = new pg.Client(baseDb);
await assert.rejects(plaintext.connect(), { code: '28000' });
await plaintext.end();
const pool = new pg.Pool({ ...baseDb, ssl: { rejectUnauthorized: true, ca: readFileSync(REVENUE_DB_CA_FILE), servername: 'localhost' }, max: 2 });
const bridge = createReadinessServer({ key: REVENUE_OS_API_KEY, pool });
try {
  if (process.env.REVENUE_EXPECT_UNAVAILABLE === '1') {
    bridge.listen(18741, '127.0.0.1');
    await once(bridge, 'listening');
    const response = await fetch(`http://127.0.0.1:${bridge.address().port}${endpoint}`, {
      headers: { 'X-Revenue-Internal-Key': REVENUE_OS_API_KEY },
    });
    assert.equal(response.status, 503);
    assert.equal(await probeEngine('http://127.0.0.1:18741', REVENUE_OS_API_KEY), false);
    assert.deepEqual(await response.json(), { status: 'unavailable' });
    console.log('PASS: revoking one of eight SELECT grants fails readiness');
  } else {
    assert.deepEqual(await inspectAsReader(pool), { status: 'ready', tables: 8 });
    assert.equal((await pool.query('SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid = pg_backend_pid()')).rows[0].ssl, true);
    assert.equal((await pool.query("SELECT has_table_privilege(current_user, 'public.cross_sell_campaigns', 'SELECT') AS permitted")).rows[0].permitted, false);
    const c = await pool.connect();
    try {
      await c.query('SET default_transaction_read_only = off');
      for (const table of requiredTables) {
        const priv = (await c.query("SELECT has_table_privilege(current_user, $1, 'SELECT') AS readable, has_table_privilege(current_user, $1, 'INSERT,UPDATE,DELETE,TRUNCATE') AS writable", ['public.'+table])).rows[0];
        assert.deepEqual(priv, { readable: true, writable: false });
        await assert.rejects(c.query(`DELETE FROM public.${table} WHERE false`), { code: '42501' });
      }
      await c.query('RESET default_transaction_read_only');
    } finally { c.release(); }
    bridge.listen(18741, '127.0.0.1');
    await once(bridge, 'listening');
    const url = `http://127.0.0.1:${bridge.address().port}${endpoint}`;
    assert.equal((await fetch(url)).status, 401);
    assert.equal((await fetch(url, {headers: {'X-Revenue-Internal-Key': '0'.repeat(64)}})).status, 401);
    const headers = { 'X-Revenue-Internal-Key': REVENUE_OS_API_KEY };
    assert.equal((await fetch(url, {method: 'POST', headers})).status, 405);
    const base = 'http://127.0.0.1:18741';
    assert.equal((await fetch(base + '/api/healthz')).status, 401);
    assert.equal((await fetch(base + '/api/hara/overview')).status, 401);
    assert.equal((await fetch(base + '/api/hara/scan', {method: 'POST'})).status, 403);
    assert.equal((await fetch(base + '/api/hara/scan', {method: 'POST', headers})).status, 405);
    assert.equal(await probeEngine(base, REVENUE_OS_API_KEY), true);
    const overview = await (await fetch(base + '/api/hara/overview', {headers})).json();
    assert.equal(overview.proposals.length, 1);
    assert.equal(overview.statistik.offen, 1);
    assert.equal(overview.proposals[0].titel, 'Isolierter Vertragstest');
    const ok = await fetch(url, {headers});
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { status: 'ready', mode: 'read_only', tables: 8 });
    console.log('PASS: PostgreSQL TLS, 8 real schema tables and ACLs, blocked writes, unauthorized 401, authorized 200. No production services contacted.');
  }
} finally {
  if (bridge.listening) await new Promise(resolve => bridge.close(resolve));
  await pool.end();
}

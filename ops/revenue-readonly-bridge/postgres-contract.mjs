import assert from 'node:assert/strict';
import pg from 'pg';
import { createRevenueReader } from './bridge.mjs';

const uri = process.env.BRIDGE_TEST_DB;
if (!/^postgresql:\/\/bridgefixture:bridgefixture@127\.0\.0\.1:[0-9]{4,5}\/bridge_contract_fixture$/.test(uri ?? '')) {
  throw new Error('Use an isolated loopback Postgres fixture only');
}
const owner = new pg.Pool({ connectionString: uri, max: 1 });
let standby;
try {
  const marker = await owner.query("SELECT current_database() AS database, current_user AS username, inet_server_addr()::text AS address");
  assert.equal(marker.rows[0]?.database, 'bridge_contract_fixture');
  assert.equal(marker.rows[0]?.username, 'bridgefixture');
  assert.ok(marker.rows[0]?.address);
  await owner.query(`
    CREATE ROLE standby_fixture LOGIN PASSWORD 'standbyfixture';
    CREATE TABLE public.hara_proposals(id int, titel text, status text, kanal text, geschaetzter_monatsumsatz int, created_at timestamptz);
    CREATE TABLE public.hara_performance(id int, resultat text, created_at timestamptz);
    CREATE TABLE public.subscription_plans(id int, name text, preis int, waehrung text, intervall text, trial_tage int, aktiv bool, reihenfolge int);
    CREATE TABLE public.customer_subscriptions(status text, trial_ende timestamptz, plan_id int, created_at timestamptz);
    CREATE TABLE public.subscription_invoices(betrag int, status text, bezahlt_am timestamptz, created_at timestamptz, waehrung text);
    CREATE TABLE public.cross_sell_rules(id int, quell_produkt text, ziel_produkt text, aktiv bool, anzahl_empfohlen int, anzahl_konvertiert int);
    CREATE TABLE public.cross_sell_recommendations(status text);
    CREATE TABLE public.expansion_chancen(id int, titel text, status text, kategorie text, geschaetzter_umsatz int, validiert bool, prioritaet int, created_at timestamptz);
    INSERT INTO public.hara_proposals VALUES (1, 'Isoliertes Angebot', 'vorgeschlagen', 'test', 12, now());
    INSERT INTO public.expansion_chancen VALUES (1, 'Isolierte Chance', 'offen', 'test', 5, true, 1, now());
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO standby_fixture;
  `);
  standby = new pg.Pool({ connectionString: uri.replace('bridgefixture:bridgefixture@', 'standby_fixture:standbyfixture@'), max: 1 });
  const reader = createRevenueReader(standby);
  assert.equal(await reader.check(), true);
  assert.equal((await reader.read('/api/hara/overview')).counts.open, 1);
  assert.deepEqual(await reader.read('/api/expansion/status'), { counts: [{ status: 'offen', count: 1 }] });
  await assert.rejects(standby.query("UPDATE public.hara_proposals SET titel = 'should not change'"), { code: '42501' });
  await owner.query('REVOKE SELECT ON public.subscription_invoices FROM standby_fixture');
  await assert.rejects(reader.check(), { code: '42501' });
  console.log('PASS: real isolated PostgreSQL, exact schema, authenticated reader role cannot write, missing grants invalidate readiness.');
} finally {
  await standby?.end();
  await owner.end();
}

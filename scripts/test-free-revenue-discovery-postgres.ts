import assert from "node:assert/strict";
import { Pool } from "pg";
import { runFreeRevenueDiscovery, getFreeRevenueStatus, listFreeRevenueDrafts } from "../server/free-revenue-discovery-service";

const config = process.env.DATABASE_URL || "";
const url = new URL(config);
if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.port !== "15479" || url.pathname !== "/cs_discovery_ci" || url.searchParams.get("sslmode") !== "disable") {
  throw new Error("Acceptance requires the disposable loopback PostgreSQL instance");
}
const pool = new Pool({ connectionString: config });

async function main() {
  const product = (slug: string, score: number, commission: number) => pool.query(
    'INSERT INTO affiliate_products (slug, title, url, score, "commissionPercent") VALUES ($1,$2,$3,$4,$5)',
    [slug, "Synthetic " + slug, "https://example.test/fixture", score, commission],
  );
  for (let i=1;i<=5;i++) await product("fixture-"+i, 95, 95);
  await product("no-commission", 100, 0);
  const counts = async () => {
    const {todayDedupeKey: _, ...status} = await getFreeRevenueStatus();
    return status;
  };
  const zero = { drafts: 0, offers: 0, jobs: 0, events: 0 };
  await pool.query("INSERT INTO agents (key, name, status) VALUES ('risk', 'Synthetic risk', 'blocked')");
  await assert.rejects(runFreeRevenueDiscovery({dryRun:true,force:true}), /kill-switch/);
  assert.deepEqual(await counts(), zero);
  await pool.query("UPDATE agents SET status='idle' WHERE key='risk'");
  const dry = await runFreeRevenueDiscovery({dryRun:true,force:true});
  assert.equal(dry.dryRun,true);
  assert.equal(dry.candidates.length,5);
  assert.deepEqual(await counts(), zero);
  // A database error inside the ledger write must roll back job, offer and draft.
  await pool.query("ALTER TABLE agent_events ADD CONSTRAINT fixture_rollback CHECK (event_type <> 'free_revenue_discovery')");
  await assert.rejects(runFreeRevenueDiscovery({}), (err: unknown) => ((err as {cause?: {code?: unknown}})?.cause?.code === "23514"));
  assert.deepEqual(await counts(), zero);
  await pool.query("ALTER TABLE agent_events DROP CONSTRAINT fixture_rollback");
  const pair = await Promise.allSettled([runFreeRevenueDiscovery({}),runFreeRevenueDiscovery({})]);
  assert.equal(pair.filter(x=>x.status==="fulfilled").length,1);
  const rejection = pair.find(x=>x.status==="rejected");
  assert.match(String(rejection?.reason),/already ran today/);
  assert.deepEqual(await counts(),{drafts:4,offers:4,jobs:1,events:4});
  const receipt = async () => (await pool.query(
    "SELECT result FROM revenue_jobs WHERE kind = 'free_revenue_discovery'"
  )).rows[0]?.result;
  const before = await receipt();
  assert.equal(before?.created?.drafts, 4);
  const forced = await runFreeRevenueDiscovery({force:true});
  assert.deepEqual(forced.created,{drafts:0,offers:0,events:0,job:0});
  assert.deepEqual(await counts(),{drafts:4,offers:4,jobs:1,events:4});
  const rows = await listFreeRevenueDrafts();
  assert.ok(rows.every(row=>row.status==="pending" && row.dedupeKey?.startsWith("discovery:free:")));
  console.log("PASS real isolated PostgreSQL: kill switch, zero dry-run writes, rollback, concurrent slot, four drafts, forced dedupe");
  assert.deepEqual(await receipt(), before, "REGRESSION: forced no-op replay must preserve the prior persisted receipt");
  console.log("PASS forced retry preserves persisted receipt totals");
}
main().then(()=>pool.end()).catch(async (err: unknown)=>{
  await pool.end();
  // Only test-local diagnostics; no connection URL or secret in evidence.
  console.error("Acceptance failure:", (err as {message?: string})?.message ?? "unknown");
  process.exitCode = 1;
});

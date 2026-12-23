import { pool, seed } from "../server/sprint-db";
async function run() {
  const db = await pool();
  try {
    await seed(db);
    console.log("Sprint cs_20261223_s14 bereit");
  } finally {
    await db.end();
  }
}
run().catch(() => {
  console.error("Sprint-Seed fehlgeschlagen");
  process.exitCode = 1;
});

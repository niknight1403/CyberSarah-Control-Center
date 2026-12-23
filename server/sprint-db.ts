import type { Pool } from "pg";
import { campaign, days, plans } from "./sprint-plan";
export async function pool() {
  const db = await (await import("./db")).getDb();
  if (!db) throw Error("Database unavailable");
  return db.$client as Pool;
}
export async function seed(db: Pool) {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [campaign]);
    await c.query(
      "INSERT INTO growth_sprints(name,start_date,end_date) VALUES($1,$2,$3) ON CONFLICT(name) DO NOTHING",
      [campaign, days[0].date, days[13].date],
    );
    const id = (
      await c.query("SELECT id FROM growth_sprints WHERE name=$1", [campaign])
    ).rows[0].id;
    for (const d of days)
      await c.query(
        "INSERT INTO sprint_days VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
        [id, d.day, d.date, JSON.stringify(d.tasks)],
      );
    for (const p of plans)
      await c.query(
        `INSERT INTO sprint_daily_items(sprint_id,day_number,scheduled_date,post_id,platform,persona,format,industry,variant,trigger_code,script_json,comment_reply_template,dm_funnel_template,tracking_url)
VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT(post_id) DO NOTHING`,
        [
          id,
          p.day,
          days[p.day - 1].date,
          p.post_id,
          p.platform,
          p.persona,
          p.format,
          p.industry,
          p.variant,
          p.code,
          p.script,
          p.reply,
          p.dm,
          p.url,
        ],
      );
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}

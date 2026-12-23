import type { PoolClient, Pool } from "pg";
import { randomBytes } from "node:crypto";
import { canDeliver, settlement, token, pseudonym, digest } from "./policy";
import { put, master, watermark, copy } from "./images";

export type DB = PoolClient;
export async function tx<T>(fn: (db: DB) => Promise<T>) {
  const { getDb } = await import("../db");
  const orm = await getDb();
  if (!orm) throw Error("Database");
  const db = await (orm.$client as Pool).connect();
  try {
    await db.query("BEGIN");
    await db.query("SET LOCAL search_path=pg_catalog,vc");
    const result = await fn(db);
    await db.query("COMMIT");
    return result;
  } catch {
    await db.query("ROLLBACK");
    throw Error("Creator operation blocked");
  } finally {
    db.release();
  }
}
export async function row(db: DB, q: string, args: unknown[] = []) {
  return (await db.query(q, args)).rows[0];
}
export async function audit(db: DB, actor: string, action: string, id: string) {
  await db.query(
    "INSERT INTO audit_logs(actor_type,action,entity_id) VALUES($1,$2,$3)",
    [actor, action, id],
  );
}
export async function limit(db: DB, key: string, n: number) {
  const r = await row(
    db,
    `INSERT INTO rate_limits VALUES($1,now(),1)
 ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN rate_limits.window_start<=now()-interval '1 minute' THEN 1 ELSE rate_limits.hits+1 END,
 window_start=CASE WHEN rate_limits.window_start<=now()-interval '1 minute' THEN now() ELSE rate_limits.window_start END RETURNING hits`,
    [key],
  );
  return r.hits <= n;
}
export async function revokeByOrder(db: DB, id: string, actor: string) {
  await db.query(
    "UPDATE fulfillment_orders SET delivery_status='refunded' WHERE id=$1",
    [id],
  );
  await db.query(
    "UPDATE asset_deliveries SET status='revoked' WHERE order_id=$1",
    [id],
  );
  await db.query(
    `WITH gone AS (UPDATE delivery_access_tokens SET revoked_at=now() WHERE revoked_at IS NULL AND delivery_id IN
 (SELECT id FROM asset_deliveries WHERE order_id=$1) RETURNING id)
 INSERT INTO asset_access_logs(token_id,event_type) SELECT id,'revoked' FROM gone`,
    [id],
  );
  await audit(db, actor, "refund", id);
}
export type Payment = {
  provider: "stripe" | "digistore24";
  event: string;
  reference: string;
  refund: boolean;
  amount?: number;
  currency?: string;
  product?: string;
};
export async function settle(db: DB, e: Payment) {
  const key = e.provider + ":" + e.event;
  const b = await row(
    db,
    `SELECT b.*,t.buyer_hash,f.offer_type,f.price_cents,f.currency FROM checkout_bindings b
 JOIN conversation_threads t ON t.id=b.thread_id JOIN digital_offers f ON f.id=b.offer_id AND f.persona_id=t.persona_id
 WHERE b.provider=$1 AND b.reference=$2 FOR UPDATE OF b,t,f`,
    [e.provider, e.reference],
  );
  if (!b) throw Error("Binding missing");
  if (
    !e.refund &&
    (b.price_cents !== e.amount ||
      b.currency !== e.currency ||
      (e.provider === "digistore24" && b.product_code !== e.product) ||
      b.offer_type === "subscription_tier")
  )
    throw Error("Mismatch");
  if (
    !(await row(
      db,
      "INSERT INTO payment_events(event_key) VALUES($1) ON CONFLICT DO NOTHING RETURNING event_key",
      [key],
    ))
  )
    return;
  const old = await row(
    db,
    "SELECT * FROM fulfillment_orders WHERE provider=$1 AND reference=$2 FOR UPDATE",
    [e.provider, e.reference],
  );
  const next = settlement(old?.delivery_status, e.refund);
  if (next === "ignore") return;
  const order =
    old ??
    (await row(
      db,
      `INSERT INTO fulfillment_orders(provider,reference,external_event_id,thread_id,buyer_hash,offer_id,order_type,delivery_status)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [
        e.provider,
        e.reference,
        key,
        b.thread_id,
        b.buyer_hash,
        b.offer_id,
        b.offer_type === "photo_pack" ? "digital_pack" : "custom_photo_request",
        next,
      ],
    ));
  if (e.refund) return revokeByOrder(db, order.id, e.provider);
  await audit(db, e.provider, "paid", order.id);
  if (b.offer_type === "photo_pack")
    await db.query(
      "UPDATE fulfillment_orders SET delivery_status='queued' WHERE id=$1",
      [order.id],
    );
}

const gateQuery = `SELECT o.*,f.title,p.display_name,p.is_active,p.digital_delivery_enabled,p.custom_requests_enabled,
 t.status,t.age_gate_status,t.risk_score,f.offer_type,f.is_active AS offer_active,f.compliance_approved
 FROM fulfillment_orders o JOIN cleared_threads t ON t.id=o.thread_id AND t.buyer_hash=o.buyer_hash
 JOIN digital_offers f ON f.id=o.offer_id AND f.persona_id=t.persona_id JOIN creator_personas p ON p.id=t.persona_id
 JOIN checkout_bindings cb ON cb.provider=o.provider AND cb.reference=o.reference AND cb.thread_id=t.id AND cb.offer_id=f.id
 JOIN provider_products m ON m.provider=o.provider AND m.product_code=cb.product_code AND m.offer_id=f.id
 AND m.valid_until>now() AND m.price_cents=f.price_cents AND m.currency=f.currency`;

/** Apply the same live policy as claim() before exposing any title. */
export async function availableCopies(db: DB, user: string) {
  const result = await db.query(
    `SELECT g.*,a.approval_status,a.age_rating,a.reviewed_at AS asset_reviewed_at
     FROM (${gateQuery} WHERE o.buyer_hash=$1 AND o.delivery_status='delivered') g
     JOIN asset_deliveries d ON d.order_id=g.id AND d.buyer_hash=g.buyer_hash
       AND d.status='ready' AND d.asset_id=g.asset_ref
     JOIN digital_assets a ON a.id=d.asset_id AND a.offer_id=g.offer_id
     WHERE NOT EXISTS (SELECT 1 FROM delivery_access_tokens WHERE delivery_id=d.id)
     ORDER BY d.created_at DESC`,
    [pseudonym("buyer", user)],
  );
  return result.rows
    .filter((g) => canDeliver(g, { ...g, reviewed_at: g.asset_reviewed_at }, !!g.reviewed_at))
    .map(({ id, title }) => ({ id: String(id), title: String(title) }));
}

export async function generateForOrder(
  db: DB,
  id: string,
  reviewer?: string,
  selected?: string,
) {
  const g = await row(db, gateQuery + " WHERE o.id=$1 FOR UPDATE", [id]);
  if (!g && !reviewer) {
    const held = await row(
      db,
      "UPDATE fulfillment_orders SET delivery_status='manual_review' WHERE id=$1 AND delivery_status='queued' RETURNING id",
      [id],
    );
    if (held) await audit(db, "worker", "clearance_hold", id);
    return false;
  }
  if (!g || g.delivery_status !== (reviewer ? "manual_review" : "queued"))
    return false;
  const a = await row(
    db,
    `SELECT * FROM digital_assets WHERE offer_id=$1 AND approval_status='approved'
 AND (($2='digital_pack' AND custom_order IS NULL) OR ($2='custom_photo_request' AND custom_order=$3))
 AND ($4::uuid IS NULL OR id=$4) ORDER BY version DESC LIMIT 1 FOR UPDATE`,
    [g.offer_id, g.order_type, id, selected ?? null],
  );
  if (!a || !canDeliver(g, a, !!reviewer)) {
    if (reviewer) throw Error("Gate");
    await db.query(
      "UPDATE fulfillment_orders SET delivery_status='manual_review' WHERE id=$1",
      [id],
    );
    await audit(db, "worker", "gate_hold", id);
    return false;
  }
  const fp = "CS-" + randomBytes(8).toString("hex").toUpperCase();
  const d = await row(
    db,
    `INSERT INTO asset_deliveries(order_id,asset_id,buyer_hash,watermark_fingerprint,status)
 VALUES($1,$2,$3,$4,'generating') RETURNING *`,
    [id, a.id, g.buyer_hash, fp],
  );
  await put(
    db,
    "copies",
    d.watermarked_storage_key,
    await watermark(
      await master(db, a.storage_key, a.sha256_hash),
      g.display_name,
      fp,
    ),
  );
  await db.query("UPDATE asset_deliveries SET status='ready' WHERE id=$1", [
    d.id,
  ]);
  await db.query(
    `UPDATE fulfillment_orders SET delivery_status='delivered',asset_ref=$2,reviewed_by=$3,
 reviewed_at=CASE WHEN $3::text IS NULL THEN NULL ELSE now() END WHERE id=$1`,
    [id, a.id, reviewer ?? null],
  );
  await audit(db, reviewer ?? "worker", "copy_ready", id);
  return true;
}
export async function worker() {
  await tx(async (db) => {
    const o = await row(
      db,
      "SELECT id FROM fulfillment_orders WHERE delivery_status='queued' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED",
    );
    if (!o) return;
    await db.query("SAVEPOINT generation");
    try {
      await generateForOrder(db, o.id);
    } catch {
      await db.query("ROLLBACK TO SAVEPOINT generation");
      await db.query(
        "UPDATE fulfillment_orders SET delivery_status='manual_review' WHERE id=$1",
        [o.id],
      );
      await audit(db, "worker", "generation_failed", o.id);
    }
  });
}
async function ready(db: DB, id: string) {
  const g = await row(db, gateQuery + " WHERE o.id=$1 FOR UPDATE", [id]);
  if (g?.delivery_status !== "delivered") return;
  const a = await row(
    db,
    `SELECT a.*,d.id AS delivery,d.watermarked_storage_key FROM asset_deliveries d JOIN digital_assets a ON a.id=d.asset_id
 WHERE d.order_id=$1 AND a.id=$2 AND d.status='ready' AND d.buyer_hash=$3 AND a.offer_id=$4 FOR UPDATE`,
    [id, g.asset_ref, g.buyer_hash, g.offer_id],
  );
  if (a && canDeliver(g, a, !!g.reviewed_at))
    return { ...a, buyer: g.buyer_hash };
}
export async function claim(db: DB, id: string, user: string) {
  const a = await ready(db, id);
  if (!a || a.buyer !== pseudonym("buyer", user)) throw Error("Blocked");
  const t = token();
  const r = await row(
    db,
    `INSERT INTO delivery_access_tokens(delivery_id,token_hash,expires_at)
 VALUES($1,$2,now()+interval '24 hours') ON CONFLICT(delivery_id) DO NOTHING RETURNING id`,
    [a.delivery, t.hash],
  );
  if (!r) throw Error("Already issued");
  await db.query(
    "INSERT INTO asset_access_logs(token_id,event_type) VALUES($1,'token_issued')",
    [r.id],
  );
  return "/api/delivery/" + t.raw;
}
export async function consume(
  db: DB,
  raw: string,
  ip: string,
): Promise<Buffer | null> {
  const t = await row(
    db,
    `SELECT t.id,d.order_id,d.id AS delivery FROM delivery_access_tokens t JOIN asset_deliveries d ON d.id=t.delivery_id WHERE token_hash=$1`,
    [digest(raw)],
  );
  const a = t && (await ready(db, t.order_id));
  const ok =
    a &&
    a.delivery === t.delivery &&
    (await row(
      db,
      `UPDATE delivery_access_tokens SET view_count=view_count+1,last_ip_hash=$2
 WHERE id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp() AND view_count<max_views RETURNING id`,
      [t.id, ip],
    ));
  await db.query(
    "INSERT INTO asset_access_logs(token_id,event_type,ip_hash) VALUES($1,$2,$3)",
    [t?.id ?? null, ok ? "view_granted" : "view_denied", ip],
  );
  return ok ? copy(db, a.watermarked_storage_key) : null;
}

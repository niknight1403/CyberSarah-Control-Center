import { z } from "zod";
import { createHmac, timingSafeEqual } from "node:crypto";
import { row, audit, type DB } from "./service";
const schema = z
  .object({
    provider: z.enum(["stripe", "digistore24"]),
    reference: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
    product: z.string().min(1).max(128),
    thread: z.string().uuid(),
    buyer: z.string().regex(/^[a-f0-9]{64}$/),
    amount: z.number().int().positive(),
    currency: z.literal("EUR"),
    timestamp: z.number().int(),
  })
  .strict();
export function verifyBinding(raw: Buffer, signature: string) {
  const key = z.string().min(32).parse(process.env.VC_CHECKOUT_KEY);
  if (
    !/^[a-f0-9]{64}$/.test(signature) ||
    !timingSafeEqual(
      Buffer.from(signature, "hex"),
      createHmac("sha256", key).update(raw).digest(),
    )
  )
    throw Error();
  const input = schema.parse(JSON.parse(raw.toString()));
  if (Math.abs(Date.now() / 1000 - input.timestamp) > 120) throw Error();
  return input;
}
export async function bind(db: DB, i: z.infer<typeof schema>) {
  const o = await row(
    db,
    `SELECT f.id FROM provider_products m JOIN digital_offers f ON m.offer_id=f.id
 JOIN cleared_threads t ON t.persona_id=f.persona_id JOIN creator_personas p ON p.id=t.persona_id
 WHERE t.id=$1 AND t.buyer_hash=$2 AND m.provider=$3 AND m.product_code=$4 AND m.valid_until>now()
 AND f.currency=m.currency AND m.currency=$5 AND m.price_cents=f.price_cents AND m.price_cents=$6
 AND t.status='open' AND t.risk_score<50 AND p.is_active AND p.digital_delivery_enabled
 AND f.is_active AND f.compliance_approved AND ((f.offer_type='custom_photo_request' AND p.custom_requests_enabled)
 OR (f.offer_type='photo_pack' AND EXISTS (SELECT 1 FROM digital_assets a WHERE a.offer_id=f.id AND a.custom_order IS NULL
 AND a.approval_status='approved' AND (a.age_rating='18_plus' OR t.age_gate_status='verified_21_plus')))) FOR UPDATE`,
    [i.thread, i.buyer, i.provider, i.product, i.currency, i.amount],
  );
  if (!o) throw Error();
  const b = await row(
    db,
    `INSERT INTO checkout_bindings VALUES ($1,$2,$3,$4,$5)
 ON CONFLICT(provider,reference) DO UPDATE SET reference=excluded.reference
 WHERE checkout_bindings.thread_id=excluded.thread_id AND checkout_bindings.offer_id=excluded.offer_id
 AND checkout_bindings.product_code=excluded.product_code RETURNING offer_id`,
    [i.provider, i.reference, i.thread, o.id, i.product],
  );
  if (!b) throw Error();
  await audit(db, "checkout", "bound", o.id);
}

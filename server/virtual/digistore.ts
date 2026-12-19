import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Payment } from "./service";

const fields = z.object({
  api_mode: z.literal("live"),
  order_id: z.string().regex(/^[A-Za-z0-9_-]{1,31}$/),
  transaction_id: z.string().regex(/^\d+$/),
  transaction_type: z.enum(["payment", "refund", "chargeback"]),
  event: z.enum(["on_payment", "on_refund", "on_chargeback"]),
});
export function verifyIpn(body: Buffer): Payment | null {
  const key = process.env.VC_D24_PASSPHRASE;
  if (!key || key.length < 16) throw Error();
  const input = new URLSearchParams(body.toString("utf8"));
  const keys = [...input.keys()];
  if (keys.length !== new Set(keys.map((k) => k.toLowerCase())).size)
    throw Error();
  const sig = input.get("sha_sign");
  if (!sig || !/^[a-f0-9]{128}$/i.test(sig)) throw Error();
  input.delete("sha_sign");
  const sum = createHash("sha512");
  for (const [k, v] of [...input.entries()].sort(([a], [b]) =>
    a.toLowerCase() < b.toLowerCase() ? -1 : 1,
  )) {
    if (!/^[a-zA-Z0-9_.\[\]-]+$/.test(k)) throw Error();
    sum.update(k + "=" + v + key);
  }
  if (!timingSafeEqual(sum.digest(), Buffer.from(sig, "hex"))) throw Error();
  if (input.get("event") === "connection_test") return null;
  const x = fields.parse(Object.fromEntries(input));
  if (x.event !== "on_" + x.transaction_type) throw Error();
  const payment: Payment = {
    provider: "digistore24",
    reference: x.order_id,
    event: x.transaction_id + ":" + x.transaction_type,
    refund: x.transaction_type !== "payment",
  };
  if (payment.refund) return payment;
  const amount = z
    .string()
    .regex(/^\d{1,8}(\.\d{1,2})?$/)
    .parse(input.get("transaction_amount"));
  return {
    ...payment,
    amount: Math.round(Number(amount) * 100),
    currency: z.literal("EUR").parse(input.get("transaction_currency")),
    product: z.string().regex(/^\d+$/).parse(input.get("product_id")),
  };
}

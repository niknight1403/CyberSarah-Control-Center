import { createHash, createHmac, randomBytes } from "node:crypto";

export const digest = (v: string | Buffer) =>
  createHash("sha256").update(v).digest("hex");
export function pseudonym(scope: string, id: string) {
  const key = process.env.VC_HMAC_KEY;
  if (!key || key.length < 32) throw Error("VC configuration");
  return createHmac("sha256", key)
    .update(scope + ":" + id)
    .digest("hex");
}
export function token() {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: digest(raw) };
}
export type Gate = {
  is_active: boolean;
  status: string;
  age_gate_status: string;
  risk_score: number;
  outbound_enabled: boolean;
  digital_delivery_enabled: boolean;
  custom_requests_enabled: boolean;
  offer_active: boolean;
  compliance_approved: boolean;
  offer_type: string;
};
export function eligible(g: Gate) {
  return (
    g.is_active &&
    g.status === "open" &&
    g.risk_score >= 0 &&
    g.risk_score < 50 &&
    ["verified_18_plus", "verified_21_plus"].includes(g.age_gate_status)
  );
}
export function sellable(g: Gate) {
  return (
    eligible(g) &&
    g.offer_active &&
    g.compliance_approved &&
    (g.offer_type === "photo_pack" ||
      (g.offer_type === "custom_photo_request" && g.custom_requests_enabled))
  );
}
export function canDeliver(
  g: Gate,
  asset: { approval_status: string; reviewed_at: unknown; age_rating: string },
  manual: boolean,
) {
  return (
    sellable(g) &&
    g.digital_delivery_enabled &&
    (g.offer_type === "photo_pack" || manual) &&
    asset.approval_status === "approved" &&
    !!asset.reviewed_at &&
    (asset.age_rating === "18_plus" ||
      (asset.age_rating === "21_plus" &&
        g.age_gate_status === "verified_21_plus"))
  );
}
export function transition(
  current: string,
  action: "reject" | "approve" | "sent",
  enabled: boolean,
) {
  if (current === "pending_review" && action === "reject") return "rejected";
  if (enabled && current === "pending_review" && action === "approve")
    return "approved";
  if (enabled && current === "approved" && action === "sent") return "sent";
  throw Error("Blocked");
}
export function settlement(previous: string | undefined, refund: boolean) {
  if (previous === "refunded" || (previous && !refund)) return "ignore";
  return refund ? "refunded" : "manual_review";
}

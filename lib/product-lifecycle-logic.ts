/**
 * Sprint 30 — Product Lifecycle (reine Funktionen, keine DB).
 * Live-Wechsel nur mit explicit approved=true. Kein Auto-Approve.
 * Kein externer Dispatch, keine Secrets.
 */
export type ProductStage = "draft" | "review" | "approved" | "live" | "paused" | "archived";
export const PRODUCT_STAGES: readonly ProductStage[] = ["draft", "review", "approved", "live", "paused", "archived"];
export interface ProductOffer { id: number; kind?: string | null; name?: string | null; status?: string | null; priceCents?: number | null; metadata?: Record<string, unknown> | null; }
const TRANSITIONS: Record<ProductStage, ProductStage[]> = {
  draft: ["review", "archived"], review: ["draft", "approved", "archived"],
  approved: ["live", "paused", "archived"], live: ["paused", "archived"],
  paused: ["live", "archived"], archived: [],
};
export function normalizeStage(s: string | null | undefined): ProductStage | null {
  const v = String(s ?? "").toLowerCase().trim(); return (PRODUCT_STAGES as readonly string[]).includes(v) ? v as ProductStage : null;
}
export function canTransitionProduct(from: string | null | undefined, to: string, approved = false): boolean {
  const f = normalizeStage(from); const t = normalizeStage(to); if (!f || !t || f === t) return false;
  if (t === "live" && !approved) return false; if (!TRANSITIONS[f].includes(t)) return false;
  if (f === "paused" && t === "live" && !approved) return false; return true;
}

export function productReadiness(o: ProductOffer): { ready: boolean; reasons: string[] } {
  const reasons: string[] = []; const stage = normalizeStage(o.status);
  if (!stage) reasons.push("unbekannter Status"); if (!String(o.name ?? "").trim()) reasons.push("Name fehlt");
  if (o.priceCents == null || o.priceCents < 0) reasons.push("Preis fehlt/ungueltig");
  if (stage !== "live" && stage !== "approved") reasons.push("nicht approved/live");
  return { ready: reasons.length === 0, reasons };
}
export function summarizeProducts(rows: ProductOffer[]) {
  const byStage: Record<string, number> = {}; let ready = 0;
  for (const r of rows) { const s = normalizeStage(r.status) ?? "unknown"; byStage[s] = (byStage[s] ?? 0) + 1; if (productReadiness(r).ready) ready++; }
  return { total: rows.length, ready, live: byStage.live ?? 0, byStage };
}

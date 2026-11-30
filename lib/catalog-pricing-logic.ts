/**
 * CyberSarah OS v5 — Catalog Pricing, reine Logik (keine DB, kein I/O).
 * proposePrice delegiert an evaluateCommercial (revenue-os-v2-logic).
 * Keine erfundenen Zahlen, kein Schreiben, kein Auto-Approve.
 */
import {
  evaluateCommercial,
  type CommercialInput,
  type CommercialScore,
} from "./revenue-os-v2-logic";

export type PricingInput = {
  currentCents: number;
  marginPct: number;
  conversionProbability: number;
  effortScore: number;
  riskScore: number;
  expectedReach: number;
};

export type PriceProposal = {
  currentCents: number;
  proposedCents: number;
  verdict: "attraktiv" | "pruefen" | "zurueckstellen";
  evaluation: CommercialScore;
};

export function validatePricingInput(
  input: PricingInput,
): { ok: true } | { ok: false; error: string } {
  if (!Number.isFinite(input.currentCents) || input.currentCents < 0) {
    return { ok: false, error: "currentCents muss >= 0 sein." };
  }
  if (!Number.isFinite(input.marginPct) || input.marginPct < 0 || input.marginPct > 100) {
    return { ok: false, error: "marginPct muss zwischen 0 und 100 liegen." };
  }
  if (
    !Number.isFinite(input.conversionProbability) ||
    input.conversionProbability < 0 ||
    input.conversionProbability > 1
  ) {
    return { ok: false, error: "conversionProbability muss zwischen 0 und 1 liegen." };
  }
  if (!Number.isFinite(input.effortScore) || input.effortScore < 0) {
    return { ok: false, error: "effortScore muss >= 0 sein." };
  }
  if (!Number.isFinite(input.riskScore) || input.riskScore < 0 || input.riskScore > 100) {
    return { ok: false, error: "riskScore muss zwischen 0 und 100 liegen." };
  }
  if (!Number.isFinite(input.expectedReach) || input.expectedReach < 0) {
    return { ok: false, error: "expectedReach muss >= 0 sein." };
  }
  return { ok: true };
}

/**
 * Schlaegt einen Preis vor: evaluateCommercial mit currentCents als
 * priceCents. Verdict aus Score: >=60 attraktiv, >=30 pruefen,
 * sonst zurueckstellen. proposedCents = currentCents (Vorschlag
 * veraendert den Preis nicht — nur Empfehlung, kein Schreiben).
 */
export function proposePrice(input: PricingInput): PriceProposal {
  const commercial: CommercialInput = {
    priceCents: input.currentCents,
    marginPct: input.marginPct,
    conversionProbability: input.conversionProbability,
    effortScore: input.effortScore,
    riskScore: input.riskScore,
    expectedReach: input.expectedReach,
  };
  const evaluation = evaluateCommercial(commercial);
  const verdict: PriceProposal["verdict"] =
    evaluation.score >= 60 ? "attraktiv" : evaluation.score >= 30 ? "pruefen" : "zurueckstellen";
  return { currentCents: input.currentCents, proposedCents: input.currentCents, verdict, evaluation };
}

export type AffiliateSyncProduct = { slug: string; title?: string; platform?: string | null };

export type AffiliateSyncPlan = {
  toSync: AffiliateSyncProduct[];
  skipped: AffiliateSyncProduct[];
};

/** Plant Affiliate-Sync: Produkte mit neuem Slug -> toSync, Rest skipped. */
export function buildAffiliateSyncPlan(input: {
  products: readonly AffiliateSyncProduct[];
  existingSlugs: readonly string[];
}): AffiliateSyncPlan {
  const existing = new Set(input.existingSlugs.map((s) => s.trim().toLowerCase()));
  const toSync: AffiliateSyncProduct[] = [];
  const skipped: AffiliateSyncProduct[] = [];
  for (const product of input.products) {
    if (existing.has(product.slug.trim().toLowerCase())) skipped.push(product);
    else toSync.push(product);
  }
  return { toSync, skipped };
}


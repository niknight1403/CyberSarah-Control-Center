export const RD_KINDS = ["catalog", "revenue_model", "niche", "tool", "feature", "plugin"] as const;
export type RdKind = typeof RD_KINDS[number];
export const RD_SUPPORTED_RESEARCH = ["catalog", "revenue_model"] as const;

export function catalogResearchCandidate(offer: {
  id: number; kind: string; priceCents: number | null; marginPct: number | null;
}) {
  if (!Number.isSafeInteger(offer.id) || offer.id <= 0 ||
      !["digital","subscription","b2b"].includes(offer.kind)) return null;
  const price = offer.priceCents;
  const margin = offer.marginPct;
  const budget =
    price !== null && Number.isSafeInteger(price) && price > 0 && price <= 2_147_483_647 &&
    margin !== null && Number.isInteger(margin) && margin >= 0 && margin <= 100
      ? Math.floor(price * (100 - margin) / 100) : null;
  return {
    slug: `offer-${offer.id}`, title: `Kalkulationsprüfung für Angebotsentwurf #${offer.id}`,
    summary: budget === null ? "Preis oder Zielmarge fehlt; keine Kalkulation." :
      "Kostenobergrenze aus hinterlegtem Preis und Zielmarge. Keine Nachfrage- oder Umsatzprognose.",
    billingModel: offer.kind === "subscription" ? "subscription" : "one_time",
    evidence: { source: "revenue_offers", offerId: offer.id, sourceKind: offer.kind, classifier: "catalog-v1",
      mode: "DRY_RUN", maxCostCents: budget },
    stage: budget === null ? "DISCOVERED" : "SANDBOXED",
    priceCents: price !== null && Number.isSafeInteger(price) && price >= 0 && price <= 2_147_483_647 ? price : null,
    targetMarginBps: margin !== null && Number.isInteger(margin) && margin >= 0 && margin <= 100 ? margin * 100 : null,
  } as const;
}

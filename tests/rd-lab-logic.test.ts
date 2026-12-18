import { describe, expect, it } from "vitest";
import { catalogResearchCandidate } from "../lib/rd-lab-logic";

describe("R&D catalog dry-run", () => {
  it("rounds the cost ceiling down and never supplies demand claims", () => {
    const row = catalogResearchCandidate({ id: 8, kind: "subscription", priceCents: 101, marginPct: 30 });
    expect(row).toMatchObject({ stage: "SANDBOXED", billingModel: "subscription",
      evidence: { offerId: 8, mode: "DRY_RUN", maxCostCents: 70 } });
    expect(row).not.toHaveProperty("scoreDemand");
  });
  it("keeps missing values unknown, recognizes a real zero cost ceiling and rejects out-of-scope offers", () => {
    expect(catalogResearchCandidate({ id: 2, kind: "digital", priceCents: null, marginPct: 30 }))
      .toMatchObject({ stage: "DISCOVERED", evidence: { maxCostCents: null } });
    expect(catalogResearchCandidate({ id: 2, kind: "digital", priceCents: 50, marginPct: 100 }))
      .toMatchObject({ stage: "SANDBOXED", evidence: { maxCostCents: 0 } });
    expect(catalogResearchCandidate({ id: 2, kind: "affiliate", priceCents: 50, marginPct: 20 })).toBeNull();
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { canTransitionProduct, normalizeStage, productReadiness, summarizeProducts } from "../lib/product-lifecycle-logic";
import { getProduct, listProducts, transitionProduct } from "../server/product-lifecycle-service";
describe("Product Lifecycle", () => {
  it("live nur approved, nie draft->live", () => {
    expect(canTransitionProduct("draft", "live", true)).toBe(false);
    expect(canTransitionProduct("approved", "live", false)).toBe(false);
    expect(canTransitionProduct("approved", "live", true)).toBe(true);
    expect(canTransitionProduct("paused", "live", true)).toBe(true);
    expect(canTransitionProduct("live", "draft", true)).toBe(false);
    expect(normalizeStage(" LIVE ")).toBe("live"); expect(normalizeStage("x")).toBeNull();
  });
  it("readiness + summary", () => {
    expect(productReadiness({ id: 1, name: "A", status: "approved", priceCents: 100 }).ready).toBe(true);
    expect(productReadiness({ id: 2, name: "", status: "draft", priceCents: null }).ready).toBe(false);
    const s = summarizeProducts([{ id: 3, status: "live" }, { id: 4, status: "draft" }, { id: 5, status: "live" }]);
    expect(s.total).toBe(3); expect(s.live).toBe(2); expect(s.byStage.live).toBe(2);
  });
});
describe("Product Lifecycle Service Fail-Closed", () => { afterEach(() => vi.unstubAllEnvs());
  it("ohne DB -> PRECONDITION_FAILED", async () => { vi.stubEnv("DATABASE_URL", "");
    await expect(listProducts()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(getProduct(1)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(transitionProduct(1, "live", true)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); }); });

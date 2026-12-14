import { afterEach, describe, expect, it, vi } from "vitest";
import { assessMarketplaceServer, canEnableServer, isMarketplaceReady, riskRank, summarizeMarketplace } from "../lib/mcp-marketplace-logic";
import { getMarketplaceServer, listMarketplace, setServerEnabled } from "../server/mcp-marketplace-service";
const ok = { id: 1, serverKey: "fs", enabled: true, healthStatus: "healthy", tools: [{ name: "read" }] };
describe("MCP Marketplace", () => {
  it("ready nur enabled+healthy+tools, Enable nur approved", () => {
    expect(isMarketplaceReady(ok)).toBe(true); expect(isMarketplaceReady({ ...ok, healthStatus: "unchecked" })).toBe(false);
    expect(canEnableServer(ok, false)).toBe(false); expect(canEnableServer(ok, true)).toBe(true);
    expect(canEnableServer({ ...ok, healthStatus: "unreachable" }, true)).toBe(false); expect(riskRank("critical")).toBe(3);
  });
  it("assessment blockiert ohne Governance / pending approval", () => {
    const a = assessMarketplaceServer(ok, [], []); expect(a.blocked).toBe(true); expect(a.reasons.join(" ")).toMatch(/governance/i);
    const b = assessMarketplaceServer(ok, [{ toolName: "read", riskLevel: "low", decision: "allowed" }], [{ status: "pending" }]); expect(b.blocked).toBe(true); expect(b.pendingApprovals).toBe(1);
    expect(summarizeMarketplace([a, b]).blocked).toBe(2);
  });
});
describe("MCP Marketplace Service Fail-Closed", () => { afterEach(() => vi.unstubAllEnvs());
  it("ohne DB -> PRECONDITION_FAILED, keine Ausfuehrung", async () => { vi.stubEnv("DATABASE_URL", "");
    await expect(listMarketplace()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(getMarketplaceServer("fs")).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(setServerEnabled("fs", true, true)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" }); }); });

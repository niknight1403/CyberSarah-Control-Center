import { afterEach, describe, expect, it, vi } from "vitest";

import { getCapabilityCatalog } from "../lib/capability-catalog";
import {
  buildHubOverview,
  buildIntegrationPlan,
  INTEGRATION_HUB_CATEGORIES,
  isIntegrationReady,
  summarizeMcpFleet,
} from "../lib/integration-hub-logic";
import {
  getHubOverview,
  listMcpFleet,
} from "../server/integration-hub-service";

const EMPTY_FLEET = {
  serversTotal: 0,
  serversEnabled: 0,
  circuitsOpen: 0,
  pendingApprovals: 0,
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("integration hub categories", () => {
  it("contains all hub categories in priority order", () => {
    expect(INTEGRATION_HUB_CATEGORIES).toEqual([
      "llm", "mcp", "api", "tools", "features", "plugins",
      "payments", "commerce", "crm", "analytics", "social",
      "publishing", "email", "media", "developer",
      "observability", "search",
    ]);
  });
});

describe("buildHubOverview", () => {
  it("counts configuration states and per-category totals", () => {
    const statuses = getCapabilityCatalog({ GROQ_API_KEY: "x" });
    const overview = buildHubOverview(statuses, EMPTY_FLEET);
    expect(overview.total).toBe(statuses.length);
    expect(overview.configured + overview.partial + overview.notConfigured)
      .toBe(overview.total);
    expect(overview.configured).toBeGreaterThanOrEqual(1);
    expect(overview.byCategory).toHaveLength(17);
    const llm = overview.byCategory.find((c) => c.category === "llm");
    expect(llm?.total).toBeGreaterThanOrEqual(8);
    expect(llm?.configured).toBeGreaterThanOrEqual(1);
    expect(overview.mcp).toEqual(EMPTY_FLEET);
  });

  it("is not ready while anything is missing (fail-closed)", () => {
    const overview = buildHubOverview(getCapabilityCatalog({}), EMPTY_FLEET);
    expect(overview.ready).toBe(false);
    expect(overview.notConfigured).toBeGreaterThan(0);
  });

  it("is ready only when everything is configured", () => {
    const all = getCapabilityCatalog({}).map((s) => ({
      ...s,
      configuration: "configured" as const,
      missingEnv: [],
    }));
    expect(buildHubOverview(all, EMPTY_FLEET).ready).toBe(true);
  });
});


describe("buildIntegrationPlan", () => {
  it("prioritizes llm before mcp before payments and lists missing env", () => {
    const plan = buildIntegrationPlan(getCapabilityCatalog({}));
    expect(plan.length).toBeGreaterThan(0);
    const priorities = plan.map((p) => p.priority);
    expect(priorities).toEqual([...priorities].sort((a, b) => a - b));
    const first = plan.find((p) => p.capabilityCategory === "llm");
    const payments = plan.find((p) => p.capabilityCategory === "payments");
    expect(first).toBeDefined();
    expect(payments).toBeDefined();
    expect(first!.priority).toBeLessThan(payments!.priority);
    expect(first!.missingEnv.length).toBeGreaterThan(0);
    // Nur Env-Namen, niemals Werte.
    expect(JSON.stringify(plan)).not.toContain("secret");
  });

  it("excludes fully configured capabilities", () => {
    const plan = buildIntegrationPlan(
      getCapabilityCatalog({ GROQ_API_KEY: "x" }),
    );
    expect(plan.some((p) => p.id === "llm-groq")).toBe(false);
  });
});

describe("summarizeMcpFleet", () => {
  it("counts enabled servers, open circuits and pending approvals", () => {
    const summary = summarizeMcpFleet({
      servers: [{ enabled: true }, { enabled: false }],
      circuits: [{ state: "open" }, { state: "closed" }],
      approvals: [{ status: "pending" }, { status: "approved" }],
    });
    expect(summary).toEqual({
      serversTotal: 2,
      serversEnabled: 1,
      circuitsOpen: 1,
      pendingApprovals: 1,
    });
  });
});


describe("isIntegrationReady", () => {
  it("requires zero partial and zero not-configured", () => {
    expect(isIntegrationReady({ total: 5, partial: 0, notConfigured: 0 }))
      .toBe(true);
    expect(isIntegrationReady({ total: 5, partial: 1, notConfigured: 0 }))
      .toBe(false);
    expect(isIntegrationReady({ total: 0, partial: 0, notConfigured: 0 }))
      .toBe(false);
  });
});

describe("hub service without database (fail-closed)", () => {
  it("getHubOverview does not throw; MCP is not-configured", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const overview = await getHubOverview();
    expect(overview.mcpStatus).toBe("not-configured");
    expect(overview.total).toBeGreaterThan(0);
    expect(overview.generatedAt).toBeTruthy();
  });

  it("listMcpFleet throws PRECONDITION_FAILED without DB", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(listMcpFleet()).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });
});


import { afterEach, describe, expect, it, vi } from "vitest";
import { buildGraphAnalytics, flagConversationMessage, summarizeModeration } from "../lib/conversation-moderation-logic";
import { getGraphAnalytics, listFlaggedMessages } from "../server/conversation-moderation-service";

describe("Moderation Logik", () => {
  it("flaggt nur interne Marker im Payload", () => {
    expect(flagConversationMessage({ eventType: "ok", payload: { note: "Error occurred" } })).toEqual({ flagged: true, reason: "error" });
    expect(flagConversationMessage({ eventType: "x", payload: { state: "BLOCKED" } }).flagged).toBe(true);
    expect(flagConversationMessage({ eventType: "x", payload: { status: "failed" } }).reason).toBe("failed");
    expect(flagConversationMessage({ eventType: "error", payload: { ok: true } })).toEqual({ flagged: false, reason: null });
    expect(flagConversationMessage({ eventType: "ok", payload: null }).flagged).toBe(false);
  });
  it("summarizeModeration zaehlt gesamt/geflaggt je Agent", () => {
    const s = summarizeModeration([
      { agentKey: "a", eventType: "e", payload: { error: "x" } },
      { agentKey: "a", eventType: "e", payload: {} },
      { agentKey: "b", eventType: "e", payload: { blocked: true } },
    ] as never);
    expect(s.total).toBe(3); expect(s.flagged).toBe(2);
    expect(s.byAgent.a).toEqual({ total: 2, flagged: 1 }); expect(s.byAgent.b.flagged).toBe(1);
  });
  it("buildGraphAnalytics: avgConfidence + blocked/active", () => {
    const a = buildGraphAnalytics(
      [{ status: "active" }, { status: "blocked" }, { status: "idle" }] as never,
      { nodes: [{ key: "a", label: "A", status: "active", confidence: 0.5 }, { key: "b", label: "B", status: "blocked", confidence: 1 }], edges: [{ from: "a", to: "b" }] } as never,
    );
    expect(a.avgConfidence).toBeCloseTo(0.75); expect(a.blockedCount).toBe(1); expect(a.activeCount).toBe(1);
    expect(a.nodes).toHaveLength(2); expect(a.edges).toHaveLength(1);
    expect(buildGraphAnalytics([], { nodes: [], edges: [] } as never).avgConfidence).toBe(0);
  });
});

describe("Moderation Service Fail-Closed", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  it("ohne DB -> PRECONDITION_FAILED", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(getGraphAnalytics()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(listFlaggedMessages(10)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});

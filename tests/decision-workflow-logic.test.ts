import { afterEach, describe, expect, it, vi } from "vitest";
import { DECISION_WORKFLOW, buildDecisionWorkflow, buildKnowledgeImport, canTransitionDecision } from "../lib/decision-workflow-logic";
import { getDecisionWorkflow, importKnowledge, updateDecisionWorkflow } from "../server/decision-workflow-service";

describe("Decision Workflow Logik", () => {
  it("Status + erlaubte Uebergaenge, kein Auto-Approve", () => {
    expect(DECISION_WORKFLOW).toEqual(["proposed", "approved", "rejected", "implemented", "superseded"]);
    expect(canTransitionDecision("proposed", "approved")).toBe(true);
    expect(canTransitionDecision("approved", "implemented")).toBe(true);
    expect(canTransitionDecision("proposed", "implemented")).toBe(false);
    expect(canTransitionDecision("rejected", "approved")).toBe(false);
    expect(canTransitionDecision("approved", "approved")).toBe(false);
    expect(canTransitionDecision("x", "approved")).toBe(false);
  });
  it("buildDecisionWorkflow: byStatus, pendingReview, ROI nur erfasst", () => {
    const w = buildDecisionWorkflow([
      { status: "proposed", roiCents: null }, { status: "approved", roiCents: 500 },
      { status: "implemented", roiCents: "700" }, { status: "rejected", roiCents: null },
    ]);
    expect(w.byStatus).toMatchObject({ proposed: 1, approved: 1, implemented: 1, rejected: 1, superseded: 0 });
    expect(w.pendingReview).toBe(1); expect(w.roiTotalCents).toBe(1200); expect(w.withRoi).toBe(2); expect(w.withoutRoi).toBe(2);
  });
  it("buildKnowledgeImport validiert Titel/Content/Kind", () => {
    expect(buildKnowledgeImport({ kind: "prompt", title: "abc", content: "x" }).ok).toBe(true);
    expect(buildKnowledgeImport({ kind: "prompt", title: "ab", content: "x" }).ok).toBe(false);
    expect(buildKnowledgeImport({ kind: "prompt", title: "abc", content: "" }).ok).toBe(false);
    expect(buildKnowledgeImport({ kind: "nope", title: "abc", content: "x" }).ok).toBe(false);
  });
});

describe("Decision Workflow Service Fail-Closed", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  it("ohne DB -> PRECONDITION_FAILED; ungueltiger Import -> BAD_REQUEST", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(getDecisionWorkflow()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(importKnowledge({ kind: "prompt", title: "ab", content: "x" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(updateDecisionWorkflow({ id: 0, to: "approved" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(updateDecisionWorkflow({ id: 1, to: "approved" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});


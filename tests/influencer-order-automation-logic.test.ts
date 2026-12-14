// tests/influencer-order-automation-logic.test.ts
import { describe, expect, it } from "vitest";
import { INFLUENCER_ORDER_STEPS, buildDedupeKey, buildOrderPlan, getInfluencerPackageIds, isDbAvailable, isEligibleB2BNode, planInfluencerOrders, summarizeOrders, validateOrderInput } from "../lib/influencer-order-automation-logic";

const eligible = { nodeKey: "node-a", kind: "b2b", name: "A", fit: 90, intent: 80, trust: 70, optedOut: false };
const optedOut = { ...eligible, nodeKey: "node-b", optedOut: true };
const weak = { ...eligible, nodeKey: "node-c", fit: 10, intent: 90 };
const lowIntent = { ...eligible, nodeKey: "node-d", intent: 10 };
const nonB2B = { ...eligible, nodeKey: "node-e", kind: "influencer" };

describe("INFLUENCER_ORDER_STEPS", () => {
  it("enthaelt gueltige Schritte", () => {
    expect(INFLUENCER_ORDER_STEPS).toEqual(["lead_score", "order_create", "delivery_enqueue", "approval_gate", "learn"]);
  });
});

describe("buildOrderPlan", () => {
  it("aktiv: Schritte + Approval, kein externer Send", () => {
    const plan = buildOrderPlan({ killSwitchActive: false });
    expect(plan.steps).toEqual([...INFLUENCER_ORDER_STEPS]);
    expect(plan.requiresHumanApproval).toBe(true);
    expect(plan.externalSendEnabled).toBe(false);
  });
  it("Kill-Switch: keine Schritte", () => {
    expect(buildOrderPlan({ killSwitchActive: true }).steps).toEqual([]);
  });
});

describe("isEligibleB2BNode / buildDedupeKey", () => {
  it("nur echte B2B-Nodes, Opt-out nie", () => {
    expect(isEligibleB2BNode(eligible)).toBe(true);
    expect(isEligibleB2BNode(optedOut)).toBe(false);
    expect(isEligibleB2BNode(weak)).toBe(false);
    expect(isEligibleB2BNode(lowIntent)).toBe(false);
    expect(isEligibleB2BNode(nonB2B)).toBe(false);
  });
  it("dedupeKey Format", () => {
    expect(buildDedupeKey("node-a", "pkg-1")).toBe("influencer-order:node-a:pkg-1");
  });
});

describe("planInfluencerOrders", () => {
  it("plant nur geeignete Nodes, Dedupe + Limit, kein externer Send", () => {
    const items = planInfluencerOrders({ nodes: [eligible, optedOut, weak, lowIntent, nonB2B], maxPerRun: 5, existingOrderKeys: new Set() });
    expect(items).toHaveLength(1);
    expect(items[0].nodeKey).toBe("node-a");
    expect(items[0].dedupeKey).toBe(`influencer-order:node-a:${items[0].packageId}`);
    expect(items[0].requiresApproval).toBe(true);
    expect(items[0].externalSend).toBe(false);
  });
  it("respektiert existingOrderKeys und maxPerRun", () => {
    const first = planInfluencerOrders({ nodes: [eligible], maxPerRun: 5, existingOrderKeys: new Set() })[0];
    expect(planInfluencerOrders({ nodes: [eligible], maxPerRun: 5, existingOrderKeys: new Set([first.dedupeKey]) })).toHaveLength(0);
    expect(planInfluencerOrders({ nodes: [eligible], maxPerRun: 0, existingOrderKeys: new Set() })).toHaveLength(0);
  });
  it("leeres/fehlendes Input -> leere Liste", () => {
    expect(planInfluencerOrders({} as any)).toEqual([]);
    expect(planInfluencerOrders({ nodes: [] })).toEqual([]);
  });
});

describe("validateOrderInput", () => {
  it("gueltig bei vorhandener NodeKey + Paket", () => {
    const pkgs = getInfluencerPackageIds();
    const r = validateOrderInput({ customerNodeKey: "node-a", packageId: pkgs[0] ?? "pkg" });
    expect(r.ok).toBe(true);
    expect(r.error).toBeNull();
  });
  it("ungueltig ohne NodeKey / Paket", () => {
    expect(validateOrderInput({ customerNodeKey: "", packageId: "x" }).ok).toBe(false);
    expect(validateOrderInput({ customerNodeKey: "node-a", packageId: "" }).ok).toBe(false);
    expect(validateOrderInput({} as any).ok).toBe(false);
  });
});

describe("summarizeOrders", () => {
  it("zaehlt created/queued/pending/blocked", () => {
    const s = summarizeOrders({ orders: [{}, {}], jobs: [{ status: "queued" }, { status: "done" }], approvals: [{ status: "pending" }], blockedOptOut: 2 });
    expect(s.created).toBe(2);
    expect(s.queued).toBe(1);
    expect(s.pendingApprovals).toBe(1);
    expect(s.blockedOptOut).toBe(2);
  });
  it("leeres Input -> Nullen", () => {
    expect(summarizeOrders({} as any)).toEqual({ created: 0, queued: 0, pendingApprovals: 0, blockedOptOut: 0 });
  });
});

describe("isDbAvailable / Fail-Closed", () => {
  it("ohne DB false (fail-closed)", () => {
    expect(isDbAvailable(null)).toBe(false);
    expect(isDbAvailable(undefined)).toBe(false);
    expect(isDbAvailable({})).toBe(false);
    expect(isDbAvailable({ select() {}, insert() {} })).toBe(true);
  });
});
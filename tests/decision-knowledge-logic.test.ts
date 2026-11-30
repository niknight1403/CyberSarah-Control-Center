import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DECISION_STATUSES, KNOWLEDGE_KINDS, buildKnowledgeSummary, decisionTimeline,
  isKnowledgeKind, roiLabelFor, searchKnowledge, summarizeDecisions,
  type DecisionLike, type KnowledgeLike,
} from "../lib/decision-knowledge-logic";
import { getDecisionTimeline, listDecisions, listKnowledge } from "../server/decision-knowledge-service";

const NOW = new Date("2026-06-15T12:00:00.000Z");
const MS_PRO_TAG = 24 * 60 * 60 * 1000;
function decision(partial: Partial<DecisionLike> & { id: number }): DecisionLike {
  return { title: `Entscheidung ${partial.id}`, status: "proposed", confidence: "0", roiCents: null, createdAt: NOW, ...partial };
}
function knowledge(partial: Partial<KnowledgeLike> & { id: number }): KnowledgeLike {
  return { kind: "other", title: `Wissen ${partial.id}`, content: "", tags: [], confidence: "0", ...partial };
}

describe("Decision Center + Knowledge Explorer (Logik)", () => {
  describe("decisionTimeline", () => {
    it("sortiert chronologisch und berechnet ageDays", () => {
      const entries = decisionTimeline([
        decision({ id: 1, createdAt: new Date(NOW.getTime() - 2 * MS_PRO_TAG) }),
        decision({ id: 2, createdAt: new Date(NOW.getTime() - 10 * MS_PRO_TAG) }),
        decision({ id: 3, createdAt: NOW }),
      ], NOW);
      expect(entries.map((e) => e.id)).toEqual([2, 1, 3]);
      expect(entries.map((e) => e.ageDays)).toEqual([10, 2, 0]);
    });
    it("zeigt bei null-ROI ehrlich 'kein ROI erfasst' statt einer Zahl", () => {
      const entries = decisionTimeline([
        decision({ id: 1, roiCents: null, createdAt: NOW }),
        decision({ id: 2, roiCents: 25000, createdAt: NOW }),
        decision({ id: 3, roiCents: -5000, createdAt: NOW }),
        decision({ id: 4, roiCents: 0, createdAt: NOW }),
      ], NOW);
      expect(entries[0]?.roiLabel).toBe("kein ROI erfasst");
      expect(entries[1]?.roiLabel).toBe("250,00 €");
      expect(entries[2]?.roiLabel).toBe("-50,00 €");
      expect(entries[3]?.roiLabel).toBe("0,00 €");
      expect(roiLabelFor(null)).toBe("kein ROI erfasst");
      expect(roiLabelFor(undefined)).toBe("kein ROI erfasst");
    });
  });
  describe("summarizeDecisions", () => {
    it("summiert ROI nur aus erfassten Werten (null bleibt aussen vor)", () => {
      const summary = summarizeDecisions([
        decision({ id: 1, status: "proposed", confidence: "0.5", roiCents: 10000 }),
        decision({ id: 2, status: "approved", confidence: "0.9", roiCents: null }),
        decision({ id: 3, status: "approved", confidence: "0.8", roiCents: 2500 }),
        decision({ id: 4, status: "rejected", confidence: "0.2", roiCents: null }),
      ]);
      expect(summary.total).toBe(4);
      expect(summary.byStatus).toEqual({ proposed: 1, approved: 2, rejected: 1 });
      expect(summary.avgConfidence).toBe(0.6);
      expect(summary.totalRoiCents).toBe(12500);
      expect(summary.withRoi).toBe(2);
      expect(summary.withoutRoi).toBe(2);
    });
    it("liefert bei leerer Liste Nullwerte statt NaN", () => {
      expect(summarizeDecisions([])).toEqual({ total: 0, byStatus: {}, avgConfidence: 0, totalRoiCents: 0, withRoi: 0, withoutRoi: 0 });
    });
    it("definiert exakt die erlaubten Entscheidungs-Status", () => {
      expect(DECISION_STATUSES).toEqual(["proposed", "approved", "rejected", "implemented", "superseded"]);
    });
  });
  describe("KNOWLEDGE_KINDS + searchKnowledge", () => {
    it("definiert die Wissenstypen und prueft sie", () => {
      expect(KNOWLEDGE_KINDS).toEqual(["bestHook", "funnel", "prompt", "learning", "other"]);
      expect(isKnowledgeKind("bestHook")).toBe(true);
      expect(isKnowledgeKind("funnel")).toBe(true);
      expect(isKnowledgeKind("unbekannt")).toBe(false);
      expect(isKnowledgeKind("")).toBe(false);
      expect(isKnowledgeKind(null)).toBe(false);
    });
    it("findet Treffer in Titel, Content und Tags (case-insensitive)", () => {
      const items = [
        knowledge({ id: 1, kind: "bestHook", title: "Hook für Kurzvideo", confidence: "0.4" }),
        knowledge({ id: 2, kind: "funnel", title: "Funnel", content: "Ein starker HOOK am Start", confidence: "0.9" }),
        knowledge({ id: 3, kind: "prompt", title: "Prompt", tags: ["Hook", "Video"], confidence: "0.7" }),
        knowledge({ id: 4, kind: "learning", title: "Sonstiges", content: "Nichts Passendes", confidence: "1" }),
      ];
      expect(searchKnowledge(items, "hook").map((i) => i.id)).toEqual([2, 3, 1]);
    });
    it("filtert nach Art und sortiert nach Confidence absteigend", () => {
      const items = [
        knowledge({ id: 1, kind: "prompt", title: "Prompt A", confidence: "0.2" }),
        knowledge({ id: 2, kind: "prompt", title: "Prompt B", confidence: "0.95" }),
        knowledge({ id: 3, kind: "funnel", title: "Prompt C", confidence: "0.99" }),
      ];
      expect(searchKnowledge(items, "", "prompt").map((i) => i.id)).toEqual([2, 1]);
      expect(searchKnowledge(items, "prompt", "prompt").map((i) => i.id)).toEqual([2, 1]);
      expect(searchKnowledge(items, "prompt").map((i) => i.id)).toEqual([3, 2, 1]);
      expect(searchKnowledge(items, "gibts-nicht")).toEqual([]);
    });
  });
  describe("buildKnowledgeSummary", () => {
    it("zaehlt je Art und mittelt die Confidence", () => {
      const summary = buildKnowledgeSummary([
        knowledge({ id: 1, kind: "bestHook", confidence: "0.5" }),
        knowledge({ id: 2, kind: "bestHook", confidence: "0.9" }),
        knowledge({ id: 3, kind: "prompt", confidence: "0.7" }),
      ]);
      expect(summary.total).toBe(3);
      expect(summary.byKind).toMatchObject({ bestHook: 2, prompt: 1, funnel: 0, learning: 0, other: 0 });
      expect(summary.avgConfidence).toBe(0.7);
    });
    it("liefert bei leerer Liste Nullwerte mit allen Arten auf 0", () => {
      const summary = buildKnowledgeSummary([]);
      expect(summary.total).toBe(0);
      expect(summary.avgConfidence).toBe(0);
      expect(summary.byKind).toEqual({ bestHook: 0, funnel: 0, prompt: 0, learning: 0, other: 0 });
    });
  });
  describe("Service Fail-Closed ohne Datenbank", () => {
    afterEach(() => { vi.unstubAllEnvs(); });
    it("meldet listDecisions/getDecisionTimeline/listKnowledge als PRECONDITION_FAILED", async () => {
      vi.stubEnv("DATABASE_URL", "");
      await expect(listDecisions()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(listDecisions(10, "approved")).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(getDecisionTimeline()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(listKnowledge()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await expect(listKnowledge(10, "bestHook", "hook")).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    });
  });
});

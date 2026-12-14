import { describe, expect, it } from "vitest";
import {
  buildMissionAnalytics, isStalledMission, predictMissionCompletion, validateMissionAnalyticsInput,
} from "../lib/mission-analytics-logic";

const NOW = Date.UTC(2026, 0, 15);
const isoDaysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

describe("mission analytics (Sprint 26)", () => {
  it("aggregiert Phase/Status/Fortschritt ehrlich", () => {
    const a = buildMissionAnalytics({
      now: NOW,
      missions: [
        { id: 1, status: "completed", phase: "plan", progressPct: 100, updatedAt: isoDaysAgo(1) },
        { id: 2, status: "active", phase: "plan", progressPct: 50, updatedAt: isoDaysAgo(1) },
        { id: 3, status: "blocked", phase: "build", progressPct: 10, blocked: true, updatedAt: isoDaysAgo(1) },
      ],
    });
    expect(a.total).toBe(3);
    expect(a.byPhase).toEqual({ plan: 2, build: 1 });
    expect(a.avgProgressPct).toBe(53.33);
    expect(a.completionRate).toBe(33.33);
    expect(a.blockedCount).toBe(1);
    expect(a.stalledCount).toBe(0);
  });
  it("markiert stalled nur ohne jüngste Aktivität", () => {
    const stale = { id: 1, status: "active", phase: "plan", progressPct: 20, updatedAt: isoDaysAgo(10) };
    expect(isStalledMission(stale, [], NOW)).toBe(true);
    expect(isStalledMission({ ...stale, updatedAt: isoDaysAgo(1) }, [], NOW)).toBe(false);
    expect(isStalledMission({ ...stale, status: "completed", progressPct: 100 }, [], NOW)).toBe(false);
  });
  it("Prognose ohne Geschwindigkeit ist null, nicht erfunden", () => {
    const p = predictMissionCompletion({ phase: "plan", progressPct: 10, ageDays: 0, eventsPerDay: 0 });
    expect(p.etaDays).toBeNull();
    expect(p.risk).toBe("high");
    const done = predictMissionCompletion({ phase: "plan", progressPct: 100, ageDays: 5, eventsPerDay: 1 });
    expect(done).toEqual({ etaDays: 0, confidence: 1, risk: "low" });
  });
  it("validiert Eingaben fail-closed", () => {
    expect(validateMissionAnalyticsInput({ missions: [{ status: "a" }] }).valid).toBe(false);
    expect(validateMissionAnalyticsInput({ missions: "x" }).valid).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { PUSH_ALERT_KINDS, buildAlert, isAlertDue, summarizeAlerts } from "../lib/push-alerts-logic";
describe("PUSH_ALERT_KINDS", () => {
  it("enthaelt genau die 5 Kategorien", () => {
    expect([...PUSH_ALERT_KINDS]).toEqual(["approval_pending", "mission_blocked", "kill_switch", "drill_due", "ops_failed"]);
  });
});
describe("buildAlert", () => {
  it("baut gueltige Alerts", () => {
    const a = buildAlert({ kind: "kill_switch", title: "Kill-Switch aktiv", body: "Operator hat gestoppt.", severity: "critical" });
    expect(a).toMatchObject({ kind: "kill_switch", severity: "critical", unread: true });
  });
  it("validiert Titel/Body/Kind/Severity hart", () => {
    expect(buildAlert({ kind: "spam", title: "Titel", body: "B" })).toBeNull();
    expect(buildAlert({ kind: "drill_due", title: "ab", body: "B" })).toBeNull();
    expect(buildAlert({ kind: "drill_due", title: "x".repeat(121), body: "B" })).toBeNull();
    expect(buildAlert({ kind: "drill_due", title: "Titel", body: "" })).toBeNull();
    expect(buildAlert({ kind: "drill_due", title: "Titel", body: "x".repeat(501) })).toBeNull();
    expect(buildAlert({ kind: "drill_due", title: "Titel", body: "B", severity: "urgent" })).toBeNull();
  });
});
describe("summarizeAlerts / isAlertDue", () => {
  it("zaehlt total/bySeverity/unread", () => {
    const alerts = [buildAlert({ kind: "approval_pending", title: "Genehmigung offen", body: "B", severity: "warning" })!, buildAlert({ kind: "ops_failed", title: "Ops fehlgeschlagen", body: "B", severity: "critical", unread: false })!];
    expect(summarizeAlerts(alerts)).toEqual({ total: 2, bySeverity: { info: 0, warning: 1, critical: 1 }, unread: 1 });
  });
  it("isAlertDue: ungelesen ohne dueAt ist faellig, gelesen nie", () => {
    const a = buildAlert({ kind: "drill_due", title: "Drill faellig", body: "B" })!;
    expect(isAlertDue(a, 1000)).toBe(true);
    expect(isAlertDue({ ...a, unread: false }, 1000)).toBe(false);
    expect(isAlertDue({ ...a, dueAt: 2000 }, 1000)).toBe(false);
    expect(isAlertDue({ ...a, dueAt: 500 }, 1000)).toBe(true);
  });
});

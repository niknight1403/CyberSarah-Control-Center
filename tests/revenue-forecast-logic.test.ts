import { describe, expect, it } from "vitest";
import {
  forecast, MIN_PAID_FOR_MEASURED_FORECAST, projectNewCustomers,
} from "../lib/revenue-forecast-logic";
import { funnelRates } from "../lib/kpi-weekly-logic";
import { totalsFromMetrics } from "../server/revenue-forecast-service";

const totals = { checkouts_started: 100, checkouts_completed: 20, intro_requests: 40, intro_calls_held: 10 };

describe("revenue forecast (Sprint 27)", () => {
  it("nutzt Annahmen unter der Schwelle, sichtbar in basis", () => {
    const input = { totals, measured: funnelRates(totals), paidCustomers: 0 };
    const r = forecast(input);
    expect(r.basis).toBe("annahmen");
    expect(r.switchAt).toBe(MIN_PAID_FOR_MEASURED_FORECAST);
    expect(r.notes.join(" ")).toContain("Annahmen");
    expect(r.scenarios).toHaveLength(3);
  });
  it("stellt ab 3 bezahlten Kunden auf gemessene Raten um", () => {
    const measured = funnelRates(totals, 2);
    const r = forecast({ totals, measured, paidCustomers: 3, paidFromCalls: 2 });
    expect(r.basis).toBe("gemessen");
    expect(r.usedRateSource.checkoutToPaid).toBe("gemessen");
    expect(projectNewCustomers({ totals, measured, paidCustomers: 3 }).fromCheckouts).toBe(20);
  });
  it("Division durch Null ergibt null statt erfundener Rate", () => {
    const empty = { checkouts_started: 0, checkouts_completed: 0, intro_requests: 0, intro_calls_held: 0 };
    expect(funnelRates(empty).checkoutToPaid).toBeNull();
  });
  it("totalsFromMetrics ignoriert unbekannte Keys", () => {
    const t = totalsFromMetrics([
      { metricKey: "checkouts_started", value: null, valueCents: 5 },
      { metricKey: "unbekannt", value: null, valueCents: 99 },
    ]);
    expect(t.checkouts_started).toBe(5);
    expect(t.checkouts_completed).toBe(0);
  });
});

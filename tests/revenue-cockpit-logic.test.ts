import { describe, expect, it } from "vitest";
import { cockpitValue, verifiedSalesTotals } from "../lib/revenue-cockpit-logic";

describe("Revenue Cockpit", () => {
  it("does not present a missing or stale failed query as zero or online", () => {
    const format = (n: number) => String(n);
    expect(cockpitValue({ isError: false, isLoading: false }, format)).toBe("Nicht verfügbar");
    expect(cockpitValue({ data: 0, isError: false, isLoading: false }, format)).toBe("0");
    expect(cockpitValue({ data: 0, isError: true, isLoading: false }, format)).toBe("Nicht verfügbar");
  });
  it("subtracts refunds and refuses ambiguous charge IDs and unsafe sums", () => {
    const row = { receipts: "2", charges: "2", grossCents: "5000", refundedCents: "1000" };
    expect(verifiedSalesTotals(row)).toEqual({ count: 2, afterRefundsCents: 4000 });
    expect(verifiedSalesTotals({ ...row, charges: "1" })).toBeNull();
    expect(verifiedSalesTotals({ ...row, refundedCents: "6000" })).toBeNull();
    expect(verifiedSalesTotals({ ...row, grossCents: "999999999999999999999999" })).toBeNull();
  });
});

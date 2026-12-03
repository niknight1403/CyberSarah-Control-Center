import { describe, expect, it } from "vitest";
import { isRecoveryInvoiceDue, nonOverlappingTick, parseGrowthMinimumClicks } from "../lib/revenue-worker-logic";

describe("revenue worker guards", () => {
  it("uses the default threshold and rejects invalid configured thresholds", () => {
    expect(parseGrowthMinimumClicks(undefined)).toBe(50);
    expect(parseGrowthMinimumClicks("100")).toBe(100);
    for (const raw of ["", "0", "-1", "NaN", "Infinity", "1.5", "1e2", "9007199254740992"]) {
      expect(() => parseGrowthMinimumClicks(raw)).toThrow();
    }
  });

  it("only identifies open, positive and currently due invoices", () => {
    const invoice = { status: "open", amount_remaining: 100, due_date: 100 };
    expect(isRecoveryInvoiceDue(invoice, 100)).toBe(true);
    expect(isRecoveryInvoiceDue(invoice, 99)).toBe(false);
    expect(isRecoveryInvoiceDue({ ...invoice, status: "paid" }, 100)).toBe(false);
    expect(isRecoveryInvoiceDue({ ...invoice, amount_remaining: 0 }, 100)).toBe(false);
    expect(isRecoveryInvoiceDue({ ...invoice, amount_remaining: Infinity }, 100)).toBe(false);
    expect(isRecoveryInvoiceDue({ ...invoice, due_date: null, next_payment_attempt: 100 }, 100)).toBe(true);
    expect(isRecoveryInvoiceDue({ ...invoice, due_date: 0 }, 100)).toBe(false);
  });

  it("prevents concurrent cycles and releases the lock after success", async () => {
    let calls = 0;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const tick = nonOverlappingTick(async () => { calls++; await pending; });
    const first = tick();
    expect(await tick()).toBe(false);
    expect(calls).toBe(1);
    release();
    expect(await first).toBe(true);
    expect(await tick()).toBe(true);
    expect(calls).toBe(2);
  });

  it("releases the lock after failures", async () => {
    let calls = 0;
    const tick = nonOverlappingTick(async () => { if (++calls === 1) throw new Error("failed"); });
    await expect(tick()).rejects.toThrow("failed");
    expect(await tick()).toBe(true);
  });
});

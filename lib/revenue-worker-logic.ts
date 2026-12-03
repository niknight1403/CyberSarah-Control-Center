/** Shared guards for periodic, non-overlapping revenue workers. */
export function parseGrowthMinimumClicks(raw: string | undefined): number {
  if (raw === undefined) return 50;
  if (!/^[1-9][0-9]*$/.test(raw.trim())) throw new Error("GROWTH_AUTOPILOT_MIN_CLICKS must be a positive integer");
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) throw new Error("GROWTH_AUTOPILOT_MIN_CLICKS exceeds safe integer range");
  return value;
}

export function isRecoveryInvoiceDue(invoice: {
  status?: string | null;
  amount_remaining: number;
  due_date?: number | null;
  next_payment_attempt?: number | null;
}, nowSeconds: number): boolean {
  if (invoice.status !== "open" || !Number.isSafeInteger(invoice.amount_remaining) || invoice.amount_remaining <= 0) return false;
  const due = invoice.due_date ?? invoice.next_payment_attempt;
  return typeof due === "number" && Number.isFinite(due) && due > 0 && Number.isFinite(nowSeconds) && due <= nowSeconds;
}

export function nonOverlappingTick(work: () => Promise<void>): () => Promise<boolean> {
  let running = false;
  return async () => {
    if (running) return false;
    running = true;
    try {
      await work();
      return true;
    } finally {
      running = false;
    }
  };
}

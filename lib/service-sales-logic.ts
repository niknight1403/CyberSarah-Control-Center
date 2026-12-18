export const GROWTH_TRANSITIONS = {
  inquiry: "qualified",
  qualified: "proposal",
  paid: "in_delivery",
  in_delivery: "accepted",
} as const;

export function canAdvanceGrowthPilot(from: string, to: string) {
  return Object.hasOwn(GROWTH_TRANSITIONS, from) &&
    GROWTH_TRANSITIONS[from as keyof typeof GROWTH_TRANSITIONS] === to;
}

export function salesBasisPoints(value: string | undefined) {
  if (!value?.trim()) return null;
  const amount = Number(value);
  return Number.isInteger(amount) && amount >= 0 && amount <= 10000 ? amount : null;
}

export function calculateServiceContribution(input: {
  grossCents: number; refundsCents: number; feesCents: number | null;
  productionCents: number | null; toolsCents: number | null; minutes: number | null;
  hourlyCents: number | null; vatBps: number | null; taxReserveBps: number | null;
}) {
  const netCollectedCents = input.grossCents - input.refundsCents;
  const vatReserveCents = input.vatBps === null ? null :
    Math.round(Math.max(0, netCollectedCents) * input.vatBps / (10000 + input.vatBps));
  const laborCents = input.minutes === null || input.hourlyCents === null ? null :
    Math.round(input.minutes * input.hourlyCents / 60);
  const deductions = [vatReserveCents, input.feesCents, input.productionCents, input.toolsCents, laborCents];
  const contributionCents = deductions.some(value => value === null) ? null :
    netCollectedCents - deductions.reduce<number>((total, value) => total + (value ?? 0), 0);
  const incomeTaxReserveCents = contributionCents === null || input.taxReserveBps === null ? null :
    Math.round(Math.max(0, contributionCents) * input.taxReserveBps / 10000);
  return { netCollectedCents, vatReserveCents, laborCents, contributionCents, incomeTaxReserveCents,
    afterReserveCents: contributionCents === null || incomeTaxReserveCents === null ? null :
      contributionCents - incomeTaxReserveCents };
}

/** Estimates a gross offer using cent arithmetic and upward rounding of fees. */
export function estimateGrowthOffer(input: {
  grossCents: number; costsCents: number; fixedFeeCents: number;
  feeBps: number; vatBps: number; marginBps: number;
}) {
  const values = [input.grossCents, input.costsCents, input.fixedFeeCents, input.feeBps, input.vatBps, input.marginBps];
  if (values.some(value => !Number.isSafeInteger(value) || value < 0 || value > 100_000_000) ||
      input.grossCents === 0 || input.vatBps > 10000 || input.feeBps > 10000 || input.marginBps > 10000) return null;
  const [gross, costs, fixed, fee, vat, margin] = values.map(BigInt);
  const bps = 10000n;
  const taxBase = bps + vat;
  const divisor = (bps - margin) * bps - fee * taxBase;
  if (divisor < bps * bps / 20n) return null;
  const ceil = (amount: bigint, by: bigint) => (amount + by - 1n) / by;
  const quote = (price: bigint) => {
    const net = price * bps / taxBase;
    const contribution = net - costs - fixed - ceil(price * fee, bps);
    return { contribution, net, meetsTarget: net > 0n && contribution * bps >= net * margin };
  };
  // Ignoring cent rounding gives a lower bound. Net and fee rounding
  // together cost less than two cents, which bounds the exact scan.
  const scale = bps * taxBase;
  let minimum = ceil((costs + fixed) * scale, divisor);
  if (minimum === 0n) minimum = 1n;
  const upper = minimum + ceil(2n * scale, divisor) + 1n;
  while (minimum < upper && !quote(minimum).meetsTarget) minimum++;
  const actual = quote(gross);
  return {
    minimumGrossCents: Number(minimum),
    contributionCents: Number(actual.contribution),
    marginPercent: actual.net > 0n ? Number(actual.contribution) * 100 / Number(actual.net) : null,
    meetsTarget: actual.meetsTarget,
  };
}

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

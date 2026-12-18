import type { RevenueOpportunity } from "./revenue-autopilot-logic";
import type { RevenueAutopilotModes } from "./revenue-autopilot-area-logic";

export const INTERNAL_REVENUE_REVIEWER = "system:revenue-draft-review-v1";
const measuredMetrics = new Map([
  ["funnel.signup", "saas"], ["funnel.checkout-start", "saas"], ["funnel.upgrade", "saas"],
  ["stripe.checkout-completion", "saas"], ["saas.invoice-reliability", "saas"],
  ["affiliate.conversion", "hara"], ["cross-sell.conversion", "loop"],
]);
export function internalRevenueReviewEnabled(value: unknown): boolean {
  return value === "1";
}

/** Inputs come from the deterministic Revenue Opportunity builder, never a user prompt or an LLM. */
export function canAutoApproveInternalRevenueDraft(
  opportunity: RevenueOpportunity, modes: RevenueAutopilotModes, enabled: boolean,
): boolean {
  const { hub, key, evidence, currentValue, targetValue, score, unit } = opportunity;
  return enabled && (hub === "hara" || hub === "saas" || hub === "loop") &&
    modes[hub] === "autonomous" && measuredMetrics.get(key) === hub &&
    (evidence === "medium" || evidence === "high") && unit === "%" &&
    Number.isInteger(score) && score >= 60 && score <= 100 &&
    Number.isFinite(currentValue) && Number.isFinite(targetValue) &&
    currentValue >= 0 && currentValue < targetValue && targetValue <= 100;
}

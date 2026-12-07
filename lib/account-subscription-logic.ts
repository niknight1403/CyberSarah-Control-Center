import { readSubscriptionLifecycle, type SubscriptionSnapshot } from "./subscription-lifecycle-logic";

export function isAiInfluenzaSubscription(metadata: Record<string, string | undefined> | null | undefined) {
  return metadata?.businessUnit === "ai-influenza-team";
}

const terminal = new Set(["canceled", "incomplete_expired"]);

/** Open/payment-due/unknown subscriptions must be managed rather than duplicated. */
export function canStartNewAccountSubscription(status: string | null | undefined): boolean {
  return typeof status === "string" && terminal.has(status);
}

export function subscriptionBlocksAccountCheckout(subscription: {
  status?: string | null;
  metadata?: Record<string, string | undefined> | null;
}) {
  return !isAiInfluenzaSubscription(subscription.metadata) && !canStartNewAccountSubscription(subscription.status);
}

/** Input is already ordered newest-first and restricted to account subscriptions. */
export function chooseAccountSubscription<T extends SubscriptionSnapshot>(rows: readonly T[], now = Date.now()) {
  return rows.find((row) => readSubscriptionLifecycle(row, now).entitled) ??
    rows.find((row) => !canStartNewAccountSubscription(row.status)) ?? rows[0];
}

export function shouldOfferAccountCheckout(input: {
  statusKnown: boolean;
  status?: string | null;
  subscriptionExists: boolean;
  catalogAvailable: boolean;
}) {
  return input.statusKnown && input.catalogAvailable &&
    (!input.subscriptionExists || canStartNewAccountSubscription(input.status));
}

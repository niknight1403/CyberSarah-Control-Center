/**
 * Monetarisierungs-Server-Adapter (Sprint 124).
 *
 * Persistente, nutzerbezogene Quota-Zahlen (Neon-PostgreSQL via generische
 * KV-Tabelle — kein Schema-Migrationaufwand, identisches Muster wie der
 * Orchestrator-State-Store). Bietet Echtzeit-Tracking und Limitierung:
 *
 *   - enforceCloudQuotaForUser: Pruefung VOR verwalteten Cloud-Aufrufen.
 *     Default: "enforce" blockiert aktiv; "monitor" ist ein expliziter, zeitlich
 *     begrenzter Diagnose-Override und darf nicht als Produktionsstandard dienen.
 *   - recordCloudTokenUsage: Verbuchung NACH dem Aufruf (echte Token-Zahl).
 *   - Plan-Loesung ueber die bestehende Billing-Subscription (lite/pro/expert),
 *     ohne Abo = "free".
 */

import * as db from "./db";
import { readSubscriptionLifecycle } from "../lib/subscription-lifecycle-logic";
import { PLAN_LIMITS } from "../lib/monetization-logic";
import {
  checkQuota,
  consumeQuota,
  decideQuotaWithLedger,
  ensureAdminElitePlan,
  freshAccountState,
  rollPeriods,
  planForBillingPrice,
  type MonetizationAccountState,
  type QuotaCheck,
} from "../lib/monetization-logic";

const KEY_PREFIX = "monetization.account.";
const ENFORCEMENT_MODE = () => (process.env.QUOTA_ENFORCEMENT === "monitor" ? "monitor" : "enforce");

function accountKey(openId: string): string {
  return `${KEY_PREFIX}${openId}`;
}

/** Account-State laden (auto-initialisiert, nie null). */
export async function getMonetizationAccount(
  openId: string,
  options?: { isAdmin?: boolean; userId?: number },
): Promise<MonetizationAccountState> {
  let state: MonetizationAccountState;
  {
    const stored = await db.getModelRouterSetting<MonetizationAccountState>(accountKey(openId));
    if (stored && typeof stored === "object" && stored.plan) {
      state = rollPeriods(stored);
    } else {
      state = freshAccountState();
    }
  }
  // Paid-Entitlements werden bei jedem authentifizierten Zugriff aus dem aktuellen Billing-Lifecycle synchronisiert.
  if (options?.userId !== undefined) {
    const plan = await resolvePlanForUser(options.userId);
    if (state.plan !== plan) {
      state = { ...state, plan, updatedAt: new Date().toISOString() };
      await saveMonetizationAccount(openId, state);
    }
  }
  // Sprint 144 — Dauerhafte Admin-Elite-Garantie: Admin-Konten haben
  // immer das Expert-Paket mit unbegrenzter Quota (einmalig persistiert).
  if (options?.isAdmin === true) {
    const elite = ensureAdminElitePlan(state);
    if (elite !== state) {
      await saveMonetizationAccount(openId, elite);
    }
    return elite;
  }
  return state;
}

async function saveMonetizationAccount(openId: string, state: MonetizationAccountState): Promise<void> {
  await db.setModelRouterSetting(accountKey(openId), state);
}

/**
 * Plan anhand der bestehenden Billing-Subscription loesen (lite/pro/expert),
 * sonst "free". Kanal-agnostisch: Stripe-Checkout und Google-Play-Billing
 * schreiben beide in billingSubscriptions.
 */
export async function resolvePlanForUser(userId: number): Promise<"free" | "lite" | "pro" | "expert"> {
    const subscription = await db.getBillingSubscriptionForUser(userId);
    // Sprint 26: Zugriff entscheidet die Lebenszyklus-Lesart, nicht nur
    // "status === active". Ein zum Periodenende gekuendigtes Abo behaelt
    // seinen Zugriff bis zum Ende; past_due erhaelt eine Kulanzfrist.
    const lifecycle = subscription
      ? readSubscriptionLifecycle({
          status: subscription.status,
          cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          currentPeriodEnd: subscription.currentPeriodEnd,
          pausedBehavior: (subscription as { pausedBehavior?: string | null }).pausedBehavior ?? null,
        })
      : null;
    if (subscription && lifecycle?.entitled && subscription.stripePriceId) {
      // Tier aus dem konfigurierten Preis-Env loesen (kanal-agnostisch:
      // Stripe-Checkout und Google-Play-Billing schreiben beide nur die
      // stripePriceId des gebuchten Preises).
      return planForBillingPrice(subscription.stripePriceId, {
        expert: process.env.STRIPE_PRICE_ID_EXPERT,
        pro: process.env.STRIPE_PRICE_ID_PRO,
        lite: process.env.STRIPE_PRICE_ID_LITE,
      });
    }
  return "free";
}

export interface QuotaDecision extends QuotaCheck {
  /** Aktueller Enforcement-Modus ("monitor" warnt nur, "enforce" blockiert). */
  enforcement: "monitor" | "enforce";
}

/**
 * Echtzeit-Quota-Pruefung vor verwalteten Cloud-Aufrufen.
 * Im Standardmodus wird blockiert. Nur ein explizites QUOTA_ENFORCEMENT=monitor
 * erlaubt voruebergehend Warnungen ohne Blockierung.
 */
export async function enforceCloudQuotaForUser(
  user: { id: number; openId: string; role?: string },
  estimatedTokens: number,
): Promise<QuotaDecision> {
  const account = await getMonetizationAccount(user.openId, { isAdmin: user.role === "admin" });
  // Ledger-Guthaben mitberuecksichtigen: Stripe- und Play-Kaeufe liegen dort,
  // nicht mehr nur im KV-Konto.
  const { getUserTotalCredits } = await import("./credit-ledger");
  const ledgerBalance = await getUserTotalCredits(user.openId);
  const requestedTokens = Math.max(1, Math.ceil(estimatedTokens));
  const decision = decideQuotaWithLedger(
    checkQuota(account, requestedTokens),
    ledgerBalance,
    requestedTokens,
  );
  const enforcement = ENFORCEMENT_MODE();

  if (!decision.allowed) {
    if (enforcement === "monitor") {
      console.warn(
        `[monetization] QUOTA (monitor-only) Nutzer ${user.openId.slice(0, 12)}…: ${decision.reason}`,
      );
      return { ...decision, allowed: true, enforcement };
    }
    console.warn(`[monetization] QUOTA BLOCKED Nutzer ${user.openId.slice(0, 12)}…: ${decision.reason}`);
    return { ...decision, enforcement };
  }
  return { ...decision, enforcement };
}

/** Tatsaechlichen Cloud-Token-Verbrauch verbuchen (nach dem Aufruf). */
export async function recordCloudTokenUsage(
  openId: string,
  actualTokens: number,
  options?: { isAdmin?: boolean; userId?: number },
): Promise<MonetizationAccountState> {
  const account = await getMonetizationAccount(openId, options);
  const tokens = Math.max(0, Math.ceil(actualTokens));
  // Wieviel deckt das Abo-Kontingent? Alles darüber geht zu Lasten des Ledgers.
  const limits = PLAN_LIMITS[account.plan];
  const remainingToday = Math.max(0, limits.dailyCloudTokens - account.dayCloudTokens);
  const coveredByPlan = account.adminGuaranteed === true ? tokens : Math.min(tokens, remainingToday);
  const overflow = Math.max(0, tokens - coveredByPlan);

  const updated = consumeQuota(account, tokens);
  await saveMonetizationAccount(openId, updated);

  if (overflow > 0) {
    const { debitCredits } = await import("./credit-ledger");
    await debitCredits({
      openId,
      tokens: overflow,
      reason: "Verbrauch über Abo-Kontingent",
      executionKey: `usage:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`,
    });
  }
  return updated;
}

/** Guthaben eines Credit-Packs gutschreiben (nach validiertem Play-Kauf). */
export async function grantCreditPack(openId: string, packId: string): Promise<boolean> {
  await getMonetizationAccount(openId);
  const { applyCreditPack } = await import("../lib/monetization-logic");
  const current = await getMonetizationAccount(openId);
  if (!applyCreditPack(current, packId)) return false;
  await db.updateModelRouterSettingAtomic<MonetizationAccountState>(accountKey(openId), (stored) => {
    const account = stored && stored.plan ? stored : freshAccountState();
    const updated = applyCreditPack(account, packId);
    if (!updated) throw new Error("Unbekanntes Credit-Pack.");
    return updated;
  });
  return true;
}

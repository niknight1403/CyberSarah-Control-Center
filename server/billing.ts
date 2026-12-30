import { attribution, checkoutStart, sprintPayment, sprintRefunds, recordConfirmedRefund } from "./sprint-events";
import { recordServiceCancellation, recordServiceInvoice, recordServiceRefund, verifiedInvoiceCharge } from "./service-sales";
import { personaCheckoutAttribution, type AiPersonaId } from "../lib/ai-persona-catalog";
import Stripe from "stripe";
import { createHash } from "node:crypto";
import * as db from "./db";
import {markRevenueWebhookFailure,markRevenueWebhookSuccess} from "./revenue-webhook-runtime";

// ---------------------------------------------------------------------------
// Sprint 70 — Abonnement-Stufen (Lite, Pro, Expert), Webhooks, Verwaltung
// ---------------------------------------------------------------------------

import {
  evaluateTierChange,
  isSubscriptionTier,
  tierFromPriceId,
  tierPriceId,
  entitlementsForTier,
  entitlementsForRole,
  type SubscriptionTier,
} from "../lib/subscription-tiers-logic";
import { invoiceSubscriptionId, isSuccessfulInvoicePaymentEvent, normalizeSubscriptionStatus, subscriptionPriceId } from "../lib/stripe-webhook-logic";
import { readSubscriptionLifecycle } from "../lib/subscription-lifecycle-logic";
import { webhookAggregateKey } from "../lib/stripe-event-idempotency-logic";
import { claimStripeWebhookEvent, completeStripeWebhookEvent, failStripeWebhookEvent } from "./stripe-webhook-ledger";
import { provisionCheckoutEntitlement } from "./entitlements";
import { provisionGuestAccountAfterPurchase } from "./guest-checkout-service";
import { CONVERSION_EVENT_TYPES, recordConversionEvent } from "./conversion-tracking";
import { refundCreditsForCharge } from "./credit-ledger";
import { findCreditPack, stripePriceIdFor } from "../lib/pricing-config";
import { buildGuestCheckoutMetadata, hasPaidAiInfluenzaGuestCheckout } from "../lib/guest-checkout-logic";
import { canStartNewAccountSubscription, isAiInfluenzaSubscription, subscriptionBlocksAccountCheckout } from "../lib/account-subscription-logic";
import {AI_INFLUENZA_PACKAGES,aiInfluenzaBookingBlockReason,buildAiInfluenzaStripeLineItem,type AiInfluenzaPackageId} from "../lib/ai-influenza-team-logic";
import {recordAiInfluenzaInvoice,syncAiInfluenzaSubscription} from "./ai-influenza-stripe-sync";

// Sekretaere und Restricted Keys sind beide gueltig: Restricted Keys
// (rk_live_/rk_test_) sind das empfohlene Least-Privilege-Setup fuer
// Produktionsumgebungen und duerfen deshalb nicht abgewiesen werden.
const LIVE_KEY_PREFIXES = ["sk_live_", "rk_live_"];
const TEST_KEY_PREFIXES = ["sk_test_", "rk_test_"];
export type StripeMode = "live" | "test";

function requiredEnvironment(name: string) {
  const value = process.env[name]?.trim();
  if (!value)
    throw new Error(
      `${name} ist für die produktive Abrechnung nicht konfiguriert.`,
    );
  return value;
}

export function getStripeMode(): StripeMode {
  const mode = (process.env.STRIPE_MODE ?? "live").trim().toLowerCase();
  if (mode !== "live" && mode !== "test")
    throw new Error("STRIPE_MODE muss entweder 'live' oder 'test' sein.");
  return mode;
}

export function validateStripeSecretKey(key: string, mode: StripeMode) {
  const expectedPrefixes = mode === "live" ? LIVE_KEY_PREFIXES : TEST_KEY_PREFIXES;
  if (!expectedPrefixes.some((prefix) => key.startsWith(prefix)))
    throw new Error(
      `Der Stripe-Secret-Key passt nicht zu STRIPE_MODE=${mode}. Erwartet wird ${expectedPrefixes[0]}… oder ${expectedPrefixes[1]}…`,
    );
  return key;
}

function getStripe() {
  const key = requiredEnvironment("STRIPE_SECRET_KEY");
  validateStripeSecretKey(key, getStripeMode());
  return new Stripe(key);
}

function getAppBaseUrl() {
  const baseUrl = requiredEnvironment("APP_BASE_URL").replace(/\/$/, "");
  if (!baseUrl.startsWith("https://"))
    throw new Error(
      "APP_BASE_URL muss für produktive Zahlungen eine HTTPS-URL sein.",
    );
  return baseUrl;
}

export type SubscriptionPriceLike = {
  id: string;
  active: boolean;
  type: string;
  recurring: { interval: string } | null;
};

type CheckoutPriceExpectation = {
  id?: string;
  amountCents?: number;
  currency?: string;
  type?: "recurring" | "one_time";
  productId?: string;
  lookupKey?: string;
  recurringInterval?: string;
  recurringIntervalCount?: number;
  recurringUsageType?: string;
};

type ValidatedCheckoutPrice = SubscriptionPriceLike & {
  currency: string;
  unit_amount: number;
  productId: string | null;
  lookup_key: string | null;
};

function stripeProductId(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null && typeof (value as { id?: unknown }).id === "string") {
    return (value as { id: string }).id;
  }
  return null;
}

/** Validate a retrieved Stripe Price against the local checkout contract. */
export function assertCheckoutPrice(raw: unknown, expected: CheckoutPriceExpectation): ValidatedCheckoutPrice {
  if (typeof raw !== "object" || raw === null) throw new Error("Stripe hat kein gültiges Preisobjekt zurückgegeben.");
  const candidate = raw as Record<string, unknown>;
  const recurringRaw = typeof candidate.recurring === "object" && candidate.recurring !== null
    ? candidate.recurring as Record<string, unknown> : null;
  const recurring = recurringRaw && typeof recurringRaw.interval === "string"
    ? { interval: recurringRaw.interval } : null;
  const productId = stripeProductId(candidate.product);
  const lookupKey = typeof candidate.lookup_key === "string" ? candidate.lookup_key : null;

  if (typeof candidate.id !== "string" || !candidate.id.startsWith("price_") ||
      (expected.id !== undefined && candidate.id !== expected.id)) {
    throw new Error("Der Stripe-Preis entspricht nicht der konfigurierten Preis-ID.");
  }
  if (candidate.active !== true || candidate.type !== (expected.type ?? "recurring")) {
    throw new Error("Der Stripe-Preis ist inaktiv oder hat nicht die erwartete Abrechnungsart.");
  }
  if (typeof candidate.currency !== "string" || candidate.currency.toLowerCase() !== (expected.currency ?? "eur")) {
    throw new Error("Die Währung des Stripe-Preises entspricht nicht dem erwarteten Angebot.");
  }
  if (typeof candidate.unit_amount !== "number" || !Number.isSafeInteger(candidate.unit_amount) || candidate.unit_amount <= 0 ||
      (expected.amountCents !== undefined && candidate.unit_amount !== expected.amountCents)) {
    throw new Error("Der Betrag des Stripe-Preises entspricht nicht dem erwarteten Angebot.");
  }
  if (expected.productId !== undefined && productId !== expected.productId) {
    throw new Error("Das Stripe-Preisobjekt gehört nicht zum erwarteten Produkt.");
  }
  if (expected.lookupKey !== undefined && lookupKey !== expected.lookupKey) {
    throw new Error("Der Stripe-Preis besitzt nicht den erwarteten Lookup-Key.");
  }
  if (expected.type === "recurring" || expected.type === undefined) {
    if (!recurring || (expected.recurringInterval !== undefined && recurring.interval !== expected.recurringInterval) ||
        (expected.recurringIntervalCount !== undefined && recurringRaw?.interval_count !== expected.recurringIntervalCount) ||
        (expected.recurringUsageType !== undefined && recurringRaw?.usage_type !== expected.recurringUsageType)) {
      throw new Error("Das Stripe-Preisobjekt hat nicht das erwartete wiederkehrende Intervall.");
    }
  }

  return {
    id: candidate.id,
    active: true,
    type: candidate.type as string,
    recurring,
    currency: candidate.currency.toLowerCase(),
    unit_amount: candidate.unit_amount,
    productId,
    lookup_key: lookupKey,
  };
}

function optionalExpectedCents(envName: string): number | undefined {
  const value = process.env[envName]?.trim();
  if (!value) return undefined;
  const cents = Number(value);
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error(`${envName} muss ein positiver Betrag in Cent sein.`);
  return cents;
}

export type StripePriceApi = {
  prices: {
    retrieve(id: string): Promise<unknown>;
    list(params: {
      product?: string;
      lookup_keys?: string[];
      active?: boolean;
      limit?: number;
    }): Promise<unknown>;
  };
};

export function normalizeSubscriptionPrice(raw: unknown): SubscriptionPriceLike | null {
  if (typeof raw !== "object" || raw === null) return null;
  const candidate = raw as {
    id?: unknown;
    active?: unknown;
    type?: unknown;
    recurring?: unknown;
  };
  if (typeof candidate.id !== "string" || typeof candidate.active !== "boolean") return null;
  if (candidate.type !== "recurring" && candidate.type !== "one_time") return null;
  let recurring: { interval: string } | null = null;
  if (typeof candidate.recurring === "object" && candidate.recurring !== null) {
    const interval = (candidate.recurring as { interval?: unknown }).interval;
    if (typeof interval === "string") recurring = { interval };
  }
  return { id: candidate.id, active: candidate.active, type: candidate.type, recurring };
}

let resolvedPriceIdCache: string | null = null;
let resolvedPriceScope: string | null = null;
function currentPriceScope() {
  // Restrict a cached checkout price to one Stripe account/mode and config.
  // Hash the inputs: do not retain a plaintext Stripe key in the cache.
  return createHash("sha256").update([
    process.env.STRIPE_SECRET_KEY ?? "",
    process.env.STRIPE_MODE ?? "live",
    process.env.STRIPE_PRICE_ID ?? "",
    process.env.STRIPE_PRICE_LOOKUP_KEY ?? "",
    process.env.STRIPE_PRODUCT_MONATLICH ?? "",
    process.env.STRIPE_PRICE_AMOUNT_CENTS ?? "",
  ].join("|")).digest("hex");
}

export function resetResolvedPriceIdCache() {
  resolvedPriceIdCache = null;
  resolvedPriceScope = null;
}

export function pickSubscriptionPriceId(
  prices: SubscriptionPriceLike[],
): SubscriptionPriceLike | null {
  const recurring = prices.filter((price) => price.active && price.type === "recurring");
  const monthly = recurring.find((price) => price.recurring?.interval === "month");
  return monthly ?? recurring[0] ?? null;
}

/**
 * Löst die Abo-Preis-ID autonom auf:
 * 1. Konfigurierter STRIPE_PRICE_ID, sofern Stripe ihn als aktiv und
 *    wiederkehrend bestätigt (fängt Platzhalter/Tippfehler ab).
 * 2. Sonst aktiver wiederkehrender Preis über STRIPE_PRICE_LOOKUP_KEY.
 * 3. Sonst aktiver wiederkehrender Preis des Produkts aus
 *    STRIPE_PRODUCT_MONATLICH (Monatspreis bevorzugt).
 * Erfolgreiche Auflösungen werden prozessweit gecacht.
 */
export async function resolveSubscriptionPriceId(stripe: StripePriceApi) {
  const scope = currentPriceScope();
  if (resolvedPriceIdCache && resolvedPriceScope === scope) return resolvedPriceIdCache;
  resolvedPriceIdCache = null;
  resolvedPriceScope = null;

  const configured = process.env.STRIPE_PRICE_ID?.trim() ?? "";
  if (configured.startsWith("price_")) {
    try {
      const price = assertCheckoutPrice(await stripe.prices.retrieve(configured), {
        id: configured,
        amountCents: optionalExpectedCents("STRIPE_PRICE_AMOUNT_CENTS"),
        productId: process.env.STRIPE_PRODUCT_MONATLICH?.trim() || undefined,
        type: "recurring",
        currency: "eur",
      });
      if (price.active && price.type === "recurring") {
        resolvedPriceIdCache = price.id;
        resolvedPriceScope = scope;
        return price.id;
      }
      console.warn(
        `[Billing] STRIPE_PRICE_ID (${configured}) ist inaktiv oder nicht wiederkehrend – falle auf die Produkt-Auflösung zurück.`,
      );
    } catch (error) {
      console.warn(
        `[Billing] STRIPE_PRICE_ID (${configured}) wurde von Stripe abgelehnt (${
          error instanceof Error ? error.message : "unbekannter Fehler"
        }) – falle auf die Produkt-Auflösung zurück.`,
      );
    }
  }

  const lookupKey = process.env.STRIPE_PRICE_LOOKUP_KEY?.trim() ?? "";
  if (lookupKey) {
    const listed = await stripe.prices.list({
      lookup_keys: [lookupKey],
      active: true,
      limit: 100,
    });
    const data =
      (listed as { data?: unknown }).data instanceof Array
        ? (listed as { data: unknown[] }).data
        : [];
    const validPrices = data.flatMap((rawPrice) => {
      try {
        return [assertCheckoutPrice(rawPrice, {
          lookupKey,
          amountCents: optionalExpectedCents("STRIPE_PRICE_AMOUNT_CENTS"),
          type: "recurring",
          currency: "eur",
        })];
      } catch { return []; }
    });
    const picked = pickSubscriptionPriceId(validPrices);
    if (picked) {
      resolvedPriceIdCache = picked.id;
      resolvedPriceScope = scope;
      console.info(
        `[Billing] Abo-Preis automatisch über STRIPE_PRICE_LOOKUP_KEY aufgelöst: ${picked.id}`,
      );
      return picked.id;
    }
  }

  const productId = process.env.STRIPE_PRODUCT_MONATLICH?.trim() ?? "";
  if (productId) {
    const listed = await stripe.prices.list({
      product: productId,
      active: true,
      limit: 100,
    });
    const data =
      (listed as { data?: unknown }).data instanceof Array ? (listed as { data: unknown[] }).data : [];
    const validPrices = data.flatMap((rawPrice) => {
      try {
        return [assertCheckoutPrice(rawPrice, {
          productId,
          amountCents: optionalExpectedCents("STRIPE_PRICE_AMOUNT_CENTS"),
          type: "recurring",
          currency: "eur",
        })];
      } catch { return []; }
    });
    const picked = pickSubscriptionPriceId(validPrices);
    if (picked) {
      resolvedPriceIdCache = picked.id;
      resolvedPriceScope = scope;
      console.info(
        `[Billing] Abo-Preis automatisch über STRIPE_PRODUCT_MONATLICH aufgelöst: ${picked.id}`,
      );
      return picked.id;
    }
  }

  throw new Error(
    "STRIPE_PRICE_ID fehlt oder ist ungültig und konnte nicht über STRIPE_PRICE_LOOKUP_KEY oder STRIPE_PRODUCT_MONATLICH aufgelöst werden. Bitte im Stripe-Dashboard einen aktiven wiederkehrenden Preis prüfen.",
  );
}

export function assertLiveStripeConfiguration() {
  requiredEnvironment("STRIPE_WEBHOOK_SECRET");
  getAppBaseUrl();
  const configuredPrice = process.env.STRIPE_PRICE_ID?.trim() ?? "";
  if (configuredPrice && !configuredPrice.startsWith("price_"))
    throw new Error("STRIPE_PRICE_ID muss eine gültige Stripe-Preis-ID sein.");
  return getStripe();
}

export async function createLiveCheckoutSession(user: {
  id: number;
  email: string | null;
  name: string | null;
  stripeCustomerId: string | null;
}) {
  const checkout = await createTierCheckoutSession(user, "lite");
  return { url: checkout.url, sessionId: checkout.sessionId };
}

export async function createLiveBillingPortalSession(user: {
  stripeCustomerId: string | null;
}) {
  if (!user.stripeCustomerId)
    throw new Error(
      "Für dieses Konto existiert noch keine Stripe-Kundenbeziehung.",
    );
  const stripe = assertLiveStripeConfiguration();
  const portal = await stripe.billingPortal.sessions.create({
    customer: user.stripeCustomerId,
    return_url: `${getAppBaseUrl()}/account`,
  });
  return { url: portal.url };
}

async function resolveUserForSubscription(subscription: Stripe.Subscription) {
  const metadataUserId = Number(subscription.metadata.cyberSarahUserId);
  if (Number.isSafeInteger(metadataUserId) && metadataUserId > 0)
    return { id: metadataUserId };
  const customerId =
    typeof subscription.customer === "string"
      ? subscription.customer
      : subscription.customer.id;
  return db.getUserByStripeCustomerId(customerId);
}

export async function syncStripeSubscription(
  subscription: Stripe.Subscription,
) {
  // A service package is not an account plan and cannot change account access.
  if (isAiInfluenzaSubscription(subscription.metadata)) {
    await syncAiInfluenzaSubscription(subscription);
    return;
  }
  const user = await resolveUserForSubscription(subscription);
  if (!user)
    throw new Error(
      "Stripe-Abonnement kann keinem CyberSarah-Konto zugeordnet werden.",
    );
  const customerId =
    typeof subscription.customer === "string"
      ? subscription.customer
      : subscription.customer.id;
  const priceId = subscriptionPriceId(subscription) ?? subscription.items.data[0]?.price.id ?? null;
  const periodEnd = subscription.items.data[0]?.current_period_end;
  await db.setStripeCustomerId(user.id, customerId);
  await db.upsertBillingSubscription({
    userId: user.id,
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscription.id,
    stripePriceId: priceId,
    status: normalizeSubscriptionStatus(subscription.status),
    cancelAtPeriodEnd: subscription.cancel_at_period_end,
    pausedBehavior: subscription.pause_collection?.behavior ?? null,
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : null,
  });
}

async function syncInvoiceSubscription(
  stripe: Stripe,
  invoice: Stripe.Invoice,
) {
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!subscriptionId) return;
  // Read the current subscription, not a potentially stale expanded snapshot.
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  await syncStripeSubscription(subscription);
  return subscription;
}

export function isStripeSubscriptionEvent(eventType: string) {
  return new Set([
    "customer.subscription.created",
    "customer.subscription.updated",
    "customer.subscription.deleted",
    "customer.subscription.paused",
    "customer.subscription.resumed",
  ]).has(eventType);
}

/** Signatur-Fehler: Stripe wird es nie schaffen, dieses Event zu liefern — 400. */
export class StripeWebhookSignatureError extends Error {}

/** Verarbeitungs-Fehler (Stripe-API, DB): 500, damit Stripe erneut zustellt. */
export class StripeWebhookProcessingError extends Error {}

/**
 * Best-Effort-Dedup ERFOLGREICH verarbeiteter Stripe-Event-IDs.
 * Ehrlich: In-Memory pro Instanz — übersteht keinen Neustart und kennt
 * Nachbar-Instanzen nicht. Stripe-Events sind als Upsert idempotent
 * entworfen; das hier reduziert nur nutzlose Doppelarbeit.
 */
const MAX_SEEN_EVENT_IDS = 500;
const seenEventIds = new Set<string>();
const processingEventIds = new Set<string>();
function markEventSeen(id: string): boolean {
  if (seenEventIds.has(id)) return false;
  seenEventIds.add(id);
  if (seenEventIds.size > MAX_SEEN_EVENT_IDS) {
    const oldest = seenEventIds.values().next().value;
    if (oldest) seenEventIds.delete(oldest);
  }
  return true;
}

/** Ereignisse, die eine Guthaben-Buchung ausloesen koennen. */
export function isCheckoutBookingEvent(eventType: string): boolean {
  return (
    eventType === "checkout.session.completed" ||
    eventType === "checkout.session.async_payment_succeeded"
  );
}

/**
 * Bucht Guthaben aus einem Checkout-Ereignis.
 *
 * Regeln:
 *  - Die Customer-ID wird auch ohne Buchung verknuepft (Zahlung ist ein Beleg
 *    fuer die Zuordnung).
 *  - Tokens stammen aus der kanonischen Preis-Konfiguration; Metadaten allein
 *    bestimmen nie die Menge (siehe lib/entitlement-logic.ts).
 *  - Nur ein *wiederholbarer* Fehler (z. B. Datenbank weg) wirft, damit Stripe
 *    erneut zustellt. Eine inhaltliche Ablehnung (Waehrung falsch, Betrag 0,
 *    Abo mit Paket) ist kein Retry-Fall und wird protokolliert.
 */
async function bookCheckoutEvent(event: Stripe.Event): Promise<void> {
  const session = event.data.object as Stripe.Checkout.Session;

  // Gast-Kauf zuerst: ohne Konto gaebe es fuer die Buchung keinen Empfaenger.
  // Die Zuordnung laeuft ueber die von Stripe erhobene Adresse; danach traegt
  // die Session die openId, und die Freischaltung findet ihr Konto.
  // Keep failed provisioning retryable through the webhook ledger.
  if (!event.livemode && session.metadata?.businessUnit === "ai-influenza-team") return;
  const guest = await provisionGuestAccountAfterPurchase(session);
  const guestOpenId = guest.handled ? guest.openId : null;
  const guestUserId = guest.handled ? guest.userId : null;

  const rawUserId = Number(session.client_reference_id ?? session.metadata?.cyberSarahUserId);
  const userId = Number.isSafeInteger(rawUserId) && rawUserId > 0 ? rawUserId : guestUserId ?? Number.NaN;
  const customerId =
    typeof session.customer === "string" ? session.customer : session.customer?.id;
  if (Number.isSafeInteger(userId) && userId > 0 && customerId) {
    await db.setStripeCustomerId(userId, customerId);
  }
  const sessionMetadata = {
    ...(session.metadata ?? {}),
    ...(guestOpenId ? { userOpenId: guestOpenId } : {}),
  } as Record<string, string | undefined>;

  const provision = await provisionCheckoutEntitlement({
    id: session.id,
    mode: session.mode,
    paymentStatus: session.payment_status,
    amountTotal: session.amount_total,
    currency: session.currency,
    paymentIntent:
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id ?? null,
    customerId,
    subscriptionId:
      typeof session.subscription === "string" ? session.subscription : session.subscription?.id ?? null,
    userId: Number.isSafeInteger(userId) && userId > 0 ? userId : null,
    clientReferenceId: session.client_reference_id ?? null,
    metadata: sessionMetadata,
  });

  const label = `Checkout ${session.id ?? "ohne ID"} (${event.type})`;
  if (provision.kind === "none") {
    console.info(`[Stripe] ${label}: ${provision.reason}`);
    return;
  }
  if (provision.applied && provision.duplicate) {
    console.info(`[Stripe] ${label}: ${provision.reason}`);
    return;
  }
  if (provision.applied) {
    // Abgeschlossener Checkout als Conversion-Event: Grundlage der KPI-Auswertung.
    const persona = event.livemode === true && hasPaidAiInfluenzaGuestCheckout(session)
      ? personaCheckoutAttribution(session.metadata?.persona, session.metadata?.packageId) : null;
    await recordConversionEvent({
      eventType: CONVERSION_EVENT_TYPES.checkoutCompleted,
      orderKey: `checkout_completed:${session.id ?? event.id ?? "unbekannt"}`,
      amountCents: session.amount_total ?? 0,
      payload: {
        mode: session.mode ?? null,
        guest: session.metadata?.guest === "1",
        packageId: session.metadata?.packageId ?? null,
        plan: provision.kind === "plan" ? provision.plan : null,
        ...(persona ? { persona, personaPaidVerified: true } : {}),
      },
    });
    console.info(
      `[Stripe] ${label}: ${provision.kind === "credits" ? `${provision.tokens} Tokens gebucht` : `Plan ${provision.plan}`} — ${provision.reason}`,
    );
    return;
  }
  if (provision.retryable) {
    // Datenbank/Infrastruktur: Stripe soll erneut zustellen.
    throw new StripeWebhookProcessingError(`Checkout-Freischaltung nicht angewandt: ${provision.reason}`);
  }
  console.warn(`[Stripe] ${label}: nicht gebucht — ${provision.reason}`);
}

/**
 * Erstattung eines Stripe-Charge auf das Guthaben zurueckbuchen.
 *
 * Nur Einmalzahlungen mit Guthaben-Bezug: die Buchung wird ueber die
 * payment_intent im Ledger gefunden. Abo-Erstattungen haben dort keine
 * Gutschrift und bleiben unberuehrt. Fehlt die Datenbank, wirft der Aufruf,
 * damit Stripe erneut zustellt statt die Gegenbuchung zu verlieren.
 */
async function refundChargeCredits(event: Stripe.Event): Promise<void> {
  const charge = event.data.object as Stripe.Charge;
  const paymentIntent =
    typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id ?? null;
  if (!paymentIntent) {
    console.info(`[Stripe] Erstattung ${charge.id ?? "ohne ID"}: keine payment_intent, nichts zu buchen.`);
    return;
  }
  try {
    const result = await refundCreditsForCharge({
      chargeId: charge.id ?? `unbekannt-${event.id ?? Date.now()}`,
      paymentIntent,
      paidCents: charge.amount ?? 0,
      refundedCents: charge.amount_refunded ?? charge.amount ?? 0,
    });
    const label = `Erstattung ${charge.id ?? "ohne ID"}`;
    if (result.booked) {
      console.info(`[Stripe] ${label}: ${result.reason}`);
      return;
    }
    console.info(`[Stripe] ${label}: ${result.reason}`);
  } catch (error) {
    throw new StripeWebhookProcessingError(
      `Erstattung nicht gebucht: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export async function processStripeWebhook(
  payload: Buffer,
  signature: string | undefined,
  deps?: {
    sendAlert?: (message: string) => Promise<unknown>;
    markEventSeen?: (id: string) => boolean;
    stripe?: Stripe;
  },
) {
  const stripe = deps?.stripe ?? assertLiveStripeConfiguration();
  if (!signature) {
    markRevenueWebhookFailure("stripe","signature_missing");
    throw new StripeWebhookSignatureError("Stripe-Signatur fehlt.");
  }
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      payload,
      signature,
      requiredEnvironment("STRIPE_WEBHOOK_SECRET"),
    );
  } catch (error) {
    markRevenueWebhookFailure("stripe","signature_invalid");
    throw new StripeWebhookSignatureError(
      error instanceof Error ? error.message : "Signaturprüfung fehlgeschlagen.",
    );
  }

  if (event.livemode !== (getStripeMode() === "live")) {
    throw new StripeWebhookSignatureError("Stripe-Event und Servermodus stimmen nicht überein.");
  }
  const seen = deps?.markEventSeen ?? markEventSeen;
  // Sprint 25 — dauerhafte Idempotenz zuerst: Postgres-Beleg je Event-ID.
  // Keine produktive Verarbeitung ohne dauerhaften Claim: Stripe soll erneut zustellen.
  let ledgerActive = false;
  if (event.id && !deps?.markEventSeen) {
    try {
      const claim = await claimStripeWebhookEvent({
        eventId: event.id,
        type: event.type,
        aggregateKey: isSuccessfulInvoicePaymentEvent(event.type) ? null : webhookAggregateKey({
          type: isSuccessfulInvoicePaymentEvent(event.type) ? "invoice.paid" : event.type,
          object: (event.data?.object ?? {}) as unknown as Record<string, unknown>,
        }),
        createdAtMs: typeof event.created === "number" ? event.created * 1000 : null,
      });
      ledgerActive = claim.available;
      if (!ledgerActive) {
        throw new StripeWebhookProcessingError("Stripe-Idempotenz-Beleg nicht verfügbar; erneut zustellen.");
      }
      if (claim.available) {
        if (claim.decision === "duplicate_skip") {
          return { received: true, eventType: event.type, duplicate: true as const };
        }
        if (claim.decision === "concurrent_retry") {
          throw new StripeWebhookProcessingError("Stripe-Event wird bereits verarbeitet; erneut zustellen.");
        }
        if (claim.decision === "stale_out_of_order") {
          // Aelteres Event zu einem bereits neueren Zustand: nichts ueberschreiben.
          await completeStripeWebhookEvent(event.id, "stale_out_of_order");
          return { received: true, eventType: event.type, duplicate: true as const };
        }
      }
    } catch (ledgerError) {
      if (ledgerError instanceof StripeWebhookProcessingError) throw ledgerError;
      markRevenueWebhookFailure("stripe", "processing", event.type);
      throw new StripeWebhookProcessingError("Stripe-Idempotenz-Beleg nicht schreibbar; erneut zustellen.");
    }
  }
  // A failed delivery must NEVER be acknowledged as processed. Check only
  // committed in-memory IDs here; mark after all required side effects finish.
  if (!ledgerActive && event.id && !deps?.markEventSeen && seenEventIds.has(event.id)) {
    return { received: true, eventType: event.type, duplicate: true as const };
  }
  if (event.id && processingEventIds.has(event.id)) {
    throw new StripeWebhookProcessingError("Stripe-Event wird bereits verarbeitet; erneut zustellen.");
  }
  if (event.id) processingEventIds.add(event.id);
  try {
    if (isStripeSubscriptionEvent(event.type)) {
      await syncStripeSubscription(event.data.object as Stripe.Subscription);
    }
    if (
      isSuccessfulInvoicePaymentEvent(event.type) ||
      event.type === "invoice.payment_failed"
    ) {
      const invoice=event.data.object as Stripe.Invoice;
      const currentSubscription = await syncInvoiceSubscription(stripe, invoice);
      const metadata = invoice.parent?.subscription_details?.metadata;
      const starterOrderId = metadata?.businessUnit === "ai-influenza-team" && metadata.packageId === "starter" ? metadata.orderId : null;
      const successful = isSuccessfulInvoicePaymentEvent(event.type);
      const charge = starterOrderId && successful && invoice.status === "paid" && invoice.amount_paid > 0 && invoice.currency === "eur"
        ? await verifiedInvoiceCharge(stripe, invoice) : undefined;
      if (event.livemode && charge && metadata?.visit_id) {
        await sprintPayment(invoice, charge);
        await sprintRefunds(stripe, charge);
      }
      // Preserve the established paths for unrelated products; Starter fulfillment
      // requires a captured, non-refunded Stripe payment.
      const previous = !successful || !starterOrderId || (charge && charge.amount_refunded === 0)
        ? await recordAiInfluenzaInvoice(invoice, currentSubscription) : null;
      if (successful) {
        if (starterOrderId && charge && charge.amount_refunded === 0 && invoice.livemode && currentSubscription?.status === "active" &&
            (typeof currentSubscription.latest_invoice === "string" ? currentSubscription.latest_invoice : currentSubscription.latest_invoice?.id) === invoice.id &&
            !previous?.deliveryQueued) {
          throw new StripeWebhookProcessingError("Starter-Auftrag noch nicht verfügbar; erneut zustellen.");
        }
        await recordServiceInvoice(stripe, invoice, starterOrderId && currentSubscription ? {
          orderId: starterOrderId, subscriptionId: currentSubscription.id,
          email: invoice.customer_email, firstDeliveryQueued: previous?.deliveryQueued === true,
          canceledAt: currentSubscription.canceled_at ? new Date(currentSubscription.canceled_at * 1000) : undefined,
        } : undefined, charge);
      }
    }
    // Checkout-Ereignisse mit Guthaben-Bezug: sofortige Zahlung (completed)
    // und verzoegerte Zahlarten (async_payment_succeeded). Beide laufen durch
    // denselben Pfad und denselben Idempotenz-Schluessel, damit eine zweite
    // Zustellung nichts doppelt bucht. Fehlgeschlagene verzoegerte Zahlungen
    // buchen bewusst nichts.
    if (isCheckoutBookingEvent(event.type)) {
      if (event.livemode) await checkoutStart(event.data.object as Stripe.Checkout.Session);
      await bookCheckoutEvent(event);
    }
    // Rueckzahlung: gehoert das Geld zu einem Guthaben-Kauf, wird der Anteil
    // wieder entzogen. Kein Retry-Sturm bei inhaltlichen Faellen, aber ein
    // Fehler bei fehlender Datenbank.
    if (event.type === "charge.refunded") {
      await refundChargeCredits(event);
      await recordServiceRefund(event.data.object as Stripe.Charge);
      if (event.livemode) await sprintRefunds(stripe, event.data.object as Stripe.Charge);
    }
    if (event.livemode && event.type === "refund.updated") {
      const refund = event.data.object;
      const chargeId = typeof refund.charge === "string" ? refund.charge : refund.charge?.id;
      if (chargeId) await recordConfirmedRefund(refund, chargeId);
    }
    // Umsatzkritische Events verdienen einen Ops-Alert — ehrlich, ohne Panic:
    // payment_failed heißt nicht sofort Kündigung, subscription.deleted schon.
    if (event.type === "invoice.payment_failed") {
      await deps?.sendAlert?.(
        `Stripe: Zahlung fehlgeschlagen (${event.id ?? "ohne ID"}). Abrechnungs-Sync wurde ausgeführt.`,
      );
    }
    if (event.type === "customer.subscription.deleted") {
      const subscription = event.data.object as Stripe.Subscription;
      if (subscription.metadata?.businessUnit === "ai-influenza-team")
        await recordServiceCancellation(subscription, new Date((subscription.canceled_at ?? event.created) * 1000));
      await deps?.sendAlert?.(
        `Stripe: Abonnement gekündigt (${event.id ?? "ohne ID"}). Nutzer-Stufe wurde per Sync herabgesetzt.`,
      );
    }
  } catch (error) {
    markRevenueWebhookFailure("stripe","processing",event.type);
    if (ledgerActive && event.id) {
      await failStripeWebhookEvent(event.id, error instanceof StripeWebhookProcessingError ? error.message : "Webhook-Verarbeitung fehlgeschlagen.");
    }
    throw new StripeWebhookProcessingError(
      error instanceof StripeWebhookProcessingError ? error.message : "Webhook-Verarbeitung fehlgeschlagen.",
    );
  } finally {
    if (event.id) processingEventIds.delete(event.id);
  }
  if (ledgerActive && event.id) {
    await completeStripeWebhookEvent(event.id);
  }
  const firstDelivery = ledgerActive ? true : event.id ? seen(event.id) : true;
  markRevenueWebhookSuccess("stripe",event.type);
  return { received: true, eventType: event.type, duplicate: !firstDelivery };
}

export type BillingUser = {
  id: number;
  email: string | null;
  name: string | null;
  stripeCustomerId: string | null;
  role?: string | null;
};

/** Preis-ID einer Stufe: konfiguriert, sonst Fallback-Aufloesung. */
export async function resolveTierPriceId(stripe: StripePriceApi, tier: SubscriptionTier): Promise<string> {
  const configured = tierPriceId(tier, process.env as Record<string, string | undefined>);
  if (configured) {
    const suffix = tier.toUpperCase();
    const price = assertCheckoutPrice(await stripe.prices.retrieve(configured), {
      id: configured,
      amountCents: optionalExpectedCents(`STRIPE_PRICE_AMOUNT_CENTS_${suffix}`),
      productId: process.env[`STRIPE_PRODUCT_ID_${suffix}`]?.trim() || undefined,
      lookupKey: process.env[`STRIPE_PRICE_LOOKUP_KEY_${suffix}`]?.trim() || undefined,
      type: "recurring",
      currency: "eur",
    });
    return price.id;
  }
  // Fallback nur fuer den Legacy-Ein-Tarif-Modus (STRIPE_PRICE_ID).
  if (tier === "lite") return resolveSubscriptionPriceId(stripe);
  throw new Error(
    `Für die Stufe "${tier}" ist keine Preis-ID konfiguriert (STRIPE_PRICE_ID_${tier.toUpperCase()} fehlt).`,
  );
}

/** Checkout fuer eine konkrete Stufe (Lite/Pro/Expert). */
export async function createTierCheckoutSession(user: BillingUser, tier: SubscriptionTier) {
  const stripe = assertLiveStripeConfiguration();
  const price = await resolveTierPriceId(stripe, tier);
  const cached = await db.getBillingSubscriptionForUser(user.id);
  if (cached && !canStartNewAccountSubscription(cached.status) &&
      (!user.stripeCustomerId || cached.stripeCustomerId !== user.stripeCustomerId ||
        !cached.stripeSubscriptionId.startsWith("sub_"))) {
    throw new Error("Ein bestehendes Konto-Abonnement muss zuerst über seinen Abrechnungskanal verwaltet werden.");
  }

  if (user.stripeCustomerId) {
    const known = await stripe.subscriptions.list({ customer: user.stripeCustomerId, status: "all", limit: 100 });
    if (known.has_more || known.data.some(subscriptionBlocksAccountCheckout)) {
      throw new Error("Für dieses Konto gibt es bereits ein Abo oder eine offene Zahlung. Bitte im Kundenportal verwalten.");
    }
  }

  const customerId =
    user.stripeCustomerId ||
    (
      await stripe.customers.create({
        email: user.email ?? undefined,
        name: user.name ?? undefined,
        metadata: { cyberSarahUserId: String(user.id) },
      }, { idempotencyKey: `cybersarah-account-customer-${user.id}` })
    ).id;
  if (!user.stripeCustomerId) await db.setStripeCustomerId(user.id, customerId);

  const open = await stripe.checkout.sessions.list({ customer: customerId, status: "open", limit: 100 });
  if (open.has_more) throw new Error("Offene Zahlvorgänge können nicht eindeutig geprüft werden.");
  const accountSessions = open.data.filter((session) => session.mode === "subscription" &&
    session.metadata?.source === "cybersarah-control-center" && !isAiInfluenzaSubscription(session.metadata));
  if (accountSessions.length) {
    const existing = accountSessions.length === 1 ? accountSessions[0] : null;
    if (existing?.client_reference_id === String(user.id) && existing.metadata?.tier === tier && existing.url) {
      return { url: existing.url, sessionId: existing.id, tier };
    }
    throw new Error("Es gibt bereits einen offenen Konto-Checkout. Bitte diesen zuerst beenden.");
  }
  const baseUrl = getAppBaseUrl();
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    client_reference_id: String(user.id),
    line_items: [{ price, quantity: 1 }],
    success_url: `${baseUrl}/account?checkout=success&tier=${tier}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}/account?checkout=cancelled&tier=${tier}`,
    allow_promotion_codes: false,
    subscription_data: {
      metadata: {
        cyberSarahUserId: String(user.id),
        source: "cybersarah-control-center",
        tier,
      },
    },
    metadata: {
      cyberSarahUserId: String(user.id),
      source: "cybersarah-control-center",
      tier,
    },
  }, { idempotencyKey: `cybersarah-account-checkout-${customerId}-${Math.floor(Date.now() / 60000)}` });
  if (!session.url) throw new Error("Stripe hat keine Checkout-URL zurückgegeben.");
  return { url: session.url, sessionId: session.id, tier };
}

/** Checkout for AI Influenza Team service packages. Uses the existing Stripe customer and webhook path. */
export async function createAiInfluenzaPackageCheckoutSession(
  user:BillingUser,
  packageId:AiInfluenzaPackageId,
  orderId:string,
){
  const bookingBlock=aiInfluenzaBookingBlockReason(packageId);
  if(bookingBlock)throw new Error(bookingBlock);
  const stripe=assertLiveStripeConfiguration();
  const lineItem=buildAiInfluenzaStripeLineItem(packageId,process.env as Record<string,string|undefined>);
  if("price" in lineItem&&lineItem.price){
    const offer=AI_INFLUENZA_PACKAGES[packageId];
    assertCheckoutPrice(await stripe.prices.retrieve(lineItem.price),{
      id:lineItem.price,
      amountCents:offer.monthlyPriceCents,
      currency:offer.currency,
      productId:process.env[`STRIPE_AI_INFLUENZA_PRODUCT_ID_${packageId.toUpperCase()}`]?.trim()||undefined,
      lookupKey:process.env[`STRIPE_AI_INFLUENZA_LOOKUP_KEY_${packageId.toUpperCase()}`]?.trim()||undefined,
      type:"recurring",
      recurringInterval:"month",
      recurringIntervalCount:1,
      recurringUsageType:"licensed",
    });
  }
  const customerId=user.stripeCustomerId||(
    await stripe.customers.create({
      email:user.email??undefined,
      name:user.name??undefined,
      metadata:{cyberSarahUserId:String(user.id)},
    })
  ).id;
  if(!user.stripeCustomerId)await db.setStripeCustomerId(user.id,customerId);
  const baseUrl=getAppBaseUrl();
  const metadata={
    cyberSarahUserId:String(user.id),
    source:"cybersarah-control-center",
    businessUnit:"ai-influenza-team",
    packageId,
    orderId,
  };
  const session=await stripe.checkout.sessions.create({
    mode:"subscription",
    customer:customerId,
    client_reference_id:String(user.id),
    line_items:[lineItem],
    success_url:`${baseUrl}/ai-influenza-team?checkout=success&order=${encodeURIComponent(orderId)}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url:`${baseUrl}/ai-influenza-team?checkout=cancelled&order=${encodeURIComponent(orderId)}`,
    allow_promotion_codes:false,
    subscription_data:{metadata},
    metadata,
  });
  if(!session.url)throw new Error("Stripe hat keine Checkout-URL zurückgegeben.");
  return {url:session.url,sessionId:session.id,packageId,orderId};
}


/**
 * Checkout OHNE Login (Gast-Kauf).
 *
 * Unterschied zur bestehenden Funktion: kein `customer`, kein `client_reference_id`
 * mit Nutzer-ID. Stripe legt den Kunden selbst an und erhebt die E-Mail auf der
 * Zahlungsseite. Damit faellt die Registrierung als Huerde vor dem Kauf weg —
 * der Grund, warum bisher kein einziger Checkout abgeschlossen wurde.
 *
 * Die Zuordnung passiert erst im Webhook ueber `metadata.guest` + Adresse
 * (siehe server/guest-checkout-service.ts).
 */
export async function createAiInfluenzaGuestCheckoutSession(input:{
  packageId:AiInfluenzaPackageId;
  orderId:string;
  visit?:string;
  email?:string|null;
  persona?: AiPersonaId | null;
}){
  const bookingBlock=aiInfluenzaBookingBlockReason(input.packageId);
  if(bookingBlock)throw new Error(bookingBlock);
  const stripe=assertLiveStripeConfiguration();
  const baseUrl=getAppBaseUrl();
  const lineItem = buildAiInfluenzaStripeLineItem(input.packageId, process.env);
  if ("price" in lineItem && lineItem.price) {
    const offer = AI_INFLUENZA_PACKAGES[input.packageId];
    assertCheckoutPrice(await stripe.prices.retrieve(lineItem.price), {
      id: lineItem.price,
      amountCents: offer.monthlyPriceCents,
      currency: offer.currency,
      productId: process.env[`STRIPE_AI_INFLUENZA_PRODUCT_ID_${input.packageId.toUpperCase()}`]?.trim() || undefined,
      lookupKey: process.env[`STRIPE_AI_INFLUENZA_LOOKUP_KEY_${input.packageId.toUpperCase()}`]?.trim() || undefined,
      type: "recurring",
      recurringInterval: "month",
      recurringIntervalCount: 1,
      recurringUsageType: "licensed",
    });
  }
  const metadata=buildGuestCheckoutMetadata({
    packageId:input.packageId,
    orderId:input.orderId,
  });
  const persona = personaCheckoutAttribution(input.persona, input.packageId);
  if (persona) metadata.persona = persona;
  const touch = input.packageId === "starter" ? await attribution(input.visit) : undefined;
  if (touch) Object.assign(metadata, touch);
  const prefilledEmail=(input.email??"").trim().toLowerCase();
  const session=await stripe.checkout.sessions.create({
    mode:"subscription",
    // Bewusst kein `customer`: Stripe legt ihn an und fragt die Adresse ab.
    ...(prefilledEmail?{customer_email:prefilledEmail}:{}),
    client_reference_id:input.orderId,
    line_items:[lineItem],
    success_url:`${baseUrl}/ai-influenza-danke?order=${encodeURIComponent(input.orderId)}&guest=1&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url:`${baseUrl}/ai-influenza?checkout=cancelled`,
    allow_promotion_codes:false,
    subscription_data:{metadata},
    metadata,
  });
  if(!session.url)throw new Error("Stripe hat keine Checkout-URL zurückgegeben.");
  if (touch) await checkoutStart(session);
  return {url:session.url,sessionId:session.id,packageId:input.packageId,orderId:input.orderId,guest:true as const};
}

/**
 * Einmal-Checkout für ein Token-Paket (`mode: "payment"`).
 *
 * Zweck: Guthaben auch über Stripe verkaufen, nicht nur über Google Play.
 * Die Token-Menge kommt aus lib/pricing-config.ts — nicht aus dem Aufrufer,
 * damit Webhook und Anzeige dieselbe Zahl sehen.
 *
 * `client_reference_id` trägt die openId (Guthaben hängt an der openId);
 * zusätzlich steht sie in den Metadaten, falls ein Konto sie später ändert.
 */
export async function createTokenPackageCheckoutSession(user: BillingUser & { openId: string }, packId: string) {
  const pack = findCreditPack(packId);
  if (!pack) throw new Error(`Unbekanntes Token-Paket "${packId}".`);
  const priceId = stripePriceIdFor(pack);
  if (!priceId)
    throw new Error(
      `Für das Paket "${pack.id}" ist keine Stripe-Preis-ID konfiguriert (${pack.stripePriceEnv} fehlt).`,
    );

  const stripe = assertLiveStripeConfiguration();
  assertCheckoutPrice(await stripe.prices.retrieve(priceId), {
    id: priceId,
    amountCents: Math.round(pack.priceEur * 100),
    currency: "eur",
    type: "one_time",
  });
  const customerId =
    user.stripeCustomerId ||
    (
      await stripe.customers.create({
        email: user.email ?? undefined,
        name: user.name ?? undefined,
        metadata: { cyberSarahUserId: String(user.id), userOpenId: user.openId },
      })
    ).id;
  if (!user.stripeCustomerId) await db.setStripeCustomerId(user.id, customerId);

  const baseUrl = getAppBaseUrl();
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer: customerId,
    client_reference_id: user.openId,
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${baseUrl}/account?checkout=success&pack=${pack.id}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}/account?checkout=cancelled&pack=${pack.id}`,
    allow_promotion_codes: false,
    metadata: {
      cyberSarahUserId: String(user.id),
      userOpenId: user.openId,
      creditPackageId: pack.id,
      tokens: String(pack.tokens),
      source: "cybersarah-control-center",
      kind: "credit_pack",
    },
    // Stripe kopiert Metadaten nicht automatisch in die Zahlung; für die
    // Nachvollziehbarkeit im Dashboard zusätzlich dort hinterlegen.
    payment_intent_data: {
      metadata: {
        cyberSarahUserId: String(user.id),
        creditPackageId: pack.id,
        tokens: String(pack.tokens),
      },
    },
  });
  if (!session.url) throw new Error("Stripe hat keine Checkout-URL zurückgegeben.");
  return { url: session.url, sessionId: session.id, packId: pack.id, tokens: pack.tokens, priceEur: pack.priceEur };
}

/** Kündigung zum Periodenende (benutzerfreundlich, jederzeit widerrufbar). */
export async function cancelUserSubscription(user: BillingUser) {
  const stripe = assertLiveStripeConfiguration();
  const subscription = await db.getBillingSubscriptionForUser(user.id);
  if (!subscription || !subscription.stripeSubscriptionId) {
    throw new Error("Für dieses Konto existiert kein aktives Abonnement.");
  }
  if (!user.stripeCustomerId || subscription.stripeCustomerId !== user.stripeCustomerId) {
    throw new Error("Dieses Konto-Abonnement konnte dir nicht eindeutig zugeordnet werden.");
  }
  const remote = await stripe.subscriptions.retrieve(subscription.stripeSubscriptionId);
  const customer = typeof remote.customer === "string" ? remote.customer : remote.customer.id;
  const ownerId = remote.metadata?.cyberSarahUserId;
  if (customer !== user.stripeCustomerId || (ownerId && ownerId !== String(user.id)) ||
      isAiInfluenzaSubscription(remote.metadata)) {
    throw new Error("Kein eindeutig zugeordnetes CyberSarah-Konto-Abonnement.");
  }
  if (canStartNewAccountSubscription(remote.status)) {
    return { canceled: true, alreadyCanceled: true, cancelAtPeriodEnd: remote.cancel_at_period_end };
  }
  const updated = await stripe.subscriptions.update(subscription.stripeSubscriptionId, { cancel_at_period_end: true });
  const periodEnd = updated.items.data[0]?.current_period_end;
  await db.upsertBillingSubscription({
    userId: subscription.userId,
    stripeCustomerId: subscription.stripeCustomerId,
    stripeSubscriptionId: subscription.stripeSubscriptionId,
    stripePriceId: subscriptionPriceId(updated) ?? subscription.stripePriceId,
    status: normalizeSubscriptionStatus(updated.status),
    cancelAtPeriodEnd: updated.cancel_at_period_end,
    pausedBehavior: updated.pause_collection?.behavior ?? null,
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : subscription.currentPeriodEnd ?? null,
  });
  return { canceled: updated.cancel_at_period_end, alreadyCanceled: false, cancelAtPeriodEnd: updated.cancel_at_period_end };
}

/** Rechnungshistorie aus Stripe (letzte 24 Rechnungen). */
export async function listUserInvoices(user: BillingUser) {
  const stripe = assertLiveStripeConfiguration();
  if (!user.stripeCustomerId) return { invoices: [] };
  const result = await stripe.invoices.list({
    customer: user.stripeCustomerId,
    limit: 24,
  });
  return {
    invoices: result.data
      .filter((invoice) => invoice.status === "paid" || invoice.status === "open" || invoice.status === "void")
      .map((invoice) => ({
        id: invoice.id,
        number: invoice.number ?? null,
        status: invoice.status,
        amountTotal: invoice.total,
        currency: invoice.currency ?? "eur",
        created: invoice.created ? new Date(invoice.created * 1000).toISOString() : null,
        hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
        invoicePdf: invoice.invoice_pdf ?? null,
      })),
  };
}

/** Abrechnungsstatus inkl. Stufe und Entitlements (Server-Enforcement-Datenbasis). */
export async function getBillingOverview(user: BillingUser) {
  const subscription = await db.getBillingSubscriptionForUser(user.id);
  const env = process.env as Record<string, string | undefined>;
  const adminGranted = user.role === "admin";
  const tier = adminGranted
    ? "expert"
    : subscription?.stripePriceId
      ? tierFromPriceId(subscription.stripePriceId, env)
      : "lite";

  // Sprint 26: Tarif und Zugriff duerfen sich nicht widersprechen.
  const lifecycle = subscription
    ? readSubscriptionLifecycle({
        status: subscription.status,
        cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
        currentPeriodEnd: subscription.currentPeriodEnd,
        pausedBehavior: (subscription as { pausedBehavior?: string | null }).pausedBehavior ?? null,
      })
    : null;
  return {
    subscription: subscription ?? null,
    customerConfigured: Boolean(user.stripeCustomerId),
    adminGranted,
    tier,
    tierLabel: tier === "expert" ? "Expert" : tier === "pro" ? "Pro" : "Lite",
    /** Tarif ist gebucht, aber der Zugriff kann ruhen (kuendigt/pausiert/offen). */
    tierActive: adminGranted || Boolean(lifecycle?.entitled),
    lifecycle,
    entitlements: adminGranted || lifecycle?.entitled ? entitlementsForRole(user.role, tier) : entitlementsForRole(user.role, "lite"),
    tierEntitlements: entitlementsForTier(tier),
  };
}

/** Upgrade/Downgrade-Entscheidung fuer den Router. */
export function evaluateRequestedTierChange(currentTier: SubscriptionTier, requested: string) {
  if (!isSubscriptionTier(requested)) {
    throw new Error("Unbekannte Tarifstufe — erlaubt sind lite, pro und expert.");
  }
  const decision = evaluateTierChange(currentTier, requested);
  return { requested, ...decision };
}

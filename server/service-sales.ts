import { and, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { growthPilots, salesMailOutbox, serviceSalesReceipts, starterServiceCosts } from "../drizzle/schema";
import { AI_INFLUENZA_GROWTH_PILOT } from "../lib/ai-influenza-team-logic";
import { canAdvanceGrowthPilot, calculateServiceContribution, salesBasisPoints } from "../lib/service-sales-logic";
import { verifiedSalesTotals } from "../lib/revenue-cockpit-logic";
import { getDb } from "./db";

export async function salesDb() {
  const db = await getDb();
  if (!db) throw new Error("Verkaufsdatenbank nicht verfügbar.");
  return db;
}

type SalesDb = Awaited<ReturnType<typeof salesDb>>;
type SalesWriter = Pick<SalesDb, "insert">;
type Pilot = typeof growthPilots.$inferSelect;
const pilotPrice = AI_INFLUENZA_GROWTH_PILOT.priceCents;
const stripeId = (object: { id: string } | string | null | undefined) =>
  typeof object === "string" ? object : object?.id ?? null;

export async function queueSalesMail(db: SalesWriter, input: typeof salesMailOutbox.$inferInsert) {
  await db.insert(salesMailOutbox).values(input).onConflictDoNothing();
}

export async function advanceGrowthPilot(id: number, status: string, evidence?: string) {
  const db = await salesDb();
  return db.transaction(async tx => {
    const [pilot] = await tx.select().from(growthPilots).where(eq(growthPilots.id, id)).for("update");
    if (!pilot || !canAdvanceGrowthPilot(pilot.status, status)) throw new Error("Ungültiger Statusübergang.");
    if (status === "accepted" && (!evidence || pilot.deliveryMinutes === null ||
        pilot.deliveryCostCents === null || pilot.toolCostCents === null)) {
      throw new Error("Abnahmenachweis und vollständiger Lieferaufwand sind erforderlich.");
    }
    if (status === "in_delivery") {
      const [receipt] = await tx.select().from(serviceSalesReceipts)
        .where(eq(serviceSalesReceipts.pilotId, id)).for("update");
      if (!receipt || receipt.refundedCents > 0) throw new Error("Zahlung fehlt oder wurde erstattet.");
    }
    const now = new Date();
    const [updated] = await tx.update(growthPilots).set({
      status, updatedAt: now,
      ...(status === "accepted" ? { acceptedAt: now, acceptanceEvidence: evidence } : {}),
    }).where(eq(growthPilots.id, id)).returning();
    if (!pilot.isTest && (status === "in_delivery" || status === "accepted")) {
      await queueSalesMail(tx, {
        key: `growth:${id}:${status}`, recipient: pilot.email,
        subject: status === "accepted" ? "CyberSarah Growth – Abnahme bestätigt" : "CyberSarah Growth – Lieferung gestartet",
        body: status === "accepted" ? "Die Abnahme Ihres Growth-Piloten wurde dokumentiert. Vielen Dank." :
          "Die Produktion Ihres Growth-Piloten hat begonnen. Ihr vereinbarter Lieferplan gilt.",
      });
    }
    return updated;
  });
}

export async function invoiceGrowthPilot(stripe: Stripe, mode: string, id: number) {
  const db = await salesDb();
  const pilot = await db.transaction(async tx => {
    const [row] = await tx.select().from(growthPilots).where(eq(growthPilots.id, id)).for("update");
    if (!row || row.isTest !== (mode === "test")) throw new Error("Pilot und Stripe-Modus stimmen nicht überein.");
    if (row.invoiceUrl) return row;
    if (row.status !== "proposal") throw new Error("Eine Rechnung erfordert ein bestätigtes Angebot.");
    const started = row.invoiceStartedAt ?? new Date();
    if (Date.now() - started.getTime() >= 23 * 60 * 60 * 1000)
      throw new Error("Rechnungsversuch abgelaufen. Stripe-Entwurf vor einem weiteren Versuch abgleichen.");
    await tx.update(growthPilots).set({ invoiceStartedAt: started }).where(eq(growthPilots.id, id));
    return row;
  });
  if (pilot.invoiceUrl) return pilot;
  const key = `cybersarah:growth:${pilot.isTest ? "test" : "live"}:${id}`;
  const options = (step: string) => ({ idempotencyKey: `${key}:${step}` });
  const customerId = pilot.stripeCustomerId ?? (await stripe.customers.create({
    email: pilot.email, name: pilot.company, metadata: { growthPilotId: String(id) },
  }, options("customer"))).id;
  await db.update(growthPilots).set({ stripeCustomerId: customerId }).where(eq(growthPilots.id, id));
  const invoiceId = pilot.stripeInvoiceId ?? (await stripe.invoices.create({
    customer: customerId, collection_method: "send_invoice", days_until_due: 14, auto_advance: false,
    pending_invoice_items_behavior: "exclude", metadata: { businessUnit: "cybersarah-growth-pilot", growthPilotId: String(id) },
  }, options("invoice"))).id;
  await db.update(growthPilots).set({ stripeInvoiceId: invoiceId }).where(eq(growthPilots.id, id));
  let invoice = await stripe.invoices.retrieve(invoiceId);
  if (invoice.status === "draft") {
    await stripe.invoiceItems.create({ customer: customerId, invoice: invoiceId, amount: pilotPrice, currency: "eur",
      description: "CyberSarah Growth – 30-Tage-Pilot" }, options("item"));
    invoice = await stripe.invoices.finalizeInvoice(invoiceId, { auto_advance: false }, options("finalize"));
  }
  const link = invoice.hosted_invoice_url;
  if (!link || !["open", "paid"].includes(invoice.status ?? "") || invoice.currency !== "eur" || invoice.total !== pilotPrice)
    throw new Error("Stripe-Rechnung nicht im erwarteten Zustand.");
  return db.transaction(async tx => {
    const [updated] = await tx.update(growthPilots).set({
      status: sql`case when ${growthPilots.status} = 'proposal' then 'invoiced' else ${growthPilots.status} end`,
      invoiceUrl: link, invoicePdf: invoice.invoice_pdf, updatedAt: new Date(),
    }).where(eq(growthPilots.id, id)).returning();
    if (!pilot.isTest) await queueSalesMail(tx, {
      key: `growth:${id}:invoice`, recipient: pilot.email,
      subject: "CyberSarah Growth – Ihre Einmalrechnung", body: `Ihre Rechnung und der PDF-Beleg: ${link}`,
    });
    return updated;
  });
}

export async function verifiedInvoiceCharge(stripe: Stripe, invoice: Stripe.Invoice) {
  const payments = await stripe.invoicePayments.list({ invoice: invoice.id, limit: 2, status: "paid" });
  if (payments.has_more || payments.data.length !== 1) return null;
  const payment = payments.data[0];
  const intentId = stripeId(payment.payment.payment_intent);
  const chargeId = stripeId(payment.payment.charge) ??
    (intentId ? stripeId((await stripe.paymentIntents.retrieve(intentId)).latest_charge) : null);
  if (!chargeId) return null;
  const charge = await stripe.charges.retrieve(chargeId, { expand: ["balance_transaction"] });
  if (!charge.paid || !charge.captured || charge.livemode !== invoice.livemode || charge.currency !== "eur" ||
      payment.amount_paid !== invoice.amount_paid || charge.amount_captured !== invoice.amount_paid) return null;
  return charge;
}

export async function recordServiceInvoice(stripe: Stripe, invoice: Stripe.Invoice, starter?: {
  orderId: string; subscriptionId: string; email: string | null; firstDeliveryQueued: boolean; canceledAt?: Date;
}, verifiedCharge?: Stripe.Charge | null) {
  const growth = invoice.metadata?.businessUnit === "cybersarah-growth-pilot";
  if ((!growth && !starter) || invoice.status !== "paid" || invoice.currency !== "eur" || invoice.amount_paid <= 0) return;
  const charge = verifiedCharge === undefined ? await verifiedInvoiceCharge(stripe, invoice) : verifiedCharge;
  if (!charge) return;
  const db = await salesDb();
  const paidAt = invoice.status_transitions.paid_at ? new Date(invoice.status_transitions.paid_at * 1000) : new Date();
  const balance = charge.balance_transaction;
  const feeCents = balance && typeof balance !== "string" && balance.currency === "eur" ? balance.fee : null;
  await db.transaction(async tx => {
    let pilot: Pilot | undefined;
    if (growth) {
      [pilot] = await tx.select().from(growthPilots).where(eq(growthPilots.stripeInvoiceId, invoice.id)).for("update");
      if (!pilot || pilot.isTest === invoice.livemode || invoice.amount_paid !== pilotPrice ||
          pilot.stripeCustomerId !== stripeId(invoice.customer)) throw new Error("Growth-Rechnung nicht zugeordnet.");
      if (["proposal", "invoiced"].includes(pilot.status)) {
        await tx.update(growthPilots).set({ status: "paid", updatedAt: new Date() }).where(eq(growthPilots.id, pilot.id));
      }
    }
    await tx.insert(serviceSalesReceipts).values({
      invoiceId: invoice.id, pilotId: pilot?.id, orderId: starter?.orderId, subscriptionId: starter?.subscriptionId,
      chargeId: charge.id, isTest: !invoice.livemode, grossCents: invoice.amount_paid, feeCents, refundedCents: charge.amount_refunded, paidAt, canceledAt: starter?.canceledAt,
    }).onConflictDoUpdate({ target: serviceSalesReceipts.invoiceId, set: {
      refundedCents: sql`greatest(${serviceSalesReceipts.refundedCents}, ${charge.amount_refunded})`,
      feeCents: sql`coalesce(${feeCents}::integer, ${serviceSalesReceipts.feeCents})`,
    } });
    const recipient = pilot?.email ?? starter?.email;
    if (!invoice.livemode || !recipient) return;
    if (starter?.firstDeliveryQueued) {
      await queueSalesMail(tx, { key: `starter:${starter.orderId}:confirmed`, recipient,
        subject: "CyberSarah Starter – Bestellung bestätigt", body: "Ihr monatliches Starter-Paket ist bestätigt." });
      await queueSalesMail(tx, { key: `starter:${starter.orderId}:delivery`, recipient,
        subject: "CyberSarah Starter – Lieferauftrag angelegt", body: "Die Aufgaben für Ihre erste Lieferung wurden angelegt." });
    }
    await queueSalesMail(tx, { key: `sales:${invoice.id}:paid`, recipient,
      subject: "CyberSarah – Zahlung eingegangen", body: "Ihre Zahlung wurde bestätigt. Vielen Dank." });
  });
}

export async function recordServiceRefund(charge: Stripe.Charge) {
  const db = await salesDb();
  await db.update(serviceSalesReceipts).set({
    refundedCents: sql`greatest(${serviceSalesReceipts.refundedCents}, ${charge.amount_refunded})`,
  }).where(and(eq(serviceSalesReceipts.chargeId, charge.id), eq(serviceSalesReceipts.isTest, !charge.livemode)));
}

export async function recordServiceCancellation(subscription: Stripe.Subscription, canceledAt: Date) {
  const db = await salesDb();
  await db.update(serviceSalesReceipts).set({ canceledAt }).where(and(
    eq(serviceSalesReceipts.subscriptionId, subscription.id), eq(serviceSalesReceipts.isTest, !subscription.livemode),
    isNull(serviceSalesReceipts.canceledAt),
  ));
}

export async function growthSalesEconomics(id: number) {
  const db = await salesDb();
  const [pilot] = await db.select().from(growthPilots).where(eq(growthPilots.id, id));
  if (!pilot || pilot.isTest) return null;
  const [receipt] = await db.select().from(serviceSalesReceipts).where(and(eq(serviceSalesReceipts.pilotId, id), eq(serviceSalesReceipts.isTest, false)));
  if (!receipt) return null;
  const feeBps = salesBasisPoints(process.env.SALES_STRIPE_ESTIMATED_FEE_BPS);
  const hourlyCents = configuredHourlyCost();
  const result = calculateServiceContribution({
    grossCents: receipt.grossCents, refundsCents: receipt.refundedCents,
    feesCents: receipt.feeCents ?? (feeBps === null ? null : Math.round(receipt.grossCents * feeBps / 10000)),
    productionCents: pilot.deliveryCostCents, toolsCents: pilot.toolCostCents, minutes: pilot.deliveryMinutes,
    hourlyCents,
    vatBps: salesBasisPoints(process.env.SALES_VAT_BPS), taxReserveBps: salesBasisPoints(process.env.SALES_INCOME_TAX_RESERVE_BPS),
  });
  return { ...result, feeSource: receipt.feeCents !== null ? "stripe" : feeBps !== null ? "estimate" : "unknown",
    grossCents: receipt.grossCents, refundedCents: receipt.refundedCents };
}

export async function serviceReceiptsSince(since: Date) {
  const db = await salesDb();
  return db.select().from(serviceSalesReceipts).where(and(eq(serviceSalesReceipts.isTest, false),
    gte(serviceSalesReceipts.paidAt, since))).orderBy(desc(serviceSalesReceipts.paidAt));
}

function configuredHourlyCost() {
  const hourly = process.env.SALES_HOURLY_COST_CENTS?.trim();
  return hourly && /^\d{1,8}$/.test(hourly) ? Number(hourly) : null;
}

export async function starterMonthEconomics(month: string) {
  const db = await salesDb();
  const start = new Date(`${month}-01T00:00:00Z`);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const receipts = await db.select().from(serviceSalesReceipts).where(and(eq(serviceSalesReceipts.isTest, false),
    sql`${serviceSalesReceipts.orderId} is not null`, gte(serviceSalesReceipts.paidAt, start), lt(serviceSalesReceipts.paidAt, end)));
  const costs = await db.select().from(starterServiceCosts).where(eq(starterServiceCosts.month, month));
  const orderIds = [...new Set(receipts.map(row => row.orderId).filter((value): value is string => value !== null))];
  const feeBps = salesBasisPoints(process.env.SALES_STRIPE_ESTIMATED_FEE_BPS);
  const orders = orderIds.map(orderId => {
    const own = receipts.filter(row => row.orderId === orderId);
    const cost = costs.find(row => row.orderId === orderId);
    const fees = own.map(row => row.feeCents ?? (feeBps === null ? null : Math.round(row.grossCents * feeBps / 10000)));
    const grossCents = own.reduce((total, row) => total + row.grossCents, 0);
    const refundsCents = own.reduce((total, row) => total + row.refundedCents, 0);
    return { orderId, grossCents, refundsCents, feeSource: own.every(row => row.feeCents !== null) ? "stripe" :
      feeBps === null ? "unknown" : "estimate", ...calculateServiceContribution({
        grossCents, refundsCents, feesCents: fees.some(fee => fee === null) ? null : fees.reduce<number>((total, fee) => total + (fee ?? 0), 0),
        productionCents: cost?.productionCents ?? null, toolsCents: cost?.toolCents ?? null, minutes: cost?.supportMinutes ?? null,
        hourlyCents: configuredHourlyCost(), vatBps: salesBasisPoints(process.env.SALES_VAT_BPS),
        taxReserveBps: salesBasisPoints(process.env.SALES_INCOME_TAX_RESERVE_BPS),
      }) };
  });
  const cancellations = await db.selectDistinct({ subscription: serviceSalesReceipts.subscriptionId })
    .from(serviceSalesReceipts).where(and(eq(serviceSalesReceipts.isTest, false),
      gte(serviceSalesReceipts.canceledAt, start), lt(serviceSalesReceipts.canceledAt, end)));
  return { month, orders, cancellations: cancellations.length };
}

/** Narrow aggregate only: live EUR card receipts, no customer or payment IDs returned. */
export async function serviceSalesCockpit(now = new Date()) {
  const db = await salesDb();
  const start = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [row] = await db.select({
    receipts: sql<string>`count(*)::text`,
    charges: sql<string>`count(distinct ${serviceSalesReceipts.chargeId})::text`,
    grossCents: sql<string>`coalesce(sum(${serviceSalesReceipts.grossCents}), 0)::text`,
    refundedCents: sql<string>`coalesce(sum(${serviceSalesReceipts.refundedCents}), 0)::text`,
  }).from(serviceSalesReceipts).where(and(
    eq(serviceSalesReceipts.isTest, false), gte(serviceSalesReceipts.paidAt, start),
    lt(serviceSalesReceipts.paidAt, now),
  ));
  return { totals: row ? verifiedSalesTotals(row) : null, asOf: now.toISOString() };
}

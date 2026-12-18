import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { growthPilots, salesMailOutbox, serviceSalesReceipts } from "../drizzle/schema";
import { advanceGrowthPilot, growthSalesEconomics, recordServiceInvoice, recordServiceRefund, salesDb } from "../server/service-sales";
import { recordSalesMailEvent } from "../server/sales-mail";

const enabled = process.env.CYBERSARAH_LOCAL_SALES_TEST === "1" &&
  new URL(process.env.DATABASE_URL ?? "postgres://invalid").hostname === "127.0.0.1";

describe.skipIf(!enabled)("sales lifecycle against isolated PostgreSQL", () => {
  it("reconciles one payment across retries, enforces delivery transitions and records a bounce", async () => {
    const db = await salesDb();
    const [pilot] = await db.insert(growthPilots).values({
      requestKey: "isolated-growth", email: "pilot@example.invalid", company: "Local Fixture",
      industry: "Research", leadSource: "mira", outreachChannel: "direct",
    }).returning();
    await expect(advanceGrowthPilot(pilot.id, "in_delivery")).rejects.toThrow("Statusübergang");
    await advanceGrowthPilot(pilot.id, "qualified");
    await advanceGrowthPilot(pilot.id, "proposal");
    await db.update(growthPilots).set({ status: "invoiced", stripeInvoiceId: "in_fixture", stripeCustomerId: "cus_fixture" })
      .where(eq(growthPilots.id, pilot.id));
    const charge = { id: "ch_fixture", paid: true, captured: true, livemode: true, currency: "eur", amount_captured: 99900,
      amount_refunded: 0, balance_transaction: { currency: "eur", fee: 1800 } } as Stripe.Charge;
    const invoice = { id: "in_fixture", status: "paid", currency: "eur", livemode: true, amount_paid: 99900, customer: "cus_fixture",
      status_transitions: { paid_at: 1797500000 }, metadata: { businessUnit: "cybersarah-growth-pilot" } } as unknown as Stripe.Invoice;
    const stripe = {
      invoicePayments: { list: async () => ({ has_more: false, data: [{ amount_paid: 99900, payment: { charge: charge.id } }] }) },
      charges: { retrieve: async () => charge },
    } as unknown as Stripe;
    await recordServiceInvoice(stripe, invoice);
    await recordServiceInvoice(stripe, invoice);
    expect(await db.select().from(serviceSalesReceipts)).toHaveLength(1);
    expect((await growthSalesEconomics(pilot.id))?.grossCents).toBe(99900);
    await advanceGrowthPilot(pilot.id, "in_delivery");
    await expect(advanceGrowthPilot(pilot.id, "accepted")).rejects.toThrow("Abnahmenachweis");
    await db.update(growthPilots).set({ deliveryMinutes: 90, deliveryCostCents: 500, toolCostCents: 200 })
      .where(eq(growthPilots.id, pilot.id));
    expect((await advanceGrowthPilot(pilot.id, "accepted", "local-acceptance")).status).toBe("accepted");
    await recordServiceRefund({ ...charge, amount_refunded: 900 });
    expect((await growthSalesEconomics(pilot.id))?.refundedCents).toBe(900);
    const mailKey = "sales:in_fixture:paid";
    await db.update(salesMailOutbox).set({ status: "sent", providerId: "mail_fixture" }).where(eq(salesMailOutbox.key, mailKey));
    await recordSalesMailEvent("svix-fixture", Buffer.from(JSON.stringify({ type: "email.bounced", data: { email_id: "mail_fixture" } })));
    const [mail] = await db.select().from(salesMailOutbox).where(eq(salesMailOutbox.key, mailKey));
    expect(mail.status).toBe("bounced");
  });
});

describe.skipIf(!enabled)("signed Starter webhooks against isolated PostgreSQL", () => {
  it("retries invoice-before-checkout, provisions one guest order, queues delivery and records cancellation", async () => {
    const { randomBytes } = await import("node:crypto");
    const { default: StripeClient } = await import("stripe");
    const { processStripeWebhook } = await import("../server/billing");
    const { revenueJobs, stripeWebhookEvents } = await import("../drizzle/schema");
    const { vi } = await import("vitest");
    const secret = randomBytes(32).toString("hex");
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", secret);
    vi.stubEnv("STRIPE_MODE", "live");
    vi.stubEnv("JWT_SECRET", randomBytes(32).toString("hex"));
    vi.stubEnv("VITE_APP_ID", "isolated-starter");
    vi.stubEnv("MAIL_PROVIDER", "");
    vi.stubEnv("RESEND_API_KEY", "");
    try {
      const stripe = new StripeClient("isolated-stripe-client");
      const metadata = { businessUnit: "ai-influenza-team", packageId: "starter", orderId: "guest-checkout-test-fixture", guest: "1" };
      const subscription = {
        id: "sub_StarterFixture123", livemode: true, status: "active", latest_invoice: "in_starter_fixture",
        metadata, cancel_at_period_end: false,
      } as unknown as Stripe.Subscription;
      const charge = { id: "ch_starter_fixture", paid: true, captured: true, livemode: true, currency: "eur", amount_captured: 29900,
        amount_refunded: 0, balance_transaction: { currency: "eur", fee: 525 } } as Stripe.Charge;
      vi.spyOn(stripe.subscriptions, "retrieve").mockResolvedValue(subscription as Stripe.Response<Stripe.Subscription>);
      vi.spyOn(stripe.invoicePayments, "list").mockResolvedValue({
        has_more: false, data: [{ amount_paid: 29900, payment: { charge: charge.id } }],
      } as unknown as Awaited<ReturnType<typeof stripe.invoicePayments.list>>);
      vi.spyOn(stripe.charges, "retrieve").mockResolvedValue(charge as Stripe.Response<Stripe.Charge>);
      const invoice = { id: "in_starter_fixture", status: "paid", currency: "eur", livemode: true, amount_paid: 29900,
        customer_email: "starter@example.invalid", status_transitions: { paid_at: 1797500000 },
        parent: { type: "subscription_details", subscription_details: { subscription: subscription.id, metadata } } };
      const deliver = (id: string, type: string, object: unknown, livemode = true) => {
        const payload = JSON.stringify({ id, type, livemode, created: 1797500000, data: { object } });
        const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
        return processStripeWebhook(Buffer.from(payload), signature, { stripe });
      };
      await expect(deliver("evt_local_invoice", "invoice.paid", invoice)).rejects.toThrow("Starter-Auftrag");
      await deliver("evt_local_checkout", "checkout.session.completed", {
        id: "cs_starter_fixture", mode: "subscription", payment_status: "paid", amount_total: 29900, currency: "eur",
        customer: "cus_starter_fixture", customer_details: { email: "starter@example.invalid" },
        subscription: subscription.id, metadata,
      });
      await deliver("evt_local_invoice", "invoice.paid", invoice);
      expect((await deliver("evt_local_invoice", "invoice.paid", invoice)).duplicate).toBe(true);
      await expect(deliver("evt_test_mode_mismatch", "invoice.paid", invoice, false)).rejects.toThrow("Servermodus");
      const db = await salesDb();
      const [job] = await db.select().from(revenueJobs).where(eq(revenueJobs.dedupeKey, `ai-influenza-order:${metadata.orderId}`));
      expect(job.payload).toMatchObject({ paymentStatus: "paid", step: "paid" });
      expect((await db.select().from(revenueJobs).where(eq(revenueJobs.kind, "ai-influenza-task"))).length).toBeGreaterThan(0);
      expect((await db.select().from(salesMailOutbox).where(eq(salesMailOutbox.recipient, "starter@example.invalid")))).toHaveLength(3);
      await deliver("evt_local_cancel", "customer.subscription.deleted", { ...subscription, status: "canceled", canceled_at: 1797500100 });
      const [canceled] = await db.select().from(revenueJobs).where(eq(revenueJobs.dedupeKey, `ai-influenza-order:${metadata.orderId}`));
      expect(canceled.payload).toMatchObject({ paymentStatus: "cancelled" });
      const [receipt] = await db.select().from(serviceSalesReceipts).where(eq(serviceSalesReceipts.invoiceId, invoice.id));
      expect(receipt.canceledAt).toBeInstanceOf(Date);
      const [ledger] = await db.select().from(stripeWebhookEvents).where(eq(stripeWebhookEvents.eventId, "evt_local_invoice"));
      expect(ledger.attempts).toBe(2);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

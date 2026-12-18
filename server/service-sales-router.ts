import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import Stripe from "stripe";
import { growthPilots, revenueJobs, salesMailOutbox, serviceSalesReceipts, starterServiceCosts } from "../drizzle/schema";
import { adminProcedure, router } from "./_core/trpc";
import { assertLiveStripeConfiguration, getStripeMode } from "./billing";
import { advanceGrowthPilot, growthSalesEconomics, invoiceGrowthPilot, salesDb, serviceSalesCockpit, serviceReceiptsSince, starterMonthEconomics } from "./service-sales";

const id = z.number().int().positive();
const text = z.string().trim().min(1).max(200);
const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const cost = z.number().int().min(0).max(100_000_000);

export const serviceSalesRouter = router({
  cockpit: adminProcedure.query(() => serviceSalesCockpit()),
  pilots: adminProcedure.query(async () => (await salesDb()).select().from(growthPilots)
    .orderBy(desc(growthPilots.updatedAt)).limit(100)),
  importInquiry: adminProcedure.input(z.object({
    requestId: id, industry: text, leadSource: text, outreachChannel: text, campaign: text.optional(),
  })).mutation(async ({ input }) => {
    const db = await salesDb();
    const [job] = await db.select().from(revenueJobs).where(eq(revenueJobs.id, input.requestId));
    const request = job?.payload?.request as { email?: string; company?: string; name?: string; packageId?: string } | undefined;
    if (job?.kind !== "ai-influenza-intro-request" || request?.packageId !== "growth" ||
        !z.string().email().safeParse(request.email).success) throw new Error("Growth-Anfrage nicht gefunden.");
    const requestKey = `intro:${input.requestId}`;
    const [created] = await db.insert(growthPilots).values({
      requestKey, email: request.email!, company: request.company || request.name || "Unbekannt",
      industry: input.industry, leadSource: input.leadSource, outreachChannel: input.outreachChannel, campaign: input.campaign,
    }).onConflictDoNothing().returning();
    if (created) return created;
    const [existing] = await db.select().from(growthPilots).where(eq(growthPilots.requestKey, requestKey));
    return existing;
  }),
  advance: adminProcedure.input(z.object({
    id, status: z.enum(["qualified", "proposal", "in_delivery", "accepted"]),
    evidence: z.string().trim().min(1).max(2000).optional(),
  })).mutation(({ input }) => advanceGrowthPilot(input.id, input.status, input.evidence)),
  issueInvoice: adminProcedure.input(z.object({ id, approved: z.literal(true) }))
    .mutation(async ({ input }) => {
      try {
        return await invoiceGrowthPilot(assertLiveStripeConfiguration(), getStripeMode(), input.id);
      } catch (error) {
        if (error instanceof Stripe.errors.StripeError) {
          console.error("[growth-invoice] Stripe-Anfrage fehlgeschlagen", { pilotId: input.id, type: error.type, requestId: error.requestId });
          throw new TRPCError({ code: "BAD_GATEWAY", message: "Stripe-Rechnung nicht bestätigt. Bestehenden Versuch in Stripe prüfen." });
        }
        throw error;
      }
    }),
  saveDelivery: adminProcedure.input(z.object({
    id, deliveryMinutes: z.number().int().min(0).max(100_000),
    deliveryCostCents: cost, toolCostCents: cost,
    deliveryNotes: z.string().trim().max(2000),
    renewalStatus: z.enum(["pending", "interested", "declined"]),
  })).mutation(async ({ input }) => {
    const db = await salesDb();
    const { id, ...values } = input;
    const [row] = await db.update(growthPilots).set({ ...values,
      renewalStatus: sql`case when ${growthPilots.renewalStatus} = 'converted' then 'converted' else ${values.renewalStatus} end`,
      updatedAt: new Date(),
    }).where(and(eq(growthPilots.id, id), sql`${growthPilots.status} in ('paid', 'in_delivery', 'accepted')`)).returning();
    if (!row) throw new Error("Der Pilot ist noch nicht bezahlt.");
    return row;
  }),
  linkStarter: adminProcedure.input(z.object({ id, orderId: text })).mutation(async ({ input }) => {
    const db = await salesDb();
    return db.transaction(async tx => {
      const [pilot] = await tx.select().from(growthPilots).where(eq(growthPilots.id, input.id)).for("update");
      const [receipt] = await tx.select().from(serviceSalesReceipts).where(and(
        eq(serviceSalesReceipts.orderId, input.orderId), eq(serviceSalesReceipts.isTest, false),
        sql`${serviceSalesReceipts.refundedCents} < ${serviceSalesReceipts.grossCents}`,
      )).orderBy(serviceSalesReceipts.paidAt).limit(1);
      const [confirmation] = await tx.select().from(salesMailOutbox)
        .where(eq(salesMailOutbox.key, `starter:${input.orderId}:confirmed`));
      if (!pilot || pilot.isTest || pilot.status !== "accepted" || !receipt ||
          confirmation?.recipient.toLowerCase() !== pilot.email.toLowerCase() ||
          (pilot.starterOrderId && pilot.starterOrderId !== input.orderId))
        throw new Error("Keine passende bezahlte Starter-Bestellung für diesen abgenommenen Pilot.");
      const [updated] = await tx.update(growthPilots).set({ renewalStatus: "converted", starterOrderId: input.orderId,
        convertedToStarterAt: receipt.paidAt, updatedAt: new Date() }).where(eq(growthPilots.id, input.id)).returning();
      return updated;
    });
  }),
  economics: adminProcedure.input(z.object({ id })).query(({ input }) => growthSalesEconomics(input.id)),
  receipts: adminProcedure.input(z.object({ days: z.number().int().min(1).max(366) }))
    .query(({ input }) => serviceReceiptsSince(new Date(Date.now() - input.days * 86400000))),
  starterMonth: adminProcedure.input(z.object({ month })).query(({ input }) => starterMonthEconomics(input.month)),
  saveStarterCosts: adminProcedure.input(z.object({
    orderId: text, month, productionCents: cost, toolCents: cost, supportMinutes: z.number().int().min(0).max(100_000),
  })).mutation(async ({ input }) => {
    const db = await salesDb();
    const [receipt] = await db.select({ id: serviceSalesReceipts.invoiceId }).from(serviceSalesReceipts)
      .where(and(eq(serviceSalesReceipts.orderId, input.orderId), eq(serviceSalesReceipts.isTest, false))).limit(1);
    if (!receipt) throw new Error("Kein belegter Starter-Auftrag vorhanden.");
    const key = `${input.month}:${input.orderId}`;
    const { productionCents, toolCents, supportMinutes } = input;
    await db.insert(starterServiceCosts).values({ ...input, key })
      .onConflictDoUpdate({ target: starterServiceCosts.key, set: { productionCents, toolCents, supportMinutes } });
    return { saved: true };
  }),
  mailStatus: adminProcedure.query(async () => (await salesDb()).select({
    key: salesMailOutbox.key, status: salesMailOutbox.status, attempts: salesMailOutbox.attempts, updatedAt: salesMailOutbox.updatedAt,
  }).from(salesMailOutbox).orderBy(desc(salesMailOutbox.updatedAt)).limit(100)),
});

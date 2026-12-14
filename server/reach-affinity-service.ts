import { TRPCError } from "@trpc/server";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { agents, agentEvents, revenueJobs, revenueOffers, publishingJobs } from "../drizzle/schema";
import { getDb } from "./db";
import { buildReachPlan, planReachOrders, validateReachRun } from "../lib/reach-affinity-logic";

async function requireDb() {
  const db = process.env.DATABASE_URL ? await getDb() : null;
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Reach: Datenbank nicht verfuegbar." });
  return db;
}
export async function runReachAutopilot(input: { force?: boolean; dryRun?: boolean; actorOpenId?: string } = {}) {
  const db = await requireDb();
  return runReachAutopilotDb(db, input);
}
export async function runReachAutopilotDb(db: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "transaction">, input: { force?: boolean; dryRun?: boolean; actorOpenId?: string } = {}) {
  const dryRun = input.dryRun !== false;
  const validation = validateReachRun({ force: input.force, dryRun });
  if (!validation.ok) throw new TRPCError({ code: "BAD_REQUEST", message: validation.error ?? "Ungueltiger Lauf." });
  if (!dryRun && !input.actorOpenId?.trim()) throw new TRPCError({ code: "BAD_REQUEST", message: "Admin-Kontext fehlt." });
  return db.transaction(async tx => {
    // Lock the canonical risk row. Missing or unknown state fails closed.
    const [risk] = await tx.select({ status: agents.status }).from(agents).where(eq(agents.key, "risk")).limit(1).for("update");
    const blocked = !risk || !["idle", "active", "completed"].includes(risk.status);
    const plan = buildReachPlan({ killSwitchActive: blocked });
    const dedupeKey = "reach-autopilot:" + new Date().toISOString().slice(0, 10);
    if (blocked) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Risk-Gate blockiert oder nicht initialisiert." });
    const offers = await tx.select({ id: revenueOffers.id, name: revenueOffers.name }).from(revenueOffers)
      .where(eq(revenueOffers.status, "active")).orderBy(desc(revenueOffers.id)).limit(20);
    const keys = await tx.select({ key: revenueJobs.dedupeKey }).from(revenueJobs).where(eq(revenueJobs.kind, "reach-order"));
    const orders = planReachOrders({ products: offers.map(o => ({ name: o.name, slug: "offer-" + o.id })), existingOrderKeys: keys.map(k => k.key), maxPerRun: 20 });
    if (dryRun) return { dryRun, reused: false, dedupeKey, plan, orders, evidenceType: "projection" as const };
    const [run] = await tx.insert(revenueJobs).values({ kind: "reach-autopilot", status: "running", dedupeKey }).onConflictDoNothing().returning({ id: revenueJobs.id });
    if (!run) return { dryRun, reused: true, dedupeKey, plan, orders: [], evidenceType: "projection" as const };
    const created = [];
    for (const order of orders) {
      // A reach proposal is not approved content. Never enqueue external sends here.
      const [job] = await tx.insert(revenueJobs).values({ kind: "reach-order", status: "awaiting_approval", dedupeKey: order.dedupeKey,
        payload: { ...order.data, evidenceType: "projection", requiresHumanApproval: true, actorOpenId: input.actorOpenId } }).onConflictDoNothing().returning({ id: revenueJobs.id });
      if (job) created.push(order);
    }
    await tx.insert(agentEvents).values({ agentKey: "revenue", eventType: "reach_autopilot_run", actorOpenId: input.actorOpenId,
      payload: { proposed: created.length, externalWrites: 0 } });
    await tx.update(revenueJobs).set({ status: "completed", result: { proposed: created.length }, updatedAt: new Date() }).where(eq(revenueJobs.id, run.id));
    return { dryRun, reused: false, dedupeKey, plan, orders: created, evidenceType: "projection" as const };
  });
}
export async function listReachOrders(limit = 20) {
  const db = await requireDb();
  return db.select().from(revenueJobs).where(eq(revenueJobs.kind, "reach-order")).orderBy(desc(revenueJobs.createdAt)).limit(Math.max(1, Math.min(100, Math.floor(limit))));
}
export async function getReachStatus() {
  const db = await requireDb();
  const [[orders], [pending], [published]] = await Promise.all([
    db.select({ n: count() }).from(revenueJobs).where(eq(revenueJobs.kind, "reach-order")),
    db.select({ n: count() }).from(revenueJobs).where(and(eq(revenueJobs.kind, "reach-order"), eq(revenueJobs.status, "awaiting_approval"))),
    db.select({ n: count() }).from(publishingJobs).where(and(eq(publishingJobs.status, "veroeffentlicht"), eq(publishingJobs.mode, "live"), sql`${publishingJobs.externalId} IS NOT NULL AND length(trim(${publishingJobs.externalId})) > 0`)),
  ]);
  return { orders: orders?.n ?? 0, pendingApprovals: pending?.n ?? 0, publishedJobs: published?.n ?? 0,
    publishedScope: "all_live_publishing_jobs_not_reach_attribution" as const };
}

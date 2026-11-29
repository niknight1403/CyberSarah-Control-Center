// Reach & Affinity Autopilot – Service mit DB-Grenze und Fail-Closed.
import { TRPCError } from "@trpc/server";
import { getDb } from "./db";
import * as schema from "../drizzle/schema";
import { buildReachPlan, planReachOrders, validateReachRun } from "../lib/reach-affinity-logic";
import { planInfluencerCampaign } from "../lib/influencer-reach-logic";

// Ohne DATABASE_URL niemals weiterarbeiten.
function requireDb() {
  if (!process.env.DATABASE_URL) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "DATABASE_URL fehlt: Reach-Autopilot deaktiviert." });
  }
  const db = getDb();
  if (!db) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank nicht verfügbar." });
  }
  return db as any;
}

// Heutiges Datum für die Tageslauf-Sperre (YYYY-MM-DD).
function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

// Kill-Switch: Risk-Agent blockiert den gesamten Lauf.
async function assertKillSwitch(db: any): Promise<void> {
  const agents = (schema as any).agents;
  if (!agents) return;
  const rows = await db.select().from(agents);
  const blocked = (rows as any[]).some(
    (row: any) => row && String(row.key ?? "").toLowerCase().includes("risk") && String(row.status ?? "").toLowerCase() === "blocked",
  );
  if (blocked) {
    throw new TRPCError({ code: "CONFLICT", message: "Kill-Switch aktiv: Risk-Agent ist blockiert." });
  }
}

// Tageslauf prüfen; bei completed ohne force wird wiederverwendet.
async function findDailyRun(db: any, dedupeKey: string): Promise<any | null> {
  const jobs = (schema as any).revenueJobs;
  if (!jobs) return null;
  const rows = await db.select().from(jobs);
  return ((rows as any[]) ?? []).find((row: any) => row?.dedupeKey === dedupeKey) ?? null;
}

// Reichweite-Autopilot ausführen: dryRun plant nur, live erzeugt Aufträge.
export async function runReachAutopilot(input: { force?: boolean; dryRun?: boolean; actorOpenId?: string } = {}) {
  const validation = validateReachRun({ force: input.force, dryRun: input.dryRun });
  if (!validation.ok) {
    throw new TRPCError({ code: "BAD_REQUEST", message: validation.error ?? "Ungültige Laufparameter." });
  }
  const db = requireDb();
  await assertKillSwitch(db);
  const dedupeKey = `reach-autopilot:${todayKey()}`;
  const plan = buildReachPlan({ killSwitchActive: false });
  if (input.dryRun) {
    return { dryRun: true, dedupeKey, plan, orders: [] as any[] };
  }
  const existing = await findDailyRun(db, dedupeKey);
  if (existing && String(existing.status) === "completed" && !input.force) {
    return { dryRun: false, reused: true, dedupeKey, orders: [] as any[], plan };
  }
  const offersTable = (schema as any).revenueOffers ?? (schema as any).revenueAttributionEvents;
  let offers: any[] = [];
  if (offersTable) {
    // Aktive Angebote laden; Fallback auf Attributions-Events, falls kein Offer-Table existiert.
    try {
      const rows = await db.select().from(offersTable).limit(20);
      offers = (rows as any[]) ?? [];
    } catch {
      offers = [];
    }
  }
  const activeOffers = offers.filter((row: any) => !row?.status || String(row.status).toLowerCase() === "active" || String(row.status).toLowerCase() === "approved").slice(0, 20);
  const products = activeOffers.map((row: any) => ({ name: String(row?.name ?? row?.product ?? row?.offer ?? row?.title ?? ""), slug: String(row?.slug ?? "") })).filter((row: any) => row.name);
  // Kampagnen je Produkt über planInfluencerCampaign ableiten (Produktnamen als Plan-Input).
  const planned = products.map((row: any) => ({ product: row.name, campaign: planInfluencerCampaign(row.name, undefined as any) }));
  const orders = planReachOrders({ products: products.map((row: any) => ({ name: row.name })), maxPerRun: 20 });
  const jobsTable = (schema as any).revenueJobs;
  const approvalsTable = (schema as any).approvals;
  const eventsTable = (schema as any).agentEvents ?? (schema as any).agent_events;
  const created: any[] = [];
  if (!jobsTable) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "revenueJobs-Tabelle fehlt." });
  }
  for (const order of orders) {
    const payload = { ...order.data, routedVia: "human_approval", campaign: (planned.find((entry: any) => entry.product === order.product) as any)?.campaign ?? null };
    const [job] = await db.insert(jobsTable).values({ kind: "reach-order", status: "queued", payload, dedupeKey: order.dedupeKey }).returning();
    created.push(job ?? order);
    if (approvalsTable) {
      await db.insert(approvalsTable).values({ kind: "publishing", status: "pending", payload });
    }
  }
  if (eventsTable) {
    await db.insert(eventsTable).values({ content: "Reach-Autopilot Lauf abgeschlossen.", kind: "reach_autopilot_run", payload: { orders: created } }).catch?.(() => undefined);
  }
  // Tageslauf als completed markieren, damit der nächste Lauf wiederverwendet wird.
  try {
    await db.insert(jobsTable).values({ kind: "reach-autopilot", status: "completed", payload: { orders: created }, dedupeKey }).onConflictDoNothing?.();
  } catch { /* Tageslauf-Sperre ist best-effort */ }
  return { dryRun: false, reused: false, dedupeKey, orders: created, plan };
}

// Reichweite-Aufträge neueste zuerst auflisten.
export async function listReachOrders(limit = 20) {
  const db = requireDb();
  const jobsTable = (schema as any).revenueJobs;
  if (!jobsTable) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "revenueJobs-Tabelle fehlt." });
  }
  const rows = await db.select().from(jobsTable);
  return ((rows as any[]) ?? []).filter((row: any) => row?.kind === "reach-order").slice(0, Math.max(1, Math.min(100, limit))).reverse();
}

// Zähler für Status-Anzeige: Aufträge, offene Freigaben, veröffentlichte Jobs.
export async function getReachStatus() {
  const db = requireDb();
  const jobsTable = (schema as any).revenueJobs;
  const approvalsTable = (schema as any).approvals;
  const publishingTable = (schema as any).publishingJobs;
  let orders = 0;
  let pendingApprovals = 0;
  let publishedJobs = 0;
  if (jobsTable) {
    const rows = await db.select().from(jobsTable);
    orders = ((rows as any[]) ?? []).filter((row: any) => row?.kind === "reach-order").length;
  }
  if (approvalsTable) {
    const rows = await db.select().from(approvalsTable);
    pendingApprovals = ((rows as any[]) ?? []).filter((row: any) => String(row?.status) === "pending").length;
  }
  if (publishingTable) {
    const rows = await db.select().from(publishingTable);
    publishedJobs = ((rows as any[]) ?? []).filter((row: any) => String(row?.status) === "published").length;
  }
  return { orders, pendingApprovals, publishedJobs };
}
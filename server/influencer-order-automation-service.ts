// server/influencer-order-automation-service.ts
// Service: Tageslauf, Kill-Switch, Human Approval, fail-closed ohne DB.
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";
import { getDb } from "./db";
import { createAiInfluenzaOrder } from "./ai-influenza-team-service";
import { agentEvents, agents, approvals, b2bNetworkNodes, revenueJobs } from "../drizzle/schema";
import { buildOrderPlan, planInfluencerOrders, summarizeOrders, validateOrderInput, isDbAvailable } from "../lib/influencer-order-automation-logic";

export const INFLUENCER_ORDER_AUTOMATION_KIND = "influencer-order-automation";
export const AI_INFLUENZA_ORDER_KIND = "ai-influenza-order";

function todayKey(d = new Date()): string { return d.toISOString().slice(0, 10); }

async function requireDb() {
  const db = await getDb();
  if (!db || !isDbAvailable(db)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank nicht verfuegbar (fail-closed)" });
  return db;
}

async function isKillSwitchActive(db: any): Promise<boolean> {
  try {
    const rows = await db.select().from(agents).where(eq((agents as any).key, "risk"));
    const status = String(rows?.[0]?.status ?? "").toLowerCase();
    if (status === "blocked" || status === "killed" || status === "kill_switch" || status === "off") return true;
  } catch {}
  try {
    const rows = await db.select().from(agents).where(eq((agents as any).key, "kill_switch"));
    const status = String(rows?.[0]?.status ?? "").toLowerCase();
    if (status === "blocked" || status === "killed" || status === "active" || status === "on") return true;
  } catch {}
  return false;
}

async function assertNotKilled(db: any): Promise<void> {
  if (await isKillSwitchActive(db)) throw new TRPCError({ code: "CONFLICT", message: "Kill-Switch aktiv (Risk blocked) - Automatik gestoppt" });
}

async function recordEvent(db: any, actorOpenId: string | undefined, plan: any): Promise<void> {
  try {
    await db.insert(agentEvents).values({ agentKey: "influencer-order-automation", eventType: "influencer_order_created", content: "influencer_order_created", actorOpenId: actorOpenId ?? "system", payload: plan } as any);
  } catch {}
}

async function findNode(db: any, nodeKey: string): Promise<any | null> {
  const rows = await db.select().from(b2bNetworkNodes).where(eq((b2bNetworkNodes as any).nodeKey, nodeKey)).limit(1);
  return rows?.[0] ?? null;
}

async function existingOrderKeys(db: any): Promise<Set<string>> {
  const keys = new Set<string>();
  try {
    const rows = await db.select().from(revenueJobs).where(eq((revenueJobs as any).kind, AI_INFLUENZA_ORDER_KIND)).limit(500);
    for (const r of rows ?? []) { const k = (r as any).dedupeKey ?? (r as any).payload?.dedupeKey; if (typeof k === "string") keys.add(k); }
  } catch {}
  return keys;
}

// Tageslauf-Sperre: ein Lauf pro Tag ueber dedupeKey der Tageslauf-RevenueJob.
async function claimDailyRun(db: any, force: boolean): Promise<{ dedupeKey: string; alreadyRan: boolean }> {
  const dedupeKey = `influencer-order-auto:${todayKey()}`;
  if (force) return { dedupeKey, alreadyRan: false };
  const rows = await db.select().from(revenueJobs).where(eq((revenueJobs as any).dedupeKey, dedupeKey)).limit(1);
  return { dedupeKey, alreadyRan: (rows?.length ?? 0) > 0 };
}

async function persistDailyRun(db: any, dedupeKey: string, summary: any): Promise<void> {
  try { await db.insert(revenueJobs).values({ kind: INFLUENCER_ORDER_AUTOMATION_KIND, status: "completed", dedupeKey, payload: summary } as any); } catch {}
}

function toNode(r: any): any {
  return { nodeKey: r?.nodeKey, kind: r?.kind, name: r?.name ?? r?.label, fit: r?.fit, intent: r?.intent, trust: r?.trust, optedOut: r?.optedOut };
}

export async function runInfluencerOrderAutomation(input: { force?: boolean; dryRun?: boolean; actorOpenId?: string; maxPerRun?: number } = {}) {
  const db = await requireDb();
  await assertNotKilled(db);
  const plan = buildOrderPlan({ killSwitchActive: false });
  const claim = await claimDailyRun(db, !!input.force);
  if (claim.alreadyRan && !input.force) return { ok: true, skipped: true, reason: "daily_run_already_done", dedupeKey: claim.dedupeKey, plan, dryRun: !!input.dryRun, created: 0, items: [] };
  const rows = await db.select().from(b2bNetworkNodes).limit(200);
  const nodes = (rows ?? []).map(toNode);
  const existing = await existingOrderKeys(db);
  const planned = planInfluencerOrders({ nodes, maxPerRun: input.maxPerRun ?? 5, existingOrderKeys: existing });
  if (input.dryRun) return { ok: true, dryRun: true, plan, items: planned, created: 0, dedupeKey: claim.dedupeKey };
  const created: any[] = [];
  for (const item of planned) {
    try {
      const order = await (createAiInfluenzaOrder as any)({ customerNodeKey: item.customerNodeKey, packageId: item.packageId, mode: "assisted", testOnly: true, actorOpenId: input.actorOpenId });
      await recordEvent(db, input.actorOpenId, { nodeKey: item.nodeKey, dedupeKey: item.dedupeKey, content: "influencer_order_created", requiresHumanApproval: true, externalSend: false, order });
      created.push({ ...item, order });
    } catch (e: any) { created.push({ ...item, error: String(e?.message ?? e) }); }
  }
  const summary = summarizeOrders({ orders: created, jobs: [], approvals: [] });
  await persistDailyRun(db, claim.dedupeKey, { created: created.length, summary });
  return { ok: true, dryRun: false, plan, items: created, created: created.length, dedupeKey: claim.dedupeKey, summary };
}

// Einzelauftrag: validiert, Kill-Switch, Opt-out/Node-Check, nur assisted/testOnly.
export async function createInfluencerOrder(input: { customerNodeKey: string; packageId: string; actorOpenId?: string }) {
  const db = await requireDb();
  await assertNotKilled(db);
  const v = validateOrderInput({ customerNodeKey: input?.customerNodeKey, packageId: input?.packageId });
  if (!v.ok) throw new TRPCError({ code: "BAD_REQUEST", message: v.error ?? "Ungueltiger Auftrag" });
  const node = await findNode(db, input.customerNodeKey);
  if (!node) throw new TRPCError({ code: "NOT_FOUND", message: "B2B-Node nicht gefunden" });
  if ((node as any).optedOut) throw new TRPCError({ code: "FORBIDDEN", message: "Opt-out: kein Auftrag (niemals)" });
  const order = await (createAiInfluenzaOrder as any)({ customerNodeKey: input.customerNodeKey, packageId: input.packageId, mode: "assisted", testOnly: true, actorOpenId: input.actorOpenId });
  await recordEvent(db, input.actorOpenId, { nodeKey: input.customerNodeKey, packageId: input.packageId, content: "influencer_order_created", requiresHumanApproval: true, externalSend: false, order });
  return { ok: true, order, requiresHumanApproval: true, externalSend: false };
}

export async function listInfluencerOrdersAutomation(limit = 50) {
  const db = await requireDb();
  const n = Math.max(1, Math.min(200, Number(limit) || 50));
  const rows = await db.select().from(revenueJobs).where(eq((revenueJobs as any).kind, AI_INFLUENZA_ORDER_KIND)).orderBy(desc((revenueJobs as any).createdAt)).limit(n);
  return rows ?? [];
}

export async function getInfluencerOrderStatus() {
  const db = await requireDb();
  const killed = await isKillSwitchActive(db);
  const plan = buildOrderPlan({ killSwitchActive: killed });
  const orders = await listInfluencerOrdersAutomation(1).catch(() => []);
  const approvalsRows = await db.select().from(approvals).limit(200).catch(() => []);
  const summary = summarizeOrders({ orders: [], jobs: [], approvals: approvalsRows ?? [] });
  return { ok: true, killSwitchActive: killed, blocked: killed, plan, summary, lastOrder: orders?.[0] ?? null, externalSendEnabled: false, requiresHumanApproval: true, dbAvailable: true };
}
export default { runInfluencerOrderAutomation, createInfluencerOrder, listInfluencerOrdersAutomation, getInfluencerOrderStatus };

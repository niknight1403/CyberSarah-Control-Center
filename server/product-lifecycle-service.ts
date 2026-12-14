/** Sprint 30 — Product Lifecycle Persistenz. Fail-Closed ohne DB. */
import { TRPCError } from "@trpc/server"; import { desc, eq } from "drizzle-orm";
import { agentEvents, revenueOffers } from "../drizzle/schema";
import { canTransitionProduct, normalizeStage, productReadiness } from "../lib/product-lifecycle-logic";
import { getDb } from "./db";
async function requireDb() { const db = await getDb(); if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. Product Lifecycle nicht verfuegbar." }); return db; }
export async function listProducts(limit = 100) { const db = await requireDb(); const safe = Math.max(1, Math.min(500, Math.floor(limit) || 100));
  const rows = await db.select().from(revenueOffers).orderBy(desc(revenueOffers.updatedAt), desc(revenueOffers.id)).limit(safe);
  return rows.map((r) => ({ ...r, readiness: productReadiness(r) })); }
export async function getProduct(id: number) { const db = await requireDb(); const [r] = await db.select().from(revenueOffers).where(eq(revenueOffers.id, id)).limit(1);
  if (!r) throw new TRPCError({ code: "NOT_FOUND", message: "Produkt nicht gefunden." }); return { ...r, readiness: productReadiness(r) }; }

export async function transitionProduct(id: number, to: string, approved = false) {
  const db = await requireDb(); const [cur] = await db.select().from(revenueOffers).where(eq(revenueOffers.id, id)).limit(1);
  if (!cur) throw new TRPCError({ code: "NOT_FOUND", message: "Produkt nicht gefunden." });
  if (!canTransitionProduct(cur.status, to, approved)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Uebergang nicht erlaubt: live nur mit approved=true, kein Auto-Approve." });
  const stage = normalizeStage(to);
  if (!stage) throw new TRPCError({ code: "BAD_REQUEST", message: "Unbekannter Lifecycle-Status." });
  const [saved] = await db.update(revenueOffers).set({ status: stage, updatedAt: new Date() }).where(eq(revenueOffers.id, id)).returning();
  await db.insert(agentEvents).values({ agentKey: "product-lifecycle", eventType: "product.transition", payload: { id, from: cur.status, to: stage } as never });
  return { ...saved, readiness: productReadiness(saved) }; }

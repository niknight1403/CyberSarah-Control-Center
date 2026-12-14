import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { conversionEvents } from "../drizzle/schema";
import { AI_PERSONA_IDS, summarizePersonaSales } from "../lib/ai-persona-catalog";
import { getDb } from "./db";

export async function aiPersonaSalesMetrics() {
  const windowDays = 30 as const;
  try {
    const db = await getDb();
    if (!db) return { available: false as const, windowDays, personas: [] };
    const persona = sql<string>`${conversionEvents.rawPayload}->>'persona'`;
    const verified = sql`${conversionEvents.eventType} = 'checkout_completed'
      AND ${conversionEvents.rawPayload}->>'personaPaidVerified' = 'true'
      AND ${conversionEvents.currency} = 'EUR' AND ${conversionEvents.amountCents} > 0`;
    const rows = await db.select({
      persona,
      checkoutStarts: sql<number>`count(*) filter (where ${conversionEvents.eventType} = 'checkout_started')`,
      paidCheckouts: sql<number>`count(*) filter (where ${verified})`,
      paidCents: sql<number>`coalesce(sum(${conversionEvents.amountCents}) filter (where ${verified}), 0)`,
    }).from(conversionEvents).where(and(
      eq(conversionEvents.productSlug, "ai-influenza-team"),
      gte(conversionEvents.occurredAt, new Date(Date.now() - windowDays * 86400_000)),
      inArray(conversionEvents.eventType, ["checkout_started", "checkout_completed"]),
      inArray(persona, [...AI_PERSONA_IDS]),
    )).groupBy(persona);
    return { available: true as const, windowDays, personas: summarizePersonaSales(rows) };
  } catch {
    return { available: false as const, windowDays, personas: [] };
  }
}

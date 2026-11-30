/**
 * Sprint 19 — Conversation Moderation, Persistenz.
 * Nutzt agent-conversations-service (listConversations/getConversationGraph).
 * Ohne DB: PRECONDITION_FAILED (Fail-Closed, keine erfundenen Daten).
 */
import { TRPCError } from "@trpc/server";
import { desc } from "drizzle-orm";
import { agentEvents } from "../drizzle/schema";
import { buildGraphAnalytics, flagConversationMessage } from "../lib/conversation-moderation-logic";
import { getConversationGraph, listConversations } from "./agent-conversations-service";
import { getDb } from "./db";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Datenbank ist nicht konfiguriert. Moderation nicht verfuegbar." });
  return db;
}
/** Graph-Analytics aus Conversations + Chat-Graph (Import aus Sprint-Conversations). */
export async function getGraphAnalytics() {
  const [{ conversations }, graph] = await Promise.all([listConversations(), getConversationGraph()]);
  return buildGraphAnalytics(conversations, graph);
}
/** Geflaggte Messages: letzte 500 Events laden, JS-Filter auf Marker im Payload-Text. */
export async function listFlaggedMessages(limit = 50) {
  const db = await requireDb();
  const safe = Math.max(1, Math.min(500, Math.floor(limit) || 50));
  const rows = await db.select().from(agentEvents).orderBy(desc(agentEvents.createdAt), desc(agentEvents.id)).limit(500);
  return rows.filter((r) => flagConversationMessage({ eventType: r.eventType, payload: r.payload }).flagged).slice(0, safe);
}


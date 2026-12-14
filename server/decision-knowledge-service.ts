/**
 * CyberSarah OS v5 — Decision Center + Knowledge Explorer, Persistenz.
 * Tabellen `decisions` + `knowledge_items`; reine Logik in
 * lib/decision-knowledge-logic.ts. Fail-Closed: ohne DATABASE_URL
 * PRECONDITION_FAILED. roiCents null bleibt null (nie erfunden).
 */
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";
import { decisions, knowledgeItems } from "../drizzle/schema";
import {
  DECISION_STATUSES, buildKnowledgeSummary, decisionTimeline,
  isDecisionStatus, isKnowledgeKind, searchKnowledge, type KnowledgeKind,
} from "../lib/decision-knowledge-logic";
import { getDb } from "./db";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({
    code: "PRECONDITION_FAILED",
    message: "Datenbank ist nicht konfiguriert. Decision-/Knowledge-Daten nicht verfuegbar.",
  });
  return db;
}
function clampLimit(limit: number | undefined, fallback: number, max: number): number {
  const value = typeof limit === "number" && Number.isFinite(limit) ? Math.floor(limit) : fallback;
  return Math.max(1, Math.min(max, value));
}
export type ListDecisionsOptions = { limit?: number; status?: string };
/** Entscheidungen, neueste zuerst; optional Status-Filter (eq). */
export async function listDecisions(
  limitOrOptions: number | ListDecisionsOptions = 50, statusArg?: string,
) {
  const db = await requireDb();
  const options: ListDecisionsOptions =
    typeof limitOrOptions === "object" ? limitOrOptions : { limit: limitOrOptions };
  const safeLimit = clampLimit(options.limit, 50, 500);
  const status = statusArg ?? options.status;
  const base = db.select().from(decisions);
  const query = status ? base.where(eq(decisions.status, status)) : base;
  return query.orderBy(desc(decisions.createdAt), desc(decisions.id)).limit(safeLimit);
}
/** Letzte 200 Entscheidungen als chronologische Timeline (Logik). */
export async function getDecisionTimeline() {
  return decisionTimeline(await listDecisions(200));
}
/** Statuswechsel nur in erlaubte Status (BAD_REQUEST), fehlt -> NOT_FOUND. */
export async function updateDecisionStatus(id: number, status: string) {
  if (!Number.isInteger(id) || id <= 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "id muss eine positive ganze Zahl sein." });
  }
  if (!isDecisionStatus(status)) {
    throw new TRPCError({ code: "BAD_REQUEST",
      message: `Status muss einer von ${DECISION_STATUSES.join(", ")} sein.` });
  }
  const db = await requireDb();
  const [updated] = await db.update(decisions)
    .set({ status, updatedAt: new Date() }).where(eq(decisions.id, id)).returning();
  if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: `Entscheidung ${id} nicht gefunden.` });
  return updated;
}
export type ListKnowledgeOptions = { limit?: number; kind?: string | null; query?: string | null };
/** Kind-Filter in der DB, Query danach in der Logik (Titel/Content/Tags).
 *  Suche laedt die letzten 500 Eintraege, gibt limit viele zurueck. */
export async function listKnowledge(
  limitOrOptions: number | ListKnowledgeOptions = 50,
  kindArg?: string | null, queryArg?: string | null,
) {
  const db = await requireDb();
  const options: ListKnowledgeOptions =
    typeof limitOrOptions === "object" ? limitOrOptions : { limit: limitOrOptions };
  const safeLimit = clampLimit(options.limit, 50, 500);
  const kind = kindArg ?? options.kind ?? null;
  const query = queryArg ?? options.query ?? null;
  const base = db.select().from(knowledgeItems);
  const filtered = kind ? base.where(eq(knowledgeItems.kind, kind)) : base;
  const rows = await filtered
    .orderBy(desc(knowledgeItems.createdAt), desc(knowledgeItems.id)).limit(500);
  if (query && query.trim().length > 0) {
    return searchKnowledge(rows, query, kind).slice(0, safeLimit);
  }
  return rows.slice(0, safeLimit);
}
/** Kennzahlen ueber das gesamte Wissen (bis 1000 Eintraege) via Logik. */
export async function getKnowledgeSummary() {
  const db = await requireDb();
  const rows = await db.select().from(knowledgeItems)
    .orderBy(desc(knowledgeItems.createdAt), desc(knowledgeItems.id)).limit(1000);
  return buildKnowledgeSummary(rows);
}
export type CreateKnowledgeInput = {
  kind: string; title: string; content: string; tags?: string[]; confidence?: number;
};
function clampConfidence(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}
/** Wissen anlegen: Kind gueltig, Titel 3..220, Content 1..20000, Confidence 0..1. */
export async function createKnowledge(input: CreateKnowledgeInput) {
  if (!isKnowledgeKind(input.kind)) {
    throw new TRPCError({ code: "BAD_REQUEST",
      message: `kind muss einer von bestHook, funnel, prompt, learning, other sein.` });
  }
  const title = (input.title ?? "").trim();
  if (title.length < 3 || title.length > 220) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Titel braucht 3 bis 220 Zeichen." });
  }
  const content = input.content ?? "";
  if (content.trim().length < 1 || content.length > 20000) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Content braucht 1 bis 20000 Zeichen." });
  }
  const tags = [...new Set((input.tags ?? [])
    .filter((tag): tag is string => typeof tag === "string")
    .map((tag) => tag.trim().slice(0, 60)).filter((tag) => tag.length > 0))].slice(0, 20);
  const db = await requireDb();
  const [created] = await db.insert(knowledgeItems).values({
    kind: input.kind as KnowledgeKind, title, content, tags,
    confidence: String(clampConfidence(input.confidence)),
  }).returning();
  if (!created) throw new TRPCError({
    code: "INTERNAL_SERVER_ERROR", message: "Wissenseintrag konnte nicht angelegt werden." });
  return created;
}


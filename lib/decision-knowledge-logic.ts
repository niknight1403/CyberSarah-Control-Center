/**
 * Decision Center + Knowledge Explorer — reine, testbare Kern-Logik.
 * Keine Datenbank: arbeitet nur mit Zeilen aus `decisions`/`knowledge_items`.
 * Das lokale Journal (lib/decision-log-logic.ts) bleibt separat/unveraendert.
 * Ehrlichkeit: roiCents null bleibt null, Anzeige "kein ROI erfasst".
 * Confidence (numeric) kommt als String und wird hier normalisiert.
 */
export const DECISION_STATUSES = ["proposed","approved","rejected","implemented","superseded"] as const;
export type DecisionStatus = (typeof DECISION_STATUSES)[number];
export function isDecisionStatus(value: unknown): value is DecisionStatus {
  return typeof value === "string" && (DECISION_STATUSES as readonly string[]).includes(value);
}
export type DecisionLike = {
  id: number; title?: string | null; status?: string | null;
  confidence?: string | number | null; roiCents?: number | string | null;
  createdAt?: Date | string | number | null;
};
export type DecisionTimelineEntry<T extends DecisionLike = DecisionLike> = T & {
  createdAtMs: number; ageDays: number; roiLabel: string;
};
export type DecisionSummary = {
  total: number; byStatus: Record<string, number>; avgConfidence: number;
  totalRoiCents: number; withRoi: number; withoutRoi: number;
};
const MS_PRO_TAG = 24 * 60 * 60 * 1000;
function toTimestampMs(value: DecisionLike["createdAt"]): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  if (typeof value === "string") { const p = new Date(value).getTime(); return Number.isNaN(p) ? 0 : p; }
  return 0;
}
function toConfidence(value: DecisionLike["confidence"]): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : 0;
}
/** Nur erfasster ROI wird als Euro-Betrag gezeigt; null -> kein ROI erfasst. */
export function roiLabelFor(roiCents: number | string | null | undefined): string {
  if (roiCents === null || roiCents === undefined) return "kein ROI erfasst";
  const cents = typeof roiCents === "string" ? Number(roiCents) : roiCents;
  if (!Number.isFinite(cents)) return "kein ROI erfasst";
  const sign = cents < 0 ? "-" : "";
  return `${sign}${(Math.abs(cents) / 100).toFixed(2).replace(".", ",")} €`;
}
/** Timeline: chronologisch (aelteste zuerst) mit ageDays + roiLabel. */
export function decisionTimeline<T extends DecisionLike>(
  decisions: readonly T[], now: Date | number = Date.now(),
): DecisionTimelineEntry<T>[] {
  const nowMs = now instanceof Date ? now.getTime() : now;
  return [...decisions].map((decision) => {
    const createdAtMs = toTimestampMs(decision.createdAt);
    const roiCents = decision.roiCents === null || decision.roiCents === undefined ? null : Number(decision.roiCents);
    return { ...decision, createdAtMs,
      ageDays: Math.max(0, Math.floor((nowMs - createdAtMs) / MS_PRO_TAG)),
      roiLabel: roiLabelFor(roiCents) };
  }).sort((a, b) => a.createdAtMs - b.createdAtMs || a.id - b.id);
}
/** Kennzahlen; totalRoiCents summiert nur nicht-null Werte. */
export function summarizeDecisions(decisions: readonly DecisionLike[]): DecisionSummary {
  const byStatus: Record<string, number> = {};
  let confidenceSum = 0, totalRoiCents = 0, withRoi = 0;
  for (const d of decisions) {
    const status = d.status ?? "unknown";
    byStatus[status] = (byStatus[status] ?? 0) + 1;
    confidenceSum += toConfidence(d.confidence);
    if (d.roiCents !== null && d.roiCents !== undefined) {
      const cents = Number(d.roiCents);
      if (Number.isFinite(cents)) { totalRoiCents += cents; withRoi += 1; }
    }
  }
  const total = decisions.length;
  return { total, byStatus,
    avgConfidence: total === 0 ? 0 : Math.round((confidenceSum / total) * 10000) / 10000,
    totalRoiCents, withRoi, withoutRoi: total - withRoi };
}
export const KNOWLEDGE_KINDS = ["bestHook", "funnel", "prompt", "learning", "other"] as const;
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];
export function isKnowledgeKind(value: unknown): value is KnowledgeKind {
  return typeof value === "string" && (KNOWLEDGE_KINDS as readonly string[]).includes(value);
}
export type KnowledgeLike = {
  id: number; kind?: string | null; title?: string | null; content?: string | null;
  tags?: readonly string[] | string | null; confidence?: string | number | null;
};
export type KnowledgeSummary = { total: number; byKind: Record<string, number>; avgConfidence: number };
function normalizeTags(tags: KnowledgeLike["tags"]): string[] {
  if (Array.isArray(tags)) return tags.filter((t): t is string => typeof t === "string");
  if (typeof tags === "string" && tags.length > 0) return [tags];
  return [];
}
/** Suche in Titel/Content/Tags (case-insensitive), sortiert Confidence DESC. */
export function searchKnowledge<T extends KnowledgeLike>(
  items: readonly T[], query: string, kind?: KnowledgeKind | string | null,
): T[] {
  const needle = (query ?? "").trim().toLocaleLowerCase("de-DE");
  const kindFilter = kind ?? null;
  return items.filter((item) => {
    if (kindFilter && (item.kind ?? "") !== kindFilter) return false;
    if (needle.length === 0) return true;
    return [item.title ?? "", item.content ?? "", ...normalizeTags(item.tags)]
      .some((text) => text.toLocaleLowerCase("de-DE").includes(needle));
  }).map((item) => ({ item, confidence: toConfidence(item.confidence) }))
    .sort((a, b) => b.confidence - a.confidence || a.item.id - b.item.id)
    .map(({ item }) => item);
}
/** Kennzahlen ueber alle Wissenseintraege; bekannte Arten starten bei 0. */
export function buildKnowledgeSummary(items: readonly KnowledgeLike[]): KnowledgeSummary {
  const byKind: Record<string, number> = {};
  for (const kind of KNOWLEDGE_KINDS) byKind[kind] = 0;
  let confidenceSum = 0;
  for (const item of items) {
    const kind = item.kind ?? "other";
    byKind[kind] = (byKind[kind] ?? 0) + 1;
    confidenceSum += toConfidence(item.confidence);
  }
  const total = items.length;
  return { total, byKind,
    avgConfidence: total === 0 ? 0 : Math.round((confidenceSum / total) * 10000) / 10000 };
}

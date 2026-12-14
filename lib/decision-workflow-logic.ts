/**
 * Sprint 20 — Decision Workflow + Knowledge Import, reine Logik.
 * Keine DB-/Netzwerk-Calls. Kein Auto-Approve: Uebergaenge sind explizit.
 */
import { KNOWLEDGE_KINDS, isKnowledgeKind, type KnowledgeKind } from "./decision-knowledge-logic";

export const DECISION_WORKFLOW = ["proposed", "approved", "rejected", "implemented", "superseded"] as const;
export type DecisionWorkflowStatus = (typeof DECISION_WORKFLOW)[number];
export function isWorkflowStatus(v: unknown): v is DecisionWorkflowStatus {
  return typeof v === "string" && (DECISION_WORKFLOW as readonly string[]).includes(v);
}
const TRANSITIONS: Record<DecisionWorkflowStatus, readonly DecisionWorkflowStatus[]> = {
  proposed: ["approved", "rejected", "superseded"],
  approved: ["implemented", "superseded"],
  rejected: [],
  implemented: ["superseded"],
  superseded: [],
};
/** Nur erlaubte Uebergaenge; unbekannte Status / Selbst-Uebergang = false. */
export function canTransitionDecision(from: string, to: string): boolean {
  if (!isWorkflowStatus(from) || !isWorkflowStatus(to) || from === to) return false;
  return TRANSITIONS[from].includes(to);
}
export type WorkflowDecisionLike = { id?: number; status?: string | null; roiCents?: number | string | null };

export type DecisionWorkflow = { byStatus: Record<DecisionWorkflowStatus, number>; pendingReview: number; roiTotalCents: number; withRoi: number; withoutRoi: number };
/** Kennzahlen; roiTotalCents summiert nur erfasste (nicht-null) ROI-Werte. */
export function buildDecisionWorkflow(decisions: readonly WorkflowDecisionLike[]): DecisionWorkflow {
  const byStatus = { proposed: 0, approved: 0, rejected: 0, implemented: 0, superseded: 0 } as Record<DecisionWorkflowStatus, number>;
  let roiTotalCents = 0, withRoi = 0;
  for (const d of decisions) {
    if (isWorkflowStatus(d.status)) byStatus[d.status] += 1;
    if (d.roiCents !== null && d.roiCents !== undefined) { const c = Number(d.roiCents); if (Number.isFinite(c)) { roiTotalCents += c; withRoi += 1; } }
  }
  return { byStatus, pendingReview: byStatus.proposed, roiTotalCents, withRoi, withoutRoi: decisions.length - withRoi };
}
export type KnowledgeImportInput = { kind: string; title: string; content: string; tags?: string[] };
export type KnowledgeImportResult = { ok: true; value: { kind: KnowledgeKind; title: string; content: string; tags: string[] } } | { ok: false; error: string };
/** Validiert Wissen-Import (Kind, Titel 3..220, Content 1..20000, Tags max 20). */
export function buildKnowledgeImport(input: KnowledgeImportInput): KnowledgeImportResult {
  if (!isKnowledgeKind(input.kind)) return { ok: false, error: `kind muss einer von ${KNOWLEDGE_KINDS.join(", ")} sein.` };
  const title = (input.title ?? "").trim();
  if (title.length < 3 || title.length > 220) return { ok: false, error: "Titel braucht 3 bis 220 Zeichen." };
  const content = input.content ?? "";
  if (content.trim().length < 1 || content.length > 20000) return { ok: false, error: "Content braucht 1 bis 20000 Zeichen." };
  const tags = [...new Set((input.tags ?? []).filter((t): t is string => typeof t === "string").map((t) => t.trim().slice(0, 60)).filter((t) => t.length > 0))].slice(0, 20);
  return { ok: true, value: { kind: input.kind, title, content, tags } };
}
// Re-Export, damit Router/Service nur diese Datei importieren muessen.
export { KNOWLEDGE_KINDS };

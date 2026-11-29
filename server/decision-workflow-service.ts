/**
 * Sprint 20 — Decision Workflow + Knowledge Import, Persistenz.
 * Decisions via listDecisions, Wissen via createKnowledge
 * (beide aus decision-knowledge-service importiert).
 * Ohne DB: PRECONDITION_FAILED. Kein Auto-Approve.
 */
import { TRPCError } from "@trpc/server";
import { buildDecisionWorkflow, buildKnowledgeImport, canTransitionDecision } from "../lib/decision-workflow-logic";
import { createKnowledge, listDecisions, updateDecisionStatus } from "./decision-knowledge-service";

/** Workflow-Kennzahlen ueber die letzten 500 Entscheidungen. */
export async function getDecisionWorkflow() {
  const decisions = await listDecisions(500);
  return buildDecisionWorkflow(decisions);
}
export type ImportKnowledgeInput = { kind: string; title: string; content: string; tags?: string[]; confidence?: number; actorOpenId?: string };
/** Wissen importieren: erst validieren (BAD_REQUEST), dann createKnowledge. */
export async function importKnowledge(input: ImportKnowledgeInput) {
  const built = buildKnowledgeImport({ kind: input.kind, title: input.title, content: input.content, tags: input.tags });
  if (!built.ok) throw new TRPCError({ code: "BAD_REQUEST", message: built.error });
  return createKnowledge({ ...built.value, confidence: input.confidence });
}

export type UpdateWorkflowInput = { id: number; to: string; actorOpenId?: string };
/** Statuswechsel nur bei erlaubtem Uebergang (sonst BAD_REQUEST). */
export async function updateDecisionWorkflow(input: UpdateWorkflowInput) {
  if (!Number.isInteger(input.id) || input.id <= 0) throw new TRPCError({ code: "BAD_REQUEST", message: "id muss eine positive ganze Zahl sein." });
  const rows = await listDecisions(500);
  const current = rows.find((r) => r.id === input.id);
  if (!current) return updateDecisionStatus(input.id, input.to);
  if (!canTransitionDecision(current.status, input.to)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Uebergang ${current.status} -> ${input.to} nicht erlaubt.` });
  }
  return updateDecisionStatus(input.id, input.to);
}
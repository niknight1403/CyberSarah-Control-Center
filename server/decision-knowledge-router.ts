/**
 * CyberSarah OS v5 — Decision Center + Knowledge Explorer, tRPC-Endpunkte.
 *
 * Alle Endpunkte sind admin-geschuetzt und typisiert: decisions/timeline/
 * knowledge/knowledgeSummary sind Queries, createKnowledge und
 * updateDecisionStatus sind die einzigen Mutationen. Ohne DB melden sie
 * ehrlich PRECONDITION_FAILED (Fail-Closed im Service).
 */
import { z } from "zod";

import { adminProcedure, router } from "./_core/trpc";
import {
  DECISION_STATUSES,
  KNOWLEDGE_KINDS,
} from "../lib/decision-knowledge-logic";
import {
  createKnowledge,
  getDecisionTimeline,
  getKnowledgeSummary,
  listDecisions,
  listKnowledge,
  updateDecisionStatus,
} from "./decision-knowledge-service";

const statusSchema = z.enum(DECISION_STATUSES);
const kindSchema = z.enum(KNOWLEDGE_KINDS);

export const decisionKnowledgeRouter = router({
  /** Entscheidungs-Log, neueste zuerst; optional per Status gefiltert. */
  decisions: adminProcedure
    .input(
      z
        .object({
          limit: z.number().int().min(1).max(500).default(50),
          status: statusSchema.optional(),
        })
        .optional(),
    )
    .query(({ input }) => listDecisions(input?.limit ?? 50, input?.status)),

  /** Chronologische Timeline mit ageDays + roiLabel (null -> kein ROI erfasst). */
  timeline: adminProcedure.query(() => getDecisionTimeline()),

  /** Wissen durchsuchen: optional Kind + Suchbegriff (Titel/Content/Tags). */
  knowledge: adminProcedure
    .input(
      z
        .object({
          limit: z.number().int().min(1).max(500).default(50),
          kind: kindSchema.optional(),
          query: z.string().trim().max(200).optional(),
        })
        .optional(),
    )
    .query(({ input }) =>
      listKnowledge(input?.limit ?? 50, input?.kind ?? null, input?.query ?? null),
    ),

  /** Kennzahlen ueber das gesamte Wissen (total, byKind, avgConfidence). */
  knowledgeSummary: adminProcedure.query(() => getKnowledgeSummary()),

  /** Neuen Wissenseintrag anlegen (Titel 3..220, Content 1..20000). */
  createKnowledge: adminProcedure
    .input(
      z.object({
        kind: kindSchema,
        title: z.string().trim().min(3).max(220),
        content: z.string().trim().min(1).max(20000),
        tags: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
        confidence: z.number().min(0).max(1).optional(),
      }),
    )
    .mutation(({ input }) => createKnowledge(input)),

  /** Status einer Entscheidung aendern — nur erlaubte Status (Zod-Enum). */
  updateDecisionStatus: adminProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        status: statusSchema,
      }),
    )
    .mutation(({ input }) => updateDecisionStatus(input.id, input.status)),
});

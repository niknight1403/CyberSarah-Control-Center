/**
 * Sprint 346 — Freigabe-Queue-Router: Lesen der autonomen Entwuerfe und
 * die menschliche Entscheidung (approve/reject). runNow ist admin-only
 * und startet einen Engine-Lauf sofort statt auf den Cron zu warten.
 */
import { z } from "zod";

import { DRAFT_ENGINE_RUN_NOW_BUDGET_MS, decideDraft, listDraftQueue, restorePendingDraft, runDraftEngine } from "./draft-engine";
import { buildDraftQueueView, type DraftRow } from "../lib/draft-engine-logic";
import { adminProcedure, router } from "./_core/trpc";
import { enqueueApprovedContentDraft, findPublishingJobForSourceDraft } from "./publishing-service";

function serializeRow(row: Awaited<ReturnType<typeof listDraftQueue>>[number]): DraftRow {
  return {
    id: row.id,
    kind: row.kind as DraftRow["kind"],
    title: row.title,
    payload: row.payload as DraftRow["payload"],
    status: row.status as DraftRow["status"],
    createdAtMs: row.createdAt instanceof Date ? row.createdAt.getTime() : new Date(row.createdAt).getTime(),
    decidedAtMs: row.decidedAt instanceof Date ? row.decidedAt.getTime() : row.decidedAt ? new Date(row.decidedAt).getTime() : null,
  };
}

export const draftEngineRouter = router({
  /** Freigabe-Queue: pending nach Art gruppiert + bereits entschieden. */
  queue: adminProcedure.query(async () => {
    const rows = (await listDraftQueue(60)).map(serializeRow);
    const view = buildDraftQueueView(rows, Date.now());
    // Label-Funktionen bleiben Client-seitig (lib/draft-engine-logic) —
    // ueber tRPC wandern nur serialisierbare Daten.
    return view;
  }),

  /** Entscheidung ueber einen pending-Entwurf — nur Menschen. */
  decide: adminProcedure
    .input(z.object({ id: z.number().int().positive(), action: z.enum(["approve", "reject"]) }))
    .mutation(async ({ input, ctx }) => {
      const decidedBy = ctx.user.openId;
      const row = await decideDraft(input.id, input.action, String(decidedBy));
      if (!row) return { ok: false as const, reason: "Entwurf nicht (mehr) offen — vielleicht schon entschieden." };
      let processing: { inserted: boolean; jobId: number | null } | null = null;
      if (input.action === "approve" && row.kind === "content") {
        const payload = row.payload as { personaId?: unknown; platform?: unknown; topic?: unknown; content?: unknown };
        if ([payload.personaId, payload.platform, payload.topic, payload.content].every((value) => typeof value === "string")) {
          try {
            processing = await enqueueApprovedContentDraft(String(decidedBy), {
              id: row.id, personaId: String(payload.personaId), platform: String(payload.platform),
              topic: String(payload.topic), content: String(payload.content),
            });
          } catch (error) {
            // A response can be lost after the insert committed, or a
            // reconciler can enqueue concurrently. Never reopen/reject a
            // draft when an executable job already exists for this source.
            const existingJobId = await findPublishingJobForSourceDraft(row.id);
            if (existingJobId !== null) {
              return {
                ok: true as const,
                row: serializeRow(row),
                processing: { inserted: false, jobId: existingJobId },
              };
            }
            const restored = await restorePendingDraft(row.id, String(decidedBy));
            const detail = error instanceof Error ? error.message : "unbekannter Fehler";
            return {
              ok: false as const,
              reason: restored
                ? `Freigabe nicht abgeschlossen: Publishing-Queue konnte nicht erstellt werden (${detail}). Der Entwurf bleibt offen.`
                : `Freigabe konnte nicht verifiziert abgeschlossen werden (${detail}). Bitte Queue und Entwurf prüfen.`,
              processing: null,
            };
          }
        }
      }
      return { ok: true as const, row: serializeRow(row), processing };
    }),

  /**
   * Admin-Trigger: Engine sofort ausfuehren (sonst Cron).
   * Bewusst mit kleinem Zeitbudget: der Aufruf sitzt in der Oberflaeche und
   * muss antworten. Bleibt Arbeit offen, sagt der Bericht das ehrlich
   * (`truncated`) statt den Knopf minutenlang drehen zu lassen.
   */
  runNow: adminProcedure.mutation(async () => {
    const startedAt = Date.now();
    const result = await runDraftEngine({ budgetMs: DRAFT_ENGINE_RUN_NOW_BUDGET_MS });
    return { ok: true as const, result, durationMs: Date.now() - startedAt };
  }),
});

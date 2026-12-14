/**
 * CyberSarah OS v5 — Mission Builder, tRPC-Endpunkte (Etappe 2).
 *
 * Alle Endpunkte sind admin-geschuetzt und typisiert; der Schauspieler
 * (ctx.user.openId) wird an den Service durchgereicht (Audit in
 * agent_events). Ohne DB melden sie ehrlich PRECONDITION_FAILED.
 */
import { z } from "zod";

import { adminProcedure, router } from "./_core/trpc";
import {
  advanceMission,
  createMission,
  getMission,
  listMissions,
  updateMissionProgress,
} from "./mission-service";

const idInput = z.object({ id: z.number().int().positive() });

export const missionRouter = router({
  /** Mission anlegen (draft, Phase governor) — Plan wird deterministisch erstellt. */
  create: adminProcedure
    .input(
      z.object({
        goal: z.string().trim().min(5).max(500),
        audience: z.string().trim().max(500).optional(),
        offer: z.string().trim().max(500).optional(),
        budgetCents: z.number().int().min(0).optional(),
      }),
    )
    .mutation(({ ctx, input }) => createMission(input, ctx.user?.openId)),

  /** Missions, neueste zuerst. */
  list: adminProcedure
    .input(z.object({ limit: z.number().int().min(1).max(200).default(50) }).optional())
    .query(({ input }) => listMissions(input?.limit ?? 50)),

  /** Eine Mission inkl. Events (letzte 100) und Decisions, NOT_FOUND wenn fehlt. */
  get: adminProcedure.input(idInput).query(({ input }) => getMission(input.id)),

  /** Genau eine Phase weiter (governor->strategy->content->revenue->done). */
  advance: adminProcedure
    .input(idInput)
    .mutation(({ ctx, input }) => advanceMission(input.id, ctx.user?.openId)),

  /** Fortschritt (0..100) und optional Confidence (0..1) setzen. */
  setProgress: adminProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        progressPct: z.number().min(0).max(100),
        confidence: z.number().min(0).max(1).optional(),
      }),
    )
    .mutation(({ input }) => updateMissionProgress(input.id, input.progressPct, input.confidence)),
});

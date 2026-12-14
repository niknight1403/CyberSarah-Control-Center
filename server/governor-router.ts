/**
 * CyberSarah OS v5 — Governor-Orchestrator, tRPC-Endpunkte (Etappe 1).
 *
 * Alle Endpunkte sind admin-geschuetzt (wie die Revenue-Router) und
 * typisiert: overview/agents/events sind Queries, transition ist die
 * einzige Mutation und validiert Status + Confidence ueber Zod und
 * die reine Logik in lib/governor-logic.ts.
 */
import { z } from "zod";

import { adminProcedure, router } from "./_core/trpc";
import {
  getGovernorOverview,
  listGovernorAgents,
  listGovernorEvents,
  transitionGovernorAgent,
} from "./governor-service";
import { GOVERNOR_AGENT_KEYS, GOVERNOR_AGENT_STATUSES } from "../lib/governor-logic";

const agentKeySchema = z.enum(GOVERNOR_AGENT_KEYS);
const statusSchema = z.enum(GOVERNOR_AGENT_STATUSES);

export const governorRouter = router({
  /** Vollstaendiger Governor-Stand: Agenten + Summary + letzte Events. */
  overview: adminProcedure.query(getGovernorOverview),

  /** Die 7 Agenten mit aktuellem Status und Confidence. */
  agents: adminProcedure.query(listGovernorAgents),

  /** Letzte Agenten-Events (append-only Ledger), neuste zuerst. */
  events: adminProcedure
    .input(z.object({ limit: z.number().int().min(1).max(200).default(50) }))
    .query(({ input }) => listGovernorEvents(input.limit)),

  /**
   * Zustaendebergang eines Agenten (z. B. strategy -> active).
   * Illegale Uebergaenge (blocked -> active, completed -> active, ...)
   * werden mit BAD_REQUEST abgelehnt; ohne DB mit PRECONDITION_FAILED.
   */
  transition: adminProcedure
    .input(
      z.object({
        agentKey: agentKeySchema,
        to: statusSchema,
        confidence: z.number().min(0).max(1).optional(),
        reason: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      transitionGovernorAgent({ ...input, actorOpenId: ctx.user?.openId }),
    ),
});

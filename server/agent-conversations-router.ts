/**
 * CyberSarah OS v5 — Agent Conversations, tRPC-Endpunkte.
 *
 * Alle Endpunkte sind admin-geschuetzt (wie die Governor-/Revenue-Router)
 * und typisiert: list/graph/messages sind reine Queries (Live-Stream per
 * Polling auf dem Client). Ohne DB melden sie PRECONDITION_FAILED.
 */
import { z } from "zod";

import { GOVERNOR_AGENT_KEYS } from "../lib/governor-logic";
import { adminProcedure, router } from "./_core/trpc";
import { getAgentMessages, getConversationGraph, listConversations } from "./agent-conversations-service";

export const agentConversationsRouter = router({
  /** Alle Conversations (Agenten + letzte Nachrichten) + Summary. */
  list: adminProcedure.query(listConversations),

  /** Interaktiver Chat-Graph der 7 Governor-Agenten. */
  graph: adminProcedure.query(getConversationGraph),

  /** Nachrichten eines einzelnen Agenten (Limit 1..100, Default 50). */
  messages: adminProcedure
    .input(
      z.object({
        agentKey: z.enum(GOVERNOR_AGENT_KEYS),
        limit: z.number().int().min(1).max(100).default(50),
      }),
    )
    .query(({ input }) => getAgentMessages(input.agentKey, input.limit)),
});

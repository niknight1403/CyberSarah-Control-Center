/**
 * CyberSarah OS v5 — Agent Conversations, Persistenz.
 *
 * Liest die Governor-Agenten (Tabelle `agents`) und das append-only
 * Event-Ledger (`agent_events`) und gruppiert sie ueber die reine Logik in
 * lib/agent-conversations-logic.ts. Ehrliches Fail-Closed: ohne
 * DATABASE_URL gibt es keine erfundenen Conversations — alle Lese-Funktionen
 * melden PRECONDITION_FAILED. Keine Secrets hier.
 */
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";

import { agentEvents, agents } from "../drizzle/schema";
import {
  buildChatGraph,
  buildConversations,
  summarizeConversations,
  MAX_MESSAGES_PER_AGENT,
  type AgentConversation,
  type ChatGraph,
  type ConversationMessage,
  type ConversationSummary,
} from "../lib/agent-conversations-logic";
import { getDb } from "./db";

function requireDb() {
  return getDb().then((db) => {
    if (!db) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Datenbank ist nicht konfiguriert. Agent Conversations nicht verfuegbar.",
      });
    }
    return db;
  });
}

/** Alle Agenten + die letzten 500 Events (DESC) aus der DB laden. */
async function loadAgentsAndEvents() {
  const db = await requireDb();
  const [agentRows, eventRows] = await Promise.all([
    db.select().from(agents),
    db.select().from(agentEvents).orderBy(desc(agentEvents.createdAt), desc(agentEvents.id)).limit(500),
  ]);
  return { agentRows, eventRows };
}

export type ConversationsResult = {
  conversations: AgentConversation[];
  summary: ConversationSummary;
  generatedAt: string;
};

/** Alle Conversations: Agenten mit ihren letzten Nachrichten (Live-Stream). */
export async function listConversations(): Promise<ConversationsResult> {
  const { agentRows, eventRows } = await loadAgentsAndEvents();
  const conversations = buildConversations({
    agents: agentRows.map((row) => ({
      key: row.key,
      name: row.name,
      role: row.role,
      status: row.status,
      confidence: row.confidence,
    })),
    events: eventRows.map((row) => ({
      id: row.id,
      agentKey: row.agentKey,
      eventType: row.eventType,
      confidence: row.confidence,
      actorOpenId: row.actorOpenId,
      payload: row.payload,
      createdAt: row.createdAt,
    })),
    maxMessages: MAX_MESSAGES_PER_AGENT,
  });
  return {
    conversations,
    summary: summarizeConversations(conversations),
    generatedAt: new Date().toISOString(),
  };
}

/** Interaktiver Chat-Graph der 7 Governor-Agenten (Kette + governor->risk). */
export async function getConversationGraph(): Promise<ChatGraph> {
  const { conversations } = await listConversations();
  return buildChatGraph(conversations);
}

/** Nachrichten eines einzelnen Agenten (neueste zuerst, Limit 1..100). */
export async function getAgentMessages(agentKey: string, limit = 50): Promise<ConversationMessage[]> {
  const db = await requireDb();
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const rows = await db
    .select()
    .from(agentEvents)
    .where(eq(agentEvents.agentKey, agentKey))
    .orderBy(desc(agentEvents.createdAt), desc(agentEvents.id))
    .limit(safeLimit);
  const [conversations] = buildConversations({
    agents: [{ key: agentKey, name: agentKey }],
    events: rows.map((row) => ({
      id: row.id,
      agentKey: row.agentKey,
      eventType: row.eventType,
      confidence: row.confidence,
      actorOpenId: row.actorOpenId,
      payload: row.payload,
      createdAt: row.createdAt,
    })),
    maxMessages: safeLimit,
  }).map((conversation) => conversation.messages);
  return conversations ?? [];
}

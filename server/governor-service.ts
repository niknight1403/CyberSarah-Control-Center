/**
 * CyberSarah OS v5 — Governor-Orchestrator, Persistenz (Etappe 1).
 *
 * Liest/schreibt die 7 Governor-Agenten (Tabelle `agents`) und das
 * append-only Event-Ledger (`agent_events`). Alle Zustaendeuebergaenge
 * werden von der reinen Logik in lib/governor-logic.ts validiert;
 * dieser Service uebersetzt deren Resultate in TRPCError.
 *
 * Ehrliches Fail-Closed: ohne DATABASE_URL gibt es keine erfundenen
 * Zustaende — Lese-Endpunkte melden PRECONDITION_FAILED.
 */
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";

import { agentEvents, agents } from "../drizzle/schema";
import {
  GOVERNOR_AGENTS,
  applyTransition,
  buildGovernorState,
  isGovernorAgentKey,
  listGovernorAgentsInOrder,
  summarizeGovernorState,
  type GovernorAgentKey,
  type GovernorAgentStatus,
  type GovernorAgentState,
  type GovernorState,
} from "../lib/governor-logic";
import { getDb } from "./db";

function requireDb() {
  return getDb().then((db) => {
    if (!db) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Datenbank ist nicht konfiguriert. Governor-Zustand nicht verfuegbar.",
      });
    }
    return db;
  });
}

function stateFromRows(
  rows: readonly { key: string; status: string; confidence: string | null }[],
): GovernorState {
  return buildGovernorState(
    rows.map((row) => ({
      key: row.key,
      status: row.status,
      confidence: row.confidence === null ? 0 : Number(row.confidence),
    })),
  );
}

function toAgentList(state: GovernorState): GovernorAgentState[] {
  return listGovernorAgentsInOrder().map((definition) => state[definition.key]);
}

/** Alle 7 Agenten mit aktuellem Status und Confidence (Seed-Defaults, falls DB leer). */
export async function listGovernorAgents(): Promise<GovernorAgentState[]> {
  const db = await requireDb();
  const rows = await db.select().from(agents);
  if (rows.length === 0) {
    return listGovernorAgentsInOrder().map((definition) => ({
      key: definition.key,
      status: "idle" as const,
      confidence: 0,
    }));
  }
  return toAgentList(stateFromRows(rows));
}

export type GovernorOverview = {
  agents: GovernorAgentState[];
  summary: ReturnType<typeof summarizeGovernorState>;
  recentEvents: Awaited<ReturnType<typeof listGovernorEvents>>;
  generatedAt: string;
};

export async function getGovernorOverview(): Promise<GovernorOverview> {
  const [agentList, events] = await Promise.all([listGovernorAgents(), listGovernorEvents(50)]);
  const state = buildGovernorState(
    agentList.map((agent) => ({ key: agent.key, status: agent.status, confidence: agent.confidence })),
  );
  return {
    agents: agentList,
    summary: summarizeGovernorState(state),
    recentEvents: events,
    generatedAt: new Date().toISOString(),
  };
}

export async function listGovernorEvents(limit = 50) {
  const db = await requireDb();
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  return db
    .select()
    .from(agentEvents)
    .orderBy(desc(agentEvents.createdAt), desc(agentEvents.id))
    .limit(safeLimit);
}

export type TransitionGovernorAgentInput = {
  agentKey: GovernorAgentKey;
  to: GovernorAgentStatus;
  confidence?: number;
  reason?: string;
  actorOpenId?: string;
};

/**
 * Fuehrt einen validierten Zustaendebergang aus: prueft canTransition
 * gegen den persistierten Status, schreibt die agent_events-Zeile und
 * aktualisiert die agents-Zeile. Leere DB -> Agenten werden mit den
 * Seed-Defaults angelegt (idle), damit der erste Uebergang ehrlich ist.
 */
export async function transitionGovernorAgent(input: TransitionGovernorAgentInput) {
  if (!isGovernorAgentKey(input.agentKey)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Unbekannter Governor-Agent: ${input.agentKey}` });
  }
  const db = await requireDb();
  const [existing] = await db.select().from(agents).where(eq(agents.key, input.agentKey)).limit(1);
  if (!existing) {
    const definition = GOVERNOR_AGENTS.find((agent) => agent.key === input.agentKey);
    await db.insert(agents).values({
      key: input.agentKey,
      name: definition?.name ?? input.agentKey,
      role: definition?.role ?? "",
      status: "idle",
      confidence: "0",
    });
  }
  const rows = await db.select().from(agents);
  const state = stateFromRows(rows);
  const result = applyTransition(state, input.agentKey, input.to, input.confidence);
  if (!result.ok) {
    throw new TRPCError({ code: "BAD_REQUEST", message: result.error });
  }
  const [updated] = await db
    .update(agents)
    .set({ status: input.to, confidence: String(result.agent.confidence), updatedAt: new Date() })
    .where(eq(agents.key, input.agentKey))
    .returning();
  const [event] = await db
    .insert(agentEvents)
    .values({
      agentKey: input.agentKey,
      eventType: "transition",
      confidence: String(result.agent.confidence),
      actorOpenId: input.actorOpenId ?? null,
      payload: {
        from: state[input.agentKey].status,
        to: input.to,
        reason: input.reason?.trim().slice(0, 500) ?? null,
      },
    })
    .returning();
  return { agent: updated ?? result.agent, event: event ?? null };
}

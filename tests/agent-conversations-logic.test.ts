import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildChatGraph,
  buildConversations,
  filterConversations,
  summarizeConversations,
  type AgentConversation,
  type ConversationAgentInput,
  type ConversationEventInput,
} from "../lib/agent-conversations-logic";
import { GOVERNOR_AGENT_KEYS } from "../lib/governor-logic";
import { getConversationGraph, listConversations } from "../server/agent-conversations-service";

const AGENTS: ConversationAgentInput[] = [
  { key: "governor", name: "Governor", role: "Koordiniert Missionen", status: "active", confidence: "0.9000" },
  { key: "strategy", name: "Strategy", role: "Strategien umsetzen", status: "blocked", confidence: 0.4 },
  { key: "risk", name: "Risk", role: "Guardrails prüfen", status: "idle", confidence: 0 },
];

function event(overrides: Partial<ConversationEventInput> & { id: number }): ConversationEventInput {
  return {
    agentKey: "governor",
    eventType: "transition",
    confidence: 0.8,
    actorOpenId: "actor-1",
    payload: {},
    createdAt: "2026-01-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("Agent Conversations — Logik", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("gruppiert Events je Agent, neueste zuerst", () => {
    const conversations = buildConversations({
      agents: AGENTS,
      events: [
        event({ id: 1, createdAt: "2026-01-01T09:00:00.000Z" }),
        event({ id: 2, createdAt: "2026-01-01T11:00:00.000Z" }),
        event({ id: 3, agentKey: "strategy", createdAt: "2026-01-01T10:00:00.000Z" }),
      ],
    });
    const governor = conversations.find((item) => item.agentKey === "governor");
    expect(governor?.messages.map((message) => message.id)).toEqual([2, 1]);
    expect(governor?.lastEventAt).toBe("2026-01-01T11:00:00.000Z");
    expect(governor?.messageCount).toBe(2);
    expect(governor?.confidence).toBeCloseTo(0.9);
    // Agent ohne Events erscheint trotzdem mit leerer Nachrichtenliste.
    const risk = conversations.find((item) => item.agentKey === "risk");
    expect(risk?.messages).toEqual([]);
    expect(risk?.lastEventAt).toBeNull();
  });

  it("begrenzt Nachrichten je Agent auf maxMessages (Default 50)", () => {
    const manyEvents = Array.from({ length: 60 }, (_, index) =>
      event({ id: index + 1, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString() }),
    );
    const [defaultLimited] = buildConversations({ agents: AGENTS, events: manyEvents });
    expect(defaultLimited.messages).toHaveLength(50);
    expect(defaultLimited.messages[0]?.id).toBe(60);
    const [limited] = buildConversations({ agents: AGENTS, events: manyEvents, maxMessages: 5 });
    expect(limited.messageCount).toBe(5);
  });

  it("baut den Chat-Graph mit 7 Nodes und Kette plus governor->risk", () => {
    const conversations = buildConversations({ agents: AGENTS, events: [] });
    const graph: ReturnType<typeof buildChatGraph> = buildChatGraph(conversations);
    expect(graph.nodes).toHaveLength(7);
    expect(graph.nodes.map((node) => node.key)).toEqual([...GOVERNOR_AGENT_KEYS]);
    expect(graph.edges).toContainEqual({ from: "governor", to: "strategy" });
    expect(graph.edges).toContainEqual({ from: "governor", to: "risk" });
    expect(graph.edges).toContainEqual({ from: "evolution", to: "risk" });
    expect(graph.nodes.find((node) => node.key === "governor")).toMatchObject({ status: "active" });
  });

  it("summiert Conversations (Aktiv/Blockiert/Nachrichten)", () => {
    const conversations: AgentConversation[] = buildConversations({
      agents: AGENTS,
      events: [event({ id: 1 }), event({ id: 2, agentKey: "strategy" })],
    });
    expect(summarizeConversations(conversations)).toEqual({
      totalAgents: 3,
      activeAgents: 1,
      totalMessages: 2,
      blockedAgents: 1,
    });
    expect(summarizeConversations([])).toEqual({
      totalAgents: 0,
      activeAgents: 0,
      totalMessages: 0,
      blockedAgents: 0,
    });
  });

  it("filtert case-insensitiv auf Name/Rolle/Key; leer gibt alle zurück", () => {
    const conversations = buildConversations({ agents: AGENTS, events: [] });
    expect(filterConversations(conversations, "")).toHaveLength(3);
    expect(filterConversations(conversations, "  ")).toHaveLength(3);
    expect(filterConversations(conversations, "STRATEGY").map((item) => item.agentKey)).toEqual(["strategy"]);
    expect(filterConversations(conversations, "guardrails").map((item) => item.agentKey)).toEqual(["risk"]);
    expect(filterConversations(conversations, "gov").map((item) => item.agentKey)).toEqual(["governor"]);
    expect(filterConversations(conversations, "unbekannt")).toEqual([]);
  });

  it("meldet ohne Datenbank ehrlich PRECONDITION_FAILED (Fail-Closed)", async () => {
    vi.stubEnv("DATABASE_URL", "");
    await expect(listConversations()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    await expect(getConversationGraph()).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});

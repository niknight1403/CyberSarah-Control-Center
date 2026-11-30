/**
 * CyberSarah OS v5 — Agent Conversations, reine Logik.
 *
 * Gruppiert das agent_events-Ledger je Governor-Agent zu „Conversations"
 * (Live-Stream) und baut daraus den interaktiven Chat-Graph der 7 Agenten.
 * Dieses Modul enthaelt KEINE Datenbank- oder Netzwerk-Calls — Persistenz
 * liegt in server/agent-conversations-service.ts, Endpunkte in
 * server/agent-conversations-router.ts.
 */

import { GOVERNOR_AGENT_KEYS, GOVERNOR_AGENTS, isGovernorAgentKey } from "./governor-logic";

/** Eine einzelne Nachricht/Eintrag aus dem agent_events-Ledger. */
export type ConversationMessage = {
  id: number;
  agentKey: string;
  eventType: string;
  confidence: number;
  actorOpenId: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
};

/** Eine Conversation: Agenten-Stammdaten plus seine (begrenzten) Nachrichten. */
export type AgentConversation = {
  agentKey: string;
  name: string;
  role: string;
  status: string;
  confidence: number;
  lastEventAt: string | null;
  messageCount: number;
  messages: ConversationMessage[];
};

/** Eingabe-Typ fuer einen Agenten (Rohdaten aus der agents-Tabelle). */
export type ConversationAgentInput = {
  key: string;
  name: string;
  role?: string | null;
  status?: string | null;
  confidence?: number | string | null;
};

/** Eingabe-Typ fuer ein Event (Rohdaten aus der agent_events-Tabelle). */
export type ConversationEventInput = {
  id: number;
  agentKey: string;
  eventType: string;
  confidence?: number | string | null;
  actorOpenId?: string | null;
  payload?: Record<string, unknown> | null;
  createdAt: Date | string | number;
};

/** Standard-Limit an Nachrichten je Agent (neueste zuerst). */
export const MAX_MESSAGES_PER_AGENT = 50;

/** Confidence als Zahl in [0, 1] normalisieren; ungueltig wird 0. */
function toConfidence(value: number | string | null | undefined): number {
  const num = typeof value === "string" ? Number(value) : (value ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.min(1, Math.max(0, num));
}

/** Zeitstempel als ISO-String normalisieren (fuer verlaessliche Sortierung). */
function toIso(value: Date | string | number): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString();
}

function toMessage(event: ConversationEventInput): ConversationMessage {
  return {
    id: event.id,
    agentKey: event.agentKey,
    eventType: event.eventType,
    confidence: toConfidence(event.confidence),
    actorOpenId: event.actorOpenId ?? null,
    payload: event.payload ?? {},
    createdAt: toIso(event.createdAt),
  };
}

/** Neueste zuerst: hoehere Zeit, bei Gleichstand hoehere id zuerst. */
function compareNewestFirst(a: ConversationMessage, b: ConversationMessage): number {
  const byTime = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  return byTime !== 0 ? byTime : b.id - a.id;
}


/**
 * Gruppiert Events je Agent. Jeder Agent aus der Eingabe erscheint genau
 * einmal (auch ohne Events); Events von unbekannten Agenten erzeugen eine
 * zusaetzliche Conversation. Nachrichten je Agent sind auf maxMessages
 * (Default 50) begrenzt, neueste zuerst.
 */
export function buildConversations(input: {
  agents: readonly ConversationAgentInput[];
  events: readonly ConversationEventInput[];
  maxMessages?: number;
}): AgentConversation[] {
  const maxMessages = Math.max(1, Math.floor(input.maxMessages ?? MAX_MESSAGES_PER_AGENT));
  const byAgent = new Map<string, ConversationMessage[]>();
  for (const event of input.events) {
    const message = toMessage(event);
    const list = byAgent.get(message.agentKey) ?? [];
    list.push(message);
    byAgent.set(message.agentKey, list);
  }

  const sortedMessages = (agentKey: string): ConversationMessage[] =>
    [...(byAgent.get(agentKey) ?? [])].sort(compareNewestFirst).slice(0, maxMessages);

  const toConversation = (agent: ConversationAgentInput): AgentConversation => {
    const messages = sortedMessages(agent.key);
    return {
      agentKey: agent.key,
      name: agent.name || agent.key,
      role: agent.role ?? "",
      status: agent.status ?? "idle",
      confidence: toConfidence(agent.confidence),
      lastEventAt: messages[0]?.createdAt ?? null,
      messageCount: messages.length,
      messages,
    };
  };

  const conversations = input.agents.map(toConversation);
  const knownKeys = new Set(input.agents.map((agent) => agent.key));
  for (const agentKey of byAgent.keys()) {
    if (knownKeys.has(agentKey)) continue;
    const messages = sortedMessages(agentKey);
    conversations.push({
      agentKey,
      name: agentKey,
      role: "",
      status: "idle",
      confidence: 0,
      lastEventAt: messages[0]?.createdAt ?? null,
      messageCount: messages.length,
      messages,
    });
  }
  return conversations;
}

export type ChatGraphNode = { key: string; label: string; status: string; confidence: number };
export type ChatGraphEdge = { from: string; to: string };
export type ChatGraph = { nodes: ChatGraphNode[]; edges: ChatGraphEdge[] };

/** Kette governor -> strategy -> content -> revenue -> analytics -> evolution -> risk. */
const CHAIN_EDGES: readonly ChatGraphEdge[] = [
  { from: "governor", to: "strategy" },
  { from: "strategy", to: "content" },
  { from: "content", to: "revenue" },
  { from: "revenue", to: "analytics" },
  { from: "analytics", to: "evolution" },
  { from: "evolution", to: "risk" },
];

/**
 * Baut den Chat-Graph: immer die 7 Governor-Agenten in Ausfuehrungs-
 * reihenfolge als Knoten, plus die Kette und die Guardrail-Kante
 * governor -> risk. Status/Confidence kommen aus den Conversations.
 */
export function buildChatGraph(conversations: readonly AgentConversation[]): ChatGraph {
  const byKey = new Map(conversations.map((conversation) => [conversation.agentKey, conversation]));
  const nodes: ChatGraphNode[] = GOVERNOR_AGENT_KEYS.map((key) => {
    const conversation = byKey.get(key);
    const definition = GOVERNOR_AGENTS.find((agent) => agent.key === key);
    return {
      key,
      label: conversation?.name ?? definition?.name ?? key,
      status: conversation?.status ?? "idle",
      confidence: conversation?.confidence ?? 0,
    };
  });
  for (const conversation of conversations) {
    if (isGovernorAgentKey(conversation.agentKey)) continue;
    nodes.push({
      key: conversation.agentKey,
      label: conversation.name,
      status: conversation.status,
      confidence: conversation.confidence,
    });
  }
  return { nodes, edges: [...CHAIN_EDGES, { from: "governor", to: "risk" }] };
}

export type ConversationSummary = {
  totalAgents: number;
  activeAgents: number;
  totalMessages: number;
  blockedAgents: number;
};

/** Kennzahlen ueber alle Conversations (aktive/blockierte Agenten, Nachrichten). */
export function summarizeConversations(conversations: readonly AgentConversation[]): ConversationSummary {
  return {
    totalAgents: conversations.length,
    activeAgents: conversations.filter((conversation) => conversation.status === "active").length,
    totalMessages: conversations.reduce((sum, conversation) => sum + conversation.messageCount, 0),
    blockedAgents: conversations.filter((conversation) => conversation.status === "blocked").length,
  };
}

/**
 * Filtert Conversations case-insensitiv auf Name, Rolle oder Agent-Key.
 * Eine leere Query gibt alle Conversations zurueck.
 */
export function filterConversations(conversations: readonly AgentConversation[], query: string): AgentConversation[] {
  const needle = query.trim().toLocaleLowerCase("de-DE");
  if (needle.length === 0) return [...conversations];
  return conversations.filter(
    (conversation) =>
      conversation.name.toLocaleLowerCase("de-DE").includes(needle) ||
      conversation.role.toLocaleLowerCase("de-DE").includes(needle) ||
      conversation.agentKey.toLocaleLowerCase("de-DE").includes(needle),
  );
}

/**
 * Sprint 19 — Conversations Moderation + Graph Analytics, reine Logik.
 * Keine DB-/Netzwerk-Calls. Flagging nur anhand interner Marker
 * (error/blocked/failed) im Payload-Text — keine erfundenen Regeln.
 */
import type { AgentConversation, ChatGraph, ConversationMessage } from "./agent-conversations-logic";

export type FlagInput = { eventType?: string | null; payload?: unknown };
export type FlagResult = { flagged: boolean; reason: string | null };
export const MODERATION_MARKERS = ["error", "blocked", "failed"] as const;

function payloadText(payload: unknown): string {
  if (payload == null) return "";
  if (typeof payload === "string") return payload.toLocaleLowerCase("de-DE");
  try { return JSON.stringify(payload).toLocaleLowerCase("de-DE"); }
  catch { return String(payload).toLocaleLowerCase("de-DE"); }
}
/** Flaggt nur, wenn der Payload-Text einen internen Marker enthaelt. */
export function flagConversationMessage(input: FlagInput): FlagResult {
  const text = payloadText(input?.payload);
  for (const marker of MODERATION_MARKERS) {
    if (text.includes(marker)) return { flagged: true, reason: marker };
  }
  return { flagged: false, reason: null };
}
export type ModerationSummary = { total: number; flagged: number; byAgent: Record<string, { total: number; flagged: number }> };

/** Zaehlt gesamt/geflaggt je Agent (Agent-Key aus dem Message-Objekt). */
export function summarizeModeration(messages: readonly { agentKey?: string; eventType?: string | null; payload?: unknown }[]): ModerationSummary {
  const byAgent: ModerationSummary["byAgent"] = {};
  let flagged = 0;
  for (const m of messages) {
    const key = m.agentKey ?? "unknown";
    const entry = byAgent[key] ?? { total: 0, flagged: 0 };
    entry.total += 1;
    if (flagConversationMessage(m).flagged) { entry.flagged += 1; flagged += 1; }
    byAgent[key] = entry;
  }
  return { total: messages.length, flagged, byAgent };
}
export type GraphAnalytics = { nodes: ChatGraph["nodes"]; edges: ChatGraph["edges"]; avgConfidence: number; blockedCount: number; activeCount: number };
/** Analytics aus Conversations + Graph; avgConfidence ueber Knoten-Confidence. */
export function buildGraphAnalytics(conversations: readonly AgentConversation[], graph: ChatGraph): GraphAnalytics {
  const nodes = graph?.nodes ?? [];
  const avg = nodes.length === 0 ? 0 : nodes.reduce((s, n) => s + (Number.isFinite(n.confidence) ? n.confidence : 0), 0) / nodes.length;
  return { nodes, edges: graph?.edges ?? [], avgConfidence: Math.round(avg * 10000) / 10000,
    blockedCount: conversations.filter((c) => c.status === "blocked").length,
    activeCount: conversations.filter((c) => c.status === "active").length };
}
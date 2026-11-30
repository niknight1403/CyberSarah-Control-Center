/**
 * CyberSarah OS v5 — Governor-Orchestrator, reine Logik (Etappe 1).
 *
 * Die 7-Agenten-Hierarchie:
 *   Governor (Koordination) -> Strategy -> Content -> Revenue ->
 *   Analytics -> Evolution -> Risk (Guardrails / Kill-Switch in Etappe 4).
 *
 * Dieses Modul enthaelt KEINE Datenbank- oder Netzwerk-Calls, damit die
 * Zustandsuebergaenge deterministisch und unit-testbar bleiben. Die
 * Persistenz liegt in server/governor-service.ts, die tRPC-Endpunkte in
 * server/governor-router.ts.
 */

/** Schluessel der 7 Agenten in Ausfuehrungsreihenfolge. */
export const GOVERNOR_AGENT_KEYS = [
  "governor",
  "strategy",
  "content",
  "revenue",
  "analytics",
  "evolution",
  "risk",
] as const;

export type GovernorAgentKey = (typeof GOVERNOR_AGENT_KEYS)[number];

/** Moegliche Zustaende eines Agenten. */
export const GOVERNOR_AGENT_STATUSES = ["idle", "active", "paused", "blocked", "completed"] as const;

export type GovernorAgentStatus = (typeof GOVERNOR_AGENT_STATUSES)[number];

export type GovernorAgentDefinition = {
  key: GovernorAgentKey;
  name: string;
  role: string;
  order: number;
};

export const GOVERNOR_AGENTS: readonly GovernorAgentDefinition[] = [
  { key: "governor", name: "Governor", role: "Koordiniert Missionen und delegiert an Strategy, Content, Revenue, Analytics, Evolution und Risk.", order: 0 },
  { key: "strategy", name: "Strategy", role: "Wandelt Ziele in ausfuehrbare Strategien und Prioritaeten um.", order: 1 },
  { key: "content", name: "Content", role: "Erzeugt Inhalte und Entwuerfe; keine Veroeffentlichung ohne Human Approval.", order: 2 },
  { key: "revenue", name: "Revenue", role: "Verfolgt Umsatz, Funnel und Monetarisierung; keine Trading-Ausfuehrung.", order: 3 },
  { key: "analytics", name: "Analytics", role: "Misst Ergebnisse, Confidence-Werte und Learnings.", order: 4 },
  { key: "evolution", name: "Evolution", role: "Schlaegt Verbesserungen und Experimente auf Basis der Analytics vor.", order: 5 },
  { key: "risk", name: "Risk", role: "Prueft Budgets, Freigaben und Sicherheits-Guardrails (Kill-Switch in Etappe 4).", order: 6 },
];

export function isGovernorAgentKey(value: string): value is GovernorAgentKey {
  return (GOVERNOR_AGENT_KEYS as readonly string[]).includes(value);
}

export function isGovernorAgentStatus(value: string): value is GovernorAgentStatus {
  return (GOVERNOR_AGENT_STATUSES as readonly string[]).includes(value);
}

/** Begrenzt einen Confidence-Wert hart auf [0, 1]; NaN wird 0. */
export function clampConfidence(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function validateConfidence(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

export type GovernorAgentState = {
  key: GovernorAgentKey;
  status: GovernorAgentStatus;
  confidence: number;
};

/**
 * Erlaubte Zustaendeuebergaenge:
 * - idle      -> active, paused
 * - active    -> paused, blocked, completed, idle
 * - paused    -> active, idle
 * - blocked   -> paused, idle (nur Governor/Risk heben eine Blockade auf)
 * - completed -> idle
 * Alles andere (z. B. blocked -> active, completed -> active) ist verboten.
 */
const ALLOWED_TRANSITIONS: Record<GovernorAgentStatus, readonly GovernorAgentStatus[]> = {
  idle: ["active", "paused"],
  active: ["paused", "blocked", "completed", "idle"],
  paused: ["active", "idle"],
  blocked: ["paused", "idle"],
  completed: ["idle"],
};

export function canTransition(from: GovernorAgentStatus, to: GovernorAgentStatus): boolean {
  if (from === to) return true;
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export type GovernorState = Record<GovernorAgentKey, GovernorAgentState>;

/** Anfangszustand: alle Agenten idle mit Confidence 0. */
export function buildInitialGovernorState(): GovernorState {
  return Object.fromEntries(
    GOVERNOR_AGENT_KEYS.map((key) => [key, { key, status: "idle" as const, confidence: 0 }]),
  ) as GovernorState;
}

/** Baut einen Zustand aus einer (partiellen) Liste; unbekannte Keys werden ignoriert. */
export function buildGovernorState(
  entries: readonly { key: string; status: string; confidence?: number }[],
): GovernorState {
  const state = buildInitialGovernorState();
  for (const entry of entries) {
    if (!isGovernorAgentKey(entry.key)) continue;
    const status: GovernorAgentStatus = isGovernorAgentStatus(entry.status) ? entry.status : "idle";
    state[entry.key] = { key: entry.key, status, confidence: clampConfidence(entry.confidence ?? 0) };
  }
  return state;
}

export type TransitionResult =
  | { ok: true; state: GovernorState; agent: GovernorAgentState }
  | { ok: false; error: string };

/**
 * Wendet einen Zustaendebergang immutabel an. Gibt bei illegalem
 * Uebergang oder unbekanntem Agenten ein Fehler-Resultat zurueck,
 * statt zu werfen — der Service uebersetzt das in TRPCError.
 */
export function applyTransition(
  state: GovernorState,
  agentKey: string,
  to: GovernorAgentStatus,
  confidence?: number,
): TransitionResult {
  if (!isGovernorAgentKey(agentKey)) {
    return { ok: false, error: `Unbekannter Governor-Agent: ${agentKey}` };
  }
  const current = state[agentKey];
  if (!canTransition(current.status, to)) {
    return {
      ok: false,
      error: `Uebergang ${agentKey}: ${current.status} -> ${to} ist nicht erlaubt.`,
    };
  }
  const nextAgent: GovernorAgentState = {
    key: agentKey,
    status: to,
    confidence: clampConfidence(confidence ?? current.confidence),
  };
  return { ok: true, state: { ...state, [agentKey]: nextAgent }, agent: nextAgent };
}

export type GovernorSummary = {
  total: number;
  activeCount: number;
  pausedCount: number;
  blocked: GovernorAgentKey[];
  completedCount: number;
  averageConfidence: number;
  /** Bereit, wenn mindestens ein Agent aktiv ist und keiner blockiert ist. */
  ready: boolean;
};

export function summarizeGovernorState(state: GovernorState): GovernorSummary {
  const agents = GOVERNOR_AGENT_KEYS.map((key) => state[key]);
  const confidenceSum = agents.reduce((sum, agent) => sum + agent.confidence, 0);
  const blocked = agents.filter((agent) => agent.status === "blocked").map((agent) => agent.key);
  const activeCount = agents.filter((agent) => agent.status === "active").length;
  return {
    total: agents.length,
    activeCount,
    pausedCount: agents.filter((agent) => agent.status === "paused").length,
    blocked,
    completedCount: agents.filter((agent) => agent.status === "completed").length,
    averageConfidence: agents.length > 0 ? confidenceSum / agents.length : 0,
    ready: activeCount > 0 && blocked.length === 0,
  };
}

/** Reihenfolge der Agenten fuer UI-/API-Anzeige. */
export function listGovernorAgentsInOrder(): GovernorAgentDefinition[] {
  return [...GOVERNOR_AGENTS].sort((a, b) => a.order - b.order);
}

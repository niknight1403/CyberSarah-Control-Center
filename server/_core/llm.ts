import { createLlmRequestBudget, fetchLlmWithBudget, llmAttemptSignal, LlmRequestTimeout } from "./llm-request-budget";
import { ENV } from "./env";
import { hunterSelected, hunterConfig, hunterChat, hunterModels, syncHunter } from "./hunter-gateway";

import {
  isFreeManagedSource,
  MANAGED_LLM_NO_KEY_MESSAGE,
  resolveManagedLlmEndpoint,
  resolveManagedLlmEndpoints,
  type ManagedLlmEndpoint,
} from "../../lib/managed-llm-fallback-logic";
// Sprint 196 — Synchroner Spiegel des autonomen Route-Rotations-Agenten
// (server/route-rotation-agent.ts). Bewusst NUR das winzige Zustandsmodul:
// kein Import-Zyklus zum Agenten selbst.
import { getRouteRotationPrimary } from "./route-rotation-state";
import { isProviderQuarantined } from "../../lib/live-fix-logic";
import { prioritizeDiscoveredLocalModels, resolveManagedModelCandidates } from "../../lib/managed-model-logic";
import {
  createKeyPoolEntry,
  recordKeyObservation,
  refreshKeyPool,
  type KeyObservation,
  type KeyPoolEntry,
} from "../../lib/key-rotation-logic";
import { evaluateAndNotifyQuotaWarnings, recordProviderCall, recordProviderFailover } from "../provider-metering";
import { diagnoseLlmPoolFailure, isAuthLikeAttempt, type LlmEndpointAttempt } from "../../lib/llm-failure-diagnostics";
import { sendOpsDiscordAlert } from "../ops-alerts";
import { notifyTelegram } from "./telegram";
import { abandonProviderCircuitProbe, providerCircuitAllows, providerCircuitCanAttempt, recordProviderCircuitFailure, recordProviderCircuitSuccess, resetProviderCircuits } from "../../lib/provider-circuit-breaker-logic";

export type Role = "system" | "user" | "assistant" | "tool" | "function";

export type TextContent = {
  type: "text";
  text: string;
};

export type ImageContent = {
  type: "image_url";
  image_url: {
    url: string;
    detail?: "auto" | "low" | "high";
  };
};

export type FileContent = {
  type: "file_url";
  file_url: {
    url: string;
    mime_type?: "audio/mpeg" | "audio/wav" | "application/pdf" | "audio/mp4" | "video/mp4";
  };
};

export type MessageContent = string | TextContent | ImageContent | FileContent;

export type Message = {
  role: Role;
  content: MessageContent | MessageContent[];
  name?: string;
  tool_call_id?: string;
  /** Sprint 88 — Tool-Aufrufe einer vorherigen Assistant-Antwort, die im
   * Multi-Turn-Verlauf mitgesendet werden muessen, damit nachfolgende
   * "tool"-Rollen-Nachrichten korrekt korreliert werden. */
  tool_calls?: ToolCall[];
};

export type Tool = {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
};

export type ToolChoicePrimitive = "none" | "auto" | "required";
export type ToolChoiceByName = { name: string };
export type ToolChoiceExplicit = {
  type: "function";
  function: {
    name: string;
  };
};

export type ToolChoice = ToolChoicePrimitive | ToolChoiceByName | ToolChoiceExplicit;

export type InvokeParams = {
  messages: Message[];
  /** Total provider deadline, including retries, fallback, and discovery. */
  timeoutMs?: number;
  /** Keep this invocation off paid routes even when the global fallback allows them. */
  freeOnly?: boolean;
  tools?: Tool[];
  toolChoice?: ToolChoice;
  tool_choice?: ToolChoice;
  maxTokens?: number;
  max_tokens?: number;
  outputSchema?: OutputSchema;
  output_schema?: OutputSchema;
  responseFormat?: ResponseFormat;
  response_format?: ResponseFormat;
  model?: string;
  thinking?: Record<string, unknown>;
  reasoning?: Record<string, unknown>;
};

export type ToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export type InvokeResult = {
  id: string;
  created: number;
  model: string;
  choices: {
    index: number;
    message: {
      role: Role;
      content: string | (TextContent | ImageContent | FileContent)[];
      tool_calls?: ToolCall[];
    };
    finish_reason: string | null;
  }[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
};

export type JsonSchema = {
  name: string;
  schema: Record<string, unknown>;
  strict?: boolean;
};

export type OutputSchema = JsonSchema;

export type ResponseFormat =
  | { type: "text" }
  | { type: "json_object" }
  | { type: "json_schema"; json_schema: JsonSchema };

// Sprint 151 — Root-Cause-Fix: ensureArray() gab bei null/undefined bisher
// [null]/[undefined] zurueck. Eine Assistant-Nachricht mit reinen
// Tool-Aufrufen hat oft content=null (oder das Feld fehlt komplett, je nach
// Provider), sobald sie im naechsten Runden-Durchlauf erneut normalisiert
// wird (Multi-Turn-Verlauf). normalizeContentPart bekam dann null/undefined
// als "part" und stuerzte mit "Cannot read properties of undefined
// (reading 'type')" ab — der Superagent eskalierte dadurch JEDE Aufgabe
// mit Tool-Aufrufen nach 3 Wiederholungen. Fehlender Inhalt wird jetzt vor
// jeder Content-Verarbeitung erkannt und sicher behandelt.
const ensureArray = (value: MessageContent | MessageContent[] | null | undefined): MessageContent[] => {
  if (value === null || value === undefined || value === "") return [];
  return Array.isArray(value) ? value.filter((part) => part !== null && part !== undefined) : [value];
};

const normalizeContentPart = (part: MessageContent): TextContent | ImageContent | FileContent => {
  if (typeof part === "string") {
    return { type: "text", text: part };
  }

  if (part.type === "text") {
    return part;
  }

  if (part.type === "image_url") {
    return part;
  }

  if (part.type === "file_url") {
    return part;
  }

  throw new Error("Unsupported message content part");
};

const normalizeMessage = (message: Message) => {
  const { role, name, tool_call_id, tool_calls } = message;

  if (role === "tool" || role === "function") {
    const content = ensureArray(message.content)
      .map((part) => (typeof part === "string" ? part : JSON.stringify(part)))
      .join("\n");

    return {
      role,
      name,
      tool_call_id,
      content,
    };
  }

  const contentParts = ensureArray(message.content).map(normalizeContentPart);

  // If there's only text content, collapse to a single string for compatibility.
  // Kein Content (leeres Array, z. B. reine Tool-Call-Antwort) -> null statt
  // eines leeren Arrays, wie von OpenAI-kompatiblen APIs erwartet.
  const collapsedContent = contentParts.length === 0
    ? null
    : contentParts.length === 1 && contentParts[0].type === "text"
      ? contentParts[0].text
      : contentParts;

  // Sprint 88 — eine Assistant-Nachricht mit Tool-Aufrufen muss diese im
  // Multi-Turn-Verlauf mitfuehren, sonst kann der Provider nachfolgende
  // "tool"-Rollen-Nachrichten nicht korrelieren (z. B. OpenAI 400 "missing
  // tool_calls"). content wird bei leerem Text auf null gesetzt, wie von
  // OpenAI-kompatiblen APIs fuer reine Tool-Call-Antworten erwartet.
  if (role === "assistant" && tool_calls && tool_calls.length > 0) {
    return {
      role,
      name,
      content: collapsedContent || null,
      tool_calls,
    };
  }

  return {
    role,
    name,
    content: collapsedContent,
  };
};

const normalizeToolChoice = (
  toolChoice: ToolChoice | undefined,
  tools: Tool[] | undefined,
): "none" | "auto" | ToolChoiceExplicit | undefined => {
  if (!toolChoice) return undefined;

  if (toolChoice === "none" || toolChoice === "auto") {
    return toolChoice;
  }

  if (toolChoice === "required") {
    if (!tools || tools.length === 0) {
      throw new Error("tool_choice 'required' was provided but no tools were configured");
    }

    if (tools.length > 1) {
      throw new Error(
        "tool_choice 'required' needs a single tool or specify the tool name explicitly",
      );
    }

    return {
      type: "function",
      function: { name: tools[0].function.name },
    };
  }

  if ("name" in toolChoice) {
    return {
      type: "function",
      function: { name: toolChoice.name },
    };
  }

  return toolChoice;
};

/**
 * Sprint 53 — Zero-Config: Ohne Forge-Key faellt der Managed-Aufruf
 * automatisch auf den OpenAI-Endpoint zurueck (deterministisch getestet in
 * tests/managed-llm-fallback-logic.test.ts).
 */
/**
 * Sprint 108 — PERMANENTE ZERO-COST-ROUTING-GARANTIE: Der Managed-Pool
 * priorisiert ausnahmslos kostenfreie Endpunkte (Groq > OpenRouter > Gemini).
 * Kostenpflichtige Endpoints (Forge > OpenAI) greifen nur bei explizitem
 * Admin-Override (AI_ALLOW_PAID_LLM_FALLBACK=true) oder als Zero-Config-
 * Notfall, wenn ueberhaupt kein Gratis-Key konfiguriert ist.
 */
const managedLlmEnv = () => ({
  forgeApiUrl: ENV.forgeApiUrl,
  forgeApiKey: ENV.forgeApiKey,
  // Sprint 194 — Custom-Endpoint (Admin-Route, leitet die Gratis-Kette).
  customApiKey: process.env.AI_CUSTOM_API_KEY?.trim() || undefined,
  customBaseUrl: process.env.AI_CUSTOM_BASE_URL?.trim() || undefined,
  openaiBaseUrl: process.env.AI_OPENAI_BASE_URL?.trim() || undefined,
  geminiApiKey: process.env.AI_GEMINI_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim() || undefined,
  openaiApiKey: process.env.AI_OPENAI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim() || undefined,
  groqApiKey: process.env.AI_GROQ_API_KEY?.trim() || process.env.GROQ_API_KEY?.trim() || undefined,
  groqBaseUrl: process.env.AI_GROQ_BASE_URL?.trim() || undefined,
  openrouterApiKey: process.env.AI_OPENROUTER_API_KEY?.trim() || process.env.OPENROUTER_API_KEY?.trim() || undefined,
  openrouterBaseUrl: process.env.AI_OPENROUTER_BASE_URL?.trim() || undefined,
  openrouterReferer: process.env.AI_OPENROUTER_REFERER?.trim() || process.env.APP_BASE_URL?.trim() || undefined,
  allowPaidFallback: process.env.AI_ALLOW_PAID_LLM_FALLBACK?.trim().toLowerCase() === "true",
});

const resolveManagedEndpoint = () => {
  const endpoint = resolveManagedLlmEndpoint(managedLlmEnv());
  if (!endpoint) {
    throw new Error(MANAGED_LLM_NO_KEY_MESSAGE);
  }
  return endpoint;
};


/**
 * Dark-Cyber Zero-Config (Sprint 158): Ist KEIN Cloud-Key konfiguriert
 * (lokal ohne API-Keys), faellt der Managed-Pfad automatisch auf erreichbare
 * lokale LLM-Endpoints zurueck (Ollama, dann LM Studio) — der Chat bleibt
 * ohne externe Setup-Blocker nutzbar. Ist auch lokal nichts erreichbar,
 * gilt weiterhin die klare MANAGED_LLM_NO_KEY-Meldung.
 */
type LocalLlmCandidate = {
  source: "local-ollama" | "local-lmstudio";
  baseUrl: string;
  apiKey: string;
};

const localLlmCandidates = (): LocalLlmCandidate[] => {
  const trim = (value: string | undefined) => value?.trim() || undefined;
  const base = (value: string | undefined, fallback: string) =>
    (trim(value) ?? fallback).replace(/\/+$/, "");
  return [
    {
      source: "local-ollama",
      baseUrl: base(process.env.AI_OLLAMA_BASE_URL ?? process.env.OLLAMA_BASE_URL, "http://127.0.0.1:11434/v1"),
      apiKey: trim(process.env.AI_OLLAMA_API_KEY ?? process.env.OLLAMA_API_KEY) ?? "ollama",
    },
    {
      source: "local-lmstudio",
      baseUrl: base(process.env.AI_LMSTUDIO_BASE_URL ?? process.env.LMSTUDIO_BASE_URL, "http://127.0.0.1:1234/v1"),
      apiKey: "local",
    },
  ];
};

/** Erreichbarkeits-Probe gegen den OpenAI-kompatiblen /models-Endpoint. */
async function probeLocalLlmEndpoint(baseUrl: string, apiKey?: string, budget?: AbortSignal): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4_000);
  try {
    const response = await fetch(`${baseUrl}/models`, {
      signal: budget ? AbortSignal.any([controller.signal, budget]) : controller.signal,
      redirect: "error",
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
    });
    void response.body?.cancel().catch(() => undefined);
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Modell-IDs eines OpenAI-kompatiblen lokalen Endpoints lesen. */
async function listLocalLlmModelIds(baseUrl: string, apiKey?: string, budget?: AbortSignal): Promise<string[]> {
  try {
    const response = await fetch(`${baseUrl}/models`, {
      signal: budget ? llmAttemptSignal(budget, 4_000) : AbortSignal.timeout(4_000),
      redirect: "error",
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as { data?: { id?: unknown }[] };
    return Array.isArray(payload.data)
      ? payload.data.map((entry) => (typeof entry?.id === "string" ? entry.id.trim() : "")).filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

/** Ersten erreichbaren lokalen Endpoint liefern (oder null). */
async function resolveLocalManagedEndpoint(budget?: AbortSignal): Promise<ManagedLlmEndpoint | null> {
  for (const candidate of localLlmCandidates()) {
    if (budget?.aborted) throw new LlmRequestTimeout();
    if (await probeLocalLlmEndpoint(candidate.baseUrl, candidate.apiKey, budget)) {
      return { url: `${candidate.baseUrl}/chat/completions`, apiKey: candidate.apiKey, source: candidate.source };
    }
  }
  return null;
}

/**
 * Sprint 85 — Autonome API-Key-Rotation (Live-Integration der Bibliothek
 * lib/key-rotation-logic.ts): Der Managed-Aufruf verwaltet einen Pool aller
 * konfigurierten Endpoints (Forge > Gemini > OpenAI, kostenpriorisiert).
 * 429 → Cooldown (60 s), 401/402/403 → Key gilt als erschöpft, Latenz und
 * Restguthaben fliessen in den Health-Score ein. invokeLLM rotiert bei
 * Fehlern automatisch auf den naechsten gesunden Key — ohne manuelles
 * Eingreifen und ohne Ausfuehrungskontext zu verlieren.
 */
const managedEndpoints = new Map<string, ManagedLlmEndpoint>();
const managedPool = new Map<string, KeyPoolEntry>();

const maskKeyLabel = (): string => "[REDACTED]";

// Upstream errors can echo credentials, URLs or request payloads. Keep only a
// locally generated classification and the numeric status in outward errors.
function safeHttpAttempt(source: string, status: number, raw: string): LlmEndpointAttempt {
  const authLike = isAuthLikeAttempt({ source, httpStatus: status, message: raw });
  return { source, httpStatus: status, message: authLike ? "invalid_api_key or quota" : `HTTP ${status}` };
}

/** Sprint 115: naechste Quelle in der Kette (fuer Failover-Protokollierung). */
const nextSource = (ordered: { source: string }[], current: string): string | undefined => {
  const index = ordered.findIndex((entry) => entry.source === current);
  return index >= 0 && index + 1 < ordered.length ? ordered[index + 1].source : undefined;
};

/** Kandidaten-Kette aufloesen und Pool-Zustaende synchronisieren/auffrischen. */
const resolveManagedCandidates = (): ManagedLlmEndpoint[] => {
  const endpoints = resolveManagedLlmEndpoints(managedLlmEnv());
  const nowMs = Date.now();
  const configuredSources = new Set(endpoints.map((endpoint) => endpoint.source));
  for (const source of managedEndpoints.keys()) {
    if (!configuredSources.has(source as ManagedLlmEndpoint["source"])) {
      managedEndpoints.delete(source);
      managedPool.delete(source);
      resetProviderCircuits(source);
    }
  }
  for (const endpoint of endpoints) {
    const previous = managedEndpoints.get(endpoint.source);
    const changed = previous !== undefined && (previous.apiKey !== endpoint.apiKey || previous.url !== endpoint.url);
    if (changed) {
      managedPool.delete(endpoint.source);
      resetProviderCircuits(endpoint.source);
    }
    managedEndpoints.set(endpoint.source, endpoint);
    const existing = managedPool.get(endpoint.source);
    const entry = existing
      ? recordKeyObservation(existing, { nowMs })
      : createKeyPoolEntry({
          id: endpoint.source,
          provider: "managed",
          label: maskKeyLabel(),
        });
    managedPool.set(endpoint.source, refreshKeyPool([entry], nowMs)[0]);
  }
  if (endpoints.length === 0) throw new Error(MANAGED_LLM_NO_KEY_MESSAGE);
  return endpoints;
};

/** Beobachtung in den Pool-Eintrag des Sources einarbeiten. */
const recordPoolObservation = (source: string, observation: KeyObservation): void => {
  const entry = managedPool.get(source);
  if (!entry) return;
  managedPool.set(source, recordKeyObservation(entry, { ...observation, nowMs: Date.now() }));
};

/** Test-Hook: Pool-Zustand zuruecksetzen. */
export function resetManagedKeyPoolForTests(): void {
  managedEndpoints.clear();
  managedPool.clear();
  resetProviderCircuits();
};

/** Sprint 115: Quota-Warnschwelle hoechstens einmal pro Minute pruefen (Hot-Pfad-Schutz). */
let quotaCheckAt = 0;
const runQuotaWarningCheck = (): void => {
  const now = Date.now();
  if (now - quotaCheckAt < 60_000) return;
  quotaCheckAt = now;
  // Fire-and-forget: der Aufruf wartet nicht auf den Benachrichtigungsversand.
  void evaluateAndNotifyQuotaWarnings(getManagedPoolSnapshotForMetering(), sendOpsDiscordAlert).catch(
    () => undefined,
  );
};

/**
 * Sprint 115 — read-only Pool-Snapshot fuer das Provider-Metering:
 * maskierte Labels, Status, Restguthaben und Cooldown-Enden — niemals
 * Voll-Keys. Der Metering-Adapter (server/provider-metering.ts) und der
 * Admin-Router kombinieren ihn mit dem Aufruf-Ledger.
 */
export function getManagedPoolSnapshotForMetering(): {
  id: string;
  label: string;
  status: "active" | "cooling" | "exhausted";
  remainingCredits: number | null;
  cooldownUntilMs: number | null;
}[] {
  return [...managedPool.values()].map((entry) => ({
    id: entry.id,
    label: entry.label,
    status: entry.status,
    remainingCredits: entry.remainingCredits,
    cooldownUntilMs: entry.cooldownUntilMs,
  }));
}

const normalizeResponseFormat = ({
  responseFormat,
  response_format,
  outputSchema,
  output_schema,
}: {
  responseFormat?: ResponseFormat;
  response_format?: ResponseFormat;
  outputSchema?: OutputSchema;
  output_schema?: OutputSchema;
}):
  | { type: "json_schema"; json_schema: JsonSchema }
  | { type: "text" }
  | { type: "json_object" }
  | undefined => {
  const explicitFormat = responseFormat || response_format;
  if (explicitFormat) {
    if (explicitFormat.type === "json_schema" && !explicitFormat.json_schema?.schema) {
      throw new Error("responseFormat json_schema requires a defined schema object");
    }
    return explicitFormat;
  }

  const schema = outputSchema || output_schema;
  if (!schema) return undefined;

  if (!schema.name || !schema.schema) {
    throw new Error("outputSchema requires both name and schema");
  }

  return {
    type: "json_schema",
    json_schema: {
      name: schema.name,
      schema: schema.schema,
      ...(typeof schema.strict === "boolean" ? { strict: schema.strict } : {}),
    },
  };
};

async function summarizeLlmHttpFailure(response: Response, source: string): Promise<string> {
  // Some OpenAI-compatible endpoints return an auth failure as HTTP 400.
  // Read only a bounded prefix for that classifier; never propagate provider
  // body text or statusText (they can include credentials or prompt material).
  if (response.status !== 400) {
    void response.body?.cancel().catch(() => undefined);
    return `HTTP ${response.status}`;
  }
  const reader = response.body?.getReader();
  if (!reader) return "HTTP 400";
  const decoder = new TextDecoder();
  let prefix = "";
  let remaining = 4_096;
  try {
    while (remaining > 0) {
      const { done, value } = await reader.read();
      if (done) break;
      const bytes = value.subarray(0, remaining);
      prefix += decoder.decode(bytes, { stream: true });
      remaining -= bytes.byteLength;
    }
  } catch {
    // Preserve the actual HTTP status if the optional body is unreadable.
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return isAuthLikeAttempt({ source, httpStatus: 400, message: prefix })
    ? "invalid_api_key"
    : "HTTP 400";
}

// Sprint 191 — Deterministischer Test-Hook: invokeLLM gezielt ueberschreibbar
// (ersetzt vi.mock in development-chat-server.test.ts — unter isolate:false
// ist Modul-Mocking reihenfolgeabhaengig; der Hook ist es nicht).
// Guard: nur im Test-Modus (NODE_ENV=test ODER VITEST-Marker) aktivierbar.
let invokeLlmOverride: ((params: InvokeParams) => Promise<InvokeResult>) | null = null;

export function setInvokeLlmForTests(
  fn: ((params: InvokeParams) => Promise<InvokeResult>) | null,
): void {
  if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
    throw new Error("invokeLLM-Test-Hook ist nur im Test-Modus verfuegbar.");
  }
  invokeLlmOverride = fn;
}

export async function invokeLLM(params: InvokeParams): Promise<InvokeResult> {
  if (invokeLlmOverride) {
    return invokeLlmOverride(params);
  }
  const budget = createLlmRequestBudget(params.timeoutMs);
  const {
    messages,
    tools,
    toolChoice,
    tool_choice,
    outputSchema,
    output_schema,
    responseFormat,
    response_format,
    model,
    thinking,
    reasoning,
    maxTokens,
    max_tokens,
  } = params;

  const payload: Record<string, unknown> = {
    messages: messages.map(normalizeMessage),
  };

  if (tools && tools.length > 0) {
    payload.tools = tools;
  }

  const normalizedToolChoice = normalizeToolChoice(toolChoice || tool_choice, tools);
  if (normalizedToolChoice) {
    payload.tool_choice = normalizedToolChoice;
  }

  const resolvedMaxTokens = max_tokens ?? maxTokens;
  if (typeof resolvedMaxTokens === "number") {
    payload.max_tokens = resolvedMaxTokens;
  }

  if (thinking) {
    payload.thinking = thinking;
  }
  if (reasoning) {
    payload.reasoning = reasoning;
  }

  const normalizedResponseFormat = normalizeResponseFormat({
    responseFormat,
    response_format,
    outputSchema,
    output_schema,
  });

  if (normalizedResponseFormat) {
    payload.response_format = normalizedResponseFormat;
  }

  // Explicit central mode fails closed: no direct provider or local fallback.
  if (hunterSelected()) {
    const config = hunterConfig();
    // Catalog refresh supplies metadata only; do not make chat wait on it.
    void syncHunter(config);
    return hunterChat(config, payload, fetch, budget);
  }

  let candidates: ManagedLlmEndpoint[];
  try {
    candidates = resolveManagedCandidates();
    if (params.freeOnly) {
      // A custom OpenAI-compatible endpoint has no verifiable price contract.
      candidates = candidates.filter((endpoint) => endpoint.source !== "custom" && isFreeManagedSource(endpoint.source));
    }
  } catch (error) {
    // Dark-Cyber Zero-Config: ohne Cloud-Keys auf lokale LLMs ausweichen.
    const localEndpoint = await resolveLocalManagedEndpoint(budget);
    if (budget.aborted) throw new LlmRequestTimeout();
    if (localEndpoint) {
      candidates = [localEndpoint];
    } else {
      throw error;
    }
  }

  // Nur aktive Keys in Ketten-Prioritaet versuchen; sind alle abgekuehlt
  // oder erschöpft, wird die Kette trotzdem durchprobiert (Best-Effort),
  // damit der Service nicht stumm bleibt, bis Cooldowns ablaufen.
  const activeSources = new Set(
    [...managedPool.values()].filter((entry) => entry.status === "active").map((entry) => entry.id),
  );
  let ordered = candidates.filter((endpoint) => activeSources.has(endpoint.source));
  if (ordered.length === 0) {
    ordered = [...candidates];
  }

  // Sprint 165 — Live-Fix-Quarantaene: Der Self-Healing-Live-Fix setzt
  // limitierte Provider (429/Quota) fuer 60s in Quarantaene; die Kette
  // rotiert sofort auf den naechsten Endpoint. Sind ALLE in Quarantaene,
  // wird trotzdem Best-Effort weitergearbeitet (Service bleibt nie stumm).
  const notQuarantined = ordered.filter((endpoint) => !isProviderQuarantined(endpoint.source));
  if (notQuarantined.length > 0) ordered = notQuarantined;
  const circuitEligible = ordered.filter((endpoint) => providerCircuitCanAttempt(endpoint.source));
  // Sprint 3/10 — Sind alle Cloud-Circuits offen, den Request nicht sofort
  // abbrechen: der nachgelagerte lokale/Remote-Ollama-Fallback darf noch
  // übernehmen. Damit bleibt die Gratis-Kette auch bei kollektivem Cloud-
  // Cooldown funktionsfähig.
  ordered = circuitEligible;

  // Sprint 196 — Autonomer Rotations-Agent: Die agentenseitig gewaehlte
  // gesunde Gratis-Route (bzw. die vom Administrator erzwungene) fuehrt die
  // Kette an. Nur die Reihenfolge aendert sich — der per-Aufruf-Failover
  // bleibt als zweite Verteidigungslinie vollstaendig erhalten.
  const rotationPrimary = getRouteRotationPrimary();
  if (rotationPrimary) {
    const primaryIndex = ordered.findIndex((endpoint) => endpoint.source === rotationPrimary);
    if (primaryIndex > 0) {
      ordered = [ordered[primaryIndex], ...ordered.slice(0, primaryIndex), ...ordered.slice(primaryIndex + 1)];
    }
  }

  let lastError: unknown;
  const attempts: LlmEndpointAttempt[] = [];
  for (const endpoint of ordered) {
    // Sprint 85: model ist Pflicht und muss zum jeweiligen Endpoint passen
    // (Gemini-Endpoint → Gemini-Modell, Forge/OpenAI → OpenAI-Modell).
    // Sprint 385: Auto-aufgeloeste Modelle kommen als geordnete Kandidaten;
    // bei 404/400 (Modell-Ruhestand) wird der naechste Kandidat desselben
    // Endpoints probiert, bevor die Provider-Kette weiterschaltet.
    const configuredModels = model ? [model] : resolveManagedModelCandidates(endpoint.source);
    const candidateModels = params.freeOnly && endpoint.source === "openrouter"
      ? configuredModels.filter((id) => id === "openrouter/free" || id.endsWith(":free"))
      : configuredModels;
    if (budget.aborted) throw new LlmRequestTimeout();
    if (!candidateModels.length || !providerCircuitAllows(endpoint.source)) continue;
    for (let modelIdx = 0; modelIdx < candidateModels.length; modelIdx += 1) {
      const attemptPayload = {
        ...payload,
        model: candidateModels[modelIdx],
      };
      const isLastModelCandidate = modelIdx === candidateModels.length - 1;
    const startedAt = Date.now();
    try {
      const response = await fetchLlmWithBudget(endpoint.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${endpoint.apiKey}`,
          ...(endpoint.headers ?? {}),
        },
        body: JSON.stringify(attemptPayload),
      }, budget);
      const latencyMs = Date.now() - startedAt;
      if (!response.ok) {
        const errorText = await summarizeLlmHttpFailure(response, endpoint.source);
        lastError = new Error(`LLM invoke failed: ${response.status}`);
        attempts.push({ source: endpoint.source, httpStatus: response.status, message: errorText });
        recordProviderCircuitFailure(endpoint.source, response.status, latencyMs);
        // Sprint 115: Aufruf ins Metering-Ledger (429/Auth/sonstige).
        recordProviderCall({ source: endpoint.source, httpStatus: response.status, networkError: false, latencyMs });
        runQuotaWarningCheck();
        // 429 → Cooldown, 401/402/403 → erschöpft (Auth/Guthaben),
        // andere Status bleiben ohne Zustandsänderung (nur Latenz fließt ein).
        if ([401, 402, 403, 429].includes(response.status)) {
          recordPoolObservation(endpoint.source, { httpStatus: response.status, latencyMs });
        } else {
          recordPoolObservation(endpoint.source, { latencyMs });
        }
        // Sprint 385 — Modell-Ruhestand: 404/400 mit auto-aufgeloestem
        // Modell → naechsten Modell-Kandidaten probieren (gleicher Endpoint,
        // gleicher Key, kein Provider-Failover noetig).
        if ((response.status === 404 || response.status === 400) && !isLastModelCandidate) {
          continue;
        }
        // Sprint 115: Failover auf den naechsten Kandidaten protokollieren.
        recordProviderFailover({ source: endpoint.source, failoverTo: nextSource(ordered, endpoint.source) });
        // Sprint 196: Telegram-Warnung bei Limit-/Auth-Failover (dedupliziert, never-throw).
        if ([401, 402, 403, 429].includes(response.status)) {
          void notifyTelegram(
            "warnung",
            `provider_fallback:${endpoint.source}`,
            `LLM-Fallback: ${endpoint.source} → ${nextSource(ordered, endpoint.source) ?? "keine weitere Route"}`,
            `HTTP ${response.status} bei ${endpoint.source}. Rotiert automatisch auf die naechste Route.`,
          );
        }
        break;
      }
      const result = (await response.json()) as InvokeResult;
      recordPoolObservation(endpoint.source, { latencyMs: Date.now() - startedAt });
      recordProviderCircuitSuccess(endpoint.source, latencyMs);
      recordProviderCall({ source: endpoint.source, httpStatus: response.status, networkError: false, latencyMs });
      runQuotaWarningCheck();
      return result;
      } catch (error) {
        if (budget.aborted) {
          abandonProviderCircuitProbe(endpoint.source);
          throw new LlmRequestTimeout();
        }
        const safeError = error instanceof LlmRequestTimeout ? error : new Error("LLM provider request failed");
        lastError = safeError;
        attempts.push({ source: endpoint.source, httpStatus: null, message: safeError.message });
        recordProviderCircuitFailure(endpoint.source, null, Date.now() - startedAt);
        recordProviderCall({ source: endpoint.source, httpStatus: null, networkError: true, latencyMs: Date.now() - startedAt });
        recordProviderFailover({ source: endpoint.source, failoverTo: nextSource(ordered, endpoint.source) });
        break;
      }
    }
  }

  // Sprint 3/10 — Letzte kostenfreie Verteidigungslinie: Nach dem
  // Ausschöpfen der Cloud-Kette einen erreichbaren Ollama-/LM-Studio-
  // Endpoint probieren. Das gilt auch dann, wenn Cloud-Circuit-Breaker alle
  // offen sind. Lokale Quellen werden nicht doppelt versucht, falls der
  // Aufruf bereits im Zero-Config-Modus direkt lokal gestartet ist.
  if (!attempts.some((attempt) => attempt.source === "local-ollama" || attempt.source === "local-lmstudio")) {
    const localEndpoint = await resolveLocalManagedEndpoint(budget);
    if (budget.aborted) throw new LlmRequestTimeout();
    if (localEndpoint && providerCircuitCanAttempt(localEndpoint.source)) {
      const configuredLocalModels = model ? [model] : resolveManagedModelCandidates(localEndpoint.source);
      const discoveredLocalModels = model
        ? []
        : await listLocalLlmModelIds(localEndpoint.url.replace(/\/chat\/completions$/, ""), localEndpoint.apiKey, budget);
      const localModels = model
        ? configuredLocalModels
        : prioritizeDiscoveredLocalModels(configuredLocalModels, discoveredLocalModels);
      if (budget.aborted) throw new LlmRequestTimeout();
      const acquiredLocal = localModels.length > 0 && providerCircuitAllows(localEndpoint.source);
      for (let modelIdx = 0; acquiredLocal && modelIdx < localModels.length; modelIdx += 1) {
        const startedAt = Date.now();
        try {
          const response = await fetchLlmWithBudget(localEndpoint.url, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${localEndpoint.apiKey}`,
            },
            body: JSON.stringify({ ...payload, model: localModels[modelIdx] }),
          }, budget);
          const latencyMs = Date.now() - startedAt;
          if (response.ok) {
            const result = (await response.json()) as InvokeResult;
            recordProviderCircuitSuccess(localEndpoint.source, Date.now() - startedAt);
            recordProviderCall({ source: localEndpoint.source, httpStatus: response.status, networkError: false, latencyMs });
            return result;
          }
          const errorText = await summarizeLlmHttpFailure(response, localEndpoint.source);
          lastError = new Error(`LLM invoke failed: ${response.status}`);
          attempts.push({ source: localEndpoint.source, httpStatus: response.status, message: errorText });
          recordProviderCircuitFailure(localEndpoint.source, response.status, latencyMs);
          recordProviderCall({ source: localEndpoint.source, httpStatus: response.status, networkError: false, latencyMs });
          if (response.status !== 400 && response.status !== 404) break;
        } catch (error) {
          if (budget.aborted) {
            abandonProviderCircuitProbe(localEndpoint.source);
            throw new LlmRequestTimeout();
          }
          const safeError = error instanceof LlmRequestTimeout ? error : new Error("Local LLM provider request failed");
          lastError = safeError;
          attempts.push({
            source: localEndpoint.source,
            httpStatus: null,
            message: safeError.message,
          });
          recordProviderCircuitFailure(localEndpoint.source, null, Date.now() - startedAt);
          recordProviderCall({
            source: localEndpoint.source,
            httpStatus: null,
            networkError: true,
            latencyMs: Date.now() - startedAt,
          });
          break;
        }
      }
    }
  }

  if (budget.aborted) throw new LlmRequestTimeout();

  // Sprint 153: Sind ALLE Versuche an Auth-/Guthaben-Problemen gescheitert,
  // ersetzt die Diagnose den kryptischen Roh-Fehler durch eine klare
  // Handlungsanweisung (gueltigen API-Key hinterlegen).
  if (candidates.length === 0 && attempts.length === 0) throw new Error(MANAGED_LLM_NO_KEY_MESSAGE);
  const diagnostics = diagnoseLlmPoolFailure(attempts);
  // Sprint 196: Alle Routen fehlgeschlagen → kritische Telegram-Meldung (dedupliziert).
  void notifyTelegram(
    "kritisch",
    "llm_pool_failure",
    "Alle LLM-Routen fehlgeschlagen",
    `Versuche: ${attempts.map((attempt) => `${attempt.source} (${attempt.httpStatus ?? "Netzwerk"})`).join(", ") || "keine Route konfiguriert"}.`,
  );
  if (diagnostics.actionableMessage) {
    throw new Error(diagnostics.actionableMessage);
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("LLM invoke failed: alle Managed-Keys im Cooldown oder erschöpft");
}

/**
 * Sprint 196 — Konfigurierte Gratis-Routen (URL + Key) fuer den autonomen
 * Rotations-Agenten: Erreichbarkeits-Probes gegen /models. Enthaelt ausschliess-
 * lich KOSTENFREIE Quellen der Managed-Kette (Custom > Groq > OpenRouter >
 * Gemini) plus die lokalen Kandidaten (Ollama, LM Studio). Die API-Keys
 * bleiben strikt serverintern: Der Agent braucht sie allein fuer den
 * Bearer-Header der Erreichbarkeits-Probe (GET /models).
 */
export function listManagedFreeRoutes(): { source: ManagedLlmEndpoint["source"]; url: string; apiKey: string; headers?: Record<string, string> }[] {
  if (hunterSelected()) return [];
  let chain: ManagedLlmEndpoint[] = [];
  try {
    chain = resolveManagedLlmEndpoints(managedLlmEnv()).filter((endpoint) => isFreeManagedSource(endpoint.source));
  } catch {
    chain = [];
  }
  const cloudRoutes = chain.map((endpoint) => ({
    source: endpoint.source,
    url: endpoint.url.replace(/\/chat\/completions$/, ""),
    apiKey: endpoint.apiKey,
    ...(endpoint.headers ? { headers: endpoint.headers } : {}),
  }));
  const localRoutes = localLlmCandidates().map((candidate) => ({
    source: candidate.source,
    url: candidate.baseUrl,
    apiKey: candidate.apiKey,
  }));
  return [...cloudRoutes, ...localRoutes];
}

export type ModelInfo = {
  id: string;
  object: string;
  created: number;
  owned_by: string;
};

export type ModelsResponse = {
  object: string;
  data: ModelInfo[];
};

export async function listLLMModels(): Promise<ModelsResponse> {
  if (hunterSelected()) return hunterModels(hunterConfig());
  const managed = resolveManagedEndpoint();
  const url = managed.source === "forge"
    ? `${ENV.forgeApiUrl!.replace(/\/$/, "")}/v1/models`
    : `${managed.url.replace(/\/chat\/completions$/, "")}/models`;

  const response = await fetchLlmWithBudget(url, {
    headers: { authorization: `Bearer ${managed.apiKey}` },
  }, createLlmRequestBudget(12_000));

  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error(`List LLM models failed: ${response.status}`);
  }

  return (await response.json()) as ModelsResponse;
}

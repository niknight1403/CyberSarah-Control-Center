import { assignWork, partnerFor } from "./creator-specialists";
/**
 * Sprint 346 — Autonome Draft-Engine (Server-Seite).
 *
 * Erzeugt taeglich Entwuerfe fuer Content (Influencer-Personas),
 * Revenue-Loops und Ideen-Inbox — ABER: alles landet nur mit Status
 * "pending" in der Freigabe-Queue. Veroeffentlichen, aktivieren oder
 * einpflegen passiert erst nach menschlicher Freigabe (HITL).
 *
 * Ehrlichkeit: faellt der LLM-Aufruf aus oder liefert er unvollstaendige
 * Ergebnisse, wird die Art uebersprungen und im Lauf-Bericht vermerkt —
 * keine Fake-Entwuerfe, keine stillen Fehler.
 */
import { and, desc, eq } from "drizzle-orm";

import { getDb } from "./db";
import { enqueueApprovedContentDraftDb } from "./publishing-service";
import { affiliateProducts, draftQueue, revenueOffers, type DraftQueueRow, type InsertDraftQueueRow } from "../drizzle/schema";
import { isNearDuplicateContent } from "../lib/content-dedupe-logic";
import { PUBLISHING_PLATFORMS, SUPPORTED_PUBLISHING_PLATFORMS } from "../lib/publishing-platforms";
import {
  DRAFT_MAX_PENDING_BY_KIND,
  REVENUE_HUBS,
  revenueDraftHub,
  planDraftRun,
  validateDraftPayload,
  type DraftKind,
  type DraftPayloadByKind,
  type DraftRunPlan,
  type DraftStatus,
  type RevenueHub,
  type RevenueLoopDraftPayload,
} from "../lib/draft-engine-logic";
import { INFLUENCER_PERSONAS, buildInfluencerPrompt } from "../lib/influencer-persona-logic";
import { formatB2BAffinityPrompt, selectB2BAffinityBrief } from "../lib/b2b-content-affinity-logic";
import { invokeLLM, type Message } from "./_core/llm";
import { hunterSelected } from "./_core/hunter-gateway";
import { createLlmRequestBudget, LlmRequestTimeout } from "./_core/llm-request-budget";
import { openAiCompatibleChatUrl } from "../lib/managed-llm-fallback-logic";

async function callDraftChatEndpoint(
  url: string,
  model: string,
  messages: Message[],
  signal: AbortSignal,
): Promise<string> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({ model, messages, temperature: 0.2, max_tokens: 700 }),
    signal,
    redirect: "error",
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error(`LLM HTTP ${response.status}`);
  }
  const payload = await response.json() as { choices?: { message?: { content?: unknown } }[] };
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("LLM lieferte keinen Text.");
  return content.trim();
}

const DRAFT_PROVIDER_MAX_MS = 18_000;
const DRAFT_DB_RESERVE_MS = 2_000;

/** Local-first within one bounded budget; explicit Hunter mode stays central. */
export async function generateLegacyDraftText(messages: Message[], availableMs: number): Promise<string> {
  const budgetMs = Math.min(DRAFT_PROVIDER_MAX_MS, Math.floor(availableMs));
  const deadlineAt = performance.now() + budgetMs;
  const budget = createLlmRequestBudget(budgetMs);
  // Some OpenAI-compatible gateways reject system-only prompts.
  const routedMessages: Message[] = messages.some((message) => message.role !== "system")
    ? messages
    : [...messages, { role: "user", content: "Erstelle die angeforderte Ausgabe jetzt exakt im geforderten JSON-Format." }];
  if (!hunterSelected() && budgetMs >= 3_000) {
    const ollamaBase = (process.env.AI_OLLAMA_BASE_URL ?? process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434").replace(/\/+$/, "");
    try {
      const result = await callDraftChatEndpoint(
        openAiCompatibleChatUrl(ollamaBase),
        process.env.AI_OLLAMA_MODEL ?? process.env.OLLAMA_MODEL ?? "qwen2.5-coder:7b",
        routedMessages,
        AbortSignal.any([budget, AbortSignal.timeout(Math.min(4_000, Math.floor(budgetMs / 3)))]),
      );
      if (budget.aborted) throw new LlmRequestTimeout();
      return result;
    } catch {
      // The central router receives only the remaining time and handles failover.
    }
  }
  const remainingMs = Math.floor(deadlineAt - performance.now());
  if (budget.aborted || remainingMs < 1) throw new LlmRequestTimeout();
  const result = await invokeLLM({
    messages: routedMessages,
    maxTokens: 700,
    timeoutMs: remainingMs,
    freeOnly: true,
    responseFormat: { type: "json_object" },
  });
  if (budget.aborted) throw new LlmRequestTimeout();
  const content = result.choices[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("Zentraler LLM-Router lieferte keinen Text.");
  }
  return content.trim();
}

/** Taeglich rotierende Themen-Samen — deterministisch, kein Zufall. */
export const CONTENT_TOPIC_SEEDS = [
  "KI-Agenten im Alltag: was heute schon funktioniert",
  "Wie kleine Teams mit Automatisierung Zeit gewinnen",
  "Ehrliche Einblicke in den Aufbau eines digitalen Produkts",
  "Produktivität ohne Burnout: Systeme statt Disziplin",
  "Geld verstehen: Risiken zuerst denken",
  "Creator-Wirtschaft: Aufmerksamkeit planbar machen",
  "Community-Aufbau: aus Zuschauern aktive Teilnehmer machen",
  "Short-Video-Hooks: Neugier ohne Clickbait erzeugen",
  "Vertrauen durch transparente KI-Kommunikation aufbauen",
  "Social SEO: Inhalte fuer Suche und Empfehlungen strukturieren",
  "Content-Serien: Wiedererkennung und Bindung systematisch steigern",
  "Audience Affinity: Themen enger an echte Zielgruppenprobleme koppeln",
] as const;

export const CONTENT_PLATFORMS = PUBLISHING_PLATFORMS;

function seedIndexForDay(nowMs: number, offset: number): number {
  return Math.floor(nowMs / 86_400_000 + offset) % CONTENT_TOPIC_SEEDS.length;
}

export function parseLlmJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    return null;
  }
}

export type DraftEngineRunResult = {
  plan: DraftRunPlan[];
  generated: Partial<Record<DraftKind, number>>;
  skipped: { kind: DraftKind; reason: string }[];
  /**
   * true, wenn das Zeitbudget vor dem Plan-Ende erreicht wurde. Der Lauf
   * liefert dann einen ehrlichen Teilbericht statt minutenlang zu haengen —
   * die fehlenden Entwuerfe kommen beim naechsten Lauf (Cron).
   */
  truncated?: boolean;
  /** Verbrauchte Laufzeit in Millisekunden (Diagnose, nie geraten). */
  elapsedMs?: number;
};

function isRetryableProviderLimit(reason: string): boolean {
  return /\b429\b|quota|rate.?limit|resource_exhausted|too many requests|temporarily deferred|circuit breaker/i.test(reason);
}

/** Datenbank-Handle der Engine (injizierbar, damit Tests ohne Postgres laufen). */
export type DraftEngineDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type DraftEngineDeps = {
  /** LLM-Aufruf — im Test injizierbar, produktiv invokeLLM. */
  llm?: (messages: Message[]) => Promise<string>;
  /**
   * Datenbank-Handle. Produktiv leer (die Engine holt sich ihre Verbindung),
   * im Test injizierbar — ohne Modul-Mocking und ohne echten Postgres.
   */
  db?: DraftEngineDb | null;
  /** Injectierbare Zeit (Tests); produktiv Date.now(). */
  now?: () => number;
  /**
   * Zeitbudget des Laufs. Standard 90 s: der Cron-Lauf darf laenger arbeiten,
   * ein interaktiver "Jetzt erzeugen"-Klick bekommt ein kleineres Budget.
   */
  budgetMs?: number;
};

/** Standard-Zeitbudget eines Engine-Laufs (Cron). */
export const DRAFT_ENGINE_DEFAULT_BUDGET_MS = 90_000;

/** Zeitbudget fuer den interaktiven "Jetzt erzeugen"-Klick in der App. */
export const DRAFT_ENGINE_RUN_NOW_BUDGET_MS = 25_000;

type PendingDraftCoverage = {
  counts: Record<DraftKind, number>;
  revenueHubs: Set<RevenueHub>;
};

/** Offene Entwuerfe plus Revenue-Hub-Abdeckung. Legacy-Loops zaehlen zu "loop". */
async function pendingDraftCoverage(injected?: DraftEngineDb | null): Promise<PendingDraftCoverage | null> {
  const db = injected ?? await getDb();
  if (!db) return null;
  const rows = await db
    .select({ kind: draftQueue.kind, payload: draftQueue.payload })
    .from(draftQueue)
    .where(eq(draftQueue.status, "pending"));
  const counts = { content: 0, "revenue-loop": 0, idea: 0 } as Record<DraftKind, number>;
  const revenueHubs = new Set<RevenueHub>();
  for (const row of rows) {
    const kind = row.kind as DraftKind;
    if (kind === "revenue-loop") revenueHubs.add(revenueDraftHub(row.payload));
    else counts[kind] += 1;
  }
  counts["revenue-loop"] = revenueHubs.size;
  return { counts, revenueHubs };
}

/** Zaehlt offene Entwuerfe pro Art; Revenue-Loops nach abgedeckten Hubs. */
export async function countPendingDraftsByKind(): Promise<Record<DraftKind, number> | null> {
  return (await pendingDraftCoverage())?.counts ?? null;
}

function engineDb(injected?: DraftEngineDb | null): Promise<DraftEngineDb | null> {
  return injected !== undefined ? Promise.resolve(injected) : getDb();
}

function contentPayload(value: unknown): { topic?: unknown; content?: unknown } {
  return value && typeof value === "object" ? value as { topic?: unknown; content?: unknown } : {};
}

async function contentWasAlreadySuggested(payload: unknown, injected?: DraftEngineDb | null): Promise<boolean> {
  const candidate = contentPayload(payload);
  if (typeof candidate.content !== "string" || candidate.content.trim().length < 40) return false;
  const db = await engineDb(injected); if (!db) return false;
  const history = await db.select({payload:draftQueue.payload}).from(draftQueue)
    .where(and(eq(draftQueue.kind,"content"),eq(draftQueue.createdBy,"draft-engine"))).orderBy(desc(draftQueue.createdAt)).limit(250);
  return history.some(row => isNearDuplicateContent(candidate, contentPayload(row.payload)));
}

export async function insertPendingDraft(
  kind: DraftKind, title: string, payload: DraftPayloadByKind[DraftKind], createdBy: string,
  injected?: DraftEngineDb | null,
): Promise<void> {
  const db = await engineDb(injected);
  if (!db) throw new Error("Datenbank nicht verfuegbar — Entwurf nicht speicherbar.");
  const row: InsertDraftQueueRow = { kind, title, payload, status: "pending", createdBy };
  await db.insert(draftQueue).values(row);
}

async function contentCatalogBrief(injected?: DraftEngineDb | null): Promise<string> {
  const db=await engineDb(injected); if(!db) return "";
  const [offers,affiliates]=await Promise.all([
    db.select({name:revenueOffers.name,kind:revenueOffers.kind}).from(revenueOffers).where(eq(revenueOffers.status,"active")).limit(5),
    db.select({title:affiliateProducts.title,score:affiliateProducts.score}).from(affiliateProducts).orderBy(desc(affiliateProducts.score)).limit(5),
  ]);
  const items=[...offers.map(x=>`${x.name} (${x.kind})`),...affiliates.map(x=>`${x.title} (Affiliate${x.score==null?"":`, Score ${x.score}`})`)];
  return items.length ? `Aktueller Produktkatalog (nur passend und wahrheitsgemäß verwenden): ${items.join("; ")}` : "";
}

async function generateContentDraft(llm: (messages: Message[]) => Promise<string>, nowMs: number, slotOffset: number, channels: Parameters<typeof assignWork>[3], db?: DraftEngineDb | null): Promise<{ ok: true } | { ok: false; reason: string }> {
  const day = Math.floor(nowMs / 86400000);
  const persona = INFLUENCER_PERSONAS[(day + slotOffset) % INFLUENCER_PERSONAS.length];
  const platformRound = Math.floor(slotOffset / INFLUENCER_PERSONAS.length);
  const platform = CONTENT_PLATFORMS[(slotOffset + platformRound + Math.floor(day / INFLUENCER_PERSONAS.length)) % CONTENT_PLATFORMS.length];
  const topic = CONTENT_TOPIC_SEEDS[seedIndexForDay(nowMs, slotOffset)];
  const b2bBrief=selectB2BAffinityBrief(persona.id,slotOffset);
  const pillar = persona.contentPillars[(day + platformRound) % persona.contentPillars.length];
  const partner = partnerFor(process.env.CREATOR_PARTNERS_JSON ?? "", persona.id, platform, pillar);
  const work = assignWork(persona.id, platform, pillar, channels, day);
  const catalogBrief = partner ? "" : await contentCatalogBrief(db);
  const prompt = [
    buildInfluencerPrompt(persona, partner ? pillar : topic, platform),
    work.prompt,
    "Keine URLs oder internen Messwerte ausgeben. Nur den Beitrag schreiben.",
    ...(b2bBrief?[formatB2BAffinityPrompt(b2bBrief)]:[]),
    ...(catalogBrief?[catalogBrief]:[]),
    "Der Content muss den KI-Charakter transparent halten und darf keine erfundenen persoenlichen Erlebnisse enthalten.",
    'Antworte NUR mit einem JSON-Objekt: {"personaId": "' + persona.id + '", "platform": "' + platform + '", "topic": "<Thema>", "content": "<fertiger Content>"}',
  ].join("\\n");
  let text = await llm([{ role: "system", content: prompt }]);
  let parsed = parseLlmJson(text);
  if (!parsed) {
    text = await llm([
      { role: "system", content: prompt },
      { role: "user", content: "Die vorige Ausgabe war kein gueltiges JSON. Antworte jetzt ausschliesslich mit dem geforderten JSON-Objekt, ohne Markdown." },
    ]);
    parsed = parseLlmJson(text);
  }
  if (!parsed) return { ok: false, reason: "Content-LLM lieferte nach Reparaturversuch kein auswertbares JSON." };
  if (typeof parsed !== "object" || !("content" in parsed) || typeof parsed.content !== "string"
    || /https?:|www\./i.test(parsed.content)) return { ok:false, reason:"Text fehlt oder enthält ungeprüfte Links." };
  const validated = validateDraftPayload("content", {
    ...parsed, personaId: persona.id, platform,
    content: partner ? "Werbung · Partnerlink\n" + parsed.content + "\n" + partner : parsed.content,
  });
  if (!validated.valid) return { ok: false, reason: validated.reason };
  if (await contentWasAlreadySuggested(validated.payload, db)) return { ok: false, reason: "Content-Duplikat aus der Vorschlagshistorie verworfen." };
  const reviewed = { ...validated.payload, reviewFlags: [work.focus + " · " + work.agents.map(a => a.role).join(" / "), ...(partner ? ["Partnerziel und Themenbezug prüfen"] : []), ...(("reviewFlags" in validated.payload && validated.payload.reviewFlags) || [])] };
  await insertPendingDraft("content", validated.title, reviewed, "draft-engine", db);
  return { ok: true };
}

const REVENUE_HUB_BRIEFS: Record<RevenueHub, string> = {
  hara: "HARA: formuliere eine konkrete, pruefbare Revenue-Chance oder Kampagnen-Hypothese. Keine erfundenen Live-Zahlen.",
  saas: "SaaS: entwirf eine Produkt-, Abo-, Funnel- oder Retention-Verbesserung mit messbarer Kennzahl.",
  loop: "Loop Engineering: entwirf ein Cross-Sell-, Expansion- oder Feedback-Loop-Experiment mit klaren Stufen.",
  trading: "Micro Trading: entwirf ausschliesslich eine Marktbeobachtungs-/Analyse-Hypothese. Keine Orderausfuehrung und keine Renditegarantie.",
};

async function generateRevenueLoopDraft(
  llm: (messages: Message[]) => Promise<string>,
  nowMs: number,
  slotOffset: number,
  hubOverride?: RevenueHub,
  db?: DraftEngineDb | null,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const hub = hubOverride ?? REVENUE_HUBS[slotOffset % REVENUE_HUBS.length]!;
  const prompt = [
    "Du bist der Revenue-OS-Analyst des CyberSarah Control Centers.",
    REVENUE_HUB_BRIEFS[hub],
    "Vollstaendig ehrlich: keine erfundenen Zahlen, keine garantierten Einnahmen.",
    "Der Entwurf bleibt bis zur Freigabe rein planerisch.",
    "Antworte NUR mit einem JSON-Objekt: {\"hub\": \"" + hub + "\", \"name\": \"<Kurzname>\", \"hypothesis\": \"<1-2 Saetze Hypothese>\", \"stages\": [\"<Stufe 1>\", \"<Stufe 2>\", \"<Stufe 3>\"], \"experiment\": \"<konkreter Test, mindestens 10 Zeichen>\", \"metric\": \"<Erfolgsmetrik>\", \"unit\": \"<Einheit>\", \"targetValue\": <positive Zahl>, \"currentValue\": 0}",
  ].join("\\n");
  const text = await llm([{ role: "system", content: prompt }]);
  const parsed = parseLlmJson(text);
  if (!parsed) return { ok: false, reason: "Revenue-Loop-LLM lieferte kein auswertbares JSON." };
  const validated = validateDraftPayload("revenue-loop", parsed);
  if (!validated.valid) return { ok: false, reason: validated.reason };
  const loop = validated.payload as RevenueLoopDraftPayload;
  if (!loop.experiment || !loop.unit || typeof loop.targetValue !== "number") {
    return { ok: false, reason: "Revenue-Loop-LLM lieferte keinen ausfuehrbaren Experiment-/Zielplan." };
  }
  await insertPendingDraft("revenue-loop", validated.title, validated.payload, "draft-engine", db);
  return { ok: true };
}

async function generateIdeaDraft(llm: (messages: Message[]) => Promise<string>, nowMs: number, slotOffset: number, db?: DraftEngineDb | null): Promise<{ ok: true } | { ok: false; reason: string }> {
  const prompt = [
    "Du bist der Ideen-Scout des CyberSarah Control Centers (KI-Assistent-App mit Chat, Superagenten, Revenue-OS und Ideen-Inbox).",
    "Schlage EINE konkrete Produkt- oder Feature-Idee vor, die in unter 2 Wochen umsetzbar waere.",
    "Antworte NUR mit einem JSON-Objekt: {\"note\": \"<Idee in einem Satz>\", \"rationale\": \"<Warum diese Idee jetzt: 1-2 Saetze>\"}",
  ].join("\\n");
  const text = await llm([{ role: "system", content: prompt }]);
  const parsed = parseLlmJson(text);
  if (!parsed) return { ok: false, reason: "Ideen-LLM lieferte kein auswertbares JSON." };
  const validated = validateDraftPayload("idea", parsed);
  if (!validated.valid) return { ok: false, reason: validated.reason };
  await insertPendingDraft("idea", validated.title, validated.payload, "draft-engine", db);
  return { ok: true };
}

/**
 * Ein Lauf der Engine: plant nach offenen Quoten, erzeugt bis zu den
 * Slots pro Art neue pending-Entwuerfe. Wirft NIE (Cron-sicher) —
 * Fehler landen als skipped-Eintraege im Bericht.
 */
export async function runDraftEngine(deps: DraftEngineDeps = {}): Promise<DraftEngineRunResult> {
  const clock = deps.now ?? Date.now;
  const nowMs = clock();
  const startedAtMs = clock();
  const budgetMs = deps.budgetMs ?? DRAFT_ENGINE_DEFAULT_BUDGET_MS;
  const deadlineMs = startedAtMs + Math.max(budgetMs, 1);
  const llm = deps.llm ?? ((messages: Message[]) => {
    const availableMs = deadlineMs - clock() - DRAFT_DB_RESERVE_MS;
    if (availableMs < 1) throw new LlmRequestTimeout();
    return generateLegacyDraftText(messages, availableMs);
  });
  const db = deps.db;

  const result: DraftEngineRunResult = { plan: [], generated: {}, skipped: [], truncated: false };
  let coverage: PendingDraftCoverage | null = null;
  try {
    coverage = await pendingDraftCoverage(db);
  } catch (error) {
    result.skipped.push({ kind: "idea", reason: `DB nicht lesbar: ${error instanceof Error ? error.message : "unbekannt"}` });
    return result;
  }
  if (coverage === null) {
    result.skipped.push({ kind: "idea", reason: "Datenbank nicht konfiguriert — Lauf abgebrochen." });
    return result;
  }

  result.plan = planDraftRun(coverage.counts, DRAFT_MAX_PENDING_BY_KIND);
  let providerDeferred = false;
  for (const entry of result.plan) {
    if (entry.slots <= 0) continue;
    let okCount = 0;
    const missingRevenueHubs = entry.kind === "revenue-loop"
      ? REVENUE_HUBS.filter((hub) => !coverage!.revenueHubs.has(hub))
      : [];
    const perRunLimit = entry.kind === "content" ? INFLUENCER_PERSONAS.length * 2 : entry.kind === "idea" ? 4 : missingRevenueHubs.length;
    const slots = entry.kind === "revenue-loop"
      ? Math.min(entry.slots, missingRevenueHubs.length)
      : Math.min(entry.slots, perRunLimit);
    const channels = entry.kind === "content" && !deps.db && !deps.llm
      ? await import("./growth-network-service").then(m => m.creatorGrowthFeedbackOverview()).then(f => f.live.channels).catch(() => [])
      : [];
    for (let slot = 0; slot < slots; slot++) {
      if (clock() >= deadlineMs - (deps.llm ? 0 : DRAFT_DB_RESERVE_MS)) {
        result.truncated = true;
        result.skipped.push({
          kind: entry.kind,
          reason: `Zeitbudget von ${Math.round(budgetMs / 1000)} s erreicht — Rest folgt im naechsten Lauf.`,
        });
        break;
      }
      try {
        const outcome =
          entry.kind === "content"
            ? await generateContentDraft(llm, nowMs, slot + coverage!.counts.content, channels, db)
            : entry.kind === "revenue-loop"
              ? await generateRevenueLoopDraft(llm, nowMs, slot, missingRevenueHubs[slot], db)
              : await generateIdeaDraft(llm, nowMs, slot, db);
        if (outcome.ok) okCount++;
        else {
          result.skipped.push({ kind: entry.kind, reason: outcome.reason });
          if (isRetryableProviderLimit(outcome.reason)) {
            providerDeferred = true;
            break;
          }
        }
      } catch (error) {
        if (error instanceof LlmRequestTimeout && clock() >= deadlineMs - DRAFT_DB_RESERVE_MS) {
          result.truncated = true;
          result.skipped.push({ kind: entry.kind, reason: "Zeitbudget für Entwürfe erreicht. Rest folgt im nächsten Lauf." });
          break;
        }
        const reason = error instanceof Error ? error.message : "unbekannter Fehler";
        result.skipped.push({ kind: entry.kind, reason });
        if (isRetryableProviderLimit(reason)) {
          providerDeferred = true;
          break;
        }
      }
    }
    if (okCount > 0) result.generated[entry.kind] = okCount;
    if (providerDeferred) break;
    if (result.truncated) break;
  }
  result.elapsedMs = Math.max(0, clock() - startedAtMs);
  return result;
}

/** Liste der Queue (pending + entschieden), neueste zuerst, begrenzt. */
export async function listDraftQueue(limit = 50): Promise<DraftQueueRow[]> {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Freigabe-Queue nicht lesbar.");
  return db.select().from(draftQueue).orderBy(desc(draftQueue.createdAt)).limit(Math.min(Math.max(limit, 1), 200));
}

/** Menschliche Entscheidung und erforderlicher Publishing-Auftrag sind atomar. */
export async function decideDraft(id: number, action: "approve" | "reject", decidedBy: string) {
  const db = await getDb();
  if (!db) throw new Error("Datenbank nicht verfuegbar — Entscheidung nicht speicherbar.");
  return decideDraftDb(db, id, action, decidedBy);
}

export async function decideDraftDb(
  db: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "transaction">,
  id: number, action: "approve" | "reject", decidedBy: string,
): Promise<{ row: DraftQueueRow; processing: { inserted: boolean; jobId: number | null } | null } | null> {
  return db.transaction(async tx => decideDraftTx(tx, id, action, decidedBy));
}

/** Shared transaction-scoped handoff for both approval surfaces. */
export async function decideDraftTx(
  tx: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "select" | "insert" | "update">,
  id: number, action: "approve" | "reject", decidedBy: string, linkedApprovalId?: number,
): Promise<{ row: DraftQueueRow; processing: { inserted: boolean; jobId: number | null } | null } | null> {
    if (!decidedBy.trim()) throw new Error("Entscheider fehlt.");
    const [pending] = await tx.select().from(draftQueue)
      .where(and(eq(draftQueue.id, id), eq(draftQueue.status, "pending"))).limit(1).for("update");
    if (!pending) return null;
    const link = pending.payload && typeof pending.payload === "object"
      ? (pending.payload as Record<string, unknown>).approvalId : undefined;
    if (link !== undefined && link !== linkedApprovalId) {
      throw new Error("Verknuepfter Entwurf muss im Human Approval Center entschieden werden.");
    }
    let contentDraft: { id: number; personaId: string; platform: string; topic: string; content: string } | null = null;
    if (action === "approve" && pending.kind === "content") {
      const payload = pending.payload && typeof pending.payload === "object"
        ? pending.payload as { personaId?: unknown; platform?: unknown; topic?: unknown; content?: unknown }
        : {};
      const supported = SUPPORTED_PUBLISHING_PLATFORMS;
      const personaId = typeof payload.personaId === "string" ? payload.personaId.trim() : "";
      const platform = typeof payload.platform === "string" ? payload.platform.trim().toLowerCase() : "";
      const topic = typeof payload.topic === "string" ? payload.topic.trim() : "";
      const content = typeof payload.content === "string" ? payload.content.trim() : "";
      if (!personaId || !supported.has(platform) || !topic || content.length < 10) {
        throw new Error("Dieser Content-Entwurf ist unvollständig oder nutzt eine nicht unterstützte Plattform. Er bleibt zur Korrektur offen.");
      }
      contentDraft = { id, personaId, platform, topic, content };
    }
    const status: DraftStatus = action === "approve" ? "approved" : "rejected";
    const [row] = await tx
      .update(draftQueue)
      .set({ status, decidedAt: new Date(), decidedBy })
      .where(and(eq(draftQueue.id, id), eq(draftQueue.status, "pending")))
      .returning();
    if (!row) return null;
    const processing = contentDraft ? await enqueueApprovedContentDraftDb(tx, decidedBy, contentDraft) : null;
    if (contentDraft && !processing?.jobId) {
      throw new Error("Freigabe nicht abgeschlossen: Publishing-Auftrag fehlt. Der Entwurf bleibt offen.");
    }
    return { row, processing };
}
